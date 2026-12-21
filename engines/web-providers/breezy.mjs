// @ts-check
/** @typedef {import('../providers/_types.js').Provider} Provider */

// Breezy HR provider (Web channel only — NOT loaded by scan.mjs, which reads engines/providers/).
// Public per-tenant list: GET https://<tenant>.breezy.hr/json → [{ name, url, published_date, location{…} }]
// (verified 2026-12-04 on a live tenant). The shared host jobs.breezy.hr/p/<id> carries no tenant → not listable.

const HOST_RE = /^[a-z0-9][a-z0-9-]*\.breezy\.hr$/;
const NOT_TENANT = /^(?:www|app|api|jobs|assets|cdn|help|support|marketing|blog)\./; // Breezy's own hosts, not employers

function apiOf(entry) {
  try {
    const u = new URL(entry.careers_url || '');
    if (u.protocol !== 'https:' || !HOST_RE.test(u.hostname) || NOT_TENANT.test(u.hostname)) return null;
    return `https://${u.hostname}/json`;
  } catch { return null; }
}

/** @param {any} json @param {string} company */
export function parseBreezy(json, company) {
  if (!Array.isArray(json)) return [];
  return json.map((j) => {
    const l = j.location || {};
    const loc = [l.name || [l.city, l.country?.name].filter(Boolean).join(', '), l.is_remote ? 'Remote' : '', l.remote_details?.label || '']
      .filter(Boolean).join(' · ');
    let url = '';
    try { const p = new URL(j.url || ''); if (p.protocol === 'https:' && HOST_RE.test(p.hostname)) url = p.href; } catch { /* drop */ }
    const t = Date.parse(j.published_date || '');
    return { title: j.name || '', url, company, location: loc, ...(Number.isFinite(t) ? { postedAt: t } : {}) };
  });
}

/** @type {Provider} */
export default {
  id: 'breezy',
  detect(entry) { const api = apiOf(entry); return api ? { url: api } : null; },
  async fetch(entry, ctx) {
    const api = apiOf(entry);
    if (!api) throw new Error(`breezy: cannot derive the list URL for ${entry.name}`);
    return parseBreezy(await ctx.fetchJson(api, { redirect: 'error' }), entry.name);
  },
};
