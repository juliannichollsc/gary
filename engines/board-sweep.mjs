// ============================================================================
// board-sweep.mjs — session-based board mapper (CDP, 0 LLM tokens).
//
// Drives the user's logged-in automation Chrome (:9333) through a board's REMOTE-only search, paginates
// with human-like jittered pacing, and maps every offer {title, company, location, url, …} into a TEMP
// file the LM supervisor later triages against the candidate profile (two-way-fit gate):
//     output/board-sweep/<site>-jobs.json
// Riding the user's own session (cookies, real browser fingerprint) is what keeps us off IP/bot blocks;
// the pacing below keeps the request rate human. Same contract as himalayas-matches / linkedin-scan.
//
// Sites (adapters below): dice · dice-recs · hireline · glassdoor · indeed   (all free — no subscription)
//   + "Más conexiones" (2026-12-17, BETA, map only — skill source-more-boards): wttj · occ · bumeran · laborum · catho ·
//   zonajobs · multitrabajos · chiletrabajos · trabajando · infojobsbr · konzerta · tecoloco (2026-12-18) · ziprecruiter ·
//   infojobs · stepstone · seek · naukri (generic link-board adapters, `⚠ BOARD-BETA` guard); torre · wellfound · magneto →
//   their own engines; tecla · vanhack (`⏸ <SITE>-MANUAL`: app-only listings → open-and-hand-off per their skills, exit 0).
//   indeed (owner order 2026-12-16 — Indeed is not only the Gmail alerts): search WITH the user's session, MULTI-COUNTRY:
//   the user's country site (remote nationwide + their city when they accept on-site/hybrid) + the Indeed site of each
//   big remote market they opted into (`market: true` zones → www/ca/uk…, remote only) — all from the generated config
//   (indeedHost · locations · city · workType) or --hosts. Indeed's own "last N days" filter + the card date; each card is
//   flagged `indeedApply` ("Postúlate rápidamente" → engines/indeed-apply.mjs fills it to review) or external (manual).
//   There is no free public Indeed search API (the Publisher API is closed), so the session IS the robust way.
//   dice-recs = Dice's logged-in "Recommended Jobs" feed (profile-matched, no keywords): every page is mapped,
//   cards older than --max-age days (default 7) are dropped, and each survivor's detail page is opened to
//   read the real "Posted" date (the card shows the UPDATED date) + capture the JD and the apply type.
//   Posted ≤ max-age → fresh. Posted older but Updated ≤ max-age → kept with `refreshed: true` (recruiters
//   re-bump old postings; the LM scores them LOWER). Neither → `stale: true` (kept only so re-runs skip it).
// Usage:
//   node engines/board-sweep.mjs --site dice-recs                     # recommended feed, ≤7 days, JD included
//   node engines/board-sweep.mjs --site dice                          # keywords from config/easyapply-filter.json → titles
//   node engines/board-sweep.mjs --site hireline --kw "React,Node.js" --pages 3
//   node engines/board-sweep.mjs --site glassdoor                     # map only (fromAge filter; JD pages 403 → no --jd)
//   node engines/board-sweep.mjs --site indeed --kw "Full Stack Developer,React" [--hosts co.indeed.com,www.indeed.com] [--jd]
// Flags: --kw "a,b" · --pages N (per keyword, default 3; dice-recs 30) · --jd · --max-views N (default 120)
//        --max-age D (days, sites that expose a date; default 7)
//        indeed: --hosts a,b · --urls <file> (JD read of given offers) · --jd-reserve N (views kept for quick-apply JDs) · --no-markets · --no-rotation
//        --pace X (>=1 slows every wait) · --fresh (drop prior results) · --no-prefilter · --port 9333
//
// ANTI-BLOCK (mandatory — mirrors source-linkedin §1 / indeed-offers):
//   ONE process, ONE tab, SERIAL. Results page 8–15 s · JD 4–9 s · between keywords 45–90 s · ≤120 views/run.
//   On 403/405/423/429, a persistent Cloudflare challenge, or a captcha → STOP, save progress, write
//   output/board-sweep/<site>-block.json → do NOT retry the same day (the engine refuses to).
// SESSION (opt-in per adapter: `needsSession` — today only glassdoor): after the first results page the Conexiones
//   rule (engines/connections.mjs) is applied to the engine's page; logged out → `⏸ <SITE>-LOGIN-NEEDED`, tab closed,
//   exit 6, nothing mapped → the LM asks the user to sign in from Conexiones and re-runs. Never logs in for the user.
// ============================================================================
import { chromium } from 'playwright';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { acquireSiteLock } from './_site-lock.mjs';
import { breathe, machinePace } from './_machine-guard.mjs';
import { CONNECTIONS, verifyPage } from './connections.mjs';

const arg = (f, d) => { const i = process.argv.indexOf(f); return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const SITE = arg('--site', '');
const MAX_AGE = Math.max(0, parseInt(arg('--max-age', '7'), 10));
const FRESH = process.argv.includes('--fresh');
const PREFILTER = !process.argv.includes('--no-prefilter');
const PACE = Math.max(1, parseFloat(arg('--pace', '1')) || 1);
const MAX_VIEWS_ARG = arg('--max-views', '');
const PORT = arg('--port', process.env.CDP_PORT || '9333');

const enc = encodeURIComponent;

// Dice job cards (search + recommended share the markup). Runs IN the page.
const diceExtract = () => [...document.querySelectorAll('[data-testid="job-card"]')].map((card) => {
  const a = card.querySelector('a[data-testid="job-search-job-detail-link"]') || card.querySelector('a[href*="/job-detail/"]');
  if (!a) return null;
  const ls = (card.innerText || '').split('\n').map((x) => x.trim()).filter(Boolean);
  // Search cards: one "Remote • 9d ago" line. Recommended cards: "Remote" / "•" / "4d ago" on separate lines.
  // Either way that date is the UPDATED date, not the posting date.
  const mi = ls.findIndex((x) => x.includes('•'));
  let location = '', posted = '', after = mi + 1;
  if (mi >= 0 && ls[mi] === '•') { location = ls[mi - 1] || ''; posted = ls[mi + 1] || ''; after = mi + 2; }
  else if (mi >= 0) { [location = '', posted = ''] = ls[mi].split('•').map((x) => x.trim()); }
  const applyType = ls.find((x) => /^(easy apply|apply now)$/i.test(x)) || '';
  return { url: a.href.split('?')[0], title: (a.innerText || '').trim(), company: ls[0] === applyType ? '' : ls[0] || '',
    location, posted, applyType, employment: ls[after] || '', salary: ls[after + 1] || '' };
}).filter(Boolean);
// "Today" / "Yesterday" / "4d ago" / "2w ago" / "1mo ago" → days (null = unknown → keep).
const diceCardAge = (t) => {
  const s = (t || '').toLowerCase();
  if (/today|just now|\bh(ours?)? ago/.test(s)) return 0;
  if (/yesterday/.test(s)) return 1;
  const m = s.match(/(\d+)\+?\s*(d|w|mo)/);
  return m ? Number(m[1]) * ({ d: 1, w: 7, mo: 30 })[m[2]] : null;
};
// Detail page: "Posted 17 days ago • Updated 3 hours ago" (also "today", "30+ days ago") → days, per label.
const diceDetailDays = (label) => (text) => {
  const m = (text || '').match(new RegExp(`${label}\\s+(today|(\\d+)\\+?\\s*(minute|hour|day|week|month)s?\\s+ago)`, 'i'));
  if (!m) return null;
  if (/today/i.test(m[1]) || /minute|hour/i.test(m[3] || '')) return 0;
  return Number(m[2]) * ({ day: 1, week: 7, month: 30 })[m[3].toLowerCase()];
};
const dicePostedDays = diceDetailDays('Posted');
const diceUpdatedDays = diceDetailDays('Updated');

// ── Site adapters ────────────────────────────────────────────────────────────────────────────────────────
// searchUrl(kw, page) → REMOTE-only results URL. `loadMore` adapters paginate in-page (click) instead.
// extract() runs IN the page and returns raw cards; keep selectors stable-attribute-first.
const SITES = {
  dice: {
    feedHash: true,                            // page 1 identical to last run → deeper pages skipped (2026-12-17)
    host: 'dice.com',
    searchUrl: (kw, p) => `https://www.dice.com/jobs?q=${enc(kw)}&filters.workplaceTypes=Remote&page=${p}`,
    extract: diceExtract,
    cardAge: diceCardAge,
    postedDays: dicePostedDays,
    updatedDays: diceUpdatedDays,
    jdSel: ['[class*="jobDescription"]', '[data-testid="jobDescriptionHtml"]', 'main'],
  },

  'dice-recs': {
    feedHash: true,                            // page 1 identical to last run → deeper pages skipped (2026-12-17)
    host: 'dice.com',
    blockKey: 'dice',          // same account as `dice` → one shared same-day block
    noKeywords: true,          // the feed is matched to the user's Dice profile
    alwaysJd: true,            // detail visit is required to confirm the real "Posted" date
    defaultPages: 30,
    searchUrl: (_, p) => `https://www.dice.com/recommended-jobs?page=${p}`,
    extract: diceExtract,
    cardAge: diceCardAge,
    postedDays: dicePostedDays,
    updatedDays: diceUpdatedDays,
    jdSel: ['[class*="jobDescription"]', '[data-testid="jobDescriptionHtml"]', 'main'],
  },

  hireline: {
    feedHash: true,                            // page 1 identical to last run → deeper pages skipped (2026-12-17)
    host: 'hireline.io',
    // /remoto/empleos = remote-only listing. Filters (site params): k = keyword · l = latam | remoto-mx | remoto-co
    // · jk = job kind (2 full-time, 6 freelance, 3/4/5 grad/intern; empty = all) · jd = posted (1 = 2 weeks — the
    // shortest; the card's "Hace N días" trims it to --max-age). The remote LATAM feed is small, so with no --kw the
    // whole listing is mapped and the LM triages it. --hl-l / --hl-jk / --hl-jd come from the user's preferences.
    noKeywords: !arg('--kw', ''),
    searchUrl: (kw, p) => `https://hireline.io/remoto/empleos?k=${kw.startsWith('(') ? '' : enc(kw)}`
      + `&l=${enc(arg('--hl-l', 'latam'))}&jk=${enc(arg('--hl-jk', ''))}&sal=&jd=${enc(arg('--hl-jd', '1'))}&page=${p}`,
    cardAge: (t) => {                                   // "Hoy." · "Ayer." · "Hace 4 días." · "Hace más de 30 días."
      const s = (t || '').toLowerCase();
      if (/hoy/.test(s)) return 0;
      if (/ayer/.test(s)) return 1;
      const m = s.match(/(\d+)\s*(d[ií]a|semana|mes)/);
      return m ? Number(m[1]) * ({ d: 1, s: 7, m: 30 })[m[2][0]] : null;
    },
    extract: () => [...document.querySelectorAll('a.hl-vacancy-card')].map((a) => {
      const ls = (a.innerText || '').split('\n').map((x) => x.trim()).filter(Boolean);
      // ["Hoy.", "<Title> en <Company>", "<salary>", "Remoto: LATAM", "<type>"]
      const head = ls[1] || '';
      const cut = head.lastIndexOf(' en ');
      return { url: a.href.split('?')[0], title: cut > 0 ? head.slice(0, cut) : head, company: cut > 0 ? head.slice(cut + 4) : '',
        location: ls.find((x) => /^remoto/i.test(x)) || 'Remoto', posted: ls[0] || '', salary: ls[2] || '' };
    }),
    jdSel: ['.vacancy-description', '[class*="description"]', 'main'],
  },

  glassdoor: {
    feedHash: true,                            // page 1 identical to last run → deeper pages skipped (2026-12-17)
    host: 'glassdoor.com',
    // IS11047 = Glassdoor's "Remote" location; KO = keyword char range inside the slug ("remote-" is 0..6).
    // fromAge = the site's own "Date posted" filter (1/3/7/14/30 days). Since 2026-11 the cards no longer print
    // the job age (no [data-test="job-age"]), so this server-side filter IS the recency gate: rows are stamped
    // `dateFilter: "≤Nd (Glassdoor)"` instead of a per-card date.
    searchUrl: (kw) => {
      const slug = kw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const age = [1, 3, 7, 14, 30].find((d) => d >= MAX_AGE);
      return `https://www.glassdoor.com/Job/remote-${slug}-jobs-SRCH_IL.0,6_IS11047_KO7,${7 + slug.length}.htm${age ? `?fromAge=${age}` : ''}`;
    },
    dateFilter: () => { const age = [1, 3, 7, 14, 30].find((d) => d >= MAX_AGE); return age ? `≤${age}d (Glassdoor)` : ''; },
    // Opening /job-listing/ pages = HTTP 403 hard block (2026-11-06) → Glassdoor is MAP ONLY: --jd is ignored.
    noJd: 'job pages answer 403 to automation (2026-11-06 block) — map only, the user opens each JD',
    needsSession: 'Glassdoor',   // logged out the search is walled by sign-up modals → ask the user to sign in first
    loadMore: '[data-test="load-more"]',
    extract: () => [...document.querySelectorAll('li[data-test="jobListing"]')].map((li) => {
      const t = li.querySelector('[data-test="job-title"]');
      if (!t) return null;
      const wrap = li.querySelector('[data-test="job-card-wrapper"]');
      return { url: t.href.split('&')[0], title: (t.innerText || '').trim(),
        company: ((wrap?.innerText || '').split('\n')[0] || '').trim(),
        location: (li.querySelector('[data-test="emp-location"]')?.innerText || '').trim(),
        posted: (li.querySelector('[data-test="job-age"]')?.innerText || '').trim(),
        salary: (li.querySelector('[data-test="detailSalary"]')?.innerText || '').trim(),
        snippet: (li.querySelector('[data-test="descSnippet"]')?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300) };
    }).filter(Boolean),
    jdSel: ['[class*="JobDetails_jobDescription"]', '[data-test="jobDescriptionContent"]', 'main'],
  },
};

// ── Indeed: country sites from the user's config (candidate-agnostic table of Indeed's public subdomains) ──────
const INDEED_SUB = { colombia: 'co', mexico: 'mx', 'méxico': 'mx', argentina: 'ar', chile: 'cl', peru: 'pe', 'perú': 'pe', ecuador: 'ec',
  venezuela: 've', uruguay: 'uy', panama: 'pa', 'panamá': 'pa', 'costa rica': 'cr', brazil: 'br', brasil: 'br', 'united states': 'www',
  canada: 'ca', 'united kingdom': 'uk', spain: 'es', 'españa': 'es', germany: 'de', france: 'fr', netherlands: 'nl', italy: 'it',
  ireland: 'ie', portugal: 'pt', australia: 'au', india: 'in' };
const indeedHostOf = (place) => { const sub = INDEED_SUB[String(place || '').trim().toLowerCase()]; return sub ? `${sub}.indeed.com` : ''; };
// A REGION has no single Indeed site → its main country sites, searched for REMOTE cards only (owner order 2026-12-16:
// "as many offers as possible, with anti-block"). The region-lock in the LM triage drops country-locked remotes.
const INDEED_REGION = { 'latin america': ['mx', 'ar', 'cl', 'pe'], latam: ['mx', 'ar', 'cl', 'pe'], americas: ['mx', 'ar', 'cl', 'pe'],
  'european union': ['es', 'de', 'nl', 'ie'], europe: ['es', 'de', 'nl', 'ie'] };
const indeedHostsOf = (place) => { const k = String(place || '').trim().toLowerCase(); return INDEED_REGION[k] ? INDEED_REGION[k].map((x) => `${x}.indeed.com`) : [indeedHostOf(k)].filter(Boolean); };
const ENGLISH_SITES = /^(www|uk|ca|au|ie|in)\./;
// ROTATION + DAILY BUDGET (Indeed only): every run spends ≤ defaultMaxViews (30) and the day ≤ dailyViews (60, all
// Indeed board-sweep runs together); the title × site searches run longest ago go first (never-run first, residence site
// before regions before markets on ties), so the whole map is covered over several days without ever bursting.
const INDEED_ROT = 'output/board-sweep/indeed-rotation.json';
const INDEED_BUDGET = 'output/board-sweep/indeed-budget.json';
const readJ = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const localDay = () => new Date().toLocaleDateString('sv');
const INDEED_Q = new Map();   // keyword label → { title, host, l, remote }
SITES.indeed = {
  host: 'indeed.com',
  sharedBlock: 'output/indeed-block.json',   // same account + same day as indeed-apply.mjs: a block stops BOTH
  needsSession: 'Indeed',                    // logged out → ⏸ INDEED-LOGIN-NEEDED (the user signs in from Conexiones)
  defaultPages: 2,
  acceptUrls: true,                          // --urls <file>: read given viewjob URLs (e.g. Gmail alerts) WITH the session
  // title × country site: the residence site country-wide (cards kept if remote OR in the user's city when on-site/hybrid is
  // accepted) + each market site with l=Remote (cards kept only if remote). NO `sc=0kf:attr(DSQF7)` remote facet — it
  // emptied valid searches (indeed-offers skill) — the card text decides.
  defaultMaxViews: 30,                       // Indeed is the most aggressive board: tiny per-run budget (results pages + JDs)
  challengeRe: /verifica que eres humano|security check|additional verification required|confirma que eres humano/i,
  dailyViews: 60,
  jdOnlyQuickApply: true,                    // --jd reads only "Postúlate rápidamente" cards (+ --urls); the rest = card-only rows
  expandKeywords: (titles, cfg) => {
    const real = (v) => v && !String(v).includes('{{');
    const locs = (cfg.locations || []).filter((l) => real(l.loc));
    // titles: --kw, else the CV titles ranked by LinkedIn's measured traffic (output/linkedin-title-stats.json), top N
    // (`indeedTopTitles` / `linkedinTopTitles`, default 4) — the titles that actually carry offers.
    if (!arg('--kw', '')) {
      const st = readJ('output/linkedin-title-stats.json', {});
      const tr = (t) => (st[t] ? Math.max(...Object.values(st[t]).map((x) => x.results || 0)) : -1);
      const top = Number(cfg.indeedTopTitles || cfg.linkedinTopTitles) || 4;
      titles = [...titles].sort((a, b) => tr(b) - tr(a)).slice(0, top);
    }
    const hostsArg = arg('--hosts', '') ? arg('--hosts', '').split(',').map((h) => h.trim()).filter(Boolean) : null;
    const home = hostsArg ? '' : (real(cfg.indeedHost) ? cfg.indeedHost : locs.filter((l) => !l.market).map((l) => indeedHostOf(l.loc)).find(Boolean) || '');
    // tier 1 = residence · 2 = the user's region(s) · 3 = opted-in markets
    const sites = new Map();
    if (hostsArg) hostsArg.forEach((h) => sites.set(h, 3));
    else {
      for (const l of locs.filter((x) => !x.market)) for (const h of indeedHostsOf(l.loc)) if (h !== home && !sites.has(h)) sites.set(h, 2);
      // --no-markets (channel advisor "local-only", 2026-12-17): US/CA/UK/EU remotes were region-locked for the user
      if (!process.argv.includes('--no-markets')) for (const l of locs.filter((x) => x.market)) for (const h of indeedHostsOf(l.loc)) if (h !== home && !sites.has(h)) sites.set(h, 3);
    }
    const unmapped = locs.filter((l) => !indeedHostsOf(l.loc).length && !/^(worldwide|anywhere|global)$/i.test(l.loc) && !l.geo
      && String(l.loc).toLowerCase() !== String(cfg.city || '').toLowerCase()).map((l) => l.loc);   // the city rides the residence site
    if (unmapped.length) console.log(`indeed: no Indeed site for ${unmapped.join(', ')} — pass --hosts if the user wants it.`);
    if (!home && !sites.size) { console.error('⛔ INDEED-HOSTS missing: set `indeedHost` (the user\'s Indeed country site) in config/easyapply-filter.json or pass --hosts.'); process.exit(2); }
    const wt = String(cfg.workType || '2');
    const city = real(cfg.city) && /[13]/.test(wt) ? String(cfg.city) : '';
    const all = [];
    for (const title of titles) {
      if (home) { const k = `${title} @ ${home}`; INDEED_Q.set(k, { title, host: home, l: '', remoteOnly: !/[13]/.test(wt), city, tier: 1, pages: PAGES }); all.push(k); }
      for (const [h, tier] of sites) { const k = `${title} @ ${h} (remote)`; INDEED_Q.set(k, { title, host: h, l: ENGLISH_SITES.test(h) ? 'Remote' : '', remoteOnly: true, city: '', tier, pages: 1 }); all.push(k); }
    }
    if (process.env.GARY_INDEED_FIXTURE || process.argv.includes('--no-rotation')) return all;
    const last = readJ(INDEED_ROT, {});
    const plan = all.slice().sort((a, b) => (last[a] || '').localeCompare(last[b] || '') || INDEED_Q.get(a).tier - INDEED_Q.get(b).tier);
    const used = readJ(INDEED_BUDGET, {}); const usedToday = used.date === localDay() ? used.views || 0 : 0;
    const left = Math.max(0, Math.min(SITES.indeed.dailyViews - usedToday, MAX_VIEWS));
    // 2026-12-17 (owner: "no gastar vistas en lo que no sirve"): with --jd, part of the run's views is RESERVED for the JDs
    // of "Postúlate rápidamente" cards (the auto-apply candidates) — 12-16: 25 searches ate all 30 views → 0 JDs. Other
    // cards stay mapped from the card. --jd-reserve N (default ⅔ of the run, ≤20).
    const reserve = WANT_JD ? Math.min(left - 1, Math.max(0, parseInt(arg('--jd-reserve', String(Math.min(20, Math.round(left * 2 / 3)))), 10) || 0)) : 0;
    let cost = 0; const pick = [];
    for (const k of plan) { const c = INDEED_Q.get(k).pages; if (cost + c > left - reserve) continue; cost += c; pick.push(k); }
    const covered = Object.keys(last).filter((k) => all.includes(k)).length;
    console.log(`indeed plan: ${titles.length} titles × ${(home ? 1 : 0) + sites.size} sites = ${all.length} searches (${covered} run before) · today's views ${usedToday}/${SITES.indeed.dailyViews} · this run ${pick.length} searches ≤${left - reserve} views${reserve ? ` + ${reserve} reserved for quick-apply JDs` : ''} (least-recently-run first; the rest rotates to the next run/day)`);
    MAX_VIEWS = Math.max(1, left);                         // the run can't exceed what is left of today's budget (incl. --jd)
    if (!pick.length) { console.error(`⏸ INDEED-DAILY-BUDGET: ${SITES.indeed.dailyViews} Indeed views used today — resume tomorrow.`); process.exit(0); }
    return pick;
  },
  pagesFor: (kw) => INDEED_Q.get(kw)?.pages,
  markRun: (kw) => { const r = readJ(INDEED_ROT, {}); r[kw] = new Date().toISOString(); writeFileSync(INDEED_ROT, JSON.stringify(r, null, 2)); },
  spend: (n) => { const b = readJ(INDEED_BUDGET, {}); const v = (b.date === localDay() ? b.views || 0 : 0) + n; writeFileSync(INDEED_BUDGET, JSON.stringify({ date: localDay(), views: v }, null, 2)); },
  // card gate (0 requests): modality from the card's location text
  cardKeep: (c, kw) => {
    const q = INDEED_Q.get(kw) || { remoteOnly: false, city: '' };
    const loc = `${c.location || ''} ${c.title || ''}`;
    if (/\b(remote|remoto|teletrabajo|trabajo desde casa|home office|work from home)\b/i.test(loc)) return null;
    const fold = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!q.remoteOnly && q.city && fold(loc).includes(fold(q.city))) return null;
    return q.remoteOnly ? 'not remote (card)' : `not remote and not in ${q.city || 'the user\'s city'} (card)`;
  },
  searchUrl: (kw, p) => {
    if (process.env.GARY_INDEED_FIXTURE) return process.env.GARY_INDEED_FIXTURE;   // offline regression only
    const q = INDEED_Q.get(kw);
    const age = [1, 3, 7, 14].find((d) => d >= MAX_AGE) || 14;
    return `https://${q.host}/jobs?q=${enc(q.title)}&l=${enc(q.l)}&fromage=${age}&start=${(p - 1) * 10}`;
  },
  cardAge: (t) => {                                    // "Posted 3 days ago" · "Publicado hace 30+ días" · "Hoy" · "Just posted"
    const s = (t || '').toLowerCase();
    if (/active|activ[oa]/.test(s)) return null;       // "EmployerActive 3 days ago" = the employer's activity, not the posting
    if (/just posted|today|hoy|reci[eé]n|hace (unos )?(minutos|horas)|\bhours? ago/.test(s)) return 0;
    if (/yesterday|ayer/.test(s)) return 1;
    const m = s.match(/(\d+)\+?\s*(day|d[ií]a|week|semana|month|mes)/);
    return m ? Number(m[1]) * (/^(week|semana)/.test(m[2]) ? 7 : /^(month|mes)/.test(m[2]) ? 30 : 1) : null;
  },
  // 2026-12-17: Indeed's results pages carry DECOY cards — a copy of a nearby real card (same title/company) with
  // a made-up job id (890abcdef0123456, a1b2c3d4e5f67890, 0f1e2d3c4b5a6978…) that opens "No podemos encontrar esta
  // página". Opening them is a bot signal and burns views → hidden cards and synthetic ids are never mapped.
  extract: () => {
    const synthetic = (jk) => {                          // runs of ±1 hex steps (stride 1 or 2) never happen in a real id
      const h = '0123456789abcdef', v = [...String(jk).toLowerCase()].map((c) => h.indexOf(c));
      if (v.length < 12 || v.includes(-1)) return v.includes(-1);
      return [1, 2].some((s) => { let n = 0, k = 0; for (let i = 0; i + s < v.length; i++, k++) if (((v[i + s] - v[i] + 16) % 16 === 1) || ((v[i] - v[i + s] + 16) % 16 === 1)) n++; return n / k >= 0.7; });
    };
    const shown = (el) => {
      if (el.closest('[aria-hidden="true"], [hidden]')) return false;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2;
    };
    const out = [], seen = new Set();
    for (const card of document.querySelectorAll('div.job_seen_beacon, div.cardOutline, [data-testid="slider_item"]')) {
      const a = card.querySelector('a[data-jk]') || card.querySelector('h2 a[href*="jk="], a.jcs-JobTitle');
      const jk = a?.getAttribute('data-jk') || (a?.href.match(/[?&](?:jk|vjk)=([0-9a-f]+)/i) || [])[1];
      if (!jk || seen.has(jk)) continue;
      seen.add(jk);
      if (!shown(card) || !shown(a) || synthetic(jk)) continue;   // decoy → never mapped, never opened
      const txt = (sel) => (card.querySelector(sel)?.innerText || '').replace(/\s+/g, ' ').trim();
      const all = card.innerText || '';
      out.push({ url: `${location.origin}/viewjob?jk=${jk}`, jk,
        title: card.querySelector('h2.jobTitle span[title]')?.getAttribute('title') || (a.innerText || '').trim(),
        company: txt('[data-testid="company-name"]'), location: txt('[data-testid="text-location"]'),
        posted: txt('[data-testid="myJobsStateDate"], span.date'),
        salary: txt('[data-testid="attribute_snippet_testid"], .salary-snippet-container'),
        indeedApply: !!card.querySelector('[data-testid="indeedApply"], .iaLabel') || /easily apply|post[uú]late r[aá]pidamente|postulaci[oó]n r[aá]pida|solicitud (r[aá]pida|sencilla)|candidature simplifi[eé]e|schnellbewerbung/i.test(all) });
    }
    return out;
  },
  jdSel: ['#jobDescriptionText', '[data-testid="jobsearch-JobComponent-description"]', '[id*="jobDescription" i]', '[class*="jobDescription" i]'],
  // 2026-12-17 (live): the JD hydrates AFTER settle() → 24/24 real viewjob pages read "description not found". Wait
  // for it; if no selector matches, take the block under the "Descripción completa del empleo" heading.
  jdWait: '#jobDescriptionText, [data-testid="jobsearch-JobComponent-description"], [id*="jobDescription" i]',
  jdHeadingRe: '^(descripci[oó]n completa del empleo|full job description|job description|descripci[oó]n del empleo|description (compl[eè]te )?du poste|vollst[aä]ndige stellenbeschreibung|volledige vacaturetekst)$',
  goneRe: /no podemos encontrar esta p[aá]gina|we can.?t find (this|that) page|this job has expired|este empleo (ha expirado|ya no est[aá] disponible)|this job is no longer available|esta oferta de empleo ha (expirado|caducado)|nous ne trouvons pas cette page|diese seite (konnten|k[oö]nnen) wir nicht finden/i,
  synthetic: (jk) => {                                 // same rule as extract() — for ids given by --urls / older files
    const h = '0123456789abcdef', v = [...String(jk).toLowerCase()].map((c) => h.indexOf(c));
    if (v.length < 12 || v.includes(-1)) return v.includes(-1);
    return [1, 2].some((s) => { let n = 0, k = 0; for (let i = 0; i + s < v.length; i++, k++) if (((v[i + s] - v[i] + 16) % 16 === 1) || ((v[i] - v[i + s] + 16) % 16 === 1)) n++; return n / k >= 0.7; });
  },
};

// ── MORE-BOARDS BEGIN (2026-12-17) ─────────────────────────────────────────────────────────────────────────────────
// Generic LINK-BOARD helper — OPT-IN, used ONLY by the "Más conexiones" link-board adapters below (never by dice / dice-recs /
// hireline / glassdoor / indeed). A board = searchUrl(kw, page) (its public search URL; the site's remote filter where it
// has one, else the CARD text decides like the Indeed cardKeep) + jobHref (RegExp of its job-detail URLs). Extraction =
// the VISIBLE anchors whose href matches jobHref (hidden ones skipped, deduped by URL); title = the anchor text or the
// nearest heading inside its card (the largest ancestor ≤600 chars that holds no OTHER offer link); company / location /
// posted / salary = short text lines of that card. Every adapter is `beta: true` — URL patterns are "pattern unverified
// live (2026-12-17)": page 1 with 0 cards → `⚠ BOARD-BETA` and that site stops (no more pages/keywords). Map only
// (apply: manual). Mapping a site after the user's first login (≤3 views): skill `source-more-boards`.
// SELF-CONTAINED on purpose (it only reads MAX_AGE + CFG of the engine): engines/more-boards.test.mjs evaluates it offline.
function linkBoardExtract(cfg) {                     // runs IN the page — no closures over Node code
  const re = new RegExp(cfg.href, cfg.flags);
  const keep = cfg.keepParams || [];
  const norm = (href) => {
    try {
      const u = new URL(href, document.baseURI);
      if (!/^https?:$/.test(u.protocol)) return '';
      const q = keep.filter((k) => u.searchParams.has(k)).map((k) => `${k}=${encodeURIComponent(u.searchParams.get(k))}`).join('&');
      return `${u.origin}${u.pathname}${q ? `?${q}` : ''}`;
    } catch { return ''; }
  };
  const shown = (el) => {                            // hidden / off-screen / transparent anchors are never mapped
    if (el.closest('[aria-hidden="true"], [hidden]')) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2;
  };
  const text = (el) => String((el && (el.innerText || el.textContent)) || '').trim();
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const GENERIC = /^(ver( la)? oferta|ver m[aá]s|ver vaga|apply( now)?|easy apply|view( job)?|details?|more|see more|mehr( erfahren)?|postular(me|se)?|aplicar|candidatar-se|save|guardar)$/i;
  const okTitle = (t) => t && t.length >= 3 && t.length <= 160 && !GENERIC.test(t);
  const byUrl = new Map();
  for (const a of document.querySelectorAll('a[href]')) {
    const url = norm(a.href);
    if (!url || !re.test(url) || !shown(a)) continue;
    if (!byUrl.has(url)) byUrl.set(url, []);
    byUrl.get(url).push(a);
  }
  const otherOffer = (box, url) => [...box.querySelectorAll('a[href]')].some((b) => { const u = norm(b.href); return u && u !== url && re.test(u); });
  const cardOf = (a, url) => {
    let box = a;
    for (let el = a.parentElement; el && el !== document.body; el = el.parentElement) {
      if (text(el).length > 600 || otherOffer(el, url)) break;
      box = el;
    }
    return box;
  };
  const DATE = /(\bago\b|\btoday\b|\byesterday\b|just posted|\bhoy\b|\bayer\b|\bhace\s|publicad[oa]|\bheute\b|\bgestern\b|\bvor\s+\d|\bhoje\b|\bontem\b|\bh[aá]\s+\d|\bposted\b|^\d+\+?\s*(d|h|w|days?|d[ií]as?|dias?|tagen?)$)/i;
  const SALARY = /(\$|€|£|₹|R\$|\b(USD|EUR|MXN|CLP|ARS|BRL|COP|INR|AUD|LPA)\b|salar|sueldo|gehalt|lakh|per (hour|year|month|annum)|\/\s?(h|hr|hora|mes|month|año|year|yr)\b)/i;
  const LOCKW = /(remot|home ?office|teletrabajo|teletrabalho|h[ií]brid|hybrid|presencial|on-?site|anywhere|worldwide|work from home|mobiles arbeiten)/i;
  const PLACE = /^[\p{Lu}][\p{L}.' -]+,\s*[\p{Lu}][\p{L}.' -]+$/u;   // "City, Region"
  const out = [];
  for (const [url, as] of byUrl) {
    const card = as.map((a) => cardOf(a, url)).sort((x, y) => text(y).length - text(x).length)[0];   // richest card of the copies
    const single = as.map(text).filter((t) => !t.includes('\n')).map(clean).filter(okTitle).sort((x, y) => y.length - x.length)[0];
    const head = [...card.querySelectorAll('h1, h2, h3, h4, h5, [role="heading"]')].map((h) => clean(text(h))).find(okTitle);
    const attr = as.map((a) => clean(a.getAttribute('title') || a.getAttribute('aria-label'))).find(okTitle);
    const first = clean(text(as[0]).split('\n').map(clean).find(okTitle) || '');
    const title = single || head || attr || first;
    if (!title) continue;
    // card lines = visible LEAF elements first (inline <span>s share one innerText line), then the innerText lines
    const leaves = [...card.querySelectorAll('*')].filter((e) => !e.children.length && shown(e)).map((e) => clean(text(e)));
    const ls = [...new Set([...leaves, ...text(card).split('\n').map(clean)])].filter((l) => l && l.length <= 80 && l !== title && !GENERIC.test(l));
    const posted = ls.find((l) => DATE.test(l)) || '';
    const salary = ls.find((l) => l !== posted && SALARY.test(l)) || '';
    const location = ls.find((l) => l !== posted && l !== salary && (LOCKW.test(l) || PLACE.test(l))) || '';
    const company = ls.find((l) => ![posted, salary, location].includes(l) && l.length >= 2 && !/^[\d\s.,+%-]+$/.test(l)) || '';
    out.push({ url, title, company, location, posted, salary, snippet: clean(text(card)).slice(0, 300) });
  }
  return out;
}
// "Today" · "3 days ago" · "hace 2 días" · "vor 3 Tagen" · "há 5 dias" · "2w" · "30+ days ago" → days (null = unknown → kept)
function linkCardAge(t) {
  const s = String(t || '').toLowerCase();
  if (!s) return null;
  if (/just posted|today|\bhoy\b|heute|\bhoje\b|aujourd|reci[eé]n|\bnew\b|\bnuev[oa]\b|\d+\s*(min|minutes?|minutos?|hours?|horas?|hrs?|h|stunden?)\b/.test(s)) return 0;
  if (/yesterday|\bayer\b|gestern|ontem/.test(s)) return 1;
  const m = s.match(/(\d+)\+?\s*(d\b|days?|d[ií]as?|tagen?|tage|w\b|weeks?|semanas?|wochen?|mo\b|months?|meses|mes\b|monaten?|monat)/);
  if (!m) return null;
  return Number(m[1]) * (/^(w|week|semana|woche)/.test(m[2]) ? 7 : /^(mo|month|mes|monat)/.test(m[2]) ? 30 : 1);
}
// Card gate for boards WITHOUT a remote filter (0 requests): remote on the card, or in the user's city when they accept
// on-site/hybrid (workType 1/3 + city from the generated config — never hardcoded).
const LB_REMOTE = /\b(remote|remoto|remota|home ?office|homeoffice|teletrabajo|teletrabalho|trabajo desde casa|work from home|wfh|anywhere|mobiles arbeiten)/i;
function linkCardKeep(c, cfg = {}) {
  const txt = `${c.title || ''} ${c.location || ''} ${c.snippet || ''}`;
  if (LB_REMOTE.test(txt)) return null;
  const real = (v) => v && !String(v).includes('{{');
  const fold = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const local = /[13]/.test(String(cfg.workType || '2')) && real(cfg.city);
  if (local && fold(txt).includes(fold(cfg.city))) return null;
  return local ? `not remote and not in ${cfg.city} (card)` : 'not remote (card)';
}
const lbSlug = (kw) => String(kw).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const lbAge = (opts) => opts.find((d) => d >= MAX_AGE) || opts[opts.length - 1];
const lbE = encodeURIComponent;
function linkBoard({ host, session, searchUrl, jobHref, remoteFilter = false, keepParams = [], defaultPages, jdSel }) {
  return {
    beta: true,                                       // pattern unverified live (2026-12-17) → BOARD-BETA guard
    host, needsSession: session, searchUrl, jobHref, remoteFilter,
    ...(defaultPages ? { defaultPages } : {}),
    extract: `(${linkBoardExtract.toString()})(${JSON.stringify({ href: jobHref.source, flags: jobHref.flags, keepParams })})`,
    cardAge: linkCardAge,
    ...(remoteFilter ? {} : { cardKeep: (c) => linkCardKeep(c, CFG) }),
    jdSel: jdSel || ['[class*="description" i]', '[id*="description" i]', '[class*="jobad" i]', 'article', 'main'],
  };
}
// Listings behind an app / profile-matched feed (no URL search contract) → login check only, the user opens it.
const manualBoard = (host, session, skill) => ({ beta: true, host, needsSession: session, manual: `open-and-hand-off per its skill (${skill})` });
// Jobint engine (Bumeran · Laborum · ZonaJobs · Konzerta · Multitrabajos — all five are adapters): /empleos-busqueda-<kw>.html · detail /empleos/<slug>-<id>.html
const jobintBoard = (domain, session) => linkBoard({ host: domain, session,
  searchUrl: (kw, p) => `https://www.${domain}/empleos-busqueda-${lbSlug(kw)}.html${p > 1 ? `?page=${p}` : ''}`,
  jobHref: new RegExp(`^https://www\\.${domain.replace(/\./g, '\\.')}/empleos/[^/?#]+-\\d{6,}\\.html`, 'i') });

// One adapter per site — key = --site, `needsSession` = its Conexiones name. ALL patterns unverified live (2026-12-17).
const MORE_BOARDS = {
  // GLOBAL / REMOTE
  // Torre = Flutter canvas app (no DOM) and robots.txt disallows /search?q= → its own engine reads the user's "best for me"
  // feed passively: node engines/torre-jobs.mjs (live-mapped 2026-12-17).
  torre: { ...manualBoard('torre.ai', 'Torre', 'source-more-boards'), manual: 'mapped by its own engine — run `node engines/torre-jobs.mjs`' },
  // Wellfound: live-mapped 2026-12-17 → its own engine reads the user's SAVED SEARCH on /jobs (robots disallows /*?role=*).
  wellfound: { ...manualBoard('wellfound.com', 'Wellfound', 'source-more-boards'), manual: 'mapped by its own engine — run `node engines/wellfound-jobs.mjs`' },
  wttj: linkBoard({ host: 'welcometothejungle.com', session: 'Welcome to the Jungle', remoteFilter: true,
    searchUrl: (kw, p) => `https://www.welcometothejungle.com/en/jobs?query=${lbE(kw)}&refinementList%5Bremote%5D%5B%5D=fulltime&page=${p}`,
    jobHref: /^https:\/\/www\.welcometothejungle\.com\/[a-z]{2}\/companies\/[^/?#]+\/jobs\/[^/?#]+/i }),
  tecla: manualBoard('tecla.io', 'Tecla', 'tecla-offers'),
  vanhack: manualBoard('vanhack.com', 'VanHack', 'vanhack-offers'),
  // LATIN AMERICA
  occ: linkBoard({ host: 'occ.com.mx', session: 'OCC Mundial', remoteFilter: true,
    searchUrl: (kw, p) => `https://www.occ.com.mx/empleos/de-${lbSlug(kw)}/tipo-home-office-remoto/${p > 1 ? `?page=${p}` : ''}`,
    jobHref: /^https:\/\/www\.occ\.com\.mx\/empleo\/oferta\/\d{6,}/i }),
  bumeran: jobintBoard('bumeran.com.ar', 'Bumeran'),
  laborum: jobintBoard('laborum.cl', 'Laborum'),
  catho: linkBoard({ host: 'catho.com.br', session: 'Catho',
    searchUrl: (kw, p) => `https://www.catho.com.br/vagas/${lbSlug(kw)}/${p > 1 ? `?page=${p}` : ''}`,
    jobHref: /^https:\/\/www\.catho\.com\.br\/vagas\/[^/?#]+\/\d{5,}/i }),
  // Magneto: live-mapped 2026-12-18 → its own engine (path search /co/trabajos/buscar/<slug> + the JSON its app fetches;
  // robots.txt forbids `?q=`, so the old /co/empleos?q= adapter was retired).
  magneto: { ...manualBoard('magneto365.com', 'Magneto', 'source-more-boards'), manual: 'mapped by its own engine — run `node engines/magneto-jobs.mjs`' },
  // 2026-12-18 — Similarweb "Jobs and Employment" top-5 per country (Nov 2026). Patterns checked on the public pages
  // (1 request each) where the site renders server-side; Jobint ones are JS apps → unverified until their first live run.
  zonajobs: jobintBoard('zonajobs.com.ar', 'ZonaJobs'),
  multitrabajos: jobintBoard('multitrabajos.com', 'Multitrabajos'),
  chiletrabajos: linkBoard({ host: 'chiletrabajos.cl', session: 'Chiletrabajos', defaultPages: 1,
    searchUrl: (kw) => `https://www.chiletrabajos.cl/encuentra-un-empleo?2=${lbE(kw)}&action=search`,
    jobHref: /^https:\/\/www\.chiletrabajos\.cl\/trabajo\/[^/?#]+-\d{6,}$/i }),
  trabajando: linkBoard({ host: 'trabajando.cl', session: 'Trabajando', defaultPages: 1,
    searchUrl: (kw) => `https://www.trabajando.cl/trabajo-empleo/${lbSlug(kw)}`,
    jobHref: /^https:\/\/www\.trabajando\.cl\/trabajo\/\d{6,}-[^/?#]+/i }),
  infojobsbr: linkBoard({ host: 'infojobs.com.br', session: 'InfoJobs Brasil', defaultPages: 1,
    searchUrl: (kw) => `https://www.infojobs.com.br/empregos.aspx?palabra=${lbE(kw)}`,
    jobHref: /^https:\/\/www\.infojobs\.com\.br\/vaga-de-[^/?#]+\.aspx/i }),
  // CENTRAL AMERICA & CARIBBEAN (2026-12-18)
  konzerta: jobintBoard('konzerta.com', 'Konzerta'),
  // Tecoloco = one search for CR/GT/SV/HN/NI/DO; each offer lives on its country site (tecoloco.co.cr, .com.gt, …) or the
  // group's estascontratado.com → map only (no --jd: the detail pages are other hosts).
  tecoloco: linkBoard({ host: 'tecoloco.com', session: 'Tecoloco', defaultPages: 1,
    searchUrl: (kw) => `https://www.tecoloco.com/empleos?Keywords=${lbE(kw)}`,
    jobHref: /^https:\/\/www\.(tecoloco\.(com|co)(\.[a-z]{2})?|estascontratado\.com)\/\d{5,}\/[^/?#]+\.aspx/i }),
  // NORTH AMERICA
  ziprecruiter: linkBoard({ host: 'ziprecruiter.com', session: 'ZipRecruiter', remoteFilter: true, keepParams: ['jid'],
    searchUrl: (kw, p) => `https://www.ziprecruiter.com/jobs-search?search=${lbE(kw)}&location=Remote&refine_by_location_type=only_remote&days=${lbAge([1, 5, 10, 30])}&page=${p}`,
    jobHref: /^https:\/\/www\.ziprecruiter\.com\/(c\/[^/?#]+\/Job\/[^?#]+|jobs\/[^/?#]+-[0-9a-f]{8,})/i }),
  // EUROPE
  infojobs: linkBoard({ host: 'infojobs.net', session: 'InfoJobs', remoteFilter: true,
    searchUrl: (kw, p) => `https://www.infojobs.net/jobsearch/search-results/list.xhtml?keyword=${lbE(kw)}&teleworkingIds=2&sinceDate=${MAX_AGE <= 1 ? '_24_HOURS' : MAX_AGE <= 7 ? '_7_DAYS' : '_15_DAYS'}&page=${p}`,
    jobHref: /^https:\/\/www\.infojobs\.net\/[^/?#]+\/[^/?#]+\/of-i[0-9a-f]{10,}/i }),
  stepstone: linkBoard({ host: 'stepstone.de', session: 'StepStone', remoteFilter: true,
    searchUrl: (kw, p) => `https://www.stepstone.de/jobs/${lbSlug(kw)}?wfh=1&ag=age_${lbAge([1, 7])}${p > 1 ? `&page=${p}` : ''}`,
    jobHref: /^https:\/\/www\.stepstone\.de\/stellenangebote--[^/?#]+--\d+-inline\.html/i }),
  // ASIA-PACIFIC
  seek: linkBoard({ host: 'seek.com.au', session: 'SEEK',
    searchUrl: (kw, p) => `https://www.seek.com.au/${lbSlug(kw)}-jobs?daterange=${lbAge([1, 3, 7, 14, 31])}${p > 1 ? `&page=${p}` : ''}`,
    jobHref: /^https:\/\/www\.seek\.com\.au\/job\/\d{6,}/i }),
  naukri: linkBoard({ host: 'naukri.com', session: 'Naukri', remoteFilter: true,
    searchUrl: (kw, p) => `https://www.naukri.com/${lbSlug(kw)}-jobs${p > 1 ? `-${p}` : ''}?wfhType=2&jobAge=${MAX_AGE || 1}`,
    jobHref: /^https:\/\/www\.naukri\.com\/job-listings-[^/?#]+-\d{9,}/i }),
};
// ── MORE-BOARDS END ────────────────────────────────────────────────────────────────────────────────────────────────
Object.assign(SITES, MORE_BOARDS);

const S = SITES[SITE];
if (!S) { console.error(`usage: node engines/board-sweep.mjs --site <${Object.keys(SITES).join('|')}> [--kw "a,b"] [--pages N] [--jd]`); process.exit(1); }
if (S.manual) { console.log(`⏸ ${SITE.toUpperCase()}-MANUAL: ${S.manual} — no mapping bot; the user opens ${S.needsSession} in the automation browser.`); process.exit(0); }   // opt-in (more-boards)
await acquireSiteLock(S.host);   // ONE bot per site + machine budget (anti-block, anti-freeze) — dice + dice-recs share dice.com
const PAGES = Math.max(1, parseInt(arg('--pages', String(S.defaultPages || 3)), 10));
let MAX_VIEWS = Math.max(1, parseInt(MAX_VIEWS_ARG || String(S.defaultMaxViews || 120), 10));   // per-adapter default (indeed 30)
const WANT_JD = (S.alwaysJd || process.argv.includes('--jd') || (S.acceptUrls && !!arg('--urls', ''))) && !S.noJd;
if (S.noJd && process.argv.includes('--jd')) console.log(`--jd ignored for ${SITE}: ${S.noJd}`);

// ── Keywords + title pre-filter come from the candidate config (never hardcoded) ─────────────────────────
let CFG = {};
const CFG_FILE = 'config/easyapply-filter.json';
if (existsSync(CFG_FILE)) { try { CFG = JSON.parse(readFileSync(CFG_FILE, 'utf8')); } catch (e) { console.log(`${CFG_FILE} unreadable (${e.message}).`); } }
const URLS_FILE = S.acceptUrls ? arg('--urls', '') : '';   // indeed: JD read of given offers, no search
const KEYWORDS = URLS_FILE ? ['(given offers)'] : S.noKeywords ? [SITE === 'dice-recs' ? '(profile recommendations)' : '(all listings)']
  : (arg('--kw', '') ? arg('--kw', '').split(',') : (CFG.titles || [])).map((s) => s.trim()).filter(Boolean).filter((k) => !k.includes('{{'));
if (!KEYWORDS.length) { console.error(`No keywords: pass --kw "a,b" or generate ${CFG_FILE} (titles) first.`); process.exit(1); }
if (S.expandKeywords && !URLS_FILE) KEYWORDS.splice(0, KEYWORDS.length, ...S.expandKeywords([...KEYWORDS], CFG));   // indeed: title × country site
const REJECT = PREFILTER ? (CFG.reject || []).filter((r) => r && r.re && !r.re.includes('{{')).map((r) => ({ re: new RegExp(r.re, 'i'), why: r.why })) : [];

// ── Output (temp, resumable) + same-day block guard ──────────────────────────────────────────────────────
const DIR = 'output/board-sweep';
mkdirSync(DIR, { recursive: true });
const OUT = `${DIR}/${SITE}-jobs.json`;
const BLOCK = `${DIR}/${S.blockKey || SITE}-block.json`;
const today = new Date().toISOString().slice(0, 10);
if (existsSync(BLOCK)) {
  try {
    const b = JSON.parse(readFileSync(BLOCK, 'utf8'));
    if (b.date === today) { console.error(`⛔ ${SITE} blocked earlier today (${b.reason}). Not retrying until tomorrow.`); process.exit(2); }
  } catch {}
}
if (S.sharedBlock && existsSync(S.sharedBlock)) {   // e.g. indeed-apply's block file: same account, same day
  try { const b = JSON.parse(readFileSync(S.sharedBlock, 'utf8')); if (b.date === today) { console.error(`⛔ ${SITE} blocked earlier today (${S.sharedBlock}: ${b.reason}). Not retrying until tomorrow.`); process.exit(2); } } catch {}
}
const byUrl = new Map();
if (!FRESH && existsSync(OUT)) { try { for (const j of JSON.parse(readFileSync(OUT, 'utf8')).jobs || []) byUrl.set(j.url, j); } catch {} }
const GIVEN = new Set();   // --urls: these are read FIRST, then older rows still without a JD
if (URLS_FILE) {   // seed the map with the given offers (any JSON / text; Indeed viewjob jk ids), then only the JD pass runs
  const raw = readFileSync(URLS_FILE, 'utf8');
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
  for (const m of raw.matchAll(/https?:\/\/([a-z]{2,3}\.)?indeed\.[a-z.]+\/[^"\s]*?[?&](?:jk|vjk)=([0-9a-f]+)/gi)) {
    const url = `https://${hostOf(m[0])}/viewjob?jk=${m[2]}`;
    if (S.synthetic && S.synthetic(m[2])) continue;          // decoy id (see SITES.indeed.extract) — never opened
    GIVEN.add(url);
    if (!byUrl.has(url)) byUrl.set(url, { site: SITE, kw: '(given offers)', url, jk: m[2], title: '', mapped: today, source: URLS_FILE });
  }
  console.log(`--urls: ${byUrl.size} Indeed offers to read with the session.`);
}
const save = () => writeFileSync(OUT, JSON.stringify({ site: SITE, updated: new Date().toISOString(), keywords: KEYWORDS, jobs: [...byUrl.values()] }, null, 2));

// ── Browser (attach only — never relaunch) ───────────────────────────────────────────────────────────────
let browser;
try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); }
catch { console.error(`CDP ${PORT} down — start the automation Chrome (engines/start-chrome-debug.sh / .cmd) and retry.`); process.exit(1); }
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.bringToFront().catch(() => {});   // the user can watch the bot work

let views = 0, ABORT = '', stopped = false;
const nap = async (minS, maxS) => { await page.waitForTimeout(Math.round((minS + Math.random() * (maxS - minS)) * 1000 * PACE * machinePace())); await breathe(); };   // + machine back-off
// Throttle statuses (405/423/429) on a top-level document of the site = hard block → stop at once.
// 403 is softer: Cloudflare serves its "Just a moment" challenge with a 403 and it auto-clears in the real
// browser, so a 403 only becomes a block if settle() can't get past it.
let last403 = '';
page.on('response', (r) => {
  if (ABORT || r.request().resourceType() !== 'document' || !r.url().includes(S.host)) return;
  if ([405, 423, 429].includes(r.status())) ABORT = `HTTP ${r.status()} on ${r.url().slice(0, 90)}`;
  else if (r.status() === 403) last403 = r.url().slice(0, 90);
});
const CHALLENGE_RE = /just a moment|verifying you are human|attention required|unusual traffic|are you a robot|captcha|access denied/i;
// Poll until the page has real content and no challenge text (~20 s), before judging it.
async function settle() {
  for (let t = 0; t < 8; t++) {
    if (ABORT) return false;
    const head = await page.evaluate(() => `${document.title}\n${(document.body?.innerText || '').slice(0, 1500)}`).catch(() => '');
    if (head.trim().length > 200 && !CHALLENGE_RE.test(head) && !(S.challengeRe && S.challengeRe.test(head))) { last403 = ''; return true; }
    await page.waitForTimeout(2500);
  }
  if (!ABORT) ABORT = last403 ? `HTTP 403 not cleared on ${last403}` : 'bot challenge / captcha did not clear';
  return false;
}
const stopNow = () => {
  if (stopped) return true;
  if (ABORT) {
    stopped = true;
    writeFileSync(BLOCK, JSON.stringify({ site: SITE, date: today, reason: ABORT }, null, 2));
    if (S.sharedBlock) writeFileSync(S.sharedBlock, JSON.stringify({ date: today, site: SITE, reason: `board-sweep: ${ABORT}` }, null, 2));
    console.error(`\n⛔ ${SITE.toUpperCase()}-BLOCK: ${ABORT}. Run STOPPED, progress saved. Do NOT retry today.`);
    return true;
  }
  if (views >= MAX_VIEWS) { stopped = true; console.error(`\n⏸  --max-views ${MAX_VIEWS} reached — stopping cleanly (resume later).`); return true; }
  return false;
};
async function open(url) {
  views++;
  try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }); }
  catch (e) { console.log(`  navigation failed (${e.message.split('\n')[0]}) — skipping`); return false; } // timeout ≠ block
  return settle();
}
async function lazyScroll() { for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 1400).catch(() => {}); await page.waitForTimeout(600 + Math.random() * 600); } }

// ── 1. Map: keyword × page ───────────────────────────────────────────────────────────────────────────────
let rejected = 0, tooOld = 0;
const seenRun = new Set(); // URLs seen on a results page THIS run (pagination-exhaustion check)
outer:
for (const [ki, kw] of (URLS_FILE ? [] : KEYWORDS).entries()) {
  if (ki > 0) { console.log(`  … pausing between keywords`); await nap(45, 90); }
  if (stopNow()) break;
  const kwPages = (S.pagesFor && S.pagesFor(kw)) || PAGES;
  for (let p = 1; p <= kwPages; p++) {
    if (p === 1 || !S.loadMore) {
      if (p > 1) await nap(8, 15);
      if (!(await open(S.searchUrl(kw, p)))) break outer;
      if (S.needsSession && ki === 0 && p === 1 && !process.env.GARY_INDEED_FIXTURE) {   // the user's own session (Conexiones) — logged out → ask, don't map
        const sess = await verifyPage(page, CONNECTIONS.find((c) => c.site === S.needsSession));
        if (!sess.yes) {
          console.error(`\n⏸ ${SITE.toUpperCase()}-LOGIN-NEEDED: no ${S.needsSession} session in the automation browser (${sess.how}).`
            + ` Ask the user to sign in from Conexiones → ${S.needsSession} → Conectar (their own account) and press "Verificar", then run this again.`);
          await page.close().catch(() => {});
          await browser.close();
          process.exit(6);
        }
        console.log(`${S.needsSession} session: ✓ (${sess.how})`);
      }
    } else {
      // in-page pagination: dismiss any sign-up modal, then click "show more"
      await nap(8, 15);
      await page.keyboard.press('Escape').catch(() => {});
      const more = await page.$(S.loadMore);
      if (!more) break;
      await more.click().catch(() => {});
      views++;
      await page.waitForTimeout(3000);
      if (!(await settle())) break outer;
    }
    await lazyScroll();
    const cards = await page.evaluate(S.extract).catch(() => []);
    if (S.beta && p === 1 && !cards.length) {          // opt-in (more-boards): unverified pattern → stop this site at once
      console.error(`⚠ BOARD-BETA ${SITE}: 0 cards on page 1 — selectors need mapping on the user's first live run (≤3 views)`);
      break outer;
    }
    let added = 0, unseen = 0;
    for (const c of cards) {
      if (!c.url || !c.title) continue;
      if (!seenRun.has(c.url)) { seenRun.add(c.url); unseen++; }
      if (byUrl.has(c.url)) continue;
      const why = REJECT.find((r) => r.re.test(c.title))?.why || (S.cardKeep ? S.cardKeep(c, kw) : null);
      if (why) { rejected++; continue; }
      // The card date is a cheap first cut; for Dice it's the UPDATED date (recruiters "refresh" old
      // postings), so the real Posted date is confirmed on the detail page below.
      const age = S.cardAge ? S.cardAge(c.posted) : null;
      if (age !== null && age > MAX_AGE) { tooOld++; continue; }
      byUrl.set(c.url, { site: SITE, kw, ...c, ...(S.dateFilter && !c.posted ? { dateFilter: S.dateFilter() } : {}), mapped: today });
      added++;
    }
    save();
    console.log(`  [${kw}] page ${p}: ${cards.length} cards, +${added} new (total ${byUrl.size})`);
    // UNCHANGED FEED (optimization judge 2026-12-17, opt-in `feedHash`): a date-sorted feed whose page 1 is exactly the
    // one seen last run has nothing new deeper → its other pages are not opened (fewer views, same coverage).
    if (p === 1 && (S.feedHash || process.argv.includes('--feed-hash')) && cards.length) {
      const FEED = `${DIR}/${SITE}-feed.json`, feeds = (() => { try { return JSON.parse(readFileSync(FEED, 'utf8')); } catch { return {}; } })();
      const sig = createHash('sha1').update(cards.map((c) => c.url).sort().join('\n')).digest('hex').slice(0, 16);
      const prev = feeds[kw];
      feeds[kw] = { sig, at: new Date().toISOString() };
      writeFileSync(FEED, JSON.stringify(feeds, null, 2));
      if (prev && prev.sig === sig && Date.now() - Date.parse(prev.at) < 7 * 864e5) { console.log(`  [${kw}] page 1 unchanged since ${prev.at.slice(0, 16)} — deeper pages skipped`); break; }
    }
    if (!cards.length || (!unseen && !S.loadMore)) break; // exhausted or only repeats
    if (stopNow()) break outer;
  }
  if (!ABORT && S.markRun) S.markRun(kw);                 // indeed rotation: this title × site is covered
}

// ── 2. Optional JD capture (paced, resumable) ────────────────────────────────────────────────────────────
if (WANT_JD && !ABORT) {
  // `stale` rows from before the refreshed/updatedDays split (no updatedDays) are re-checked once.
  for (const j of byUrl.values()) if (S.synthetic && j.jk && S.synthetic(j.jk)) { j.gone = 'decoy id'; delete j.description; }   // older files
  const todo = [...byUrl.values()].filter((j) => !j.gone && (!j.stale || j.updatedDays === undefined) && (!j.description || j.description.startsWith('ERROR')))
    .filter((j) => !S.jdOnlyQuickApply || GIVEN.has(j.url) || j.indeedApply || j.source)   // indeed: others stay card-only
    .sort((a, b) => GIVEN.has(b.url) - GIVEN.has(a.url) || (b.indeedApply === true) - (a.indeedApply === true));
  if (S.jdOnlyQuickApply) for (const j of byUrl.values()) if (!j.gone && !j.description && !j.indeedApply && !j.source && !GIVEN.has(j.url)) j.cardOnly = true;
  console.log(`JD capture: ${todo.length} to fetch.`);
  for (const j of todo) {
    if (stopNow()) break;
    await nap(4, 9);
    if (!(await open(j.url))) { if (ABORT) break; j.description = 'ERROR: not loaded'; continue; }
    if (S.postedDays) {
      const head = await page.evaluate(() => (document.body?.innerText || '').slice(0, 4000)).catch(() => '');
      j.postedDays = S.postedDays(head);
      j.updatedDays = S.updatedDays ? S.updatedDays(head) : null;
      delete j.stale; delete j.refreshed;
      if (j.postedDays !== null && j.postedDays > MAX_AGE) {
        const upd = j.updatedDays ?? (S.cardAge ? S.cardAge(j.posted) : null);
        if (upd !== null && upd <= MAX_AGE) j.refreshed = true;        // old posting, recently re-bumped → lower score
        else { j.stale = true; tooOld++; save(); continue; }           // old and not refreshed → skip its JD
      }
    }
    if (S.goneRe) {                                        // removed / expired posting → not a JD, never triaged
      const head = await page.evaluate(() => (document.body?.innerText || '').slice(0, 1500)).catch(() => '');
      if (S.goneRe.test(head)) { j.gone = 'page not found / expired'; delete j.description; save(); continue; }
    }
    if (S.jdWait) await page.waitForSelector(S.jdWait, { timeout: 10000 }).catch(() => {});
    j.description = await page.evaluate(([sels, headRe]) => {
      const clean = (t) => t.replace(/\n{3,}/g, '\n\n').slice(0, 6000);
      for (const s of sels) { const el = document.querySelector(s); const t = (el?.innerText || '').trim(); if (t.length > 200) return clean(t); }
      if (headRe) {                                        // no id matched: the section under the JD heading
        const re = new RegExp(headRe, 'i');
        const h = [...document.querySelectorAll('h1, h2, h3, h4, [role=heading]')].find((n) => re.test((n.innerText || '').trim()));
        for (let box = h?.parentElement, up = 0; box && up < 3; box = box.parentElement, up++) {
          const t = (box.innerText || '').replace((h.innerText || ''), '').trim();
          if (t.length > 200) return clean(t);
        }
      }
      return 'ERROR: description not found';
    }, [S.jdSel, S.jdHeadingRe || '']).catch(() => 'ERROR: extract failed');
    save();
  }
}

save();
stopNow();
if (S.spend) S.spend(views);                              // indeed daily budget (every run of the day adds up)
const live = [...byUrl.values()].filter((j) => !j.stale && !j.gone);
const withJd = live.filter((j) => j.description && !j.description.startsWith('ERROR')).length;
const refreshedN = live.filter((j) => j.refreshed).length;
console.log(`Saved → ${OUT} (${live.length} offers${WANT_JD ? `, ${withJd} with JD` : ''}${refreshedN ? `, ${refreshedN} refreshed (lower score)` : ''}; ${rejected} dropped by title pre-filter; ${tooOld} older than ${MAX_AGE}d; ${views} views)`);
await page.close().catch(() => {});
await browser.close(); // detaches CDP only; the browser stays open
