// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// SimplyHired provider — public search result pages (no login, no API key). SimplyHired retired its partner API;
// its /search pages are allowed by robots.txt and embed the 20 results of each page as JSON (`__NEXT_DATA__` →
// props.pageProps.jobs). Title-only like every scan.mjs source: title + URL + company + location + date, no JD.
//
// portals.yml → job_boards:
//   - name: SimplyHired
//     careers_url: https://www.simplyhired.com/search?l=remote&t=7&s=d   # t=7 = posted ≤7 days, s=d = newest first
//     provider: simplyhired
//     queries: []   # the CANDIDATE's titles (from the CV / title_filter) — filled by the LM, never hardcoded
//     pages: 1      # result pages per query (max 2)
//
// Anti-block (SimplyHired is Indeed's — same anti-bot family): honest User-Agent (from _http), ONE request at a time,
// 8–15 s jittered between result pages, ≤8 queries × ≤2 pages per run. A 403/405/423/429 or a page without the
// results JSON (challenge) writes output/simplyhired-block.json → the provider refuses to run again that day.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const ALLOWED_HOSTS = new Set(['www.simplyhired.com', 'simplyhired.com', 'www.simplyhired.co.uk', 'www.simplyhired.ca',
  'www.simplyhired.co.in', 'www.simplyhired.com.au', 'www.simplyhired.fr']);
const BLOCK_FILE = 'output/simplyhired-block.json';
const MAX_QUERIES = 8;
const MAX_PAGES = 2;
const PAGE_GAP_MS = [8000, 15000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

function assertUrl(url) {
  let p;
  try { p = new URL(url); } catch { throw new Error(`simplyhired: invalid URL: ${url}`); }
  if (p.protocol !== 'https:') throw new Error('simplyhired: URL must use HTTPS');
  if (!ALLOWED_HOSTS.has(p.hostname)) throw new Error(`simplyhired: untrusted host "${p.hostname}"`);
  if (p.pathname !== '/search') throw new Error(`simplyhired: path must be /search: ${url}`);
  return p;
}

/** Parse one search page → { jobs, next } (next = cursor of page 2…, or null). Throws when the results JSON is missing. */
export function parsePage(html, origin) {
  const m = String(html).match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw Object.assign(new Error('simplyhired: no results JSON on the page (challenge / layout change)'), { blocked: true });
  const pp = JSON.parse(m[1])?.props?.pageProps || {};
  if (!Array.isArray(pp.jobs)) throw new Error('simplyhired: pageProps.jobs missing (layout change)');
  const jobs = pp.jobs
    .filter((j) => j && j.jobKey && j.title && !j.sponsored)
    .map((j) => {
      const remote = Array.isArray(j.remoteAttributes) && j.remoteAttributes.some((a) => /remote/i.test(a));
      const loc = String(j.location || '');
      return {
        title: String(j.title),
        url: `${origin}/job/${encodeURIComponent(j.jobKey)}`,
        company: String(j.company || ''),
        location: remote && !/remote/i.test(loc) ? `${loc} (Remote)`.trim() : loc,
        ...(Number.isFinite(j.dateOnIndeed) ? { postedAt: j.dateOnIndeed } : {}),
      };
    });
  const page = Number(pp.currentPageNumber) || 1;
  return { jobs, next: pp.pageCursors?.[String(page + 1)] || null };
}

function blockedToday() {
  try { return JSON.parse(readFileSync(BLOCK_FILE, 'utf8')).date === today(); } catch { return false; }
}
function writeBlock(reason) {
  if (!existsSync('output')) mkdirSync('output', { recursive: true });
  writeFileSync(BLOCK_FILE, JSON.stringify({ date: today(), reason }, null, 2));
  console.error(`⛔ SIMPLYHIRED-BLOCK ${reason} — wrote ${BLOCK_FILE}; no retry today.`);
}

/** @type {Provider} */
export default {
  id: 'simplyhired',

  detect(entry) {
    try { const p = new URL(entry.careers_url || ''); if (ALLOWED_HOSTS.has(p.hostname) && p.pathname === '/search') return { url: entry.careers_url }; } catch {}
    return null;
  },

  async fetch(entry, ctx) {
    const base = assertUrl(entry.careers_url);
    if (blockedToday()) throw new Error(`simplyhired: blocked earlier today (${BLOCK_FILE}) — no retry today`);
    const fromUrl = base.searchParams.get('q');
    const queries = (Array.isArray(entry.queries) && entry.queries.length ? entry.queries : fromUrl ? [fromUrl] : [])
      .map((q) => String(q).trim()).filter(Boolean).slice(0, MAX_QUERIES);
    if (!queries.length) throw new Error('simplyhired: no queries — set job_boards[SimplyHired].queries to the candidate\'s CV titles');
    const pages = Math.min(MAX_PAGES, Math.max(1, Number(entry.pages) || 1));
    const out = [];
    let first = true;
    for (const q of queries) {
      let cursor = null;
      for (let n = 1; n <= pages; n++) {
        if (n > 1 && !cursor) break;
        if (!first) await sleep(PAGE_GAP_MS[0] + Math.random() * (PAGE_GAP_MS[1] - PAGE_GAP_MS[0]));
        first = false;
        const u = new URL(base);
        u.searchParams.set('q', q);
        if (cursor) u.searchParams.set('cursor', cursor);
        let html;
        try {
          html = await ctx.fetchText(u.toString(), { redirect: 'error' });
        } catch (e) {
          if ([403, 405, 423, 429].includes(e.status)) { writeBlock(`HTTP ${e.status}`); return out; }
          throw e;
        }
        let page;
        try { page = parsePage(html, base.origin); } catch (e) {
          if (e.blocked) { writeBlock(e.message); return out; }
          throw e;
        }
        out.push(...page.jobs);
        cursor = page.next;
      }
    }
    return out;
  },
};
