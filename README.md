<div align="center">

<img src="docs/screenshots/logo.png" alt="iDispenser logo - self-hosted file sharing server" width="128" height="128" />

# ⚡ iDispenser — Self-Hosted File Sharing Server for Wi-Fi and Internet

**Share a folder from your PC: fast LAN / Wi-Fi file transfer, or remote access over a tunnel in one click.**  
*Guests only need a web browser. Resumable chunked uploads, range downloads, ZIP of selected files, QR code, PIN access and live admin monitoring. Open source (MIT), built with Node.js.*

**[⬇️ Download iDispenser.exe — no installation needed](https://github.com/mercooler666/iDispenser/releases/latest)**

[![Release](https://img.shields.io/github/v/release/mercooler666/iDispenser?style=for-the-badge&color=06b6d4)](https://github.com/mercooler666/iDispenser/releases/latest)
[![Node.js](https://img.shields.io/badge/Node.js-20.19+-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com)
[![WebSocket](https://img.shields.io/badge/WebSocket-Realtime-0284c7?style=for-the-badge&logo=socket.io&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API)
[![License](https://img.shields.io/badge/License-MIT-amber.svg?style=for-the-badge)](LICENSE)
[![Donate PayPal](https://img.shields.io/badge/Donate-PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/donate/?business=mercooler666@gmail.com&no_recurring=0&currency_code=USD)

[Features](#-features) • [Languages](#-interface-languages) • [Quick Start](#-quick-start)

</div>

---

## ❓ What is iDispenser?

iDispenser turns your computer into a **private file server**. Put files into a folder and open the link on a phone, tablet or another PC. Your files are stored on your own disk, with no cloud storage account and no app to install on the receiving device.

**Use it to:**
* 📱 transfer files between PC and phone (Android, iPhone) over Wi-Fi, without a USB cable;
* 🎬 send large videos, photo archives and project folders to people on the same network;
* 🌍 give a friend temporary remote access through a Cloudflare, Serveo, localhost.run, Pinggy or Localtunnel tunnel, protected by a PIN;
* 📥 collect files from other people into a separate inbox folder.

**Platforms:** Windows (standalone `.exe`), Linux (standalone build or from source), macOS (from source with Node.js 20.19+).

---

## 📸 Screenshots

<div align="center">
  <h3>🖥️ Main Web Dashboard</h3>
  <img src="docs/screenshots/main_interface.png" alt="iDispenser web file manager: shared folder with download, ZIP and upload" width="90%" />
</div>

<br />

<div align="center">
  <h3>🌙 Dark Theme</h3>
  <img src="docs/screenshots/dark_theme.png" alt="iDispenser dark theme with connection map" width="90%" />
</div>

<br />

<div align="center">
  <table width="100%">
    <tr>
      <td width="50%" align="center">
        <h4>🛡️ Admin Geo-IP Map & Active Monitoring</h4>
        <img src="docs/screenshots/admin_map_monitoring.png" alt="Admin dashboard with geo-IP map of connected devices and live file transfers" width="100%" />
      </td>
      <td width="50%" align="center">
        <h4>📱 Mobile & Remote Responsive View</h4>
        <img src="docs/screenshots/mobile_view.png" alt="Mobile web interface for Wi-Fi file transfer between phone and PC" width="100%" />
      </td>
    </tr>
  </table>
</div>

---

## 🌟 Features
* ⬇️ **No installation:** download `iDispenser.exe` from [Releases](https://github.com/mercooler666/iDispenser/releases/latest) and run it — Node.js is built in. Running from source? `run.bat` downloads a portable Node.js by itself.
* 📤📥 **Share & Inbox folders:** *Share* is what the server distributes — anything you copy into that folder on the PC appears in the UI instantly. *Inbox* is where guests' uploads land (each guest sees only their own); move them to Share in one click. Both folders can point anywhere, e.g. `D:\Movies`.
* 🛰️ **Tunnel-proof transfers:** free tunnels cut long connections (Serveo drops every response after ~10 s). Downloads over the internet are fetched as short parallel range requests and resumed from the exact byte; uploads are resumable chunks that continue after a network drop, page reload or server restart.
* ☑️ **Bulk actions:** select files and folders with checkboxes to download (ZIP, or straight into a folder in Chrome/Edge), delete, hide/show or publish them.
* 🔁 **Self-healing tunnel:** Cloudflare / Serveo / localhost.run / Pinggy / Localtunnel with auto-reconnect, health checks and a stable PIN.
* 🚀 **Gigabit Wi-Fi speed** on the local network, live speed/ETA and ping.
* 🗺️ **Admin monitoring:** geo-IP map, devices, live transfers, promote guests to admins.
* 🔒 **Local network protection:** network PIN (or QR code) for other devices, only the host PC is admin, trusted devices.
* 📂 **Show in folder:** see where uploads were saved and open the folder on the host PC.
* 🛡️ **Security:** a dedicated loopback port for the tunnel (roles cannot be spoofed via headers), 6-digit PIN with brute-force lockout and HttpOnly session token, CSRF and path-traversal protection, escaped file names.
* 🌓 **Light and dark themes:** automatic (follows your device) or chosen by hand with the button at the top.
* 🔔 **Sound notifications:** the administrator hears when another device starts a download or an upload; one button turns it on or off.
* 🌍 **Switchable interface language:** 5 languages, see below.

---

## 🌍 Interface languages

You can switch the interface language at any time with the selector at the top of the page:
**English, Ukrainian, Russian, German, Italian**. The choice is remembered in your browser.

---

## 🚀 Quick Start

### Option 1 — Standalone app (recommended)
1. Download `iDispenser-<version>-win-x64.zip` from **[Releases](https://github.com/mercooler666/iDispenser/releases/latest)**.
2. Unpack and run **`iDispenser.exe`** — no Node.js, no installation, no admin rights.
   SmartScreen may say "unknown publisher": *More info → Run anyway*.
3. The browser opens `http://localhost:5050`. Put files into the `share` folder next to the exe.

### Option 2 — From source on Windows
```bash
git clone https://github.com/mercooler666/iDispenser.git
```
Double-click **`run.bat`**. If Node.js 20.19+ is not installed, it downloads a portable copy into `runtime\`
(official nodejs.org build, SHA-256 verified — nothing is installed system-wide), installs dependencies and starts the server.

### Option 3 — Linux / manual (macOS: see below)
```bash
npm install
npm start
```

> Python is **not** required. The only external tools are `cloudflared` (downloaded automatically when you pick Cloudflare)
> and `ssh` for Serveo, localhost.run and Pinggy (built into Windows 10/11, macOS and Linux).

### 🍏 macOS — step by step

There is no ready-made Mac app in the releases; run it from source.

1. Install Node.js 20.19 or newer: `brew install node` ([Homebrew](https://brew.sh)) or the `.pkg` installer from
   [nodejs.org](https://nodejs.org). Check with `node -v`.
2. Open Terminal and get the project:
   ```bash
   git clone https://github.com/mercooler666/iDispenser.git
   cd iDispenser
   npm install
   ```
   If macOS offers to install the command line tools (for `git`), accept and repeat the command.
3. Start the server with `npm start` and open <http://localhost:5050>. Put files to share into `share`;
   guest uploads appear in `download`.
4. On a phone or another computer in the same Wi-Fi, scan the QR code on the page, or open the `Local Wi-Fi` address
   and enter the network PIN (shown in Terminal and on the page). If macOS asks whether `node` may accept incoming
   connections, click "Allow".
5. Internet access: pick a tunnel service and turn it on.
   * Cloudflare (default): `cloudflared` (~20 MB) is downloaded into `bin` on first use; an installed copy is used if present.
   * Serveo, localhost.run, Pinggy: nothing to install, they use the built-in `ssh`.
     localhost.run limits speed; free Pinggy sessions last 60 minutes, then the link changes.
6. Stop with `Ctrl+C`. Next time: `cd iDispenser && npm start`.

**Other folders:** `cp config.example.json config.json`, then set e.g. `"shareDir": "/Users/NAME/Movies"`.

**Troubleshooting:**
* `Port 5050 is already in use`: the server is already running (`lsof -i :5050`).
  Another port: `IDISPENSER_PORT=5060 npm start`.
* `Unknown host name`: open the server by IP address, or add the name to `allowedHosts` in `config.json`.

**Local network protection** (`lanAccess` in `config.json`):
* `"pin"` (default): other devices enter the PIN and get regular user rights;
* `"guest"`: regular user rights without a PIN;
* `"admin"`: every device on the network is an administrator.

The server computer is always an administrator. You can make your phone one in the monitoring panel.
The "New PIN" button logs out all other devices and forgets trusted ones.

> ⚠️ Local network traffic is unencrypted HTTP, so avoid running the server on public or untrusted networks.

### Build the exe yourself
```bash
npm install
npm run build:exe   # -> dist/iDispenser-<version>-win-x64.zip
```
Pushing a tag `v*` builds Windows and Linux executables on GitHub Actions and publishes a release.

---

## 📂 Project Structure

```text
iDispenser/
├── public/
│   ├── index.html         # Main single-page interface
│   ├── style.css          # Light and dark themes, map styling
│   ├── app.js             # Client: file manager, bulk actions, resumable uploader, WebSocket
│   ├── ranged.js          # Resumable ranged downloads (shared by page and service worker)
│   ├── sw.js              # Service worker: tunnel-proof downloads
│   ├── i18n.js            # Translations (+ i18n-extra.js)
│   ├── theme.js           # Automatic / light / dark theme
│   ├── logo.svg
│   └── favicon.ico
├── src/
│   ├── config.js          # config.json / env configuration
│   ├── storage.js         # share & download roots, visibility, file operations
│   ├── uploads.js         # Resumable chunked uploads
│   ├── transfer.js        # Range downloads & streaming ZIP
│   ├── tunnel.js          # Tunnel supervisor (auto-reconnect, health checks)
│   ├── auth.js            # Roles, PIN, session tokens
│   ├── monitor.js         # Live sessions & transfer stats
│   └── state.js           # Persistent state (hidden items, owners, admins)
├── share/                 # What the server distributes (configurable path)
├── download/              # Inbox: files uploaded by users (configurable path)
├── docs/ARCHITECTURE.md   # Architecture, tunnel fixes, API
├── config.example.json    # Copy to config.json to change folders / ports
├── scripts/smoke.mjs      # End-to-end smoke test (npm test)
├── server.js              # Entry point
└── run.bat                # Windows 1-click launcher
```

Folders can point anywhere on disk — copy `config.example.json` to `config.json` and set
`shareDir` (e.g. `"D:\\Movies"`) and `downloadDir`. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## 🙋 FAQ

### How do I transfer files from PC to phone over Wi-Fi?
Start iDispenser on the PC, connect the phone to the same network and open the `Local Wi-Fi` address or scan the QR code. Download files from the list or upload from the phone.

### Do I need to upload my files to a cloud?
No. Files stay on your computer. If you enable internet access, traffic passes through the tunnel provider you choose (Cloudflare, Serveo, localhost.run, Pinggy or Localtunnel).

### Does the other person need to install anything?
No, a modern web browser is enough.

### Is it free?
Yes, iDispenser is open source under the MIT License.

### Is it safe on public Wi-Fi?
By default other devices on the network have to enter the network PIN and get regular user rights. The local network uses plain HTTP, so someone able to intercept traffic could read it: prefer networks you trust.

---

## 💛 Support the Developer

If you like **iDispenser** and find it useful, you can support future development and new features via PayPal:

* **PayPal Account:** [`mercooler666@gmail.com`](mailto:mercooler666@gmail.com)
* **Direct Donation Link:** [Donate via PayPal](https://www.paypal.com/donate/?business=mercooler666@gmail.com&no_recurring=0&currency_code=USD)

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more information.
