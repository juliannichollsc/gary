#!/usr/bin/env node
// torre-jobs.mjs — Torre (torre.ai) mapping bot, 0 tokens, MAP ONLY (apply: manual — Torre's terms C.3 forbid automating
// applications). Live-mapped 2026-12-17 on the user's logged-in tab:
//   · Torre's web app is FLUTTER (everything drawn on a <canvas>, body text empty) → no DOM to read.
//   · Its results come from a same-origin XHR the app itself makes: POST /api/search/opportunities/_search
//     (purpose=job_search.results, size=20) with body {"and":[{"bestfor":{username,…}},{"status":{"code":"open"}}]} →
//     { total, results[], pagination.next } — Torre's OWN ranking for the user ("best for me": the CV, compensation,
//     location/remote and languages the user set in Torre). Ranked by match, NOT by date.
// STRATEGY (judge 2026-12-17, option C "passive hybrid"): the bot never calls Torre's API itself and never forges headers
// (robots.txt disallows /app + the API; terms B.6.9/B.8). It only does what the user does — scrolls the results list in
// the user's own tab — and READS the JSON the Torre app fetches for itself (page.on('response')). Torre's personalization
// replaces keyword searches: 0 searches by default (the "best for me" feed IS the search) → far fewer requests.
// Pacing: one page (20 offers) at a time — scroll to the bottom, click › like a person — 8–15 s reading time per page,
// ≤ --max-batches 10 (≤200 offers), ≤2 runs/day.
// Gates (deterministic, from config/easyapply-filter.json via offer-reader's buildGates/regionGate): status open, deadline
// not past, title reject, region-lock (place.anywhere / remote in the user's region keep; locked elsewhere / on-site
// outside the user's city drop), ≤ --max-age days by `created` (default 14 for Torre — owner decision 2026-12-17; older
// OPEN offers are counted as `stale`, not mapped). Torre's match score (min–max) is kept for ordering; --min-match N filters (default 0).
// Block (401/403/429 on the search XHR, sign-in redirect, 3 empty batches) → output/board-sweep/torre-block.json, no
// retry the same day. Output: output/board-sweep/torre-jobs.json (board-sweep shape) → source-boards triage → CANAL Torre.
// Usage: node engines/torre-jobs.mjs [--max-batches 10] [--max-age 14] [--min-match 0] [--dry-run] [--port 9333]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { acquireSiteLock } from './_site-lock.mjs';
import { breathe, machinePace } from './_machine-guard.mjs';
import { CONNECTIONS, verifyPage } from './connections.mjs';
import { buildGates, regionGate } from './offer-reader.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const MAX_BATCHES = Math.max(1, Math.min(20, parseInt(arg('--max-batches', '10'), 10) || 10));
// Owner decision 2026-12-17: Torre keeps offers OPEN for weeks and ranks by match (top 60: 1 ≤7 d, 49 at 8–14 d) →
// Torre's recency window is 14 days (config `torreMaxAge` overrides; --max-age wins).
let CFG0 = {}; try { CFG0 = JSON.parse(readFileSync('config/easyapply-filter.json', 'utf8')); } catch {}
const MAX_AGE = parseInt(arg('--max-age', String(Number(CFG0.torreMaxAge) || 14)), 10);
const MIN_MATCH = parseFloat(arg('--min-match', '0')) || 0;
const DRY = argv.includes('--dry-run');
const PORT = arg('--port', process.env.GARY_BROWSER_PORT || '9333');
const DIR = 'output/board-sweep', OUT = `${DIR}/torre-jobs.json`, BLOCK = `${DIR}/torre-block.json`, SEEN = `${DIR}/torre-seen.json`;
const RESULTS_URL = 'https://torre.ai/app/search-job?phase=results';
const today = new Date().toLocaleDateString('sv');
const readJ = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
mkdirSync(DIR, { recursive: true });

// ── pure mapping (exported for the offline test) ─────────────────────────────────────────────────────────────────
export const offerUrl = (r) => `https://torre.ai/post/${encodeURIComponent(r.id)}`;
export function placeText(r) {
  const p = r.place || {};
  const locs = (r.locations || []).map((l) => (typeof l === 'string' ? l : l?.name || l?.city || l?.country || '')).filter(Boolean);
  const tz = (r.timezones || []).map((t) => (typeof t === 'string' ? t : t?.name || '')).filter(Boolean);
  if (p.anywhere || p.locationType === 'remote_anywhere') return 'Remote (anywhere)';
  const where = [...locs, ...(tz.length ? [`timezones: ${tz.join(', ')}`] : [])].join(' · ');
  if (p.remote || r.remote) return `Remote${where ? ` — ${where}` : ''}`;
  return where || (p.locationType ? String(p.locationType).replace(/_/g, ' ') : '');
}
export function matchOf(r) {
  const s = r._meta?.scorer;
  if (!s || typeof s.score !== 'number') return null;
  return { min: Math.round(s.score * 100), max: Math.round((s.max ?? 1) * 100) };
}
export function compText(r) {
  const c = r.compensation;
  if (!c || c.visible === false || !c.data) return '';
  const d = c.data, k = (n) => (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
  if (!d.minAmount && !d.maxAmount) return d.negotiable ? 'negotiable' : '';   // "Submit your quote" offers carry 0
  const amt = d.minAmount && d.maxAmount && d.maxAmount !== d.minAmount ? `${k(d.minAmount)}–${k(d.maxAmount)}` : k(d.minAmount || d.maxAmount || 0);
  return `${d.currency || ''} ${amt}/${d.periodicity || ''}${d.negotiable ? ' (negotiable)' : ''}`.trim();
}
export const ageDays = (iso, now = Date.now()) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? Math.floor((now - t) / 864e5) : null; };

export function judge(r, G, { maxAge = 7, minMatch = 0, now = Date.now() } = {}) {
  if (r.status && r.status !== 'open') return { out: `status ${r.status}` };
  if (r.deadline && Date.parse(r.deadline) < now) return { out: 'deadline passed' };
  const title = r.objective || '';
  const tWhy = G.titleReject(title);
  if (tWhy) return { out: `title: ${tWhy}` };
  const where = placeText(r);
  const remote = !!(r.remote || r.place?.remote);
  const rg = regionGate({ location: where, mode: remote ? 'remote' : (r.place?.locationType || ''), remote }, G);
  if (rg.drop) return { out: rg.why };
  const m = matchOf(r);
  if (minMatch && m && m.min < minMatch) return { out: `match ${m.min}% < ${minMatch}%` };
  const age = ageDays(r.created, now);
  if (age != null && age > maxAge) return { stale: true, out: `open but posted ${age} d ago (> ${maxAge} d)` };
  return { keep: true, note: [rg.note, age == null ? 'fecha sin verificar' : ''].filter(Boolean).join(' · ') };
}

export function toJob(r, note = '') {
  const m = matchOf(r);
  return {
    site: 'torre', kw: '(Torre best-for-me feed)', url: offerUrl(r), id: r.id,
    title: r.objective || '', company: r.organizations?.[0]?.name || '', location: placeText(r),
    posted: r.created || '', postedDays: ageDays(r.created), deadline: r.deadline || null,
    salary: compText(r), commitment: r.commitment || r.type || '',
    match: m ? `${m.min}–${m.max}%` : '', matchMin: m?.min ?? null,
    quickApply: !!r.quickApply, external: !!r.external, applications: r.finishedApplications ?? null,
    description: String(r.tagline || '').slice(0, 600), skills: (r.skills || []).map((s) => s.name).slice(0, 12),
    apply: 'manual', note, mapped: today,
  };
}

// ── run ──────────────────────────────────────────────────────────────────────────────────────────────────────────
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const blk = readJ(BLOCK, null);
  if (blk && blk.date === today) { console.error(`⛔ torre blocked earlier today (${blk.reason}). Not retrying until tomorrow.`); process.exit(2); }
  let CFG = {};
  try { CFG = JSON.parse(readFileSync('config/easyapply-filter.json', 'utf8')); } catch { console.error('⛔ config/easyapply-filter.json missing — generate the user\'s filters first.'); process.exit(2); }
  const G = buildGates(CFG, { maxAge: MAX_AGE });
  await acquireSiteLock('torre.ai');
  let browser;
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { console.error(`CDP ${PORT} down — start the automation Chrome first.`); process.exit(1); }
  const ctx = browser.contexts()[0];
  let page = ctx.pages().find((p) => p.url().startsWith('https://torre.ai/app/search-job')), opened = false;
  const nap = async (a, b) => { await page.waitForTimeout(Math.round((a + Math.random() * (b - a)) * 1000 * machinePace())); await breathe(); };

  const batches = [];
  let blockReason = '';
  const onResp = async (resp) => {
    const u = resp.url();
    if (!/^https:\/\/torre\.ai\/api\/search\/opportunities\/_search/.test(u)) return;
    if ([401, 403, 429].includes(resp.status())) { blockReason = `HTTP ${resp.status()} on the results feed`; return; }
    try { const j = await resp.json(); if (Array.isArray(j?.results)) batches.push({ total: j.total, results: j.results, next: j.pagination?.next || null }); } catch {}
  };
  if (!page) { page = await ctx.newPage(); opened = true; }
  page.on('response', onResp);
  await page.bringToFront().catch(() => {});
  // load (or reload) the results so the app fetches batch 1 — the same thing the user sees when opening the page
  await page.goto(RESULTS_URL, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  if (/\/(signin|login|signup)/i.test(page.url())) blockReason = 'sign-in wall';
  const sess = await verifyPage(page, CONNECTIONS.find((c) => c.site === 'Torre'));
  if (!sess.yes) {
    console.error(`⏸ TORRE-LOGIN-NEEDED: no Torre session in the automation browser (${sess.how}). Ask the user to sign in from Conexiones → Torre → Conectar, then run this again.`);
    if (opened) await page.close().catch(() => {});
    await browser.close(); process.exit(6);
  }
  for (let i = 0; i < 20 && !batches.length && !blockReason; i++) await page.waitForTimeout(1000);

  // PAGINATION (live-mapped 2026-12-17): results come 20 per page with "‹ Showing results 21 - 40 of around N ›" at the
  // bottom of the results column. Flutter draws on a canvas, so the bot turns on Flutter's own ACCESSIBILITY layer (the
  // "Enable accessibility" placeholder a screen reader uses) to find the › button, scrolls down like a person until it is
  // on screen and clicks it — every page is still fetched by the Torre app itself.
  await page.evaluate(() => document.querySelector('flt-semantics-placeholder')?.click()).catch(() => {});
  const vp = await page.evaluate(() => [innerWidth, innerHeight]);
  const colX = Math.round(vp[0] * (vp[0] > 760 ? 0.74 : 0.5)), colY = Math.round(vp[1] * 0.6);
  const nextArrow = () => page.evaluate(([w, h]) => {
    const b = [...document.querySelectorAll('flt-semantics[role="button"], [role="button"]')]
      .map((n) => ({ l: (n.getAttribute('aria-label') || n.innerText || '').trim(), r: n.getBoundingClientRect() }))
      .filter((x) => !x.l && x.r.width >= 24 && x.r.width <= 64 && x.r.y > h * 0.55 && x.r.x > w * (w > 760 ? 0.5 : 0) && x.r.y < h - 40);
    if (!b.length) {
      // page 1: the whole row "Showing results 1 - 20 of around N ›" is ONE merged button → click where its › sits
      const row = [...document.querySelectorAll('flt-semantics[role="button"], [role="button"]')]
        .map((n) => ({ l: n.getAttribute('aria-label') || n.innerText || '', r: n.getBoundingClientRect() }))
        .find((x) => /showing results/i.test(x.l) && x.r.y > h * 0.55 && x.r.y < h - 40);
      return row ? { x: row.r.x + row.r.width * 0.78, y: row.r.y + row.r.height / 2, n: 1, merged: true } : null;
    }
    const rowY = Math.max(...b.map((x) => x.r.y));
    const row = b.filter((x) => Math.abs(x.r.y - rowY) < 6).sort((p, q) => p.r.x - q.r.x);
    const pick = row.length >= 2 ? row.at(-1) : row[0];   // ‹ … ›  → the rightmost is "next"; page 1 shows only ›
    return { x: pick.r.x + pick.r.width / 2, y: pick.r.y + pick.r.height / 2, n: row.length };
  }, vp).catch(() => null);
  let stuck = 0;
  while (batches.length < MAX_BATCHES && !blockReason) {
    if (batches.at(-1) && !batches.at(-1).next) break;              // Torre says there is no next page
    const before = batches.length;
    await nap(8, 15);                                               // reading time on this page
    await page.mouse.move(colX + Math.round(Math.random() * 40 - 20), colY + Math.round(Math.random() * 40 - 20));
    let arrow = null;
    for (let w = 0; w < 25 && !arrow; w++) {                        // scroll down to the pagination row
      await page.mouse.wheel(0, 600 + Math.round(Math.random() * 500));
      await page.waitForTimeout(350 + Math.round(Math.random() * 450));
      arrow = await nextArrow();
    }
    if (!arrow) { console.log('  · pagination arrow not found (end of the list or layout changed)'); break; }
    await page.waitForTimeout(500 + Math.round(Math.random() * 700));
    await page.mouse.click(Math.round(arrow.x), Math.round(arrow.y));
    for (let i = 0; i < 15 && batches.length === before && !blockReason; i++) await page.waitForTimeout(1000);
    if (batches.length === before) { if (++stuck >= 2) break; } else stuck = 0;
  }
  page.off('response', onResp);

  // ── map + gates + dedup ──
  const seen = readJ(SEEN, {});
  const master = existsSync('data/offers-master.md') ? readFileSync('data/offers-master.md', 'utf8') : '';
  const prev = readJ(OUT, { jobs: [] });
  const byUrl = new Map((prev.jobs || []).filter((j) => j.mapped === today).map((j) => [j.url, j]));
  const c = { results: 0, kept: 0, stale: 0, out: 0, dup: 0, inMap: 0 };
  const outs = {};
  for (const b of batches) for (const r of b.results) {
    if (!r?.id) continue;
    c.results++;
    const url = offerUrl(r);
    if (master.includes(url) || master.includes(`torre.ai/post/${r.id}`)) { c.inMap++; continue; }
    if (byUrl.has(url)) { c.dup++; continue; }
    const v = judge(r, G, { maxAge: MAX_AGE, minMatch: MIN_MATCH });
    if (v.keep) { byUrl.set(url, toJob(r, v.note)); c.kept++; }
    else if (v.stale) c.stale++;
    else { c.out++; const k = v.out.replace(/\d+/g, 'N').slice(0, 50); outs[k] = (outs[k] || 0) + 1; }
    seen[r.id] = { v: v.keep ? 'mapped' : v.out, at: seen[r.id]?.at || new Date().toISOString() };
  }
  const jobs = [...byUrl.values()].sort((a, b) => (b.matchMin ?? -1) - (a.matchMin ?? -1));
  const total = batches[0]?.total ?? null;
  if (!batches.length && !blockReason) blockReason = '';
  if (blockReason) writeFileSync(BLOCK, JSON.stringify({ site: 'torre', date: today, reason: blockReason }, null, 2));
  if (!DRY) {
    writeFileSync(OUT, JSON.stringify({ site: 'torre', updated: new Date().toISOString(), keywords: ['(Torre best-for-me feed)'], total, jobs }, null, 2));
    writeFileSync(SEEN, JSON.stringify(seen, null, 2));
  }
  console.log(`Torre feed: ${batches.length} batch(es) of the user's "best for me" ranking (≈${total ?? '?'} open offers) · ${c.results} read → ${c.kept} kept (≤${MAX_AGE} d) · ${c.stale} open but older than ${MAX_AGE} d · ${c.out} out by gates · ${c.inMap} already in the map · ${c.dup} dup`);
  if (Object.keys(outs).length) console.log(`  out: ${Object.entries(outs).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k} ×${n}`).join(' · ')}`);
  if (blockReason) console.error(`\n⛔ TORRE-BLOCK: ${blockReason}. Progress saved. Do NOT retry today.`);
  else if (!batches.length) console.error('⚠ BOARD-BETA torre: the results feed answered nothing — check the page in the automation Chrome (selectors/flow changed?).');
  console.log(`${DRY ? '(dry run — nothing written) ' : ''}Saved → ${OUT} (${jobs.length} offers today; apply: manual — the user applies in Torre)`);
  if (opened) await page.close().catch(() => {});
  await browser.close();
}
