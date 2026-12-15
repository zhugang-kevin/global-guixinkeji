'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const THEME = path.resolve(ROOT, process.env.DORJEA_OS2_THEME_DIR || 'dorjea-theme-os2');
const OUT_DIR = path.join(ROOT, 'shopify-dorjea');
const schema = JSON.parse(fs.readFileSync(path.join(THEME, 'config/settings_schema.json'), 'utf8'));
const version = schema[0].theme_version;
const zipName = `dorjea-os2-${version}.zip`;
const zipPath = path.join(OUT_DIR, zipName);
const candidate = process.argv.includes('--candidate');
const manifestPath = path.join(OUT_DIR, candidate ? 'dorjea-os2-' + version + '.manifest.json' : 'dorjea-os2.manifest.json');
const folders = ['assets', 'config', 'layout', 'locales', 'sections', 'snippets', 'templates'];

fs.mkdirSync(OUT_DIR, { recursive: true });
if (candidate && (fs.existsSync(zipPath) || fs.existsSync(manifestPath))) {
  throw new Error('This candidate version already exists. Choose a new theme version.');
}
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

const result = spawnSync('python', ['-m', 'zipfile', '-c', zipPath, ...folders], {
  cwd: THEME,
  encoding: 'utf8'
});
if (result.status !== 0) {
  console.error(result.stdout || '');
  console.error(result.stderr || '');
  process.exit(result.status || 1);
}

const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return walk(full, base);
  return [path.relative(base, full).replace(/\\/g, '/')];
});

const files = folders.flatMap((folder) => walk(path.join(THEME, folder), THEME)).sort();
const fileManifest = files.map((rel) => {
  const buffer = fs.readFileSync(path.join(THEME, rel));
  return {
    path: rel,
    bytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex')
  };
});

const zipBuffer = fs.readFileSync(zipPath);
const manifest = {
  theme: 'DORJEA OS2',
  version,
  built_at: new Date().toISOString(),
  file_count: files.length,
  zip_bytes: zipBuffer.length,
  zip_sha256: crypto.createHash('sha256').update(zipBuffer).digest('hex'),
  fingerprint: crypto.createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 16),
  files: fileManifest
};
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

console.log(`Theme: ${THEME}`);
console.log(`Version: ${version}`);
console.log(`Files: ${files.length}`);
console.log(`ZIP: ${zipPath}`);
console.log(`ZIP bytes: ${zipBuffer.length}`);
console.log(`ZIP sha256: ${manifest.zip_sha256}`);
console.log(`Manifest: ${manifestPath}`);
