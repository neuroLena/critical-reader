# What needs further development

Status key: **[mock]** simulated · **[basic]** works but is minimal · **[untested]** written but not yet tested in a real Firefox.

## 0. First thing to do: test in a real Firefox  [untested]
The automated tests run in Node/jsdom with a fake `browser` API. Check these by hand:
- [ ] Injection on ordinary sites + the friendly error on about:/AMO/PDF pages.
- [ ] `::highlight()` colours and underline render (`content/highlight.js`, CSS built in `background.js → highlightCss()`).
- [ ] Click hit-testing on highlights (`CRHighlight.hitTest` uses `Range.getClientRects`, which jsdom doesn't support).
- [ ] The explanation card on strict-CSP sites (e.g. github.com). The `<style>` inside the Shadow DOM could be
      blocked. If so, switch `content/card.js` to constructable stylesheets.
- [ ] The event page survives long requests (`keepAlive()` pings an API every 20 s).
- [ ] Real NVIDIA responses for each listed model: does `guided_json` work, does `enable_thinking` work,
      what does a 429 look like. Adjust `providers/nvidia.js → chatJSON` variants if needed.

## 1. Similar-content search  [mock]
`background/similarity.js` — `MockSearchProvider` makes up 3 pages on `.example` domains.
1. **Real search provider.** Implement `BraveSearchProvider` (sketch in the file), Exa or Tavily.
   This needs a key field in Settings, `https://api.search.brave.com/*` in `host_permissions` and per-query rate limiting.
2. **Fetch candidate pages.** Needs the optional `<all_urls>` permission. Use `fetch` → `DOMParser` → Readability in the
   background page. Add timeouts, a size cap, and skipping of paywalled or blocked pages.
3. **Who published first.** Read `article:published_time` / JSON-LD `datePublished` and `<link rel=canonical>`.
   Mark the earliest source.
4. **Filter noise.** Exclude the page's own domain and syndication partners (canonical URL). De-duplicate mirrors.
5. **Long texts.** The embedding model takes ~8k tokens, and today only the first 6,000 characters are compared.
   Compare passage by passage instead, so reused paragraphs are found inside long articles.
6. **Show reuse in the page.** Add a `reused` highlight category for sentences found elsewhere, linked to the source.

## 1b. X (Twitter)  [basic]
- [ ] **Check X's live markup** (`content/sites/x.js → SEL`). The test page copies X's `data-testid`
      attributes, but X changes its front end often.
- [ ] **Replies disappear from the page as you scroll** (X keeps only the visible ones in the page), so their
      highlights vanish. Re-anchor with a `MutationObserver`, or keep findings in the sidebar only.
- [ ] **More replies than are loaded:** scroll the page automatically, or (paid) fetch the conversation with
      `conversation_id:<id>` via recent search (7 days only, $0.005 per post).
- [ ] **"Show more" posts** are analysed only up to the cut. Click the link automatically before extracting.
- [ ] **Quoted posts** are ignored. Pass them to the model as context for the quoting post.
- [ ] **Feed / profile / search pages:** analyse each visible post separately, without thread context.
      Cache per post id and only analyse on demand, to control cost.
- [ ] **Account signals** (account age, follower ratio) for bot-like replies. That's a user lookup, $0.010 each.
      Make it opt-in.
- [ ] **Cost controls:** a confirm dialog with the estimated cost before *Search X for copies*, plus a monthly
      cap in Settings (count reads locally).
- [ ] **Public release:** don't ship the X token in the add-on (anyone could extract it). Use a per-user setting
      or a small proxy server. Read X's Developer Terms on display and storage of post content.

## 2. Analysis quality  [basic]
1. **Evaluation set.** No accuracy numbers exist yet.
   - Collect 30–50 annotated paragraphs (EN + RU).
   - Write a script that runs `analyzeWithLLM` and reports precision/recall per type and per model.
   - The SemEval-2023 Task 3 persuasion-technique data (multilingual, includes Russian) is a good start.
2. **Whole-article context.** Each request sees only its own sentences plus the article's opening.
   Add a first pass that builds an argument map: main claim, supporting claims, cited evidence.
   Pass it to every chunk. This is what *straw man*, *missing context* and *cherry-picking* really need.
3. **Verification pass.** Run a second, cheap call per finding ("Is this really a false dilemma? yes/no + why")
   to cut false positives before they are shown.
4. **Russian and other languages.** Nemotron doesn't officially support Russian. Benchmark multilingual models
   from the NVIDIA catalogue and route by page language (`CRAnalyze.resolveLanguage` already detects `ru`).
5. **Genre awareness.** Opinion pieces are persuasive by design. Detect news vs opinion vs ad and adjust
   thresholds and wording.
6. **Heuristics.** The word lists are short and can be noisy (`signal_loaded_word`). Measure them on the evaluation set,
   add more languages, and consider dropping the noisiest rules.
7. **Page-level summary.** Give a short neutral overview ("relies mostly on anecdotes; no sources for figures").
   Word it carefully so it doesn't become a verdict on the author.

## 3. Page handling  [basic]
1. **Dynamic pages / SPAs.** Highlights break if the site re-renders. Add a `MutationObserver` that re-anchors issues
   (by quote) when their nodes leave the DOM.
2. **Sites Readability handles badly:** forums, comment threads, Reddit/X posts, live blogs. Add per-site
   extractors or a "use selection" hint. The fallback extractor is crude.
3. **Iframes and shadow DOM content** are skipped (the Highlight API also has a reported shadow-root issue).
4. **Long pages** are cut at 40,000 characters. Offer "analyse from here" or section-by-section.
5. **Paywalls / lazy-loaded text:** only text already in the DOM is analysed.

## 4. UI / UX  [basic]
1. Hover preview (now click-only), and keyboard navigation between findings (n / p / Esc).
2. Overlapping highlights: show both colours or a marker, so it's clear that several findings share text.
3. 👍 / 👎 per finding, stored locally. This feeds the evaluation set and lets you hide a rule you dislike.
4. Export the findings as Markdown (or copy them into notes).
5. Translate the UI (`_locales/en`, `_locales/ru`). The UI is English-only right now; explanations can already be Russian.
6. An onboarding tab on install: key setup, permission, a 20-second demo on the test page.

## 5. Engineering
1. **Move to WXT + TypeScript** once the code grows. That brings typed messages, a zod schema shared with the prompt,
   and a Chrome build (service-worker background, `chrome.sidePanel` instead of `sidebar_action`).
2. **One rate-limit queue** across tabs. The free tier allows roughly 40 requests/min, and today each tab runs its own 2 workers.
3. **Streaming replies,** so findings appear while a chunk is still being generated.
4. **API key security.** The key is stored in plain `storage.local`. For a public release, consider a tiny proxy backend
   (e.g. FastAPI) so users don't need their own key, or keep "bring your own key" and say so clearly.
5. **Real-browser tests:** `web-ext run` + Selenium/geckodriver (or Playwright) against the fixture pages.
6. **Cache:** limited to 40 entries, with no expiry. Add a TTL, and invalidate when the prompt version changes
   (put a `PROMPT_VERSION` into the cache key).

## 6. Before publishing on addons.mozilla.org
- Change the add-on id in `manifest.json` (`critical-reader@example.org`).
- Write a privacy policy: page text goes to NVIDIA. Check that `data_collection_permissions` matches what is actually sent.
- Read the NVIDIA API Trial Terms of Service on whether a distributed add-on may use the trial endpoint
  (bring-your-own-key is the safer model).
- Add PNG icons in several sizes, screenshots and a store description.
