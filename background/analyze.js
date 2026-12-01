// LLM analysis pipeline: segments -> chunks -> prompt -> JSON -> validated issues.
// Pure functions where possible so they can be unit-tested in Node (see tests/).

(function () {
  const DEFAULT_SETTINGS = {
    apiKey: '',
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    customModel: '',
    embedModel: 'nvidia/llama-nemotron-embed-1b-v2',
    outputLanguage: 'auto', // 'auto' (follow page), 'en', 'ru'
    minConfidence: 0.55,
    maxChunkChars: 5000,
    maxPageChars: 40000,
    maxIssuesPerChunk: 8,
    concurrency: 2,
    useGuidedJson: true,
    thinking: false
  };

  const LANGUAGE_NAMES = { en: 'English', ru: 'Russian' };

  function resolveLanguage(setting, pageLang) {
    if (setting && setting !== 'auto') return setting;
    const l = (pageLang || '').toLowerCase();
    return l.startsWith('ru') ? 'ru' : 'en';
  }

  function effectiveModel(settings) {
    return (settings.customModel || '').trim() || settings.model;
  }

  // ---------- chunking ----------

  /** Groups consecutive segments into chunks of at most maxChars characters. */
  function buildChunks(segments, maxChars) {
    const chunks = [];
    let cur = [];
    let size = 0;
    for (const s of segments) {
      const len = s.text.length + s.id.length + 4;
      if (cur.length && size + len > maxChars) {
        chunks.push(cur);
        cur = [];
        size = 0;
      }
      cur.push(s);
      size += len;
    }
    if (cur.length) chunks.push(cur);
    return chunks;
  }

  // ---------- prompt ----------

  function typeListForPrompt() {
    const T = CR_TAXONOMY.types;
    const byCat = {};
    for (const id of CR_MODEL_TYPES) {
      (byCat[T[id].cat] = byCat[T[id].cat] || []).push(`- ${id}: ${T[id].def}`);
    }
    return Object.entries(byCat)
      .map(([cat, lines]) => `${CR_TAXONOMY.categories[cat].label.toUpperCase()}\n${lines.join('\n')}`)
      .join('\n\n');
  }

  const SOCIAL_NOTE = `
The text is a social-media thread: an original post, sometimes earlier posts it replies to, and replies. Each post has its own author.
- Judge each post on its own terms; replies respond to the original post.
- Short, informal, sarcastic or rude replies are not automatically issues. Flag them only when they use a specific technique (for example ad hominem, whataboutism, straw man of the original post, bandwagon, loaded language aimed at a group).
- "speaker": "author" means the person who wrote that post; use "quoted" only when a post quotes someone else.
- Many replies repeating the same wording can be a sign of coordinated posting: mention it in the explanation of one of them if you notice it.
`;

  function buildSystemPrompt({ language, maxIssues, site }) {
    const langName = LANGUAGE_NAMES[language] || 'English';
    const social = site === 'x' ? SOCIAL_NOTE : '';
    return `You are a careful critical-thinking assistant. You read articles and point out specific passages where the reasoning or presentation could mislead a reader. You are fair: you do not flag ordinary persuasion, clearly labelled opinion or properly sourced claims.

You receive numbered sentences like "[s12] text". Report problems ONLY in those numbered sentences.
${social}
Issue types (use exactly these ids in "type"):

${typeListForPrompt()}

Rules:
1. "quote" must be copied character-for-character from ONE sentence (the one named in "segment_id"): the shortest span (3-40 words) that shows the problem. Never paraphrase, never join sentences, never add "...".
2. Be conservative. If unsure, leave it out. Typically 0-5 issues per batch; never more than ${maxIssues}.
3. If the problem is in words the article quotes from someone else, set "speaker" to "quoted"; if it is the author's own wording or framing, set "author".
4. "confidence": 0.9 = textbook example most readers would agree on; 0.6 = likely but debatable. Do not report anything below 0.5.
5. "severity": 1 = minor, 2 = could mislead, 3 = a central claim rests on it.
6. "explanation": 1-2 concrete sentences about THIS passage (not a textbook definition).
7. "reader_question": one question a critical reader should ask here.
8. "charitable_reading": one sentence on the most reasonable interpretation under which the passage would be fine.
9. Write "explanation", "reader_question" and "charitable_reading" in ${langName}. Keep "quote" in the original language of the article.
10. Output a single JSON object and nothing else: {"issues": [...]}. If nothing qualifies, output {"issues": []}.`;
  }

  const ROLE_LABEL = { post: 'original post', reply: 'reply', earlier: 'earlier post in the thread' };

  function formatLines(chunk) {
    const out = [];
    let lastPost = null;
    for (const s of chunk) {
      if (s.post && s.post.index !== lastPost) {
        lastPost = s.post.index;
        const when = s.post.time ? ' \u00b7 ' + s.post.time.slice(0, 10) : '';
        out.push(`--- Post ${s.post.index} \u00b7 ${ROLE_LABEL[s.post.role] || s.post.role} by ${s.post.author || 'unknown'}${when} ---`);
      }
      out.push(`[${s.id}]${s.heading ? ' (heading)' : ''} ${s.text}`);
    }
    return out.join('\n');
  }

  function buildUserPrompt({ meta, lede, chunk, index, total }) {
    const lines = formatLines(chunk);
    // Later batches get the opening (or, on X, the original post) as context; the first batch already contains it.
    const what = meta.site === 'x' ? 'The original post' : 'Opening of the article';
    const context = index > 0
      ? `${what}, for context only (do not report issues from it unless they appear in the numbered sentences below):
"""${lede}"""

`
      : '';
    const title = meta.site === 'x' && meta.x ? `X thread started by ${meta.x.mainAuthor}` : meta.title || '(unknown)';
    return `${meta.site === 'x' ? 'Source' : 'Article title'}: ${title}
URL: ${meta.url || '(unknown)'}

${context}Sentences to review (batch ${index + 1} of ${total}):
${lines}`;
  }

  function buildSchema(maxIssues) {
    return {
      type: 'object',
      properties: {
        issues: {
          type: 'array',
          maxItems: maxIssues,
          items: {
            type: 'object',
            properties: {
              segment_id: { type: 'string' },
              quote: { type: 'string' },
              type: { type: 'string', enum: CR_MODEL_TYPES },
              severity: { type: 'integer', minimum: 1, maximum: 3 },
              confidence: { type: 'number', minimum: 0, maximum: 1 },
              speaker: { type: 'string', enum: ['author', 'quoted'] },
              explanation: { type: 'string' },
              reader_question: { type: 'string' },
              charitable_reading: { type: 'string' }
            },
            required: ['segment_id', 'quote', 'type', 'severity', 'confidence', 'speaker', 'explanation', 'reader_question', 'charitable_reading']
          }
        }
      },
      required: ['issues']
    };
  }

  // ---------- validation ----------

  /**
   * Turns raw model output into clean issue objects. Drops anything malformed
   * (unknown segment, unknown type, empty quote, below confidence floor).
   */
  function validateIssues(json, chunk, { minConfidence = 0.5, model = '' } = {}) {
    const ids = new Set(chunk.map((s) => s.id));
    const segById = new Map(chunk.map((s) => [s.id, s]));
    const raw = Array.isArray(json?.issues) ? json.issues : Array.isArray(json) ? json : [];
    const out = [];
    const dropped = [];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      let segId = String(r.segment_id ?? r.segmentId ?? r.id ?? '').trim().replace(/^\[|\]$/g, '');
      if (/^\d+$/.test(segId)) segId = 's' + segId;
      let type = String(r.type || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
      const quote = CRUtil.squash(String(r.quote || '')).replace(/^["'“«]+|["'”»]+$/g, '');
      const conf = CRUtil.clamp(r.confidence ?? 0.6, 0, 1);
      const reason =
        !ids.has(segId) ? 'unknown segment' :
        !CR_TAXONOMY.types[type] || CR_TAXONOMY.types[type].local ? 'unknown type' :
        quote.length < 3 ? 'empty quote' :
        conf < minConfidence ? 'low confidence' : null;
      if (reason) {
        dropped.push({ reason, type, segId });
        continue;
      }
      out.push({
        segmentId: segId,
        quote: CRUtil.truncate(quote, 500),
        type,
        category: CR_TAXONOMY.types[type].cat,
        severity: Math.round(CRUtil.clamp(r.severity ?? 2, 1, 3)),
        confidence: conf,
        speaker: r.speaker === 'quoted' ? 'quoted' : 'author',
        explanation: CRUtil.truncate(CRUtil.squash(r.explanation), 600),
        readerQuestion: CRUtil.truncate(CRUtil.squash(r.reader_question ?? r.readerQuestion), 300),
        charitableReading: CRUtil.truncate(CRUtil.squash(r.charitable_reading ?? r.charitableReading), 300),
        source: 'ai',
        model,
        ...(segById.get(segId).post ? { post: postSummary(segById.get(segId).post) } : {})
      });
    }
    return { issues: out, dropped };
  }

  function postSummary(p) {
    return { index: p.index, author: p.author, role: p.role, id: p.id };
  }

  /** Removes near-duplicates: same segment + same type + overlapping quote. */
  function dedupe(issues) {
    const kept = [];
    for (const is of issues) {
      const nq = CRUtil.normalize(is.quote);
      const dup = kept.find((k) =>
        k.segmentId === is.segmentId &&
        k.type === is.type &&
        (CRUtil.normalize(k.quote).includes(nq) || nq.includes(CRUtil.normalize(k.quote))));
      if (!dup) kept.push(is);
      else if (is.confidence > dup.confidence) Object.assign(dup, is, { id: dup.id });
    }
    return kept;
  }

  // ---------- runner ----------

  /**
   * Runs the LLM over all chunks with limited concurrency.
   * onChunk(issues, info) is called as each chunk finishes so the UI can update progressively.
   */
  async function analyzeWithLLM({ settings, meta, segments, onChunk, signal }) {
    const language = resolveLanguage(settings.outputLanguage, meta.lang);
    const model = effectiveModel(settings);
    const chunks = buildChunks(segments, settings.maxChunkChars);
    const mainPost = segments.filter((s) => s.post && s.post.role === 'post');
    const lede = CRUtil.truncate((mainPost.length ? mainPost : segments.slice(0, 6)).map((s) => s.text).join(' '), 700);
    const system = buildSystemPrompt({ language, maxIssues: settings.maxIssuesPerChunk, site: meta.site });
    const schema = buildSchema(settings.maxIssuesPerChunk);

    let next = 0;
    let done = 0;
    const errors = [];

    async function worker() {
      while (next < chunks.length && !signal?.aborted) {
        const i = next++;
        const chunk = chunks[i];
        try {
          const r = await CRNvidia.chatJSON({
            apiKey: settings.apiKey,
            model,
            system,
            user: buildUserPrompt({ meta, lede, chunk, index: i, total: chunks.length }),
            schema,
            thinking: settings.thinking,
            maxTokens: settings.thinking ? 8000 : 3000,
            useGuidedJson: settings.useGuidedJson,
            signal
          });
          const { issues, dropped } = validateIssues(r.json, chunk, { minConfidence: 0.5, model });
          done++;
          await onChunk(issues, { index: i, done, total: chunks.length, dropped, truncated: !!r.json?.truncated || r.finishReason === 'length' });
        } catch (e) {
          done++;
          errors.push({ chunk: i, message: e.message, status: e.status });
          await onChunk([], { index: i, done, total: chunks.length, error: e.message });
          // A bad key or missing model will fail every chunk; stop early.
          if (e.status === 401 || e.status === 403 || e.status === 404) {
            next = chunks.length;
          }
        }
      }
    }

    const workers = Array.from({ length: Math.max(1, Math.min(settings.concurrency, chunks.length)) }, worker);
    await Promise.all(workers);
    return { chunks: chunks.length, errors, language, model };
  }

  globalThis.CRAnalyze = {
    DEFAULT_SETTINGS,
    resolveLanguage,
    effectiveModel,
    buildChunks,
    buildSystemPrompt,
    buildUserPrompt,
    buildSchema,
    validateIssues,
    postSummary,
    dedupe,
    analyzeWithLLM
  };
})();
