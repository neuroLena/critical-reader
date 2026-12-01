// NVIDIA API Catalog (build.nvidia.com) provider.
// OpenAI-compatible endpoint, free personal API key (nvapi-...), rate-limited (~40 requests/min).
// Runs in the background script only, so the key never touches web pages.

(function () {
  const BASE = 'https://integrate.api.nvidia.com/v1';

  // Free hosted models that fit this task. IDs as listed on build.nvidia.com.
  const CHAT_MODELS = [
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B (fast, default)' },
    { id: 'nvidia/nemotron-3-super-120b-a12b', label: 'Nemotron 3 Super 120B (stronger, slower)' },
    { id: 'nvidia/nemotron-3-nano-30b-a3b', label: 'Nemotron 3 Nano 30B' }
  ];
  const EMBED_MODELS = [
    { id: 'nvidia/llama-nemotron-embed-1b-v2', label: 'Llama Nemotron Embed 1B v2 (multilingual)' }
  ];

  class ApiError extends Error {
    constructor(message, status, body) {
      super(message);
      this.status = status;
      this.body = body;
    }
  }

  async function post(path, apiKey, body, signal) {
    const res = await fetch(BASE + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: 'Bearer ' + apiKey
      },
      body: JSON.stringify(body),
      signal
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try {
        const j = JSON.parse(text);
        msg = j.detail || j.error?.message || j.message || j.title || text;
        if (typeof msg !== 'string') msg = JSON.stringify(msg);
      } catch (_) { /* keep raw text */ }
      const err = new ApiError(`NVIDIA API ${res.status}: ${CRUtil.truncate(msg, 300)}`, res.status, text);
      err.retryAfter = Number(res.headers.get('retry-after')) || 0;
      throw err;
    }
    return JSON.parse(text);
  }

  // Retries on 429 / 5xx with backoff.
  async function postWithRetry(path, apiKey, body, signal, tries = 4) {
    let delay = 4000;
    for (let attempt = 1; ; attempt++) {
      try {
        return await post(path, apiKey, body, signal);
      } catch (e) {
        // TypeError = network failure (offline, blocked); retry that only once.
        const retryable = e.status === 429 || (e.status >= 500 && e.status < 600) || (e.name === 'TypeError' && attempt < 2);
        if (!retryable || attempt >= tries || signal?.aborted) throw e;
        await CRUtil.sleep(e.retryAfter ? e.retryAfter * 1000 : delay);
        delay *= 2;
      }
    }
  }

  // Pulls a JSON object out of a model reply (handles <think> blocks, ``` fences, chatter).
  function extractJson(content) {
    if (content && typeof content === 'object') return content;
    let s = String(content || '');
    s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
    s = s.replace(/^[\s\S]*?<\/think>/i, ''); // unterminated opening think block
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1];
    const start = s.indexOf('{');
    if (start === -1) throw new Error('Model reply contained no JSON object');
    const end = s.lastIndexOf('}');
    let candidate = end > start ? s.slice(start, end + 1) : s.slice(start);
    try {
      return JSON.parse(candidate);
    } catch (_) {
      // Common repairs: trailing commas, truncated output.
      const repaired = candidate.replace(/,\s*([}\]])/g, '$1');
      try {
        return JSON.parse(repaired);
      } catch (_) {
        return salvageIssues(candidate);
      }
    }
  }

  // If the reply was cut off (max_tokens), keep every complete issue object.
  function salvageIssues(s) {
    const arrStart = s.indexOf('[');
    if (arrStart === -1) throw new Error('Could not parse model JSON');
    const issues = [];
    let depth = 0, objStart = -1, inStr = false, esc = false;
    for (let i = arrStart + 1; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') { if (depth === 0) objStart = i; depth++; }
      else if (ch === '}') {
        depth--;
        if (depth === 0 && objStart !== -1) {
          try { issues.push(JSON.parse(s.slice(objStart, i + 1))); } catch (_) { /* skip */ }
          objStart = -1;
        }
      } else if (ch === ']' && depth === 0) break;
    }
    if (!issues.length) throw new Error('Could not parse model JSON');
    return { issues, truncated: true };
  }

  /**
   * Chat completion that must return JSON.
   * Tries the richest request first and drops optional parameters if the endpoint rejects them,
   * because not every hosted model accepts guided_json / chat_template_kwargs.
   */
  async function chatJSON({ apiKey, model, system, user, schema, maxTokens = 3000, temperature = 0.3, thinking = false, useGuidedJson = true, signal }) {
    const base = {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      temperature,
      top_p: 0.95,
      max_tokens: maxTokens,
      stream: false
    };
    const variants = [];
    const withThinking = { ...base, chat_template_kwargs: { enable_thinking: !!thinking } };
    if (useGuidedJson && schema) variants.push({ ...withThinking, nvext: { guided_json: schema } });
    variants.push(withThinking);
    variants.push(base);

    let lastErr;
    for (const body of variants) {
      try {
        const data = await postWithRetry('/chat/completions', apiKey, body, signal);
        const choice = data.choices && data.choices[0];
        const content = choice?.message?.content;
        if (!content) throw new Error('Empty reply from model' + (choice?.finish_reason ? ` (finish_reason: ${choice.finish_reason})` : ''));
        const json = extractJson(content);
        return { json, finishReason: choice.finish_reason, usage: data.usage, raw: content };
      } catch (e) {
        lastErr = e;
        // 400/422 = the endpoint didn't like an optional parameter -> try a simpler request.
        if (e.status === 400 || e.status === 422) continue;
        throw e;
      }
    }
    throw lastErr;
  }

  async function embed({ apiKey, model, texts, signal }) {
    const variants = [
      { input: texts, model, input_type: 'passage', encoding_format: 'float', truncate: 'END' },
      { input: texts, model, encoding_format: 'float', truncate: 'END' }
    ];
    let lastErr;
    for (const body of variants) {
      try {
        const data = await postWithRetry('/embeddings', apiKey, body, signal);
        return data.data.map((d) => d.embedding);
      } catch (e) {
        lastErr = e;
        if (e.status === 400 || e.status === 422) continue;
        throw e;
      }
    }
    throw lastErr;
  }

  async function testKey({ apiKey, model }) {
    const t0 = Date.now();
    const r = await chatJSON({
      apiKey,
      model,
      system: 'Reply with JSON only.',
      user: 'Return {"ok": true}.',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      maxTokens: 50
    });
    return { ok: !!r.json, ms: Date.now() - t0 };
  }

  globalThis.CRNvidia = { BASE, CHAT_MODELS, EMBED_MODELS, chatJSON, embed, testKey, extractJson, ApiError };
})();
