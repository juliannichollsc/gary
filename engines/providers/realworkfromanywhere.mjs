// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Real Work From Anywhere provider — public RSS (no auth, no key). Every posting is remote AND hireable from any
// country (the site's own rule), so it fits users outside the US/EU (international-sources judge, 2026-12-17).
// One request per run: https://www.realworkfromanywhere.com/rss.xml (~120 latest items).
// <item>: <title>Role at Company</title> <link> <pubDate> <author>Company</author>

const ALLOWED_HOSTS = new Set(['www.realworkfromanywhere.com', 'realworkfromanywhere.com']);

function assertUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error(`rwfa: invalid URL: ${url}`); }
  if (parsed.protocol !== 'https:') throw new Error(`rwfa: URL must use HTTPS: ${url}`);
  if (!ALLOWED_HOSTS.has(parsed.hostname)) throw new Error(`rwfa: untrusted host "${parsed.hostname}"`);
  if (!/\.xml$/.test(parsed.pathname)) throw new Error(`rwfa: path must be the RSS feed (.xml): ${url}`);
  return url;
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
}

export function parseFeed(xml, fallbackCompany = 'Real Work From Anywhere') {
  return xml.split(/<item>/i).slice(1).map((s) => s.split(/<\/item>/i)[0]).map((block) => {
    const raw = tag(block, 'title'), link = tag(block, 'link'), author = tag(block, 'author');
    let title = raw, company = author || fallbackCompany;
    const at = raw.lastIndexOf(' at ');
    if (at > 0) { title = raw.slice(0, at).trim(); company = author || raw.slice(at + 4).trim(); }
    const t = Date.parse(tag(block, 'pubDate'));
    return { title, url: link, company, location: 'Remote — Worldwide (work from anywhere)', ...(Number.isFinite(t) ? { postedAt: t } : {}) };
  }).filter((j) => j.title && j.url && ALLOWED_HOSTS.has((() => { try { return new URL(j.url).hostname; } catch { return ''; } })()));
}

/** @type {Provider} */
export default {
  id: 'realworkfromanywhere',

  detect(entry) {
    try { const p = new URL(entry.careers_url || ''); if (ALLOWED_HOSTS.has(p.hostname) && /\.xml$/.test(p.pathname)) return { url: entry.careers_url }; } catch {}
    return null;
  },

  async fetch(entry, ctx) {
    const url = entry.careers_url;
    if (!url) throw new Error('rwfa: careers_url required');
    assertUrl(url);
    return parseFeed(await ctx.fetchText(url, { redirect: 'error' }), entry.name);
  },
};
