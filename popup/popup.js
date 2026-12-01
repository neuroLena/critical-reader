async function activeTabId() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab ? tab.id : null;
}

async function start(selectionOnly) {
  const tabId = await activeTabId();
  if (tabId == null) return;
  await browser.runtime.sendMessage({ type: 'cr:analyze', tabId, selectionOnly });
  window.close();
}

// sidebarAction.open() only works when called synchronously from a click handler,
// so it comes first, before any await.
document.getElementById('analyze').addEventListener('click', () => {
  browser.sidebarAction.open();
  start(false);
});
document.getElementById('analyzeSel').addEventListener('click', () => {
  browser.sidebarAction.open();
  start(true);
});
document.getElementById('sidebar').addEventListener('click', () => {
  browser.sidebarAction.open();
  window.close();
});
document.getElementById('settings').addEventListener('click', (e) => {
  e.preventDefault();
  browser.runtime.openOptionsPage();
  window.close();
});

(async () => {
  const { settings } = await browser.storage.local.get('settings');
  const el = document.getElementById('keyStatus');
  if (settings && settings.apiKey) {
    const model = (settings.customModel || settings.model || '').split('/').pop();
    el.textContent = 'AI analysis on · ' + model;
  } else {
    el.textContent = 'No NVIDIA API key yet: only quick checks will run. Add a free key in Settings.';
  }
})();
