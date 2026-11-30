// Service worker: turns "/__resumable/<root>/<path>" into a normal browser download that is
// fetched underneath as short, retried Range requests (see ranged.js). Only active in secure
// contexts (the HTTPS tunnel URL or localhost); on plain-http LAN addresses the page uses
// direct links, which is fine because a LAN connection does not drop.

importScripts('/ranged.js');

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Pings from the page keep the worker alive during long downloads.
self.addEventListener('message', () => {});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/__resumable/')) return;
  event.respondWith(handle(url));
});

async function handle(url) {
  const target = `/api/dl/${url.pathname.slice('/__resumable/'.length)}`;
  try {
    const meta = await rangedProbe(target);
    if (!meta) return fetch(target, { credentials: 'same-origin' });
    const headers = new Headers({
      'Content-Type': meta.type,
      'Content-Length': String(meta.total),
      'Cache-Control': 'no-store'
    });
    if (meta.disposition) headers.set('Content-Disposition', meta.disposition);
    return new Response(rangedStream(target, meta), { status: 200, headers });
  } catch (e) {
    return new Response(`Download failed: ${e.message}`, { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}
