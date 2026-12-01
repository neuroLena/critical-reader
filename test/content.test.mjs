import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, loadBackground, plain } from './helpers.mjs';

function findSeg(segments, needle) {
  const s = segments.find((x) => x.text.includes(needle));
  assert.ok(s, 'segment containing: ' + needle);
  return s;
}

test('extracts article sentences and skips page chrome (English)', () => {
  const w = loadPage('sample-article-en.html');
  const { meta, segments } = plain(w.CRExtract.extract({}));
  assert.equal(meta.lang, 'en');
  assert.equal(meta.extractor, 'readability');
  const all = segments.map((s) => s.text).join('\n');
  assert.ok(all.includes('Experts say the plan will cripple local businesses.'));
  assert.ok(all.includes('Either we stop this plan now'));
  assert.ok(!all.includes('Subscribe for unlimited access'), 'nav must be skipped');
  assert.ok(!all.includes('All rights reserved'), 'footer must be skipped');
  assert.ok(!all.includes('winter service special'), 'aside ad must be skipped');
  // ids are sequential
  segments.forEach((s, i) => assert.equal(s.id, 's' + (i + 1)));
  // sentences are split
  const s1 = findSeg(segments, 'Experts say');
  assert.ok(!s1.text.includes('Traffic accidents'));
});

test('anchors exact quotes, including across inline tags and curly quotes', () => {
  const w = loadPage('sample-article-en.html');
  const { segments } = plain(w.CRExtract.extract({}));

  const seg = findSeg(segments, 'Experts say');
  let a = w.CRAnchor.anchor({ segmentId: seg.id, quote: 'Experts say the plan will cripple local businesses' });
  assert.equal(a.match, 'exact');
  assert.equal(a.range.toString(), 'Experts say the plan will cripple local businesses');

  // spans <b> inside the paragraph
  const seg2 = findSeg(segments, 'latest newsletter');
  a = w.CRAnchor.anchor({ segmentId: seg2.id, quote: 'the usual reckless, ideological slogans' });
  assert.equal(a.match, 'exact');
  assert.equal(a.range.toString(), 'the usual reckless, ideological slogans');

  // straight quotes in the model output vs curly quotes in the page; extra whitespace
  const seg3 = findSeg(segments, 'Tom Avery');
  a = w.CRAnchor.anchor({ segmentId: seg3.id, quote: '"These people are   destroying our town' });
  assert.equal(a.match, 'exact');
  assert.equal(a.range.toString(), 'These people are destroying our town');
});

test('anchor falls back gracefully', () => {
  const w = loadPage('sample-article-en.html');
  const { segments } = plain(w.CRExtract.extract({}));
  const seg = findSeg(segments, 'Supporters want to ban cars');

  // model gave the wrong segment id: neighbouring sentence still found exactly
  const prev = segments[segments.findIndex((s) => s.id === seg.id) - 1];
  let a = w.CRAnchor.anchor({ segmentId: prev.id, quote: 'Supporters want to ban cars from the city altogether' });
  assert.equal(a.match, 'exact');

  // model changed a word at the end -> prefix match
  a = w.CRAnchor.anchor({ segmentId: seg.id, quote: 'Supporters want to ban cars from the town completely' });
  assert.equal(a.match, 'partial');
  assert.ok(a.range.toString().startsWith('Supporters want to ban cars from the'));

  // complete paraphrase -> whole sentence
  a = w.CRAnchor.anchor({ segmentId: seg.id, quote: 'backers would like to outlaw automobiles' });
  assert.equal(a.match, 'sentence');
  assert.equal(a.range.toString(), seg.text);

  // unknown segment
  a = w.CRAnchor.anchor({ segmentId: 's9999', quote: 'x' });
  assert.equal(a.match, 'missing');
});

test('selection-only extraction', () => {
  const w = loadPage('sample-article-en.html');
  const p = [...w.document.querySelectorAll('article p')].find((x) => x.textContent.includes('Harbour Street'));
  const range = w.document.createRange();
  range.selectNodeContents(p);
  w.getSelection().removeAllRanges();
  w.getSelection().addRange(range);
  const { meta, segments } = plain(w.CRExtract.extract({ selectionOnly: true }));
  assert.equal(meta.extractor, 'selection');
  assert.equal(segments.length, 2);
  assert.ok(segments[0].text.startsWith('Look at what happened'));
});

test('Russian page: language detected, sentences split, quotes anchored, heuristics fire', () => {
  const w = loadPage('sample-article-ru.html');
  const { meta, segments } = plain(w.CRExtract.extract({}));
  assert.equal(meta.lang, 'ru');
  assert.ok(segments.length >= 12);
  const seg = findSeg(segments, 'Либо мы отменим');
  const a = w.CRAnchor.anchor({ segmentId: seg.id, quote: 'Либо мы отменим тарифы прямо сейчас, либо через год центр города опустеет' });
  assert.equal(a.match, 'exact');

  // «» in the page vs straight quotes from the model
  const seg2 = findSeg(segments, 'Анна Сергеевна');
  const b = w.CRAnchor.anchor({ segmentId: seg2.id, quote: '"Это позор, нас просто выживают' });
  assert.equal(b.match, 'exact');

  const g = loadBackground();
  const signals = plain(g.CRHeuristics.run(segments, 'ru'));
  const types = new Set(signals.map((s) => s.type));
  for (const t of ['signal_vague_source', 'signal_obviousness', 'signal_absolute', 'signal_urgency', 'signal_loaded_word']) {
    assert.ok(types.has(t), t);
  }
  // every heuristic quote must anchor exactly in the page
  for (const s of signals) {
    const r = w.CRAnchor.anchor(s);
    assert.equal(r.match, 'exact', s.type + ': ' + s.quote);
  }
});

test('page-size cap truncates', () => {
  const w = loadPage('sample-article-en.html');
  const { meta, segments } = plain(w.CRExtract.extract({ maxChars: 400 }));
  assert.equal(meta.truncated, true);
  assert.ok(segments.reduce((n, s) => n + s.text.length, 0) <= 400);
});
