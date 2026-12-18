#!/usr/bin/env node
// wellfound-jobs.mjs — Wellfound (wellfound.com) mapping bot, 0 tokens, MAP ONLY (apply: manual). Live-mapped
// 2026-12-17 on the user's logged-in tab:
//   · /jobs (logged in) = the USER's saved search on Wellfound (roles, location, salary floor, skills, job type, remote
//     culture — set by the user in Wellfound) with Wellfound's own location gate ("Hiding jobs that do not accept
//     applications from your location"). That search IS the query → 0 keyword searches from GARY.
//   · Server-rendered React (Next.js): company blocks [data-testid="job-listing-list"] → job links
//     a[class*="styles_jobLink"] with title / location spans / compensation / "Posted N … ago"; header badge
//     "Apply on Wellfound" vs the company's site. More results load as the user scrolls (the app fetches them itself).
// STRATEGY: reuse the user's /jobs tab, reload it once, scroll like a person (8–15 s per load), read the DOM. Never our own
// calls to Wellfound's GraphQL, never forged headers. Wellfound is protected by an anti-bot service: a captcha/403/429 →
// output/board-sweep/wellfound-block.json, no retry the same day. ≤ --max-loads 10 scroll loads per run.
// Gates (deterministic, offer-reader buildGates/regionGate over config/easyapply-filter.json): title reject, region-lock,
// ≤ --max-age days by the card's "Posted …" (default 7, GARY's rule; older ones are counted as `stale`, not mapped).
// Output: output/board-sweep/wellfound-jobs.json (board-sweep shape) → source-boards triage → CANAL Wellfound.
// Usage: node engines/wellfound-jobs.mjs [--max-loads 10] [--max-age 7] [--dry-run] [--port 9333]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { acquireSiteLock } from './_site-lock.mjs';
import { breathe, machinePace } from './_machine-guard.mjs';
import { CONNECTIONS, verifyPage } from './connections.mjs';
import { buildGates, regionGate } from './offer-reader.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const MAX_LOADS = Math.max(0, Math.min(25, parseInt(arg('--max-loads', '10'), 10)));
const MAX_AGE = parseInt(arg('--max-age', '7'), 10);
const DRY = argv.includes('--dry-run');
const PORT = arg('--port', process.env.GARY_BROWSER_PORT || '9333');
const DIR = 'output/board-sweep', OUT = `${DIR}/wellfound-jobs.json`, BLOCK = `${DIR}/wellfound-block.json`, SEEN = `${DIR}/wellfound-seen.json`;
const JOBS_URL = 'https://wellfound.com/jobs';
const today = new Date().toLocaleDateString('sv');
const readJ = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
mkdirSync(DIR, { recursive: true });

// "Posted today / yesterday / 3 days ago / 2 weeks ago / 3 months ago / about 1 year ago"
export function postedDays(t) {
  const s = String(t || '').toLowerCase();
  if (/today|just now|hours? ago|minutes? ago/.test(s)) return 0;
  if (/yesterday/.test(s)) return 1;
  const m = s.match(/(\d+|an?|one)\s*(day|week|month|year)/);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]) ? +m[1] : 1;
  return n * ({ day: 1, week: 7, month: 30, year: 365 })[m[2]];
}

// In-page extractor (runs in the browser; exported for the offline test).
export const EXTRACT = () => {
  const out = [], seen = new Set();
  for (const a of document.querySelectorAll('a[href^="/jobs/"], a[href*="wellfound.com/jobs/"]')) {
    const href = a.getAttribute('href') || '';
    const m = href.match(/\/jobs\/(\d+)(-[^?#]*)?/);
    if (!m || seen.has(m[1])) continue;
    const r = a.getBoundingClientRect();
    if (!r.width || !r.height) continue;                                  // hidden → skip
    seen.add(m[1]);
    const q = (sel) => a.querySelector(sel);
    const txt = (el) => (el?.innerText || '').replace(/\s+/g, ' ').trim();
    // company = the shortest non-empty /company/ link text of the nearest ancestor that has one (header "MOLTEN Cloud")
    let block = a.parentElement, company = '';
    for (let i = 0; i < 8 && block && !company; i++, block = block.parentElement) {
      const names = [...block.querySelectorAll('a[href^="/company/"]')].map((x) => (x.innerText || '').split('\n')[0].trim()).filter(Boolean);
      if (names.length) company = names.sort((p, q) => p.length - q.length)[0];
    }
    const badge = txt(a.closest('[data-testid="job-listing-list"]')?.querySelector('header'));
    out.push({
      id: m[1], url: `https://wellfound.com/jobs/${m[1]}${m[2] || ''}`,
      title: txt(q('[class*="styles_title"]')) || txt(a).slice(0, 140),
      company: company.slice(0, 80),
      locations: [...a.querySelectorAll('[class*="styles_location"]:not([class*="styles_locations"])')].map(txt).filter((x) => x && x !== 'More'),
      compensation: txt(q('[class*="styles_compensation"]')),
      posted: (txt(a).match(/posted[^|]*?ago|posted today|posted yesterday|reposted[^|]*?ago/i) || [''])[0],
      applyOnWellfound: /apply on wellfound/i.test(badge),
    });
  }
  return out;
};

// `eligible` = the page shows Wellfound's own banner "Hiding jobs that do not accept applications from your location":
// every remote card listed already accepts the user's location → no region drop for remote cards (on-site still city-gated).
export function judge(c, G, { maxAge = 7, eligible = false } = {}) {
  const tWhy = G.titleReject(c.title);
  if (tWhy) return { out: `title: ${tWhy}` };
  const locs = c.locations || [];
  const remote = locs.some((l) => /remote/i.test(l));
  const where = locs.filter((l) => !/^remote( only)?$/i.test(l)).join(', ');
  const rg = regionGate({ location: remote ? (where ? `Remote — ${where}` : 'Remote') : where, mode: remote ? 'remote' : 'on-site', remote }, G);
  if (rg.drop && !(eligible && remote)) return { out: rg.why };
  const age = postedDays(c.posted);
  if (age != null && age > maxAge) return { stale: true, out: `posted ${age} d ago (> ${maxAge} d)` };
  return { keep: true, note: [rg.drop ? 'Wellfound: acepta tu ubicación' : rg.note, age == null ? 'fecha sin verificar' : ''].filter(Boolean).join(' · ') };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const blk = readJ(BLOCK, null);
  if (blk && blk.date === today) { console.error(`⛔ wellfound blocked earlier today (${blk.reason}). Not retrying until tomorrow.`); process.exit(2); }
  let CFG = {};
  try { CFG = JSON.parse(readFileSync('config/easyapply-filter.json', 'utf8')); } catch { console.error('⛔ config/easyapply-filter.json missing — generate the user\'s filters first.'); process.exit(2); }
  const G = buildGates(CFG, { maxAge: MAX_AGE });
  await acquireSiteLock('wellfound.com');
  let browser;
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { console.error(`CDP ${PORT} down — start the automation Chrome first.`); process.exit(1); }
  const ctx = browser.contexts()[0];
  let page = ctx.pages().find((p) => /^https:\/\/wellfound\.com\/jobs(\?|$|\/?$)/.test(p.url())), opened = false;
  if (!page) { page = await ctx.newPage(); opened = true; }
  const nap = async (a, b) => { await page.waitForTimeout(Math.round((a + Math.random() * (b - a)) * 1000 * machinePace())); await breathe(); };
  let blockReason = '';
  page.on('response', (r) => {
    if (r.request().resourceType() !== 'document' && !/\/graphql/.test(r.url())) return;
    if (!/wellfound\.com/.test(r.url())) return;
    if ([403, 429].includes(r.status())) blockReason = `HTTP ${r.status()} on ${new URL(r.url()).pathname}`;
  });
  await page.bringToFront().catch(() => {});
  await page.goto(JOBS_URL, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const challenged = () => page.evaluate(() => !!document.querySelector('iframe[src*="captcha-delivery.com"], iframe[src*="challenges.cloudflare.com"]') || /are you a robot|verify you are human|access denied/i.test(document.title + ' ' + (document.body?.innerText || '').slice(0, 600))).catch(() => false);
  if (await challenged()) blockReason = 'anti-bot challenge';
  if (!blockReason) {
    const sess = await verifyPage(page, CONNECTIONS.find((c) => c.site === 'Wellfound'));
    if (!sess.yes) {
      console.error(`⏸ WELLFOUND-LOGIN-NEEDED: no Wellfound session in the automation browser (${sess.how}). Ask the user to sign in from Conexiones → Wellfound → Conectar, then run this again.`);
      if (opened) await page.close().catch(() => {});
      await browser.close(); process.exit(6);
    }
  }
  const eligible = await page.evaluate(() => /hiding jobs that do not accept applications from your location/i.test(document.body?.innerText || '')).catch(() => false);
  const header = await page.evaluate(() => (document.body?.innerText || '').match(/(\d[\d,.]*)\s+results?/i)?.[1] || null).catch(() => null);
  let cards = blockReason ? [] : await page.evaluate(EXTRACT).catch(() => []);
  let loads = 0, still = 0;
  while (!blockReason && loads < MAX_LOADS && still < 2) {           // more results load as the user scrolls
    const before = cards.length;
    await nap(8, 15);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 700 + Math.round(Math.random() * 600)); await page.waitForTimeout(500 + Math.round(Math.random() * 700)); }
    await page.waitForTimeout(1500);
    if (await challenged()) { blockReason = 'anti-bot challenge'; break; }
    cards = await page.evaluate(EXTRACT).catch(() => cards);
    loads++;
    still = cards.length > before ? 0 : still + 1;
  }

  const seen = readJ(SEEN, {});
  const master = existsSync('data/offers-master.md') ? readFileSync('data/offers-master.md', 'utf8') : '';
  const prev = readJ(OUT, { jobs: [] });
  const byUrl = new Map((prev.jobs || []).filter((j) => j.mapped === today).map((j) => [j.url, j]));
  const c = { read: cards.length, kept: 0, stale: 0, out: 0, inMap: 0 };
  const outs = {};
  for (const card of cards) {
    if (master.includes(`wellfound.com/jobs/${card.id}`)) { c.inMap++; continue; }
    const v = judge(card, G, { maxAge: MAX_AGE, eligible });
    if (v.keep) {
      byUrl.set(card.url, { site: 'wellfound', kw: '(Wellfound saved search)', url: card.url, id: card.id, title: card.title, company: card.company,
        location: card.locations.join(', '), salary: card.compensation, posted: card.posted, postedDays: postedDays(card.posted),
        applyOnWellfound: card.applyOnWellfound, apply: 'manual', note: v.note, mapped: today });
      c.kept++;
    } else if (v.stale) c.stale++;
    else { c.out++; const k = v.out.replace(/\d+/g, 'N').slice(0, 50); outs[k] = (outs[k] || 0) + 1; }
    seen[card.id] = { v: v.keep ? 'mapped' : v.out, at: seen[card.id]?.at || new Date().toISOString() };
  }
  if (blockReason) writeFileSync(BLOCK, JSON.stringify({ site: 'wellfound', date: today, reason: blockReason }, null, 2));
  const jobs = [...byUrl.values()];
  if (!DRY) {
    writeFileSync(OUT, JSON.stringify({ site: 'wellfound', updated: new Date().toISOString(), keywords: ['(Wellfound saved search)'], results: header, jobs }, null, 2));
    writeFileSync(SEEN, JSON.stringify(seen, null, 2));
  }
  console.log(`Wellfound: the user's saved search shows ${header ?? '?'} result(s) · ${loads} scroll load(s) · ${c.read} cards read → ${c.kept} kept (≤${MAX_AGE} d) · ${c.stale} older · ${c.out} out by gates · ${c.inMap} already in the map`);
  if (Object.keys(outs).length) console.log(`  out: ${Object.entries(outs).map(([k, n]) => `${k} ×${n}`).join(' · ')}`);
  if (blockReason) console.error(`\n⛔ WELLFOUND-BLOCK: ${blockReason}. Progress saved. Do NOT retry today.`);
  else if (!cards.length) console.error('⚠ BOARD-BETA wellfound: 0 cards — the saved search is empty or the layout changed (check the tab).');
  console.log(`${DRY ? '(dry run — nothing written) ' : ''}Saved → ${OUT} (${jobs.length} offers today; apply: manual)`);
  if (opened) await page.close().catch(() => {});
  await browser.close();
}
