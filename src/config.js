'use strict';

// Central configuration. Priority: environment variables > config.json > defaults.
// Relative paths are resolved against the project folder, absolute paths are used as-is,
// so the share folder can point anywhere on the PC (e.g. "D:\\Movies").

const path = require('path');
const fs = require('fs');

const { APP_ROOT, isSea } = require('./runtime');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`[config] Cannot parse ${file}: ${e.message}`);
    return {};
  }
}

const file = readJson(path.join(APP_ROOT, 'config.json'));
const env = process.env;

const pick = (envKey, fileKey, def) => env[envKey] ?? file[fileKey] ?? def;
const dir = (value) => path.resolve(APP_ROOT, String(value));
const int = (value) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : undefined;
};

const VISIBILITY = ['own', 'all', 'none'];

const config = {
  appRoot: APP_ROOT,

  // LAN listener (browsers on the local network + localhost)
  port: int(pick('IDISPENSER_PORT', 'port', 5050)),
  // Loopback-only listener that tunnels point to. Everything arriving here is "external".
  publicPort: int(pick('IDISPENSER_PUBLIC_PORT', 'publicPort', 5051)),

  roots: {
    // What the server distributes. Every file placed here shows up in the UI unless hidden/deleted by an admin.
    share: dir(pick('IDISPENSER_SHARE_DIR', 'shareDir', 'share')),
    // Where uploads from regular users land (the "inbox").
    download: dir(pick('IDISPENSER_DOWNLOAD_DIR', 'downloadDir', 'download'))
  },

  dataDir: dir(pick('IDISPENSER_DATA_DIR', 'dataDir', 'data')),

  // Devices on a private network get admin rights automatically.
  lanIsAdmin: String(pick('IDISPENSER_LAN_IS_ADMIN', 'lanIsAdmin', true)) !== 'false',

  // What non-admin users see inside the download root: their own uploads, everything, or nothing.
  downloadVisibility: VISIBILITY.includes(file.downloadVisibility) ? file.downloadVisibility : 'own',

  // Polling is only needed for network drives that do not emit change events.
  watchPolling: String(pick('IDISPENSER_WATCH_POLLING', 'watchPolling', false)) === 'true',

  // The standalone exe opens the browser itself (run.bat does it when running from source).
  openBrowser: String(pick('IDISPENSER_OPEN_BROWSER', 'openBrowser', isSea)) === 'true',

  defaultTunnelProvider: pick('IDISPENSER_TUNNEL', 'tunnelProvider', 'cloudflare'),
  pinLength: Math.min(10, Math.max(4, int(pick('IDISPENSER_PIN_LENGTH', 'pinLength', 6)) || 6))
};

module.exports = config;
