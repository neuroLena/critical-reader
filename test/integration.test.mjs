// End-to-end wiring test without a browser: the real background.js runs in a vm with a fake
// `browser` API, the real content scripts run in jsdom, and fetch() pretends to be the NVIDIA API.
// It checks that messages, state, anchoring, highlights and the similarity mock fit together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { ROOT, BACKGROUND_FILES, plain } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

function memoryArea(onChange) {
  const data = {};
  return {
    data,
    async get(keys) {
      if (keys == null) return { ...data };
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(obj) {
      const changes = {};
      for (const [k, v] of Object.entries(obj)) { changes[k] = { newValue: v }; data[k] = structuredClone(v); }
      onChange && onChange(changes);
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete data[k];
    }
  };
}

function setup({ fixture = 'sample-article-en.html', url = 'https://news.example/bike-lanes', envFile = '' } = {}) {
  // ---------- page (jsdom) ----------
  const dom = new JSDOM(read('test/fixtures/' + fixture), { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  // Minimal CSS Custom Highlight API so highlight.js runs its real code path.
  w.eval(`window.CSS = { highlights: new Map() }; window.Highlight = class extends Set { constructor(...r) { super(r); this.priority = 0; } };`);

  const local = memoryArea((changes) => contentStorageListeners.forEach((l) => l(changes, 'local')));
  const session = memoryArea();
  const contentStorageListeners = [];
  let contentListener = null;
  const broadcasts = [];

  w.browser = {
    runtime: {
      onMessage: { addListener: (fn) => { contentListener = fn; } },
      sendMessage: async (m) => { broadcasts.push(m); }
    },
    storage: { local, onChanged: { addListener: (fn) => contentStorageListeners.push(fn) } }
  };

  // ---------- background (vm) ----------
  const listeners = {};
  const injected = { css: '', files: [] };
  const fetchLog = [];
  const browser = {
    storage: { local, session },
    scripting: {
      executeScript: async ({ func, files }) => {
        if (func) return [{ result: !!w.__crReaderReady }];
        for (const f of files) { injected.files.push(f); w.eval(read(f)); }
        return files.map(() => ({ result: undefined }));
      },
      insertCSS: async ({ css }) => { injected.css += css; }
    },
    tabs: {
      sendMessage: async (tabId, msg) => {
        assert.ok(contentListener, 'content script not injected before messaging');
        return structuredClone(await contentListener(structuredClone(msg)));
      },
      query: async () => [{ id: 1 }],
      onRemoved: { addListener: () => {} },
      onUpdated: { addListener: () => {} }
    },
    runtime: {
      getURL: (p) => 'moz-extension://test-uuid/' + p,
      onMessage: { addListener: (fn) => { listeners.message = fn; } },
      onInstalled: { addListener: () => {} },
      sendMessage: async (m) => { broadcasts.push(structuredClone(m)); },
      getPlatformInfo: async () => ({})
    },
    permissions: { contains: async () => true },
    menus: { create: () => {}, onClicked: { addListener: () => {} } },
    commands: { onCommand: { addListener: () => {} } },
    sidebarAction: { open: async () => {} }
  };

  const ok = (payload) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)) });
  const fakeFetch = async (url, opts = {}) => {
    url = String(url);
    if (url.startsWith('moz-extension://')) {
      return envFile && url.endsWith('/.env') ? ok(envFile) : { ok: false, status: 404, headers: { get: () => null }, text: async () => '' };
    }
    if (url.startsWith('https://api.x.com/')) {
      fetchLog.push({ url, headers: opts.headers });
      const q = new URL(url).searchParams.get('query');
      const data = q.includes('Stop the war on drivers')
        ? [{ id: '3001', text: "Stop the war on drivers! Sign the petition before it's too late.", created_at: '2026-11-29T08:00:00.000Z', conversation_id: '3001' }]
        : [];
      return ok({ data });
    }
    const body = JSON.parse(opts.body);
    fetchLog.push({ url, body });
    let payload;
    if (url.endsWith('/embeddings')) {
      payload = { data: body.input.map((t, i) => ({ embedding: [1, i === 0 ? 1 : 0.9 - i * 0.2, 0.1] })) };
    } else {
      // Pretend to be the model: flag the first 6 words of each sentence that contains "reckless" or "Either".
      const user = body.messages[1].content;
      const issues = [];
      for (const m of user.matchAll(/\[(s\d+)\](?: \(heading\))? (.+)/g)) {
        if (/reckless|Either we stop/.test(m[2])) {
          issues.push({ segment_id: m[1], quote: m[2].split(' ').slice(0, 6).join(' '), type: /Either/.test(m[2]) ? 'false_dilemma' : 'loaded_language', severity: 2, confidence: 0.85, speaker: 'author', explanation: 'test', reader_question: 'q?', charitable_reading: 'c' });
        }
      }
      payload = { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ issues }) } }] };
    }
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(payload) };
  };

  const ctx = { console, setTimeout, clearTimeout, setInterval, clearInterval, URL, AbortController, structuredClone, fetch: fakeFetch, browser };
  vm.createContext(ctx);
  for (const f of [...BACKGROUND_FILES, 'background/background.js']) vm.runInContext(read(f), ctx, { filename: f });

  return {
    w, local, session, broadcasts, injected, fetchLog,
    send: (msg) => listeners.message(msg, {}),
    toPage: (msg) => contentListener(msg),
    async settings(s) { await local.set({ settings: { ...s } }); },
    async waitFor(pred, ms = 5000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const st = session.data['tab:1'];
        if (st && pred(st)) return plain(st);
        await tick(20);
      }
      throw new Error('timeout; last state: ' + JSON.stringify(session.data['tab:1'])?.slice(0, 400));
    },
    stopKeepAlive() { /* timers are unref'd by test end */ }
  };
}

test('full flow without API key: quick checks only', async () => {
  const env = setup();
  await env.settings({ apiKey: '' });
  await env.send({ type: 'cr:analyze', tabId: 1 });
  const st = await env.waitFor((s) => s.status === 'done' || s.status === 'error');
  assert.equal(st.status, 'done', st.error);
  assert.ok(st.issues.length > 0);
  assert.ok(st.issues.every((i) => i.source === 'heuristic'));
  assert.ok(st.notes.some((n) => /No NVIDIA API key/.test(n)));
  assert.equal(env.fetchLog.length, 0);
  assert.ok(env.injected.css.includes('::highlight(cr-fallacy)'));
  assert.ok(Object.values(st.anchors).every((a) => a === 'exact'), JSON.stringify(st.anchors));
  assert.ok(env.w.CSS.highlights.has('cr-signal'));
  assert.ok(env.broadcasts.some((b) => b.type === 'cr:state'));
});

test('full flow with (fake) NVIDIA API: AI issues anchored, highlighted, cached', async () => {
  const env = setup();
  await env.settings({ apiKey: 'nvapi-test', maxChunkChars: 800 });
  await env.send({ type: 'cr:analyze', tabId: 1 });
  const st = await env.waitFor((s) => s.status === 'done' || s.status === 'error');
  assert.equal(st.status, 'done', st.error);
  const ai = st.issues.filter((i) => i.source === 'ai');
  assert.deepEqual(ai.map((i) => i.type).sort(), ['false_dilemma', 'loaded_language']);
  for (const i of ai) assert.equal(st.anchors[i.id], 'exact', i.quote);
  assert.ok(st.progress.total > 1, 'page should be split into several requests');
  assert.equal(st.model, 'nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.ok(env.w.CSS.highlights.has('cr-fallacy'));
  assert.ok(env.w.CSS.highlights.has('cr-manipulation'));
  const req = env.fetchLog[0];
  assert.equal(req.url, 'https://integrate.api.nvidia.com/v1/chat/completions');
  assert.ok(req.body.nvext.guided_json);

  // second run hits the cache
  const before = env.fetchLog.length;
  await env.send({ type: 'cr:analyze', tabId: 1 });
  const st2 = await env.waitFor((s) => s.status === 'done' && s.fromCache);
  assert.equal(env.fetchLog.length, before);
  assert.equal(st2.issues.filter((i) => i.source === 'ai').length, 2);

  // focusing an issue from the sidebar
  const id = st2.issues.find((i) => i.source === 'ai').id;
  assert.equal((await env.toPage({ type: 'cr:focus', id })).ok, true);
  assert.ok(env.w.CSS.highlights.has('cr-active'));
  assert.equal((await env.toPage({ type: 'cr:focus', id: 'nope' })).ok, false);

  // confidence filter from the sidebar hides AI highlights
  await env.local.set({ viewFilter: { hidden: ['signal'], minConfidence: 0.9 } });
  await tick(30);
  assert.ok(!env.w.CSS.highlights.has('cr-fallacy'));
  assert.ok(!env.w.CSS.highlights.has('cr-signal'));
});

test('similar-content mockup runs after analysis and uses NVIDIA embeddings when a key exists', async () => {
  const env = setup();
  await env.settings({ apiKey: 'nvapi-test' });
  await env.send({ type: 'cr:analyze', tabId: 1 });
  await env.waitFor((s) => s.status === 'done');
  await env.send({ type: 'cr:findSimilar', tabId: 1 });
  const st = await env.waitFor((s) => s.similar && s.similar.status !== 'running');
  assert.equal(st.similar.status, 'done', st.similar.error);
  assert.equal(st.similar.results.length, 3);
  assert.equal(st.similar.results[0].verdict.key, 'copy');
  assert.ok(st.similar.results.every((r) => typeof r.cosine === 'number'));
  assert.ok(env.fetchLog.some((f) => f.url.endsWith('/embeddings') && f.body.model === 'nvidia/llama-nemotron-embed-1b-v2'));
});

test('selection-only analysis via message', async () => {
  const env = setup({ fixture: 'sample-article-ru.html' });
  await env.settings({ apiKey: '' });
  const p = [...env.w.document.querySelectorAll('article p')].find((x) => x.textContent.includes('Либо мы'));
  const range = env.w.document.createRange();
  range.selectNodeContents(p);
  env.w.getSelection().addRange(range);
  await env.send({ type: 'cr:analyze', tabId: 1, selectionOnly: true });
  const st = await env.waitFor((s) => s.status === 'done' || s.status === 'error');
  assert.equal(st.status, 'done', st.error);
  assert.equal(st.segmentCount, 1);
  assert.equal(st.language, 'ru');
});

test('readable error when there is nothing to analyse', async () => {
  const env = setup();
  await env.settings({ apiKey: '' });
  await env.send({ type: 'cr:analyze', tabId: 1, selectionOnly: true }); // nothing selected
  const st = await env.waitFor((s) => s.status === 'error');
  assert.match(st.error, /No text selected/);
});

test('X thread: analysed from the page, authors attached, copy search uses the token from .env', async () => {
  const env = setup({ fixture: 'x-thread.html', url: 'https://x.com/alice_m/status/1001', envFile: 'GITHUB_TOKEN=ghp_x\nX_BEARER_TOKEN=TOKEN123\n' });
  await env.settings({ apiKey: '' });
  const status = await env.send({ type: 'cr:envStatus' });
  assert.equal(status.xToken, true);
  assert.equal(status.preview, 'TOKE\u2026N123');

  await env.send({ type: 'cr:analyze', tabId: 1 });
  const st = await env.waitFor((s) => s.status === 'done' || s.status === 'error');
  assert.equal(st.status, 'done', st.error);
  assert.equal(st.site, 'x');
  assert.equal(st.x.mainAuthor, '@alice_m');
  const dup = st.issues.filter((i) => i.type === 'signal_duplicate_post');
  assert.deepEqual(dup.map((i) => i.post.author).sort(), ['@dana_88', '@erin_k22']);
  assert.ok(st.issues.every((i) => i.post && i.post.author), 'every finding knows its post');
  assert.ok(st.notes.some((n) => /Show more/.test(n)));

  await env.send({ type: 'cr:findSimilar', tabId: 1 });
  const st2 = await env.waitFor((s) => s.similar && s.similar.status !== 'running');
  assert.equal(st2.similar.status, 'done', st2.similar.error);
  assert.equal(st2.similar.provider, 'x');
  const xCalls = env.fetchLog.filter((f) => f.url.startsWith('https://api.x.com/'));
  assert.ok(xCalls.length >= 2 && xCalls.length <= 3);
  assert.equal(xCalls[0].headers.Authorization, 'Bearer TOKEN123');
  assert.equal(st2.similar.results[0].verdict.key, 'copy');
  assert.equal(st2.similar.results[0].url, 'https://x.com/i/web/status/3001');
});

test('X thread without a token: similar search falls back to the mock and says why', async () => {
  const env = setup({ fixture: 'x-thread.html', url: 'https://x.com/alice_m/status/1001' });
  await env.settings({ apiKey: '' });
  await env.send({ type: 'cr:analyze', tabId: 1 });
  await env.waitFor((s) => s.status === 'done');
  await env.send({ type: 'cr:findSimilar', tabId: 1 });
  const st = await env.waitFor((s) => s.similar && s.similar.status !== 'running');
  assert.equal(st.similar.provider, 'mock');
  assert.match(st.similar.embedNote, /X_BEARER_TOKEN/);
  assert.equal(env.fetchLog.filter((f) => f.url.startsWith('https://api.x.com/')).length, 0);
});

test('X feed page: friendly error', async () => {
  const env = setup({ fixture: 'x-thread.html', url: 'https://x.com/home' });
  await env.settings({ apiKey: '' });
  await env.send({ type: 'cr:analyze', tabId: 1 });
  const st = await env.waitFor((s) => s.status === 'error');
  assert.match(st.error, /open a single post/i);
});
