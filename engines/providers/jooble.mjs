// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Jooble provider — official REST API (free key the USER requests; ~70 country sites). OPTIONAL source:
// without a key it returns nothing and says how to add one (docs/api-keys.md) — never an error.
//   POST https://<cc.>jooble.org/api/<key>  body { keywords, location, page }  → { totalCount, jobs[] }
// The key is PER COUNTRY SITE (a jooble.org key = US jobs; uk.jooble.org = UK, …) — careers_url's host must be the
// site the user registered on. Several countries = one portals entry per site, each with its own saved key
// (`jooble` for jooble.org, `jooble_<cc>` for <cc>.jooble.org — 2026-12-17). The key lives in the user-only file written by Settings → Claves de fuentes
// (_source-keys.mjs; env GARY_JOOBLE_KEY overrides) — never in portals.yml, never in a log line.
//
// portals.yml → job_boards:
//   - name: Jooble
//     careers_url: https://jooble.org/api/      # or https://<cc>.jooble.org/api/ — the user's key site
//     provider: jooble
//     remote: true    # adds "remote" to each title — Jooble ignores location "Remote" (live test 2026-12-15)
//     location: ''    # optional city/region of the key's country site; empty = the whole site
//     queries: []   # the CANDIDATE's titles (from the CV / title_filter) — filled by the LM, never hardcoded
//
// Budget: free plan = 100 requests/day per key → ≤8 queries × 1 page (≤50 results) per run. 403 = bad key, 429 = daily cap (the
// _http breaker stops the host for the run). `datecreatedfrom` (today − max_age_days, default 7) filters by date server-side (live-tested 2026-12-15); scan.mjs's
// ≤7-day gate still checks `updated`. The REST API has NO remote filter (the website's loc=2/date=3 are ignored).

import { sourceKey, joobleKeyId } from './_source-keys.mjs';

const HOST_RE = /^([a-z]{2}\.)?jooble\.org$/;
const MAX_QUERIES = 8;
const PER_PAGE = 50;

function assertUrl(url) {
  let p;
  try { p = new URL(url); } catch { throw new Error(`jooble: invalid URL: ${url}`); }
  if (p.protocol !== 'https:') throw new Error('jooble: URL must use HTTPS');
  if (!HOST_RE.test(p.hostname)) throw new Error(`jooble: untrusted host "${p.hostname}"`);
  if (!/^\/api\/?$/.test(p.pathname)) throw new Error('jooble: careers_url must be https://<cc.>jooble.org/api/ (no key in it)');
  return p;
}

/** Jooble `updated` is ISO without a zone ("2026-12-14T09:30:00.0000000") — read it as UTC. */
export function toEpoch(s) {
  if (!s) return undefined;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${String(s).replace(/(\.\d{3})\d+$/, '$1')}Z`);
  return Number.isFinite(t) ? t : undefined;
}

export function mapJobs(json) {
  if (!json || !Array.isArray(json.jobs)) throw new Error('jooble: expected { jobs: [...] }');
  return json.jobs.filter((j) => j && j.title && j.link).map((j) => ({
    title: String(j.title).replace(/<[^>]+>/g, '').trim(),
    url: String(j.link),
    company: String(j.company || ''),
    location: String(j.location || ''),
    ...(toEpoch(j.updated) ? { postedAt: toEpoch(j.updated) } : {}),
  }));
}

/** @type {Provider} */
export default {
  id: 'jooble',

  detect(entry) {
    try { const p = new URL(entry.careers_url || ''); if (HOST_RE.test(p.hostname) && p.pathname.startsWith('/api')) return { url: entry.careers_url }; } catch {}
    return null;
  },

  async fetch(entry, ctx) {
    const base = assertUrl(entry.careers_url);
    const kid = joobleKeyId(base.hostname);              // one key per country site (jooble.org = US)
    const key = sourceKey(kid);
    if (!key) { console.log(`ℹ jooble: no key for ${base.hostname} (${kid}, optional source) — add a free one: docs/api-keys.md`); return []; }
    if (!/^[A-Za-z0-9-]{8,80}$/.test(key)) throw new Error('jooble: the saved key has an unexpected format');
    const queries = (Array.isArray(entry.queries) ? entry.queries : []).map((q) => String(q).trim()).filter(Boolean).slice(0, MAX_QUERIES);
    if (!queries.length) throw new Error('jooble: no queries — set job_boards[Jooble].queries to the candidate\'s CV titles');
    const out = [];
    const remote = entry.remote !== false;
    const days = Math.max(1, Math.min(30, Number(entry.max_age_days) || 7));
    const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    for (const q of queries) {
      const keywords = remote && !/\bremote\b/i.test(q) ? `${q} remote` : q;
      let json;
      try {
        json = await ctx.fetchJson(`${base.origin}/api/${key}`, {
          method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ keywords, location: String(entry.location || ''), page: '1', ResultOnPage: String(PER_PAGE), datecreatedfrom: from }),
        });
      } catch (e) {
        e.message = String(e.message).split(key).join('***'); // an echoed URL never leaks the key
        throw e;
      }
      out.push(...mapJobs(json));
    }
    return out;
  },
};
