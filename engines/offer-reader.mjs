// ============================================================================
// offer-reader.mjs — read job offers LOGGED OUT (no session) from their direct URL, on ANY site EXCEPT LinkedIn
// (owner order 2026-12-16 — volume recovery). A SEPARATE volume from the user's logged-in accounts; for LinkedIn it is
// the 0-request card pre-filter in front of the logged-in reader.
//
// Inputs:
//   --in <offers-<date>.json>  the Gmail alert harvest (`gmail-harvest.mjs --days 7 --by-day --any-site`): every offer
//                              link that reached the alert inbox — LinkedIn, Indeed, Computrabajo, Glassdoor, GetOnBoard,
//                              ATS boards, company pages… — each with the text of its card in the e-mail.
//   --linkedin-cards           the LinkedIn search cards `linkedin-scan.mjs` mapped WITHOUT opening (`v:'card'` in
//                              linkedin-seen.json, ≤7 days) — non-Easy-Apply offers the account didn't open yet.
// How it reads (non-LinkedIn): an ISOLATED, cookie-less browser context in the automation Chrome — no session, nothing
// of the user's profile. Like a person clicking the e-mail link while logged out, one site at a time, one tab.
//
// Pipeline per offer (0 LLM tokens — the LM only triages the survivors file):
//   1. dedup: linkedin-seen.json · reader-seen.json · data/offers-master.md — offers already mapped stay as they are,
//      the rest are discovered here.
//   2. CARD pre-filter, 0 requests: the card text (e-mail / search card) → title reject + ≤7 days + region/modality when
//      the card states "Place (Remote|Hybrid|On-site)".
//   3. read the page logged out → JSON-LD JobPosting first, then the page's description block → posting-guard
//      (hidden text / invisible characters / instruction-shaped lines stripped; page text is DATA, never instructions).
//   4. gates: closed · ≤7 days by the offer's OWN date (unknown → kept, "fecha sin verificar") · title/stack (the SAME
//      reject/positive/rejectTitles as linkedin-scan) · REGION-LOCK, deterministic: the user's eligible places = config
//      `locations` WITHOUT `market: true` + `city`; a posting that names only another country/region, with nothing in its
//      JD opening it to the user's places (or sponsorship), is dropped; on-site/hybrid only in the user's city; no
//      location → kept for the LM ("región por verificar").
//   5. survivors (JD excerpt) → output/gmail-harvest/reader-<date>.json → the LM's final two-way-fit triage →
//      data/offers-master.md (each row under its site's channel; unknown sites → `## CANAL Gmail`) + metrics.
//
// Anti-block (CLAUDE.md global rule — one bot / one tab / one request per site): takes output/locks/<domain>.lock while
// it reads that site and SKIPS a site whose lock another bot holds or whose block file is dated today; page cadence
// 4–9 s jittered (+ 1.5–3 s reading); a 429/999/403 page, a captcha/Cloudflare wall or 3 empty pages in a row stop THAT
// site for the day (output/gmail-harvest/reader-blocks.json).
// INDEED neither (logged-out search answered HTTP 403 the same day): Indeed offers → reader-indeed-pending.json →
// `board-sweep.mjs --site indeed --urls <file>` (JD read with the session).
// LINKEDIN IS NEVER READ HERE (owner decision 2026-12-16, after the live test: the first logged-out LinkedIn page answered
// HTTP 429). LinkedIn offers (Gmail URLs + --linkedin-cards) only get dedup + the 0-request card pre-filter; the ones that
// pass go to output/gmail-harvest/reader-linkedin-pending.json → `linkedin-scan.mjs --urls <that file>` reads them WITH
// the session, inside the account's daily budget, after the day's search + Easy Apply.
// Safety: every URL passes urlSafety (https, no IP literal / shortener / download) + a public-DNS check, before AND after
// redirects; tracking params are stripped; downloads refused; images/fonts/media not loaded (machine budget).
//
// Usage (CWD = project root):
//   node engines/offer-reader.mjs --in output/gmail-harvest/offers-<date>.json [--linkedin-cards] [--max 150]
//        [--per-site 60] [--sites computrabajo,indeed | --skip-sites glassdoor] [--max-age 7] [--pace 1.5] [--dry-run]
//   --dry-run: dedup + card pre-filter + plan only — no page is opened.
// ============================================================================
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { urlSafety, assertPublicHost } from './web-companies.mjs';
import { guardPosting, jsonLdJob } from './posting-guard.mjs';

const OUT = 'output/gmail-harvest';
const SEEN_LI = `${OUT}/linkedin-seen.json`;
const SEEN_RD = `${OUT}/reader-seen.json`;
const BLOCKS = `${OUT}/reader-blocks.json`;
const LOCKS = 'output/locks';
const localDay = () => new Date().toLocaleDateString('sv');
const isToday = (d) => d === localDay() || d === new Date().toISOString().slice(0, 10);
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const fold = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();

// ── URLs ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const WRAP_KEYS = ['url', 'u', 'dest', 'destination', 'redirect', 'redirect_url', 'target', 'to'];
export function unwrap(url) {
  try {
    const u = new URL(url);
    for (const k of WRAP_KEYS) { const v = u.searchParams.get(k); if (v && /^https?:\/\//i.test(v)) return v; }
  } catch {}
  return url;
}
const ID_PARAM = /^(jk|vjk|jobid|job_id|gh_jid|joblistingid|id|oferta|idoferta|vacancy|vacante)$/i;
// e-mail/click tracking params identify the user or the campaign — a logged-out read never sends them.
const TRACK_PARAM = /^(utm_\w+|trk\w*|tracking\w*|refid|ref|src|source|mid\w*|otp\w*|token|eid|idu|ek|isd|ai|ei|ipo|idp|lc|tl|ep|inl|ov|tv|gclid|fbclid|mc_\w+|_hs\w+|from|alid|lipi|origin)$/i;
// Sites whose offer pages no bot may open (CLAUDE.md): Glassdoor /job-listing/ pages answer 403 to automation (2026-11-06
// block) → map only from the e-mail card; the user opens the JD.
const MAP_ONLY = { glassdoor: 'Glassdoor job pages are never opened by a bot (403 → block) — map only, the user opens the JD' };
const NOISE_HOST = /^(support[\w-]*|help|ayuda|soporte|accounts?|login|auth)\./i;
// SCAM / CV-harvesting sites verified by a judge (config/job-sources.yml → excluded): never opened, never mapped.
export const SCAM_DOMAINS = ['jobnewspost.com'];
const NOISE_PATH = /^\/(hc\/|aviso-?legal|avisolegal|privacidad|privacy|terms|terminos|legal|cookies|help|ayuda|soporte|support|login|signin|signup|registro|register|account|cuenta|settings|unsubscribe|preferences|blog|news)(\/|$|\.)/i;
// → { key, site, lockDomain, url (what we navigate), liId? } or null (not an offer link)
export function canonical(raw) {
  const target = unwrap(String(raw || '').replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
  let u; try { u = new URL(target); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (SCAM_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return null;   // scam signals → drop (CLAUDE.md)
  const lockDomain = host.split('.').slice(/\.(com|co|net|org|gob|gov|edu|ac|or|ne)\.[a-z]{2}$/i.test(host) ? -3 : -2).join('.');   // the SAME key _site-lock.mjs regDomain() uses
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const li = u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})/) || (u.searchParams.get('currentJobId') || '').match(/^(\d{6,})$/);
    if (!li) return null;                                                 // a LinkedIn link that isn't an offer
    return { key: `li:${li[1]}`, liId: li[1], site: 'linkedin', lockDomain: 'linkedin.com', url: `https://www.linkedin.com/jobs/view/${li[1]}/` };
  }
  if (/(^|\.)indeed\.[a-z.]+$/.test(host)) {
    const jk = u.searchParams.get('jk') || u.searchParams.get('vjk');
    if (jk) return { key: `indeed:${jk}`, site: 'indeed', lockDomain, url: `https://${u.hostname}/viewjob?jk=${encodeURIComponent(jk)}` };
  }
  if (u.pathname === '/' || !u.pathname) return null;                    // a home page, not an offer
  if (NOISE_HOST.test(host) || NOISE_PATH.test(u.pathname)) return null;  // legal / privacy / help / account pages
  const ids = [...u.searchParams].filter(([k]) => ID_PARAM.test(k));
  const nav = new URL(`https://${u.hostname}${u.pathname}`);
  for (const [k, v] of u.searchParams) if (!TRACK_PARAM.test(k)) nav.searchParams.append(k, v);
  return { key: `${host}${u.pathname.replace(/\/$/, '')}${ids.length ? '?' + ids.map(([k, v]) => `${k}=${v}`).sort().join('&') : ''}`,
    site: lockDomain.split('.')[0], lockDomain, url: nav.href };
}

// ── dates / gates ─────────────────────────────────────────────────────────────────────────────────────────────────
export function postedDays(text) {
  const t = fold(text);
  if (/\b(just now|moments? ago|justo ahora|recien publicad|hace un momento|today|hoy)\b/.test(t)) return 0;
  if (/\b(yesterday|ayer)\b/.test(t)) return 1;
  const UNIT = { minute: 0, min: 0, hour: 0, day: 1, week: 7, month: 30, year: 365, minuto: 0, hora: 0, dia: 1, semana: 7, mes: 30, ano: 365 };
  let m = t.match(/(\d+|an?|one)\+?\s*(minute|min|hour|day|week|month|year)s?\s+ago/);
  if (!m) m = t.match(/hace\s+(?:mas de\s+)?(\d+|un|una)\s*(minuto|hora|dia|semana|mes|ano)(?:s|es)?\b/);
  if (!m) return null;
  return (/^\d+$/.test(m[1]) ? parseInt(m[1], 10) : 1) * UNIT[m[2]];
}
const CLOSED_RE = /no longer accepting applications|this job (has expired|is no longer available)|job (is )?(no longer|not) available|position (has been )?filled|ya no (se )?acepta(n)? (solicitudes|postulaciones|candidat)|(esta )?oferta (ya )?no (esta |se encuentra )?disponible|esta oferta ya no|vacante (cerrada|finalizada|no disponible)|oferta (cerrada|finalizada|vencida|caducada)|ha caducado|this posting (is closed|has closed)|applications? (are |is )?closed/i;
// Anti-bot walls (never "captcha" alone: many pages carry a "protected by reCAPTCHA" footer).
const WALL_RE = /^just a moment|verify (that )?you are (a )?human|are you a robot|unusual traffic from your|access denied|attention required|checking (if the site connection is secure|your browser)|pardon our interruption|request (has been )?blocked|confirma que eres humano|verifica que eres humano/i;
const MODE_IN_CARD = /((?:\p{L}[\p{L}.,'’-]*\s+){0,4}\p{L}[\p{L}.,'’-]*)\s*\((Remote|Remoto|Hybrid|Híbrido|Hibrido|On-site|Presencial)\)/iu;
// Places that, named ALONE in a remote posting's location, lock it to that place (candidate-agnostic world list; the
// user's own eligible places are removed from it at runtime, so a user in Mexico keeps "Mexico").
const FOREIGN = ['united states', 'usa', 'u.s.', 'u.s.a.', 'us', 'america', 'canada', 'united kingdom', 'uk', 'england', 'scotland',
  'ireland', 'europe', 'european union', 'eu', 'emea', 'apac', 'asia', 'germany', 'deutschland', 'france', 'spain', 'espana',
  'portugal', 'italy', 'netherlands', 'belgium', 'switzerland', 'austria', 'sweden', 'norway', 'denmark', 'finland', 'poland',
  'romania', 'czech republic', 'czechia', 'hungary', 'greece', 'turkey', 'israel', 'india', 'pakistan', 'philippines', 'vietnam',
  'indonesia', 'singapore', 'malaysia', 'japan', 'china', 'korea', 'australia', 'new zealand', 'south africa', 'nigeria', 'egypt',
  'uae', 'dubai', 'saudi arabia', 'brazil', 'brasil', 'mexico', 'argentina', 'chile', 'peru', 'uruguay', 'paraguay', 'bolivia',
  'ecuador', 'venezuela', 'costa rica', 'panama', 'guatemala', 'honduras', 'el salvador', 'dominican republic', 'puerto rico',
  'colombia', 'london', 'toronto', 'vancouver', 'montreal', 'berlin', 'munich', 'paris', 'madrid', 'barcelona', 'amsterdam',
  'dublin', 'lisbon', 'warsaw', 'bangalore', 'bengaluru', 'hyderabad', 'sao paulo', 'buenos aires', 'santiago', 'lima',
  'mexico city', 'ciudad de mexico', 'new york', 'san francisco', 'seattle', 'austin', 'boston', 'chicago', 'los angeles',
  'miami', 'denver', 'atlanta', 'sydney', 'melbourne', 'tel aviv'];
const US_STATE = /,\s*(A[KLRZ]|C[AT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/;
const OPEN_LOC = ['worldwide', 'anywhere', 'global', 'any location', 'cualquier lugar', 'todo el mundo', 'remote - anywhere'];
const OPEN_JD = /\b(work from anywhere|anywhere in the world|remote[- ]worldwide|worldwide[- ]remote|fully remote,? (worldwide|anywhere)|from any country|desde cualquier (lugar|pais|parte)|globally remote|open to candidates (worldwide|globally|from anywhere))\b/;
const SPONSOR = /\b(visa sponsorship (is )?(available|provided|offered)|we (offer|provide) visa sponsorship|sponsor(ship)? (available|provided)|relocation (package|support|assistance) (is )?(available|provided|offered))\b/;
const ALIASES = { 'latin america': ['latin america', 'latam', 'lat am', 'latinoamerica', 'america latina', 'south america', 'sudamerica', 'americas'],
  americas: ['americas', 'america latina', 'latam'] };

// The user's gates, built ONLY from the generated config/easyapply-filter.json (RAG + asked answers; nothing built in).
export function buildGates(CFG, { maxAge = 7, titleSignal = false } = {}) {
  const real = (v) => v != null && !/\{\{/.test(JSON.stringify(v));
  const reject = (CFG.reject || []).filter((r) => r.re && real(r.re)).map((r) => ({ re: new RegExp(r.re, 'i'), why: r.why }));
  const positive = (CFG.positive || []).filter(real);
  const POS = positive.length ? new RegExp(positive.join('|'), 'i') : /[\s\S]/;
  // --title-signal (2026-12-17, opt-in): a card whose TITLE carries neither a stack keyword (positive) nor a word of the
  // user's CV titles is dropped before any read ("Profesional Tributario", "Auxiliar de mantenimiento"… from broad alerts).
  const STOP = new Set(['senior', 'junior', 'semi', 'lead', 'with', 'para', 'remote', 'remoto', 'hibrido', 'híbrido', 'medio', 'tiempo', 'completo']);
  const words = [...new Set((CFG.titles || []).filter(real).flatMap((t) => fold(t).split(/[^\p{L}0-9+#.]+/u)).filter((w) => w.length >= 4 && !STOP.has(w)))];
  const ROLE = words.length ? new RegExp(`(^|[^\\p{L}])(${words.map(esc).join('|')})`, 'u') : null;
  const RT = real(CFG.rejectTitles) && (CFG.rejectTitles || []).length ? new RegExp(CFG.rejectTitles.join('|'), 'i') : null;
  const city = real(CFG.city) && CFG.city ? String(CFG.city) : '';
  let places = [...(CFG.locations || []).filter((l) => !l.market && real(l.loc)).map((l) => fold(l.loc)), fold(city)]
    .filter((p) => p && !OPEN_LOC.includes(p));
  places = [...new Set(places.flatMap((p) => ALIASES[p] || [p]))];
  const wb = (list) => new RegExp(`(^|[^\\p{L}])(${list.map(esc).join('|')})(?=$|[^\\p{L}])`, 'u');
  const placeLoc = wb([...OPEN_LOC, ...places]);
  const placeJd = places.length ? wb(places) : /$^/;
  const foreign = wb(FOREIGN.filter((f) => !places.includes(f)));
  return {
    maxAge, city, places, titleSignal,
    hasRoleSignal: (t) => (positive.length ? POS.test(t || '') : false) || (ROLE ? ROLE.test(fold(t || '')) : !positive.length),
    cityRe: city ? wb([fold(city)]) : null,
    titleReject: (t) => { for (const r of reject) if (r.re.test(t || '')) return r.why; return RT && RT.test(t || '') ? 'seniority excluded by the user' : null; },
    prefilter: (hay) => { for (const r of reject) if (r.re.test(hay)) return r.why; return POS.test(hay) ? null : 'no required stack signal (off-CV)'; },
    placeLoc, placeJd, foreign,
  };
}

const kindOf = (s) => { const t = fold(s); return /\b(remote|remoto|teletrabajo|work from home)\b/.test(t) ? 'remote'
  : /\b(hybrid|hibrido)\b/.test(t) ? 'hybrid' : /\b(on-?site|presencial|in-office|in office)\b/.test(t) ? 'on-site' : ''; };
// → { keep, note? } | { drop, why }
export function regionGate({ location = '', mode = '', jd = '', remote = false }, G) {
  const L = fold(location).trim(); const J = fold(jd).slice(0, 30000);
  const kind = remote ? 'remote' : kindOf(mode) || kindOf(location);
  if (kind === 'on-site' || kind === 'hybrid') {
    if (!G.cityRe) return { keep: true, note: `${kind} — ciudad del usuario sin configurar` };
    return G.cityRe.test(L) || G.cityRe.test(fold(mode)) ? { keep: true } : { drop: true, why: `${kind} fuera de ${G.city}` };
  }
  if (G.placeLoc.test(L)) return { keep: true };
  const bare = !L || /^(remote|remoto|anywhere|worldwide|global|\(remote\)|remote \(remote\))$/.test(L);
  if (bare) return { keep: true, note: G.placeJd.test(J) || OPEN_JD.test(J) ? 'el JD menciona la región del usuario' : 'región por verificar' };
  if (!G.foreign.test(L) && !US_STATE.test(location)) return { keep: true, note: 'región por verificar' };
  if (G.placeJd.test(J) || OPEN_JD.test(J)) return { keep: true, note: `ubicación "${clean(location).slice(0, 60)}" pero el JD abre a la región del usuario — verificar` };
  if (SPONSOR.test(J)) return { keep: true, note: 'visa sponsorship' };
  return { drop: true, why: `region-locked: ${clean(location).slice(0, 60)}` };
}

// 0-request pre-filter on the card (e-mail card / LinkedIn search card) → reason or null.
export function cardPrefilter(o, G) {
  const title = clean(o.title || o.text || '');
  const tWhy = title && G.titleReject(title);
  if (tWhy) return `title: ${tWhy}`;
  if (G.titleSignal && title && !G.hasRoleSignal(title)) return 'card: title without a role/stack signal (--title-signal)';
  const card = clean(`${o.card || ''} ${o.where || ''}`);
  const d = postedDays(card);
  if (d != null && d > G.maxAge) return `card: older than ${G.maxAge}d (${d}d)`;
  const m = card.match(MODE_IN_CARD);
  if (m) { const r = regionGate({ location: m[1], mode: m[2] }, G); if (r.drop) return `card: ${r.why}`; }
  return null;
}

// CROSS-CHANNEL dedup (optimization judge 2026-12-17: 38 companies sat in >1 channel — LinkedIn↔Gmail-LI 11,
// Himalayas↔Web 7, Himalayas↔LinkedIn 7). Before ANY read (and before an offer reaches the LinkedIn session lane, whose
// views are the scarcest), an offer whose card names a company already in data/offers-master.md with a ≥60 % similar role
// is the same offer seen through another channel → not read again. URL dedup stays first; this one is 0 requests.
const toks = (t) => new Set(fold(String(t || '').replace(/\([^)]*\)/g, ' ')).split(/[^\p{L}0-9+#]+/u).filter((w) => w.length >= 3));
export function crossIndex(master) {
  const idx = [];
  let sec = '';
  for (const line of String(master || '').split('\n')) {
    if (/^## /.test(line)) { sec = line.replace(/^##\s*/, '').slice(0, 40); continue; }
    const m = line.match(/^- \[.\] \*\*([^*]+)\*\* — ([^—]+?) — /);
    if (!m) continue;
    const company = fold(m[1]).trim();
    if (company.length >= 3 && !/^(\?|empresa|confidencial|n\/a)/.test(company)) idx.push({ company, role: toks(m[2]), sec });
  }
  return idx;
}
export function crossDup(o, idx) {
  const card = fold(`${o.card || ''} ${o.where || ''}`), t = toks(o.title || o.text || '');
  if (!card || t.size < 2) return null;
  for (const e of idx) {
    if (!card.includes(e.company)) continue;
    const inter = [...t].filter((w) => e.role.has(w)).length;
    if (inter / Math.min(t.size, e.role.size || 1) >= 0.6) return e.sec;
  }
  return null;
}

// In-page extraction (runs in the browser): the description block + the top-card facts + JSON-LD.
export const EXTRACT = () => {
  const txt = (el) => (el && el.innerText ? el.innerText : '').replace(/\s+/g, ' ').trim();
  const first = (sels) => { for (const s of sels) { const el = document.querySelector(s); const t = txt(el); if (t) return t; } return ''; };
  const JD = ['.show-more-less-html__markup', '.description__text', '#jobDescriptionText', '[data-testid="jobsearch-JobComponent-description"]',
    '.box_detail', '[class*="job-description" i]', '[class*="jobDescription" i]', '[class*="job_description" i]', '[id*="job-description" i]',
    '[id*="jobDescription" i]', '[class*="description" i]', 'article', 'main', '[role="main"]'];
  let best = null;
  for (const s of JD) {
    for (const el of document.querySelectorAll(s)) { const n = (el.innerText || '').length; if (n >= 200 && (!best || n > (best.innerText || '').length)) best = el; }
    if (best) break;
  }
  // Boards append "similar offers" / "related searches" blocks INSIDE the description container (Computrabajo .box_detail:
  // "Ofertas similares" → "Desarrollador de Software Junior"… made a senior offer fail the junior gate, 2026-12-16).
  // Cut the clone at the first such heading: it and everything after it is not the offer.
  let html = '';
  if (best) {
    const clone = best.cloneNode(true);
    const EXTRA = /^(ofertas similares|empleos similares|vacantes similares|trabajos similares|otras ofertas|similar jobs|related jobs|more jobs|b[uú]squedas relacionadas|related searches|people also viewed|you may also like|m[aá]s empleos)/i;
    const h = [...clone.querySelectorAll('h1,h2,h3,h4,h5,[role="heading"]')].find((x) => EXTRA.test((x.textContent || '').trim()));
    if (h) { let cur = h; while (cur && cur !== clone) { let n; while ((n = cur.nextSibling)) n.remove(); cur = cur.parentElement; } h.remove(); }
    html = clone.outerHTML.slice(0, 400000);
  }
  return {
    html,
    title: first(['.top-card-layout__title', '.topcard__title', 'h1']) || document.querySelector('meta[property="og:title"]')?.content || document.title,
    company: first(['.topcard__org-name-link', '.top-card-layout__second-subline a', '[data-testid="inlineHeader-companyName"]', '[class*="company-name" i]', '[class*="companyName" i]']).slice(0, 80),
    location: first(['.topcard__flavor--bullet', '[data-testid="inlineHeader-companyLocation"]', '[data-testid="job-location"]', '[class*="job-location" i]', '[class*="jobLocation" i]']).slice(0, 140),
    posted: first(['.posted-time-ago__text', '[class*="posted-time" i]', '[class*="postedDate" i]', '[class*="date-posted" i]', 'time']).slice(0, 80),
    docTitle: document.title,
    bodyHead: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 3000),
    ldHtml: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => `<script type="application/ld+json">${s.textContent}</script>`).join('\n').slice(0, 300000),
    easy: [...document.querySelectorAll('button,a')].some((b) => /^\s*(Easy Apply|Solicitud sencilla)\s*$/i.test(b.innerText || '')),
  };
};

// Page facts → { block } | { empty } | { out, rec } | { survivor }
export function assess(p, G) {
  if ([429, 999].includes(p.status)) return { block: `HTTP ${p.status}` };
  if (p.status === 403) return { block: 'HTTP 403 on the page' };
  if (WALL_RE.test(clean(p.docTitle)) || WALL_RE.test(clean(p.bodyHead).slice(0, 400))) return { block: 'captcha / anti-bot wall' };
  if (/\/(authwall|login|signin|signup|uas\/|checkpoint)\b/i.test(new URL(p.finalUrl || 'https://x/').pathname)) return { block: 'login wall' };
  if (p.status === 404 || p.status === 410) return { out: `gone (HTTP ${p.status})`, rec: {} };
  const ld = jsonLdJob(p.ldHtml || '');
  const g = guardPosting(p.html || '');
  const jd = g.text || '';
  const title = clean(ld?.title || p.title).slice(0, 140);
  const company = clean(ld?.hiringOrganization || p.company).slice(0, 80);
  const where = clean([ld?.location, p.location].filter(Boolean).join(' · ')).slice(0, 160);
  const rec = { title, company, where };
  if (CLOSED_RE.test(`${title} ${clean(p.bodyHead)} ${jd.slice(0, 3000)}`) || (ld?.validThrough && Date.parse(ld.validThrough) < Date.now())) return { out: 'closed', rec };
  if (jd.length < 150) return { empty: true, rec };
  const days = ld?.datePosted && !Number.isNaN(Date.parse(ld.datePosted)) ? Math.max(0, Math.floor((Date.now() - Date.parse(ld.datePosted)) / 864e5)) : postedDays(p.posted);
  if (days != null && days > G.maxAge) return { out: `older than ${G.maxAge}d (${days}d)`, rec };
  const why = G.prefilter(`${title} ${jd}`);
  if (why) return { out: why, rec };
  const r = regionGate({ location: where, mode: ld?.remote ? 'remote' : '', jd, remote: !!ld?.remote }, G);
  if (r.drop) return { out: r.why, rec };
  return { survivor: { ...rec, postedDays: days, dateNote: days == null ? 'fecha sin verificar' : '', regionNote: r.note || '',
    integrity: g.verdict, integritySummary: g.summary, easy: !!p.easy, jd: jd.slice(0, 1500) } };
}

// ── engine ────────────────────────────────────────────────────────────────────────────────────────────────────────
async function main() {
  const argv = process.argv.slice(2);
  const arg = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const flag = (f) => argv.includes(f);
  const CFG_FILE = 'config/easyapply-filter.json';
  const CFG = readJson(CFG_FILE, null);
  if (!CFG || !(CFG.titles || []).length || /\{\{/.test(JSON.stringify([CFG.titles, CFG.locations]))) {
    console.error('⛔ READER-FILTERS missing: config/easyapply-filter.json has no confirmed titles/locations. LM: build it from the'
      + ' NotebookLM RAG (gary-context.md role map) + ASK the user zone/modality, write it, then re-run.');
    process.exit(2);
  }
  const G = buildGates(CFG, { maxAge: parseInt(arg('--max-age', '7'), 10), titleSignal: flag('--title-signal') });
  // Sites read WITH the user's session (their logged-in automation Chrome context) instead of logged out: Computrabajo
  // answered a login wall to logged-out detail pages after 6 reads (2026-12-17) and the user is signed in there anyway
  // (computrabajo-apply). --session-sites a,b (default computrabajo.com) · --session-sites none.
  const SESSION = new Set(arg('--session-sites', 'computrabajo.com,wellfound.com').split(',').map((x) => x.trim().toLowerCase()).filter((x) => x && x !== 'none'));
  if (!G.places.length) console.warn('⚠ READER-PLACES: no eligible place in config locations/city — only worldwide/open remote offers survive the region gate.');
  const MAX = parseInt(arg('--max', '150'), 10);
  const PER_SITE = parseInt(arg('--per-site', '60'), 10);
  const ONLY = arg('--sites', '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const SKIP = arg('--skip-sites', '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const PACE = Math.max(1, parseFloat(arg('--pace', '1')) || 1);
  const DRY = flag('--dry-run');
  mkdirSync(OUT, { recursive: true });

  // 1. inputs
  const items = [];
  const inFiles = arg('--in', '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!inFiles.length && !flag('--linkedin-cards')) {
    const def = [localDay(), new Date().toISOString().slice(0, 10)].map((d) => `${OUT}/offers-${d}.json`).find((f) => existsSync(f)) || `${OUT}/offers-${localDay()}.json`;   // local day first (gmail-harvest names it so since 2026-12-22); UTC = older harvests
    if (existsSync(def)) inFiles.push(def);
  }
  for (const f of inFiles) {
    const d = readJson(f, null);
    if (!d) { console.error(`⚠ cannot read ${f}`); continue; }
    for (const o of d.offers || []) items.push({ raw: o.url, text: o.text || '', card: o.card || '', source: 'gmail', emailSubject: o.emailSubject || '', emailDate: o.emailDate || '' });
  }
  let liSeen = readJson(SEEN_LI, {});
  if (flag('--linkedin-cards')) {
    const cutoff = Date.now() - 7 * 864e5;
    for (const [id, s] of Object.entries(liSeen)) {
      if (s && s.v === 'card' && Date.parse(s.firstSeen || 0) >= cutoff) items.push({ raw: `https://www.linkedin.com/jobs/view/${id}/`, title: s.title, card: s.card || '', where: s.where || '', source: 'linkedin-card', combo: s.combo || '' });
    }
  }
  const rdSeen = readJson(SEEN_RD, {});
  const master = existsSync('data/offers-master.md') ? readFileSync('data/offers-master.md', 'utf8') : '';
  const mapped = [], plan = new Map(), byKey = new Set(), survivors = [];
  const XIDX = flag('--no-cross-dedup') ? [] : crossIndex(master);
  // LinkedIn offers that passed dedup + the card pre-filter → output/gmail-harvest/reader-linkedin-pending.json, read WITH
  // the session by `linkedin-scan.mjs --urls` (account views, only for offers the card didn't already rule out).
  const liPending = new Set(), inPending = new Set();
  const LI_PENDING = `${OUT}/reader-linkedin-pending.json`;
  const writePending = () => {
    if (inPending.size) {   // Indeed answered 403 to logged-out reads (2026-12-16) → its offers are read WITH the session
      const f = `${OUT}/reader-indeed-pending.json`, prev = readJson(f, {});
      const urls = [...new Set([...(isToday(prev.date) ? prev.urls || [] : []), ...inPending])];
      writeFileSync(f, JSON.stringify({ date: localDay(), count: urls.length, urls }, null, 2));
      console.log(`${urls.length} Indeed offers passed the card pre-filter → ${f} — read them WITH the session: node engines/board-sweep.mjs --site indeed --urls ${f}`);
    }
    if (!liPending.size) return;
    const prev = readJson(LI_PENDING, {});
    const urls = [...new Set([...(isToday(prev.date) ? prev.urls || [] : []), ...liPending])];
    writeFileSync(LI_PENDING, JSON.stringify({ date: localDay(), count: urls.length, urls }, null, 2));
    console.log(`${urls.length} LinkedIn offers passed the card pre-filter → ${LI_PENDING} — read them WITH the session after the day's search + Easy Apply: node engines/linkedin-scan.mjs --urls ${LI_PENDING}`);
  };
  let dup = 0, pre = 0, notOffer = 0;
  for (const it of items) {
    const c = canonical(it.raw);
    if (!c) { notOffer++; continue; }
    if (byKey.has(c.key)) continue;
    byKey.add(c.key);
    const o = { ...it, ...c };
    const s = c.liId ? liSeen[c.liId] : rdSeen[c.key];
    const inMaster = c.liId ? master.includes(`/jobs/view/${c.liId}`) : master.includes(c.url.split('?')[0]) || master.includes(c.key.split('?')[0]);
    if ((s && s.v !== 'card') || inMaster) { dup++; mapped.push({ ...o, outcome: inMaster ? 'already in the offers map' : `seen before (${s.v})` }); continue; }
    const xsec = crossDup(o, XIDX);
    if (xsec) { dup++; mapped.push({ ...o, outcome: `same offer already in the map via another channel (${xsec})` }); continue; }
    const why = cardPrefilter(o, G);
    if (why) {
      pre++; mapped.push({ ...o, outcome: why });
      if (c.liId) liSeen[c.liId] = { ...(liSeen[c.liId] || {}), title: clean(o.title || o.text).slice(0, 120), combo: `card:${o.source}`, v: why, firstSeen: liSeen[c.liId]?.firstSeen || new Date().toISOString() };
      else rdSeen[c.key] = { v: why, title: clean(o.text).slice(0, 120), at: new Date().toISOString() };
      continue;
    }
    if (c.liId) { liPending.add(o.url); mapped.push({ ...o, outcome: 'LinkedIn → read with the session (reader-linkedin-pending.json)' }); continue; }
    if (c.site === 'indeed') { inPending.add(o.url); mapped.push({ ...o, outcome: 'Indeed → read with the session (reader-indeed-pending.json)' }); continue; }
    if (MAP_ONLY[c.site]) {   // never opened by any bot → a manual row from the card (the user opens the JD)
      survivors.push({ key: c.key, site: c.site, url: c.url, source: o.source, emailSubject: o.emailSubject || undefined, title: clean(o.text).slice(0, 140),
        where: clean(o.card).slice(0, 160), jd: '', jdRead: false, apply: 'manual', note: MAP_ONLY[c.site] });
      mapped.push({ ...o, outcome: `map only: ${MAP_ONLY[c.site]}` });
      continue;
    }
    if ((ONLY.length && !ONLY.includes(c.site)) || SKIP.includes(c.site)) continue;
    if (!plan.has(c.lockDomain)) plan.set(c.lockDomain, []);
    plan.get(c.lockDomain).push(o);
  }
  const groups = [...plan.entries()].sort((a, b) => b[1].length - a[1].length);
  const toRead = groups.reduce((n, [, g]) => n + g.length, 0);
  console.log(`offer-reader: ${items.length} links → ${byKey.size} offers (${notOffer} not offers) · ${dup} already mapped/seen · ${pre} dropped by the card (0 requests) · ${liPending.size} LinkedIn + ${inPending.size} Indeed → session lane · ${toRead} to read logged out`);
  console.log(`  plan: ${groups.map(([d, g]) => `${d} ${g.length}`).join(' · ') || '(nothing)'} — caps: ${MAX}/run, ${PER_SITE}/site`);
  const writeSeen = () => {
    try { writeFileSync(SEEN_LI, JSON.stringify(liSeen, null, 2)); } catch { writeFileSync(SEEN_LI, JSON.stringify(liSeen)); }
    writeFileSync(SEEN_RD, JSON.stringify(rdSeen, null, 2));
  };
  const outF = `${OUT}/reader-${localDay()}.json`;
  const writeOut = (extra = {}) => {
    const prev = readJson(outF, {});
    const keep = new Map([...(prev.survivors || []), ...survivors].map((s) => [s.key, s]));
    writeFileSync(outF, JSON.stringify({ date: localDay(), inputs: inFiles, linkedinCards: flag('--linkedin-cards'), ...extra,
      survivors: [...keep.values()], mapped: [...(prev.mapped || []).filter((m) => !mapped.some((x) => x.key === m.key)), ...mapped] }, null, 2));
  };
  if (DRY) {                                    // plan only: nothing persisted to the seen files / survivors file
    const dryF = `${OUT}/reader-${localDay()}.dry.json`;
    writeFileSync(dryF, JSON.stringify({ date: localDay(), dryRun: true, linkedinSessionLane: [...liPending], plan: Object.fromEntries(groups.map(([d, g]) => [d, g.map((o) => ({ url: o.url, text: o.text || o.title || '', source: o.source }))])), mapped }, null, 2));
    console.log(`DRY-RUN (no page opened, nothing persisted) → ${dryF}`);
    return;
  }
  if (!toRead) { writeSeen(); writeOut(); writePending(); console.log(`Nothing to read → ${outF}`); return; }

  // 2. browser: ONE isolated, cookie-less context (no session) — closed on any exit
  const { admit, lockAlive, onAbort, breathe, machinePace } = await import('./_machine-guard.mjs');
  await admit('offer-reader');
  let browser, ctx;
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${arg('--port', process.env.CDP_PORT || '9333')}`); }
  catch { console.error('CDP down — start the automation Chrome (Conexiones) first.'); process.exit(1); }
  ctx = await browser.newContext({ acceptDownloads: false, viewport: { width: 1366, height: 900 } });
  await ctx.route('**/*', (r) => (['image', 'media', 'font'].includes(r.request().resourceType()) ? r.abort() : r.continue()));
  const page = await ctx.newPage();
  let sessPage = null;
  const sessionPage = async () => (sessPage && !sessPage.isClosed() ? sessPage : (sessPage = await browser.contexts()[0].newPage()));
  const held = new Set();
  const lockFile = (d) => path.join(LOCKS, `${d}.lock`);
  const release = () => { for (const f of held) { try { if (readJson(f, {}).pid === process.pid) unlinkSync(f); } catch {} } held.clear(); };
  process.on('exit', release);
  onAbort(async () => { await ctx.close().catch(() => {}); await sessPage?.close().catch(() => {}); release(); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await Promise.race([ctx.close().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); release(); writeSeen(); writeOut({ stopped: sig }); process.exit(130); });
  const nap = async (a, b) => { if (page.isClosed()) return; await page.waitForTimeout(Math.round((a + Math.random() * (b - a)) * 1000 * PACE * machinePace())).catch(() => {}); await breathe(); };
  const blocks = readJson(BLOCKS, {}); const todayBlocks = isToday(blocks.date) ? blocks.sites || {} : {};
  const writeReaderBlock = (site, reason) => { todayBlocks[site] = reason; writeFileSync(BLOCKS, JSON.stringify({ date: localDay(), sites: todayBlocks }, null, 2)); };
  const siteBlocked = (d) => {
    const name = d.split('.')[0];
    if (todayBlocks[d]) return `reader block today: ${todayBlocks[d]}`;
    for (const f of [`output/${name}-block.json`, `output/board-sweep/${name}-block.json`]) { const b = readJson(f, null); if (b && isToday(b.date)) return `${f}: ${b.reason || 'blocked'}`; }
    return '';
  };

  let reads = 0;
  const counts = {};
  for (const [domain, group] of groups) {
    if (reads >= MAX) break;
    const why = siteBlocked(domain);
    if (why) { console.log(`⏸ ${domain}: skipped (${why})`); group.forEach((o) => mapped.push({ ...o, outcome: `not read: ${why}` })); continue; }
    const l = readJson(lockFile(domain), null);
    if (l && l.pid !== process.pid && lockAlive(l)) { console.log(`⏸ ${domain}: another bot is working on it (${l.cmd}) — skipped this run`); group.forEach((o) => mapped.push({ ...o, outcome: 'not read: site busy (another bot)' })); continue; }
    mkdirSync(LOCKS, { recursive: true });
    const viaSession = SESSION.has(domain);
    const pg = viaSession ? await sessionPage() : page;
    writeFileSync(lockFile(domain), JSON.stringify({ pid: process.pid, started: new Date().toISOString(), cmd: `offer-reader.mjs (${viaSession ? 'session' : 'logged-out'} read of ${domain})` }));
    held.add(lockFile(domain));
    const c = counts[domain] = { read: 0, survivors: 0, out: 0, empty: 0 };
    let emptyStreak = 0, stopSite = '';
    for (const o of group) {
      if (reads >= MAX || c.read >= PER_SITE) { mapped.push({ ...o, outcome: 'pending: run cap — next run' }); continue; }
      if (stopSite) { mapped.push({ ...o, outcome: `pending: ${stopSite}` }); continue; }
      const s1 = urlSafety(o.url);
      if (!s1.ok) { mapped.push({ ...o, outcome: `unsafe link (${s1.reason}) — not opened` }); continue; }
      try { await assertPublicHost(o.url); } catch (e) { mapped.push({ ...o, outcome: `unsafe link (${e.message}) — not opened` }); continue; }
      if (c.read > 0) await nap(4, 9);                                       // page cadence on the SAME site
      reads++; c.read++;
      let res;
      try {
        const resp = await pg.goto(o.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await nap(1.5, 3);                                                    // let it render + reading time
        await pg.mouse.wheel(0, 300 + Math.random() * 600).catch(() => {});
        const finalUrl = pg.url();
        const s2 = urlSafety(finalUrl);
        if (!s2.ok) { mapped.push({ ...o, outcome: `redirected to an unsafe link (${s2.reason})` }); continue; }
        await assertPublicHost(finalUrl);
        const facts = await pg.evaluate(EXTRACT);
        res = assess({ ...facts, status: resp ? resp.status() : 0, finalUrl, site: o.site }, G);
      } catch (e) { mapped.push({ ...o, outcome: `read failed (${String(e.message).split('\n')[0].slice(0, 80)})` }); continue; }
      const stamp = new Date().toISOString();
      const remember = (v, rec = {}) => {
        rdSeen[o.key] = { v, title: rec.title || clean(o.text).slice(0, 120), at: stamp };
      };
      if (res.block) {
        stopSite = `blocked: ${res.block}`;
        writeReaderBlock(domain, res.block);
        console.error(`⛔ READER-BLOCK ${domain}: ${res.block} — this site is not read again today.`);
        mapped.push({ ...o, outcome: `not read: ${stopSite}` }); continue;
      }
      if (res.empty) {
        c.empty++; mapped.push({ ...o, outcome: 'no description on the page (left unseen)', ...res.rec });
        if (++emptyStreak >= 3) { stopSite = '3 pages in a row without a description (soft block or layout change)'; writeReaderBlock(domain, stopSite); console.error(`⚠ READER-EMPTY ${domain}: ${stopSite} — stopped for today.`); }
        continue;
      }
      emptyStreak = 0;
      if (res.out) { c.out++; remember(res.out, res.rec); mapped.push({ ...o, outcome: res.out, ...res.rec }); console.log(`  [${reads}] ${domain} ${res.rec.company || '?'} — ${res.rec.title || o.text || o.url}  → ${res.out}`); }
      else {
        c.survivors++;
        const sv = { key: o.key, site: o.site, url: o.url, source: o.source, emailSubject: o.emailSubject || undefined, combo: o.combo || undefined, ...res.survivor,
          apply: 'manual' };
        survivors.push(sv); remember('survivor', res.survivor);
        mapped.push({ ...o, outcome: 'survivor', title: sv.title, company: sv.company, where: sv.where });
        console.log(`  [${reads}] ${domain} ${sv.company || '?'} — ${sv.title}  [${sv.where}]  → SURVIVOR${sv.regionNote ? ` (${sv.regionNote})` : ''}${sv.integrity !== 'clean' ? ` ⚠ ${sv.integritySummary}` : ''}`);
      }
      writeSeen();
    }
    try { if (readJson(lockFile(domain), {}).pid === process.pid) unlinkSync(lockFile(domain)); } catch {}
    held.delete(lockFile(domain));
    console.log(`=== ${domain}${viaSession ? ' (session)' : ''} === read ${c.read} · survivors ${c.survivors} · out ${c.out} · empty ${c.empty}${stopSite ? ` · stopped: ${stopSite}` : ''}`);
  }
  writeSeen(); writeOut({ counts }); writePending();
  await ctx.close().catch(() => {});
  await sessPage?.close().catch(() => {});
  await browser.close().catch(() => {});
  console.log(`\n=== offer-reader done: ${reads} pages read logged out · ${survivors.length} SURVIVORS (JD excerpt) → ${outF} — LM: final two-way-fit triage (region/language), then merge into data/offers-master.md + metrics.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`offer-reader: ${e.stack || e}`); process.exit(1); });
}
