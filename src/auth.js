'use strict';

// Who is the client and what may it do?
//
// The tunnel points to a dedicated loopback listener (publicPort). Every request that
// arrives there is external by construction, so roles no longer depend on spoofable
// Host / X-Forwarded-For headers. On the LAN listener only the real socket address counts.

const crypto = require('crypto');
const net = require('net');
const os = require('os');

const SID_COOKIE = 'dispenser_sid';
const AUTH_COOKIE = 'dispenser_auth';
const SID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const MAX_FAILS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
// Client addresses behind a tunnel can be forged, so all external failures are capped too.
const MAX_GLOBAL_FAILS = 50;

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    try {
      out[name] = decodeURIComponent(part.slice(i + 1).trim());
    } catch (_) {
      out[name] = part.slice(i + 1).trim();
    }
  }
  return out;
}

function normalizeIp(ip) {
  ip = String(ip || '').trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip || '0.0.0.0';
}

function isPrivateIp(ip) {
  if (ip === '::1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return true; // CGNAT / Tailscale
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return true;
  return false;
}

function hostName(header) {
  try {
    return new URL(`http://${header}`).hostname.toLowerCase();
  } catch (_) {
    return '';
  }
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

class Auth {
  constructor({ config, state, tunnel }) {
    this.config = config;
    this.state = state;
    this.tunnel = tunnel;
    this.tokens = new Set();
    this.failures = new Map(); // ip -> { count, until }
    this.globalFailures = { count: 0, until: 0 };
  }

  // Mark sockets of the public (tunnel) listener.
  static markPublic(server) {
    server.on('connection', (socket) => {
      socket.isPublicListener = true;
    });
  }

  ensureSid(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    let sid = cookies[SID_COOKIE];
    if (!sid || !SID_RE.test(sid)) {
      sid = crypto.randomBytes(16).toString('hex');
      res.append('Set-Cookie', `${SID_COOKIE}=${sid}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`);
      // Make the fresh sid visible to the rest of this request.
      req.headers.cookie = `${req.headers.cookie ? `${req.headers.cookie}; ` : ''}${SID_COOKIE}=${sid}`;
    }
    return sid;
  }

  clientIp(req) {
    const socketIp = normalizeIp(req.socket?.remoteAddress);
    if (!req.socket?.isPublicListener) return socketIp;
    // Behind a tunnel the socket is the local tunnel client; the real address is in headers.
    // Only Cloudflare is known to overwrite cf-connecting-ip; otherwise take the hop added by the proxy.
    const cf = this.tunnel.getState().provider === 'cloudflare' ? req.headers['cf-connecting-ip'] : '';
    const xff = req.headers['x-forwarded-for'];
    const ip = cf || (xff ? String(xff).split(',').pop() : '');
    return normalizeIp(ip || socketIp);
  }

  context(req) {
    const cookies = parseCookies(req.headers.cookie);
    const rawSid = cookies[SID_COOKIE];
    const sid = rawSid && SID_RE.test(rawSid) ? rawSid : null;
    const isPublic = !!req.socket?.isPublicListener;
    const ip = this.clientIp(req);
    const isLocal = !isPublic && isPrivateIp(ip);
    const isAuthed = isLocal || this.hasValidAuth(req, cookies);
    const isAdmin = (isLocal && this.config.lanIsAdmin) || (isAuthed && !!sid && this.state.admins.has(sid));
    return { sid, ip, isPublic, isLocal, isAuthed, isAdmin, userAgent: req.headers['user-agent'] || '' };
  }

  // The PIN is accepted only by verifyPin(), where attempts are counted.
  hasValidAuth(req, cookies) {
    if (!this.tunnel.getState().pin) return false;
    const token = cookies[AUTH_COOKIE];
    return !!token && this.tokens.has(token);
  }

  // DNS rebinding protection: on the LAN listener only addresses that really name this PC.
  isAllowedHost(req) {
    if (req.socket?.isPublicListener) return true; // external clients always need the PIN
    const name = hostName(req.headers.host);
    if (!name) return false;
    if (net.isIP(name.replace(/^\[|\]$/g, ''))) return true;
    const machine = os.hostname().toLowerCase();
    const short = machine.split('.')[0];
    return ['localhost', machine, short, `${short}.local`, ...this.config.allowedHosts].includes(name);
  }

  // Browsers send Origin with every WebSocket handshake; it must be our own page.
  isAllowedOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // not a browser
    let url;
    try {
      url = new URL(origin);
    } catch (_) {
      return false;
    }
    const own = [req.headers.host];
    // Some tunnels (localtunnel) rewrite Host, so the tunnel's own address is accepted too.
    const tunnelUrl = this.tunnel.getState().url;
    if (req.socket?.isPublicListener && tunnelUrl) own.push(new URL(tunnelUrl).host);
    return own.some((h) => h && new URL(`${url.protocol}//${h}`).host === url.host);
  }

  // Returns { ok, status, error, retryAfter } and sets an HttpOnly auth cookie on success.
  verifyPin(req, res, pin) {
    const ip = this.clientIp(req);
    const now = Date.now();
    const rec = this.failures.get(ip);
    if (rec && rec.until > now && rec.count >= MAX_FAILS) {
      return { ok: false, status: 429, error: 'Too many attempts', retryAfter: Math.ceil((rec.until - now) / 1000) };
    }

    const external = !!req.socket?.isPublicListener;
    const all = this.globalFailures;
    if (external && all.until > now && all.count >= MAX_GLOBAL_FAILS) {
      return { ok: false, status: 429, error: 'Too many attempts', retryAfter: Math.ceil((all.until - now) / 1000) };
    }

    const current = this.tunnel.getState().pin;
    if (!current || !pin || !safeEqual(String(pin).trim(), current)) {
      const next = rec && rec.until > now ? rec : { count: 0, until: now + LOCKOUT_MS };
      next.count++;
      this.failures.set(ip, next);
      if (external) {
        if (all.until <= now) Object.assign(all, { count: 0, until: now + LOCKOUT_MS });
        all.count++;
      }
      return { ok: false, status: 400, error: 'Invalid PIN code' };
    }

    this.failures.delete(ip);
    const token = crypto.randomBytes(24).toString('hex');
    this.tokens.add(token);
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.secure ? '; Secure' : '';
    res.append('Set-Cookie', `${AUTH_COOKIE}=${token}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax${secure}`);
    return { ok: true };
  }

  // Called when the tunnel is switched off: everyone who entered the old PIN loses access.
  resetTokens() {
    this.tokens.clear();
    this.failures.clear();
    this.globalFailures = { count: 0, until: 0 };
  }
}

module.exports = { Auth, parseCookies, isPrivateIp };
