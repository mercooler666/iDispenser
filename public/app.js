// ========================================================
// iDispenser - client (translations live in i18n.js / i18n-extra.js)
// ========================================================
'use strict';

// ---------------------------------------------------------------------------
// i18n
// ---------------------------------------------------------------------------
let currentLang = 'en';

function t(key, vars) {
  const dict = translations[currentLang] || translations.en;
  let s = dict[key] || translations.en[key] || key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
  return s;
}

function detectLanguage(countryCode) {
  const saved = localStorage.getItem('dispenser_lang');
  if (saved && translations[saved]) return saved;
  const code = (countryCode || '').toUpperCase();
  if (code === 'UA') return 'uk';
  if (['RU', 'BY', 'KZ', 'KG', 'TJ', 'UZ'].includes(code)) return 'ru';
  if (['DE', 'AT', 'CH'].includes(code)) return 'de';
  if (['IT', 'SM', 'VA'].includes(code)) return 'it';
  const nav = (navigator.language || '').toLowerCase();
  for (const l of ['uk', 'ru', 'de', 'it']) if (nav.startsWith(l)) return l;
  return 'en';
}

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

function setLanguage(lang) {
  if (!translations[lang]) lang = 'en';
  currentLang = lang;
  localStorage.setItem('dispenser_lang', lang);
  if ($('langSelect').value !== lang) $('langSelect').value = lang;
  applyTranslations();
  renderLanAccess();
  updateRoleUI();
  renderFileView();
  if (serverStatus) updateTunnelStatusUI(serverStatus.tunnel);
  if (state.isAdmin && lastAdminStats) renderAdminStats(lastAdminStats);
}

function applyTranslations() {
  document.title = t('pageTitle');
  document.documentElement.lang = currentLang;
  const pairs = {
    headerSubtitle: 'subtitle', syncText: 'syncActive', lblWifiBadge: 'wifiBadge', lblSpeedHint: 'speedHint',
    btnCopyLocal: 'copy', lblWifiDesc: 'wifiDesc', tunnelBadge: 'tunnelBadge', lblTunnelProvider: 'tunnelService',
    btnCopyTunnelUrl: 'tunnelLink', lblFriendPin: 'friendPin', btnCopyShare: 'copyAll', lblAdminTitle: 'adminTitle',
    lblAdminBadge: 'adminBadge', lblStatActive: 'statOnline', lblStatLocal: 'statLocal', lblStatGuest: 'statExternal',
    lblStatTransfers: 'statTransfers', lblDonate: 'donate', lblSessionsTitle: 'sessionsTitle', lblNewFolder: 'newFolder',
    lblCreateFolderTitle: 'createFolderTitle', lblCreateFolderSub: 'createFolderSub', btnCancelFolder: 'cancel',
    btnSubmitFolder: 'create', lblRenameTitle: 'renameTitle', lblRenameSub: 'renameSub', btnCancelRename: 'cancel',
    btnSubmitRename: 'rename', qrModalSub: 'qrSub', btnQrClose: 'close', lblPinTitle: 'pinTitle', lblPinDesc: 'pinDescAny',
    btnSubmitPin: 'btnSubmitPin', lblDonateModalTitle: 'donateTitle', lblDonateModalSub: 'donateSub',
    tabShare: 'tabShare', tabDownload: 'tabDownload', lblSelectAll: 'selectAll', btnBulkDownload: 'bulkDownload',
    btnBulkPublish: 'bulkPublish', btnBulkHide: 'bulkHide', btnBulkShow: 'bulkShow', btnBulkDelete: 'bulkDelete',
    btnBulkClear: 'clearSelection', btnCancelUpload: 'cancelUpload', btnCancelDownload: 'cancelUpload'
  };
  for (const [id, key] of Object.entries(pairs)) setText(id, t(key));

  $('lblLegendServer').innerHTML = `<span class="dot-legend dot-home"></span> ${escapeHtml(t('legendServer'))}`;
  $('lblLegendGuest').innerHTML = `<span class="dot-legend dot-guest"></span> ${escapeHtml(t('legendGuest'))}`;
  $('dropTitle').innerHTML = t('dropTitle'); // trusted static string with markup
  $('searchInput').placeholder = t('searchPlaceholder');
  $('folderNameInput').placeholder = t('folderNamePlaceholder');
  $('btnGoPaypal').innerHTML = `<span>${escapeHtml(t('openPaypal'))}</span>`;
  $('btnCopyDonateEmail').textContent = `📋 ${t('copyEmail')}`;
  $('btnFooterDonate').innerHTML = `<span>${escapeHtml(t('footerDonate'))}</span>`;
  updateDropSubtitle();
}

// ---------------------------------------------------------------------------
// State & API
// ---------------------------------------------------------------------------
const state = {
  root: localStorage.getItem('dispenser_root') === 'download' ? 'download' : 'share',
  folder: '',
  items: [],
  breadcrumbs: [],
  totalSize: '',
  isAdmin: false,
  isHost: false,
  selection: new Set(),
  filter: ''
};
let serverStatus = null;
let lastAdminStats = null;
let mySessionId = null;
let mapInstance = null;
let mapMarkers = [];

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401) showPinModal();
    const err = new Error((data && data.error) || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function itemUrl(root, rel) {
  return `/api/dl/${root}/${rel.split('/').map(encodeURIComponent).join('/')}`;
}

// Over the internet, downloads go through the service worker (sw.js), which fetches the file
// as short retried Range requests - free tunnels cut long single responses.
function useResumable() {
  return !!(serverStatus && serverStatus.isExternal && navigator.serviceWorker && navigator.serviceWorker.controller);
}

function itemHref(root, rel) {
  const direct = itemUrl(root, rel);
  return useResumable() ? direct.replace('/api/dl/', '/__resumable/') : direct;
}

function toast(message) {
  let el = $('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 3500);
}

function reportResults(results) {
  const failed = (results || []).filter((r) => !r.ok);
  if (failed.length) alert(`${t('partialFail')}\n${failed.map((f) => `• ${f.path}: ${f.error}`).join('\n')}`);
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------
let fetchSeq = 0;
async function fetchFiles() {
  const seq = ++fetchSeq;
  try {
    const data = await api('GET', `/api/files?root=${state.root}&folder=${encodeURIComponent(state.folder)}`);
    if (seq !== fetchSeq) return; // a newer navigation already happened
    state.items = data.items || [];
    state.folder = data.folder || '';
    state.breadcrumbs = data.breadcrumbs || [];
    state.totalSize = data.totalSize || '';
    state.isAdmin = !!data.isAdmin;
    const present = new Set(state.items.map((i) => i.path));
    for (const p of state.selection) if (!present.has(p)) state.selection.delete(p);
    updateRoleUI();
    renderFileView();
  } catch (e) {
    if (seq !== fetchSeq) return;
    if (e.status === 404 && (state.folder || state.root !== 'share')) {
      // Folder vanished or is not visible any more: go back to the share root.
      if (state.folder) state.folder = '';
      else switchRoot('share');
      return fetchFiles();
    }
    if (e.status !== 401) console.error('fetchFiles:', e);
  }
}

function switchRoot(root) {
  if (root === state.root) return;
  state.root = root;
  state.folder = '';
  state.selection.clear();
  localStorage.setItem('dispenser_root', root);
  $('searchInput').value = '';
  state.filter = '';
  renderFileView();
  fetchFiles();
}

function openFolder(folderPath) {
  state.folder = folderPath || '';
  state.selection.clear();
  $('searchInput').value = '';
  state.filter = '';
  fetchFiles();
}

function rootLabel(root) {
  return root === 'download' ? t('rootDownload') : t('rootShare');
}

function visibleItems() {
  const q = state.filter.toLowerCase();
  return q ? state.items.filter((i) => i.name.toLowerCase().includes(q)) : state.items;
}

function renderFileView() {
  for (const btn of document.querySelectorAll('.root-tab')) {
    btn.classList.toggle('active', btn.dataset.root === state.root);
  }

  const hintKey = state.root === 'share' ? 'shareHint' : (state.isAdmin ? 'downloadHint' : 'downloadHintUser');
  const folderPath = serverStatus && serverStatus.roots ? serverStatus.roots[state.root] : '';
  $('rootHint').innerHTML = `${escapeHtml(t(hintKey))}${folderPath ? `<br><span class="root-path">${escapeHtml(t('folderOnPc'))} <code>${escapeHtml(folderPath)}</code>${state.isHost && state.isAdmin ? ` <button type="button" class="btn-reveal" data-reveal title="${escapeHtml(t('reveal'))}">📂</button>` : ''}</span>` : ''}`;
  renderSavedNotice();
  refreshQuota();

  renderBreadcrumbs();
  renderFiles();
  renderBulkBar();
  updateDropSubtitle();
  $('totalSizeText').textContent = state.totalSize;
  $('filesCount').textContent = state.items.length;
}

// Inbox size limit, edited on the host computer. 0 means no limit.
const GB = 1024 ** 3;

function showQuota(q) {
  const gb = (bytes) => Math.round((bytes / GB) * 100) / 100;
  const max = Math.max(1, Math.floor(((q.free || 100 * GB) + q.used) / GB), Math.ceil(q.limit / GB));
  $('lblQuota').textContent = t('quotaLabel');
  $('quotaRange').max = max;
  if (document.activeElement !== $('quotaNumber')) $('quotaNumber').value = gb(q.limit);
  $('quotaRange').value = gb(q.limit);
  $('quotaBar').classList.toggle('hidden', !q.limit);
  $('quotaBar').value = q.limit ? Math.min(1, q.used / q.limit) : 0;
  $('quotaInfo').textContent = t(q.limit ? 'quotaUsed' : 'quotaNone', { used: gb(q.used), limit: gb(q.limit) });
}

async function refreshQuota() {
  const show = state.root === 'download' && state.isHost && state.isAdmin;
  $('quotaBox').classList.toggle('hidden', !show);
  if (!show) return;
  try { showQuota(await api('GET', '/api/admin/quota')); } catch (e) { console.error('quota:', e); }
}

async function saveQuota(value) {
  const limit = Math.round(Math.max(0, Number(value) || 0) * GB);
  try { showQuota(await api('POST', '/api/admin/quota', { limit })); } catch (e) { alert(`${t('error')}: ${e.message}`); }
}

$('quotaRange').addEventListener('input', () => { $('quotaNumber').value = $('quotaRange').value; });
$('quotaRange').addEventListener('change', () => saveQuota($('quotaRange').value));
$('quotaNumber').addEventListener('change', () => saveQuota($('quotaNumber').value));

function renderBreadcrumbs() {
  const crumbs = state.breadcrumbs.length ? state.breadcrumbs : [{ path: '' }];
  $('breadcrumbsBar').innerHTML = crumbs.map((c, i) => {
    const label = escapeHtml(i === 0 ? `📁 ${rootLabel(state.root)}` : c.name);
    if (i === crumbs.length - 1) return `<span class="crumb-current">${label}</span>`;
    return `<span class="crumb-item" data-act="open" data-path="${escapeHtml(c.path)}">${label}</span><span class="crumb-separator">/</span>`;
  }).join('');
}

function getFileIcon(ext) {
  ext = (ext || '').toLowerCase();
  if (ext === 'folder') return '📁';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic'].includes(ext)) return '🖼️';
  if (['mp4', 'mkv', 'mov', 'avi', 'webm'].includes(ext)) return '🎬';
  if (['mp3', 'wav', 'flac', 'm4a', 'ogg'].includes(ext)) return '🎵';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '📦';
  if (['js', 'ts', 'py', 'json', 'html', 'css', 'bat', 'sh'].includes(ext)) return '💻';
  return '📄';
}

function renderFiles() {
  const container = $('filesList');
  const items = visibleItems();
  if (!items.length) {
    const empty = state.root === 'download' && !state.folder ? t('emptyInbox') : t('emptyShared');
    container.innerHTML = `<div class="empty-state">${escapeHtml(empty)}</div>`;
    return;
  }

  const admin = state.isAdmin;
  container.innerHTML = items.map((item) => {
    const p = escapeHtml(item.path);
    const name = escapeHtml(item.name);
    const selected = state.selection.has(item.path);
    const badges = [
      admin ? (item.hidden
        ? `<span class="file-status-badge badge-hidden">${escapeHtml(t('hidden'))}</span>`
        : `<span class="file-status-badge badge-distributed">${escapeHtml(t('distributing'))}</span>`) : '',
      item.mine && state.root === 'download' ? `<span class="file-status-badge badge-mine">${escapeHtml(t('mine'))}</span>` : ''
    ].join('');

    const adminButtons = admin ? `
      <button class="btn btn-secondary btn-sm" data-act="rename" title="${escapeHtml(t('rename'))}">✏️</button>
      ${state.root === 'download' ? `<button class="btn-toggle-dist" data-act="publish" title="${escapeHtml(t('bulkPublish'))}">📤</button>` : ''}
      <button class="btn-toggle-dist" data-act="toggle-hidden">${escapeHtml(item.hidden ? t('distribute') : t('hide'))}</button>
      <button class="btn btn-danger" data-act="delete" title="${escapeHtml(t('bulkDelete'))}">✕</button>` : '';

    const sub = item.isDir
      ? `📁 ${escapeHtml(t('itemsCount', { count: item.count || 0 }))}${item.sizeFormatted ? ` • ${escapeHtml(item.sizeFormatted)}` : ''} • ${new Date(item.mtime).toLocaleDateString()}`
      : `${escapeHtml(item.sizeFormatted)} • ${new Date(item.mtime).toLocaleString()}`;

    const revealButton = admin && state.isHost
      ? `<button class="btn btn-secondary btn-sm" data-act="reveal" title="${escapeHtml(t('reveal'))}">📂</button>` : '';

    const mainButtons = item.isDir
      ? `<button class="btn btn-primary" data-act="open">▶️ ${escapeHtml(t('open'))}</button>
         <button class="btn btn-secondary" data-act="zip">${escapeHtml(t('downloadZip'))}</button>`
      : `<a href="${escapeHtml(itemHref(state.root, item.path))}"${useResumable() ? ' data-act="resumable"' : ' download'} class="btn btn-primary">${escapeHtml(t('download'))}</a>
         <button class="btn btn-secondary" data-act="link">${escapeHtml(t('tunnelLink'))}</button>`;

    return `
      <div class="file-item${item.isDir ? ' folder-item' : ''}${selected ? ' is-selected' : ''}${item.hidden ? ' is-hidden' : ''}" data-path="${p}" data-dir="${item.isDir ? 1 : 0}">
        <label class="row-check"><input type="checkbox" data-act="select"${selected ? ' checked' : ''}></label>
        <div class="file-meta">
          <div class="file-icon"${item.isDir ? ' data-act="open"' : ''}>${getFileIcon(item.ext)}</div>
          <div class="file-text">
            <div class="file-name" title="${name}">
              ${item.isDir ? `<span class="folder-name-link" data-act="open">${name}</span>` : name}
              ${badges}
            </div>
            <div class="file-sub">${sub}</div>
          </div>
        </div>
        <div class="file-actions">${mainButtons}${revealButton}${adminButtons}</div>
      </div>`;
  }).join('');
}

function renderBulkBar() {
  const items = visibleItems();
  const count = state.selection.size;
  const all = $('selectAll');
  all.checked = items.length > 0 && items.every((i) => state.selection.has(i.path));
  all.indeterminate = count > 0 && !all.checked;
  all.disabled = !items.length;

  $('bulkCount').textContent = t('selectedCount', { count });
  $('bulkCount').classList.toggle('hidden', !count);
  $('bulkActions').classList.toggle('hidden', !count);
  for (const el of document.querySelectorAll('#bulkActions .admin-only')) el.classList.toggle('hidden', !state.isAdmin);
  $('btnBulkPublish').classList.toggle('hidden', !state.isAdmin || state.root !== 'download');
}

// Event delegation for the list and breadcrumbs (no inline handlers, no HTML injection).
$('filesList').addEventListener('click', (e) => {
  const actEl = e.target.closest('[data-act]');
  const row = e.target.closest('.file-item');
  if (!actEl || !row) return;
  const rel = row.dataset.path;
  const item = state.items.find((i) => i.path === rel);
  if (!item) return;
  switch (actEl.dataset.act) {
    case 'resumable':
      e.preventDefault();
      triggerDownload(actEl.getAttribute('href'));
      break;
    case 'select':
      if (actEl.checked) state.selection.add(rel); else state.selection.delete(rel);
      row.classList.toggle('is-selected', actEl.checked);
      renderBulkBar();
      break;
    case 'open': openFolder(rel); break;
    case 'reveal': revealItem(state.root, rel); break;
    case 'zip': downloadSelection([rel]); break;
    case 'link': copyToClipboard(`${location.origin}${itemUrl(state.root, rel)}`, t('directLinkCopied')); break;
    case 'rename': openRenameModal(rel, item.name); break;
    case 'toggle-hidden': setHidden([rel], !item.hidden); break;
    case 'delete': deleteItems([rel], item); break;
    case 'publish': publishItems([rel]); break;
    default:
  }
});

// Opens Explorer / Finder on the host computer.
async function revealItem(root, rel) {
  try {
    await api('POST', '/api/items/reveal', { root, path: rel });
  } catch (e) {
    alert(`${t('error')}: ${e.message}`);
  }
}

$('rootHint').addEventListener('click', (e) => {
  if (e.target.closest('[data-reveal]')) revealItem(state.root, state.folder);
});

// Where the last uploaded file(s) ended up.
let lastSaved = null; // { root, path, fullPath, count }

function renderSavedNotice() {
  const box = $('savedNotice');
  box.classList.toggle('hidden', !lastSaved);
  if (!lastSaved) return;
  const where = lastSaved.fullPath || `${rootLabel(lastSaved.root)} / ${lastSaved.path}`;
  const more = lastSaved.count > 1 ? ` (+${lastSaved.count - 1})` : '';
  $('savedText').innerHTML = `✅ ${escapeHtml(t('savedTo'))} <code>${escapeHtml(where)}</code>${escapeHtml(more)}`;
  $('btnSavedReveal').classList.toggle('hidden', !(state.isHost && state.isAdmin));
  $('btnSavedReveal').title = t('reveal');
}

$('btnSavedReveal').addEventListener('click', () => {
  if (lastSaved) revealItem(lastSaved.root, lastSaved.path);
});
$('btnSavedClose').addEventListener('click', () => {
  lastSaved = null;
  renderSavedNotice();
});

$('breadcrumbsBar').addEventListener('click', (e) => {
  const el = e.target.closest('[data-act="open"]');
  if (el) openFolder(el.dataset.path);
});

$('rootTabs').addEventListener('click', (e) => {
  const tab = e.target.closest('.root-tab');
  if (tab) switchRoot(tab.dataset.root);
});

$('selectAll').addEventListener('change', (e) => {
  for (const i of visibleItems()) {
    if (e.target.checked) state.selection.add(i.path); else state.selection.delete(i.path);
  }
  renderFiles();
  renderBulkBar();
});

$('bulkActions').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-bulk]');
  if (!btn) return;
  const paths = [...state.selection];
  switch (btn.dataset.bulk) {
    case 'download': downloadSelection(paths); break;
    case 'delete': deleteItems(paths); break;
    case 'hide': setHidden(paths, true); break;
    case 'show': setHidden(paths, false); break;
    case 'publish': publishItems(paths); break;
    case 'clear':
      state.selection.clear();
      renderFiles();
      renderBulkBar();
      break;
    default:
  }
});

$('searchInput').addEventListener('input', (e) => {
  state.filter = e.target.value;
  // Bulk actions must never touch items the user cannot see.
  const shown = new Set(visibleItems().map((i) => i.path));
  for (const p of state.selection) if (!shown.has(p)) state.selection.delete(p);
  renderFiles();
  renderBulkBar();
});

function triggerDownload(url) {
  // Chrome does not pass <a download> requests to the service worker, so resumable downloads
  // are started as a navigation of a hidden frame (the page itself stays where it is).
  if (url.startsWith('/__resumable/')) {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = url;
    document.body.appendChild(frame);
    return;
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function downloadSelection(paths) {
  if (!paths.length) return;
  const root = state.root;
  const only = paths.length === 1 ? state.items.find((i) => i.path === paths[0]) : null;
  if (only && !only.isDir) return triggerDownload(itemHref(root, only.path));

  try {
    if (serverStatus && serverStatus.isExternal) {
      // Internet: avoid one huge ZIP stream that a tunnel may cut.
      if (window.showDirectoryPicker && window.isSecureContext) return await downloadToFolder(root, paths);
      const list = await api('POST', '/api/collect', { root, paths });
      if (useResumable() && list.files.length <= 20) {
        for (const f of list.files) {
          triggerDownload(itemHref(root, f.path));
          await new Promise((r) => setTimeout(r, 400));
        }
        return;
      }
    }
    toast(t('zipPreparing'));
    const res = await api('POST', '/api/zip', { root, paths });
    triggerDownload(res.url);
  } catch (e) {
    if (e.name === 'AbortError') return; // folder picker dismissed / cancelled
    alert(`${t('error')}: ${e.message}`);
  }
}

// Chrome/Edge: write the selection (with its folder structure) straight into a folder the
// user picks, every file fetched as resumable ranges. Survives tunnel hiccups and reconnects.
let downloadAbort = null;
async function downloadToFolder(root, paths) {
  const dirHandle = await window.showDirectoryPicker({ id: 'idispenser', mode: 'readwrite' });
  const list = await api('POST', '/api/collect', { root, paths });
  const box = $('downloadProgress');
  const totalBytes = list.totalBytes || 1;
  let doneBytes = 0;
  let sample = { time: Date.now(), bytes: 0 };
  let speed = 0;
  downloadAbort = new AbortController();
  box.classList.remove('hidden');

  const render = (index, name) => {
    const now = Date.now();
    const dt = (now - sample.time) / 1000;
    if (dt >= 0.7) {
      const inst = (doneBytes - sample.bytes) / dt;
      speed = speed ? speed * 0.6 + inst * 0.4 : inst;
      sample = { time: now, bytes: doneBytes };
    }
    const pct = Math.min(100, Math.floor((doneBytes / totalBytes) * 100));
    $('downloadBar').style.width = `${pct}%`;
    $('downloadName').textContent = `⬇️ (${index}/${list.files.length}) ${name}`;
    $('downloadStats').textContent = `${pct}% • ${(doneBytes / 1048576).toFixed(1)}/${(totalBytes / 1048576).toFixed(1)} MB • 🚀 ${(speed / 1048576).toFixed(1)} MB/s`;
  };

  try {
    for (let i = 0; i < list.files.length; i++) {
      const f = list.files[i];
      const parts = f.name.split('/');
      let dir = dirHandle;
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
      const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const writable = await fileHandle.createWritable();
      render(i + 1, f.name);
      const url = itemUrl(root, f.path);
      const meta = f.size ? await rangedProbe(url) : null;
      if (!meta) {
        const res = await fetch(url, { credentials: 'same-origin' });
        await res.body.pipeTo(writable, { signal: downloadAbort.signal });
        doneBytes += f.size;
      } else {
        await rangedStream(url, meta, (n) => { doneBytes += n; render(i + 1, f.name); })
          .pipeTo(writable, { signal: downloadAbort.signal });
      }
    }
    $('downloadStats').textContent = `100% • ✅`;
    $('downloadBar').style.width = '100%';
  } finally {
    downloadAbort = null;
    setTimeout(() => box.classList.add('hidden'), 2500);
  }
}

$('btnCancelDownload').addEventListener('click', () => {
  if (downloadAbort) downloadAbort.abort();
});

async function deleteItems(paths, single) {
  if (!paths.length) return;
  let msg;
  if (single) msg = (single.isDir ? t('deleteFolderConfirm') : t('deleteConfirm')).replace('{name}', single.name);
  else msg = t('deleteManyConfirm', { count: paths.length });
  if (!confirm(msg)) return;
  try {
    const res = await api('POST', '/api/items/delete', { root: state.root, paths });
    reportResults(res.results);
    for (const p of paths) state.selection.delete(p);
    fetchFiles();
  } catch (e) {
    alert(`${t('deleteError')}: ${e.message}`);
  }
}

async function setHidden(paths, hidden) {
  try {
    await api('POST', '/api/items/visibility', { root: state.root, paths, hidden });
    fetchFiles();
  } catch (e) {
    alert(`${t('error')}: ${e.message}`);
  }
}

async function publishItems(paths) {
  if (!confirm(t('publishConfirm', { count: paths.length, folder: rootLabel('share') }))) return;
  try {
    const res = await api('POST', '/api/items/move', { fromRoot: 'download', paths, toRoot: 'share', toFolder: '' });
    reportResults(res.results);
    for (const p of paths) state.selection.delete(p);
    fetchFiles();
  } catch (e) {
    alert(`${t('error')}: ${e.message}`);
  }
}

// ---------------------------------------------------------------------------
// Folder / rename modals
// ---------------------------------------------------------------------------
$('btnNewFolder').addEventListener('click', () => {
  $('folderModal').classList.remove('hidden');
  const input = $('folderNameInput');
  input.value = 'New Folder';
  setTimeout(() => { input.focus(); input.select(); }, 50);
});

function closeFolderModal() { $('folderModal').classList.add('hidden'); }

async function submitCreateFolder() {
  const name = $('folderNameInput').value.trim();
  if (!name) return;
  try {
    await api('POST', '/api/folders', { root: state.root, parent: state.folder, name });
    closeFolderModal();
    fetchFiles();
  } catch (e) {
    alert(e.message);
  }
}
$('btnSubmitFolder').addEventListener('click', submitCreateFolder);
$('folderNameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitCreateFolder();
  if (e.key === 'Escape') closeFolderModal();
});

let renameTarget = '';
function openRenameModal(rel, currentName) {
  renameTarget = rel;
  $('renameModal').classList.remove('hidden');
  const input = $('renameInput');
  input.value = currentName;
  setTimeout(() => {
    input.focus();
    const dot = currentName.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : currentName.length);
  }, 50);
}
function closeRenameModal() {
  $('renameModal').classList.add('hidden');
  renameTarget = '';
}
async function submitRename() {
  const name = $('renameInput').value.trim();
  if (!name || !renameTarget) return;
  try {
    await api('POST', '/api/items/rename', { root: state.root, path: renameTarget, name });
    state.selection.delete(renameTarget);
    closeRenameModal();
    fetchFiles();
  } catch (e) {
    alert(e.message);
  }
}
$('btnSubmitRename').addEventListener('click', submitRename);
$('renameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitRename();
  if (e.key === 'Escape') closeRenameModal();
});

// ---------------------------------------------------------------------------
// Uploads: resumable, parallel chunks, retries with backoff
// ---------------------------------------------------------------------------
const uploadQueue = [];
let activeUpload = null;

function uploadTarget() {
  if (state.root === 'share' && !state.isAdmin) return { root: 'download', folder: '' };
  return { root: state.root, folder: state.folder };
}

function updateDropSubtitle() {
  const el = $('dropSubtitle');
  if (!el) return;
  const target = uploadTarget();
  const where = target.root === 'download' && !state.isAdmin
    ? t('uploadTargetInbox')
    : `${t('uploadTarget')} ${rootLabel(target.root)}${target.folder ? ` / ${target.folder}` : ''}`;
  el.innerHTML = `${escapeHtml(t('dropSubtitle'))} • <strong>${escapeHtml(where)}</strong>`;
}

const dropzone = $('dropzone');
const fileInput = $('fileInput');
dropzone.addEventListener('click', (e) => {
  if (e.target.closest('#uploadProgressContainer')) return;
  fileInput.click();
});
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer.files.length) enqueueUploads(e.dataTransfer.files);
});
fileInput.addEventListener('change', () => {
  if (fileInput.files.length) enqueueUploads(fileInput.files);
  fileInput.value = '';
});
$('btnCancelUpload').addEventListener('click', (e) => {
  e.stopPropagation();
  cancelUploads();
});

window.addEventListener('beforeunload', (e) => {
  if (activeUpload || uploadQueue.length) {
    e.preventDefault();
    e.returnValue = t('leaveWarning');
  }
});

function enqueueUploads(fileList) {
  const target = uploadTarget();
  for (const file of fileList) uploadQueue.push({ file, ...target });
  if (target.root !== state.root) switchRoot(target.root);
  if (!activeUpload) processQueue();
  else renderUploadQueue();
}

function cancelUploads() {
  uploadQueue.length = 0;
  if (activeUpload) activeUpload.cancel();
}

function renderUploadQueue() {
  if (activeUpload) activeUpload.render();
}

async function processQueue() {
  const box = $('uploadProgressContainer');
  box.classList.remove('hidden');
  let total = uploadQueue.length;
  let index = 0;
  let saved = 0;
  while (uploadQueue.length) {
    const job = uploadQueue.shift();
    index++;
    total = Math.max(total, index + uploadQueue.length);
    activeUpload = new ChunkedUpload(job, index, () => index + uploadQueue.length);
    try {
      await activeUpload.run();
      lastSaved = { ...activeUpload.result, count: ++saved };
      renderSavedNotice();
    } catch (e) {
      if (e.name === 'AbortError') {
        $('uploadSpeed').textContent = t('uploadCancelled');
        break;
      }
      alert(`${t('uploadFailed')}: ${job.file.name}\n${e.message}`);
    }
  }
  activeUpload = null;
  setTimeout(() => {
    if (activeUpload) return;
    box.classList.add('hidden');
    $('uploadProgressBar').style.width = '0%';
  }, 1500);
  fetchFiles();
}

class ChunkedUpload {
  constructor(job, position, getTotal) {
    this.job = job;
    this.file = job.file;
    this.position = position;
    this.getTotal = getTotal;
    this.cancelled = false;
    this.xhrs = new Set();
    this.inflight = new Map();
    this.doneBytes = 0;
    this.lastSample = { time: Date.now(), bytes: 0 };
    this.speed = 0;
    this.status = '';
    const external = serverStatus ? serverStatus.isExternal : false;
    // Over the internet: small requests that finish well within tunnel time limits
    // (Serveo cuts any request after ~10 s and caps bandwidth at ~1 MB/s). Parallelism
    // starts at 4 and drops to 1 if requests keep breaking, so each one gets the whole
    // bandwidth and finishes in time. On the LAN: big chunks.
    this.chunkSize = (external ? 2 : 16) * 1024 * 1024;
    this.concurrency = external ? 4 : 3;
    this.allowed = this.concurrency;
    this.workers = 0;
  }

  cancel() {
    this.cancelled = true;
    for (const xhr of this.xhrs) xhr.abort();
    if (this.id) api('DELETE', `/api/uploads/${this.id}`).catch(() => {});
  }

  checkCancelled() {
    if (this.cancelled) {
      const err = new Error('cancelled');
      err.name = 'AbortError';
      throw err;
    }
  }

  chunkLength(i) {
    return Math.min(this.chunkSize, this.file.size - i * this.chunkSize);
  }

  render() {
    const size = this.file.size || 1;
    let loaded = this.doneBytes;
    for (const v of this.inflight.values()) loaded += v;
    loaded = Math.min(loaded, size);
    const pct = this.file.size ? Math.floor((loaded / size) * 100) : 100;

    const now = Date.now();
    const dt = (now - this.lastSample.time) / 1000;
    if (dt >= 0.7) {
      const instant = Math.max(0, (loaded - this.lastSample.bytes) / dt);
      this.speed = this.speed ? this.speed * 0.6 + instant * 0.4 : instant;
      this.lastSample = { time: now, bytes: loaded };
    }
    const mb = (b) => (b / 1048576).toFixed(1);
    const eta = this.speed > 0 ? Math.ceil((size - loaded) / this.speed) : 0;
    const etaText = eta > 3600 ? `${Math.floor(eta / 3600)}h ${Math.ceil((eta % 3600) / 60)}m` : eta > 60 ? `${Math.ceil(eta / 60)}m` : `${eta}s`;

    $('uploadProgressBar').style.width = `${pct}%`;
    $('uploadFileName').textContent = `${t('uploading')} (${this.position}/${this.getTotal()}) ${this.file.name}`;
    $('uploadSpeed').textContent = this.status ||
      `${pct}% (${mb(loaded)}/${mb(size)} MB) • 🚀 ${mb(this.speed)} MB/s • ~${etaText} ${t('remaining')}`;
  }

  async run() {
    this.render();
    const session = await this.withRetry(() => api('POST', '/api/uploads', {
      root: this.job.root,
      folder: this.job.folder,
      name: this.file.name,
      size: this.file.size,
      lastModified: this.file.lastModified,
      chunkSize: this.chunkSize
    }));
    this.id = session.id;
    this.chunkSize = session.chunkSize;
    const received = new Set(session.received);
    for (const i of received) this.doneBytes += this.chunkLength(i);

    const pending = [];
    for (let i = 0; i < session.totalChunks; i++) if (!received.has(i)) pending.push(i);

    const worker = async () => {
      this.workers++;
      try {
        while (pending.length) {
          this.checkCancelled();
          if (this.workers > this.allowed) return; // back off after repeated breaks
          const index = pending.shift();
          await this.withRetry(() => this.sendChunk(index));
          this.doneBytes += this.chunkLength(index);
          this.inflight.delete(index);
          this.render();
        }
      } finally {
        this.workers--;
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, pending.length) }, worker));
    this.checkCancelled();

    this.result = await this.withRetry(() => api('POST', `/api/uploads/${this.id}/complete`, {}));
    this.status = `100% • ${t('uploadSuccess')}`;
    $('uploadProgressBar').style.width = '100%';
    this.render();
  }

  sendChunk(index) {
    return new Promise((resolve, reject) => {
      const start = index * this.chunkSize;
      const blob = this.file.slice(start, start + this.chunkLength(index));
      const xhr = new XMLHttpRequest();
      this.xhrs.add(xhr);
      xhr.open('PUT', `/api/uploads/${this.id}/${index}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.timeout = 180000;
      xhr.upload.onprogress = (e) => {
        this.inflight.set(index, e.loaded);
        this.render();
      };
      const fail = (message, status) => {
        this.xhrs.delete(xhr);
        this.inflight.delete(index);
        const err = new Error(message);
        err.status = status;
        reject(err);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          this.xhrs.delete(xhr);
          return resolve();
        }
        let msg = `HTTP ${xhr.status}`;
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch (_) { /* not json */ }
        fail(msg, xhr.status);
      };
      xhr.onerror = () => fail('Network error', 0);
      xhr.ontimeout = () => fail('Timeout', 0);
      xhr.onabort = () => fail('Aborted', -1);
      xhr.send(blob);
    });
  }

  // Network errors, tunnel reconnects and 5xx are retried with exponential backoff
  // (up to ~5 minutes in total); client errors (4xx) fail immediately.
  async withRetry(fn) {
    for (let attempt = 1; ; attempt++) {
      this.checkCancelled();
      try {
        const result = await fn();
        if (this.status) {
          this.status = '';
          this.render();
        }
        return result;
      } catch (e) {
        this.checkCancelled();
        const retryable = !e.status || e.status >= 500 || e.status === 409 || e.status === 429;
        if (!retryable || attempt >= 12) throw e;
        if (!e.status) this.allowed = Math.max(1, this.allowed - 1); // connection broke: fewer parallel requests
        const delay = Math.min(30000, 1000 * 2 ** (attempt - 1));
        this.status = `⚠️ ${t('retrying')} (${attempt}) ${e.message}`;
        this.render();
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Roles, status, tunnel
// ---------------------------------------------------------------------------
function updateRoleUI() {
  const badge = $('myRoleBadge');
  badge.textContent = state.isAdmin ? t('roleAdmin') : t('roleUser');
  badge.className = `role-badge${state.isAdmin ? ' role-admin' : ''}`;
  $('adminPanel').classList.toggle('hidden', !state.isAdmin);
  $('btnSound').classList.toggle('hidden', !state.isAdmin);
  updateSoundButton();
  $('tunnelCard').classList.toggle('hidden', !state.isAdmin);
  if (state.isAdmin && mapInstance) setTimeout(() => mapInstance.invalidateSize(), 200);
  $('filesSectionTitleText').textContent = state.isAdmin ? t('filesAdminTitle') : t('filesUserTitle');
  $('btnNewFolder').classList.toggle('hidden', !state.isAdmin);
}

function updateStatusUI(status) {
  serverStatus = status;
  state.isHost = !!status.isHost;
  if (typeof status.isAdmin === 'boolean' && status.isAdmin !== state.isAdmin) {
    state.isAdmin = status.isAdmin;
    updateRoleUI();
  }
  if (status.sessionId) mySessionId = status.sessionId;

  $('networkGrid').style.display = (status.isExternal || status.requiresPin) && !state.isAdmin ? 'none' : 'grid';
  renderLanAccess();
  updateRoleUI();
  if (status.localUrl) $('localUrlInput').value = status.localUrl;
  if (status.tunnel) updateTunnelStatusUI(status.tunnel);
  renderFileView();
}

// Who gets what on the local network, and the PIN other devices have to enter.
function renderLanAccess() {
  if (!serverStatus) return;
  const key = { pin: 'wifiDescPin', guest: 'wifiDescGuest', admin: 'wifiDesc' }[serverStatus.lanAccess] || 'wifiDesc';
  setText('lblWifiDesc', t(key));
  $('lanPinRow').classList.toggle('hidden', !serverStatus.lanPin);
  setText('lblLanPin', t('lanPin'));
  setText('lanPinDisplay', serverStatus.lanPin || '');
  setText('btnNewLanPin', t('newPin'));
  $('btnNewLanPin').classList.toggle('hidden', !serverStatus.isHost);
}

$('btnNewLanPin').addEventListener('click', async () => {
  if (!confirm(t('newPinConfirm'))) return;
  try {
    await api('POST', '/api/admin/lan-pin', {});
  } catch (e) {
    alert(`${t('error')}: ${e.message}`);
  }
});

let lastTunnelError = null;

function updateTunnelStatusUI(tunnel) {
  if (!tunnel) return;
  const btn = $('btnToggleTunnel');
  const active = $('tunnelActiveBlock');
  const loading = $('tunnelLoadingBlock');
  const providerRow = $('providerRow');
  const on = tunnel.enabled || tunnel.active || tunnel.connecting;

  btn.disabled = false;
  btn.className = on ? (tunnel.active ? 'btn btn-danger' : 'btn btn-secondary') : 'btn btn-primary';
  btn.textContent = on ? t('tunnelTurnOff') : t('tunnelTurnOn');
  providerRow.classList.toggle('hidden', on);
  loading.classList.toggle('hidden', !(on && !tunnel.active));
  active.classList.toggle('hidden', !tunnel.active);

  if (tunnel.active) {
    $('tunnelStatusText').textContent = t('tunnelActive');
    $('tunnelUrlInput').value = tunnel.url || '';
    $('tunnelPinDisplay').textContent = tunnel.pin || '----';
  } else if (on) {
    $('tunnelStatusText').textContent = t('tunnelConnecting');
    $('tunnelLoadingMsg').textContent = tunnel.error || t('startingTunnel');
  } else {
    $('tunnelStatusText').textContent = t('tunnelOff');
    if (tunnel.error && tunnel.error !== lastTunnelError) alert(`${t('error')}: ${tunnel.error}`);
  }
  lastTunnelError = tunnel.error || null;
  if (tunnel.provider && $('tunnelProviderSelect').value !== tunnel.provider && !on) {
    $('tunnelProviderSelect').value = tunnel.provider;
  }
}

$('btnToggleTunnel').addEventListener('click', async () => {
  $('btnToggleTunnel').disabled = true;
  try {
    await api('POST', '/api/tunnel/toggle', { provider: $('tunnelProviderSelect').value });
  } catch (e) {
    alert(e.message);
    $('btnToggleTunnel').disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Admin dashboard: map + sessions
// ---------------------------------------------------------------------------
function getPingClass(ping) {
  if (typeof ping !== 'number' || ping <= 0 || ping < 50) return 'ping-good';
  return ping < 150 ? 'ping-fair' : 'ping-poor';
}

function initAdminMap(homeGeo) {
  if (typeof L === 'undefined' || mapInstance) return;
  mapInstance = L.map('adminMap', { zoomControl: false, attributionControl: false })
    .setView([(homeGeo && homeGeo.lat) || 50.45, (homeGeo && homeGeo.lon) || 30.52], 4);
  L.control.zoom({ position: 'bottomleft' }).addTo(mapInstance);
  // OSM tile policy: requests must carry a Referer and the map must show attribution.
  // The page itself uses "Referrer-Policy: no-referrer" (keeps ?pin= links private),
  // so tiles override it and send only the origin.
  L.control.attribution({ position: 'topright', prefix: false }).addTo(mapInstance);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
  }).addTo(mapInstance);
}

function dotIcon(color, size) {
  return L.divIcon({
    className: 'map-custom-icon',
    html: `<div style="background:${color}; width:${size}px; height:${size}px; border-radius:50%; border:2px solid #fff; box-shadow:0 0 8px ${color};"></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2]
  });
}

function updateMapMarkers(users, homeGeo) {
  if (!state.isAdmin) return;
  initAdminMap(homeGeo);
  if (!mapInstance) return;
  mapMarkers.forEach((m) => mapInstance.removeLayer(m));
  mapMarkers = [];

  if (homeGeo && homeGeo.lat && homeGeo.lon) {
    mapMarkers.push(L.marker([homeGeo.lat, homeGeo.lon], { icon: dotIcon('#06b6d4', 16) }).addTo(mapInstance)
      .bindPopup(`<b>💻 ${escapeHtml(t('serverMarker'))}</b><br>${escapeHtml(homeGeo.city || '')}, ${escapeHtml(homeGeo.country || '')}`));
  }

  for (const u of users || []) {
    if (!u.geo || !u.geo.lat || !u.geo.lon) continue;
    const jitter = () => (u.isLocal ? (Math.random() - 0.5) * 0.05 : 0);
    const transfers = (u.transfers || []).map((tr) =>
      `⚡ <b>${escapeHtml(tr.type === 'upload' ? t('transferUploading') : t('transferDownloading'))}</b>: ${escapeHtml(tr.fileName)} (${tr.percent}% • ${escapeHtml(tr.speedFormatted)})`).join('<br>');
    const popup = `
      <div style="font-family:sans-serif; font-size:12px; line-height:1.5; color:#111;">
        <strong>${escapeHtml(u.geo.countryCode ? `[${u.geo.countryCode}] ` : '')}${escapeHtml(u.geo.city || '')}, ${escapeHtml(u.geo.country || '')}</strong><br>
        <b>IP:</b> ${escapeHtml(u.ip)}<br>
        <b>${escapeHtml(t('device'))}</b> ${escapeHtml(`${u.device} (${u.os} • ${u.browser})`)}<br>
        <b>${escapeHtml(t('role'))}</b> ${escapeHtml(u.role === 'admin' ? t('roleAdmin') : t('roleUser'))}<br>
        <b>${escapeHtml(t('network'))}</b> ${escapeHtml(u.isLocal ? t('homeWifi') : t('internet'))}<br>
        <b>${escapeHtml(t('ping'))}:</b> ${typeof u.ping === 'number' ? `${u.ping} ms` : '< 1 ms'}
        ${transfers ? `<div style="margin-top:6px; padding-top:6px; border-top:1px solid #ddd; font-size:11px;">${transfers}</div>` : ''}
      </div>`;
    mapMarkers.push(L.marker([u.geo.lat + jitter(), u.geo.lon + jitter()], { icon: dotIcon(u.role === 'admin' ? '#f59e0b' : '#f43f5e', 14) })
      .addTo(mapInstance).bindPopup(popup));
  }
}

function renderAdminStats(stats) {
  lastAdminStats = stats;
  renderAdminUsers(stats.users);
  updateMapMarkers(stats.users, stats.homeGeo);
}

function renderAdminUsers(users) {
  if (!state.isAdmin) return;
  const container = $('adminUsersList');
  let local = 0;
  let guests = 0;
  let transfersCount = 0;

  if (!users || !users.length) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(t('noActiveConnections'))}</div>`;
  } else {
    container.innerHTML = users.map((u) => {
      if (u.isLocal) local++; else guests++;
      const isAdmin = u.role === 'admin';
      const pingStr = typeof u.ping === 'number' ? `${u.ping} ms` : '< 1 ms';
      const action = u.isHost || (u.isLocal && serverStatus && serverStatus.lanAccess === 'admin')
        ? `<span class="badge badge-wifi">${escapeHtml(t(u.isHost ? 'thisPc' : 'localWifiAdmin'))}</span>`
        : `<button class="btn btn-sm ${isAdmin ? 'btn-danger' : 'btn-promote'}" data-role-sid="${escapeHtml(u.sessionId)}" data-role="${isAdmin ? 'user' : 'admin'}">${escapeHtml(isAdmin ? t('revokeAdmin') : t('makeAdmin'))}</button>`;
      const transfers = u.transfers || [];
      transfersCount += transfers.length;
      const transfersHtml = transfers.length
        ? `<div class="user-transfers-box">${transfers.map((tr) => {
          const up = tr.type === 'upload';
          return `
            <div class="transfer-item ${up ? 'transfer-upload' : 'transfer-download'}">
              <div class="transfer-info">
                <span class="transfer-name" title="${escapeHtml(tr.fileName)}">${up ? '⬆️' : '⬇️'} <strong>${escapeHtml(up ? t('transferUploading') : t('transferDownloading'))}</strong>: ${escapeHtml(tr.fileName)}</span>
                <span class="transfer-stats"><strong>${tr.percent}%</strong>${tr.speedFormatted ? ` • 🚀 ${escapeHtml(tr.speedFormatted)}` : ''}</span>
              </div>
              <div class="transfer-bar-bg"><div class="transfer-bar-fill ${up ? 'fill-upload' : 'fill-download'}" style="width:${tr.percent}%;"></div></div>
            </div>`;
        }).join('')}</div>`
        : `<div class="user-idle-status">💤 ${escapeHtml(t('idle'))}</div>`;

      return `
        <div class="user-card">
          <div class="user-card-header">
            <div class="user-identity">
              <span class="country-pill">${escapeHtml(u.geo?.countryCode || (u.isLocal ? 'LAN' : 'NET'))}</span>
              <div>
                <div class="user-ip">${escapeHtml(u.ip)} ${u.sessionId === mySessionId ? `<span style="color:var(--accent-cyan); font-size:11px;">${escapeHtml(t('you'))}</span>` : ''}</div>
                <div class="user-city">${escapeHtml(u.geo?.city || 'Local Network')}, ${escapeHtml(u.geo?.country || '')}</div>
              </div>
            </div>
            <span class="role-badge ${isAdmin ? 'role-admin' : ''}">${escapeHtml(isAdmin ? t('roleAdmin') : t('roleUser'))}</span>
          </div>
          <div class="user-details">
            <div class="user-meta-row">
              <span>📱 ${escapeHtml(`${u.device} • ${u.os} • ${u.browser}`)}</span>
              <span class="user-ping-pill ${getPingClass(u.ping)}">📶 ${pingStr}</span>
            </div>
            <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(t('connectedAt'))} ${new Date(u.connectedAt).toLocaleTimeString()}</div>
            ${transfersHtml}
          </div>
          <div class="user-actions">${action}</div>
        </div>`;
    }).join('');
  }

  setText('statActiveCount', (users || []).length);
  setText('statLocalCount', local);
  setText('statGuestCount', guests);
  setText('statTransferCount', transfersCount);
}

$('adminUsersList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-role-sid]');
  if (!btn) return;
  try {
    await api('POST', '/api/admin/role', { sessionId: btn.dataset.roleSid, role: btn.dataset.role });
  } catch (err) {
    alert(err.message);
  }
});

// ---------------------------------------------------------------------------
// Sound notifications
// ---------------------------------------------------------------------------
let soundEnabled = localStorage.getItem('dispenser_sound') !== 'off';
let audioCtx = null;
let lastSoundAt = 0;

// Browsers allow audio only after the user has interacted with the page.
function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audioCtx = audioCtx || new Ctx();
  if (audioCtx.state === 'suspended') audioCtx.resume();
}
document.addEventListener('pointerdown', unlockAudio);
document.addEventListener('keydown', unlockAudio);

// Two short tones: rising for an upload to this PC, falling for a download.
function playTransferSound(type) {
  if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
  if (Date.now() - lastSoundAt < 2000) return; // many files at once make one sound
  lastSoundAt = Date.now();
  const notes = type === 'upload' ? [660, 990] : [990, 660];
  notes.forEach((freq, i) => {
    const start = audioCtx.currentTime + i * 0.15;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.2, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + 0.15);
  });
}

function updateSoundButton() {
  const btn = $('btnSound');
  btn.textContent = soundEnabled ? '🔔' : '🔕';
  btn.title = t(soundEnabled ? 'soundOn' : 'soundOff');
  btn.setAttribute('aria-pressed', String(soundEnabled));
}

$('btnSound').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  localStorage.setItem('dispenser_sound', soundEnabled ? 'on' : 'off');
  updateSoundButton();
  unlockAudio();
  if (soundEnabled && audioCtx) {
    lastSoundAt = 0;
    audioCtx.resume().then(() => playTransferSound('upload')); // sample of the sound
  }
});

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------
let ws = null;
let currentPing = null;
let pingTimer = null;

function connectWs() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`);
  ws.onopen = () => {
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'client_ping', t: Date.now(), ping: currentPing }));
    }, 3000);
  };
  ws.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch (_) { return; }
    switch (msg.type) {
      case 'server_pong': {
        currentPing = Math.max(1, Date.now() - msg.t);
        setText('pingValue', `${currentPing} ms`);
        const badge = $('pingBadge');
        badge.classList.remove('ping-good', 'ping-fair', 'ping-poor');
        badge.classList.add(getPingClass(currentPing));
        break;
      }
      case 'auth_required': showPinModal(); break;
      case 'hello':
      case 'status':
        updateStatusUI(msg.data);
        if (msg.type === 'hello' && !msg.data.requiresPin) fetchFiles();
        break;
      case 'role_changed':
        state.isAdmin = msg.data.role === 'admin';
        updateRoleUI();
        fetchFiles();
        break;
      case 'files_changed':
        if (!msg.data || !msg.data.roots || msg.data.roots.includes(state.root)) fetchFiles();
        break;
      case 'transfer_started':
        if (state.isAdmin) playTransferSound(msg.data.type);
        break;
      case 'admin_stats':
        if (state.isAdmin) renderAdminStats(msg.data);
        break;
      default:
    }
  };
  ws.onclose = (event) => {
    clearInterval(pingTimer);
    if (event.code === 4003) return location.reload(); // access was revoked
    setTimeout(connectWs, 2000);
  };
}

// ---------------------------------------------------------------------------
// PIN
// ---------------------------------------------------------------------------
function showPinModal() {
  $('pinOverlay').classList.remove('hidden');
  setTimeout(() => $('pinInput').focus(), 100);
}

async function verifyPin(pinValue) {
  const pin = (pinValue || $('pinInput').value).trim();
  if (!pin) return false;
  try {
    await api('POST', '/api/auth/pin', { pin });
    $('pinOverlay').classList.add('hidden');
    $('pinError').classList.add('hidden');
    location.replace(location.pathname); // drop ?pin= from the address bar and reconnect authenticated
    return true;
  } catch (e) {
    const err = $('pinError');
    err.textContent = e.status === 429 ? t('tooManyAttempts', { sec: (e.data && e.data.retryAfter) || 60 }) : t('pinError');
    err.classList.remove('hidden');
    $('pinInput').value = '';
    $('pinInput').focus();
    return false;
  }
}

$('btnSubmitPin').addEventListener('click', () => verifyPin());
$('pinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') verifyPin(); });

// ---------------------------------------------------------------------------
// Clipboard, QR, donate
// ---------------------------------------------------------------------------
function copyToClipboard(text, message) {
  const done = () => toast(message || t('linkCopied'));
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

// navigator.clipboard is unavailable on plain-http LAN addresses.
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch (_) { prompt('Copy:', text); }
  ta.remove();
}

function copyText(id) { copyToClipboard($(id).value); }

function copyShareText() {
  const url = $('tunnelUrlInput').value;
  const pin = $('tunnelPinDisplay').textContent;
  copyToClipboard(`📂 iDispenser:\n${t('tunnelLink')}: ${url}\nPIN: ${pin}`, t('shareCopied'));
}

function showQr(title, src) {
  if (!src) return;
  $('qrModalTitle').textContent = title;
  $('qrModalImg').src = src;
  $('qrModal').classList.remove('hidden');
}
$('btnShowLocalQr').addEventListener('click', () => showQr(t('qrLocalTitle'), serverStatus && serverStatus.localQr));
$('btnShowTunnelQr').addEventListener('click', () => showQr(t('qrTunnelTitle'), serverStatus && serverStatus.tunnel && serverStatus.tunnel.qrCode));
function closeQrModal() { $('qrModal').classList.add('hidden'); }

function openDonateModal() { $('donateModal').classList.remove('hidden'); }
function closeDonateModal() { $('donateModal').classList.add('hidden'); }
function copyDonateEmail() { copyToClipboard('mercooler666@gmail.com', t('emailCopied')); }

$('langSelect').addEventListener('change', (e) => setLanguage(e.target.value));

// Expose handlers used by inline attributes in index.html.
Object.assign(window, { copyText, copyShareText, closeQrModal, openDonateModal, closeDonateModal, copyDonateEmail, closeFolderModal, closeRenameModal });

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('SW registration failed', e));
  // Re-render links once the worker takes control (first visit).
  navigator.serviceWorker.addEventListener('controllerchange', () => renderFiles());
  // Keep the worker alive while it streams long downloads.
  setInterval(() => {
    if (navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('keepalive');
  }, 20000);
}

async function init() {
  registerServiceWorker();
  const queryPin = new URLSearchParams(location.search).get('pin') || (location.hash.startsWith('#pin=') ? location.hash.slice(5) : '');
  try {
    const status = await api('GET', '/api/status');
    setLanguage(detectLanguage(status.clientCountryCode || status.countryCode));
    updateStatusUI(status);
    if (status.requiresPin) {
      if (!queryPin || !(await verifyPin(queryPin))) showPinModal();
      return;
    }
    fetchFiles();
  } catch (e) {
    console.error('Init error', e);
    setLanguage(detectLanguage());
  } finally {
    connectWs();
  }
}

init();
