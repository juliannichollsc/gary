// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// elempleo provider — Colombia's job board, public SEO result pages (no login, no key). Searching is public; applying
// needs the user's own elempleo account → rows are `apply: manual`. Its JSON search API (/co/api/joboffers/findbyfilter)
// answers 401 without the page's own token → NOT used. robots.txt allows /co/ofertas-empleo/… (it disallows /busqueda?,
// *?&trabajo= and /colombia/JobOffers/ — never requested). Title-only like every scan.mjs source, no JD.
//
// ROLE-AGNOSTIC by default (owner order 2026-12-15): it maps the WHOLE listing of the user's modality / city — not one
// search per title — and scan.mjs's title_filter keeps the user's roles. The listing is server-rendered, NEWEST FIRST
// and paginated by path (verified live 2026-12-15: remote = 441 offers / 23 pages, page 2 = /2):
//   GET https://www.elempleo.com/co/ofertas-empleo[/<city>]/modalidad-<remoto|hibrido|presencial>[/<page>]
// so the walk stops at the first card older than max_age_days (≈8 pages for all of Colombia's remote offers).
// Optional `queries` (per-title pages /trabajo-<title>…) are relevance-ordered → walked to their last page (cap).
// Each card: offer JSON (data-ga4-offerdata: id, title, company, location), relative date, work modality.
//
// portals.yml → job_boards:
//   - name: elempleo
//     careers_url: https://www.elempleo.com/co/ofertas-empleo/
//     provider: elempleo
//     modality: remoto   # the USER's accepted modality (remoto | hibrido | presencial) — from their answers
//     city: ''           # on-site/hybrid: the user's city of residence (slug, e.g. bogota) — from their answers
//     queries: []        # optional; empty = the whole listing (role-agnostic, recommended)
//     max_pages: 25      # safety cap per listing (≤40)
//     enabled: false     # Colombia only — turned on when the user's country is CO (sources-for.mjs)
//
// Anti-block: honest User-Agent (from _http), ONE request at a time, 8–15 s jittered between result pages. A
// 403/405/423/429 or a page without the results markup writes output/elempleo-block.json → no retry today.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const ALLOWED_HOSTS = new Set(['www.elempleo.com', 'elempleo.com']);
const BASE_PATH = '/co/ofertas-empleo/';
const BLOCK_FILE = 'output/elempleo-block.json';
const MAX_QUERIES = 8;
const DEFAULT_PAGES = 25;
const HARD_MAX_PAGES = 40;
const PAGE_GAP_MS = [8000, 15000];
const MODALITIES = new Set(['remoto', 'hibrido', 'presencial']);
const DAY = 864e5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

function assertUrl(url) {
  let p;
  try { p = new URL(url); } catch { throw new Error(`elempleo: invalid URL: ${url}`); }
  if (p.protocol !== 'https:') throw new Error('elempleo: URL must use HTTPS');
  if (!ALLOWED_HOSTS.has(p.hostname)) throw new Error(`elempleo: untrusted host "${p.hostname}"`);
  if (p.pathname !== BASE_PATH || p.search) throw new Error(`elempleo: careers_url must be https://www.elempleo.com${BASE_PATH}`);
  return p;
}

/** "Desarrollador Full-Stack .NET" → "desarrollador-full-stack-net" (accents folded, like the site's own links). */
export function slug(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Listing path: [/<city>]/(modalidad-<m> | trabajo-<title>[-modalidad-<m>])[/<page>] — the site's own SEO paths. */
export function listingPath({ modality = '', city = '', query = '', page = 1 } = {}) {
  const m = slug(modality);
  if (m && !MODALITIES.has(m)) throw new Error(`elempleo: modality must be remoto | hibrido | presencial: ${modality}`);
  const c = slug(city);
  const q = slug(query);
  if (!m && !c && !q) throw new Error('elempleo: set modality and/or city (the whole country is ~20k offers)');
  const leaf = q ? `trabajo-${q}${m ? `-modalidad-${m}` : ''}` : m ? `modalidad-${m}` : '';
  const path = `${BASE_PATH}${c ? (leaf ? `${c}/` : c) : ''}${leaf}`;
  return page > 1 ? `${path}/${page}` : path;
}

/** "Hoy" → 0 · "Ayer" → 1 · "Hace 3 días" → 3 · "Hace 1 semana" → 7 · "Hace 2 semanas" → 14 · "Hace 1 mes" → 30 · unknown → null. */
export function ageDays(label) {
  const t = String(label).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (/^hoy\b/.test(t)) return 0;
  if (/^ayer\b/.test(t)) return 1;
  const m = t.match(/hace (mas de )?(\d+) (hora|dia|semana|mes|ano)/);
  if (!m) return null;
  const n = Number(m[2]) * { hora: 0, dia: 1, semana: 7, mes: 30, ano: 365 }[m[3]];
  return m[1] ? n + 1 : n;
}

const decode = (s) => String(s)
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&');

/**
 * Parse one result page → { jobs, page, totalPages, oldestDays }. `now` = epoch ms for relative dates.
 * Throws { blocked } when the results markup is missing (challenge / layout change).
 */
export function parsePage(html, origin, now = Date.now()) {
  const s = String(html);
  const pg = s.match(/data-pagination="([^"]+)"/);
  if (!pg) throw Object.assign(new Error('elempleo: no results markup on the page (challenge / layout change)'), { blocked: true });
  let pagination = {};
  try { pagination = JSON.parse(decode(pg[1])); } catch {}
  const jobs = [];
  let oldestDays = null;
  for (const block of s.split(/class="col-md-12 result-item mb-3 bg-white"/).slice(1)) {
    const meta = block.match(/data-ga4-offerdata="([^"]+)"/);
    const href = block.match(/data-url="(\/co\/ofertas-trabajo\/[^"]+)"/);
    if (!meta || !href) continue; // ad slot / non-offer block
    let o;
    try { o = JSON.parse(decode(meta[1])); } catch { continue; }
    if (!o || !o.title) continue;
    const date = block.match(/js-offer-date[^>]*>(?:\s*<i[^>]*><\/i>)?\s*([^<]+)</);
    const modality = block.match(/>\s*([^<>]+?)\s*<\/div>\s*<div class="small-text[^"]*">\s*Modalidad laboral/);
    const days = date ? ageDays(decode(date[1])) : null;
    if (days !== null) oldestDays = Math.max(oldestDays ?? 0, days);
    const remote = modality && /remoto|teletrabajo/i.test(decode(modality[1]));
    const loc = decode(o.location || '').trim();
    jobs.push({
      title: decode(o.title).trim(),
      url: `${origin}${href[1]}`,
      company: decode(o.company || '').trim(),
      location: remote ? `${loc ? `${loc} ` : ''}(Remote)` : loc,
      ...(days !== null ? { postedAt: now - days * DAY } : {}),
    });
  }
  return { jobs, page: Number(pagination.pageIndex) || 1, totalPages: Number(pagination.totalPages) || 1, oldestDays };
}

function blockedToday() {
  try { return JSON.parse(readFileSync(BLOCK_FILE, 'utf8')).date === today(); } catch { return false; }
}
function writeBlock(reason) {
  if (!existsSync('output')) mkdirSync('output', { recursive: true });
  writeFileSync(BLOCK_FILE, JSON.stringify({ date: today(), reason }, null, 2));
  console.error(`⛔ ELEMPLEO-BLOCK ${reason} — wrote ${BLOCK_FILE}; no retry today.`);
}

/** @type {Provider} */
export default {
  id: 'elempleo',

  detect(entry) {
    try { const p = new URL(entry.careers_url || ''); if (ALLOWED_HOSTS.has(p.hostname) && p.pathname === BASE_PATH) return { url: entry.careers_url }; } catch {}
    return null;
  },

  async fetch(entry, ctx) {
    const base = assertUrl(entry.careers_url);
    if (blockedToday()) throw new Error(`elempleo: blocked earlier today (${BLOCK_FILE}) — no retry today`);
    const maxAge = Math.max(1, Number(entry.max_age_days) || 7);
    const maxPages = Math.min(HARD_MAX_PAGES, Math.max(1, Number(entry.max_pages) || DEFAULT_PAGES));
    const queries = (Array.isArray(entry.queries) ? entry.queries : []).map((q) => String(q).trim()).filter((q) => slug(q)).slice(0, MAX_QUERIES);
    const lists = queries.length ? queries : [''];  // '' = the whole listing of the modality / city (role-agnostic)
    listingPath({ modality: entry.modality, city: entry.city, query: lists[0] }); // validate before any request
    const out = [];
    let first = true;
    for (const query of lists) {
      for (let page = 1; page <= maxPages; page++) {
        if (!first) await sleep(PAGE_GAP_MS[0] + Math.random() * (PAGE_GAP_MS[1] - PAGE_GAP_MS[0]));
        first = false;
        const url = base.origin + listingPath({ modality: entry.modality, city: entry.city, query, page });
        let html;
        try {
          html = await ctx.fetchText(url, { redirect: 'error' });
        } catch (e) {
          if ([403, 405, 423, 429].includes(e.status)) { writeBlock(`HTTP ${e.status}`); return out; }
          throw e;
        }
        let res;
        try { res = parsePage(html, base.origin); } catch (e) {
          if (e.blocked) { writeBlock(e.message); return out; }
          throw e;
        }
        out.push(...res.jobs);
        if (!res.jobs.length || res.page >= res.totalPages) break;
        // The whole listing is newest-first → stop once a card is past the window. Title pages are relevance-ordered.
        if (!query && res.oldestDays !== null && res.oldestDays > maxAge) break;
        if (page === maxPages) console.log(`ℹ elempleo: stopped at max_pages=${maxPages} (${res.totalPages} pages listed) — raise max_pages or narrow by city`);
      }
    }
    return out;
  },
};
