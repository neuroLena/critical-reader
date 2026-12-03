// Loads the extension's classic scripts into Node so the pure logic can be tested
// without a browser. Background code -> vm context; page code -> jsdom window.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

export const BACKGROUND_FILES = [
  'shared/platform.js',
  'shared/taxonomy.js',
  'shared/util.js',
  'background/env.js',
  'background/heuristics.js',
  'background/providers/nvidia.js',
  'background/providers/x.js',
  'background/analyze.js',
  'background/similarity.js'
];

export function loadBackground(overrides = {}) {
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, URL, AbortController,
    fetch: async () => { throw new Error('fetch not stubbed'); },
    ...overrides
  };
  vm.createContext(ctx);
  for (const f of BACKGROUND_FILES) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}

export const CONTENT_FILES = [
  'vendor/Readability.js',
  'shared/taxonomy.js',
  'shared/util.js',
  'content/sites/x.js',
  'content/extract.js',
  'content/anchor.js'
];

export function loadPage(fixture, url = 'https://news.example/article') {
  const html = read(path.join('test/fixtures', fixture));
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  for (const f of CONTENT_FILES) dom.window.eval(read(f));
  return dom.window;
}

// Cross-realm objects -> plain JSON for deepEqual.
export const plain = (x) => JSON.parse(JSON.stringify(x));
