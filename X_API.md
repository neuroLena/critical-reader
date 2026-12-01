# X (Twitter) support

## What works without any X key (free)
Open a single post on x.com: `x.com/<user>/status/<id>`, which you reach by clicking a post's date or text.
Then click **Analyze this page**. The add-on reads the post and the replies that are loaded on the page,
directly from the page itself:
- each finding shows **who wrote it** (the original post, a reply, or an earlier post in the thread)
- the AI is told it is reading a social-media thread, so it judges each post separately and doesn't flag
  every rude or informal reply
- **identical replies from different accounts** are flagged automatically (a common sign of coordinated posting)
- highlights work inside posts, and clicking one shows the card instead of opening the post

Not supported yet: the home feed, profiles, search pages. On those, select one post's text and use
*Analyze selected text*. Only replies that are **currently loaded** are analysed, so scroll down first to load more.

## What the X API adds (paid)
**Search X for copies** in the sidebar sends exact-phrase searches for up to 3 posts from the thread to X's
recent-search endpoint (last 7 days). It shows posts elsewhere on X with the same wording.
This is how you spot copy-paste campaigns. Each result is scored the same way as the web mockup:
- word overlap ("same wording")
- meaning similarity via the free NVIDIA embeddings, when your NVIDIA key is set

### Is it free?
**No, not for new developers.** X moved its API to pay-per-use in February 2026:
- you buy credits in advance
- each post a request returns is billed, about **$0.005 per post** at the time of writing
- the same post read twice in one UTC day is billed once
- you can set a **spending limit** in the console

X has given promotional credits (for example after saving a card and buying credits for the first time).
It also keeps a separate free program for "public utility" apps. Check the current offers in the console.
Prices change: the Developer Console always shows the current rates.

This add-on keeps each click cheap: 10 results per search, at most 3 searches, and no user-profile lookups
(those cost more). That's **at most 30 posts per click, about $0.15**. The sidebar shows the actual count after each search.

## How to get the key
1. Go to **console.x.com** (the X Developer Console) and sign in with your X account.
   If asked, accept the developer agreement and briefly describe your use. Something like
   "personal browser add-on that searches recent public posts for copied text, read-only" works.
2. Create an **App** (inside a Project if the console asks for one).
3. In the App, open **Keys and tokens** and generate the **Bearer Token** (app-only authentication).
   Copy it straight away: it is shown once. You can regenerate it later if needed.
   You do *not* need the API Key/Secret or the Access Token for this add-on.
4. Buy credits (Billing / Credits) and **set a spending limit**, e.g. $5/month.
   Without credits, searches fail with a 402/403 error, which the sidebar explains.
5. Put the token into the `.env` file in the add-on folder (next to `manifest.json`):
   ```
   X_BEARER_TOKEN=AAAAAAAAAAAAAAAAAAAAA...your token...
   ```
   No quotes are needed. If the token contains `%2F` or `%3D`, keep it exactly as shown.
6. In Firefox: `about:debugging` → Critical Reader → **Reload**. Settings → *X (Twitter) API* should say
   "X token found in .env".

## Why a .env file for X but Settings for NVIDIA?
- **NVIDIA key = the user's key.** Each person enters their own in Settings. It stays in their browser profile
  and uses their free quota.
- **X token = the developer's key (yours).** It lives in `.env`, which is:
  - git-ignored: it never goes to GitHub, and `publish.sh` also refuses to commit key files
  - excluded from `web-ext build` packages
  - not readable by web pages (it isn't a web-accessible resource)
  - read only for `X_*` lines, so a shared `.env` with e.g. `GITHUB_TOKEN` stays private

**Important before sharing the add-on:** anything packed inside an add-on can be read by whoever installs it.
That would let them spend your X credits. For your own use, the `.env` approach is fine. For a public version:
- either let each user paste their own X token in Settings, like the NVIDIA key
- or route searches through a tiny server you control that holds the token (e.g. a FastAPI endpoint with a
  per-user rate limit)
