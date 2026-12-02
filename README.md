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

[English](#-english) • [Українська](#-українська) • [Русский](#-русский)

</div>

---

## ❓ What is iDispenser?

iDispenser turns your computer into a **private file server**. Put files into a folder and open the link on a phone, tablet or another PC. Your files are stored on your own disk, with no cloud storage account and no app to install on the receiving device.

**Use it to:**
* 📱 transfer files between PC and phone (Android, iPhone) over Wi-Fi, without a USB cable;
* 🎬 send large videos, photo archives and project folders to people on the same network;
* 🌍 give a friend temporary remote access through a Cloudflare, Serveo or Localtunnel tunnel, protected by a PIN;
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

## 🌟 English

### Key Features
* ⬇️ **No installation:** download `iDispenser.exe` from [Releases](https://github.com/mercooler666/iDispenser/releases/latest) and run it — Node.js is built in. Running from source? `run.bat` downloads a portable Node.js by itself.
* 📤📥 **Share & Inbox folders:** *Share* is what the server distributes — anything you copy into that folder on the PC appears in the UI instantly. *Inbox* is where guests' uploads land (each guest sees only their own); move them to Share in one click. Both folders can point anywhere, e.g. `D:\Movies`.
* 🛰️ **Tunnel-proof transfers:** free tunnels cut long connections (Serveo drops every response after ~10 s). Downloads over the internet are fetched as short parallel range requests and resumed from the exact byte; uploads are resumable chunks that continue after a network drop, page reload or server restart.
* ☑️ **Bulk actions:** select files and folders with checkboxes to download (ZIP, or straight into a folder in Chrome/Edge), delete, hide/show or publish them.
* 🔁 **Self-healing tunnel:** Cloudflare / Serveo / Localtunnel with auto-reconnect, health checks and a stable PIN.
* 🚀 **Gigabit Wi-Fi speed** on the local network, live speed/ETA and ping.
* 🗺️ **Admin monitoring:** geo-IP map, devices, live transfers, promote guests to admins.
* 🔒 **Local network protection:** network PIN (or QR code) for other devices, only the host PC is admin, trusted devices.
* 📂 **Show in folder:** see where uploads were saved and open the folder on the host PC.
* 🛡️ **Security:** a dedicated loopback port for the tunnel (roles cannot be spoofed via headers), 6-digit PIN with brute-force lockout and HttpOnly session token, CSRF and path-traversal protection, escaped file names.
* 🌍 **5 languages:** English, Ukrainian, Russian, German, Italian.

---

## 🌟 Українська

### Основні можливості
* ⬇️ **Без встановлення:** завантажте `iDispenser.exe` з [Releases](https://github.com/mercooler666/iDispenser/releases/latest) і запустіть — Node.js вже всередині. Запуск з вихідного коду: `run.bat` сам завантажить портативний Node.js.
* 📤📥 **Папки «Роздача» та «Прийом»:** усе, що ви копіюєте в папку роздачі на ПК, одразу з'являється в інтерфейсі (якщо адмін не приховав). Завантаження гостей потрапляють у «Прийом» (кожен бачить лише свої), звідти — в роздачу в 1 клік. Папки можна вказати будь-які, напр. `D:\Movies`.
* 🛰️ **Передача, стійка до обривів тунелю:** скачування через інтернет іде короткими паралельними запитами з докачуванням з точного байта; завантаження продовжується після обриву, перезавантаження сторінки чи перезапуску сервера.
* ☑️ **Масові дії:** вибір чекбоксами — завантажити (ZIP або одразу в папку в Chrome/Edge), видалити, приховати/показати, перенести в роздачу.
* 🔁 **Тунель, що відновлюється сам:** Cloudflare / Serveo / Localtunnel з автоперепідключенням і незмінним PIN.
* 🚀 **Гігабітна швидкість** у локальній мережі, швидкість/ETA та пінг наживо.
* 🗺️ **Моніторинг для адміна:** карта підключень, пристрої, активні передачі.
* 🔒 **Захист у локальній мережі:** PIN (або QR-код) для інших пристроїв, адмін лише комп’ютер із сервером, довірені пристрої.
* 📂 **Показати в папці:** видно, куди збережено файл, і папку можна відкрити на комп’ютері-хості.
* 🛡️ **Безпека:** окремий порт для тунелю, 6-значний PIN з блокуванням перебору, захист від CSRF та path traversal.
* 🌍 **5 мов інтерфейсу.**

---

## 🌟 Русский

### Ключевые возможности
* ⬇️ **Без установки:** скачайте `iDispenser.exe` из [Releases](https://github.com/mercooler666/iDispenser/releases/latest) и запустите — Node.js уже внутри. Запуск из исходников: `run.bat` сам скачает портативный Node.js.
* 📤📥 **Папки «Раздача» и «Приём»:** всё, что вы копируете в папку раздачи на ПК, сразу появляется в интерфейсе (если админ не скрыл). Загрузки гостей попадают в «Приём» (каждый видит только свои), оттуда — в раздачу в 1 клик. Папки можно указать любые, напр. `D:\Movies`.
* 🛰️ **Передача, устойчивая к обрывам туннеля:** скачивание через интернет идёт короткими параллельными запросами с докачкой с точного байта; загрузка продолжается после обрыва, перезагрузки страницы или перезапуска сервера.
* ☑️ **Массовые действия:** выбор чекбоксами — скачать (ZIP или сразу в папку в Chrome/Edge), удалить, скрыть/показать, перенести в раздачу.
* 🔁 **Самовосстанавливающийся туннель:** Cloudflare / Serveo / Localtunnel с автопереподключением и неизменным PIN.
* 🚀 **Гигабитная скорость** в локальной сети, скорость/ETA и пинг в реальном времени.
* 🗺️ **Мониторинг для админа:** карта подключений, устройства, активные передачи.
* 🔒 **Защита в локальной сети:** PIN (или QR-код) для других устройств, админ только компьютер с сервером, доверенные устройства.
* 📂 **Показать в папке:** видно, куда сохранён файл, и папку можно открыть на компьютере-хосте.
* 🛡️ **Безопасность:** отдельный порт для туннеля, 6-значный PIN с блокировкой перебора, защита от CSRF и path traversal.
* 🌍 **5 языков интерфейса.**

---

## 🚀 Quick Start / Быстрый старт

### Option 1 — Standalone app (recommended) / Готовая программа
1. Download `iDispenser-<version>-win-x64.zip` from **[Releases](https://github.com/mercooler666/iDispenser/releases/latest)**.
2. Unpack and run **`iDispenser.exe`** — no Node.js, no installation, no admin rights.
   SmartScreen may say "unknown publisher": *More info → Run anyway*.
3. The browser opens `http://localhost:5050`. Put files into the `share` folder next to the exe.

### Option 2 — From source on Windows / Из исходников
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
> and `ssh` for Serveo (built into Windows 10/11, macOS and Linux).

### 🍏 macOS — пошаговая инструкция

Готовой программы для Mac в релизах нет, запуск идёт из исходников.

1. Установите Node.js 20.19 или новее. Через [Homebrew](https://brew.sh): `brew install node`.
   Без Homebrew: установщик `.pkg` с [nodejs.org](https://nodejs.org). Проверка: `node -v`.
2. Откройте «Терминал» и скачайте проект:
   ```bash
   git clone https://github.com/mercooler666/iDispenser.git
   cd iDispenser
   npm install
   ```
   Если macOS предложит установить инструменты командной строки (для `git`), согласитесь и повторите команду.
3. Запустите сервер:
   ```bash
   npm start
   ```
   Откройте в браузере <http://localhost:5050>. Файлы для раздачи кладите в папку `share`, загрузки гостей появятся в `download`.
4. Телефон или другой компьютер в той же Wi-Fi сети: отсканируйте QR-код на странице (вход произойдёт сразу)
   или откройте адрес из строки `Local Wi-Fi` и введите PIN сети (он там же, в Терминале и на странице).
   Если macOS спросит, разрешить ли `node` входящие подключения, нажмите «Разрешить».
5. Доступ через интернет:
   * Cloudflare (по умолчанию): один раз выполните `brew install cloudflared`, затем включите туннель на странице.
     Автоматически на Mac `cloudflared` не скачивается.
   * Serveo: ничего устанавливать не нужно, используется встроенный `ssh`.
6. Остановить сервер: `Ctrl+C`. Следующий запуск: `cd iDispenser && npm start`.

**Другие папки:** `cp config.example.json config.json`, затем укажите, например, `"shareDir": "/Users/ИМЯ/Movies"`.

**Если не работает:**
* `Port 5050 is already in use`: сервер уже запущен. Найти процесс: `lsof -i :5050`.
  Другой порт: `IDISPENSER_PORT=5060 npm start`.
* `Unknown host name`: откройте сервер по IP-адресу или добавьте имя в `allowedHosts` в `config.json`.

**Защита в локальной сети** (`lanAccess` в `config.json`):
* `"pin"` (по умолчанию): другие устройства вводят PIN и получают права пользователя;
* `"guest"`: права пользователя без PIN;
* `"admin"`: все устройства в сети администраторы.

Компьютер с сервером всегда администратор. Своему телефону права админа можно выдать кнопкой в панели мониторинга.
Кнопка «Новый PIN» отключает все остальные устройства и забывает доверенные.

> ⚠️ В локальной сети трафик идёт по HTTP без шифрования, поэтому в чужих и публичных сетях сервер лучше не запускать.

**macOS in short:** `brew install node`, then `git clone`, `npm install`, `npm start` and open <http://localhost:5050>.
For the Cloudflare tunnel run `brew install cloudflared` once.

### Build the exe yourself / Собрать exe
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
│   ├── style.css          # Glassmorphism dark UI & Leaflet custom map theme
│   ├── app.js             # Client: file manager, bulk actions, resumable uploader, WebSocket
│   ├── ranged.js          # Resumable ranged downloads (shared by page and service worker)
│   ├── sw.js              # Service worker: tunnel-proof downloads
│   ├── i18n.js            # Translations (+ i18n-extra.js)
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
No. Files stay on your computer. If you enable internet access, traffic passes through the tunnel provider you choose (Cloudflare, Serveo or Localtunnel).

### Does the other person need to install anything?
No, a modern web browser is enough.

### Is it free?
Yes, iDispenser is open source under the MIT License.

### Is it safe on public Wi-Fi?
By default other devices on the network have to enter the network PIN and get regular user rights. The local network uses plain HTTP, so someone able to intercept traffic could read it: prefer networks you trust.

### Как передать файлы с компьютера на телефон по Wi-Fi?
Запустите iDispenser на компьютере, подключите телефон к той же сети и откройте адрес `Local Wi-Fi` или отсканируйте QR-код. Кабель и приложение на телефоне не нужны.

### Як передати файли з комп'ютера на телефон через Wi-Fi?
Запустіть iDispenser на комп'ютері, підключіть телефон до тієї ж мережі та відкрийте адресу `Local Wi-Fi` або відскануйте QR-код.

---

## 💛 Support the Developer / Поддержка

If you like **iDispenser** and find it useful, you can support future development and new features via PayPal:

* **PayPal Account:** [`mercooler666@gmail.com`](mailto:mercooler666@gmail.com)
* **Direct Donation Link:** [Donate via PayPal](https://www.paypal.com/donate/?business=mercooler666@gmail.com&no_recurring=0&currency_code=USD)

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more information.
