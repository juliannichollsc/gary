// Harvest job-alert offers from the user's job-alerts Gmail (config/profile.yml →
// job_search.gmail_alerts_account) by driving the dedicated automation Chrome (port 9333)
// over CDP — NOT the Claude Gmail connector (which may be bound to a different account).
// Gmail is logged in inside the Chrome automation profile, so it just shows the mail; no OAuth, no bot flags.
// candidate values come from config/apply-fieldmap.json + config/profile.yml — never hardcode PII
//
// What it does: opens Gmail, runs a filtered search (job-alert senders, fresh),
// opens each matching thread, scrapes every offer URL out of the body, dedupes,
// and writes them to output/gmail-harvest/offers-<date>.json + pipeline-ready
// lines. It NEVER applies — it only feeds the per-offer workflow.
//
// Prereq:  run  engines/start-chrome-debug.cmd  first (Chrome on port 9333, automation profile).
// Usage (ALWAYS with CWD = project root — the output path below is relative to it):
//   node engines/gmail-harvest.mjs                       # default filter, last 3 days
//   node engines/gmail-harvest.mjs --days 7              # widen the window
//   node engines/gmail-harvest.mjs --u 1                 # Gmail account index (if not u/0)
//   node engines/gmail-harvest.mjs --max 40              # cap threads opened
//   node engines/gmail-harvest.mjs --query 'from:linkedin newer_than:2d'   # full override
//   node engines/gmail-harvest.mjs --days 7 --by-day --any-site            # owner order 2026-12-16 (see below)
//
// --by-day: one Gmail search PER DAY of the window (newer_than:Nd older_than:N-1d) — a 7-day search shows ~50 threads
//   and --max caps them, so the old single search silently skipped days (the LM had to script it day by day).
// --any-site: not only LinkedIn/Indeed — EVERY job offer that reaches the alert inbox (any board, any ATS, any company
//   page): wider sender/subject query + a generic offer-link pattern. Each link also carries the TEXT of its card in the
//   e-mail (title · company · location) so engines/offer-reader.mjs can pre-filter it with 0 requests before reading
//   the offer page logged out.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { acquireSiteLock } from './_site-lock.mjs';
await acquireSiteLock('google.com');   // ONE bot per site + machine budget (anti-block, anti-freeze) — see _site-lock.mjs

// Harvest output dir — relative to CWD (= project root), NOT to this file. `linkedin-scan.mjs` hardcodes
// the same 'output/gmail-harvest' (see its mkdirSync/--seen/--out) and reads our offers-<date>.json via
// `--urls`, so writing anywhere else silently breaks the Gmail → LinkedIn handoff. `output/` is gitignored:
// this harvest carries the user's real inbox URLs and must never be committed nor bundled in the installer.
const OUT_DIR = 'output/gmail-harvest';

const arg = (flag, def) => {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
};

const days = parseInt(arg('--days', '3'), 10);
const acct = arg('--u', '0');
const maxThreads = parseInt(arg('--max', '30'), 10);
// CDP target: dedicated automation Chrome on :9333 (migrated 2026-06-24).
// Override with --port or CDP_PORT env. The user's personal browser is OFF-LIMITS — avoid it.
const cdpPort = arg('--port', process.env.CDP_PORT || '9333');

// Job-alert senders the user actually receives (config: job_search.gmail_alerts_account).
// Override the whole thing with --query for ad-hoc searches.
const DEFAULT_QUERY =
  `newer_than:${days}d ` +
  `(from:linkedin.com OR from:indeed.com OR from:computrabajo OR from:randstad ` +
  `OR from:getonbrd.com OR from:glassdoor OR from:wellfound OR from:neotech ` +
  `OR subject:(job OR jobs OR empleo OR vacante OR "remote" OR hiring OR alert))`;
const ANY_SITE = process.argv.includes('--any-site');
const BY_DAY = process.argv.includes('--by-day') && !arg('--query', '');
// --any-site: more alert senders + Spanish subjects. Plain DEFAULT_QUERY stays the default (previous behavior).
const ANY_FILTER =
  `(from:linkedin.com OR from:indeed.com OR from:computrabajo OR from:randstad OR from:getonbrd.com OR from:glassdoor ` +
  `OR from:wellfound OR from:neotech OR from:dice.com OR from:himalayas OR from:hireline OR from:elempleo OR from:magneto ` +
  `OR from:torre OR from:jooble OR from:simplyhired OR from:ziprecruiter OR from:monster OR from:bumeran OR from:workable ` +
  `OR from:lever.co OR from:greenhouse OR from:ashbyhq OR from:smartrecruiters OR from:tecla OR from:remoteok ` +
  `OR from:weworkremotely OR from:jobgether OR from:talent.com OR from:careerjet OR from:michaelpage OR from:adecco ` +
  `OR from:manpower OR from:hays OR subject:(job OR jobs OR empleo OR empleos OR vacante OR vacantes OR oferta OR ofertas ` +
  `OR "remote" OR remoto OR hiring OR alert OR alerta OR convocatoria OR position OR opening))`;
const BASE_FILTER = DEFAULT_QUERY.replace(/^newer_than:\d+d\s*/, '');
const filterPart = ANY_SITE ? ANY_FILTER : BASE_FILTER;
const query = arg('--query', `newer_than:${days}d ${filterPart}`);
const dayQuery = (n) => `${n === 1 ? 'newer_than:1d' : `newer_than:${n}d older_than:${n - 1}d`} ${filterPart}`;
// --cache-days (with --by-day; owner-approved 2026-12-22, optimization judge): searches CALENDAR days (Gmail `after:` /
// `before:` with the local day's epoch seconds) and keeps each FINISHED day's harvest in output/gmail-harvest/
// day-<date>-u<acct>[-any].json — a past day's alerts don't change, so the next hunt only searches today + the days it
// has not harvested yet (~1–2 searches instead of 7: fewer Gmail page loads, ~6–7 min saved on daily hunts). The window
// is today + the `--days` previous calendar days (≥ the old 7×24 h); offer-reader keeps its own ≤7-day gate and dedup.
// Without the flag: the previous rolling newer_than/older_than searches, unchanged.
const CACHE_DAYS = BY_DAY && process.argv.includes('--cache-days');
const ymd = (d) => d.toLocaleDateString('sv');
const calDay = (i, now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
const calQuery = (d) => { const b = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); return `after:${Math.floor(d / 1000)} before:${Math.floor(b / 1000)} ${filterPart}`; };
const dayCache = (d) => `${OUT_DIR}/day-${ymd(d)}-u${acct}${ANY_SITE ? '-any' : ''}.json`;

// Anchor hrefs we treat as real job offers (filters out unsubscribe/tracking chrome).
const OFFER_RE = /(linkedin\.com\/(comm\/)?jobs\/view|linkedin\.com\/jobs\/view|indeed\.com\/(viewjob|rc\/clk)|computrabajo\.com|getonbrd\.com\/jobs|jobs\.lever\.co|boards\.greenhouse\.io|job-boards\.greenhouse\.io|jobs\.ashbyhq\.com|apply\.workable\.com|wellfound\.com\/jobs|glassdoor\.[a-z.]+\/job)/i;
const NOISE_RE = /(unsubscribe|notification-settings|email\/preferences|optout|\/help\/|\/legal\/|\/settings\/|psettings|manage.*alert|application_rejected|application_viewed|email_open_job)/i;
// --any-site: a GENERIC offer link (job-ish path / id param / known ATS host) on ANY site. Home pages, searches,
// alert management, app stores and social links are noise. Tracking wrappers (?url=…) are judged by their target.
const ANY_OFFER_RE = /\/(jobs?|empleos?|vacantes?|ofertas?|oferta-de-trabajo[^/]*|careers?|positions?|openings?|trabajos?|oportunidades?|viewjob|job-listing|joblisting|jobdetail|rc\/clk|pagead\/clk)(\/|\?|$|[-_.])|[?&](jk|jobid|job_id|gh_jid|joblistingid|oferta|vacancy|vacante|idoferta)=|(lever\.co|greenhouse\.io|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com|myworkdayjobs\.com|bamboohr\.com|teamtailor\.com|personio\.(de|com)|breezy\.hr|jobvite\.com|icims\.com|hireline\.io|torre\.ai|magneto365\.com)\//i;
const ANY_NOISE_PATH = /^\/(comm\/)?(jobs\/(search|search-results|collections|alerts?|tracker|saved)|jobs\/?$|saved|my-?jobs|job-?alerts?|alerts?|blog|news|privacy|terms|cookies|help|support|login|signin|signup|register|account|settings|unsubscribe|preferences)\b/i;
const ANY_NOISE_HOST = /(^|\.)(apps\.apple\.com|play\.google\.com|facebook\.com|twitter\.com|x\.com|instagram\.com|youtube\.com|tiktok\.com|accounts\.google\.com|support[\w-]*\.[\w.]+|help\.[\w.]+)$/i;
const unwrap = (url) => {
  try {
    const u = new URL(url);
    for (const k of ['url', 'u', 'dest', 'destination', 'redirect', 'redirect_url', 'target', 'to']) {
      const v = u.searchParams.get(k); if (v && /^https?:\/\//i.test(v)) return v;
    }
  } catch {}
  return url;
};
function isOffer(url) {
  if (!ANY_SITE) return OFFER_RE.test(url) && !NOISE_RE.test(url);
  if (NOISE_RE.test(url)) return false;
  const target = unwrap(url);
  let u; try { u = new URL(target); } catch { return false; }
  if (!/^https?:$/.test(u.protocol) || ANY_NOISE_HOST.test(u.hostname) || ANY_NOISE_PATH.test(u.pathname)) return false;
  if (u.pathname === '/' || u.pathname === '') return false;                     // a site's home page, not an offer
  return OFFER_RE.test(target) || ANY_OFFER_RE.test(target);
}

const gmailUrl = (q) => `https://mail.google.com/mail/u/${acct}/#search/${encodeURIComponent(q)}`;

console.log(`Connecting to automation Chrome (CDP 127.0.0.1:${cdpPort})...`);
let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
} catch (e) {
  console.error(`\nCould not connect to CDP ${cdpPort}. Run  output\\start-chrome-debug.cmd  first (Chrome on ${cdpPort}, automation profile).`);
  process.exit(1);
}
const ctx = browser.contexts()[0];

// Reuse an already-open Gmail tab if there is one; otherwise open a fresh tab.
let page = ctx.pages().find((p) => p.url().includes('mail.google.com'));
if (!page) page = await ctx.newPage();
const nap = (a, b) => page.waitForTimeout(Math.round((a + Math.random() * (b - a)) * 1000));

// Wait for the thread list (or "no results").
// Hash-only navigation on an already-open Gmail SPA can resolve domcontentloaded
// without re-rendering the search → reload once as a fallback before giving up.
async function waitForList() {
  try {
    await page.waitForSelector('tr.zA, .TC, .Dj', { timeout: 20000 });
    return true;
  } catch {
    return false;
  }
}

const seen = new Map();   // url key → offer (a job card links the same offer several times: logo, title, company…)
const offers = [];

// One Gmail search → open each thread → every offer link + the text of its card in the e-mail.
async function harvest(q, day = null) {
  console.log(`Opening Gmail search (account u/${acct}): ${q}`);
  await page.goto(gmailUrl(q), { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (!(await waitForList())) {
    console.log('List not rendered on hash nav — reloading the search...');
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    if (!(await waitForList())) return false;
  }
  await page.waitForTimeout(1500);

  // Collect the thread rows (subject, sender, date) without opening yet.
  const rows = await page.$$eval('tr.zA', (trs) =>
    trs.map((tr) => ({
      subject: tr.querySelector('.bog')?.innerText?.trim() || '',
      sender: tr.querySelector('.yW span[email]')?.getAttribute('email') || tr.querySelector('.yW span')?.innerText?.trim() || '',
      date: tr.querySelector('.xW span')?.getAttribute('title') || tr.querySelector('.xW span')?.innerText?.trim() || '',
    }))
  );
  console.log(`Found ${rows.length} alert threads${day ? ` (day ${day})` : ''}. Opening up to ${maxThreads} to extract offer links...\n`);

  const before = offers.length;
  const limit = Math.min(rows.length, maxThreads);
  for (let i = 0; i < limit; i++) {
    // Re-query rows each iteration (DOM is rebuilt after navigating back).
    const handles = await page.$$('tr.zA');
    if (!handles[i]) break;
    const subject = await handles[i].$eval('.bog', (el) => el.innerText.trim()).catch(() => rows[i]?.subject || '');
    const sender = rows[i]?.sender || '';
    try {
      await handles[i].click();
      await page.waitForSelector('.a3s', { timeout: 12000 });
      await page.waitForTimeout(800);

      // Each link + the text of the smallest block around it that still reads as a card (≤500 chars): in a job-alert
      // e-mail that is "title · company · location · …" — 0-request pre-filter data for engines/offer-reader.mjs.
      const links = await page.$$eval('.a3s a', (as) => as.map((a) => {
        let card = '';
        for (let k = 0, el = a; k < 7 && el && !(el.classList && el.classList.contains('a3s')); k++, el = el.parentElement) {
          const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (t.length > 500) break;
          card = t;
        }
        return { href: a.href, text: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200), card: card.slice(0, 500) };
      }).filter((x) => x.href));
      for (const { href, text, card } of links) {
        // Unwrap Google's redirect wrapper (google.com/url?q=REAL&...).
        let url = href;
        const m = href.match(/[?&]q=([^&]+)/);
        if (/google\.com\/url\?/.test(href) && m) url = decodeURIComponent(m[1]);
        if (!isOffer(url)) continue;
        // Dedupe by URL minus tracking query string (--any-site: by the unwrapped target, keeping id params).
        const key = offerKey(url);
        const prev = seen.get(key);
        if (prev) {                                      // same offer linked again in the card → keep the richest text
          if (text.length > (prev.text || '').length) prev.text = text;
          if (card.length > (prev.card || '').length) prev.card = card;
          continue;
        }
        const o = { url, source: sender || 'gmail', emailSubject: subject, emailDate: rows[i]?.date || '', text, card, ...(day ? { day } : {}) };
        seen.set(key, o);
        offers.push(o);
      }
    } catch (e) {
      console.log(`  (skip "${subject.slice(0, 50)}" — ${e.message.split('\n')[0]})`);
    }
    // Back to the result list.
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForSelector('tr.zA', { timeout: 12000 }).catch(() => {});
    await nap(0.5, 1.2);
  }
  console.log(`  → ${offers.length - before} new offer links${day ? ` from day ${day}` : ''}`);
  return true;
}
// The dedup key of an offer link (same rule for a live search and the day cache).
function offerKey(url) { return ANY_SITE ? keyOf(unwrap(url)) : url.split('?')[0].replace(/\/$/, ''); }
// Same offer behind different tracking links: host + path, keeping only id-like params (jk, jobId, gh_jid, …).
function keyOf(url) {
  try {
    const u = new URL(url);
    const li = u.pathname.match(/\/jobs\/view\/(\d+)/) || (u.searchParams.get('currentJobId') || '').match(/^(\d+)$/);
    if (/linkedin\.com$/i.test(u.hostname) && li) return `linkedin:${li[1]}`;
    const keep = [...u.searchParams].filter(([k]) => /^(jk|vjk|jobid|job_id|gh_jid|joblistingid|id|oferta|idoferta|vacancy|vacante)$/i.test(k)).map(([k, v]) => `${k}=${v}`).sort();
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/$/, '')}${keep.length ? '?' + keep.join('&') : ''}`;
  } catch { return url; }
}

if (CACHE_DAYS) {
  let searched = 0;
  for (let i = 0; i <= days; i++) {
    const d = calDay(i), f = dayCache(d);
    if (i > 0 && existsSync(f)) {                    // a finished day already harvested → reuse it, no Gmail search
      try {
        const c = JSON.parse(readFileSync(f, 'utf8'));
        let n = 0;
        for (const o of c.offers || []) { const k = offerKey(o.url); if (!seen.has(k)) { seen.set(k, o); offers.push(o); n++; } }
        console.log(`  day ${ymd(d)}: ${n} offer links from the cache (no Gmail search)`);
        continue;
      } catch { /* unreadable → search it again */ }
    }
    if (searched++) await nap(20, 40);               // gentle between day searches
    const before = offers.length;
    if (!(await harvest(calQuery(d), ymd(d)))) { console.log(`  (day ${ymd(d)}: no result list — skipped, not cached)`); continue; }
    if (i > 0) writeFileSync(f, JSON.stringify({ day: ymd(d), account: acct, anySite: ANY_SITE, harvestedAt: new Date().toISOString(), offers: offers.slice(before) }));
  }
  console.log(`  ${searched} Gmail search(es) this run · ${days + 1 - searched} day(s) from the cache`);
} else if (BY_DAY) {
  for (let n = 1; n <= days; n++) {
    if (!(await harvest(dayQuery(n), n))) console.log(`  (day ${n}: no result list — skipped)`);
    if (n < days) await nap(20, 40);                 // gentle between day searches (same as the old day-by-day script)
  }
} else if (!(await harvest(query))) {
  console.error('Gmail did not render a result list. Is the configured job-alerts account signed in at this account index? Try --u 1 / --u 2.');
  await browser.close();
  process.exit(2);
}

// Output.
const stamp = new Date().toLocaleDateString('sv');   // LOCAL day (2026-12-22: hunt-runner/offer-reader/advisor use the local day — UTC made after-19:00 runs miss this file)
mkdirSync(OUT_DIR, { recursive: true });
const outFile = `${OUT_DIR}/offers-${stamp}.json`;
writeFileSync(outFile, JSON.stringify({ harvestedAt: new Date().toISOString(), query: CACHE_DAYS ? `calendar days (today + ${days}, cached): ${filterPart}` : BY_DAY ? `by-day ×${days}: ${filterPart}` : query, anySite: ANY_SITE, count: offers.length, offers }, null, 2));

const bySite = {};
for (const o of offers) { let h = '?'; try { h = new URL(unwrap(o.url)).hostname.replace(/^www\./, ''); } catch {} bySite[h] = (bySite[h] || 0) + 1; }
console.log(`\n=== ${offers.length} unique offer links harvested === ${Object.entries(bySite).sort((a, b) => b[1] - a[1]).map(([h, n]) => `${h} ${n}`).join(' · ')}`);
for (const o of offers) console.log(`  ${o.url}\n    └ via ${o.source} — "${o.emailSubject.slice(0, 60)}"${o.text ? ` — ${o.text.slice(0, 70)}` : ''}`);
console.log(`\nSaved → ${outFile}`);
// Next hop (skill source-gmail §4): read EVERY offer logged out (any site) with the 0-token pre-filter first.
console.log(`Next: node engines/offer-reader.mjs --in ${outFile}   (LinkedIn's own fallback: node engines/linkedin-scan.mjs --urls ${outFile})`);

await browser.close(); // detaches CDP only; the automation browser stays open
