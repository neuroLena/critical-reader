// Sidebar: shows the analysis of the active tab, filters, and the similar-content mockup.

const T = CR_TAXONOMY;
const $ = (id) => document.getElementById(id);
const FILTER_KEY = 'viewFilter';

let tabId = null;
let state = null;
let filter = { hidden: [], minConfidence: 0.55 };
let activeId = null;
let env = { xToken: false };
let allSites = false; // optional <all_urls> permission granted?

// ---------------- helpers ----------------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function passes(issue) {
  if (filter.hidden.includes(issue.category)) return false;
  if (issue.source === 'ai' && issue.confidence < filter.minConfidence) return false;
  return true;
}

function segNum(id) {
  return parseInt(String(id).slice(1), 10) || 0;
}

async function currentTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

// ---------------- rendering ----------------

const STATUS_TEXT = {
  extracting: 'Reading the page…',
  analyzing: 'AI is reviewing the text…',
  done: 'Done.',
  error: 'Something went wrong.',
  idle: ''
};

function render() {
  const has = !!(state && state.status);
  $('empty').hidden = has;
  $('filters').hidden = !has || !state.issues.length;
  $('similar').hidden = !has || !state.segmentCount;
  $('pageTitle').textContent = !has ? '' : state.site === 'x' && state.x ? `X post by ${state.x.mainAuthor} + replies` : state.title || state.url;

  const running = has && (state.status === 'extracting' || state.status === 'analyzing');
  $('analyze').disabled = running;
  $('reanalyze').disabled = running || !has;
  $('cancel').hidden = !running;

  // status line
  const st = $('status');
  st.className = 'small';
  st.textContent = '';
  if (has) {
    let text = STATUS_TEXT[state.status] || state.status;
    if (state.status === 'analyzing' && state.progress.total) text += ` ${state.progress.done}/${state.progress.total} parts`;
    if (state.status === 'done') {
      const ai = state.issues.filter((i) => i.source === 'ai').length;
      const sig = state.issues.length - ai;
      text = `Done: ${ai} AI finding${ai === 1 ? '' : 's'}, ${sig} quick-check signal${sig === 1 ? '' : 's'} in ${state.segmentCount} sentences${state.selectionOnly ? ' (selection)' : ''}.`;
      if (state.fromCache) text += ' (cached)';
    }
    if (state.status === 'error') {
      st.classList.add('error');
      text = state.error || text;
    }
    st.textContent = text;
  }
  $('progress').hidden = !(has && state.status === 'analyzing');
  if (has && state.progress.total) $('bar').style.width = (100 * state.progress.done / state.progress.total) + '%';

  // notes + per-chunk errors
  const notes = $('notes');
  notes.textContent = '';
  if (has) {
    for (const n of state.notes) notes.append(el('li', '', n));
    const errs = state.errors.filter((e) => e.message);
    if (errs.length && state.status !== 'error') {
      notes.append(el('li', 'error', `${errs.length} part(s) failed: ${errs[0].message}`));
    }
    if (state.model && state.status === 'done' && !state.fromCache) notes.append(el('li', '', 'Model: ' + state.model));
  }

  renderChips();
  renderList();
  renderSimilar();
}

function renderChips() {
  const chips = $('chips');
  chips.textContent = '';
  if (!state) return;
  for (const [cat, c] of Object.entries(T.categories)) {
    const n = state.issues.filter((i) => i.category === cat && (i.source !== 'ai' || i.confidence >= filter.minConfidence)).length;
    if (!n) continue;
    const chip = el('button', 'chip' + (filter.hidden.includes(cat) ? ' off' : ''));
    const sw = el('span', 'sw');
    sw.style.background = c.color;
    chip.append(sw, el('span', '', `${c.label} ${n}`));
    chip.title = filter.hidden.includes(cat) ? 'Show' : 'Hide';
    chip.addEventListener('click', () => {
      const hidden = filter.hidden.includes(cat) ? filter.hidden.filter((x) => x !== cat) : [...filter.hidden, cat];
      saveFilter({ ...filter, hidden });
    });
    chips.append(chip);
  }
  $('conf').value = filter.minConfidence;
  $('confVal').textContent = Math.round(filter.minConfidence * 100) + '%';
}

function renderList() {
  const list = $('list');
  list.textContent = '';
  if (!state) return;
  const issues = state.issues.filter(passes).sort((a, b) =>
    segNum(a.segmentId) - segNum(b.segmentId) || (a.source === 'ai' ? -1 : 1));
  for (const is of issues) {
    const cat = T.categories[is.category] || T.categories.signal;
    const type = T.types[is.type] || { label: is.type };
    const anchor = state.anchors[is.id];
    const item = el('div', 'item' + (is.category === 'signal' ? ' signal' : '') + (anchor === 'missing' ? ' missing' : '') + (is.id === activeId ? ' active' : ''));
    item.dataset.id = is.id;
    item.style.borderLeftColor = cat.color;

    const row = el('div', 'row1');
    row.append(el('span', '', type.label));
    if (is.post) {
      const roleText = { post: 'post', reply: 'reply', earlier: 'earlier post' }[is.post.role] || is.post.role;
      row.append(el('span', 'who', `${is.post.author} \u00b7 ${roleText}`));
    }
    let meta = is.source === 'ai' ? Math.round(is.confidence * 100) + '%' : 'quick check';
    if (anchor === 'partial') meta += ' · ≈ match';
    if (anchor === 'sentence') meta += ' · whole sentence';
    if (anchor === 'missing') meta += ' · not found in page';
    row.append(el('span', 'meta', meta));
    item.append(row);
    item.append(el('div', 'quote', '“' + CRUtil.truncate(is.quote, 140) + '”'));
    if (is.source === 'ai') item.append(el('div', 'expl', is.explanation));

    if (anchor !== 'missing') {
      item.addEventListener('click', () => {
        activeId = is.id;
        document.querySelectorAll('.item.active').forEach((n) => n.classList.remove('active'));
        item.classList.add('active');
        browser.tabs.sendMessage(tabId, { type: 'cr:focus', id: is.id }).catch(() => {});
      });
    }
    list.append(item);
  }
  if (state.status === 'done' && !issues.length) {
    list.append(el('p', 'muted', state.issues.length
      ? 'Everything is hidden by the current filters.'
      : 'Nothing flagged. That does not prove the text is sound: the checks are limited.'));
  }
}

function meter(label, value, digits) {
  const row = el('div', 'meter');
  row.append(el('span', 'muted', label));
  const track = el('div', 'track');
  const fill = el('div', 'fill');
  fill.style.width = value == null ? '0' : Math.round(Math.max(0, Math.min(1, value)) * 100) + '%';
  track.append(fill);
  row.append(track);
  row.append(el('span', '', value == null ? '—' : digits ? value.toFixed(2) : Math.round(value * 100) + '%'));
  return row;
}

function renderSimilarHeader() {
  const onX = state && state.site === 'x';
  const real = onX && env.xToken;
  $('simTitle').textContent = onX ? 'Copies of these posts on X (last 7 days)' : 'Similar content elsewhere';
  $('simBadge').hidden = real;
  $('findSimilar').textContent = real ? 'Search X for copies' : 'Find similar content';
  $('simDesc').textContent = real
    ? 'Uses your X API token from .env. X charges about $0.005 for each post a search returns; one click reads at most 30 posts (about $0.15).'
    : onX
      ? 'Simulated: no X_BEARER_TOKEN in the .env file. With a token, this searches X for posts with the same wording (copy-paste or coordinated posting).'
      : 'The web search is simulated with made-up pages on .example domains. Picking the search phrases and scoring the overlap are real.';
}

function renderSimilar() {
  renderSimilarHeader();
  const out = $('similarOut');
  out.textContent = '';
  const sim = state && state.similar;
  $('findSimilar').disabled = !!(sim && sim.status === 'running');
  if (!sim) return;
  if (sim.status === 'running') {
    out.append(el('p', 'muted', 'Searching (simulated)…'));
    return;
  }
  if (sim.status === 'error') {
    out.append(el('p', 'error', sim.error));
    return;
  }
  out.append(el('div', 'small', sim.provider === 'x' ? 'Exact-phrase searches sent to X:' : 'Exact-phrase searches that would be sent:'));
  const ql = el('ol', 'queries');
  sim.queries.forEach((q, i) => ql.append(el('li', '', q + (sim.querySources && sim.querySources[i] ? '  \u2190 ' + sim.querySources[i] : ''))));
  out.append(ql);
  if (sim.costNote) out.append(el('p', 'muted small', sim.costNote));
  if (sim.embedNote) out.append(el('p', 'muted small', sim.embedNote));
  if (!sim.results.length) out.append(el('p', 'muted', 'No matching posts found.'));

  for (const r of sim.results) {
    const card = el('div', 'sim');
    if (r.mock) {
      card.append(el('div', 't', r.title));
    } else {
      const a = el('a', 't', r.title);
      a.href = r.url;
      a.target = '_blank';
      a.rel = 'noopener';
      card.append(a);
    }
    let sub = `${r.domain} \u00b7 ${r.published}${r.mock ? ' \u00b7 simulated result' : ''}`;
    if (r.sourceAuthor) sub += ` \u00b7 matches ${r.sourceAuthor}`;
    if (r.sameThread) sub += ' \u00b7 same thread';
    card.append(el('div', 'muted small', sub));
    if (r.snippet && !r.mock) card.append(el('div', 'small', '\u201c' + r.snippet + '\u201d'));
    card.append(el('span', 'verdict ' + r.verdict.key, r.verdict.label));
    card.append(meter(r.sourceAuthor ? 'Same wording' : 'Our text found there', r.containment));
    card.append(meter('Overall overlap (Jaccard)', r.jaccard));
    card.append(meter('Meaning similarity', r.cosine, true));
    if (r.matches.length) {
      card.append(el('div', 'small', 'Matching passages:'));
      const ul = el('ul', 'matches');
      for (const m of r.matches) ul.append(el('li', '', '“' + CRUtil.truncate(m.text, 120) + '”'));
      card.append(ul);
    }
    out.append(card);
  }
}

// ---------------- state & events ----------------

async function saveFilter(f) {
  filter = f;
  await browser.storage.local.set({ [FILTER_KEY]: f });
  render();
}

async function loadFilter() {
  const got = await browser.storage.local.get([FILTER_KEY, 'settings']);
  const f = got[FILTER_KEY] || {};
  filter = {
    hidden: f.hidden || [],
    minConfidence: typeof f.minConfidence === 'number' ? f.minConfidence : got.settings?.minConfidence ?? 0.55
  };
}

async function switchTab() {
  const tab = await currentTab();
  tabId = tab ? tab.id : null;
  activeId = null;
  state = tabId == null ? null : await browser.runtime.sendMessage({ type: 'cr:getState', tabId });
  render();
}

browser.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'cr:state' && msg.tabId === tabId) {
    state = msg.state;
    render();
  }
  if (msg.type === 'cr:pageFocus') {
    activeId = msg.id;
    renderList();
    const node = document.querySelector(`.item[data-id="${msg.id}"]`);
    if (node) node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
});

browser.tabs.onActivated.addListener(switchTab);
browser.tabs.onUpdated.addListener((id, info) => {
  if (id === tabId && info.status === 'complete') switchTab();
});

// permissions.request must run synchronously inside the click handler (user gesture),
// so the cached `allSites` flag is checked instead of awaiting permissions.contains().
function withAccess(go) {
  if (allSites) return go();
  browser.permissions.request({ origins: ['<all_urls>'] }).then((ok) => {
    allSites = ok;
    renderAccess();
    go(); // if refused, the background will still try (works right after a toolbar click)
  }, () => go());
}

function renderAccess() {
  $('access').hidden = allSites;
}

async function refreshAccess() {
  allSites = await browser.permissions.contains({ origins: ['<all_urls>'] });
  renderAccess();
}

$('analyze').addEventListener('click', () => withAccess(() => browser.runtime.sendMessage({ type: 'cr:analyze', tabId })));
$('reanalyze').addEventListener('click', () => withAccess(() => browser.runtime.sendMessage({ type: 'cr:analyze', tabId, force: true, selectionOnly: !!state?.selectionOnly })));
$('allow').addEventListener('click', () => {
  browser.permissions.request({ origins: ['<all_urls>'] }).then((ok) => {
    allSites = ok;
    renderAccess();
  });
});
browser.permissions.onAdded.addListener(refreshAccess);
browser.permissions.onRemoved.addListener(refreshAccess);
$('cancel').addEventListener('click', () => browser.runtime.sendMessage({ type: 'cr:cancel', tabId }));
$('settings').addEventListener('click', () => browser.runtime.openOptionsPage());
$('findSimilar').addEventListener('click', () => browser.runtime.sendMessage({ type: 'cr:findSimilar', tabId }));
$('conf').addEventListener('input', (e) => saveFilter({ ...filter, minConfidence: Number(e.target.value) }));

(async () => {
  await loadFilter();
  await refreshAccess();
  env = (await browser.runtime.sendMessage({ type: 'cr:envStatus' }).catch(() => null)) || env;
  await switchTab();
})();
