// Builds a standalone iDispenser executable (no Node.js needed on the target PC)
// using Node's Single Executable Applications (SEA):
//
//   1. esbuild bundles server.js + all dependencies into one CommonJS file
//   2. the UI (public/) is embedded as SEA assets
//   3. Node generates the SEA blob, which postject injects into a copy of node.exe
//   4. the result is packed with a starter "share" folder into a release zip
//
// Usage: npm run build:exe   ->   dist/iDispenser-<version>-<platform>-<arch>.zip

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';

import { ZipArchive } from 'archiver';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const [major] = process.versions.node.split('.').map(Number);
if (major < 20) throw new Error(`Node.js 20+ is required to build (current ${process.version})`);

const isWin = process.platform === 'win32';
const target = `${isWin ? 'win' : process.platform}-${process.arch}`;
const DIST = path.join(ROOT, 'dist');
const BUILD = path.join(DIST, 'build');
const APP_DIR = path.join(DIST, 'iDispenser');
const exeName = isWin ? 'iDispenser.exe' : 'iDispenser';
const exePath = path.join(APP_DIR, exeName);

const step = (msg) => console.log(`\n▶ ${msg}`);

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(path.join(APP_DIR, 'share'), { recursive: true });

step('Bundling server with esbuild');
await esbuild.build({
  entryPoints: [path.join(ROOT, 'server.js')],
  outfile: path.join(BUILD, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: `node${major}`,
  external: ['fsevents'], // optional macOS-only dependency of chokidar
  legalComments: 'none',
  logLevel: 'warning'
});

step('Collecting UI assets');
const assets = {};
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs);
    else assets[path.relative(ROOT, abs).split(path.sep).join('/')] = abs;
  }
};
walk(path.join(ROOT, 'public'));
console.log(`  ${Object.keys(assets).length} files`);

step('Generating SEA blob');
const seaConfig = path.join(BUILD, 'sea-config.json');
const blob = path.join(BUILD, 'sea-prep.blob');
fs.writeFileSync(seaConfig, JSON.stringify({
  main: path.join(BUILD, 'server.cjs'),
  output: blob,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  assets
}, null, 2));
execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' });

step(`Creating ${exeName} from ${process.execPath}`);
fs.copyFileSync(process.execPath, exePath);
if (!isWin) fs.chmodSync(exePath, 0o755);

if (isWin) {
  step('Setting icon and version info');
  const { rcedit } = await import('rcedit');
  const version = pkg.version.split('.').concat(['0', '0', '0']).slice(0, 4).join('.');
  await rcedit(exePath, {
    icon: path.join(ROOT, 'app.ico'),
    'file-version': version,
    'product-version': version,
    'version-string': {
      ProductName: 'iDispenser',
      FileDescription: 'iDispenser - fast LAN & internet file sharing',
      CompanyName: 'iDispenser',
      OriginalFilename: exeName,
      InternalFilename: 'iDispenser',
      LegalCopyright: `MIT License, ${pkg.author || ''}`.trim()
    }
  });
}

step('Injecting application into the executable');
const { inject } = require('postject');
await inject(exePath, 'NODE_SEA_BLOB', fs.readFileSync(blob), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  machoSegmentName: process.platform === 'darwin' ? 'NODE_SEA' : undefined
});
if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', exePath]);

step('Adding starter files');
fs.copyFileSync(path.join(ROOT, 'share', 'Welcome.txt'), path.join(APP_DIR, 'share', 'Welcome.txt'));
fs.copyFileSync(path.join(ROOT, 'config.example.json'), path.join(APP_DIR, 'config.example.json'));
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(APP_DIR, 'LICENSE.txt'));
fs.writeFileSync(path.join(APP_DIR, 'README.txt'), [
  'iDispenser - fast LAN & internet file sharing',
  '',
  `1. Run ${exeName} (no Node.js installation needed).`,
  '   Windows SmartScreen may warn about an unknown publisher: More info -> Run anyway.',
  '2. The browser opens http://localhost:5050 automatically.',
  '3. Files in the "share" folder are shared; uploads from users land in "download".',
  '',
  'To change folders or ports, copy config.example.json to config.json and edit it.',
  'Close the console window or press Ctrl+C to stop the server.',
  ''
].join('\r\n'));

step('Packing release zip');
const zipPath = path.join(DIST, `iDispenser-${pkg.version}-${target}.zip`);
await new Promise((resolve, reject) => {
  const out = fs.createWriteStream(zipPath);
  const zip = new ZipArchive({ zlib: { level: 9 } });
  out.on('close', resolve);
  zip.on('error', reject);
  zip.pipe(out);
  zip.directory(APP_DIR, 'iDispenser');
  zip.finalize();
});

const mb = (p) => `${(fs.statSync(p).size / 1048576).toFixed(1)} MB`;
console.log(`\n✅ ${path.relative(ROOT, exePath)} (${mb(exePath)})`);
console.log(`✅ ${path.relative(ROOT, zipPath)} (${mb(zipPath)})`);
