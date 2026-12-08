// End-to-end smoke test: starts the server (or a built executable) on temporary folders
// and checks the main scenarios over HTTP.
//
//   npm test                          -> node server.js
//   npm test -- dist/iDispenser/iDispenser

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.argv[2] && path.resolve(process.argv[2]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idispenser-test-'));
const PORT = 15950;
const base = `http://127.0.0.1:${PORT}`;

const server = spawn(exe || process.execPath, exe ? [] : [path.join(ROOT, 'server.js')], {
  env: {
    ...process.env,
    IDISPENSER_PORT: String(PORT),
    IDISPENSER_PUBLIC_PORT: String(PORT + 1),
    IDISPENSER_SHARE_DIR: path.join(dir, 'share'),
    IDISPENSER_DOWNLOAD_DIR: path.join(dir, 'download'),
    IDISPENSER_DATA_DIR: path.join(dir, 'data'),
    IDISPENSER_OPEN_BROWSER: 'false'
  }
});
let log = '';
server.stdout.on('data', (d) => { log += d; });
server.stderr.on('data', (d) => { log += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookie = 'dispenser_sid=smoketest01';
const call = (url, { json, headers, ...options } = {}) => fetch(base + url, {
  ...options,
  headers: { cookie, ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
  ...(json ? { method: 'POST', body: JSON.stringify(json) } : {})
});
const step = (name) => console.log(`✓ ${name}`);

try {
  for (let i = 0; ; i++) {
    try {
      if ((await call('/api/health')).ok) break;
    } catch (_) { /* not listening yet */ }
    assert.ok(i < 100 && server.exitCode === null, 'server did not start');
    await sleep(200);
  }
  step('server starts');

  for (const file of ['/', '/app.js', '/style.css', '/sw.js']) assert.equal((await call(file)).status, 200, file);
  const status = await (await call('/api/status')).json();
  assert.equal(status.isAdmin, true);
  assert.equal(status.lanAccess, 'pin');
  assert.match(status.lanPin, /^\d{6}$/);
  step('web interface and status');

  const data = randomBytes(3 * 1024 * 1024 + 7);
  const upload = await (await call('/api/uploads', { json: { root: 'share', name: 'tést file.bin', size: data.length, chunkSize: 1048576 } })).json();
  for (let i = 0; i < upload.totalChunks; i++) {
    const res = await call(`/api/uploads/${upload.id}/${i}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: data.subarray(i * upload.chunkSize, (i + 1) * upload.chunkSize)
    });
    assert.equal(res.status, 200);
  }
  const saved = await (await call(`/api/uploads/${upload.id}/complete`, { json: {} })).json();
  assert.ok(fs.readFileSync(saved.fullPath).equals(data));
  step('chunked upload');

  const url = `/api/dl/share/${encodeURIComponent(saved.path)}`;
  assert.ok(Buffer.from(await (await call(url)).arrayBuffer()).equals(data));
  const range = await call(url, { headers: { range: 'bytes=100-199' } });
  assert.equal(range.status, 206);
  assert.ok(Buffer.from(await range.arrayBuffer()).equals(data.subarray(100, 200)));
  assert.equal((await call('/api/dl/share/..%2F..%2Fdata%2Fstate.json')).status, 400);
  step('download, ranges, path traversal');

  fs.mkdirSync(path.join(dir, 'share', 'sub'));
  fs.writeFileSync(path.join(dir, 'share', 'sub', 'a.txt'), 'hello');
  const nested = await call('/api/dl/share/sub/a.txt');
  assert.equal(await nested.text(), 'hello');
  const ticket = await (await call('/api/zip', { json: { root: 'share', paths: ['sub', saved.path] } })).json();
  const zip = Buffer.from(await (await call(ticket.url)).arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.length > data.length);
  step('nested files and ZIP');

  const proxied = { 'x-forwarded-for': '203.0.113.5' }; // not the host any more
  assert.equal((await call('/api/files', { headers: proxied })).status, 401);
  const login = await call('/api/auth/pin', { json: { pin: status.lanPin }, headers: proxied });
  assert.equal(login.status, 200);
  step('network PIN');

  assert.equal((await call('/api/admin/quota', { headers: proxied })).status, 401);
  assert.equal((await call('/api/admin/quota', { json: { limit: -1 } })).status, 400);
  assert.equal((await call('/api/admin/quota', { json: { limit: 1000 } })).status, 200);
  const inbox = (name, size) => call('/api/uploads', { json: { root: 'download', name, size } });
  assert.equal((await inbox('big.bin', 1001)).status, 507);
  assert.equal((await inbox('first.bin', 600)).status, 200);
  assert.equal((await inbox('first.bin', 600)).status, 200); // resuming does not count twice
  assert.equal((await inbox('second.bin', 600)).status, 507); // unfinished uploads count
  assert.equal((await call('/api/admin/quota', { json: { limit: 0 } })).status, 200);
  assert.equal((await inbox('second.bin', 600)).status, 200);
  step('inbox size limit');

  console.log('All checks passed.');
} catch (e) {
  console.error(e);
  console.error(log);
  process.exitCode = 1;
} finally {
  server.kill();
  await new Promise((r) => (server.exitCode !== null ? r() : server.once('exit', r)));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
