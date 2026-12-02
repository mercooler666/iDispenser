'use strict';

// Differences between running from source (`node server.js`) and as a standalone
// single executable (iDispenser.exe, built by scripts/build-exe.mjs).

const path = require('path');
const { exec, execFile } = require('child_process');

let sea = null;
try {
  sea = require('node:sea');
} catch (_) { /* Node < 20 */ }

const isSea = !!(sea && sea.isSea());

// Data folders (share, download, data, bin, config.json) live next to the exe,
// or in the project folder when running from source.
const APP_ROOT = isSea ? path.dirname(process.execPath) : path.resolve(__dirname, '..');

// Static UI files: embedded into the exe as SEA assets ("public/<file>"), served from memory.
function staticMiddleware(express) {
  if (!isSea) return express.static(path.join(APP_ROOT, 'public'), { index: 'index.html', maxAge: 0 });

  const cache = new Map();
  const load = (key) => {
    if (!cache.has(key)) {
      let buf = null;
      try {
        buf = Buffer.from(sea.getAsset(key));
      } catch (_) { /* not embedded */ }
      cache.set(key, buf);
    }
    return cache.get(key);
  };

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let p;
    try {
      p = decodeURIComponent(req.path);
    } catch (_) {
      return next();
    }
    if (p.endsWith('/')) p += 'index.html';
    if (p.includes('..')) return next();
    const key = `public${p}`;
    const buf = load(key);
    if (!buf) return next();
    res.type(path.extname(key));
    res.setHeader('Cache-Control', 'no-cache');
    res.send(buf);
  };
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"`
      : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

// Show an item in Explorer / Finder / the Linux file manager: folders are opened,
// files are highlighted inside their folder. No shell is involved, so names cannot inject commands.
function revealItem(abs, isDir) {
  let command;
  let args;
  const options = {};
  if (process.platform === 'win32') {
    command = 'explorer.exe';
    args = [isDir ? `"${abs}"` : `/select,"${abs}"`]; // Windows names cannot contain quotes
    options.windowsVerbatimArguments = true;
  } else if (process.platform === 'darwin') {
    command = 'open';
    // "-R" also for packages (*.app), so nothing is ever launched
    args = isDir && !path.extname(abs) ? [abs] : ['-R', abs];
  } else {
    command = 'xdg-open';
    args = [isDir ? abs : path.dirname(abs)];
  }
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (err) => {
      // explorer.exe exits with code 1 even when the window opens
      if (err && !(process.platform === 'win32' && err.code === 1)) reject(err);
      else resolve();
    });
  });
}

// When the exe is started by double click, its console closes on exit; keep fatal
// errors readable until the user presses Enter.
function fatalExit(message) {
  console.error(message);
  if (isSea && process.stdin.isTTY) {
    console.error('\nPress Enter to close...');
    process.stdin.resume();
    process.stdin.once('data', () => process.exit(1));
    return;
  }
  process.exit(1);
}

module.exports = { isSea, APP_ROOT, staticMiddleware, openBrowser, revealItem, fatalExit };
