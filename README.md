# Critical Reader (Firefox and Chrome add-on, prototype v0.2)

Highlights passages in web articles that deserve a second look: logical fallacies, manipulation
techniques, weak evidence and one-sided framing. Click a highlight to see why it was flagged,
a question to ask yourself, and a charitable reading. A sidebar lists everything with filters.

- **AI analysis:** free models hosted by NVIDIA (build.nvidia.com). The default model is Nemotron 3.5 Lightning.
- **Quick checks:** local word lists for English and Russian. They work with no key and no network.
- **Similar content elsewhere:** a **mockup**. The web search is simulated. The search-phrase
  picking, the overlap scoring and the semantic similarity (NVIDIA embeddings) are real.
- **X (Twitter) posts:** open a single post. The post and its loaded replies are analysed from the page
  (free, no X key), with each finding labelled by author. Copy-pasted replies are flagged.
  With an X API token in `.env`, *Search X for copies* runs a real (paid) search. See **[X_API.md](X_API.md)**.

> Prototype. It has not been through store review. Page text you analyse is sent to NVIDIA's API.

---

## 1. Run it locally (5 minutes)

Requirements: Firefox **140 or newer**. Node.js and Python are optional (only for tests and the test pages).

1. **Load the add-on**
   - Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → pick `manifest.json` in this folder.
   - It stays loaded until you restart Firefox. After you edit code, click **Reload** on that page.
2. **Add a free NVIDIA key** (optional, but needed for the AI part)
   - Sign in at <https://build.nvidia.com>, create an API key (starts with `nvapi-`).
   - Toolbar icon → **Settings** → paste the key → **Test connection** → **Save**.
   - If Settings says *API access: NOT granted*, click **Grant API access**.
3. **Try it**
   - Open the test pages (they contain deliberate reasoning problems):
     ```bash
     python3 -m http.server 8000
     # then open http://localhost:8000/test/fixtures/sample-article-en.html
     #       or  http://localhost:8000/test/fixtures/sample-article-ru.html
     ```
   - Click the toolbar icon → **Analyze this page**. The sidebar opens and highlights appear.
   - Click a highlight in the text, or an item in the sidebar.
   - In the sidebar, scroll down to **Similar content elsewhere** → **Find similar content** to see the mockup.

Other ways to start an analysis: right-click → *Critical Reader: analyze this page / selected text*,
or press **Alt+Shift+C**.

With Node installed you can also run `npm install` then `npm run serve` in one terminal and `npm start` in another.
That launches a fresh Firefox profile with the add-on loaded and the English test page open.

### Chrome
Requires Chrome **116 or newer** and Node.js (no `npm install` needed for this step).
1. Run `npm run build:chrome`. It generates `dist/chrome` from the Firefox sources.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `dist/chrome`.
3. After editing code, build again and click the reload icon on the extension's card.

To include your X token from `.env`, use `npm run build:chrome -- --env` (local use only; do not publish that folder).

### Why does "Analyze" in the sidebar sometimes say it has no access?
The browser only gives an add-on temporary access to a page after you click its **toolbar button**, right-click entry
or keyboard shortcut, and that access ends when you open another page. The sidebar shows an
**Allow on all sites** button; click it once and the browser remembers it, so Analyze works on every page.
(You can revoke it any time in the add-on's Permissions tab.)
Built-in pages (about:, addons.mozilla.org, the PDF viewer, Reader View) can never be analysed.

---

### Try X support
Open any post on x.com, then click the toolbar icon → **Analyze this page**. For the paid copy search,
put your token in `.env` (copy `.env.example`, see [X_API.md](X_API.md)) and click **Reload** on about:debugging.

## 2. Put it on GitHub

```bash
cd critical-reader
git init
git add .
git commit -m "Critical Reader prototype v0.1"
# create an empty repo on github.com first, then:
git remote add origin https://github.com/<you>/critical-reader.git
git branch -M main
git push -u origin main
```
`node_modules/`, `.env`, `publish.sh` and build output are already in `.gitignore`.
`.env.example` is committed so others know which keys exist. Add a LICENSE if you plan to share it.
The vendored Readability library is Apache-2.0 (`vendor/Readability-LICENSE.md`).

---

## 3. How it works

```
toolbar / menu / shortcut
        │
        ▼
background/background.js ── injects ──► content/*  (in the page)
   │   ▲                                 extract.js   Readability → article blocks → sentences s1, s2, …
   │   │ messages                        anchor.js    model quote → exact DOM Range (no page changes)
   │   │                                 highlight.js CSS Custom Highlight API, one colour per category
   │   │                                 card.js      explanation card in a closed Shadow DOM
   │   │                                 sites/x.js   X adapter: post + replies, authors, roles
   │   │
   ├── background/heuristics.js   instant local signals (EN/RU word lists)
   ├── background/analyze.js      chunks → prompt → JSON → validation → issues
   ├── background/providers/nvidia.js  integrate.api.nvidia.com (chat + embeddings)
   ├── background/providers/x.js       api.x.com recent search (paid, token from .env)
   ├── background/env.js               reads X_* keys from .env
   ├── background/similarity.js   query picking + overlap scoring (+ mock search)
   │
   └── storage.session (per-tab state) ──► sidebar/ (list, filters, similar-content panel)
```

Design choices:
- **The model never gives character offsets.** It returns `segment_id` + an exact `quote`. `anchor.js`
  finds the quote, tolerating different quote marks, dashes, whitespace and ё/е. It falls back to a partial match,
  then to the whole sentence. The sidebar shows the match quality: *≈ match*, *whole sentence*.
- **Highlights don't modify the page.** The CSS Custom Highlight API styles DOM Ranges directly, so page
  scripts and React apps aren't disturbed.
- **Built to avoid false flags:** an exact quote is required, plus a confidence score and a "charitable reading" field.
  Ordinary persuasion is explicitly excluded in the prompt. A confidence slider sits in the sidebar.
- **Requests degrade gracefully:** they try `guided_json` (schema-enforced JSON), then plain JSON prompting. Replies
  that were cut off are salvaged. 429 rate limits are retried with backoff.
- **The API key stays in the background script.** It is never exposed to web pages. Results are cached per URL + text + model.
- **The single taxonomy** in `shared/taxonomy.js` feeds the prompt, the JSON schema enum, the colours and the filters.

### Files
| Path | What it does |
|---|---|
| `manifest.json` | Firefox MV3 manifest (sidebar, popup, options, menus, shortcut, data-consent key) |
| `shared/platform.js` | Defines `CRApi` (the extension API on Firefox and Chrome) and opens the sidebar / side panel |
| `scripts/build-chrome.mjs` | Generates the Chrome manifest, service worker and `dist/chrome` |
| `shared/taxonomy.js` | Categories, colours, issue types + definitions (edit here to add a type) |
| `shared/util.js` | Text normalisation with offset map, hashing, helpers |
| `background/background.js` | Orchestrator: injection, job control, state, cache, messages |
| `background/analyze.js` | Prompt, JSON schema, chunking, validation, parallel runner |
| `background/providers/nvidia.js` | NVIDIA API client, model list, JSON extraction/repair |
| `background/heuristics.js` | Local EN/RU signals |
| `background/similarity.js` | Similar-content: query picking, shingle overlap, embeddings, **mock search** |
| `content/*.js` | Page side: extraction, anchoring, highlights, cards, click handling |
| `content/sites/x.js` | X (Twitter) adapter: reads the post and replies, authors, roles; skips ads |
| `background/providers/x.js`, `background/env.js` | X API search + `.env` loader (only `X_*` keys) |
| `.env.example` → `.env` | Your X token (git-ignored, not packaged) |
| `sidebar/`, `popup/`, `options/` | UI |
| `test/` | Node + jsdom tests and the two fixture articles |

---

## 4. Tests

```bash
npm install
npm test     # 34 tests: heuristics, JSON parsing, validation, anchoring (EN/RU), X threads,
             # .env parsing, X search, and full background↔page flows with a fake `browser` API
             # and fake NVIDIA / X endpoints
npm run lint # web-ext lint (the only warnings come from the vendored Readability)
```
The tests run in Node/jsdom, not in a real Firefox, and do not call the real NVIDIA or X APIs.
The X test page (`test/fixtures/x-thread.html`) is a simplified copy of X's markup.
See `ROADMAP.md` for what still needs real-browser testing.

### Releasing

Pushing a `v*` tag runs `.github/workflows/release.yml`: it tests, lints, has Mozilla sign the add-on
(unlisted), builds the Chrome package, and attaches the installable `.xpi` and the Chrome `.zip` to a new
GitHub release.

The Chrome `.zip` is not on the Chrome Web Store. To install it, unzip it and use **Load unpacked** (see *Chrome*
above). The same file can be uploaded to the Web Store by hand.

One-time setup: create API credentials at <https://addons.mozilla.org/developers/addon/api/key/> with the
account that owns the add-on id, and save them as the repository secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`.

For each release:
1. Set the same new `version` in `manifest.json` and `package.json`, and merge that to `main`.
2. Tag it and push the tag:
   ```bash
   git checkout main && git pull
   git tag v0.2.0
   git push origin v0.2.0
   ```
Mozilla accepts each version number only once, so every release needs a higher one.

---

## 5. Free NVIDIA models used

| Purpose | Default model ID | Notes |
|---|---|---|
| Analysis | `nvidia/nemotron-3.5-lightning-30b-a3b` | Fast MoE model; reasoning off by default (toggle in Settings) |
| Analysis (alt) | `nvidia/nemotron-3-super-120b-a12b` | Stronger, slower |
| Analysis (alt) | `nvidia/nemotron-3-nano-30b-a3b` | |
| Similarity | `nvidia/llama-nemotron-embed-1b-v2` | Multilingual embeddings (includes Russian) |

Nemotron chat models officially list English, Spanish, French, German, Italian and Japanese. For Russian pages,
explanations can be requested in Russian, but quality may be lower. Try another chat model from the catalogue
via *Custom model ID* in Settings. The free tier is rate-limited, and large pages are split into several requests.

## Privacy
When you click Analyze, the extracted article text is sent to `integrate.api.nvidia.com` under your own key.
"Find similar content" also sends it to the embeddings endpoint. On X pages, "Search X for copies" sends up to
3 short exact phrases to `api.x.com` under the token in `.env`. Nothing is sent anywhere else, and nothing
is sent automatically.
