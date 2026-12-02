## iDispenser 2.1.0

### ⚠️ Changes after updating
* Other devices on your Wi-Fi now have to **enter the network PIN** (or scan the QR code shown on the host) and get regular user rights.
  Only the computer running iDispenser is always an administrator. Old behaviour: `"lanAccess": "admin"` in `config.json`.
* Running from source requires **Node.js 20.19+**.
* The old API aliases `/api/verify-pin`, `/api/admin/promote-user` and `/api/download/<path>` were removed.

### New
* 🔒 Local network protection: persistent network PIN, trusted devices, "New PIN" to disconnect everyone.
* 📂 The saved location is shown after an upload; on the host a folder button opens Explorer / Finder.
* 🍏 Step-by-step macOS instructions in the README.

### Security fixes
* The PIN could be guessed without limits through a request header or URL parameter.
* Other websites could obtain administrator rights through WebSocket or DNS rebinding.
* Hidden files could be read using another letter case.
* Parallel uploads could claim more disk space than available; a new file could inherit the previous owner's access.
* Vulnerable dependencies updated.

### Fixes
* Guests could not download a single file in Chrome through the tunnel.
* Names disappeared in the file list on phones; horizontal scrolling.
* ZIP downloads, folder sizes for guests, bulk actions with search, and other small issues.

### Download
Unpack and run `iDispenser.exe` (Windows) — no installation needed. To update, copy your `share`, `download`, `data`
folders and `config.json` into the new folder. SmartScreen may say "unknown publisher": *More info → Run anyway*.
