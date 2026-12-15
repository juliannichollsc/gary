// @ts-check
/** @typedef {import('../providers/_types.js').Provider} Provider */

// Teamtailor provider (Web channel only — NOT loaded by scan.mjs).
// Public per-tenant RSS: GET https://<tenant>[.na|.eu].teamtailor.com/jobs.rss → <item><title><link><pubDate>
// <remoteStatus><tt:locations>… + the full description (verified 2026-12-04 on a live tenant; the page advertises
// it as <link rel="alternate" type="application/rss+xml" title="Jobs">). A closed tenant answers 404.

const HOST_RE = /^[a-z0-9][a-z0-9-]*(?:\.(?:na|eu))?\.teamtailor\.com$/;

export function rssUrlOf(careersUrl) {
  try {
    const u = new URL(careersUrl || '');
    return u.protocol === 'https:' && HOST_RE.test(u.hostname) && !/^(?:www|app|api|assets|cdn|help|support|career|careers|status)\./.test(u.hostname) ? `https://${u.hostname}/jobs.rss` : null;
  } catch { return null; }
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${name}>`));
  return m ? m[1].trim() : '';
};
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Parse the RSS into jobs (+ the HTML description, used by `--jd`). @param {string} xml @param {string} company */
export function parseTeamtailorRss(xml, company) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const places = [...it.matchAll(/<tt:location>([\s\S]*?)<\/tt:location>/g)].map(([, l]) => [tag(l, 'tt:city'), tag(l, 'tt:country')].filter(Boolean).join(', '));
    const remote = tag(it, 'remoteStatus');
    let url = '';
    try { const p = new URL(decode(tag(it, 'link'))); if (p.protocol === 'https:' && HOST_RE.test(p.hostname)) url = p.href; } catch { /* drop */ }
    const t = Date.parse(tag(it, 'pubDate'));
    return { title: decode(tag(it, 'title')), url, company, location: [...new Set(places)].join(' | ') + (remote && remote !== 'none' ? ` · remote: ${remote}` : ''),
      ...(Number.isFinite(t) ? { postedAt: t } : {}), descriptionHtml: decode(tag(it, 'description')) };
  });
}

/** @type {Provider} */
export default {
  id: 'teamtailor',
  detect(entry) { const u = rssUrlOf(entry.careers_url); return u ? { url: u } : null; },
  async fetch(entry, ctx) {
    const u = rssUrlOf(entry.careers_url);
    if (!u) throw new Error(`teamtailor: cannot derive the RSS URL for ${entry.name}`);
    return parseTeamtailorRss(await ctx.fetchText(u, { redirect: 'error' }), entry.name).map(({ descriptionHtml, ...j }) => j);
  },
};
