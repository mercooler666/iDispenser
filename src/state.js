'use strict';

// Small persistent key-value state (hidden items, upload owners, promoted admins).
// Writes are debounced and atomic (write to temp file, then rename) so a crash
// in the middle of a save never leaves a corrupted JSON behind.

const fs = require('fs');
const path = require('path');

class StateStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'state.json');
    fs.mkdirSync(dataDir, { recursive: true });

    let raw = {};
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn(`[state] ${this.file} is corrupted, starting fresh: ${e.message}`);
    }

    this.hidden = new Set(raw.hidden || []); // keys "root/rel/path"
    this.owners = new Map(Object.entries(raw.owners || {})); // key -> sessionId
    this.admins = new Set(raw.admins || []); // promoted session ids (trusted devices)
    this.lanPin = typeof raw.lanPin === 'string' ? raw.lanPin : null; // PIN for the local network
    this.inboxLimit = Number.isSafeInteger(raw.inboxLimit) && raw.inboxLimit > 0 ? raw.inboxLimit : 0; // bytes, 0 = no limit
    this._timer = null;
  }

  // One-time import of the files used by the previous version of iDispenser.
  migrateLegacy(appRoot) {
    const legacyHidden = path.join(appRoot, 'disabled_files.json');
    const legacyAdmins = path.join(appRoot, 'promoted_admins.json');
    let changed = false;

    for (const [file, apply] of [
      [legacyHidden, (list) => list.forEach((rel) => this.hidden.add(`share/${rel}`))],
      [legacyAdmins, (list) => list.forEach((sid) => this.admins.add(sid))]
    ]) {
      if (!fs.existsSync(file)) continue;
      try {
        const list = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(list)) apply(list);
        fs.renameSync(file, `${file}.migrated`);
        changed = true;
        console.log(`[state] Migrated ${path.basename(file)}`);
      } catch (e) {
        console.warn(`[state] Could not migrate ${file}: ${e.message}`);
      }
    }
    if (changed) this.save();
  }

  // Re-key everything under oldPrefix to newPrefix (used by rename / move).
  rekey(oldKey, newKey) {
    const moves = (key) => key === oldKey || key.startsWith(`${oldKey}/`);
    const remap = (key) => newKey + key.slice(oldKey.length);

    for (const key of [...this.hidden]) {
      if (moves(key)) {
        this.hidden.delete(key);
        this.hidden.add(remap(key));
      }
    }
    for (const [key, owner] of [...this.owners]) {
      if (moves(key)) {
        this.owners.delete(key);
        this.owners.set(remap(key), owner);
      }
    }
    this.save();
  }

  // Forget everything stored for a key and its descendants (used by delete).
  purge(key) {
    const hit = (k) => k === key || k.startsWith(`${key}/`);
    for (const k of [...this.hidden]) if (hit(k)) this.hidden.delete(k);
    for (const k of [...this.owners.keys()]) if (hit(k)) this.owners.delete(k);
    this.save();
  }

  save() {
    this._dirty = true;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 200);
  }

  // Only writes when something changed, so a second instance that fails to start
  // cannot overwrite the state of the running one with stale data.
  flush() {
    clearTimeout(this._timer);
    this._timer = null;
    if (!this._dirty) return;
    this._dirty = false;
    const data = JSON.stringify({
      hidden: [...this.hidden],
      owners: Object.fromEntries(this.owners),
      admins: [...this.admins],
      lanPin: this.lanPin,
      inboxLimit: this.inboxLimit
    }, null, 2);
    const tmp = `${this.file}.tmp`;
    try {
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error(`[state] Save failed: ${e.message}`);
    }
  }
}

module.exports = { StateStore };
