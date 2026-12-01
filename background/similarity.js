// "Find similar content" — MOCKUP.
//
// What is real here:
//   - picking distinctive sentences and turning them into exact-phrase search queries
//   - the overlap scoring (word 5-gram shingles: containment + Jaccard)
//   - optional semantic similarity with a free NVIDIA embedding model
// What is mocked:
//   - the web search + page fetch. MockSearchProvider fabricates candidate pages from the
//     current article (a "republished copy", a "partial rewrite", an "unrelated page") on
//     reserved .example domains, so the scoring and UI can be exercised end to end.
//   Swap in a real provider (see BraveSearchProvider sketch below) to make it live.

(function () {
  // ---------- picking queries ----------

  function distinctiveness(text) {
    const w = CRUtil.words(text);
    if (w.length < 8 || w.length > 60) return 0;
    let score = Math.min(w.length, 30);
    score += (text.match(/\d/g) || []).length * 0.7;           // numbers are specific
    score += (text.match(/(?<=\s)\p{Lu}\p{L}+/gu) || []).length;  // names / proper nouns (not sentence-initial)
    score += (text.match(/["“«]/g) || []).length * 2;   // quotations
    return score;
  }

  /** Picks n distinctive sentences, spread across the article. */
  function pickQuerySentences(segments, n = 4) {
    const body = segments.filter((s) => !s.heading);
    if (!body.length) return [];
    const scored = body.map((s, i) => ({ s, i, score: distinctiveness(s.text) })).filter((x) => x.score > 0);
    const bucketSize = Math.max(1, Math.ceil(body.length / n));
    const picks = [];
    for (let b = 0; b < n; b++) {
      const inBucket = scored.filter((x) => Math.floor(x.i / bucketSize) === b);
      if (!inBucket.length) continue;
      inBucket.sort((a, c) => c.score - a.score);
      picks.push(inBucket[0].s);
    }
    return picks;
  }

  /** Search engines handle exact phrases of ~10-15 words best. */
  function toQuery(text, maxWords = 14) {
    const w = CRUtil.squash(text).split(' ');
    return '"' + w.slice(0, maxWords).join(' ').replace(/["“”«»]/g, '') + '"';
  }

  // ---------- scoring ----------

  function shingles(text, k = 5) {
    const w = CRUtil.words(text);
    const set = new Set();
    for (let i = 0; i + k <= w.length; i++) set.add(w.slice(i, i + k).join(' '));
    return set;
  }

  function overlap(aSet, bSet) {
    if (!aSet.size || !bSet.size) return { jaccard: 0, containment: 0, shared: 0 };
    let shared = 0;
    for (const x of aSet) if (bSet.has(x)) shared++;
    return {
      jaccard: shared / (aSet.size + bSet.size - shared),
      containment: shared / aSet.size, // share of OUR text found in the candidate
      shared
    };
  }

  function cosine(a, b) {
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    return na && nb ? dot / Math.sqrt(na * nb) : 0;
  }

  function verdict({ containment, cosine: cos }) {
    if (containment >= 0.5) return { key: 'copy', label: 'Near-duplicate / republished' };
    if (containment >= 0.12) return { key: 'partial', label: 'Partial reuse of text' };
    if (cos != null && cos >= 0.8) return { key: 'topic', label: 'Same topic, different wording' };
    return { key: 'unrelated', label: 'Little overlap' };
  }

  /** Which of our sentences appear (5-gram overlap) in the candidate text. */
  function matchedSentences(segments, candShingles, limit = 3) {
    const hits = [];
    for (const s of segments) {
      const sh = shingles(s.text);
      if (sh.size < 2) continue;
      const o = overlap(sh, candShingles);
      if (o.containment >= 0.6) hits.push({ segmentId: s.id, text: s.text, containment: o.containment });
    }
    hits.sort((a, b) => b.containment - a.containment);
    return hits.slice(0, limit);
  }

  // ---------- providers ----------

  // Deterministic pseudo-random generator so the mock gives the same results each run.
  function rng(seed) {
    let x = parseInt(CRUtil.hash(seed), 16) || 1;
    return () => ((x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) ^ (x + 0x6d2b79f5)) >>> 0) / 4294967296;
  }

  const FILLER = [
    'Readers interested in this topic may also want to look at the wider economic picture.',
    'The debate has continued for several years with no clear consensus among researchers.',
    'Local officials said they would publish more information in the coming weeks.',
    'Several community groups have organised public meetings to discuss the proposal.',
    'Weather conditions in the region are expected to remain stable this week.',
    'The company reported its quarterly results on Tuesday, in line with expectations.',
    'A spokesperson declined to comment further on the details of the agreement.',
    'Historians note that similar arguments were made in earlier decades.'
  ];

  const MockSearchProvider = {
    name: 'mock',
    /** Returns fake "fetched pages" built from the article itself. */
    async searchAndFetch({ meta, segments, queries }) {
      await CRUtil.sleep(600); // feel like a network call
      const rand = rng(meta.url + segments.length);
      const body = segments.filter((s) => !s.heading).map((s) => s.text);
      const host = (() => { try { return new URL(meta.url).hostname; } catch (_) { return 'source.example'; } })();
      const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

      // 1) Republished copy: ~90% of sentences verbatim, a few dropped.
      const copy = body.filter(() => rand() > 0.1).join(' ');
      // 2) Partial rewrite: ~35% verbatim, the rest replaced with filler.
      const partial = body.map((t) => (rand() < 0.35 ? t : FILLER[Math.floor(rand() * FILLER.length)])).join(' ');
      // 3) Unrelated page that happens to match one query phrase.
      const unrelated = FILLER.join(' ') + ' ' + (body[Math.floor(rand() * body.length)] || '');

      return [
        {
          title: `[MOCK] ${meta.title || 'Article'} — syndicated copy`,
          url: `https://news-aggregator.example/${CRUtil.hash(meta.url)}`,
          domain: 'news-aggregator.example',
          published: daysAgo(1),
          matchedQuery: queries[0] || '',
          text: copy
        },
        {
          title: `[MOCK] Opinion: a take on “${CRUtil.truncate(meta.title || 'this story', 50)}”`,
          url: `https://blog-network.example/posts/${CRUtil.hash(meta.url + 'p')}`,
          domain: 'blog-network.example',
          published: daysAgo(3),
          matchedQuery: queries[1] || queries[0] || '',
          text: partial
        },
        {
          title: '[MOCK] Weekly round-up',
          url: 'https://weekly-roundup.example/issue-42',
          domain: 'weekly-roundup.example',
          published: daysAgo(9),
          matchedQuery: queries[2] || queries[0] || '',
          text: unrelated
        }
      ].map((r) => ({ ...r, mock: true, originalHost: host }));
    }
  };

  /*
   * Sketch of a real provider (not wired up in the prototype):
   *
   * const BraveSearchProvider = {
   *   name: 'brave',
   *   async searchAndFetch({ queries, apiKey }) {
   *     const results = [];
   *     for (const q of queries) {
   *       const r = await fetch('https://api.search.brave.com/res/v1/web/search?count=5&q=' + encodeURIComponent(q),
   *         { headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey } });
   *       const j = await r.json();
   *       for (const item of j.web?.results || []) results.push({ title: item.title, url: item.url, matchedQuery: q });
   *     }
   *     // de-duplicate by URL, drop the article's own domain, then for each URL:
   *     //   fetch(url) -> DOMParser -> Readability -> textContent  (needs optional <all_urls> permission)
   *     return deduped.map(... => ({ ...r, text }));
   *   }
   * };
   * Requires adding "https://api.search.brave.com/*" to host_permissions.
   */

  // ---------- main ----------

  async function findSimilar({ meta, segments, settings, provider = MockSearchProvider, signal }) {
    const picks = pickQuerySentences(segments, 4);
    const queries = picks.map((s) => toQuery(s.text));
    const pageText = segments.map((s) => s.text).join(' ');
    const pageSh = shingles(pageText);

    const candidates = await provider.searchAndFetch({ meta, segments, queries, signal });

    let embeddings = null;
    let embedNote = '';
    if (settings.apiKey) {
      try {
        const texts = [pageText, ...candidates.map((c) => c.text)].map((t) => t.slice(0, 6000));
        embeddings = await CRNvidia.embed({ apiKey: settings.apiKey, model: settings.embedModel, texts, signal });
      } catch (e) {
        embedNote = 'Semantic similarity unavailable: ' + e.message;
      }
    } else {
      embedNote = 'Add an NVIDIA API key in Settings to also score semantic similarity.';
    }

    const results = candidates.map((c, i) => {
      const candSh = shingles(c.text);
      const o = overlap(pageSh, candSh);
      const cos = embeddings ? cosine(embeddings[0], embeddings[i + 1]) : null;
      return {
        title: c.title,
        url: c.url,
        domain: c.domain,
        published: c.published,
        matchedQuery: c.matchedQuery,
        mock: !!c.mock,
        containment: o.containment,
        jaccard: o.jaccard,
        cosine: cos,
        verdict: verdict({ containment: o.containment, cosine: cos }),
        matches: matchedSentences(segments, candSh),
        snippet: CRUtil.truncate(c.text, 220)
      };
    });
    results.sort((a, b) => b.containment - a.containment || (b.cosine ?? 0) - (a.cosine ?? 0));

    return { provider: provider.name, queries, querySegmentIds: picks.map((s) => s.id), results, embedNote };
  }

  globalThis.CRSimilarity = {
    findSimilar,
    pickQuerySentences,
    toQuery,
    shingles,
    overlap,
    cosine,
    verdict,
    MockSearchProvider
  };
})();
