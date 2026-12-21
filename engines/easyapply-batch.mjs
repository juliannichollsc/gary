// Multi-tab PARALLEL LinkedIn Easy Apply filler. One CDP connect → opens N tabs and
// fills N Easy Apply applications to the "Submit application" step IN PARALLEL, leaving
// each modal open for the user's 1-click Submit. Persists progress (never reprocesses),
// rotates location in the configured order, accepts the configured on-site city, and honors the user's
// comp floor (only if they set one) in any currency. The filler is dumb: unknown input → skip offer + record it.
//
// Prereq: the dedicated debug Chrome on :9333 (engines/start-chrome-debug.cmd). Usage: node engines/easyapply-batch.mjs [N tabs=3]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fillForm, recordUnknowns } from './apply-fields.mjs';
import { acquireSiteLock } from './_site-lock.mjs';
import * as LG from './_linkedin-guard.mjs';
LG.refuseIfBlocked();                    // a LinkedIn block earlier today (any LinkedIn engine) → exit 3, no same-day retry
await acquireSiteLock('linkedin.com');   // ONE bot per site + machine budget (anti-block, anti-freeze) — see _site-lock.mjs

const TARGET = parseInt(process.argv[2] || '3', 10);   // how many Submit-ready apps to accumulate (tabs left open)
// ONE LinkedIn tab at a time (mandatory: one bot / one tab per site — parallel tabs share the account's rate
// budget and trip LinkedIn's integrity check). The old 2-tab default is capped to 1.
const CONCURRENCY = 1;
const ROOT = process.cwd(); // GARY runs engines with CWD = project root (never a hardcoded career-ops path)
// candidate values come from config/apply-fieldmap.json + the NotebookLM RAG — never hardcode PII
const SEEN_FILE = `${ROOT}/output/easyapply-seen.json`;

// ── ALL search/fit filters are the USER'S DATA (owner order 2026-12-09: "debe salir de las preguntas y de
// NotebookLM, no quemado en el proyecto"). They live ONLY in the GENERATED, gitignored config/easyapply-filter.json,
// which the LM builds from the NotebookLM RAG (gary-context.md role map) + the onboarding answers it ASKS the user:
// titles · locations (+ optional `geo` LinkedIn geoId per zone) · city (+ `cityGeo`) · positive · reject ·
// optional rejectTitles (seniority the user excludes) · optional minMonthlyUsd (ONLY if the user asked for a floor).
// No built-in candidate: without that file the engine refuses (exit 2).
const CFG_FILE = `${ROOT}/config/easyapply-filter.json`;
let CFG = null;
try { CFG = JSON.parse(readFileSync(CFG_FILE, 'utf8')); } catch {}
if (!CFG || !(CFG.titles || []).length || /\{\{/.test(JSON.stringify([CFG.titles, CFG.locations, CFG.positive, CFG.city || '']))) {
  console.error('⛔ EASYAPPLY-FILTERS missing: config/easyapply-filter.json has no confirmed titles/locations/positive.'
    + ' LM: build them from the NotebookLM RAG (gary-context.md role map) + ASK the user zone/modality, write the file, then re-run.');
  process.exit(2);
}
// Generic LinkedIn geoIds of BIG zones (public LinkedIn ids — not candidate data). A configured `geo` wins.
const ZONE_GEO = { 'latin america': '91000005', 'united states': '103644278', canada: '101174742', 'european union': '91000000',
  'united kingdom': '101165590', worldwide: '92000000' };
const LOCS = [
  ...(CFG.locations || []).map((L) => ({ n: L.loc, g: /^\d+$/.test(String(L.geo || '')) ? String(L.geo) : ZONE_GEO[String(L.loc || '').toLowerCase()] })).filter((L) => L.g),
  ...(CFG.city && /^\d+$/.test(String(CFG.cityGeo || '')) ? [{ n: `${CFG.city} (on-site OK)`, g: String(CFG.cityGeo), onsite: true }] : []),
];
if (!LOCS.length) { console.error('⛔ EASYAPPLY-FILTERS: no location has a LinkedIn geoId (add `geo` per zone / `cityGeo`).'); process.exit(2); }
const ROLES = CFG.titles;
const url = (kw, g, onsite, start) =>
  `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(kw)}&geoId=${g}` +
  `&f_AL=true&f_JT=F&f_TPR=r604800&sortBy=DD${onsite ? '' : '&f_WT=2'}&start=${start}`;

const POSITIVE = new RegExp((CFG.positive || []).join('|') || '$^', 'i');
const REJECT = (CFG.reject || []).filter((r) => r.re && !/\{\{/.test(r.re)).map((r) => ({ re: new RegExp(r.re, 'i'), why: r.why }));
const REJECT_TITLE = (CFG.rejectTitles || []).length ? new RegExp(CFG.rejectTitles.join('|'), 'i') : null;
const titleWords = ROLES.flatMap((t) => String(t).toLowerCase().split(/[^a-z0-9+#.]+/)).filter((w) => w.length > 3 && !/^(developer|engineer|desarrollador|ingeniero|senior|junior)$/.test(w));
// Title fits = it names one of the user's roles / stack signals and none of the seniorities they excluded.
const titleFits = (t) => (POSITIVE.test(t) || titleWords.some((w) => t.toLowerCase().includes(w)))
  && !(REJECT_TITLE && REJECT_TITLE.test(t)) && !REJECT.some((r) => /junior|entry/i.test(r.why || '') && r.re.test(t));
const descDisqualifies = (d) => REJECT.some((r) => r.re.test(d));
// Comp floor ONLY if the user set one (comp is informational by default — CLAUDE.md). Any currency → USD/month.
const RATES = { usd: 1, us$: 1, $: 1, eur: 1.08, '€': 1.08, gbp: 1.27, '£': 1.27, cad: 0.73, mxn: 0.058, cop: 0.00025, ars: 0.001, brl: 0.18 };
const FLOOR = Number(CFG.minMonthlyUsd) || 0;
function compTooLow(d) {
  if (!FLOOR) return false;
  const re = /(usd|us\$|eur|gbp|cad|mxn|cop|ars|brl|[$€£])\s*([\d.,]{2,})\s*(k|mil|million|millones)?\s*(?:\/|per|al)?\s*(month|mo\b|mes|year|yr|annum|año|hour|hr|hora)?/gi;
  let m, lowest = Infinity;
  while ((m = re.exec(d))) {
    const cur = (m[1] || '$').toLowerCase();
    let amt = parseFloat(m[2].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));
    if (!isFinite(amt)) continue;
    if (/k|mil/i.test(m[3] || '')) amt *= 1000; if (/million|millones/i.test(m[3] || '')) amt *= 1e6;
    let usd = amt * (RATES[cur] || 1);
    const per = (m[4] || '').toLowerCase();
    if (/year|yr|annum|año/.test(per)) usd /= 12; else if (/hour|hr|hora/.test(per)) usd *= 160;
    if (usd > 200) lowest = Math.min(lowest, usd); // ignore tiny/garbage matches
  }
  return lowest !== Infinity && lowest < FLOOR; // only reject when a real figure is clearly below the user's floor
}
// CV to attach = the user's base variant PDF for the role family the title names (apply-kit / cv-builder output,
// gitignored). No variant file → don't upload (LinkedIn keeps the resume already on the profile).
let VARIANTS = [];
try { VARIANTS = Object.keys(JSON.parse(readFileSync(`${ROOT}/data/cv/base/cv-data.json`, 'utf8')).variants || {}); } catch {}
const cvFor = (t) => {
  const v = VARIANTS.find((x) => t.toLowerCase().includes(String(x).toLowerCase().split(/[^a-z]+/)[0])) || VARIANTS[0];
  const f = v && `${ROOT}/output/cv-variants/cv-base-${String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.pdf`;
  return f && existsSync(f) ? f : null;
};

const loadSeen = () => { try { return new Set(JSON.parse(readFileSync(SEEN_FILE, 'utf8'))); } catch { return new Set(); } };
const appliedCompanies = () => { try { return readFileSync(`${ROOT}/data/applications.md`, 'utf8').split('\n').filter(l => l.startsWith('|')).map(l => (l.split('|')[3] || '').trim().toLowerCase()).filter(Boolean); } catch { return []; } };

let browser;
for (let i = 0; i < 5; i++) {
  try { browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); break; }
  catch (e) { if (i === 4) { console.error('CDP down after 5 retries — relaunch the debug Chrome (engines/start-chrome-debug.cmd).'); process.exit(1); } await new Promise(r => setTimeout(r, 3500)); }
}
const ctx = browser.contexts()[0];
const log = (m) => console.log(m);
const seen = loadSeen();
const applied = appliedCompanies();

// PHASE 1 — collect candidate offer IDs (title-fit, not seen, not applied-company), in location order.
const scout = ctx.pages().find(p => p.url().includes('linkedin.com')) || await ctx.newPage();
const candidates = [];
outer:
for (const loc of LOCS) {
  for (const role of ROLES) {
    if (candidates.length >= TARGET * 3) break outer;
    try {
      await scout.goto(url(role, loc.g, loc.onsite, 0), { waitUntil: 'domcontentloaded', timeout: 40000 });
      await scout.waitForSelector('li[data-occludable-job-id]', { timeout: 12000 }).catch(() => {});
      await scout.waitForTimeout(1500);
      if (/\/authwall|\/login/.test(scout.url())) { log('login wall — STOP'); break outer; }
      for (let s = 0; s < 3; s++) { await scout.mouse.wheel(0, 1600).catch(() => {}); await scout.waitForTimeout(600); }
      const cards = await scout.$$eval('li[data-occludable-job-id]', els => els.map(li => ({
        id: li.getAttribute('data-occludable-job-id'),
        title: (li.querySelector('.job-card-list__title, [class*="job-card-list__title"], a strong, a')?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 70),
        company: (li.querySelector('.artdeco-entity-lockup__subtitle, [class*="subtitle"]')?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40),
        applied: /(^|\s)Applied(\s|$)|Solicitado|Application submitted/i.test(li.innerText || ''),
      })));
      for (const c of cards) {
        if (!c.id || seen.has(c.id)) continue;
        seen.add(c.id);
        if (c.applied) continue;                              // card already shows "Applied" → skip, next
        if (!titleFits(c.title)) continue;
        if (applied.includes(c.company.toLowerCase())) continue;
        candidates.push({ ...c, loc: loc.n });
        if (candidates.length >= TARGET * 3) break;
      }
      log(`[${loc.n} / ${role}] candidates so far: ${candidates.length}`);
    } catch (e) { log(`[${loc.n}/${role}] ${e.message.split('\n')[0]}`); }
  }
}
log(`\nCollected ${candidates.length} candidates. Filling up to ${TARGET} in PARALLEL tabs...\n`);

// fill one Easy Apply modal on a given page to the Submit step (don't submit). Returns outcome.
async function fillModal(page, meta) {
  const allUnknown = [];
  const fin = (o) => { recordUnknowns(meta.company, meta.title, `https://www.linkedin.com/jobs/view/${meta.id}/`, allUnknown); return o; };
  for (let step = 0; step < 8; step++) {
    const dlg = page.locator('div[role=dialog]').first();
    if (!(await dlg.count())) return fin('modal-closed');
    await page.waitForTimeout(1000);
    try { const { unknown } = await fillForm(dlg, page); for (const u of unknown) if (!allUnknown.find(x => x.label === u.label)) allUnknown.push(u); } catch {}
    const submit = dlg.getByRole('button', { name: /Submit application|Enviar solicitud/i }).first();
    if (await submit.count() && await submit.isVisible().catch(() => false)) return fin('READY-to-submit'); // leave open — his click
    const before = (await dlg.innerText().catch(() => '')).slice(0, 240);
    const next = dlg.getByRole('button', { name: /Next|Siguiente|Continue|Review|Revisar/i }).first();
    if (!(await next.count()) || !(await next.isVisible().catch(() => false))) return fin('stuck');
    await next.click({ timeout: 3500 }).catch(() => {});
    await page.waitForTimeout(1400);
    const err = await dlg.locator('[role=alert], .artdeco-inline-feedback--error, .fb-dash-form-element__error-text').first().count().catch(() => 0);
    if (err || (await dlg.innerText().catch(() => '')).slice(0, 240) === before) return fin('screening-question');
  }
  return fin('incomplete');
}

async function processOffer(c) {
  const page = await ctx.newPage();
  const r = { ...c, outcome: '', page };
  try {
    await page.goto(`https://www.linkedin.com/jobs/view/${c.id}/`, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForSelector('.jobs-apply-button, .job-details-jobs-unified-top-card__job-title', { timeout: 12000 }).catch(() => {});
    await page.waitForTimeout(2800);
    r.title = (await page.locator('.job-details-jobs-unified-top-card__job-title, .t-24').first().innerText({ timeout: 4000 }).catch(() => '')) || c.title;
    r.company = (await page.locator('.job-details-jobs-unified-top-card__company-name a').first().innerText({ timeout: 2500 }).catch(() => '')) || c.company;
    if (!titleFits(r.title)) { r.outcome = 'skip-fit'; await page.close(); return r; }
    const desc = await page.locator('#job-details, .jobs-description__content').first().innerText({ timeout: 3000 }).catch(() => '');
    if (descDisqualifies(desc) || compTooLow(desc)) { r.outcome = compTooLow(desc) ? 'skip-comp' : 'skip-reqs'; await page.close(); return r; }
    if (await page.getByText(/^Applied\b|Solicitado/i).first().count().catch(() => 0)) { r.outcome = 'already-applied'; await page.close(); return r; }
    // Easy Apply button — wait + retry (in parallel tabs it renders slower); broaden the selector.
    const easyBtn = page.locator('.jobs-apply-button, button[aria-label*="Easy Apply" i]').filter({ hasText: /Easy Apply|Solicitud sencilla/i }).first();
    let hasEasy = false;
    for (let k = 0; k < 4; k++) { if (await easyBtn.count().catch(() => 0)) { hasEasy = true; break; } await page.waitForTimeout(1200); }
    if (!hasEasy) {
      // is there ANY apply button (i.e. external apply)? distinguish "external" from "not loaded"
      const anyApply = await page.locator('.jobs-apply-button, button[aria-label*="apply" i]').first().count().catch(() => 0);
      r.outcome = anyApply ? 'no-easyapply' : 'apply-not-loaded'; await page.close(); return r;
    }
    await easyBtn.click({ timeout: 6000 });
    await page.waitForSelector('div[role=dialog]', { timeout: 10000 }).catch(() => {});
    try { const fi = page.locator('div[role=dialog] input[type=file]').first(); const cv = cvFor(r.title); if (cv && await fi.count()) await fi.setInputFiles(cv, { timeout: 3000 }); } catch {}
    r.outcome = await fillModal(page, r);
    if (r.outcome !== 'READY-to-submit') { // not ready → record + close the tab to keep things clean
      try { await page.keyboard.press('Escape'); await page.waitForTimeout(500); const dq = page.getByRole('button', { name: /Discard|Descartar|Save|Guardar/i }).first(); if (await dq.count()) await dq.click({ timeout: 1500 }).catch(() => {}); await page.close(); } catch {}
    }
    return r; // READY ones keep their tab+modal OPEN for the user
  } catch (e) { r.outcome = 'error:' + e.message.split('\n')[0].slice(0, 30); try { await page.close(); } catch {} return r; }
}

// PHASE 2 — process candidates with a concurrency pool of TARGET; stop when TARGET are READY.
const ready = []; const queue = [...candidates]; let active = 0;
await new Promise((resolve) => {
  const pump = () => {
    if (ready.length >= TARGET || (queue.length === 0 && active === 0)) return resolve();
    while (active < CONCURRENCY && queue.length && ready.length < TARGET) {
      const c = queue.shift(); active++;
      processOffer(c).then((r) => {
        active--;
        if (r.outcome === 'READY-to-submit') { ready.push(r); log(`  ✅ LISTA (pestaña abierta): ${r.company} | ${r.title.slice(0, 38)}  [${ready.length}/${TARGET}]`); }
        else log(`  ⤷ ${r.outcome}: ${r.company || c.company} | ${(r.title || c.title).slice(0, 30)}`);
        pump();
      });
    }
  };
  pump();
});

writeFileSync(SEEN_FILE, JSON.stringify([...seen]));
console.log(`\n=== ${ready.length}/${TARGET} LISTAS para tu Submit (cada una en su pestaña abierta) ===`);
ready.forEach(r => console.log(`  ✅ ${r.company} | ${r.title.slice(0, 45)} | https://www.linkedin.com/jobs/view/${r.id}/`));
console.log(`(seen persistido: ${seen.size} ofertas ya procesadas — la próxima corrida continúa, no reprocesa)`);
process.exit(0);
