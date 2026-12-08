'use strict';

// Tunnel supervisor.
//
// - Tunnels point to the loopback-only public listener, never to the LAN port.
// - If the tunnel process dies, does not come up, or stops answering health checks,
//   it is restarted with exponential backoff. The PIN survives reconnects, so guests
//   do not have to log in again (quick-tunnel URLs may change, the UI updates live).
// - cloudflared is downloaded atomically (temp file + rename), so an interrupted
//   download can no longer leave a broken binary behind.

const { spawn, spawnSync, exec } = require('child_process');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');
const QRCode = require('qrcode');

const PROVIDERS = ['cloudflare', 'serveo', 'localhostrun', 'pinggy', 'localtunnel'];
const START_TIMEOUT_MS = 60000;
const HEALTH_INTERVAL_MS = 15000;
const HEALTH_FAILS_BEFORE_RESTART = 3;

function cloudflaredAsset() {
  const arch = process.arch;
  if (process.platform === 'win32') return arch === 'ia32' ? 'cloudflared-windows-386.exe' : 'cloudflared-windows-amd64.exe';
  if (process.platform === 'linux') {
    if (arch === 'arm64') return 'cloudflared-linux-arm64';
    if (arch === 'arm') return 'cloudflared-linux-arm';
    return 'cloudflared-linux-amd64';
  }
  if (process.platform === 'darwin') return arch === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz';
  return null;
}

// An error that retrying cannot fix: the tunnel is switched off and the reason is shown.
function fatalError(message) {
  return Object.assign(new Error(message), { fatal: true });
}

// The macOS release is a .tgz with a single "cloudflared" file; "tar" is part of the system.
function extractCloudflared(archive, dest) {
  const dir = fs.mkdtempSync(`${dest}.extract-`);
  try {
    const res = spawnSync('tar', ['-xzf', archive, '-C', dir, 'cloudflared']);
    if (res.status !== 0) throw new Error(`Could not unpack cloudflared: ${res.error ? res.error.message : res.stderr}`);
    fs.renameSync(path.join(dir, 'cloudflared'), dest);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function download(url, dest, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(download(res.headers.location, dest, redirects - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`Download failed: HTTP ${res.statusCode}`));
      }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on('finish', () => out.close(resolve));
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Download timed out')));
    req.on('error', reject);
  });
}

class TunnelManager extends EventEmitter {
  constructor({ port, binDir, pinLength, defaultProvider }) {
    super();
    this.port = port;
    this.binDir = binDir;
    this.pinLength = pinLength;
    this.generation = 0;
    this.proc = null;
    this.lt = null;
    this.timers = {};
    this.state = {
      enabled: false,
      active: false,
      connecting: false,
      provider: PROVIDERS.includes(defaultProvider) ? defaultProvider : 'cloudflare',
      url: null,
      pin: null,
      qrCode: null,
      error: null,
      reconnects: 0
    };
  }

  getState() {
    return this.state;
  }

  publicState() {
    const { active, connecting, provider } = this.state;
    return { active, connecting, provider };
  }

  _emit() {
    this.emit('change', this.state);
  }

  start(provider) {
    if (this.state.enabled) return;
    const digits = this.pinLength;
    const pin = String(crypto.randomInt(0, 10 ** digits)).padStart(digits, '0');
    Object.assign(this.state, {
      enabled: true,
      provider: PROVIDERS.includes(provider) ? provider : this.state.provider,
      pin,
      reconnects: 0,
      error: null
    });
    this._launch();
  }

  stop() {
    if (!this.state.enabled && !this.proc && !this.lt) return;
    this._kill();
    Object.assign(this.state, { enabled: false, active: false, connecting: false, url: null, pin: null, qrCode: null, error: null, reconnects: 0 });
    this._emit();
    this.emit('stopped');
  }

  _launch() {
    const gen = ++this.generation;
    Object.assign(this.state, { active: false, connecting: true, url: null, qrCode: null });
    this.state.error = this.state.reconnects ? `Reconnecting (attempt ${this.state.reconnects})...` : 'Initializing tunnel...';
    this._emit();

    this._armStartTimeout(gen);

    const launchers = {
      cloudflare: () => this._startCloudflare(gen),
      serveo: () => this._startServeo(gen),
      localhostrun: () => this._startLocalhostRun(gen),
      pinggy: () => this._startPinggy(gen),
      localtunnel: () => this._startLocaltunnel(gen)
    };
    launchers[this.state.provider]().catch((err) => (err.fatal ? this._giveUp(gen, err.message) : this._fail(gen, err.message)));
  }

  _armStartTimeout(gen) {
    clearTimeout(this.timers.start);
    this.timers.start = setTimeout(() => this._fail(gen, 'Tunnel did not come up in time'), START_TIMEOUT_MS);
  }

  _giveUp(gen, reason) {
    if (gen !== this.generation || !this.state.enabled) return;
    console.error(`[tunnel] ${reason}`);
    this.stop();
    this.state.error = reason;
    this._emit();
  }

  async _ready(gen, url) {
    if (gen !== this.generation || this.state.url) return;
    clearTimeout(this.timers.start);
    let qrCode = null;
    try {
      qrCode = await QRCode.toDataURL(url, { margin: 1 });
    } catch (_) { /* optional */ }
    if (gen !== this.generation) return;
    // `reconnects` is reset only after the first successful health check, so a tunnel
    // that flaps right after start still gets an increasing backoff.
    Object.assign(this.state, { active: true, connecting: false, url, qrCode, error: null });
    console.log(`[tunnel] ${this.state.provider} ready: ${url}`);
    this._emit();
    this._startHealthChecks(gen);
  }

  _fail(gen, reason) {
    if (gen !== this.generation || !this.state.enabled) return;
    this._kill();
    this.state.reconnects++;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(this.state.reconnects, 5));
    Object.assign(this.state, { active: false, connecting: true, url: null, qrCode: null, error: `${reason}. Reconnecting in ${Math.round(delay / 1000)}s...` });
    console.warn(`[tunnel] ${reason} - retry in ${delay} ms`);
    this._emit();
    this.timers.retry = setTimeout(() => {
      if (this.state.enabled) this._launch();
    }, delay);
  }

  _kill() {
    this.generation++; // invalidates callbacks of the old process
    for (const t of Object.values(this.timers)) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers = {};
    if (this.proc) {
      const { pid } = this.proc;
      try { this.proc.kill(); } catch (_) { /* already dead */ }
      if (process.platform === 'win32' && pid) exec(`taskkill /pid ${pid} /f /t`, () => {});
      this.proc = null;
    }
    if (this.lt) {
      try { this.lt.close(); } catch (_) { /* ignore */ }
      this.lt = null;
    }
  }

  _startHealthChecks(gen) {
    let fails = 0;
    this.timers.health = setInterval(() => {
      if (gen !== this.generation || !this.state.url) return;
      const req = https.get(`${this.state.url}/api/health`, {
        timeout: 10000,
        headers: { 'bypass-tunnel-reminder': '1', 'user-agent': 'iDispenser-healthcheck' }
      }, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          fails = 0;
          if (this.state.reconnects) {
            this.state.reconnects = 0;
            this._emit();
          }
        } else {
          onFail(`HTTP ${res.statusCode}`);
        }
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (e) => onFail(e.message));
    }, HEALTH_INTERVAL_MS);

    const onFail = (why) => {
      fails++;
      console.warn(`[tunnel] health check failed (${fails}/${HEALTH_FAILS_BEFORE_RESTART}): ${why}`);
      if (fails >= HEALTH_FAILS_BEFORE_RESTART) this._fail(gen, 'Tunnel stopped responding');
    };
  }

  _watchProcess(gen, proc, name, urlRegex) {
    this.proc = proc;
    const onOutput = (data) => {
      const match = data.toString().match(urlRegex);
      if (match) this._ready(gen, match[0]);
    };
    proc.stdout.on('data', onOutput);
    proc.stderr.on('data', onOutput);
    proc.on('error', (err) => (err.code === 'ENOENT'
      ? this._giveUp(gen, `${name} is not installed on this computer`)
      : this._fail(gen, `${name}: ${err.message}`)));
    proc.on('exit', (code) => this._fail(gen, `${name} exited (code ${code})`));
  }

  async _ensureCloudflared() {
    const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
    const local = path.join(this.binDir, exe);
    if (fs.existsSync(local) && fs.statSync(local).size > 1024 * 1024) return local;

    const inPath = spawnSync('cloudflared', ['--version'], { windowsHide: true });
    if (inPath.status === 0) return 'cloudflared';

    const asset = cloudflaredAsset();
    if (!asset) throw fatalError('Install cloudflared first: no automatic download for this system');

    // A restarted tunnel joins the download already running instead of starting a second one.
    this.downloading = this.downloading || this._downloadCloudflared(asset, local).finally(() => { this.downloading = null; });
    return this.downloading;
  }

  async _downloadCloudflared(asset, local) {

    this.state.error = 'Downloading cloudflared...';
    this._emit();
    fs.mkdirSync(this.binDir, { recursive: true });
    const tmp = `${local}.download`;
    try {
      await download(`https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`, tmp);
      if (fs.statSync(tmp).size < 1024 * 1024) throw new Error('Downloaded cloudflared looks corrupted');
      if (asset.endsWith('.tgz')) extractCloudflared(tmp, local);
      else fs.renameSync(tmp, local);
      if (process.platform !== 'win32') fs.chmodSync(local, 0o755);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return local;
  }

  async _startCloudflare(gen) {
    clearTimeout(this.timers.start); // a first-time download may take longer than the start timeout
    const bin = await this._ensureCloudflared();
    if (gen !== this.generation) return;
    this._armStartTimeout(gen);
    this.state.error = 'Connecting to Cloudflare edge...';
    this._emit();
    const proc = spawn(bin, [
      'tunnel', '--no-autoupdate',
      '--protocol', 'http2', // QUIC/UDP is often blocked or throttled on home networks
      '--url', `http://127.0.0.1:${this.port}`
    ], { windowsHide: true });
    // "api.trycloudflare.com" also appears in error messages - it is not a tunnel URL.
    this._watchProcess(gen, proc, 'cloudflared', /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/i);
  }

  _startSsh(gen, args, urlRegex) {
    const proc = spawn('ssh', [
      '-o', 'StrictHostKeyChecking=accept-new',
      '-o', 'ServerAliveInterval=15',
      '-o', 'ServerAliveCountMax=3',
      '-o', 'ExitOnForwardFailure=yes',
      '-o', 'TCPKeepAlive=yes',
      ...args
    ], { windowsHide: true });
    this._watchProcess(gen, proc, 'ssh', urlRegex);
  }

  async _startServeo(gen) {
    this._startSsh(gen, ['-R', `80:127.0.0.1:${this.port}`, 'serveo.net'],
      /https:\/\/[a-z0-9-]+\.(serveousercontent\.com|serveo\.net)/i);
  }

  async _startLocalhostRun(gen) {
    // The banner also links to localhost.run pages; tunnel addresses live on lhr.* domains.
    this._startSsh(gen, ['-T', '-R', `80:127.0.0.1:${this.port}`, 'nokey@localhost.run'],
      /https:\/\/[a-z0-9.-]+\.lhr\.(life|pro|rocks)/i);
  }

  async _startPinggy(gen) {
    // Free sessions expire after 60 minutes; the supervisor then reconnects with a new address.
    this._startSsh(gen, ['-T', '-p', '443', '-R', `0:127.0.0.1:${this.port}`, 'free.pinggy.io'],
      /https:\/\/[a-z0-9.-]+\.(pinggy-free\.link|free\.pinggy\.(net|link))/i);
  }

  async _startLocaltunnel(gen) {
    const localtunnel = require('localtunnel');
    const lt = await localtunnel({ port: this.port, local_host: '127.0.0.1' });
    if (gen !== this.generation) {
      lt.close();
      return;
    }
    this.lt = lt;
    lt.on('close', () => this._fail(gen, 'localtunnel closed'));
    lt.on('error', (err) => this._fail(gen, `localtunnel: ${err.message}`));
    this._ready(gen, lt.url);
  }
}

module.exports = { TunnelManager, PROVIDERS };
