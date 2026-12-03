// CRApi is the promise-based extension API used everywhere: Firefox's own `browser`, or a wrapper
// around `chrome` on Chromium. It has its own name because Chrome defines a `browser` global too
// and puts it back over any replacement.

(function () {
  const c = globalThis.chrome;
  const isChromium = !!c?.runtime?.getURL?.('').startsWith('chrome-extension://');

  if (globalThis.CRPlatform) return;

  if (!isChromium) {
    globalThis.CRApi = globalThis.browser;
  } else {
    // Chromium listeners answer through sendResponse, not by returning a promise.
    const wrapListener = (fn) => (msg, sender, sendResponse) => {
      let r;
      try {
        r = fn(msg, sender);
      } catch (e) {
        // Firefox rejects the sender's promise here; Chromium would send an empty reply.
        console.error('[Critical Reader]', e);
        sendResponse({ error: String((e && e.message) || e) });
        return false;
      }
      if (!r || typeof r.then !== 'function') return false;
      r.then(
        (value) => sendResponse({ value: value ?? null }),
        (e) => sendResponse({ error: String((e && e.message) || e) })
      );
      return true;
    };
    const unwrap = (r) => {
      if (r && r.error !== undefined) throw new Error(r.error);
      return r ? r.value : undefined;
    };
    const { runtime, tabs } = c;

    globalThis.CRApi = {
      runtime: {
        getURL: (p) => runtime.getURL(p),
        getPlatformInfo: () => runtime.getPlatformInfo(),
        openOptionsPage: () => runtime.openOptionsPage(),
        sendMessage: (msg) => runtime.sendMessage(msg).then(unwrap),
        onInstalled: runtime.onInstalled,
        onMessage: { addListener: (fn) => runtime.onMessage.addListener(wrapListener(fn)) }
      },
      tabs: tabs && {
        query: (q) => tabs.query(q),
        sendMessage: (id, msg) => tabs.sendMessage(id, msg).then(unwrap),
        onActivated: tabs.onActivated,
        onRemoved: tabs.onRemoved,
        onUpdated: tabs.onUpdated
      },
      storage: c.storage,
      scripting: c.scripting,
      permissions: c.permissions,
      commands: c.commands,
      windows: c.windows,
      menus: c.contextMenus
    };
  }

  /** Must be called synchronously from a user-action handler. Firefox ignores windowId. */
  function openSidebar(windowId) {
    if (!isChromium) return CRApi.sidebarAction.open();
    return c.sidePanel.open({ windowId: windowId ?? c.windows.WINDOW_ID_CURRENT });
  }

  globalThis.CRPlatform = { isChromium, openSidebar };
})();
