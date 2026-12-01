// Maps an issue's quote back to a DOM Range.
// The model returns {segment_id, quote}; we never trust character offsets from a model.
// Match quality: 'exact' | 'partial' | 'sentence' (fell back to whole sentence) | 'missing'.

(function () {
  if (globalThis.CRAnchor) return;

  function cleanQuote(q) {
    let n = CRUtil.normalize(q || '');
    n = n.replace(/^["'\s]+|["'\s]+$/g, '');
    n = n.replace(/^\.\.\.\s*|\s*\.\.\.$/g, '');
    return n.trim();
  }

  /** Finds normalised needle inside block.text[from, to). Returns raw offsets or null. */
  function findIn(block, from, to, needle, afterRaw = -1) {
    if (!needle) return null;
    const raw = block.text.slice(from, to);
    const { norm, map } = CRUtil.normalizeWithMap(raw);
    let searchFrom = 0;
    if (afterRaw >= 0) {
      searchFrom = map.findIndex((r) => from + r >= afterRaw);
      if (searchFrom < 0) return null;
    }
    const idx = norm.indexOf(needle, searchFrom);
    if (idx === -1) return null;
    return { start: from + map[idx], end: from + map[idx + needle.length - 1] + 1 };
  }

  function wordsOf(n) {
    return n.split(' ').filter(Boolean);
  }

  function tryRegion(block, from, to, q) {
    // 1) exact
    const exact = findIn(block, from, to, q);
    if (exact) return { ...exact, match: 'exact' };

    // 2) quote with an ellipsis in the middle: match first and last part
    if (q.includes('...')) {
      const parts = q.split('...').map((p) => p.trim()).filter((p) => p.length > 3);
      if (parts.length >= 2) {
        const a = findIn(block, from, to, parts[0]);
        const z = a && findIn(block, from, to, parts[parts.length - 1], a.end);
        if (a && z) return { start: a.start, end: z.end, match: 'partial' };
      }
    }

    const w = wordsOf(q);
    // 3) head ... tail (model slightly changed words in the middle)
    if (w.length >= 8) {
      const head = w.slice(0, 5).join(' ');
      const tail = w.slice(-5).join(' ');
      const a = findIn(block, from, to, head);
      const z = a && findIn(block, from, to, tail, a.end);
      if (a && z && z.end - a.start < q.length * 2) return { start: a.start, end: z.end, match: 'partial' };
    }
    // 4) longest matching prefix (at least 3 words)
    for (let k = w.length - 1; k >= 3; k--) {
      const p = findIn(block, from, to, w.slice(0, k).join(' '));
      if (p) return { ...p, match: 'partial' };
    }
    return null;
  }

  /**
   * @param {{segmentId: string, quote: string}} issue
   * @returns {{range: Range|null, match: string}}
   */
  function anchor(issue) {
    const seg = CRExtract.getSegment(issue.segmentId);
    if (!seg) return { range: null, match: 'missing' };
    const q = cleanQuote(issue.quote);
    const block = CRExtract.getBlock(seg.blockIndex);

    const attempts = [
      [seg.blockIndex, seg.start, seg.end],            // the sentence itself
      [seg.blockIndex, seg.start, block.text.length],  // sentence -> end of paragraph (multi-sentence quote)
      [seg.blockIndex, 0, block.text.length]           // whole paragraph
    ];
    // neighbouring sentences (model picked the wrong id)
    const idx = CRExtract.segmentIndex(seg.id);
    for (const d of [1, -1, 2, -2, 3, -3]) {
      const n = CRExtract.segmentAt(idx + d);
      if (n && n.blockIndex !== seg.blockIndex) attempts.push([n.blockIndex, n.start, n.end]);
    }

    // Exact matches anywhere nearby beat partial matches in the sentence itself.
    for (const [bi, from, to] of attempts) {
      const b = CRExtract.getBlock(bi);
      const hit = findIn(b, from, to, q);
      if (hit) return { range: CRExtract.rangeFor(bi, hit.start, hit.end), match: 'exact' };
    }
    for (const [bi, from, to] of attempts.slice(0, 2)) {
      const hit = tryRegion(CRExtract.getBlock(bi), from, to, q);
      if (hit) return { range: CRExtract.rangeFor(bi, hit.start, hit.end), match: hit.match };
    }
    return { range: CRExtract.rangeFor(seg.blockIndex, seg.start, seg.end), match: 'sentence' };
  }

  globalThis.CRAnchor = { anchor, _cleanQuote: cleanQuote, _findIn: findIn };
})();
