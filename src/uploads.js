'use strict';

// Resumable, parallel chunked uploads.
//
//   POST   /api/uploads                 -> create or resume a session, returns received chunk indices
//   PUT    /api/uploads/:id/:index      -> raw chunk body, streamed straight to disk at its offset
//   POST   /api/uploads/:id/complete    -> verify and move the file into place
//   DELETE /api/uploads/:id             -> cancel
//
// The upload id is derived from (user, target, name, size, mtime), so after a network drop,
// tunnel reconnect, page reload or server restart the client simply asks again and continues
// from the chunks the server already has. Temp data lives in "<root>/.idispenser/uploads",
// i.e. on the same drive as the destination, so finishing an upload is an instant rename.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { HttpError } = require('./errors');
const { ROOTS, sanitizeName, uniquePath } = require('./storage');

const MIN_CHUNK = 1024 * 1024;
const MAX_CHUNK = 64 * 1024 * 1024; // Cloudflare rejects request bodies over 100 MB
const DEFAULT_CHUNK = 8 * 1024 * 1024;
const STALE_MS = 48 * 3600 * 1000;
const RESERVE_MS = 3600 * 1000; // idle uploads stop reserving disk space after this

// Size of all files under "dir". Temporary upload data is counted separately, by session.
async function folderBytes(dir) {
  let total = 0;
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name === '.idispenser') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await folderBytes(p);
    else if (e.isFile()) total += (await fsp.stat(p).catch(() => ({ size: 0 }))).size;
  }
  return total;
}

class UploadManager {
  constructor({ storage, state, monitor, onComplete }) {
    this.storage = storage;
    this.state = state;
    this.monitor = monitor;
    this.onComplete = onComplete;
    this.sessions = new Map();
    this.initQueue = Promise.resolve();
    setInterval(() => this.cleanup().catch(() => {}), 3600 * 1000).unref();
  }

  dir(root) {
    return this.storage.metaDir(root, 'uploads');
  }

  // Reload unfinished uploads after a server restart.
  async restore() {
    for (const root of ROOTS) {
      const dir = this.dir(root);
      for (const f of await fsp.readdir(dir).catch(() => [])) {
        if (!f.endsWith('.json')) continue;
        try {
          const m = JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
          if (!fs.existsSync(path.join(dir, `${m.id}.part`))) continue;
          this.sessions.set(m.id, this._hydrate(m));
        } catch (_) { /* skip broken manifest */ }
      }
    }
    await this.cleanup();
    if (this.sessions.size) console.log(`[uploads] Restored ${this.sessions.size} unfinished upload(s)`);
  }

  _hydrate(m) {
    const dir = this.dir(m.root);
    const s = {
      ...m,
      received: new Set(m.received),
      partPath: path.join(dir, `${m.id}.part`),
      metaPath: path.join(dir, `${m.id}.json`),
      inflight: new Map(),
      saving: Promise.resolve()
    };
    s.receivedBytes = [...s.received].reduce((sum, i) => sum + this._chunkLength(s, i), 0);
    return s;
  }

  _chunkLength(s, index) {
    return Math.min(s.chunkSize, s.size - index * s.chunkSize);
  }

  _persist(s) {
    const data = JSON.stringify({
      id: s.id, root: s.root, folder: s.folder, name: s.name, size: s.size,
      chunkSize: s.chunkSize, totalChunks: s.totalChunks, owner: s.owner,
      createdAt: s.createdAt, updatedAt: s.updatedAt, received: [...s.received]
    });
    s.saving = s.saving.then(async () => {
      const tmp = `${s.metaPath}.tmp`;
      await fsp.writeFile(tmp, data);
      await fsp.rename(tmp, s.metaPath);
    }).catch((e) => console.warn(`[uploads] manifest save failed: ${e.message}`));
    return s.saving;
  }

  _describe(s) {
    return { id: s.id, chunkSize: s.chunkSize, totalChunks: s.totalChunks, received: [...s.received] };
  }

  _get(ctx, id) {
    const s = this.sessions.get(String(id));
    if (!s || (s.owner !== ctx.sid && !ctx.isAdmin)) throw new HttpError(404, 'Upload session not found');
    return s;
  }

  _track(ctx, s) {
    let live = s.receivedBytes;
    for (const e of s.inflight.values()) live += e.bytes;
    this.monitor.transfer(ctx, s.id, { type: 'upload', fileName: s.name, totalBytes: s.size, bytesTransferred: Math.min(live, s.size) });
  }

  // Bytes still to be written by active uploads to the same disk as "dir".
  async reservedBytes(dir) {
    const { dev } = await fsp.stat(dir);
    let total = 0;
    for (const s of this.sessions.values()) {
      if (!s.inflight.size && Date.now() - s.updatedAt > RESERVE_MS) continue;
      const other = await fsp.stat(this.dir(s.root)).catch(() => null);
      if (other && other.dev === dev) total += s.size - s.receivedBytes;
    }
    return total;
  }

  // Space taken in the inbox: finished files plus the full size of every unfinished upload.
  async inboxUsage(exceptId) {
    let used = await folderBytes(this.storage.rootDir('download'));
    for (const s of this.sessions.values()) {
      if (s.root === 'download' && s.id !== exceptId) used += s.size;
    }
    return used;
  }

  async _checkInboxLimit(root, size, exceptId) {
    const limit = this.state.inboxLimit;
    if (root !== 'download' || !limit) return;
    if ((await this.inboxUsage(exceptId)) + size > limit) throw new HttpError(507, 'The inbox size limit set by the host is reached');
  }

  // Sessions are created one at a time, so parallel requests cannot all claim the same free space.
  init(ctx, body) {
    const result = this.initQueue.then(() => this._init(ctx, body));
    this.initQueue = result.catch(() => {});
    return result;
  }

  async _init(ctx, body) {
    const root = String(body.root || 'download');
    if (!ROOTS.includes(root)) throw new HttpError(400, 'Unknown storage root');
    if (root !== 'download' && !ctx.isAdmin) throw new HttpError(403, 'Only administrators can upload into the share folder');
    if (!ctx.sid) throw new HttpError(400, 'Session cookie missing, reload the page');

    const dest = await this.storage.ensureFolder(root, body.folder);
    if (!ctx.isAdmin && dest.rel && !this.storage.canSee(ctx, root, dest.rel, true)) throw new HttpError(404, 'Folder not found');

    const name = sanitizeName(body.name);
    const size = Number(body.size);
    if (!Number.isSafeInteger(size) || size < 0) throw new HttpError(400, 'Invalid file size');
    const chunkSize = Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, parseInt(body.chunkSize, 10) || DEFAULT_CHUNK));

    const id = crypto.createHash('sha256')
      .update([ctx.sid, root, dest.rel, name, size, body.lastModified || 0, chunkSize].join('|'))
      .digest('hex').slice(0, 32);

    const existing = this.sessions.get(id);
    if (existing && fs.existsSync(existing.partPath)) {
      await this._checkInboxLimit(root, size, id); // the limit may have been lowered meanwhile
      return this._describe(existing);
    }
    await this._checkInboxLimit(root, size, id);

    const dir = this.dir(root);
    await fsp.mkdir(dir, { recursive: true });
    try {
      const st = await fsp.statfs(dir);
      if (st.bavail * st.bsize < size + (await this.reservedBytes(dir)) + 64 * 1024 * 1024) throw new HttpError(507, 'Not enough free disk space on the server');
    } catch (e) {
      if (e instanceof HttpError) throw e; // statfs unsupported -> just try
    }

    const now = Date.now();
    const s = this._hydrate({
      id, root, folder: dest.rel, name, size, chunkSize,
      totalChunks: Math.ceil(size / chunkSize), owner: ctx.sid,
      createdAt: now, updatedAt: now, received: []
    });
    await fsp.writeFile(s.partPath, '');
    this.sessions.set(id, s);
    await this._persist(s);
    return this._describe(s);
  }

  async putChunk(ctx, id, rawIndex, req) {
    const s = this._get(ctx, id);
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index >= s.totalChunks) throw new HttpError(400, 'Invalid chunk index');

    const expected = this._chunkLength(s, index);
    const declared = req.headers['content-length'];
    if (declared !== undefined && Number(declared) !== expected) {
      throw new HttpError(400, `Chunk size mismatch: expected ${expected}, got ${declared}`);
    }
    if (s.received.has(index)) {
      req.resume(); // already stored (e.g. retry after a lost response)
      return { index, duplicate: true };
    }
    // A tunnel may cut the client side of a request while the server side stays open.
    // The client's retry wins: the stale request is dropped instead of blocking the chunk.
    const stale = s.inflight.get(index);
    if (stale) stale.req.destroy();

    const entry = { bytes: 0, req };
    s.inflight.set(index, entry);
    let written = 0;
    const counter = new Transform({
      transform: (chunk, _enc, cb) => {
        written += chunk.length;
        if (written > expected) return cb(new HttpError(400, 'Chunk is larger than declared'));
        entry.bytes = written;
        this._track(ctx, s);
        cb(null, chunk);
      }
    });

    try {
      await pipeline(req, counter, fs.createWriteStream(s.partPath, { flags: 'r+', start: index * s.chunkSize }));
      if (written !== expected) throw new HttpError(400, `Incomplete chunk: ${written}/${expected} bytes`);
      if (s.inflight.get(index) !== entry) throw new HttpError(409, 'Superseded by a newer request');
      if (!s.received.has(index)) {
        s.received.add(index);
        s.receivedBytes += expected;
      }
      s.updatedAt = Date.now();
      await this._persist(s);
      return { index, received: s.received.size, totalChunks: s.totalChunks };
    } finally {
      if (s.inflight.get(index) === entry) s.inflight.delete(index);
      this._track(ctx, s);
    }
  }

  async complete(ctx, id) {
    const s = this._get(ctx, id);
    if (s.inflight.size) throw new HttpError(409, 'Chunks are still uploading');
    if (s.received.size !== s.totalChunks) {
      const missing = [];
      for (let i = 0; i < s.totalChunks && missing.length < 50; i++) if (!s.received.has(i)) missing.push(i);
      throw Object.assign(new HttpError(409, 'Upload is incomplete'), { missing });
    }
    await s.saving;
    const st = await fsp.stat(s.partPath);
    if (st.size !== s.size) throw new HttpError(500, `Assembled size mismatch (${st.size} != ${s.size})`);

    if (s.root === 'download' && this.state.inboxLimit && (await folderBytes(this.storage.rootDir('download'))) + s.size > this.state.inboxLimit) {
      throw new HttpError(507, 'The inbox size limit set by the host is reached');
    }

    const destDir = this.storage.resolve(s.root, s.folder).abs;
    await fsp.mkdir(destDir, { recursive: true });
    const target = uniquePath(destDir, s.name);
    await fsp.rename(s.partPath, target);

    const rel = this.storage.normRel(path.relative(this.storage.rootDir(s.root), target));
    this.state.owners.set(`${s.root}/${rel}`, s.owner);
    this.state.save();

    await fsp.rm(s.metaPath, { force: true });
    this.sessions.delete(s.id);
    this.monitor.endTransfer(s.owner, s.id);
    this.onComplete(s.root);
    return { name: path.basename(target), path: rel, root: s.root };
  }

  async cancel(ctx, id) {
    const s = this._get(ctx, id);
    this.sessions.delete(s.id);
    this.monitor.endTransfer(s.owner, s.id);
    await s.saving;
    await fsp.rm(s.partPath, { force: true });
    await fsp.rm(s.metaPath, { force: true });
  }

  async cleanup() {
    const now = Date.now();
    for (const [id, s] of this.sessions) {
      if (!s.inflight.size && now - s.updatedAt > STALE_MS) {
        this.sessions.delete(id);
        await fsp.rm(s.partPath, { force: true });
        await fsp.rm(s.metaPath, { force: true });
      }
    }
    // Orphaned temp files without a live session.
    for (const root of ROOTS) {
      const dir = this.dir(root);
      for (const f of await fsp.readdir(dir).catch(() => [])) {
        const id = f.split('.')[0];
        if (this.sessions.has(id)) continue;
        const p = path.join(dir, f);
        const st = await fsp.stat(p).catch(() => null);
        if (st && now - st.mtimeMs > STALE_MS) await fsp.rm(p, { force: true });
      }
    }
  }
}

module.exports = { UploadManager };
