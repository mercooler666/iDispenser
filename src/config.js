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

// Rights of other devices on the local network (the host PC is always an administrator):
//   pin   - they enter the network PIN and get regular user rights (default)
//   guest - regular user rights without a PIN
//   admin - everyone is an administrator
const LAN_ACCESS = ['pin', 'guest', 'admin'];

function lanAccess() {
  const value = pick('IDISPENSER_LAN_ACCESS', 'lanAccess', undefined);
  if (value !== undefined) {
    if (LAN_ACCESS.includes(value)) return value;
    console.warn(`[config] Unknown lanAccess "${value}", using "pin"`);
    return 'pin';
  }
  // The older "lanIsAdmin" switch is honoured when it was set explicitly.
  const old = pick('IDISPENSER_LAN_IS_ADMIN', 'lanIsAdmin', undefined);
  if (old === undefined) return 'pin';
  return String(old) === 'false' ? 'guest' : 'admin';
}

const port = (envKey, fileKey, def) => {
  const value = pick(envKey, fileKey, def);
  const n = Number(value);
  if (Number.isInteger(n) && n > 0 && n < 65536) return n;
  console.warn(`[config] Invalid ${fileKey} "${value}", using ${def}`);
  return def;
};
const visibility = pick('IDISPENSER_DOWNLOAD_VISIBILITY', 'downloadVisibility', 'own');

const config = {
  appRoot: APP_ROOT,

  // LAN listener (browsers on the local network + localhost)
  port: port('IDISPENSER_PORT', 'port', 5050),
  // Loopback-only listener that tunnels point to. Everything arriving here is "external".
  publicPort: port('IDISPENSER_PUBLIC_PORT', 'publicPort', 5051),

  roots: {
    // What the server distributes. Every file placed here shows up in the UI unless hidden/deleted by an admin.
    share: dir(pick('IDISPENSER_SHARE_DIR', 'shareDir', 'share')),
    // Where uploads from regular users land (the "inbox").
    download: dir(pick('IDISPENSER_DOWNLOAD_DIR', 'downloadDir', 'download'))
  },

  dataDir: dir(pick('IDISPENSER_DATA_DIR', 'dataDir', 'data')),

  lanAccess: lanAccess(),

  // What non-admin users see inside the download root: their own uploads, everything, or nothing.
  downloadVisibility: VISIBILITY.includes(visibility) ? visibility : 'own',

  // Extra host names (besides IP addresses, localhost and the PC name) accepted on the LAN port.
  allowedHosts: [].concat(pick('IDISPENSER_ALLOWED_HOSTS', 'allowedHosts', []))
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),

  // Polling is only needed for network drives that do not emit change events.
  watchPolling: String(pick('IDISPENSER_WATCH_POLLING', 'watchPolling', false)) === 'true',

  // The standalone exe opens the browser itself (run.bat does it when running from source).
  openBrowser: String(pick('IDISPENSER_OPEN_BROWSER', 'openBrowser', isSea)) === 'true',

  defaultTunnelProvider: pick('IDISPENSER_TUNNEL', 'tunnelProvider', 'cloudflare'),
  pinLength: Math.min(10, Math.max(4, int(pick('IDISPENSER_PIN_LENGTH', 'pinLength', 6)) || 6))
};

module.exports = config;
