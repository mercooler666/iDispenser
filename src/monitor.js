'use strict';

// Live sessions, geo-IP and per-transfer progress for the admin dashboard.

const http = require('http');
const { formatBytes } = require('./errors');

const UNKNOWN_GEO = { country: 'Internet', countryCode: '', city: 'Unknown', lat: 0, lon: 0, flag: '🌐', isLocal: false };

function flag(code) {
  if (!code || code === 'LAN') return '🏠';
  return code.toUpperCase().replace(/./g, (c) => String.fromCodePoint(c.charCodeAt(0) + 127397));
}

function parseUserAgent(ua) {
  let os = 'Unknown OS';
  let device = 'PC';
  let browser = 'Browser';
  if (/windows phone/i.test(ua)) { os = 'Windows Phone'; device = 'Smartphone'; }
  else if (/win/i.test(ua)) { os = 'Windows'; }
  else if (/ipad/i.test(ua)) { os = 'iPadOS'; device = 'Tablet (iPad)'; }
  else if (/iphone/i.test(ua)) { os = 'iOS'; device = 'Smartphone (iPhone)'; }
  else if (/macintosh|mac os x/i.test(ua)) { os = 'macOS'; device = 'Mac'; }
  else if (/android/i.test(ua)) { os = 'Android'; device = 'Smartphone (Android)'; }
  else if (/linux/i.test(ua)) { os = 'Linux'; device = 'PC (Linux)'; }

  if (/edg/i.test(ua)) browser = 'Edge';
  else if (/opr|opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';
  return { device, os, browser };
}

function getJson(url, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (_) { resolve(null); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

class Monitor {
  constructor({ onChange, onTransferStart }) {
    this.onTransferStart = onTransferStart;
    this.announced = new Map(); // transfer key -> last activity, so a resumed transfer is silent
    this.sessions = new Map();
    this.geoCache = new Map();
    this.homeGeo = { country: 'Local', countryCode: '', city: 'Host Server (PC)', lat: 50.45, lon: 30.52, flag: '🏠' };
    this.onChange = onChange;
    this._timer = null;
    setInterval(() => this.sweep(), 5000).unref();
  }

  async resolveHomeGeo() {
    const data = await getJson('http://ip-api.com/json/');
    if (data && data.status === 'success') {
      this.homeGeo = { country: data.country, countryCode: data.countryCode, city: data.city, lat: data.lat, lon: data.lon, flag: flag(data.countryCode) };
      this.schedule(0);
    }
  }

  async resolveGeo(ip, isLocal) {
    if (isLocal) {
      return { country: 'Local Network', countryCode: this.homeGeo.countryCode || 'LAN', city: 'Local Wi-Fi (Home)', lat: this.homeGeo.lat, lon: this.homeGeo.lon, flag: '🏠', isLocal: true };
    }
    if (this.geoCache.has(ip)) return this.geoCache.get(ip);
    const data = await getJson(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,city,lat,lon,isp`);
    const geo = data && data.status === 'success'
      ? { country: data.country, countryCode: data.countryCode, city: data.city, lat: data.lat, lon: data.lon, isp: data.isp, flag: flag(data.countryCode), isLocal: false }
      : UNKNOWN_GEO;
    if (this.geoCache.size > 1000) this.geoCache.clear();
    this.geoCache.set(ip, geo);
    return geo;
  }

  touch(ctx) {
    if (!ctx.sid) return null;
    let s = this.sessions.get(ctx.sid);
    if (!s) {
      const ua = parseUserAgent(ctx.userAgent);
      s = {
        sessionId: ctx.sid,
        ip: ctx.ip,
        ...ua,
        geo: ctx.isLocal ? { ...UNKNOWN_GEO, isLocal: true, country: 'Local Network', city: 'Local Wi-Fi (Home)', flag: '🏠' } : UNKNOWN_GEO,
        isLocal: ctx.isLocal,
        isHost: ctx.isHost,
        role: ctx.isAdmin ? 'admin' : 'user',
        connectedAt: Date.now(),
        lastSeen: Date.now(),
        sockets: 0,
        ping: null,
        transfers: new Map()
      };
      this.sessions.set(ctx.sid, s);
      this.resolveGeo(ctx.ip, ctx.isLocal).then((geo) => {
        s.geo = geo;
        this.schedule();
      });
    }
    s.ip = ctx.ip;
    s.role = ctx.isAdmin ? 'admin' : 'user';
    s.lastSeen = Date.now();
    return s;
  }

  connect(ctx) {
    const s = this.touch(ctx);
    if (s) s.sockets++;
    this.schedule(100);
  }

  disconnect(sid) {
    const s = this.sessions.get(sid);
    if (!s) return;
    s.sockets = Math.max(0, s.sockets - 1);
    if (s.sockets === 0 && s.transfers.size === 0) this.sessions.delete(sid);
    this.schedule(100);
  }

  setRole(sid, role) {
    const s = this.sessions.get(sid);
    if (s) s.role = role;
    this.schedule(0);
  }

  setPing(sid, ping) {
    const s = this.sessions.get(sid);
    if (s && Number.isFinite(ping)) {
      s.ping = Math.round(ping);
      s.lastSeen = Date.now();
    }
  }

  transfer(ctx, id, { type, fileName, totalBytes, bytesTransferred }) {
    const s = this.touch(ctx);
    if (!s) return;
    const now = Date.now();
    let tr = s.transfers.get(id);
    if (!tr) {
      tr = { id, type, fileName, totalBytes, bytesTransferred: 0, percent: 0, speed: 0, speedFormatted: '0 B/s', startedAt: now, lastUpdate: now, sampleAt: now, sampleBytes: bytesTransferred || 0 };
      s.transfers.set(id, tr);
      if (!this.announced.has(`${ctx.sid}|${id}`)) this.onTransferStart({ sessionId: ctx.sid, isHost: s.isHost, type, fileName });
    }
    this.announced.set(`${ctx.sid}|${id}`, now);
    tr.bytesTransferred = bytesTransferred;
    tr.totalBytes = totalBytes || tr.totalBytes;
    tr.percent = tr.totalBytes ? Math.min(100, Math.floor((bytesTransferred / tr.totalBytes) * 100)) : 0;
    tr.lastUpdate = now;
    const dt = (now - tr.sampleAt) / 1000;
    if (dt >= 0.5) {
      const instant = Math.max(0, (bytesTransferred - tr.sampleBytes) / dt);
      tr.speed = tr.speed ? tr.speed * 0.6 + instant * 0.4 : instant; // smoothed
      tr.speedFormatted = `${formatBytes(tr.speed)}/s`;
      tr.sampleAt = now;
      tr.sampleBytes = bytesTransferred;
    }
    this.schedule();
  }

  // Add bytes to a transfer that is served by many (parallel) range requests.
  addBytes(ctx, id, delta, { type, fileName, totalBytes }) {
    const s = this.touch(ctx);
    if (!s) return null;
    const prev = s.transfers.get(id);
    const bytes = Math.min(totalBytes || Infinity, (prev ? prev.bytesTransferred : 0) + delta);
    this.transfer(ctx, id, { type, fileName, totalBytes, bytesTransferred: bytes });
    return bytes;
  }

  endTransfer(sid, id) {
    const s = this.sessions.get(sid);
    if (!s || !s.transfers.delete(id)) return;
    if (s.sockets === 0 && s.transfers.size === 0) this.sessions.delete(sid);
    this.schedule(100);
  }

  sweep() {
    const now = Date.now();
    let changed = false;
    for (const [key, at] of this.announced) {
      if (now - at > 5 * 60000) this.announced.delete(key);
    }
    for (const [sid, s] of this.sessions) {
      for (const [id, tr] of s.transfers) {
        if (now - tr.lastUpdate > 30000) {
          s.transfers.delete(id);
          changed = true;
        }
      }
      if (s.sockets === 0 && s.transfers.size === 0) {
        this.sessions.delete(sid);
        changed = true;
      }
    }
    if (changed) this.schedule(0);
  }

  snapshot() {
    return {
      homeGeo: this.homeGeo,
      users: [...this.sessions.values()].map((s) => ({
        sessionId: s.sessionId,
        ip: s.ip,
        device: s.device,
        os: s.os,
        browser: s.browser,
        geo: s.geo,
        role: s.role,
        isLocal: s.isLocal,
        isHost: s.isHost,
        connectedAt: s.connectedAt,
        lastSeen: s.lastSeen,
        ping: s.ping,
        transfers: [...s.transfers.values()].map(({ id, type, fileName, totalBytes, bytesTransferred, percent, speedFormatted }) => ({
          id, type, fileName, totalBytes, bytesTransferred, percent, speedFormatted
        }))
      }))
    };
  }

  // Throttled push to admins so fast transfers do not flood the WebSocket.
  schedule(delay = 500) {
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.onChange();
    }, delay);
  }
}

module.exports = { Monitor };
