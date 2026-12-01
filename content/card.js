// The small explanation card shown when you click a highlight.
// Lives in a closed Shadow DOM so the page's CSS can't break it (and ours can't break the page).

(function () {
  if (globalThis.CRCard) return;

  const STYLE = `
    :host { all: initial; }
    .card {
      position: absolute; width: 360px; max-width: calc(100vw - 24px);
      background: #fff; color: #1f2328; border: 1px solid #d0d7de; border-radius: 10px;
      box-shadow: 0 8px 28px rgba(0,0,0,.18); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
      padding: 10px 12px; box-sizing: border-box; max-height: 60vh; overflow: auto;
    }
    .issue + .issue { border-top: 1px solid #eaeef2; margin-top: 10px; padding-top: 10px; }
    .head { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 13px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    .cat { color: #57606a; font-weight: 500; }
    .sev { margin-left: auto; letter-spacing: 1px; font-size: 11px; color: #57606a; }
    .close { border: 0; background: none; font-size: 18px; line-height: 1; cursor: pointer; color: #57606a; padding: 0 2px; }
    .quote { font-style: italic; color: #57606a; margin: 6px 0; border-left: 3px solid #d0d7de; padding-left: 8px; }
    .label { font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .03em; color: #57606a; margin-top: 8px; }
    .q { background: #fff8c5; border-radius: 6px; padding: 6px 8px; margin-top: 3px; }
    .muted { color: #57606a; font-size: 13px; }
    .foot { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; font-size: 12px; color: #6e7781; }
    .badge { border: 1px solid #d0d7de; border-radius: 999px; padding: 0 7px; }
    @media (prefers-color-scheme: dark) {
      .card { background: #1c2128; color: #e6edf3; border-color: #444c56; }
      .cat, .sev, .close, .quote, .label, .muted, .foot { color: #9da7b3; }
      .quote, .badge { border-color: #444c56; }
      .issue + .issue { border-color: #373e47; }
      .q { background: #3b2f00; }
    }
  `;

  let host = null;
  let root = null;
  let card = null;

  function ensureHost() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.className = 'cr-host';
    host.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;';
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.appendChild(style);
    document.documentElement.appendChild(host);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function renderIssue(issue) {
    const T = CR_TAXONOMY;
    const cat = T.categories[issue.category] || T.categories.signal;
    const type = T.types[issue.type] || { label: issue.type };
    const box = el('div', 'issue');

    const head = el('div', 'head');
    const dot = el('span', 'dot');
    dot.style.background = cat.color;
    head.append(dot, el('span', '', type.label), el('span', 'cat', '· ' + cat.label));
    head.append(el('span', 'sev', '●'.repeat(issue.severity) + '○'.repeat(3 - issue.severity)));
    box.append(head);

    if (issue.quote) box.append(el('div', 'quote', '“' + CRUtil.truncate(issue.quote, 200) + '”'));
    if (issue.explanation) box.append(el('div', '', issue.explanation));
    if (issue.readerQuestion) {
      box.append(el('div', 'label', 'Ask yourself'));
      box.append(el('div', 'q', issue.readerQuestion));
    }
    if (issue.charitableReading) {
      box.append(el('div', 'label', 'Charitable reading'));
      box.append(el('div', 'muted', issue.charitableReading));
    }
    const foot = el('div', 'foot');
    foot.append(el('span', 'badge', issue.source === 'ai' ? 'AI · ' + Math.round(issue.confidence * 100) + '% sure' : 'Quick check'));
    if (issue.post && issue.post.author) {
      const role = { post: 'original post', reply: 'reply', earlier: 'earlier post' }[issue.post.role] || '';
      foot.append(el('span', 'badge', issue.post.author + (role ? ' · ' + role : '')));
    }
    if (issue.speaker === 'quoted') foot.append(el('span', 'badge', 'In a quoted source'));
    if (issue.source === 'ai' && issue.model) foot.append(el('span', '', issue.model.split('/').pop()));
    box.append(foot);
    return box;
  }

  /**
   * @param {Array} issues  issues to show (stacked)
   * @param {DOMRect} rect  viewport rect to position next to
   */
  function show(issues, rect) {
    ensureHost();
    hide();
    card = el('div', 'card');
    card.setAttribute('role', 'dialog');
    const close = el('button', 'close', '×');
    close.setAttribute('aria-label', 'Close');
    close.style.cssText = 'float:right';
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      hide();
      globalThis.CRHighlight && CRHighlight.setActive(null);
    });
    card.append(close);
    for (const is of issues) card.append(renderIssue(is));
    root.appendChild(card);

    const w = card.offsetWidth || 360;
    const h = card.offsetHeight || 200;
    let left = rect.left + window.scrollX;
    left = Math.max(window.scrollX + 8, Math.min(left, window.scrollX + window.innerWidth - w - 8));
    let top = rect.bottom + window.scrollY + 8;
    if (rect.bottom + h + 8 > window.innerHeight && rect.top - h - 8 > 0) top = rect.top + window.scrollY - h - 8;
    card.style.left = left + 'px';
    card.style.top = top + 'px';
  }

  function hide() {
    if (card) card.remove();
    card = null;
  }

  function contains(evt) {
    return !!host && evt.composedPath().includes(host);
  }

  globalThis.CRCard = { show, hide, contains, isOpen: () => !!card };
})();
