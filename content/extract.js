// Finds the article text in the LIVE page, splits it into sentences with stable ids (s1, s2, ...)
// and remembers exactly which DOM text nodes each sentence came from, so issues can be
// highlighted later without modifying the page.
//
// Readability (same engine as Firefox Reader View) decides WHAT is article text;
// we then pick the matching blocks in the live DOM.

(function () {
  if (globalThis.CRExtract) return;

  const BLOCK_SEL = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption, td, th, pre, div';
  const INNER_BLOCK_SEL = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption, td, th, pre, div, ul, ol, table, section, article';
  const ALWAYS_SKIP = 'script, style, noscript, template, svg, button, select, textarea, input, [hidden], [aria-hidden="true"], .cr-host';
  const FALLBACK_SKIP = 'nav, header, footer, aside, form, menu, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], [role="dialog"]';
  const HEADING_RE = /^H[1-6]$/;

  let blocks = [];   // { el, nodes: [{node, start, end}], text, heading }
  let segments = []; // { id, blockIndex, start, end, text, heading }
  let segById = new Map();

  function isVisible(el) {
    if (el.closest(ALWAYS_SKIP)) return false;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  function isLeafBlock(el) {
    // A div only counts as a block if it has no block-level children (text-in-div layouts).
    return !el.querySelector(INNER_BLOCK_SEL);
  }

  function buildTextMap(el) {
    const nodes = [];
    let text = '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || p.closest('script, style, noscript, template, .cr-host')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      nodes.push({ node: n, start: text.length, end: text.length + n.data.length });
      text += n.data;
    }
    return { nodes, text };
  }

  function readabilityArticle() {
    if (typeof Readability !== 'function') return null;
    try {
      const clone = document.cloneNode(true);
      const art = new Readability(clone, { charThreshold: 300 }).parse();
      if (!art || !art.textContent || art.textContent.trim().length < 300) return null;
      return { title: art.title, lang: art.lang, norm: CRUtil.normalize(art.textContent) };
    } catch (e) {
      return null;
    }
  }

  function detectLang(text) {
    const letters = text.match(/\p{L}/gu) || [];
    if (!letters.length) return '';
    const cyr = letters.filter((c) => /[Ѐ-ӿ]/.test(c)).length;
    return cyr / letters.length > 0.3 ? 'ru' : 'en';
  }

  function splitSentences(text, lang) {
    let ranges = [];
    let segmenter = null;
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      try {
        segmenter = new Intl.Segmenter(lang || undefined, { granularity: 'sentence' });
      } catch (_) {
        segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
      }
    }
    if (segmenter) {
      for (const s of segmenter.segment(text)) ranges.push({ start: s.index, end: s.index + s.segment.length });
    } else {
      const re = /[^.!?…]+(?:[.!?…]+["'»”)]*|$)/g;
      let m;
      while ((m = re.exec(text))) {
        if (!m[0]) break;
        ranges.push({ start: m.index, end: m.index + m[0].length });
      }
    }
    // trim whitespace, drop empties, merge very short fragments into the previous sentence
    const out = [];
    for (let { start, end } of ranges) {
      while (start < end && /\s/.test(text[start])) start++;
      while (end > start && /\s/.test(text[end - 1])) end--;
      if (end - start < 2) continue;
      if (out.length && end - start < 12) out[out.length - 1].end = end;
      else out.push({ start, end });
    }
    return out;
  }

  /** Which live-DOM blocks belong to the article. */
  function pickBlocks({ selectionRange }) {
    const root = document.body || document.documentElement;
    // Innermost blocks only, so no text is counted twice (e.g. <li><p>..</p></li> keeps just the <p>).
    const all = Array.from(root.querySelectorAll(BLOCK_SEL)).filter(
      (el) => !el.querySelector(BLOCK_SEL) && (el.tagName !== 'DIV' || isLeafBlock(el)) && isVisible(el)
    );

    if (selectionRange) {
      return { extractor: 'selection', els: all.filter((el) => selectionRange.intersectsNode(el)), article: null };
    }

    const article = readabilityArticle();
    if (article) {
      const els = all.filter((el) => {
        const t = CRUtil.normalize(el.textContent);
        const heading = HEADING_RE.test(el.tagName);
        if (t.length < (heading ? 8 : 20)) return false;
        return article.norm.includes(t.slice(0, 60));
      });
      if (els.length) return { extractor: 'readability', els, article };
    }

    // Fallback: every visible text block outside obvious page chrome.
    const els = all.filter((el) => !el.closest(FALLBACK_SKIP) && CRUtil.normalize(el.textContent).length >= (HEADING_RE.test(el.tagName) ? 8 : 40));
    return { extractor: 'fallback', els, article };
  }

  function rangeFor(blockIndex, start, end) {
    const b = blocks[blockIndex];
    if (!b || !b.nodes.length) return null;
    const locate = (pos, isEnd) => {
      for (const n of b.nodes) {
        if (isEnd ? pos > n.start && pos <= n.end : pos >= n.start && pos < n.end) {
          return { node: n.node, offset: pos - n.start };
        }
      }
      const last = b.nodes[b.nodes.length - 1];
      return isEnd ? { node: last.node, offset: last.node.data.length } : { node: b.nodes[0].node, offset: 0 };
    };
    const a = locate(start, false);
    const z = locate(end, true);
    const r = document.createRange();
    try {
      r.setStart(a.node, a.offset);
      r.setEnd(z.node, z.offset);
    } catch (_) {
      return null;
    }
    return r;
  }

  function pointInRange(range, node, offset) {
    try { return range.isPointInRange(node, offset); } catch (_) { return false; }
  }

  /**
   * @param {{selectionOnly?: boolean, maxChars?: number}} opts
   * @returns {{meta: object, segments: Array<{id, text, heading}>}}
   */
  function extract(opts = {}) {
    const maxChars = opts.maxChars || 40000;
    let selectionRange = null;
    if (opts.selectionOnly) {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        return { meta: { url: location.href, title: document.title, lang: '', extractor: 'selection', truncated: false }, segments: [] };
      }
      selectionRange = sel.getRangeAt(0).cloneRange();
    }

    // Site adapters (e.g. X threads) take over before the generic article logic.
    const site = !selectionRange && globalThis.CRSiteX ? CRSiteX.pick(location) : null;
    if (site && site.unsupported) {
      return { meta: { url: location.href, title: document.title, lang: '', extractor: 'unsupported', truncated: false, error: site.unsupported }, segments: [] };
    }
    const picked = site || pickBlocks({ selectionRange });
    const items = picked.els.map((x) => (x && x.el ? x : { el: x, info: null }));
    blocks = [];
    segments = [];
    segById = new Map();

    // On social sites the <html lang> is the UI language, not the posts' language.
    const docLang = site ? '' : (document.documentElement.getAttribute('lang') || '').trim();
    let total = 0;
    let truncated = false;
    let sample = '';

    for (const { el, info } of items) {
      if (truncated) break;
      const map = buildTextMap(el);
      if (!map.text.trim()) continue;
      const heading = HEADING_RE.test(el.tagName);
      const blockIndex = blocks.push({ el, nodes: map.nodes, text: map.text, heading, info }) - 1;
      if (sample.length < 2000) sample += ' ' + map.text;
      const lang = (el.getAttribute && el.getAttribute('lang')) || docLang || picked.article?.lang || detectLang(sample);
      const parts = heading ? [{ start: 0, end: map.text.length }] : splitSentences(map.text, lang);
      for (const p of parts) {
        const text = CRUtil.squash(map.text.slice(p.start, p.end));
        if (!text) continue;
        if (selectionRange) {
          const r = rangeFor(blockIndex, p.start, p.end);
          const inside = r && (pointInRange(selectionRange, r.startContainer, r.startOffset) ||
            pointInRange(selectionRange, r.endContainer, r.endOffset) ||
            pointInRange(r, selectionRange.startContainer, selectionRange.startOffset));
          if (!inside) continue;
        }
        if (total + text.length > maxChars) {
          truncated = true;
          break;
        }
        total += text.length;
        const seg = { id: 's' + (segments.length + 1), blockIndex, start: p.start, end: p.end, text, heading, post: info };
        segments.push(seg);
        segById.set(seg.id, seg);
      }
    }

    const lang = docLang || picked.article?.lang || detectLang(sample);
    return {
      meta: {
        url: location.href,
        title: picked.article?.title || document.title,
        lang: lang.toLowerCase(),
        extractor: picked.extractor,
        truncated,
        chars: total,
        ...(picked.meta || {})
      },
      segments: segments.map((s) => (s.post
        ? { id: s.id, text: s.text, heading: s.heading, post: s.post }
        : { id: s.id, text: s.text, heading: s.heading }))
    };
  }

  globalThis.CRExtract = {
    extract,
    rangeFor,
    getSegment: (id) => segById.get(id),
    getBlock: (i) => blocks[i],
    segmentIndex: (id) => segments.findIndex((s) => s.id === id),
    segmentAt: (i) => segments[i],
    _splitSentences: splitSentences
  };
})();
