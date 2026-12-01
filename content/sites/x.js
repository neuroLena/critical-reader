// Site adapter for X (Twitter): reads a single post and its replies straight from the page.
// No X API needed for this part. Works on a post's own page: x.com/<user>/status/<id>.
//
// X's CSS class names are obfuscated, but its data-testid attributes have been stable for years.
// If X changes its markup, this SEL object is the only thing to update.

(function () {
  if (globalThis.CRSiteX) return;

  const SEL = {
    post: 'article[data-testid="tweet"]',
    text: '[data-testid="tweetText"]',
    user: '[data-testid="User-Name"]',
    showMore: '[data-testid="tweet-text-show-more-link"]',
    socialContext: '[data-testid="socialContext"]'
  };
  const HOSTS = /(^|\.)(x\.com|twitter\.com)$/i;
  const STATUS_PATH = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/;
  const MAX_POSTS = 80;

  function isX(loc) {
    return HOSTS.test(loc.hostname);
  }

  function statusIdFromHref(href) {
    const m = String(href || '').match(/\/status\/(\d+)/);
    return m ? m[1] : '';
  }

  function readPost(article) {
    // The first tweetText in the article is the post's own text; a second one belongs to a quoted post.
    const textEls = Array.from(article.querySelectorAll(SEL.text)).filter((el) => el.closest(SEL.post) === article);
    const textEl = textEls[0] || null;
    const userEl = article.querySelector(SEL.user);
    const handle = ((userEl && userEl.textContent) || '').match(/@([A-Za-z0-9_]{1,15})/);
    const timeEl = article.querySelector('time');
    const link = timeEl && timeEl.closest('a');
    return {
      textEl,
      quotedTextEl: textEls[1] || null,
      author: handle ? '@' + handle[1] : '',
      time: timeEl ? timeEl.getAttribute('datetime') || '' : '',
      id: link ? statusIdFromHref(link.getAttribute('href')) : '',
      truncated: !!article.querySelector(SEL.showMore),
      // Ads in reply lists carry a small "Ad"/"Promoted" label outside the post text.
      promoted: Array.from(article.querySelectorAll('span')).some(
        (s) => !s.closest(SEL.text) && /^(Ad|Promoted)$/.test((s.textContent || '').trim())
      )
    };
  }

  /**
   * Returns null when the page isn't X. On X, returns either
   *   { unsupported: '...' }  or  { extractor, els: [{el, info}], meta }
   */
  function pick(loc = location) {
    if (!isX(loc)) return null;
    const m = loc.pathname.match(STATUS_PATH);
    if (!m) {
      return {
        unsupported: 'On X, open a single post to analyse it with its replies (click the post’s date or text). ' +
          'Feeds and profiles aren’t supported yet. You can also select one post’s text and use “Analyze selected text”.'
      };
    }
    const pageId = m[2];
    const articles = Array.from(document.querySelectorAll(SEL.post)).slice(0, MAX_POSTS);
    const posts = articles.map(readPost);
    let mainIdx = posts.findIndex((p) => p.id === pageId);
    if (mainIdx === -1) mainIdx = 0;

    const els = [];
    posts.forEach((p, i) => {
      if (!p.textEl || p.promoted) return;
      const role = i < mainIdx ? 'earlier' : i === mainIdx ? 'post' : 'reply';
      els.push({ el: p.textEl, info: { index: i + 1, author: p.author, role, time: p.time, id: p.id, truncated: p.truncated } });
    });

    const main = posts[mainIdx] || {};
    return {
      extractor: 'x-thread',
      els,
      meta: {
        site: 'x',
        x: {
          statusId: pageId,
          mainAuthor: main.author || '@' + m[1],
          postIds: posts.map((p) => p.id).filter(Boolean),
          postCount: els.length,
          truncatedPosts: els.filter((e) => e.info.truncated).length
        }
      }
    };
  }

  globalThis.CRSiteX = { pick, isX, SEL };
})();
