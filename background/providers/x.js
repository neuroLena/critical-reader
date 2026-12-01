// X API v2 client: only what "find copies on X" needs.
// Pay-per-use: every post returned by a search is billed (about $0.005 each at the time of writing),
// so requests are kept small (10 results per query, no user expansions, at most 3 queries per click).

(function () {
  const BASE = 'https://api.x.com/2';
  const COST_PER_POST = 0.005;

  class XApiError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
      this.source = 'x';
    }
  }

  /** GET /2/tweets/search/recent (last 7 days). */
  async function searchRecent({ token, query, maxResults = 10, signal }) {
    const url = new URL(BASE + '/tweets/search/recent');
    url.searchParams.set('query', query);
    url.searchParams.set('max_results', String(Math.min(100, Math.max(10, maxResults))));
    url.searchParams.set('tweet.fields', 'created_at,author_id,conversation_id,lang');
    const res = await fetch(url.toString(), {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      signal
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
    if (!res.ok) {
      const detail = (json && (json.detail || json.title || json.errors?.[0]?.message)) || text;
      throw new XApiError(`X API ${res.status}: ${CRUtil.truncate(String(detail), 200)}`, res.status);
    }
    return { posts: (json && json.data) || [], resultCount: json?.meta?.result_count ?? (json?.data?.length || 0) };
  }

  /** Exact-phrase query from a post: first ~10 words, without links/mentions, retweets excluded. */
  function phraseQuery(text, maxWords = 10) {
    const words = CRUtil.squash(text)
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/["“”„«»]/g, ' ')
      .split(/\s+/)
      .filter((w) => w && !w.startsWith('@'))
      .slice(0, maxWords);
    if (words.length < 4) return null;
    return `"${words.join(' ')}" -is:retweet`;
  }

  globalThis.CRXApi = { BASE, COST_PER_POST, searchRecent, phraseQuery, XApiError };
})();
