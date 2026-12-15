'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const THEME_ROOT = path.join(ROOT, 'dorjea-theme');
const PACKAGE_DIR = path.join(ROOT, 'shopify-dorjea');
/* 清单文件必须能指名：dorjea-theme 的源码已经往前走了，默认清单还停在 1.5.0，
   直接跑会把"版本配错"报成"包坏了"。设 DORJEA_EDITORIAL_MANIFEST 才能验对的那一份。 */
const MANIFEST = path.join(PACKAGE_DIR, path.basename(String(process.env.DORJEA_EDITORIAL_MANIFEST || 'dorjea-editorial.manifest.json')));
const now = new Date();
const BUILD_DATE = String(now.getFullYear()) + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
const DEPLOYMENT_ENTRY_FILES = [
  'server/platform-api.js',
  'server/package.json',
  'docs/shopify-taxonomy-subset.json',
  'tools/validate-dorjea-theme.js',
  'tools/verify-dorjea-package.js',
  'tools/dorjea-report-scheduler.js',
  'tools/dorjea-audit-agent.js',
  'tools/dorjea-monitor.js',
  'tools/dorjea-finance-weekly.js',
  'tools/dorjea-continuous-monitor.js'
];

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}
function fingerprint(entries) {
  return sha256(JSON.stringify(entries.map(file => ({ filename: file.filename, sha256: file.sha256 }))
    .sort((a, b) => a.filename.localeCompare(b.filename))));
}
function walk(root, base = root) {
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Package contains a symbolic link: ' + full);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile() && entry.name !== '.DS_Store') {
      out.push({ filename: path.relative(base, full).split(path.sep).join('/'), bytes: fs.readFileSync(full) });
    }
  }
  return out.sort((a, b) => a.filename.localeCompare(b.filename));
}
function describe(files) {
  const entries = files.map(file => ({ filename: file.filename, bytes: file.bytes.length, sha256: sha256(file.bytes) }));
  return { fileCount: entries.length, fingerprint: fingerprint(entries), files: entries };
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function readZip(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0 || end + 22 > buffer.length) throw new Error('ZIP end record missing');
  if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6)) throw new Error('Multi-disk ZIP is unsupported');
  const count = buffer.readUInt16LE(end + 10);
  const centralSize = buffer.readUInt32LE(end + 12);
  const centralStart = buffer.readUInt32LE(end + 16);
  if (count === 0xffff || centralStart + centralSize > end) throw new Error('ZIP64 or invalid central directory is unsupported');
  let cursor = centralStart;
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid ZIP central header ' + i);
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const nameBytes = buffer.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = nameBytes.toString('utf8');
    if (!name || name.includes('\\') || name.startsWith('/') || name.split('/').includes('..')) throw new Error('Unsafe ZIP path: ' + name);
    if (files.has(name)) throw new Error('Duplicate ZIP entry: ' + name);
    cursor += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (flags & 1) throw new Error('Encrypted ZIP entry is unsupported: ' + name);
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid ZIP local header: ' + name);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(start, start + compressedSize);
    if (compressed.length !== compressedSize) throw new Error('Truncated ZIP entry: ' + name);
    let bytes;
    try { bytes = method === 0 ? Buffer.from(compressed) : method === 8 ? zlib.inflateRawSync(compressed) : null; }
    catch (e) { throw new Error('ZIP decompression failed: ' + name + ': ' + e.message); }
    if (!bytes || bytes.length !== size || crc32(bytes) !== expectedCrc) throw new Error('ZIP size/CRC mismatch: ' + name);
    files.set(name, bytes);
  }
  if (cursor !== centralStart + centralSize) throw new Error('ZIP central directory size mismatch');
  return files;
}
function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.filename, 'utf8');
    const compressed = zlib.deflateRawSync(file.bytes, { level: 9 });
    const crc = crc32(file.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(((2026 - 1980) << 9) | (11 << 5) | 27, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(((2026 - 1980) << 9) | (11 << 5) | 27, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(file.bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}
function octal(value, length) {
  const text = value.toString(8).padStart(length - 1, '0');
  if (text.length > length - 1) throw new Error('TAR numeric field overflow');
  return text + '\0';
}
function tarHeader(file) {
  const name = Buffer.from(file.filename, 'utf8');
  if (name.length > 100) throw new Error('TAR path is too long: ' + file.filename);
  const header = Buffer.alloc(512);
  name.copy(header, 0);
  header.write(octal(0o644, 8), 100);
  header.write(octal(0, 8), 108);
  header.write(octal(0, 8), 116);
  header.write(octal(file.bytes.length, 12), 124);
  header.write(octal(0, 12), 136);
  header.fill(0x20, 148, 156);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  return header;
}
function makeTarGz(files) {
  const chunks = [];
  for (const file of files) {
    chunks.push(tarHeader(file), file.bytes);
    const padding = (512 - (file.bytes.length % 512)) % 512;
    if (padding) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9, mtime: 0 });
}
function readTarGz(buffer) {
  const tar = zlib.gunzipSync(buffer);
  const files = new Map();
  let cursor = 0;
  while (cursor + 512 <= tar.length) {
    const header = tar.subarray(cursor, cursor + 512);
    if (header.every(byte => byte === 0)) break;
    const stored = header.subarray(148, 156).toString('ascii').replace(/[\0 ]/g, '');
    const checksum = header.reduce((sum, byte) => sum + byte, 0) - header.subarray(148, 156).reduce((sum, byte) => sum + byte, 0) + (0x20 * 8);
    if (!/^[0-7]+$/.test(stored) || parseInt(stored, 8) !== checksum) throw new Error('TAR header checksum mismatch at ' + cursor);
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const filename = prefix ? prefix + '/' + name : name;
    if (!filename || filename.includes('\\') || filename.startsWith('/') || filename.split('/').includes('..')) throw new Error('Unsafe TAR path: ' + filename);
    const sizeField = header.subarray(124, 136).toString('ascii').replace(/[\0 ]/g, '');
    if (!/^[0-7]+$/.test(sizeField)) throw new Error('Invalid TAR size: ' + filename);
    const size = parseInt(sizeField, 8);
    const type = String.fromCharCode(header[156]);
    const start = cursor + 512;
    if (start + size > tar.length) throw new Error('Truncated TAR entry: ' + filename);
    if (files.has(filename)) throw new Error('Duplicate TAR entry: ' + filename);
    if (type === '0' || type === '\0') files.set(filename, Buffer.from(tar.subarray(start, start + size)));
    cursor = start + Math.ceil(size / 512) * 512;
  }
  return files;
}
function compare(actual, expected, label, errors) {
  const actualNames = [...actual.keys()].sort();
  const expectedNames = expected.map(file => file.filename).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    errors.push(label + ' filename set mismatch');
    return;
  }
  for (const file of expected) {
    if (!actual.get(file.filename).equals(file.bytes)) errors.push(label + ' content mismatch: ' + file.filename);
  }
}
function themeInfo() {
  const schema = JSON.parse(fs.readFileSync(path.join(THEME_ROOT, 'config', 'settings_schema.json'), 'utf8'));
  const info = schema.find(group => group && group.name === 'theme_info');
  if (!info || !/^\d+\.\d+\.\d+$/.test(String(info.theme_version || ''))) throw new Error('theme_info.theme_version must be semver');
  return { name: String(info.theme_name || ''), version: String(info.theme_version) };
}
function deploymentFiles(themeFiles) {
  const files = new Map();
  function add(filename) {
    const full = path.resolve(ROOT, filename);
    const relative = path.relative(ROOT, full).split(path.sep).join('/');
    if (relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('Deployment source escapes package root: ' + filename);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error('Deployment source missing: ' + relative);
    if (files.has(relative)) return;
    files.set(relative, { filename: relative, bytes: fs.readFileSync(full) });
    if (!relative.endsWith('.js')) return;
    const source = files.get(relative).bytes.toString('utf8');
    const re = /\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    let match;
    while ((match = re.exec(source))) {
      const base = path.resolve(path.dirname(full), match[1]);
      const dependency = [base, base + '.js', path.join(base, 'index.js')]
        .find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (!dependency) throw new Error('Unresolved deployment dependency in ' + relative + ': ' + match[1]);
      add(path.relative(ROOT, dependency));
    }
  }
  for (const filename of DEPLOYMENT_ENTRY_FILES) add(filename);
  for (const file of walk(path.join(ROOT, 'app'))) add(path.relative(ROOT, path.join(ROOT, 'app', file.filename)));
  for (const file of themeFiles) files.set('dorjea-theme/' + file.filename, { filename: 'dorjea-theme/' + file.filename, bytes: file.bytes });
  return [...files.values()].sort((a, b) => a.filename.localeCompare(b.filename));
}
function writeOutput(filename, bytes) {
  const target = path.join(PACKAGE_DIR, filename);
  const tmp = target + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, bytes);
  try { fs.renameSync(tmp, target); }
  catch (e) {
    if (process.platform !== 'win32' || !['EPERM', 'EEXIST', 'EACCES'].includes(e.code)) throw e;
    fs.copyFileSync(tmp, target);
    fs.unlinkSync(tmp);
  }
}
function build() {
  const info = themeInfo();
  const themeFiles = walk(THEME_ROOT);
  const deployment = deploymentFiles(themeFiles);
  const zipName = 'dorjea-editorial-' + info.version + '.zip';
  const tarName = 'global-theme-package-' + BUILD_DATE + '.tar.gz';
  const zip = makeZip(themeFiles);
  const tar = makeTarGz(deployment);
  const manifest = {
    schemaVersion: 1,
    theme: Object.assign({ name: info.name, version: info.version, zip: zipName, zipSha256: sha256(zip) }, describe(themeFiles)),
    deployment: Object.assign({ archive: tarName, archiveSha256: sha256(tar) }, describe(deployment))
  };
  writeOutput(zipName, zip);
  writeOutput(tarName, tar);
  writeOutput(path.basename(MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
  console.log('Built ' + zipName + ' (' + zip.length + ' bytes)');
  console.log('Built ' + tarName + ' (' + tar.length + ' bytes)');
  console.log('Theme fingerprint: ' + manifest.theme.fingerprint);
  console.log('Deployment fingerprint: ' + manifest.deployment.fingerprint);
}
function verify() {
  const errors = [];
  const info = themeInfo();
  const themeFiles = walk(THEME_ROOT);
  const deployment = deploymentFiles(themeFiles);
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); }
  catch (e) { throw new Error('Manifest missing or invalid: ' + e.message); }
  /* 版本对不上时，逐文件比对只会报十几条"内容不一致"，把人说偏——真正的问题只有一个：
     拿的是旧清单。所以先停在这里，把要问的问题问清楚。
     另外 shopify-dorjea 里并存两种清单：本工具 --build 出的 schemaVersion=1（含 deployment TAR），
     和 tools/os2/pack-151.js 出的扁平清单（theme 是个字符串，没有 TAR）。后者这里验不了。 */
  if (typeof manifest.theme === 'string' || manifest.schemaVersion !== 1) {
    throw new Error('清单格式不对：' + path.basename(MANIFEST) + ' 不是本工具 --build 出的包（theme 是字符串或缺 schemaVersion），'
      + '它来自 tools/os2/pack-151.js，只有 zip 哈希没有 deployment TAR。这条线请用 '
      + 'node tools/dorjea-theme-upload.js --verify-only <主题名或ID> 做逐字节回读。');
  }
  if (manifest.theme.version !== info.version) {
    throw new Error('清单版本 ' + manifest.theme.version + ' ≠ 源码树版本 ' + info.version + '（' + path.basename(THEME_ROOT) + '）。'
      + '别再往下逐文件比，先定要验哪一份：DORJEA_EDITORIAL_MANIFEST=<对应清单文件名>');
  }
  if (manifest.schemaVersion !== 1) errors.push('Unsupported manifest schema');
  if (!manifest.theme || manifest.theme.name !== info.name || manifest.theme.version !== info.version) errors.push('Manifest theme identity/version mismatch');
  const themeSummary = describe(themeFiles);
  const deploymentSummary = describe(deployment);
  if (!manifest.theme || manifest.theme.fileCount !== themeSummary.fileCount || manifest.theme.fingerprint !== themeSummary.fingerprint) errors.push('Theme source fingerprint mismatch');
  if (!manifest.deployment || manifest.deployment.fileCount !== deploymentSummary.fileCount || manifest.deployment.fingerprint !== deploymentSummary.fingerprint) errors.push('Deployment source fingerprint mismatch');
  if (!manifest.theme || manifest.theme.zip !== 'dorjea-editorial-' + info.version + '.zip') errors.push('Theme ZIP version filename mismatch');
  const zipName = manifest.theme && manifest.theme.zip;
  const tarName = manifest.deployment && manifest.deployment.archive;
  if (!zipName || !tarName) throw new Error('Manifest archive names missing');
  const zipPath = path.join(PACKAGE_DIR, zipName);
  const tarPath = path.join(PACKAGE_DIR, tarName);
  if (path.dirname(path.resolve(zipPath)) !== PACKAGE_DIR || path.dirname(path.resolve(tarPath)) !== PACKAGE_DIR) errors.push('Manifest archive path escapes package directory');
  const zip = fs.readFileSync(zipPath);
  const tar = fs.readFileSync(tarPath);
  if (!manifest.theme || manifest.theme.zipSha256 !== sha256(zip)) errors.push('Theme ZIP archive hash mismatch');
  if (!manifest.deployment || manifest.deployment.archiveSha256 !== sha256(tar)) errors.push('Deployment archive hash mismatch');
  compare(readZip(zip), themeFiles, 'Theme ZIP', errors);
  compare(readTarGz(tar), deployment, 'Deployment TAR', errors);
  console.log('Package root: ' + PACKAGE_DIR);
  console.log('Manifest: ' + path.basename(MANIFEST) + '（源码目录 ' + path.basename(THEME_ROOT) + '；换清单用 DORJEA_EDITORIAL_MANIFEST）');
  console.log('Theme: ' + info.name + ' ' + info.version);
  console.log('Theme files: ' + themeSummary.fileCount + '; fingerprint: ' + themeSummary.fingerprint);
  console.log('Deployment files: ' + deploymentSummary.fileCount + '; fingerprint: ' + deploymentSummary.fingerprint);
  console.log('ZIP SHA-256: ' + sha256(zip));
  console.log('Deployment SHA-256: ' + sha256(tar));
  console.log('Errors: ' + errors.length);
  for (const error of errors) console.log('FAIL ' + error);
  if (errors.length) process.exitCode = 1;
  else console.log('PASS');
}

module.exports = { readTarGz };
if (require.main === module) {
  try {
    if (process.argv.includes('--build')) build();
    verify();
  } catch (error) {
    console.error('Package consistency FAILED: ' + error.message);
    process.exitCode = 1;
  }
}
