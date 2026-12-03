// Background orchestrator: injects the page scripts, runs heuristics + LLM analysis,
// keeps per-tab state in storage.session and broadcasts updates to the sidebar.

const CONTENT_FILES = [
  'shared/platform.js',
  'vendor/Readability.js',
  'shared/taxonomy.js',
  'shared/util.js',
  'content/sites/x.js',
  'content/extract.js',
  'content/anchor.js',
  'content/highlight.js',
  'content/card.js',
  'content/content.js'
];
const NVIDIA_ORIGIN = 'https://integrate.api.nvidia.com/*';
const CACHE_LIMIT = 40;

const states = new Map(); // tabId -> state (in-memory mirror of storage.session)
const jobs = new Map();   // tabId -> AbortController
const jobIds = new Map(); // tabId -> id of the job that owns the tab's state (blocks stale writes)

// ---------------- settings ----------------

async function getSettings() {
  const { settings } = await CRApi.storage.local.get('settings');
  return { ...CRAnalyze.DEFAULT_SETTINGS, ...(settings || {}) };
}

// ---------------- state ----------------

function newState(tabId) {
  return {
    tabId,
    status: 'idle',
    url: '',
    title: '',
    lang: '',
    extractor: '',
    segmentCount: 0,
    truncated: false,
    selectionOnly: false,
    model: '',
    language: '',
    progress: { done: 0, total: 0 },
    issues: [],
    anchors: {},
    seq: 0,
    errors: [],
    notes: [],
    error: '',
    fromCache: false,
    startedAt: Date.now(),
    finishedAt: 0,
    similar: null
  };
}

async function loadState(tabId) {
  if (states.has(tabId)) return states.get(tabId);
  const key = 'tab:' + tabId;
  const got = await CRApi.storage.session.get(key);
  const st = got[key] || null;
  if (st) {
    states.set(tabId, st);
    if (!jobIds.has(tabId)) jobIds.set(tabId, st.jobId);
  }
  return st;
}

async function saveState(st) {
  if (st.jobId && jobIds.get(st.tabId) !== st.jobId) return; // a newer job replaced this one
  states.set(st.tabId, st);
  await CRApi.storage.session.set({ ['tab:' + st.tabId]: st });
  CRApi.runtime.sendMessage({ type: 'cr:state', tabId: st.tabId, state: st }).catch(() => {});
}

async function clearState(tabId) {
  states.delete(tabId);
  jobs.get(tabId)?.abort();
  jobs.delete(tabId);
  jobIds.delete(tabId);
  await CRApi.storage.session.remove(['tab:' + tabId, 'seg:' + tabId]);
  CRApi.runtime.sendMessage({ type: 'cr:state', tabId, state: null }).catch(() => {});
}

// If the background was unloaded mid-job, mark stale jobs as interrupted.
(async function recoverOnStartup() {
  const all = await CRApi.storage.session.get(null);
  for (const [k, st] of Object.entries(all)) {
    if (k.startsWith('tab:') && (st.status === 'extracting' || st.status === 'analyzing')) {
      st.status = 'error';
      st.error = 'Analysis was interrupted. Run it again.';
      await CRApi.storage.session.set({ [k]: st });
    }
  }
})();

// Browsers unload idle background scripts after ~30 s, and a pending fetch() doesn't count as activity.
// Any extension API call does, so ping one while jobs are running.
let keepAliveTimer = null;
function keepAlive(on) {
  if (on && !keepAliveTimer) {
    keepAliveTimer = setInterval(() => CRApi.runtime.getPlatformInfo(), 20000);
  } else if (!on && keepAliveTimer && jobs.size === 0) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

// ---------------- page injection ----------------

function highlightCss() {
  const rules = Object.entries(CR_TAXONOMY.categories).map(([cat, c]) =>
    `::highlight(cr-${cat}) { background-color: ${c.bg}; text-decoration: underline 2px ${c.color}; text-underline-offset: 2px; }`);
  rules.push('::highlight(cr-active) { background-color: rgba(255, 212, 59, 0.85); color: #000; }');
  return rules.join('\n');
}

async function ensureInjected(tabId) {
  const [probe] = await CRApi.scripting.executeScript({
    target: { tabId },
    func: () => !!window.__crReaderReady
  });
  if (probe && probe.result) return;
  await CRApi.scripting.insertCSS({ target: { tabId }, css: highlightCss() });
  await CRApi.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
}

function friendlyError(e) {
  const m = String(e && e.message ? e.message : e);
  if (e && e.source === 'x') {
    if (e.status === 401) return 'X API rejected the bearer token (401). Check X_BEARER_TOKEN in the .env file, then reload the add-on.';
    if (e.status === 402 || e.status === 403) return 'X API refused the request (' + e.status + '). Usually this means no credits left or the app lacks access. Check console.x.com. (' + m + ')';
    if (e.status === 429) return 'X API rate limit reached. Wait 15 minutes and try again.';
    return m;
  }
  if (/host permission|cannot access|not allowed|cannot be scripted|permission denied|Missing host|about:|moz-extension|is not supported/i.test(m)) {
    return 'The add-on does not have access to this page. Click "Allow on all sites" in the sidebar once (or use the toolbar button on this page). Built-in pages such as browser settings, the add-on store and the PDF viewer can never be analysed.';
  }
  if (/Could not establish connection|Receiving end does not exist/i.test(m)) {
    return 'Could not talk to the page. Reload the page and try again.';
  }
  if (e && (e.status === 401 || e.status === 403)) return 'NVIDIA API rejected the key (' + e.status + '). Check the key in Settings.';
  if (e && e.status === 404) return 'Model not found on the NVIDIA API. Pick another model in Settings. (' + m + ')';
  if (/NetworkError|Failed to fetch/i.test(m)) return 'Network error reaching the NVIDIA API. Check your connection, or that API access is granted in Settings.';
  return m;
}

// ---------------- issues ----------------

function sameIssue(a, b) {
  if (a.segmentId !== b.segmentId || a.type !== b.type) return false;
  const qa = CRUtil.normalize(a.quote);
  const qb = CRUtil.normalize(b.quote);
  return qa.includes(qb) || qb.includes(qa);
}

/** Adds issues to state, draws them in the page, records how well each quote was found. */
async function addIssues(st, issues) {
  const fresh = [];
  for (const is of issues) {
    if (st.issues.some((x) => sameIssue(x, is))) continue;
    const withId = { ...is, id: 'i' + ++st.seq };
    st.issues.push(withId);
    fresh.push(withId);
  }
  if (!fresh.length) {
    await saveState(st);
    return;
  }
  try {
    const res = await CRApi.tabs.sendMessage(st.tabId, { type: 'cr:render', issues: fresh });
    Object.assign(st.anchors, (res && res.anchors) || {});
  } catch (e) {
    st.errors.push({ message: 'Could not draw highlights: ' + friendlyError(e) });
  }
  await saveState(st);
}

// ---------------- analysis job ----------------

async function runAnalysis(tabId, { selectionOnly = false, force = false } = {}) {
  jobs.get(tabId)?.abort();
  const controller = new AbortController();
  jobs.set(tabId, controller);
  keepAlive(true);

  const settings = await getSettings();
  const st = newState(tabId);
  st.jobId = Math.random().toString(36).slice(2);
  jobIds.set(tabId, st.jobId);
  st.status = 'extracting';
  st.selectionOnly = selectionOnly;
  await saveState(st);

  try {
    await ensureInjected(tabId);
    await CRApi.tabs.sendMessage(tabId, { type: 'cr:clear' });
    const ex = await CRApi.tabs.sendMessage(tabId, {
      type: 'cr:extract',
      selectionOnly,
      maxChars: settings.maxPageChars
    });
    if (ex && ex.meta && ex.meta.error) throw new Error(ex.meta.error);
    if (!ex) throw new Error('The page did not answer. Reload the page and try again.');
    if (!ex.segments || !ex.segments.length) {
      throw new Error(selectionOnly
        ? 'No text selected. Select a passage first, then use "Analyze selection".'
        : 'Could not find article text on this page.');
    }
    Object.assign(st, {
      url: ex.meta.url,
      title: ex.meta.title,
      lang: ex.meta.lang,
      extractor: ex.meta.extractor,
      segmentCount: ex.segments.length,
      truncated: ex.meta.truncated,
      site: ex.meta.site || '',
      x: ex.meta.x || null
    });
    if (ex.meta.x && ex.meta.x.truncatedPosts) {
      st.notes.push(`${ex.meta.x.truncatedPosts} post(s) are cut off with \u201cShow more\u201d; only the visible part was analysed.`);
    }
    if (ex.meta.site === 'x') {
      st.notes.push(`Analysed ${ex.meta.x.postCount} post(s) currently loaded on the page. Scroll down to load more replies, then run it again.`);
    }
    // Remember which post each sentence came from, so findings can show the author.
    const postBySeg = new Map(ex.segments.filter((s) => s.post).map((s) => [s.id, CRAnalyze.postSummary(s.post)]));
    const withPost = (list) => list.map((i) => (postBySeg.has(i.segmentId) ? { ...i, post: postBySeg.get(i.segmentId) } : i));
    if (ex.meta.truncated) st.notes.push(`Long page: only the first ${settings.maxPageChars.toLocaleString()} characters were analysed.`);
    await CRApi.storage.session.set({ ['seg:' + tabId]: { meta: ex.meta, segments: ex.segments } });

    const language = CRAnalyze.resolveLanguage(settings.outputLanguage, ex.meta.lang);
    st.language = language;

    // 1) Quick local checks: instant feedback, no network.
    const signals = CRHeuristics.run(ex.segments, language);
    if (ex.meta.site === 'x') signals.push(...CRHeuristics.runThread(ex.segments, language));
    await addIssues(st, withPost(signals));

    // 2) LLM analysis.
    if (!settings.apiKey) {
      st.notes.push('No NVIDIA API key yet, so only the quick checks ran. Add a free key in Settings for the full AI analysis.');
      st.status = 'done';
      return;
    }
    if (!(await CRApi.permissions.contains({ origins: [NVIDIA_ORIGIN] }))) {
      throw new Error('Access to the NVIDIA API is not granted. Open Settings and click "Grant API access".');
    }

    const model = CRAnalyze.effectiveModel(settings);
    st.model = model;
    const textHash = CRUtil.hash(ex.segments.map((s) => s.id + s.text).join('\n'));
    const cacheKey = 'cache:' + CRUtil.hash([ex.meta.url, model, language, textHash, selectionOnly].join('|'));

    if (!force) {
      const cached = (await CRApi.storage.local.get(cacheKey))[cacheKey];
      if (cached) {
        st.fromCache = true;
        await addIssues(st, withPost(cached.issues));
        st.status = 'done';
        return;
      }
    }

    st.status = 'analyzing';
    await saveState(st);
    const aiIssues = [];
    const truncatedNote = 'Some model replies were cut off; a few issues may be missing.';

    const result = await CRAnalyze.analyzeWithLLM({
      settings,
      meta: ex.meta,
      segments: ex.segments,
      signal: controller.signal,
      onChunk: async (issues, info) => {
        if (controller.signal.aborted) return;
        st.progress = { done: info.done, total: info.total };
        if (info.error) st.errors.push({ chunk: info.index, message: info.error });
        if (info.truncated && !st.notes.includes(truncatedNote)) st.notes.push(truncatedNote);
        aiIssues.push(...issues);
        await addIssues(st, issues);
      }
    });

    if (controller.signal.aborted) return;
    if (result.errors.length && result.errors.length >= result.chunks) {
      st.status = 'error';
      st.error = friendlyError(Object.assign(new Error(result.errors[0].message), { status: result.errors[0].status }));
      return;
    }
    st.status = 'done';
    if (!result.errors.length) {
      await CRApi.storage.local.set({ [cacheKey]: { ts: Date.now(), url: ex.meta.url, issues: aiIssues } });
      pruneCache();
    }
  } catch (e) {
    if (!controller.signal.aborted) {
      st.status = 'error';
      st.error = friendlyError(e);
    }
  } finally {
    // Only the newest job for this tab may write the final state.
    if (jobs.get(tabId) === controller) {
      jobs.delete(tabId);
      if (controller.signal.aborted) {
        st.status = 'done';
        st.notes.push('Stopped before the AI finished.');
      }
      st.finishedAt = Date.now();
      await saveState(st);
    }
    keepAlive(false);
  }
}

async function pruneCache() {
  const all = await CRApi.storage.local.get(null);
  const entries = Object.entries(all).filter(([k]) => k.startsWith('cache:'));
  if (entries.length <= CACHE_LIMIT) return;
  entries.sort((a, b) => a[1].ts - b[1].ts);
  await CRApi.storage.local.remove(entries.slice(0, entries.length - CACHE_LIMIT).map(([k]) => k));
}

// ---------------- similar content (mockup) ----------------

async function runFindSimilar(tabId) {
  const st = await loadState(tabId);
  const seg = (await CRApi.storage.session.get('seg:' + tabId))['seg:' + tabId];
  if (!st || !seg) throw new Error('Analyze the page first.');
  st.similar = { status: 'running' };
  await saveState(st);
  keepAlive(true);
  jobs.set('sim:' + tabId, new AbortController());
  try {
    const settings = await getSettings();
    const xToken = seg.meta.site === 'x' ? await CREnv.xToken({ fresh: true }) : '';
    const r = await CRSimilarity.findSimilar({ meta: seg.meta, segments: seg.segments, settings, xToken });
    if (seg.meta.site === 'x' && !xToken) {
      r.embedNote = [r.embedNote, 'Simulated. Put X_BEARER_TOKEN in the .env file to search X for real copies of these posts.'].filter(Boolean).join(' ');
    }
    st.similar = { status: 'done', ...r };
  } catch (e) {
    st.similar = { status: 'error', error: friendlyError(e) };
  } finally {
    jobs.delete('sim:' + tabId);
    keepAlive(false);
    await saveState(st);
  }
}

// ---------------- entry points ----------------

async function activeTabId() {
  const [tab] = await CRApi.tabs.query({ active: true, currentWindow: true });
  return tab ? tab.id : null;
}

CRApi.runtime.onMessage.addListener((msg, sender) => {
  switch (msg && msg.type) {
    case 'cr:analyze':
      runAnalysis(msg.tabId, { selectionOnly: !!msg.selectionOnly, force: !!msg.force });
      return Promise.resolve({ ok: true });
    case 'cr:getState':
      return loadState(msg.tabId);
    case 'cr:findSimilar':
      runFindSimilar(msg.tabId).catch(() => {});
      return Promise.resolve({ ok: true });
    case 'cr:cancel':
      jobs.get(msg.tabId)?.abort();
      return Promise.resolve({ ok: true });
    case 'cr:testKey':
      return CRNvidia.testKey({ apiKey: msg.apiKey, model: msg.model })
        .then((r) => ({ ok: true, ms: r.ms }))
        .catch((e) => ({ ok: false, error: friendlyError(e) }));
    case 'cr:clearCache':
      return CRApi.storage.local.get(null).then((all) =>
        CRApi.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('cache:'))).then(() => ({ ok: true })));
    case 'cr:envStatus':
      return CREnv.xToken({ fresh: true }).then((t) => ({
        xToken: !!t,
        preview: t ? t.slice(0, 4) + '\u2026' + t.slice(-4) : ''
      }));
    case 'cr:catalog':
      return Promise.resolve({
        chatModels: CRNvidia.CHAT_MODELS,
        embedModels: CRNvidia.EMBED_MODELS,
        defaults: CRAnalyze.DEFAULT_SETTINGS
      });
    default:
      return undefined;
  }
});

CRApi.runtime.onInstalled.addListener(() => {
  CRApi.menus.create({ id: 'cr-analyze-page', title: 'Critical Reader: analyze this page', contexts: ['page'] });
  CRApi.menus.create({ id: 'cr-analyze-selection', title: 'Critical Reader: analyze selected text', contexts: ['selection'] });
});

CRApi.menus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  // openSidebar() must be called synchronously inside the user-action handler.
  CRPlatform.openSidebar(tab.windowId).catch(() => {});
  runAnalysis(tab.id, { selectionOnly: info.menuItemId === 'cr-analyze-selection' });
});

CRApi.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'analyze-page') return;
  CRPlatform.openSidebar(tab?.windowId).catch(() => {});
  const tabId = await activeTabId();
  if (tabId != null) runAnalysis(tabId);
});

CRApi.tabs.onRemoved.addListener((tabId) => clearState(tabId));

// A reload or navigation wipes the page (and our highlights), so drop the tab's results.
// Without the "tabs" permission changeInfo.url may be missing, so rely on status === 'loading'.
CRApi.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== 'loading') return;
  const st = await loadState(tabId);
  if (!st) return;
  const strip = (u) => String(u).split('#')[0];
  if (changeInfo.url && st.url && strip(changeInfo.url) === strip(st.url) && changeInfo.url.includes('#')) return;
  await clearState(tabId);
});
