// Builds the unpacked Chrome extension into dist/chrome from the Firefox sources.
// --env also copies the X_* keys from .env (local development only, never for publishing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist', 'chrome');
const DIRS = ['background', 'content', 'icons', 'options', 'popup', 'shared', 'sidebar', 'vendor'];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const d of DIRS) fs.cpSync(path.join(ROOT, d), path.join(OUT, d), { recursive: true });

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const icons = Object.fromEntries([16, 32, 48, 128].map((n) => [n, `icons/icon-${n}.png`]));
const scripts = manifest.background.scripts;

manifest.icons = icons;
manifest.action.default_icon = icons;
manifest.permissions = [...manifest.permissions.map((p) => (p === 'menus' ? 'contextMenus' : p)), 'sidePanel'];
manifest.background = { service_worker: 'service-worker.js' };
manifest.side_panel = { default_path: manifest.sidebar_action.default_panel };
manifest.minimum_chrome_version = '116';
delete manifest.sidebar_action;
delete manifest.browser_specific_settings;

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'service-worker.js'), `importScripts(\n${scripts.map((s) => `  '${s}'`).join(',\n')}\n);\n`);

const envFile = path.join(ROOT, '.env');
if (process.argv.includes('--env') && fs.existsSync(envFile)) {
  const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^\s*(export\s+)?X_[A-Z0-9_]+\s*=/.test(l));
  fs.writeFileSync(path.join(OUT, '.env'), lines.join('\n') + '\n');
}
console.log('Built ' + path.relative(ROOT, OUT));
