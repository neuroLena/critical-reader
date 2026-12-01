// Page-side controller: answers messages from the background/sidebar and handles clicks on highlights.

(function () {
  if (window.__crReaderReady) return;
  window.__crReaderReady = true;

  const FILTER_KEY = 'viewFilter';

  // Visible categories + confidence threshold are shared with the sidebar via storage.local.
  async function loadFilter() {
    const got = await browser.storage.local.get([FILTER_KEY, 'settings']);
    const f = got[FILTER_KEY] || {};
    const minConfidence = typeof f.minConfidence === 'number' ? f.minConfidence : got.settings?.minConfidence ?? 0.55;
    CRHighlight.setFilter({ hidden: f.hidden || [], minConfidence });
  }
  loadFilter();
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[FILTER_KEY] || changes.settings)) loadFilter();
  });

  function focusIssue(id) {
    const entry = CRHighlight.get(id);
    if (!entry) return false;
    const target = entry.range.startContainer.parentElement;
    if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    CRHighlight.setActive(id);
    setTimeout(() => {
      try {
        const rects = entry.range.getClientRects();
        const rect = rects[0] || entry.range.getBoundingClientRect();
        CRCard.show([entry.issue], rect);
      } catch (e) {
        console.warn('[Critical Reader] could not position card', e);
      }
    }, 450);
    return true;
  }

  browser.runtime.onMessage.addListener((msg) => {
    switch (msg && msg.type) {
      case 'cr:extract':
        CRHighlight.clear();
        CRCard.hide();
        return Promise.resolve(CRExtract.extract({ selectionOnly: msg.selectionOnly, maxChars: msg.maxChars }));

      case 'cr:render': {
        const anchors = {};
        for (const issue of msg.issues || []) {
          const a = CRAnchor.anchor(issue);
          anchors[issue.id] = a.range ? a.match : 'missing';
          if (a.range) CRHighlight.add(issue, a.range);
        }
        CRHighlight.redraw();
        return Promise.resolve({ anchors, highlightSupported: CRHighlight.supported });
      }

      case 'cr:clear':
        CRHighlight.clear();
        CRCard.hide();
        return Promise.resolve({ ok: true });

      case 'cr:focus':
        return Promise.resolve({ ok: focusIssue(msg.id) });

      case 'cr:ping':
        return Promise.resolve({ ok: true });

      default:
        return undefined;
    }
  });

  // Capture phase on window: runs before the page's own handlers. Needed on X, where clicking
  // anywhere in a post opens that post; when the click lands on one of our highlights we
  // show the card and stop the page from navigating.
  window.addEventListener('click', (e) => {
    if (CRCard.contains(e)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return; // user is selecting text
    if (e.target && typeof e.target.closest === 'function' && e.target.closest('a, button, input, textarea, select, label, [contenteditable="true"]')) {
      CRCard.hide();
      return;
    }
    const hits = CRHighlight.hitTest(e.clientX, e.clientY);
    if (!hits.length) {
      if (CRCard.isOpen()) {
        CRCard.hide();
        CRHighlight.setActive(null);
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    CRHighlight.setActive(hits[0]);
    const issues = hits.map((id) => CRHighlight.get(id).issue);
    CRCard.show(issues, { left: e.clientX - 20, right: e.clientX, top: e.clientY - 10, bottom: e.clientY + 10 });
    browser.runtime.sendMessage({ type: 'cr:pageFocus', id: hits[0] }).catch(() => {});
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && CRCard.isOpen()) {
      CRCard.hide();
      CRHighlight.setActive(null);
    }
  });
})();
