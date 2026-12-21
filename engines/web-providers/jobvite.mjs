// @ts-check
/** @typedef {import('../providers/_types.js').Provider} Provider */

// Jobvite provider (Web channel only — NOT loaded by scan.mjs).
// No public JSON without an API key, but the tenant's own list page is server-rendered:
// GET https://jobs.jobvite.com/<tenant>/jobs → <td class="jv-job-list-name"><a href="/<tenant>/job/<id>">Title</a>
// <td class="jv-job-list-location">City, …  (verified 2026-12-04 on a live tenant; all roles on one page, no dates).

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/i;

export function listUrlOf(careersUrl) {
  try {
    const u = new URL(careersUrl || '');
    const slug = u.pathname.split('/').filter(Boolean)[0] || '';
    return u.protocol === 'https:' && u.hostname === 'jobs.jobvite.com' && SLUG_RE.test(slug) ? `https://jobs.jobvite.com/${slug}/jobs` : null;
  } catch { return null; }
}
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** @param {string} html @param {string} company @param {string} slug */
export function parseJobviteList(html, company, slug) {
  const rows = [];
  for (const [, row] of String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const a = row.match(/class="jv-job-list-name"[\s\S]*?<a href="(\/[^"]+\/job\/[\w-]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a || !a[1].startsWith(`/${slug}/`)) continue;
    const loc = row.match(/class="jv-job-list-location"[^>]*>([\s\S]*?)<\/td>/);
    rows.push({ title: text(a[2]), url: `https://jobs.jobvite.com${a[1]}`, company, location: loc ? text(loc[1]) : '' });
  }
  return rows;
}

/** @type {Provider} */
export default {
  id: 'jobvite',
  detect(entry) { const u = listUrlOf(entry.careers_url); return u ? { url: u } : null; },
  async fetch(entry, ctx) {
    const u = listUrlOf(entry.careers_url);
    if (!u) throw new Error(`jobvite: cannot derive the list URL for ${entry.name}`);
    return parseJobviteList(await ctx.fetchText(u, { redirect: 'error' }), entry.name, new URL(u).pathname.split('/')[1]);
  },
};
