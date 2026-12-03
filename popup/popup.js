let windowId;
CRApi.windows.getCurrent().then((w) => { windowId = w.id; });

async function activeTabId() {
  const [tab] = await CRApi.tabs.query({ active: true, currentWindow: true });
  return tab ? tab.id : null;
}

async function start(selectionOnly) {
  const tabId = await activeTabId();
  if (tabId == null) return;
  await CRApi.runtime.sendMessage({ type: 'cr:analyze', tabId, selectionOnly });
  window.close();
}

// openSidebar() only works when called synchronously from a click handler,
// so it comes first, before any await (hence windowId is fetched up front).
document.getElementById('analyze').addEventListener('click', () => {
  CRPlatform.openSidebar(windowId);
  start(false);
});
document.getElementById('analyzeSel').addEventListener('click', () => {
  CRPlatform.openSidebar(windowId);
  start(true);
});
document.getElementById('sidebar').addEventListener('click', () => {
  CRPlatform.openSidebar(windowId);
  window.close();
});
document.getElementById('settings').addEventListener('click', (e) => {
  e.preventDefault();
  CRApi.runtime.openOptionsPage();
  window.close();
});

(async () => {
  const { settings } = await CRApi.storage.local.get('settings');
  const el = document.getElementById('keyStatus');
  if (settings && settings.apiKey) {
    const model = (settings.customModel || settings.model || '').split('/').pop();
    el.textContent = 'AI analysis on · ' + model;
  } else {
    el.textContent = 'No NVIDIA API key yet: only quick checks will run. Add a free key in Settings.';
  }
})();
