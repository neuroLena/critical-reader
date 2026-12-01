// Reads developer keys from the .env file in the add-on folder (next to manifest.json).
//
// Only X_* keys are read, so a .env shared with other tools (e.g. GITHUB_TOKEN for publish.sh)
// is never exposed to the rest of the add-on. Web pages cannot fetch this file: it is not
// listed in web_accessible_resources. It is git-ignored and excluded from `web-ext build`.
//
// The NVIDIA key is deliberately NOT here: each user enters their own in Settings.

(function () {
  function parseEnv(text) {
    const out = {};
    for (let line of String(text || '').split(/\r?\n/)) {
      line = line.trim();
      if (!line || line.startsWith('#')) continue;
      line = line.replace(/^export\s+/, '');
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      } else {
        val = val.replace(/\s+#.*$/, ''); // inline comment
      }
      if (/^X_[A-Z0-9_]+$/.test(key)) out[key] = val;
    }
    return out;
  }

  let cache = null;
  let cachedAt = 0;

  async function load({ fresh = false } = {}) {
    if (!fresh && cache && Date.now() - cachedAt < 10000) return cache;
    try {
      const res = await fetch(browser.runtime.getURL('.env'), { cache: 'no-store' });
      cache = res.ok ? parseEnv(await res.text()) : {};
    } catch (_) {
      cache = {};
    }
    cachedAt = Date.now();
    return cache;
  }

  async function xToken(opts) {
    const env = await load(opts);
    return (env.X_BEARER_TOKEN || '').trim();
  }

  globalThis.CREnv = { parseEnv, load, xToken };
})();
