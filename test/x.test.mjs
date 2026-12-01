import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, loadBackground, plain } from './helpers.mjs';

const THREAD_URL = 'https://x.com/alice_m/status/1001';

test('X post page: posts + replies extracted with authors and roles, chrome/ads skipped', () => {
  const w = loadPage('x-thread.html', THREAD_URL);
  const { meta, segments } = plain(w.CRExtract.extract({}));
  assert.equal(meta.extractor, 'x-thread');
  assert.equal(meta.site, 'x');
  assert.equal(meta.x.statusId, '1001');
  assert.equal(meta.x.mainAuthor, '@alice_m');
  assert.equal(meta.x.postCount, 7, 'ad must be skipped');
  assert.equal(meta.x.truncatedPosts, 1);
  assert.deepEqual(meta.x.postIds, ['1001', '1002', '1003', '1004', '1005', '1006', '1007']);

  const all = segments.map((s) => s.text).join('\n');
  assert.ok(!all.includes('Winter sale'), 'promoted post skipped');
  assert.ok(!all.includes('Trending'), 'sidebar skipped');
  assert.ok(!all.includes('Notifications'), 'nav skipped');

  const first = segments[0];
  assert.equal(first.post.role, 'post');
  assert.equal(first.post.author, '@alice_m');
  const carl = segments.find((s) => s.text.includes("you don't even live here"));
  assert.equal(carl.post.role, 'reply');
  assert.equal(carl.post.author, '@carl_p');
  // the main post is split into sentences
  assert.ok(segments.filter((s) => s.post.author === '@alice_m').length >= 3);
  // Russian reply segmented with its own lang attribute
  const olga = segments.filter((s) => s.post.author === '@olga_v');
  assert.equal(olga.length, 2);
  // page language detected from the posts, not from <html lang>
  assert.equal(meta.lang, 'en');
});

test('X: quotes anchor inside posts, including text next to a hashtag link', () => {
  const w = loadPage('x-thread.html', THREAD_URL);
  const { segments } = plain(w.CRExtract.extract({}));
  const seg = segments.find((s) => s.text.startsWith('Either we stop it now'));
  const a = w.CRAnchor.anchor({ segmentId: seg.id, quote: 'Either we stop it now or we lose our town' });
  assert.equal(a.match, 'exact');
  assert.equal(a.range.toString(), 'Either we stop it now or we lose our town');
  const carl = segments.find((s) => s.text.includes("you don't even live here"));
  const b = w.CRAnchor.anchor({ segmentId: carl.id, quote: 'you don’t even live here' }); // curly apostrophe from the model
  assert.equal(b.match, 'exact');
});

test('X feed / profile pages give a clear message instead of garbage', () => {
  for (const url of ['https://x.com/home', 'https://x.com/alice_m', 'https://twitter.com/explore']) {
    const w = loadPage('x-thread.html', url);
    const { meta, segments } = plain(w.CRExtract.extract({}));
    assert.equal(segments.length, 0, url);
    assert.match(meta.error, /open a single post/i, url);
  }
});

test('X: "analyze selected text" still works anywhere on X', () => {
  const w = loadPage('x-thread.html', 'https://x.com/home');
  const el = [...w.document.querySelectorAll('[data-testid="tweetText"]')].find((x) => x.textContent.includes('Which experts'));
  const r = w.document.createRange();
  r.selectNodeContents(el);
  w.getSelection().addRange(r);
  const { meta, segments } = plain(w.CRExtract.extract({ selectionOnly: true }));
  assert.equal(meta.extractor, 'selection');
  assert.equal(segments.length, 2);
});

test('prompt for X threads groups sentences by post and adds social-media rules', () => {
  const g = loadBackground();
  const w = loadPage('x-thread.html', THREAD_URL);
  const ex = plain(w.CRExtract.extract({}));
  const user = g.CRAnalyze.buildUserPrompt({ meta: ex.meta, lede: 'x', chunk: ex.segments, index: 0, total: 1 });
  assert.match(user, /--- Post 1 · original post by @alice_m · 2026-11-30 ---\n\[s1\]/);
  assert.match(user, /--- Post 3 · reply by @carl_p/);
  assert.match(user, /^Source: X thread started by @alice_m/);
  const sysX = g.CRAnalyze.buildSystemPrompt({ language: 'en', maxIssues: 8, site: 'x' });
  const sysA = g.CRAnalyze.buildSystemPrompt({ language: 'en', maxIssues: 8 });
  assert.ok(sysX.includes('social-media thread'));
  assert.ok(!sysA.includes('social-media thread'));
  // validated AI issues carry the post's author
  const seg = ex.segments.find((s) => s.post.author === '@carl_p');
  const { issues } = plain(g.CRAnalyze.validateIssues({ issues: [{ segment_id: seg.id, quote: 'you don\'t even live here', type: 'ad_hominem', severity: 2, confidence: 0.9, speaker: 'author', explanation: 'e', reader_question: 'q', charitable_reading: 'c' }] }, ex.segments));
  assert.equal(issues[0].post.author, '@carl_p');
  assert.equal(issues[0].post.role, 'reply');
});

test('X: identical replies from different accounts are flagged without any API', () => {
  const g = loadBackground();
  const w = loadPage('x-thread.html', THREAD_URL);
  const ex = plain(w.CRExtract.extract({}));
  const dup = plain(g.CRHeuristics.runThread(ex.segments, 'en'));
  assert.equal(dup.length, 2);
  assert.ok(dup.every((d) => d.type === 'signal_duplicate_post' && /@dana_88, @erin_k22/.test(d.explanation)));
  for (const d of dup) assert.equal(w.CRAnchor.anchor(d).match, 'exact');
});

test('.env parser reads only X_* keys', () => {
  const g = loadBackground();
  const env = plain(g.CREnv.parseEnv(`
# comment
export X_BEARER_TOKEN="AAAA%2Fabc==xyz"
GITHUB_TOKEN=ghp_secret
X_OTHER = plain value # inline comment
NVIDIA_API_KEY=nvapi-zzz
`));
  assert.deepEqual(env, { X_BEARER_TOKEN: 'AAAA%2Fabc==xyz', X_OTHER: 'plain value' });
});

function fakeXFetch(log, posts) {
  return async (url, opts) => {
    log.push({ url: String(url), opts });
    const u = new URL(String(url));
    const q = u.searchParams.get('query');
    const data = posts(q);
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ data, meta: { result_count: data.length } }) };
  };
}

test('X copy search: request shape, own post excluded, copy detected, cost reported', async () => {
  const log = [];
  const g = loadBackground({
    fetch: fakeXFetch(log, (q) => {
      if (q.includes('Stop the war on drivers')) {
        return [
          { id: '1005', text: 'Stop the war on drivers! Sign the petition before it\'s too late.', created_at: '2026-11-30T10:16:00.000Z', author_id: '9', conversation_id: '1001' },
          { id: '2001', text: 'Stop the war on drivers! Sign the petition before it\'s too late.', created_at: '2026-11-29T08:00:00.000Z', author_id: '7', conversation_id: '1999' },
          { id: '2002', text: 'Cycling to work is great in summer, less so in winter.', created_at: '2026-11-28T08:00:00.000Z', author_id: '8', conversation_id: '2002' }
        ];
      }
      if (q.includes('council only listens')) return [{ id: '1001', text: 'self', conversation_id: '1001' }];
      return [];
    })
  });
  const w = loadPage('x-thread.html', THREAD_URL);
  const ex = plain(w.CRExtract.extract({}));
  const r = plain(await g.CRSimilarity.findSimilar({ meta: ex.meta, segments: ex.segments, settings: { apiKey: '' }, xToken: 'TEST_TOKEN' }));

  assert.equal(r.provider, 'x');
  assert.ok(r.queries.length >= 2 && r.queries.length <= 3);
  assert.match(r.querySources[0], /@alice_m \(original post\)/);
  assert.ok(r.queries[0].startsWith('"Everyone knows the council'), r.queries[0]);
  assert.ok(r.queries.every((q) => q.endsWith('-is:retweet')));
  const req = log[0];
  assert.ok(req.url.startsWith('https://api.x.com/2/tweets/search/recent?'));
  assert.equal(new URL(req.url).searchParams.get('max_results'), '10');
  assert.equal(req.opts.headers.Authorization, 'Bearer TEST_TOKEN');

  assert.ok(!r.results.some((x) => x.url.endsWith('/1001')), 'the post itself is excluded');
  const copy = r.results.find((x) => x.url.endsWith('/2001'));
  assert.equal(copy.verdict.key, 'copy');
  const sameThread = r.results.find((x) => x.url.endsWith('/1005'));
  assert.equal(sameThread.sameThread, true);
  const unrelated = r.results.find((x) => x.url.endsWith('/2002'));
  assert.equal(unrelated.verdict.key, 'unrelated');
  assert.match(r.costNote, /Read 4 post\(s\).*\$0\.020/);
});

test('X API errors are tagged so the UI can explain them', async () => {
  const g = loadBackground({
    fetch: async () => ({ ok: false, status: 402, headers: { get: () => null }, text: async () => JSON.stringify({ title: 'CreditsDepleted', detail: 'Your account has no credits.' }) })
  });
  await assert.rejects(
    () => g.CRXApi.searchRecent({ token: 't', query: '"a b c d"' }),
    (e) => e.source === 'x' && e.status === 402 && /no credits/.test(e.message)
  );
});
