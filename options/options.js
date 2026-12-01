const $ = (id) => document.getElementById(id);
const NVIDIA_ORIGIN = 'https://integrate.api.nvidia.com/*';
const FIELDS = ['apiKey', 'model', 'customModel', 'embedModel', 'outputLanguage', 'minConfidence', 'maxChunkChars', 'maxPageChars', 'concurrency', 'maxIssuesPerChunk', 'useGuidedJson', 'thinking'];
const NUMBERS = new Set(['minConfidence', 'maxChunkChars', 'maxPageChars', 'concurrency', 'maxIssuesPerChunk']);

let defaults = {};

function msg(text, cls = '') {
  $('msg').className = 'small ' + cls;
  $('msg').textContent = text;
}

function read() {
  const s = {};
  for (const f of FIELDS) {
    const e = $(f);
    if (e.type === 'checkbox') s[f] = e.checked;
    else if (NUMBERS.has(f)) s[f] = Number(e.value) || defaults[f];
    else s[f] = e.value.trim();
  }
  return s;
}

async function save() {
  const s = read();
  await browser.storage.local.set({ settings: s });
  // keep the sidebar's confidence slider in step with the new default
  const { viewFilter } = await browser.storage.local.get('viewFilter');
  await browser.storage.local.set({ viewFilter: { hidden: viewFilter?.hidden || [], minConfidence: s.minConfidence } });
  msg('Saved.', 'ok');
}

async function refreshPermState() {
  const api = await browser.permissions.contains({ origins: [NVIDIA_ORIGIN] });
  const all = await browser.permissions.contains({ origins: ['<all_urls>'] });
  $('permState').textContent = (api ? 'API access: granted' : 'API access: NOT granted') + (all ? ' · all sites: allowed' : '');
  $('grant').hidden = api;
  $('allSites').disabled = all;
}

async function init() {
  const cat = await browser.runtime.sendMessage({ type: 'cr:catalog' });
  defaults = cat.defaults;
  for (const m of cat.chatModels) $('model').append(new Option(m.label, m.id));
  for (const m of cat.embedModels) $('embedList').append(new Option(m.label, m.id));

  const { settings } = await browser.storage.local.get('settings');
  const s = { ...defaults, ...(settings || {}) };
  for (const f of FIELDS) {
    const e = $(f);
    if (e.type === 'checkbox') e.checked = !!s[f];
    else e.value = s[f];
  }
  if (![...$('model').options].some((o) => o.value === s.model)) $('model').append(new Option(s.model, s.model, true, true));
  refreshPermState();
  const envStatus = await browser.runtime.sendMessage({ type: 'cr:envStatus' });
  $('xStatus').textContent = envStatus.xToken
    ? `X token found in .env (${envStatus.preview}).`
    : 'No X token found. Add X_BEARER_TOKEN to .env, then click Reload on about:debugging.';
  $('xStatus').className = 'small ' + (envStatus.xToken ? 'ok' : 'muted');
}

$('toggleKey').addEventListener('click', () => {
  const k = $('apiKey');
  k.type = k.type === 'password' ? 'text' : 'password';
  $('toggleKey').textContent = k.type === 'password' ? 'Show' : 'Hide';
});

$('save').addEventListener('click', save);

// permissions.request must be the first thing in the click handler (user gesture).
$('grant').addEventListener('click', () => {
  browser.permissions.request({ origins: [NVIDIA_ORIGIN] }).then(refreshPermState);
});
$('allSites').addEventListener('click', () => {
  browser.permissions.request({ origins: ['<all_urls>'] }).then(refreshPermState);
});

$('test').addEventListener('click', async () => {
  const s = read();
  if (!s.apiKey) return msg('Enter an API key first.', 'error');
  msg('Testing…');
  const model = s.customModel || s.model;
  const r = await browser.runtime.sendMessage({ type: 'cr:testKey', apiKey: s.apiKey, model });
  if (r.ok) msg(`Works: ${model} answered in ${(r.ms / 1000).toFixed(1)} s. Don't forget to Save.`, 'ok');
  else msg('Failed: ' + r.error, 'error');
});

$('clearCache').addEventListener('click', async () => {
  await browser.runtime.sendMessage({ type: 'cr:clearCache' });
  msg('Cache cleared.', 'ok');
});

init();
