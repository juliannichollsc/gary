// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Reed provider — official Reed.co.uk Jobseeker API (UK; free key the USER registers:
// https://www.reed.co.uk/developers/jobseeker). OPTIONAL source: without a key it returns nothing and says how to add
// one (docs/api-keys.md) — never an error.
//   GET https://www.reed.co.uk/api/1.0/search?keywords=<q>&resultsToTake=100   HTTP Basic auth: user = key, password ''
//   → { results: [{ jobId, employerName, jobTitle, locationName, date: "dd/mm/yyyy", jobUrl, … }], totalResults }
// The key lives in the user-only file written by Settings → Claves de fuentes (_source-keys.mjs, id `reed`; env
// GARY_REED_KEY overrides) — never in portals.yml, never in a URL, never in a log line. It travels only in the
// Authorization header.
//
// portals.yml → job_boards:
//   - name: Reed
//     careers_url: https://www.reed.co.uk/api/1.0/search
//     provider: reed
//     remote: true   # default — appends " remote" to each keyword (the API has no remote filter)
//     queries: []    # the CANDIDATE's titles (from the CV / title_filter) — filled by the LM, never hardcoded
//
// Budget: ≤8 queries × 1 page (≤100 results) per run. 401/403 = bad key, 429 = throttled (the _http breaker stops the
// host for the run, no retry). scan.mjs's ≤7-day gate reads `date`. Format from Reed's public docs (no live call).

import { sourceKey } from './_source-keys.mjs';

const ALLOWED_HOSTS = new Set(['www.reed.co.uk']);
const API_PATH = '/api/1.0/search';
const MAX_QUERIES = 8;
const PER_PAGE = 100;

function assertUrl(url) {
  let p;
  try { p = new URL(url); } catch { throw new Error(`reed: invalid URL: ${url}`); }
  if (p.protocol !== 'https:') throw new Error('reed: URL must use HTTPS');
  if (!ALLOWED_HOSTS.has(p.hostname)) throw new Error(`reed: untrusted host "${p.hostname}"`);
  if (p.pathname.replace(/\/$/, '') !== API_PATH || p.search || p.username || p.password) throw new Error(`reed: careers_url must be https://www.reed.co.uk${API_PATH} (no key, no query in it)`);
  return p;
}

/** Reed `date` is "dd/mm/yyyy" (UK) → epoch ms (UTC midnight). */
export function toEpoch(s) {
  const m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return undefined;
  const t = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return Number.isFinite(t) ? t : undefined;
}

export function mapResults(json) {
  if (!json || !Array.isArray(json.results)) throw new Error('reed: expected { results: [...] }');
  return json.results.filter((j) => j && j.jobTitle && /^\d+$/.test(String(j.jobId))).map((j) => {
    let url = `https://www.reed.co.uk/jobs/${j.jobId}`;
    try { const u = new URL(String(j.jobUrl || '')); if (u.protocol === 'https:' && ALLOWED_HOSTS.has(u.hostname)) url = u.toString(); } catch {}
    const t = toEpoch(j.date);
    return {
      title: String(j.jobTitle).replace(/<[^>]+>/g, '').trim(),
      url,
      company: String(j.employerName || ''),
      location: String(j.locationName || ''),
      ...(t ? { postedAt: t } : {}),
    };
  });
}

/** @type {Provider} */
export default {
  id: 'reed',

  detect(entry) {
    try { const p = new URL(entry.careers_url || ''); if (ALLOWED_HOSTS.has(p.hostname) && p.pathname.startsWith('/api/')) return { url: entry.careers_url }; } catch {}
    return null;
  },

  async fetch(entry, ctx) {
    const base = assertUrl(entry.careers_url || '');
    const key = sourceKey('reed');
    if (!key) { console.log('ℹ reed: no key (optional source) — add a free one: docs/api-keys.md'); return []; }
    if (!/^[A-Za-z0-9-]{8,80}$/.test(key)) throw new Error('reed: the saved key has an unexpected format');
    const queries = (Array.isArray(entry.queries) ? entry.queries : []).map((q) => String(q).trim()).filter(Boolean).slice(0, MAX_QUERIES);
    if (!queries.length) throw new Error('reed: no queries — set job_boards[Reed].queries to the candidate\'s CV titles');
    const auth = `Basic ${Buffer.from(`${key}:`).toString('base64')}`;
    const remote = entry.remote !== false;
    const out = [];
    for (const q of queries) {
      const u = new URL(`${base.origin}${API_PATH}`);
      u.searchParams.set('keywords', remote && !/\bremote\b/i.test(q) ? `${q} remote` : q);
      u.searchParams.set('resultsToTake', String(PER_PAGE));
      let json;
      try {
        json = await ctx.fetchJson(u.toString(), { redirect: 'error', headers: { authorization: auth, accept: 'application/json' } });
      } catch (e) {
        e.message = String(e.message).split(key).join('***').split(auth).join('***'); // never echo the key
        throw e;
      }
      out.push(...mapResults(json));
    }
    return out;
  },
};
