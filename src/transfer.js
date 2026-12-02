'use strict';

// Downloads: single files (with HTTP Range support, so browsers can resume broken
// downloads) and multi-selection ZIP streams (no compression, no temp files, ZIP64).

const crypto = require('crypto');
const { ZipArchive } = require('archiver');
const { HttpError } = require('./errors');

const TICKET_TTL_MS = 15 * 60 * 1000;

// Count bytes leaving through `res` and report them to the monitor.
// Range requests for the same file are merged into one transfer (resumable downloads
// fetch a file as dozens of small parallel ranges); it ends when all bytes were sent
// or, if the client gives up, when the monitor sweeps it as idle.
function trackResponse(res, monitor, ctx, info, isRange = false) {
  const id = isRange
    ? `dl_${crypto.createHash('sha1').update(`${ctx.sid}|${info.key}`).digest('hex').slice(0, 10)}`
    : `dl_${crypto.randomBytes(5).toString('hex')}`;
  let total = 0;
  const origWrite = res.write;
  res.write = function write(chunk, ...args) {
    if (chunk && chunk.length) {
      total = monitor.addBytes(ctx, id, chunk.length, { ...info, type: 'download' });
    }
    return origWrite.call(this, chunk, ...args);
  };
  const done = () => {
    if (!isRange || total >= info.totalBytes) monitor.endTransfer(ctx.sid, id);
  };
  res.once('finish', done);
  res.once('close', done);
}

class TransferService {
  constructor({ storage, monitor }) {
    this.storage = storage;
    this.monitor = monitor;
    this.tickets = new Map();
    setInterval(() => {
      const now = Date.now();
      for (const [k, t] of this.tickets) if (t.expires < now) this.tickets.delete(k);
    }, 60000).unref();
  }

  async sendFile(ctx, root, rel, req, res, next) {
    const file = await this.storage.fileForDownload(ctx, root, rel);
    const isRange = !!req.headers.range;
    // A 1-byte probe from the resumable downloader is not worth showing.
    if (req.headers.range !== 'bytes=0-0') {
      trackResponse(res, this.monitor, ctx, { key: file.key, fileName: file.name, totalBytes: file.size }, isRange);
    }
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.download(file.abs, file.name, {
      dotfiles: 'allow', // the relative path is validated already; the root itself may live under a dot-folder
      acceptRanges: true,
      cacheControl: false,
      lastModified: true,
      etag: true
    }, (err) => {
      if (err && !res.headersSent) next(err);
    });
  }

  // Flat file list of a selection (folders expanded), for the client-side resumable downloader.
  async listFiles(ctx, root, rels) {
    if (!Array.isArray(rels) || !rels.length) throw new HttpError(400, 'Nothing selected');
    const files = (await this.storage.collect(ctx, root, rels)).filter((e) => !e.dir);
    return {
      files: files.map((f) => ({ path: f.rel, name: f.name, size: f.size })),
      totalBytes: files.reduce((sum, f) => sum + f.size, 0)
    };
  }

  async prepareZip(ctx, root, rels) {
    if (!Array.isArray(rels) || !rels.length) throw new HttpError(400, 'Nothing selected');
    const entries = await this.storage.collect(ctx, root, rels);
    const files = entries.filter((e) => !e.dir);
    if (!files.length) throw new HttpError(404, 'Nothing to download');
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

    const top = [...new Set(rels.map((r) => this.storage.normRel(r)))];
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const name = top.length === 1 ? `${top[0].split('/').pop()}.zip` : `iDispenser-${stamp}.zip`;

    const ticket = crypto.randomBytes(16).toString('hex');
    this.tickets.set(ticket, { sid: ctx.sid, root, entries, totalBytes, name, expires: Date.now() + TICKET_TTL_MS });
    return { url: `/api/zip/${ticket}`, name, files: files.length, totalBytes };
  }

  async streamZip(ctx, ticket, req, res) {
    const t = this.tickets.get(ticket);
    if (!t || t.sid !== ctx.sid || t.expires < Date.now()) throw new HttpError(404, 'Download link expired, select the files again');

    // Files may have been removed or hidden since the link was created.
    for (const e of t.entries) {
      if (e.dir) continue;
      try {
        await this.storage.fileForDownload(ctx, t.root, e.rel);
      } catch (_) {
        throw new HttpError(409, 'The selection has changed, select the files again');
      }
    }

    const fileCount = t.entries.filter((e) => !e.dir).length;
    const archive = new ZipArchive({
      store: true, // media is already compressed; storing keeps CPU free and speed at disk/network limit
      forceZip64: t.totalBytes > 0xF0000000 || fileCount > 65000
    });

    res.attachment(t.name);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    trackResponse(res, this.monitor, ctx, { key: ticket, fileName: t.name, totalBytes: t.totalBytes });

    // A warning means a file could not be added: break the download instead of delivering a partial archive.
    archive.on('warning', (e) => {
      console.warn(`[zip] ${e.message}`);
      archive.abort();
      res.destroy(e);
    });
    archive.on('error', (e) => {
      console.error(`[zip] ${e.message}`);
      res.destroy(e);
    });
    res.on('close', () => {
      if (!res.writableFinished) archive.abort();
    });

    archive.pipe(res);
    for (const e of t.entries) {
      if (e.dir) archive.append('', { name: e.name, date: e.mtime });
      else archive.file(e.abs, { name: e.name, date: e.mtime });
    }
    archive.finalize();
  }
}

module.exports = { TransferService };
