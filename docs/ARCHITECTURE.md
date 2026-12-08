# iDispenser — architecture

## Overview

```text
                ┌──────────── LAN :5050 (0.0.0.0) ───────────┐
 Browsers on    │                                            │
 Wi-Fi / PC ───►│   express app  ◄──►  WebSocket (realtime)  │
                │        │                                   │
 Internet ──► tunnel ───►│ :5051 (127.0.0.1 only)            │
                │        │  whatever arrives here = external │
                └────────┼───────────────────────────────────┘
                         ▼
   src/auth      — who the client is (LAN/external, admin, PIN token)
   src/storage   — two roots (share / download), visibility, file operations
   src/uploads   — resumable chunked uploads
   src/transfer  — downloads (Range) and ZIP streams
   src/tunnel    — tunnel supervisor (restarts, health checks)
   src/monitor   — sessions, geo-IP, transfer progress and notifications for admins
   src/state     — JSON state (hidden items, owners, admins)
```

## Storage: share and download

| Root       | Purpose | Who writes | Who sees |
|------------|---------|------------|----------|
| `share`    | Distribution. Everything in the folder on the PC appears in the UI automatically (watcher) | admin (UI or by copying into the folder) | everyone, except what the admin hid |
| `download` | Inbox. User uploads land here | all authorized users | admin: everything; user: own files only (`downloadVisibility`) |

* Folders are set in `config.json` (see `config.example.json`) or with the environment variables
  `IDISPENSER_SHARE_DIR`, `IDISPENSER_DOWNLOAD_DIR`. Absolute paths are allowed, so you can share e.g. `D:\Movies`.
* Hiding a folder hides all of its contents (both in the list and by direct link).
* "Move to Share" moves files from the inbox to the share (across drives: copy + delete).
* The old `shared/` folder and the `disabled_files.json` / `promoted_admins.json` files are migrated automatically.

## Tunnel: why large files failed and what changed

Causes found:

1. **Serveo cuts every HTTP response after ~10 s** and throttles bandwidth (~1 MB/s). Measured: a full download
   always broke at ~10 MB. A large file cannot pass through a free tunnel as a single stream.
2. 5 MB upload chunks were sent sequentially with 3 retries of 1.2 s, so any outage longer than a few seconds
   killed the whole upload, and the upload session lived in memory only.
3. `chokidar` with `usePolling: true` plus a synchronous recursive folder size count on every request blocked the
   event loop during large transfers, which led to timeouts on the tunnel side.
4. If the tunnel process died, the tunnel was simply switched off (no reconnect); an interrupted `cloudflared.exe`
   download left a broken binary behind forever.
5. The URL pattern took `https://api.trycloudflare.com` from an error message for a ready tunnel.

What was done:

* **Downloads over the internet** use short 4 MB Range requests, 4 in parallel, resumed from the exact byte
  (`public/ranged.js`). A single file goes through the Service Worker (`public/sw.js`) as a normal browser download;
  several files or folders in Chrome/Edge go straight into a chosen folder, keeping the structure.
  On the LAN: direct links and ZIP.
* **Uploads** are resumable (`src/uploads.js`): the session id is derived from (user, folder, name, size, mtime) and the
  manifest is stored on disk, so after a disconnect, page reload or server restart the client sends only the missing
  chunks. Over the internet chunks are 2 MB, parallelism drops from 4 to 1 on failures, with 12 retries and exponential
  delay. Chunks are streamed straight into the file at their offset. A retried chunk replaces the stalled request.
  Temporary files live in `<root>/.idispenser`, on the same drive, so completion is an instant rename.
* **Tunnel supervisor**: auto-reconnect with backoff (2→30 s), a health check of the public URL every 15 s,
  the PIN survives reconnects, atomic `cloudflared` download, `--protocol http2`.
* **A separate loopback port for the tunnel**: the client role no longer depends on spoofable `Host` /
  `X-Forwarded-For` headers.

Measured through real Serveo: 120 MB downloaded completely (sha256 matched), 30 MB uploaded with 15 automatic retries.
Speed is limited by Serveo itself (~1 MB/s). Cloudflare is recommended for large volumes.

## Security (fixed)

* The PIN leaked to all WebSocket clients (including unauthorized ones) on every tunnel state change.
* XSS: file names were inserted into HTML and inline `onclick` without escaping, so a guest could upload a file with a
  malicious name and run code in the admin's browser. Everything is escaped now, handlers use delegation.
* Renaming and creating folders was open to any user; now admin only.
* A 4-digit PIN with unlimited attempts became 6 digits with a 15-minute IP lockout after 5 errors; a random HttpOnly
  token is issued after login (the PIN is not stored in cookies or localStorage).
* CSRF: state-changing requests are accepted as `application/json` only.
* Local network (`lanAccess`: `pin` by default, `guest`, `admin`): the host computer is always admin (a request from its
  own address without proxy headers). The LAN has its own persistent PIN, tokens and error counters.
  Trusted devices (appointed admins) enter without a PIN; "New PIN" revokes everything.
* Path traversal: checked with `path.relative`; `..` segments and dot-folders are forbidden.
* The PIN is accepted only by `POST /api/auth/pin`. Besides the per-IP limit there is a global limit for external
  clients (50 errors in 15 minutes), because IPs behind a tunnel can be spoofed.
* The LAN port answers only to IP addresses, `localhost` and the computer name (DNS rebinding protection). Other names
  (own domain, Tailscale, reverse proxy) go into `allowedHosts` (`IDISPENSER_ALLOWED_HOSTS`).
* WebSocket accepts browser connections only from its own page (`Origin` check).
* Paths are compared with on-disk names including case and Unicode form, so hidden items cannot be opened another way.

## API

| Method | Path | Who |
|--------|------|-----|
| GET  | `/api/status`, `/api/health`, `/api/ping` | everyone |
| POST | `/api/auth/pin` `{pin}` | everyone |
| GET  | `/api/files?root=&folder=` | authorized |
| GET  | `/api/dl/:root/<path>` (Range) | authorized |
| POST | `/api/collect` `{root, paths}` → file list | authorized |
| POST | `/api/zip` `{root, paths}` → `{url}`; GET `/api/zip/:ticket` | authorized |
| POST | `/api/uploads` → `{id, received[]}`; PUT `/api/uploads/:id/:index`; POST `/api/uploads/:id/complete`; DELETE `/api/uploads/:id` | authorized |
| POST | `/api/folders`, `/api/items/rename`, `/api/items/delete`, `/api/items/visibility`, `/api/items/move` | admin |
| POST | `/api/admin/role`, `/api/tunnel/toggle` | admin |
| POST | `/api/admin/lan-pin` (new network PIN) | host computer only |
| POST | `/api/items/reveal` `{root, path}`: open in Explorer / Finder | admin, from the host computer only |

## Possible improvements

* **A named Cloudflare Tunnel** (with an account) instead of a quick tunnel: stable URL.
* **ZIP with Range support** (a deterministic STORE archive with precomputed CRCs), so whole folders can resume in
  Firefox/Safari, which lack the File System Access API.
* Extend the end-to-end test (`npm test`, `scripts/smoke.mjs`): tunnel port, permissions, interface.
* A sha256 hash on upload for end-to-end integrity.
* Settings (folders, inbox visibility) in the admin panel instead of `config.json` only.
