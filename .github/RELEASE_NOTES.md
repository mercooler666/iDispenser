## ⬇️ Download

| Platform | File | How to run |
|----------|------|------------|
| **Windows** | `iDispenser-2.0.1-win-x64.zip` | Unpack → run **`iDispenser.exe`**. No Node.js and no installation needed. SmartScreen may say "unknown publisher": *More info → Run anyway*. |
| Linux | `iDispenser-2.0.1-linux-x64.zip` | Unpack → `./iDispenser` |

Running from source? `run.bat` now downloads a portable Node.js automatically if it is missing.

## 🐞 2.0.1 — bug fix

* **Admin map showed "Access blocked" (403) instead of the map.** OpenStreetMap requires a Referer header on tile requests; tiles now send the site origin (the rest of the page still sends no referrer, so `?pin=` links stay private). The required © OpenStreetMap attribution is shown on the map.

## ✨ What's new in 2.0

### Share & Inbox folders
* **📤 Share** — everything you copy into the share folder on the PC appears in the UI automatically, unless an admin hides or deletes it. Hiding a folder hides everything inside it.
* **📥 Inbox** — uploads from guests land here; each guest sees only their own files. Admins move files to Share in one click.
* Both folders are configurable (`config.json`) and can point anywhere, e.g. `D:\Movies`.

### Large files over the internet no longer fail
* Root cause: free tunnels cut long connections — Serveo drops **every** response after ~10 seconds.
* Downloads over the tunnel are fetched as short parallel range requests and resumed from the exact byte (service worker; in Chrome/Edge multiple files/folders are written straight into a folder you pick).
* Uploads are resumable: they continue after a network drop, tunnel reconnect, page reload or even a server restart. Adaptive chunk size and parallelism.
* Tunnel supervisor: auto-reconnect with backoff, health checks, PIN stays the same across reconnects, atomic `cloudflared` download.

### Bulk actions
* Checkboxes and "Select all": download as ZIP, delete, hide/show, move to Share.

### Security
* The tunnel uses a dedicated loopback-only port, so admin rights can no longer be spoofed with `Host` / `X-Forwarded-For` headers.
* PIN is no longer broadcast to unauthenticated WebSocket clients.
* File names are escaped (an uploaded file name could run script in the admin's browser).
* Rename / create folder are admin-only.
* 6-digit PIN, lockout after 5 wrong attempts, HttpOnly session token; CSRF and path-traversal protection.

### Under the hood
* Backend split into modules (`src/`), async file listing with size cache, native file watching instead of polling.
* Standalone executable built with Node.js SEA; GitHub Actions builds Windows & Linux releases from tags.

Full details: [docs/ARCHITECTURE.md](https://github.com/mercooler666/iDispenser/blob/main/docs/ARCHITECTURE.md)

### Upgrading from 1.x
The old `shared/` folder, hidden-file list and promoted admins are migrated automatically on first start.
