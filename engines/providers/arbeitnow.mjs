// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Arbeitnow provider — free public job-board API (no auth, no key). DE/EU jobs + remote, ordered newest first.
//   GET https://www.arbeitnow.com/api/job-board-api?page=N   → { data[], links: { next }, meta }  (300 items/page)
//   item: { slug, company_name, title, description, remote (bool), url, tags[], job_types[], location, created_at (unix s) }
// The API terms ask "please do not abuse": ≤`pages` requests per run (default 3, max 5), stopping early as soon as a
// page reaches postings older than max_age_days (default 7) or there is no next page. Live format check 2026-12-17.
//
// portals.yml → job_boards:
//   - name: Arbeitnow
//     careers_url: https://www.arbeitnow.com/api/job-board-api
//     provider: arbeitnow
//     remote_only: true          # default — keep only `remote: true` postings
//     visa_sponsorship: false    # optional — true adds &visa_sponsorship=true
//     queries: []                # optional: the CANDIDATE's CV titles (filled by the LM) — empty = keep all
//                                # (scan.mjs's title_filter applies downstream anyway)

const ALLOWED_HOSTS = new Set(['www.arbeitnow.com', 'arbeitnow.com']);
const API_PATH = '/api/job-board-api';
const MAX_PAGES = 5;

function assertUrl(url) {
  let p;
  try { p = new URL(url); } catch { throw new Error(`arbeitnow: invalid URL: ${url}`); }
  if (p.protocol !== 'https:') throw new Error(`arbeitnow: URL must use HTTPS: ${url}`);
  if (!ALLOWED_HOSTS.has(p.hostname)) throw new Error(`arbeitnow: untrusted host "${p.hostname}"`);
  if (p.pathname.replace(/\/$/, '') !== API_PATH) throw new Error(`arbeitnow: careers_url must be https://www.arbeitnow.com${API_PATH}`);
  return p;
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Words (≥3 chars) of every query — a title is kept when it contains ANY of them as a whole word. */
export function queryWords(queries) {
  return [...new Set((Array.isArray(queries) ? queries : []).flatMap((q) => fold(q).split(/[^a-z0-9+#.]+/)).filter((w) => w.length >= 3))];
}

export function titleMatches(title, words) {
  if (!words.length) return true;
  const t = ` ${fold(title).replace(/[^a-z0-9+#.]+/g, ' ')} `;
  return words.some((w) => t.includes(` ${w} `));
}

/** Map one API page → jobs (remote filter + optional title-word filter). */
export function mapPage(json, { remoteOnly = true, words = [] } = {}) {
  if (!json || !Array.isArray(json.data)) throw new Error('arbeitnow: expected { data: [...] }');
  return json.data.filter((j) => j && j.title && j.url && (!remoteOnly || j.remote === true)).filter((j) => {
    try { return ALLOWED_HOSTS.has(new URL(j.url).hostname); } catch { return false; }
  }).filter((j) => titleMatches(j.title, words)).map((j) => {
    const t = Number(j.created_at) * 1000;
    const loc = String(j.location || '').trim();
    return {
      title: String(j.title).trim(),
      url: String(j.url),
      company: String(j.company_name || ''),
      location: j.remote === true ? `Remote — ${loc || 'Europe'}` : loc,
      ...(Number.isFinite(t) && t > 0 ? { postedAt: t } : {}),
    };
  });
}

/** @type {Provider} */
export default {
  id: 'arbeitnow',

  detect(entry) {
    try { const p = new URL(entry.careers_url || ''); if (ALLOWED_HOSTS.has(p.hostname) && p.pathname.startsWith(API_PATH)) return { url: entry.careers_url }; } catch {}
    return null;
  },

  async fetch(entry, ctx) {
    const base = assertUrl(entry.careers_url || '');
    const pages = Math.max(1, Math.min(MAX_PAGES, Number(entry.pages) || 3));
    const days = Math.max(1, Math.min(30, Number(entry.max_age_days) || 7));
    const cutoff = Date.now() - days * 864e5;
    const remoteOnly = entry.remote_only !== false;
    const words = queryWords(entry.queries);
    const out = [];
    for (let page = 1; page <= pages; page++) {
      const u = new URL(`${base.origin}${API_PATH}`);
      u.searchParams.set('page', String(page));
      if (entry.visa_sponsorship === true) u.searchParams.set('visa_sponsorship', 'true');
      const json = await ctx.fetchJson(u.toString(), { redirect: 'error' });
      out.push(...mapPage(json, { remoteOnly, words }));
      const times = (Array.isArray(json.data) ? json.data : []).map((j) => Number(j && j.created_at) * 1000).filter((t) => Number.isFinite(t) && t > 0);
      const oldest = times.length ? Math.min(...times) : 0;
      if (!json.links || !json.links.next || !times.length || oldest < cutoff) break;
    }
    return out;
  },
};
