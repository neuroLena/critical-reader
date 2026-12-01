import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackground, plain } from './helpers.mjs';

test('normalizeWithMap maps normalised chars back to raw offsets', () => {
  const g = loadBackground();
  const raw = 'He said “Hello,\n   World” — twice.';
  const { norm, map } = g.CRUtil.normalizeWithMap(raw);
  assert.equal(norm, 'he said "hello, world" - twice.');
  const i = norm.indexOf('hello, world');
  const rawSlice = raw.slice(map[i], map[i + 'hello, world'.length - 1] + 1);
  assert.equal(rawSlice, 'Hello,\n   World');
});

test('heuristics find English signals', () => {
  const g = loadBackground();
  const segs = [
    { id: 's1', text: 'Experts say the plan will cripple local businesses.' },
    { id: 's2', text: 'Traffic accidents rose 40% after a similar scheme in another city.' },
    { id: 's3', text: 'According to the 2025 survey, 18% of residents cycle weekly.' },
    { id: 's4', text: 'Obviously, nobody asked for this. Act now before it’s too late.' },
    { id: 's5', text: 'Everyone knows that all politicians lie.' },
    { id: 's6', text: 'The council meets on Thursday.' }
  ];
  const out = plain(g.CRHeuristics.run(segs, 'en'));
  const types = (id) => out.filter((o) => o.segmentId === id).map((o) => o.type).sort();
  assert.deepEqual(types('s1'), ['signal_vague_source']);
  assert.deepEqual(types('s2'), ['signal_number_no_source']);
  assert.deepEqual(types('s3'), [], 'sourced number must not be flagged');
  assert.ok(types('s4').includes('signal_obviousness'));
  assert.ok(types('s5').includes('signal_absolute'));
  assert.deepEqual(types('s6'), []);
  assert.equal(out.find((o) => o.segmentId === 's1').quote, 'Experts say');
});

test('heuristics find Russian signals and explain in Russian', () => {
  const g = loadBackground();
  const segs = [
    { id: 's1', text: 'Эксперты считают, что новые тарифы разорят малый бизнес.' },
    { id: 's2', text: 'Очевидно, что чиновники думают только о деньгах.' },
    { id: 's3', text: 'Все жители понимают, что это обычный грабёж.' },
    { id: 's4', text: 'Число пустующих магазинов выросло на 35%.' },
    { id: 's5', text: 'По данным городского отчёта, заняты около 90% мест.' },
    { id: 's6', text: 'Действуйте сейчас, пока не поздно.' }
  ];
  const out = plain(g.CRHeuristics.run(segs, 'ru'));
  const has = (id, type) => out.some((o) => o.segmentId === id && o.type === type);
  assert.ok(has('s1', 'signal_vague_source'));
  assert.ok(has('s2', 'signal_obviousness'));
  assert.ok(has('s3', 'signal_absolute'));
  assert.ok(has('s4', 'signal_number_no_source'));
  assert.ok(!has('s5', 'signal_number_no_source'), 'sourced number must not be flagged');
  assert.ok(has('s6', 'signal_urgency'));
  assert.match(out[0].explanation, /[А-Яа-я]/);
});

test('buildChunks respects the size limit and keeps order', () => {
  const g = loadBackground();
  const segs = Array.from({ length: 50 }, (_, i) => ({ id: 's' + (i + 1), text: 'x'.repeat(180) }));
  const chunks = g.CRAnalyze.buildChunks(segs, 1000);
  assert.ok(chunks.length > 5);
  for (const c of chunks) assert.ok(c.reduce((n, s) => n + s.text.length + s.id.length + 4, 0) <= 1000);
  assert.deepEqual(plain(chunks.flat().map((s) => s.id)), segs.map((s) => s.id));
});

test('extractJson copes with fences, think blocks, trailing commas and truncation', () => {
  const g = loadBackground();
  const X = g.CRNvidia.extractJson;
  assert.equal(X('```json\n{"issues": []}\n```').issues.length, 0);
  assert.equal(X('<think>hmm {not json}</think>\n{"issues":[{"a":1}]}').issues.length, 1);
  assert.equal(X('Sure! {"issues":[{"a":1},],}').issues.length, 1);
  const cut = X('{"issues":[{"segment_id":"s1","quote":"a b c"},{"segment_id":"s2","quote":"d e');
  assert.equal(cut.issues.length, 1);
  assert.equal(cut.truncated, true);
  assert.throws(() => X('no json here'));
});

test('validateIssues keeps good findings and drops bad ones', () => {
  const g = loadBackground();
  const chunk = [{ id: 's1', text: 'a' }, { id: 's2', text: 'b' }];
  const json = {
    issues: [
      { segment_id: 's1', quote: '“Experts say”', type: 'vague_attribution', severity: 2, confidence: 0.8, speaker: 'author', explanation: 'e', reader_question: 'q', charitable_reading: 'c' },
      { segment_id: '2', quote: 'something here', type: 'Straw man', severity: 9, confidence: 0.7, speaker: 'quoted', explanation: 'e', reader_question: 'q', charitable_reading: 'c' },
      { segment_id: 's9', quote: 'abc', type: 'straw_man', confidence: 0.9 },
      { segment_id: 's1', quote: 'abc', type: 'made_up_type', confidence: 0.9 },
      { segment_id: 's1', quote: 'abc', type: 'straw_man', confidence: 0.3 },
      { segment_id: 's1', quote: 'abc', type: 'signal_absolute', confidence: 0.9 }
    ]
  };
  const { issues, dropped } = plain(g.CRAnalyze.validateIssues(json, chunk, { minConfidence: 0.5, model: 'm' }));
  assert.equal(issues.length, 2);
  assert.equal(issues[0].quote, 'Experts say');
  assert.equal(issues[0].category, 'evidence');
  assert.equal(issues[1].segmentId, 's2');
  assert.equal(issues[1].type, 'straw_man');
  assert.equal(issues[1].severity, 3);
  assert.equal(issues[1].speaker, 'quoted');
  assert.deepEqual(dropped.map((d) => d.reason).sort(), ['low confidence', 'unknown segment', 'unknown type', 'unknown type']);
});

test('schema enum = model types, prompt lists every type', () => {
  const g = loadBackground();
  const schema = g.CRAnalyze.buildSchema(8);
  assert.deepEqual(plain(schema.properties.issues.items.properties.type.enum), plain(g.CR_MODEL_TYPES));
  const prompt = g.CRAnalyze.buildSystemPrompt({ language: 'ru', maxIssues: 8 });
  for (const t of g.CR_MODEL_TYPES) assert.ok(prompt.includes(t), t);
  assert.ok(prompt.includes('Russian'));
  assert.ok(!prompt.includes('signal_'));
});

function fakeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
}

test('chatJSON drops guided_json when the endpoint rejects it', async () => {
  const bodies = [];
  const g = loadBackground({
    fetch: async (url, opts) => {
      const body = JSON.parse(opts.body);
      bodies.push(body);
      if (body.nvext) return fakeResponse(400, { detail: 'unknown field nvext' });
      return fakeResponse(200, { choices: [{ finish_reason: 'stop', message: { content: '{"issues":[]}' } }] });
    }
  });
  const r = await g.CRNvidia.chatJSON({ apiKey: 'k', model: 'nvidia/x', system: 's', user: 'u', schema: { type: 'object' } });
  assert.equal(r.json.issues.length, 0);
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].nvext && !bodies[1].nvext);
  assert.equal(bodies[1].chat_template_kwargs.enable_thinking, false);
  assert.equal(bodies[0].model, 'nvidia/x');
});

test('chatJSON does not retry a bad key', async () => {
  let calls = 0;
  const g = loadBackground({ fetch: async () => { calls++; return fakeResponse(401, { detail: 'Unauthorized' }); } });
  await assert.rejects(() => g.CRNvidia.chatJSON({ apiKey: 'bad', model: 'm', system: 's', user: 'u' }), (e) => e.status === 401);
  assert.equal(calls, 1);
});

test('analyzeWithLLM runs every chunk and reports progress', async () => {
  const g = loadBackground({
    fetch: async (url, opts) => {
      const body = JSON.parse(opts.body);
      const firstId = body.messages[1].content.match(/\[(s\d+)\]/)[1];
      const content = JSON.stringify({ issues: [{ segment_id: firstId, quote: 'word word word', type: 'loaded_language', severity: 2, confidence: 0.8, speaker: 'author', explanation: 'e', reader_question: 'q', charitable_reading: 'c' }] });
      return fakeResponse(200, { choices: [{ finish_reason: 'stop', message: { content } }] });
    }
  });
  const segments = Array.from({ length: 30 }, (_, i) => ({ id: 's' + (i + 1), text: 'word word word ' + 'y'.repeat(300) }));
  const settings = { ...g.CRAnalyze.DEFAULT_SETTINGS, apiKey: 'k', maxChunkChars: 2000 };
  const got = [];
  const r = await g.CRAnalyze.analyzeWithLLM({
    settings, meta: { title: 't', url: 'u', lang: 'en' }, segments,
    onChunk: async (issues, info) => got.push({ n: issues.length, ...info })
  });
  assert.equal(r.errors.length, 0);
  assert.equal(got.length, r.chunks);
  assert.equal(got.reduce((n, x) => n + x.n, 0), r.chunks);
  assert.equal(Math.max(...got.map((x) => x.done)), r.chunks);
});

test('similarity mock: copy scores highest, unrelated lowest', async () => {
  const g = loadBackground();
  const sentences = [
    'The council will vote next Thursday on a plan to add 14 kilometres of protected bike lanes to the town centre.',
    'Councillor Dana Marsh said the network would connect Harbour Street with the railway station by 2027.',
    'Traffic accidents rose 40% after a similar scheme in Westbrook, according to the regional safety board.',
    'Local resident Tom Avery told the meeting that shop owners had not been consulted about the parking changes.',
    'The scheme has a budget of NZ$6.2 million over three years, most of it from the national transport fund.',
    'A final decision on the second stage is expected after public consultation closes in September.'
  ];
  const segments = sentences.map((t, i) => ({ id: 's' + (i + 1), text: t }));
  const r = plain(await g.CRSimilarity.findSimilar({
    meta: { url: 'https://news.example/a', title: 'Bike lanes' },
    segments,
    settings: { apiKey: '' }
  }));
  assert.equal(r.provider, 'mock');
  assert.ok(r.queries.length >= 2);
  assert.ok(r.queries.every((q) => q.startsWith('"') && q.endsWith('"')));
  assert.equal(r.results[0].verdict.key, 'copy');
  assert.ok(r.results[0].containment > r.results[1].containment);
  assert.ok(r.results[2].containment < 0.3);
  assert.ok(r.results[0].matches.length > 0);
  assert.match(r.embedNote, /API key/);
});
