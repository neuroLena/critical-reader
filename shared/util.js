// Small helpers shared by background, content scripts and tests.
// Classic script: attaches everything to globalThis.CRUtil.

(function () {
  // Characters we treat as equivalent when matching quotes back to the page.
  const CHAR_MAP = {
    '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '″': '"',
    '‘': "'", '’': "'", '‚': "'", '′': "'", '`': "'",
    '–': '-', '—': '-', '−': '-', '‐': '-', '‑': '-',
    ' ': ' ', ' ': ' ', ' ': ' ',
    '…': '...',
    'ё': 'е', 'Ё': 'Е' // ё -> е (Russian texts are inconsistent about it)
  };
  const DROP = new Set(['­', '​', '‌', '‍', '﻿']);

  /**
   * Normalises text for fuzzy matching and keeps a map from each output
   * character back to its index in the raw input.
   * Collapses whitespace, unifies quotes/dashes, lowercases.
   */
  function normalizeWithMap(raw) {
    let norm = '';
    const map = [];
    for (let i = 0; i < raw.length; i++) {
      const c0 = raw[i];
      if (DROP.has(c0)) continue;
      let c = CHAR_MAP[c0] !== undefined ? CHAR_MAP[c0] : c0;
      if (/\s/.test(c)) {
        if (norm.length && norm[norm.length - 1] !== ' ') {
          norm += ' ';
          map.push(i);
        }
        continue;
      }
      for (const ch of c) {
        let lower = ch.toLowerCase();
        if (lower.length !== 1) lower = lower[0];
        norm += lower;
        map.push(i);
      }
    }
    // trim trailing space
    if (norm.endsWith(' ')) {
      norm = norm.slice(0, -1);
      map.pop();
    }
    return { norm, map };
  }

  function normalize(raw) {
    return normalizeWithMap(raw || '').norm.trim();
  }

  // Collapse whitespace only (for display / sending to the model).
  function squash(s) {
    return (s || '').replace(/\s+/g, ' ').trim();
  }

  // FNV-1a 32-bit hash, good enough for cache keys.
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // Unicode-aware word list (works for Latin and Cyrillic).
  function words(text) {
    return normalize(text).match(/[\p{L}\p{N}]+/gu) || [];
  }

  function clamp(n, lo, hi) {
    n = Number(n);
    if (!Number.isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, n));
  }

  function truncate(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  globalThis.CRUtil = { normalizeWithMap, normalize, squash, hash, sleep, words, clamp, truncate };
})();
