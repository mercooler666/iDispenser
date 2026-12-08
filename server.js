'use strict';

// iDispenser entry point: wires configuration, storage, auth, uploads, downloads,
// tunnel supervisor, file watcher and the realtime WebSocket channel together.

const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const WebSocket = require('ws');
const chokidar = require('chokidar');
const QRCode = require('qrcode');

const runtime = require('./src/runtime');
const config = require('./src/config');
const { StateStore } = require('./src/state');
const { Storage, ROOTS } = require('./src/storage');
const { Auth } = require('./src/auth');
const { Monitor } = require('./src/monitor');
const { UploadManager } = require('./src/uploads');
const { TransferService } = require('./src/transfer');
const { TunnelManager, PROVIDERS } = require('./src/tunnel');
const { HttpError, asyncRoute } = require('./src/errors');

// ---------------------------------------------------------------------------
// Sanity checks
// ---------------------------------------------------------------------------
{
  const a = path.resolve(config.roots.share) + path.sep;
  const b = path.resolve(config.roots.download) + path.sep;
  if (a.startsWith(b) || b.startsWith(a)) {
    runtime.fatalExit('[config] "share" and "download" folders must not be the same or nested in each other.');
    return;
  }
}

if (config.port === config.publicPort) {
  runtime.fatalExit('[config] "port" and "publicPort" must be different.');
  return;
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------
const state = new StateStore(config.dataDir);
state.migrateLegacy(config.appRoot);

const storage = new Storage({ roots: config.roots, state, downloadVisibility: config.downloadVisibility });
storage.init(config.appRoot);

const tunnel = new TunnelManager({
  port: config.publicPort,
  binDir: path.join(config.appRoot, 'bin'),
  pinLength: config.pinLength,
  defaultProvider: config.defaultTunnelProvider
});
const auth = new Auth({ config, state, tunnel });

// The PIN travels in the URL fragment, which browsers never send to servers or logs.
function renderPinQr() {
  if (!auth.lanPin()) return Promise.resolve();
  return QRCode.toDataURL(`${LOCAL_URL}/#pin=${auth.lanPin()}`, { margin: 1 }).then((q) => { pinQr = q; }).catch(() => {});
}
const monitor = new Monitor({
  onChange: () => broadcastAdminStats(),
  onTransferStart: (info) => notifyTransferStart(info)
});
const uploads = new UploadManager({ storage, state, monitor, onComplete: (root) => notifyFilesChanged(root) });
const transfers = new TransferService({ storage, monitor });

function getLocalIp() {
  const candidates = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) candidates.push({ name, address: i.address });
    }
  }
  const virtual = /virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|loopback/i;
  const real = candidates.filter((c) => !virtual.test(c.name));
  const pool = real.length ? real : candidates;
  const pick = (re) => pool.find((c) => re.test(c.address));
  return (pick(/^192\.168\./) || pick(/^10\./) || pick(/^172\.(1[6-9]|2\d|3[01])\./) || pool[0] || { address: 'localhost' }).address;
}

const LOCAL_URL = `http://${getLocalIp()}:${config.port}`;
let localQr = '';
let pinQr = ''; // shown to administrators only: opens the page and logs in
QRCode.toDataURL(LOCAL_URL, { margin: 1 }).then((q) => { localQr = q; }).catch(() => {});

// ---------------------------------------------------------------------------
// HTTP app
// ---------------------------------------------------------------------------
renderPinQr();

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  if (!auth.isAllowedHost(req)) {
    return res.status(421).type('text').send('Unknown host name. Open iDispenser by IP address, or add this name to "allowedHosts" in config.json.');
  }
  auth.ensureSid(req, res);
  req.ctx = auth.context(req);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  return next();
});

const OPEN_API = new Set(['/api/status', '/api/health', '/api/ping', '/api/auth/pin']);

app.use('/api', (req, res, next) => {
  if (OPEN_API.has(req.originalUrl.split('?')[0])) return next();
  if (!req.ctx.isAuthed) return res.status(401).json({ error: 'PIN code required' });

  // CSRF guard: state-changing calls must be JSON (forces a CORS preflight cross-site),
  // except raw upload chunks which are PUT (also preflighted).
  if (req.method === 'POST' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Expected application/json' });
  }
  next();
});

app.use(express.json({ limit: '2mb' }));
// Express 5 leaves req.body undefined when nothing was sent.
app.use((req, _res, next) => {
  if (req.body === undefined && req.method === 'POST') req.body = {};
  next();
});

const requireAdmin = (req, _res, next) => next(req.ctx.isAdmin ? undefined : new HttpError(403, 'Administrator access required'));
const rootParam = (value) => {
  const root = String(value || 'share');
  if (!ROOTS.includes(root)) throw new HttpError(400, 'Unknown storage root');
  return root;
};
const pathList = (value) => {
  if (!Array.isArray(value) || !value.length || value.length > 5000) throw new HttpError(400, 'paths must be a non-empty array');
  return value.map(String);
};

function statusFor(ctx) {
  const t = tunnel.getState();
  return {
    sessionId: ctx.sid,
    isAdmin: ctx.isAdmin,
    isExternal: !ctx.isLocal,
    isHost: ctx.isHost && ctx.isAdmin,
    requiresPin: !ctx.isAuthed,
    countryCode: monitor.homeGeo.countryCode,
    localUrl: ctx.isLocal || ctx.isAdmin ? LOCAL_URL : null,
    localQr: ctx.isAdmin && auth.lanPin() ? pinQr : (ctx.isLocal || ctx.isAdmin ? localQr : null),
    lanAccess: config.lanAccess,
    lanPin: ctx.isAdmin ? auth.lanPin() : null,
    tunnel: ctx.isAdmin
      ? { active: t.active, connecting: t.connecting, enabled: t.enabled, provider: t.provider, url: t.url, pin: t.pin, qrCode: t.qrCode, error: t.error, reconnects: t.reconnects }
      : tunnel.publicState(),
    providers: PROVIDERS,
    roots: ctx.isAdmin ? config.roots : null,
    downloadVisibility: config.downloadVisibility
  };
}

// --- open endpoints --------------------------------------------------------
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/ping', (_req, res) => res.json({ pong: Date.now() }));

app.get('/api/status', asyncRoute(async (req, res) => {
  const ctx = req.ctx;
  const geo = await Promise.race([
    monitor.resolveGeo(ctx.ip, ctx.isLocal),
    new Promise((r) => setTimeout(() => r(null), 1500))
  ]);
  res.json({ ...statusFor(ctx), clientCountryCode: (geo && geo.countryCode) || monitor.homeGeo.countryCode });
}));

const pinHandler = (req, res) => {
  const result = auth.verifyPin(req, res, req.body && req.body.pin);
  if (result.ok) return res.json({ valid: true });
  if (result.retryAfter) res.setHeader('Retry-After', result.retryAfter);
  res.status(result.status).json({ valid: false, error: result.error, retryAfter: result.retryAfter });
};
app.post('/api/auth/pin', express.json(), pinHandler);

// --- files ------------------------------------------------------------------
app.get('/api/files', asyncRoute(async (req, res) => {
  const data = await storage.list(req.ctx, rootParam(req.query.root), req.query.folder);
  res.json({ ...data, isAdmin: req.ctx.isAdmin });
}));

app.get('/api/dl/:root/*path', asyncRoute((req, res, next) =>
  transfers.sendFile(req.ctx, rootParam(req.params.root), req.params.path.join('/'), req, res, next)));

app.post('/api/zip', asyncRoute(async (req, res) => {
  res.json(await transfers.prepareZip(req.ctx, rootParam(req.body.root), pathList(req.body.paths)));
}));
app.post('/api/collect', asyncRoute(async (req, res) => {
  res.json(await transfers.listFiles(req.ctx, rootParam(req.body.root), pathList(req.body.paths)));
}));
app.get('/api/zip/:ticket',asyncRoute((req, res) => transfers.streamZip(req.ctx, req.params.ticket, req, res)));

app.post('/api/folders', requireAdmin, asyncRoute(async (req, res) => {
  const { root, parent, name } = req.body || {};
  const created = await storage.mkdir(rootParam(root), parent, name);
  notifyFilesChanged(root);
  res.json({ success: true, ...created });
}));

app.post('/api/items/rename', requireAdmin, asyncRoute(async (req, res) => {
  const { root, path: rel, name } = req.body || {};
  const result = await storage.rename(rootParam(root), rel, name);
  notifyFilesChanged(root);
  res.json({ success: true, ...result });
}));

app.post('/api/items/delete', requireAdmin, asyncRoute(async (req, res) => {
  const root = rootParam(req.body.root);
  const results = await storage.remove(root, pathList(req.body.paths));
  notifyFilesChanged(root);
  res.json({ success: results.every((r) => r.ok), results });
}));

app.post('/api/items/visibility', requireAdmin, asyncRoute(async (req, res) => {
  const root = rootParam(req.body.root);
  storage.setHidden(root, pathList(req.body.paths), !!req.body.hidden);
  notifyFilesChanged(root);
  res.json({ success: true });
}));

// Opens a window on the server PC, so only someone sitting at that PC may call it.
app.post('/api/items/reveal', requireAdmin, asyncRoute(async (req, res) => {
  if (!req.ctx.isHost) throw new HttpError(403, 'Only available on the computer that runs iDispenser');
  const { root, path: rel } = req.body || {};
  const item = await storage.locate(rootParam(root), rel);
  try {
    await runtime.revealItem(item.abs, item.isDir);
  } catch (e) {
    throw new HttpError(500, `Could not open the file manager: ${e.message}`);
  }
  res.json({ success: true });
}));

app.post('/api/items/move', requireAdmin, asyncRoute(async (req, res) => {
  const { fromRoot, toRoot, toFolder } = req.body || {};
  const results = await storage.move(rootParam(fromRoot), pathList(req.body.paths), rootParam(toRoot), toFolder);
  notifyFilesChanged(fromRoot);
  notifyFilesChanged(toRoot);
  res.json({ success: results.every((r) => r.ok), results });
}));

// --- uploads ------------------------------------------------------------------
app.post('/api/uploads', asyncRoute(async (req, res) => res.json(await uploads.init(req.ctx, req.body || {}))));
app.put('/api/uploads/:id/:index', asyncRoute(async (req, res) => res.json(await uploads.putChunk(req.ctx, req.params.id, req.params.index, req))));
app.post('/api/uploads/:id/complete', asyncRoute(async (req, res) => {
  const saved = await uploads.complete(req.ctx, req.params.id);
  // Full disk paths are shown to administrators only.
  if (req.ctx.isAdmin) saved.fullPath = storage.resolve(saved.root, saved.path).abs;
  res.json(saved);
}));
app.delete('/api/uploads/:id', asyncRoute(async (req, res) => {
  await uploads.cancel(req.ctx, req.params.id);
  res.json({ success: true });
}));

// --- admin ------------------------------------------------------------------
// Re-evaluate the rights of open pages; those that lost access are disconnected.
function refreshClients(filter) {
  for (const ws of wss.clients) {
    if (!filter(ws)) continue;
    const wasAdmin = ws.ctx.isAdmin;
    ws.ctx = auth.context(ws.upgradeReq);
    if (!ws.ctx.isAuthed) {
      ws.close(4003, 'Access revoked');
      continue;
    }
    if (wasAdmin !== ws.ctx.isAdmin) send(ws, 'role_changed', { role: ws.ctx.isAdmin ? 'admin' : 'user' });
    send(ws, 'status', statusFor(ws.ctx));
    monitor.setRole(ws.ctx.sid, ws.ctx.isAdmin ? 'admin' : 'user');
  }
}

const setRole = (req, res) => {
  const { sessionId, role } = req.body || {};
  if (!sessionId || typeof sessionId !== 'string') throw new HttpError(400, 'Missing sessionId');
  if (role === 'admin') state.admins.add(sessionId);
  else state.admins.delete(sessionId);
  state.save();

  refreshClients((ws) => ws.ctx.sid === sessionId);
  res.json({ success: true });
};

app.post('/api/admin/lan-pin', requireAdmin, asyncRoute(async (req, res) => {
  if (!req.ctx.isHost) throw new HttpError(403, 'Only available on the computer that runs iDispenser');
  if (config.lanAccess !== 'pin') throw new HttpError(400, 'The network PIN is not used (lanAccess)');
  auth.regenerateLanPin();
  await renderPinQr();
  refreshClients(() => true);
  res.json({ success: true });
}));
app.post('/api/admin/role', requireAdmin, setRole);

// Size limit of the inbox: only the owner of the server PC sees and changes it.
const requireHost = (req, _res, next) => next(req.ctx.isAdmin && req.ctx.isHost ? undefined : new HttpError(403, 'Only available on the computer that runs iDispenser'));
const inboxQuota = async () => {
  const disk = await require('fs').promises.statfs(config.roots.download).catch(() => null);
  return { limit: state.inboxLimit, used: await uploads.inboxUsage(), free: disk ? disk.bavail * disk.bsize : null };
};
app.get('/api/admin/quota', requireHost, asyncRoute(async (_req, res) => res.json(await inboxQuota())));
app.post('/api/admin/quota', requireHost, asyncRoute(async (req, res) => {
  const limit = req.body.limit;
  if (!Number.isSafeInteger(limit) || limit < 0) throw new HttpError(400, 'limit must be a whole number of bytes, 0 for no limit');
  state.inboxLimit = limit;
  state.save();
  res.json(await inboxQuota());
}));

app.post('/api/tunnel/toggle', requireAdmin, (req, res) => {
  const t = tunnel.getState();
  if (t.enabled) tunnel.stop();
  else tunnel.start((req.body && req.body.provider) || config.defaultTunnelProvider);
  res.json({ success: true });
});

app.use(runtime.staticMiddleware(express));

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500 && err.code !== 'ECONNRESET' && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
    console.error(`[http] ${req.method} ${req.originalUrl}: ${err.stack || err.message}`);
  }
  if (res.headersSent) return res.destroy();
  res.status(status).json({ error: status >= 500 && !(err instanceof HttpError) ? 'Internal server error' : err.message, missing: err.missing });
});

// ---------------------------------------------------------------------------
// Realtime (WebSocket) - shared by the LAN and the public listener
// ---------------------------------------------------------------------------
const wss = new WebSocket.Server({ noServer: true, maxPayload: 64 * 1024 });

function send(ws, type, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, data }));
}

function broadcastAdminStats() {
  let payload = null;
  for (const ws of wss.clients) {
    if (!ws.ctx.isAdmin || ws.readyState !== WebSocket.OPEN) continue;
    payload = payload || JSON.stringify({ type: 'admin_stats', data: monitor.snapshot() });
    ws.send(payload);
  }
}

// Tells administrators that somebody else started a download or an upload.
function notifyTransferStart({ sessionId, isHost, type, fileName }) {
  if (isHost) return; // the owner's own transfers on the server PC are not news
  for (const ws of wss.clients) {
    if (ws.ctx.isAdmin && ws.ctx.sid !== sessionId) send(ws, 'transfer_started', { type, fileName });
  }
}

const pendingRoots = new Set();
let filesTimer = null;
function notifyFilesChanged(root) {
  if (root) pendingRoots.add(root);
  clearTimeout(filesTimer);
  filesTimer = setTimeout(() => {
    const roots = [...pendingRoots];
    pendingRoots.clear();
    for (const ws of wss.clients) {
      if (ws.ctx.isAuthed) send(ws, 'files_changed', { roots });
    }
  }, 300);
}

function broadcastStatus() {
  for (const ws of wss.clients) send(ws, 'status', statusFor(ws.ctx));
}

tunnel.on('change', broadcastStatus);
tunnel.on('stopped', () => {
  auth.resetTokens();
  for (const ws of wss.clients) {
    if (!ws.ctx.isLocal) ws.close(4001, 'Tunnel stopped');
  }
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  if (!ws.ctx.isAuthed) {
    send(ws, 'auth_required', { message: 'PIN code required' });
  } else {
    monitor.connect(ws.ctx);
    ws.on('close', () => monitor.disconnect(ws.ctx.sid));
  }
  send(ws, 'hello', statusFor(ws.ctx));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (_) { return; }
    if (msg.type === 'client_ping') {
      ws.send(JSON.stringify({ type: 'server_pong', t: msg.t }));
      if (ws.ctx.isAuthed) monitor.setPing(ws.ctx.sid, msg.ping);
    }
  });
});

// Drop dead sockets (laptop lid closed, tunnel dropped) so the admin list stays accurate.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch (_) { /* ignore */ }
  }
}, 30000).unref();

setInterval(() => { if (wss.clients.size) broadcastAdminStats(); }, 5000).unref();

function onUpgrade(req, socket, head) {
  if (!auth.isAllowedHost(req) || !auth.isAllowedOrigin(req)) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  const ctx = auth.context(req);
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.ctx = ctx;
    ws.upgradeReq = req;
    wss.emit('connection', ws, req);
  });
}

// ---------------------------------------------------------------------------
// File watcher: anything copied into the folders on the PC shows up in the UI.
// ---------------------------------------------------------------------------
function rootOf(absPath) {
  return ROOTS.find((r) => {
    const rel = path.relative(config.roots[r], absPath);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

const watcher = chokidar.watch(Object.values(config.roots), {
  ignoreInitial: true,
  depth: 99,
  usePolling: config.watchPolling,
  interval: 2000,
  binaryInterval: 5000,
  ignored: (p) => {
    const root = rootOf(p);
    if (!root) return false;
    const rel = path.relative(config.roots[root], p);
    return rel.split(path.sep).some((part) => part.startsWith('.'));
  }
});
watcher.on('all', (event, p) => {
  storage.invalidate(p);
  if (event === 'unlink' || event === 'unlinkDir') storage.forgetOwner(p);
  notifyFilesChanged(rootOf(p));
});
watcher.on('error', (e) => console.warn(`[watcher] ${e.message}`));

// ---------------------------------------------------------------------------
// Listeners
// ---------------------------------------------------------------------------
function tune(server) {
  server.requestTimeout = 0; // big uploads/downloads may take hours
  server.timeout = 0;
  server.headersTimeout = 60000;
  server.keepAliveTimeout = 65000; // longer than typical proxy idle timeouts
  server.on('upgrade', onUpgrade);
  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });
  return server;
}

const lanServer = tune(http.createServer(app));
const publicServer = tune(http.createServer(app));
Auth.markPublic(publicServer);

uploads.restore().catch((e) => console.warn(`[uploads] restore failed: ${e.message}`));
monitor.resolveHomeGeo();

lanServer.listen(config.port, '0.0.0.0', () => {
  console.log('\n======================================================');
  console.log('⚡ iDispenser Server Running!');
  console.log(`💻 Localhost (Admin):   http://localhost:${config.port}`);
  const lanNote = { pin: `PIN ${auth.lanPin()}`, guest: 'no PIN, regular users', admin: 'EVERYONE IS ADMIN' }[config.lanAccess];
  console.log(`📱 Local Wi-Fi:         ${LOCAL_URL}  (${lanNote})`);
  console.log(`📤 Share folder:        ${config.roots.share}`);
  console.log(`📥 Download folder:     ${config.roots.download}`);
  console.log(`🌐 Tunnel endpoint:     http://127.0.0.1:${config.publicPort} (loopback only)`);
  console.log('======================================================');
  console.log('Press Ctrl+C to stop.\n');
  if (config.openBrowser) runtime.openBrowser(`http://localhost:${config.port}`);
});
publicServer.listen(config.publicPort, '127.0.0.1');

for (const server of [lanServer, publicServer]) {
  server.on('error', (e) => {
    tunnel.stop();
    runtime.fatalExit(`[server] ${e.code === 'EADDRINUSE' ? `Port ${e.port} is already in use - is iDispenser already running?` : e.message}`);
  });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[server] Shutting down...');
  tunnel.stop();
  state.flush();
  watcher.close().catch(() => {});
  for (const ws of wss.clients) ws.terminate();
  lanServer.close();
  publicServer.close();
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  tunnel.stop();
  state.flush();
});
process.on('uncaughtException', (err) => console.error('[uncaught]', err));
process.on('unhandledRejection', (reason) => console.error('[unhandled rejection]', reason));
