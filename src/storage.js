'use strict';

// Storage layer: two independent roots ("share" and "download"), safe path resolution,
// role-aware listing, and file operations that keep the persisted state (hidden flags,
// upload owners) in sync with what happens on disk.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { HttpError, mapLimit, formatBytes } = require('./errors');

const ROOTS = ['share', 'download'];
const META_DIR = '.idispenser'; // per-root service folder (temp uploads); hidden from listings
const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

function sanitizeName(name) {
  let s = String(name ?? '')
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .trim()
    .replace(/[. ]+$/, '') // Windows silently strips trailing dots/spaces
    .replace(/^\.+/, ''); // dot-names are reserved for hidden/system entries
  if (!s) throw new HttpError(400, 'Invalid name');
  if (WIN_RESERVED.test(s)) s = `_${s}`;
  if (s.length > 200) {
    const ext = path.extname(s).slice(0, 20);
    s = s.slice(0, 200 - ext.length) + ext;
  }
  return s;
}

function uniquePath(dir, name) {
  let candidate = path.join(dir, name);
  if (!fs.existsSync(candidate)) return candidate;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

class Storage {
  constructor({ roots, state, downloadVisibility }) {
    this.roots = roots;
    this.state = state;
    this.downloadVisibility = downloadVisibility;
    this.sizeCache = new Map();
  }

  init(appRoot) {
    // Migrate the old single "shared/" folder to the new "share/" root.
    const legacy = path.join(appRoot, 'shared');
    if (this.roots.share === path.join(appRoot, 'share') && fs.existsSync(legacy) && !fs.existsSync(this.roots.share)) {
      fs.renameSync(legacy, this.roots.share);
      console.log('[storage] Migrated "shared/" -> "share/"');
    }
    for (const root of ROOTS) {
      fs.mkdirSync(this.metaDir(root, 'uploads'), { recursive: true });
    }
    // Files removed while the server was stopped.
    for (const key of [...this.state.owners.keys()]) {
      const [root, ...rest] = key.split('/');
      if (ROOTS.includes(root) && !fs.existsSync(path.join(this.roots[root], ...rest))) {
        this.state.owners.delete(key);
        this.state.save();
      }
    }
  }

  metaDir(root, ...sub) {
    return path.join(this.rootDir(root), META_DIR, ...sub);
  }

  rootDir(root) {
    if (!ROOTS.includes(root)) throw new HttpError(400, 'Unknown storage root');
    return this.roots[root];
  }

  normRel(rel) {
    const parts = String(rel || '').replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
    for (const p of parts) {
      if (p === '..' || p.startsWith('.')) throw new HttpError(400, 'Invalid path');
    }
    return parts.join('/');
  }

  resolve(root, rel) {
    const base = this.rootDir(root);
    const r = this.normRel(rel);
    const abs = path.resolve(base, r);
    const back = path.relative(base, abs);
    if (back.startsWith('..') || path.isAbsolute(back)) throw new HttpError(400, 'Invalid path');
    return { root, rel: r, abs, key: r ? `${root}/${r}` : root };
  }

  // Windows and macOS find "SECRET.TXT" when the file is "secret.txt" (or uses another Unicode
  // form), while hidden flags and owners are keyed by the exact name. Only the exact name is valid.
  async isExact(root, rel) {
    let dir = this.rootDir(root);
    for (const part of rel ? rel.split('/') : []) {
      const names = await fsp.readdir(dir).catch(() => []);
      if (!names.includes(part)) return false;
      dir = path.join(dir, part);
    }
    return true;
  }

  // The file disappeared from disk: a new file with the same name must not inherit its owner.
  // Hidden flags are kept, so replacing a hidden file does not publish it.
  forgetOwner(absPath) {
    if (fs.existsSync(absPath)) return;
    for (const root of ROOTS) {
      const rel = path.relative(this.roots[root], absPath);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      const key = `${root}/${rel.split(path.sep).join('/')}`;
      for (const k of [...this.state.owners.keys()]) {
        if (k === key || k.startsWith(`${key}/`)) {
          this.state.owners.delete(k);
          this.state.save();
        }
      }
    }
  }

  // Size and file count of a folder without the parts hidden from regular users.
  async visibleStats(root, rel, abs) {
    let { size, count } = await this.dirStats(abs);
    const prefix = `${root}/${rel}/`;
    for (const key of this.state.hidden) {
      if (!key.startsWith(prefix)) continue;
      const childRel = key.slice(root.length + 1);
      if (this.isHidden(root, path.posix.dirname(childRel))) continue; // counted with its parent
      const childAbs = path.join(this.rootDir(root), childRel);
      const s = await fsp.stat(childAbs).catch(() => null);
      if (!s) continue;
      const sub = s.isDirectory() ? await this.dirStats(childAbs) : { size: s.size, count: 1 };
      size -= sub.size;
      count -= sub.count;
    }
    return { size: Math.max(0, size), count: Math.max(0, count) };
  }

  // A hidden folder hides everything inside it.
  isHidden(root, rel) {
    if (!rel) return false;
    let acc = '';
    for (const part of rel.split('/')) {
      acc = acc ? `${acc}/${part}` : part;
      if (this.state.hidden.has(`${root}/${acc}`)) return true;
    }
    return false;
  }

  canSee(ctx, root, rel, isDir) {
    if (ctx.isAdmin) return true;
    if (root === 'download' && this.downloadVisibility === 'none') return false;
    if (!rel) return true;
    if (this.isHidden(root, rel)) return false;
    if (root === 'share' || this.downloadVisibility === 'all') return true;

    // 'own': a user sees only files they uploaded, and folders that contain such files.
    const key = `${root}/${rel}`;
    if (!isDir) return this.state.owners.get(key) === ctx.sid;
    const prefix = `${key}/`;
    for (const [k, owner] of this.state.owners) {
      if (owner === ctx.sid && k.startsWith(prefix)) return true;
    }
    return false;
  }

  async dirStats(abs) {
    const cached = this.sizeCache.get(abs);
    if (cached) return cached;
    let size = 0;
    let count = 0;
    try {
      const entries = await fsp.readdir(abs, { withFileTypes: true });
      for (const e of entries) {
        if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
        const p = path.join(abs, e.name);
        if (e.isDirectory()) {
          const sub = await this.dirStats(p);
          size += sub.size;
          count += sub.count;
        } else if (e.isFile()) {
          try {
            size += (await fsp.stat(p)).size;
            count++;
          } catch (_) { /* vanished */ }
        }
      }
    } catch (_) { /* unreadable */ }
    const result = { size, count };
    this.sizeCache.set(abs, result);
    return result;
  }

  // Called by the watcher: drop cached sizes of every folder containing the changed path.
  invalidate(absPath) {
    for (const key of this.sizeCache.keys()) {
      if (absPath === key || absPath.startsWith(key + path.sep)) this.sizeCache.delete(key);
    }
  }

  async list(ctx, root, rel) {
    const t = this.resolve(root, rel);
    const st = await fsp.stat(t.abs).catch(() => null);
    if (!st || !st.isDirectory() || !(await this.isExact(root, t.rel)) || !this.canSee(ctx, root, t.rel, true)) {
      throw new HttpError(404, 'Folder not found');
    }

    const entries = await fsp.readdir(t.abs, { withFileTypes: true });
    const showDirSizes = ctx.isAdmin || root === 'share' || this.downloadVisibility === 'all';

    const items = (await mapLimit(entries, 16, async (e) => {
      if (e.name.startsWith('.')) return null;
      const childRel = t.rel ? `${t.rel}/${e.name}` : e.name;
      const abs = path.join(t.abs, e.name);
      const s = await fsp.stat(abs).catch(() => null);
      if (!s) return null;
      const isDir = s.isDirectory();
      if (!isDir && !s.isFile()) return null;
      if (!this.canSee(ctx, root, childRel, isDir)) return null;

      let size = s.size;
      let count = 0;
      if (isDir) {
        if (showDirSizes) {
          ({ size, count } = ctx.isAdmin ? await this.dirStats(abs) : await this.visibleStats(root, childRel, abs));
        } else {
          size = null;
        }
      }
      const key = `${root}/${childRel}`;
      return {
        name: e.name,
        path: childRel,
        isDir,
        size,
        sizeFormatted: size == null ? '' : formatBytes(size),
        count,
        mtime: s.mtimeMs,
        ext: isDir ? 'folder' : (path.extname(e.name).slice(1).toLowerCase() || 'file'),
        hidden: this.isHidden(root, childRel),
        mine: this.state.owners.get(key) === ctx.sid
      };
    })).filter(Boolean);

    items.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      if (a.isDir) return a.name.localeCompare(b.name);
      return b.mtime - a.mtime;
    });

    const breadcrumbs = [{ name: root, path: '' }];
    let acc = '';
    for (const part of t.rel ? t.rel.split('/') : []) {
      acc = acc ? `${acc}/${part}` : part;
      breadcrumbs.push({ name: part, path: acc });
    }

    const totalBytes = items.reduce((sum, i) => sum + (i.size || 0), 0);
    return { root, folder: t.rel, breadcrumbs, items, totalSize: formatBytes(totalBytes) };
  }

  async fileForDownload(ctx, root, rel) {
    const t = this.resolve(root, rel);
    const st = await fsp.stat(t.abs).catch(() => null);
    if (!st || !st.isFile() || !(await this.isExact(root, t.rel)) || !this.canSee(ctx, root, t.rel, false)) {
      throw new HttpError(404, 'File not found');
    }
    return { ...t, size: st.size, name: path.basename(t.abs) };
  }

  // An existing file or folder (or the root itself) together with its place on disk.
  async locate(root, rel) {
    const t = this.resolve(root, rel);
    const st = await fsp.stat(t.abs).catch(() => null);
    if (!st || !(await this.isExact(root, t.rel))) throw new HttpError(404, 'Item not found');
    return { ...t, isDir: st.isDirectory() };
  }

  async ensureFolder(root, rel) {
    const t = this.resolve(root, rel);
    const st = await fsp.stat(t.abs).catch(() => null);
    if (!st || !st.isDirectory() || !(await this.isExact(root, t.rel))) throw new HttpError(404, 'Folder not found');
    return t;
  }

  async mkdir(root, parent, name) {
    const p = await this.ensureFolder(root, parent);
    const safe = sanitizeName(name);
    const abs = path.join(p.abs, safe);
    if (fs.existsSync(abs)) throw new HttpError(409, 'An item with this name already exists');
    await fsp.mkdir(abs);
    return { name: safe, path: p.rel ? `${p.rel}/${safe}` : safe };
  }

  async rename(root, rel, newName) {
    const t = this.resolve(root, rel);
    if (!t.rel || !fs.existsSync(t.abs)) throw new HttpError(404, 'Item not found');
    const safe = sanitizeName(newName);
    const newAbs = path.join(path.dirname(t.abs), safe);
    const caseOnly = newAbs.toLowerCase() === t.abs.toLowerCase();
    if (newAbs === t.abs) return { path: t.rel };
    if (!caseOnly && fs.existsSync(newAbs)) throw new HttpError(409, 'An item with this name already exists');
    await fsp.rename(t.abs, newAbs);
    const newRel = this.normRel(path.posix.join(path.posix.dirname(t.rel), safe));
    this.state.rekey(t.key, `${root}/${newRel}`);
    return { path: newRel };
  }

  async remove(root, rels) {
    return mapLimit(rels, 4, async (rel) => {
      try {
        const t = this.resolve(root, rel);
        if (!t.rel) throw new HttpError(400, 'Cannot delete the root folder');
        if (!(await this.isExact(root, t.rel))) throw new HttpError(404, 'Item not found');
        await fsp.rm(t.abs, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        this.state.purge(t.key);
        return { path: t.rel, ok: true };
      } catch (e) {
        return { path: rel, ok: false, error: e.message };
      }
    });
  }

  setHidden(root, rels, hidden) {
    for (const rel of rels) {
      const t = this.resolve(root, rel);
      if (!t.rel) continue;
      if (hidden) this.state.hidden.add(t.key);
      else this.state.hidden.delete(t.key);
    }
    this.state.save();
  }

  // Move items between folders/roots (e.g. publish an upload from "download" to "share").
  async move(fromRoot, rels, toRoot, toFolder) {
    const dest = await this.ensureFolder(toRoot, toFolder);
    return mapLimit(rels, 2, async (rel) => {
      try {
        const src = this.resolve(fromRoot, rel);
        if (!src.rel || !fs.existsSync(src.abs)) throw new HttpError(404, 'Item not found');
        if (dest.abs === src.abs || dest.abs.startsWith(src.abs + path.sep)) {
          throw new HttpError(400, 'Cannot move a folder into itself');
        }
        if (path.dirname(src.abs) === dest.abs) return { path: rel, ok: true, newPath: src.rel };
        const target = uniquePath(dest.abs, path.basename(src.abs));
        try {
          await fsp.rename(src.abs, target);
        } catch (e) {
          if (e.code !== 'EXDEV') throw e;
          // Different drives: copy, then delete the original.
          await fsp.cp(src.abs, target, { recursive: true, errorOnExist: true, preserveTimestamps: true });
          await fsp.rm(src.abs, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        }
        const newRel = this.normRel(path.relative(this.rootDir(toRoot), target));
        this.state.rekey(src.key, `${toRoot}/${newRel}`);
        return { path: rel, ok: true, newPath: newRel };
      } catch (e) {
        return { path: rel, ok: false, error: e.message };
      }
    });
  }

  // Flatten a selection into the list of files to put into a ZIP, respecting visibility.
  async collect(ctx, root, rels) {
    const out = [];
    const visit = async (rel, zipPath) => {
      const t = this.resolve(root, rel);
      const s = await fsp.stat(t.abs).catch(() => null);
      if (!s || !this.canSee(ctx, root, t.rel, s.isDirectory())) return;
      if (s.isDirectory()) {
        out.push({ dir: true, name: `${zipPath}/`, mtime: s.mtime });
        const entries = await fsp.readdir(t.abs, { withFileTypes: true });
        for (const e of entries) {
          if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
          await visit(`${t.rel}/${e.name}`, `${zipPath}/${e.name}`);
        }
      } else if (s.isFile()) {
        out.push({ abs: t.abs, rel: t.rel, name: zipPath, size: s.size, mtime: s.mtime });
      }
    };
    const unique = [...new Set(rels.map((r) => this.normRel(r)).filter(Boolean))];
    for (const rel of unique) {
      if (await this.isExact(root, rel)) await visit(rel, path.posix.basename(rel));
    }
    return out;
  }
}

module.exports = { Storage, ROOTS, META_DIR, sanitizeName, uniquePath };
