// GetOnBoard /myjobs sweep — filters + "Load more" pagination + per-offer JD read + eligibility.
// Method (canonical, see .claude/agents/source-getonbrd.md & memory sourcing-always-read-jd):
//   1. /myjobs filters persist (the filters the USER saved on their GetOnBoard account; the salary floor is re-affirmed only if --min is passed).
//   2. Click "Load more jobs" until exhausted; scrape EVERY card {url,title,seniority,type,location,date}.
//   3. GetOnBoard has NO date filter → drop cards older than 1 week OURSELVES (from the card date).
//   4. Read EACH surviving offer's JD via the logged-in CDP browser (~0 tokens, no captcha) and capture
//      the description + remote-policy/location/sponsorship signals. GetOnBoard is LATAM-heavy and full of
//      region-locked posts ("Remote (Chile…)", "Santiago (Hybrid)") — an offer only serves the candidate if it is
//      remote-worldwide, remote in the user's places (--places / config), on-site/hybrid in the configured city, OR offers
//      visa sponsorship. Hybrid/on-site outside the city and remote-restricted-excluding-the-user's-places w/o sponsorship → DROP.
// Output: output/gmail-harvest/getonbrd-jobs.json + getonbrd-matches.txt (eligible urls).
// Usage: node engines/getonbrd-matches.mjs [--min <user floor>] [--places "country|region|city"] [--days 7] [--max-loads 60] [--no-desc]
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { acquireSiteLock } from './_site-lock.mjs';
import { breathe, machinePace } from './_machine-guard.mjs';
await acquireSiteLock('getonbrd.com');   // ONE bot per site + machine budget (anti-block, anti-freeze) — see _site-lock.mjs

const CDP = process.env.CDP_URL || 'http://127.0.0.1:9333';
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
// --min = the USER's salary floor (asked + stored in the RAG); no default — without it the salary box stays empty.
const MIN = arg('--min', ''), DAYS = parseInt(arg('--days', '7'), 10), MAX_LOADS = parseInt(arg('--max-loads', '5'), 10);
const NO_DESC = argv.includes('--no-desc');
const sleep = async (ms) => { await new Promise((r) => setTimeout(r, ms * machinePace())); await breathe(); };   // + machine back-off
const MONTHS = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };
const now = new Date(); const cutoff = new Date(now.getTime() - DAYS * 864e5);
const parseCardDate = (s) => { const m = (s || '').match(/([A-Z][a-z]{2})\s+(\d{1,2})/); if (!m) return null; const mo = MONTHS[m[1].toLowerCase()]; if (mo == null) return null; let y = now.getFullYear(); const d = new Date(y, mo, +m[2]); if (d > now) d.setFullYear(y - 1); return d; };

let browser;
try { browser = await chromium.connectOverCDP(CDP); }
catch { console.error(`CDP down at ${CDP} — relaunch Chrome and retry.`); process.exit(1); }
const ctx = browser.contexts()[0];
mkdirSync('output/gmail-harvest', { recursive: true });
const p = await ctx.newPage();
await p.goto('https://www.getonbrd.com/myjobs', { waitUntil: 'domcontentloaded', timeout: 45000 });
await p.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
await p.waitForTimeout(2500);

// re-affirm salary minimum (chip opens "$USD/month from [N]  Save")
if (MIN) try {
  const chip = p.locator('button').filter({ hasText: new RegExp(`${MIN}|salary|salario|menos de|less than|USD\\/month`, 'i') }).first();
  if (await chip.count()) {
    await chip.click().catch(() => {}); await p.waitForTimeout(900);
    const inp = p.locator('input[type="number"]').last();
    if (MIN && await inp.count()) await inp.fill(String(MIN)).catch(() => {});
    const save = p.locator('a,button').filter({ hasText: /^\s*Save\s*$|Guardar/i }).first();
    if (await save.count()) { await save.click().catch(() => {}); await p.waitForTimeout(1500); }
  }
} catch {}
await p.waitForTimeout(1200);
const chips = await p.evaluate((min) => [...document.querySelectorAll('button')].map(b => (b.innerText || '').replace(/\s+/g, ' ').trim()).filter(t => new RegExp(`programming|senior|full time|salary|salario${min ? "|" + min : ""}`, "i").test(t)), MIN);
console.log('Active filters:', JSON.stringify([...new Set(chips)]));

// paginate via "Load more jobs" — STOP EARLY: GetOnBoard has no date filter and the feed runs
// newest→oldest, so once "Load more" stops adding cards within the week (or after MAX_LOADS≈5
// steps, the config rule: >5 steps means we've gone past the week) there's no point paginating more.
const cardSel = 'a[href*="/jobs/programming/"]';
const minDateOnPage = () => p.evaluate((sel) => {
  const MM = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };
  const now = new Date(); let min = null;
  for (const a of document.querySelectorAll(sel)) {
    const card = a.closest('[class*=card], li, article') || a.parentElement || a;
    const m = (card.innerText || '').match(/([A-Z][a-z]{2})\s+(\d{1,2})/);
    if (!m || MM[m[1].toLowerCase()] == null) continue;
    let d = new Date(now.getFullYear(), MM[m[1].toLowerCase()], +m[2]); if (d > now) d.setFullYear(now.getFullYear() - 1);
    if (!min || d < min) min = d;
  }
  return min ? min.getTime() : null;
}, cardSel);
let loads = 0;
for (; loads < MAX_LOADS; loads++) {
  const before = await p.locator(cardSel).count();
  const btn = p.locator('button', { hasText: /load more jobs|cargar más/i }).first();
  if (!(await btn.count()) || !(await btn.isVisible().catch(() => false))) { console.log(`No more "Load more" (cards=${before}).`); break; }
  await btn.scrollIntoViewIfNeeded().catch(() => {});
  await btn.click().catch(() => {});
  await p.waitForTimeout(1700);
  const after = await p.locator(cardSel).count();
  const oldest = await minDateOnPage();
  const oldestStr = oldest ? new Date(oldest).toISOString().slice(0, 10) : '?';
  console.log(`  load #${loads + 1}: ${before} → ${after} cards (oldest ${oldestStr})`);
  if (after === before) { console.log('count stopped growing — done.'); break; }
  if (oldest && oldest < cutoff.getTime()) { console.log(`oldest card is past ${DAYS}d window — stop paginating.`); break; }
}

// scrape all cards
let jobs = await p.evaluate(() => {
  const seen = new Set(); const out = [];
  for (const a of document.querySelectorAll('a[href*="/jobs/programming/"]')) {
    const url = a.href.split('?')[0]; if (seen.has(url)) continue; seen.add(url);
    const card = a.closest('[class*=card], li, article') || a.parentElement || a;
    const txt = (card.innerText || '').replace(/\s+/g, ' ').trim();
    out.push({
      url, title: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      seniority: (txt.match(/\b(Semi Senior|Senior|Expert|Junior)\b/) || [])[0] || '',
      type: (txt.match(/\b(Full time|Part time|Freelance|Internship)\b/) || [])[0] || '',
      location: (txt.match(/Remote[^•|]{0,40}|Hybrid[^•|]{0,40}|On-?site[^•|]{0,40}/i) || [])[0]?.trim() || '',
      date: (txt.match(/\b[A-Z][a-z]{2} \d{1,2}\b/) || [])[0] || '',
    });
  }
  return out;
});
const scraped = jobs.length;
// recency filter (≤ DAYS) — GetOnBoard has no date filter in UI
jobs = jobs.filter(j => { const d = parseCardDate(j.date); return d ? d >= cutoff : true; });

// The user's ELIGIBLE places (owner order 2026-12-09 — nothing about the user hardcoded): `--places "country|region|city"`
// (from the RAG / onboarding answers) or, if absent, the generated config/easyapply-filter.json → locations + city.
// Remote-open words (any location / worldwide / global …) are candidate-agnostic and always count.
const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALIASES = { 'latin america': ['latin america', 'latam', 'latinoamérica', 'latinoamerica', 'americas', 'américa latina'], americas: ['americas', 'américas'] };
let PLACES = (arg('--places', '') || '').split('|').map((x) => x.trim().toLowerCase()).filter(Boolean);
if (!PLACES.length) {
  try {
    const cfg = JSON.parse(readFileSync('config/easyapply-filter.json', 'utf8'));
    // `market: true` zones (United States, EU, … — searched for remote offers only, owner order 2026-12-16) are NOT
    // places the user can work from → never eligible here.
    PLACES = [...(cfg.locations || []).filter((l) => !l.market).map((l) => l.loc), cfg.city].filter((x) => x && !/\{\{/.test(x)).map((x) => String(x).toLowerCase());
  } catch {}
}
PLACES = [...new Set(PLACES.flatMap((p) => ALIASES[p] || [p]))].filter((p) => p !== 'worldwide');
if (!PLACES.length) console.log('⚠ GETONBRD-PLACES: no --places and no config locations — only worldwide/any-location remote roles stay (pass the user\'s country/region).');
const OPEN = ['any', 'world', 'anywhere', 'global', 'worldwide', 'cualquier'];
const PLACE_ALT = [...OPEN, ...PLACES].map(reEsc).join('|');

// PATTERN PRE-FILTER on the card location — skip region-locked/hybrid WITHOUT reading the JD
// (the config rule: don't review them all). The card already shows "Remote (Chile)", "… (Hybrid)",
// "Remote (Any location)", etc. Only remote-worldwide / the user's own places / blank stays for JD read;
// hybrid/on-site and remote-restricted-to-other-countries are dropped by card pattern.
const CARD_DROP = (loc) => {
  const L = (loc || '').toLowerCase();
  if (!L) return false; // blank → ambiguous, read JD
  if (/hybrid|on-?site|presencial/.test(L)) return true;
  const par = (L.match(/remote\s*\(([^)]*)\)/) || [])[1];
  if (par && !new RegExp(`${PLACE_ALT}|^\\s*remote\\s*$`).test(par)) return true; // remote but locked to place(s) not the user's
  return false;
};
const droppedByCard = jobs.filter(j => CARD_DROP(j.location));
jobs = jobs.filter(j => !CARD_DROP(j.location));
droppedByCard.forEach(j => { j.eligible = false; j.dropReason = 'card-region-locked'; });
console.log(`Scraped ${scraped} cards → ${jobs.length + droppedByCard.length} within ${DAYS}d → ${droppedByCard.length} dropped by card pattern → ${jobs.length} to JD-read.`);

// read each JD via CDP + eligibility signals (only the card-survivors)
if (!NO_DESC) {
  // eligible places = the user's (PLACE_ALT above, from --places / the generated config) — never a hardcoded country
  const ELIG = new RegExp(`remote.{0,30}(${PLACE_ALT})|work from anywhere|visa|sponsor|relocat${PLACES.length ? '|' + PLACES.map(reEsc).join('|') : ''}`, 'i');
  const LOCK = new RegExp(`remote.{0,20}\\((?!.*(${PLACE_ALT}))[^)]*\\)|hybrid|on-?site|must be (located|based)`, 'i');
  const extract = async (job) => {
    const jp = await ctx.newPage();
    try {
      await jp.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 40000 });
      await jp.waitForTimeout(1500);
      const d = await jp.evaluate(() => { const m = document.querySelector('main') || document.body; return (m.innerText || '').replace(/\s+/g, ' ').trim(); });
      job.description = d.slice(0, 6000);
      job.remotePolicy = (d.match(/Remote work policy[^.]{0,80}/i) || [])[0] || '';
      job.eligible = ELIG.test(d) && !LOCK.test(job.location + ' ' + (job.remotePolicy || ''));
    } catch (e) { job.description = `ERROR: ${e.message.split('\n')[0]}`; job.eligible = false; }
    await jp.close().catch(() => {});
  };
  // ONE JD page at a time (one tab per site), jittered 4–9 s between opens — anti-block rule.
  for (let i = 0; i < jobs.length; i++) {
    await extract(jobs[i]);
    console.log(`  JD ${i + 1}/${jobs.length}`);
    if (i + 1 < jobs.length) await sleep(4000 + Math.random() * 5000);
  }
}

const allJobs = [...jobs, ...droppedByCard];
writeFileSync('output/gmail-harvest/getonbrd-jobs.json', JSON.stringify(allJobs, null, 2));
const elig = jobs.filter(j => j.eligible);
writeFileSync('output/gmail-harvest/getonbrd-matches.txt', elig.map(j => j.url).join('\n') + '\n');
console.log(`\nSaved ${allJobs.length} jobs (${droppedByCard.length} card-dropped, ${jobs.length} JD-read, ${elig.length} location-eligible) → getonbrd-jobs.json`);
await p.close().catch(() => {});
await browser.close();
