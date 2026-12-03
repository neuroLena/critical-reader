// Draws issues with the CSS Custom Highlight API (Firefox 140+, Chrome 105+): no DOM changes,
// so the page's own scripts and layout are untouched. Styles are injected by the
// background script as ::highlight(cr-<category>) rules.

(function () {
  if (globalThis.CRHighlight) return;

  const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';
  const PRIORITY = { signal: 0, evidence: 1, framing: 2, manipulation: 3, fallacy: 4 };

  const entries = new Map(); // id -> { issue, range }
  let filter = { hidden: new Set(), minConfidence: 0.55 };
  let activeId = null;

  function passes(issue) {
    if (filter.hidden.has(issue.category)) return false;
    // The confidence slider applies to AI findings; quick-check signals are toggled by category.
    if (issue.source === 'ai' && issue.confidence < filter.minConfidence) return false;
    return true;
  }

  function redraw() {
    if (!supported) return;
    const byCat = {};
    for (const { issue, range } of entries.values()) {
      if (!passes(issue)) continue;
      (byCat[issue.category] = byCat[issue.category] || []).push(range);
    }
    for (const cat of Object.keys(CR_TAXONOMY.categories)) {
      const name = 'cr-' + cat;
      if (byCat[cat] && byCat[cat].length) {
        const h = new Highlight(...byCat[cat]);
        h.priority = PRIORITY[cat] ?? 0;
        CSS.highlights.set(name, h);
      } else {
        CSS.highlights.delete(name);
      }
    }
    const active = activeId && entries.get(activeId);
    if (active && passes(active.issue)) {
      const h = new Highlight(active.range);
      h.priority = 10;
      CSS.highlights.set('cr-active', h);
    } else {
      CSS.highlights.delete('cr-active');
    }
  }

  function add(issue, range) {
    entries.set(issue.id, { issue, range });
  }

  function clear() {
    entries.clear();
    activeId = null;
    if (supported) {
      for (const cat of Object.keys(CR_TAXONOMY.categories)) CSS.highlights.delete('cr-' + cat);
      CSS.highlights.delete('cr-active');
    }
  }

  function setFilter(f) {
    filter = {
      hidden: new Set((f && f.hidden) || []),
      minConfidence: f && typeof f.minConfidence === 'number' ? f.minConfidence : filter.minConfidence
    };
    redraw();
  }

  function setActive(id) {
    activeId = id;
    redraw();
  }

  /** Issues whose highlighted text is under the point (viewport coordinates). */
  function hitTest(x, y) {
    const hits = [];
    for (const [id, { issue, range }] of entries) {
      if (!passes(issue)) continue;
      for (const r of range.getClientRects()) {
        if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) {
          hits.push(id);
          break;
        }
      }
    }
    // most severe / most confident first
    hits.sort((a, b) => {
      const A = entries.get(a).issue, B = entries.get(b).issue;
      return (B.severity - A.severity) || (B.confidence - A.confidence);
    });
    return hits;
  }

  globalThis.CRHighlight = {
    supported,
    add,
    clear,
    redraw,
    setFilter,
    setActive,
    hitTest,
    get: (id) => entries.get(id),
    passes
  };
})();
