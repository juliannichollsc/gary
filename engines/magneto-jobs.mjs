#!/usr/bin/env node
// magneto-jobs.mjs — Magneto (magneto365.com, Colombia) mapping bot, 0 tokens, MAP ONLY (apply: manual). Live-mapped
// 2026-12-18 on the user's logged-in tab:
//   · robots.txt (www.magneto365.com) allows every PATH and forbids query strings (`Disallow: /*?`, except
//     `paginator[page]`); profile.magneto365.com is `Disallow: /` → the bot only opens the PATH search
//     `/<cc>/trabajos/buscar/<slug>` (200, cards + "N cupos"), never `?q=` URLs, never the profile area.
//   · The SEO listing `/co/trabajos/ofertas-empleo-trabajo-remoto` answered 500 "Algo salió mal" (site-side) → not used.
//   · The page's own app fetches `api.magneto365.com/jobs/v1/jobs/search` (20 rows/page: id, title, jobSlug, cities,
//     isRemote, salary/toAgree, publishDate, expirationDate, companyName, confidential, isApplied, keywords, skills…).
//     Pagination = the page-number links `?paginator[page]=N` (the ONE query string robots.txt allows); the "Ver Más (N)"
//     button is the "frequent searches" expander, NOT pagination — never clicked.
// STRATEGY (passive, like torre-jobs): reuse the user's Magneto tab, open the path search per keyword, scroll like a person,
// click the next page number ≤ --pages (only while the last page came back full, 20 rows), and READ the JSON the Magneto
// app fetched for itself (page.on('response')). The bot never
// calls the API itself and never forges headers. Plain HTTP (curl) gets 500 → never retried with browser-like headers.
// Pacing (session boards): results page 8–15 s · between keywords 45–90 s · ≤ --max-kw keywords (default 4) · ≤2 runs/day.
// 401/403/429 on the page or the search API, or a login wall → output/board-sweep/magneto-block.json, no retry today.
// Gates (deterministic, offer-reader buildGates/regionGate over config/easyapply-filter.json — nothing about the user here):
// published + not expired · not already applied (isApplied) · title reject · stack signal (title + keywords + skills +
// description) · region-lock (isRemote → "Remote — <country>"; otherwise its cities must hold the user's city) ·
// ≤ --max-age days by publishDate (default 7; older = `stale`, not mapped).
// Keywords: --kw "a,b" · else config `localTitles` (the CV titles in the language of the user's local boards, written by
// the LM from the RAG) · else config `titles`. Output: output/board-sweep/magneto-jobs.json (board-sweep shape) →
// source-boards triage → `## CANAL Magneto`.
// Usage: node engines/magneto-jobs.mjs [--kw "a,b"] [--max-kw 4] [--pages 2] [--max-age 7] [--country co] [--dry-run] [--port 9333]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { acquireSiteLock } from './_site-lock.mjs';
import { breathe, machinePace } from './_machine-guard.mjs';
import { CONNECTIONS, verifyPage } from './connections.mjs';
import { buildGates, regionGate } from './offer-reader.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const MAX_KW = Math.max(1, Math.min(8, parseInt(arg('--max-kw', '4'), 10)));
const PAGES = Math.max(1, Math.min(5, parseInt(arg('--pages', '2'), 10)));
const MAX_AGE = parseInt(arg('--max-age', '7'), 10);
const CC = String(arg('--country', 'co')).toLowerCase().replace(/[^a-z]/g, '').slice(0, 2) || 'co';
const DRY = argv.includes('--dry-run');
const PORT = arg('--port', process.env.GARY_BROWSER_PORT || '9333');
const DIR = 'output/board-sweep', OUT = `${DIR}/magneto-jobs.json`, BLOCK = `${DIR}/magneto-block.json`, SEEN = `${DIR}/magneto-seen.json`;
const API = /^https:\/\/api\.magneto365\.com\/jobs\/v1\/jobs\/search\?/;
const today = new Date().toLocaleDateString('sv');
const readJ = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
mkdirSync(DIR, { recursive: true });

export const slugOf = (kw) => String(kw).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const searchUrl = (kw, cc = 'co') => `https://www.magneto365.com/${cc}/trabajos/buscar/${slugOf(kw)}`;
export const jobUrl = (row, cc = 'co') => `https://www.magneto365.com/${cc}/empleos/${row.jobSlug || row.id}`;
const COUNTRY = { co: 'Colombia', mx: 'Mexico', pe: 'Peru', cl: 'Chile', ec: 'Ecuador', ar: 'Argentina' };
const stripHtml = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
export const daysSince = (iso, now = Date.now()) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86400000)) : null; };

// One API row → { keep, note } | { stale } | { out }. Exported for the offline test.
export function judge(r, G, { maxAge = 7, cc = 'co', now = Date.now() } = {}) {
  if (r.status && r.status !== 'published') return { out: `status ${r.status}` };
  const exp = Date.parse(r.expirationDate || '');
  if (Number.isFinite(exp) && exp < now) return { out: 'expired' };
  if (r.isApplied) return { out: 'ya aplicada (Magneto)' };
  const tWhy = G.titleReject(r.title);
  if (tWhy) return { out: `title: ${tWhy}` };
  const hay = [r.title, ...(r.keywords || []), ...(r.skills || []).map((s) => s?.name), stripHtml(r.description).slice(0, 4000)].join(' · ');
  const sWhy = G.prefilter(hay);
  if (sWhy) return { out: sWhy };
  const country = COUNTRY[cc] || cc.toUpperCase();
  const cities = (r.cities || []).join(', ');
  const rg = regionGate(r.isRemote ? { location: `Remote — ${country}`, remote: true } : { location: `${cities}, ${country}`, mode: 'on-site' }, G);
  if (rg.drop) return { out: rg.why };
  const age = daysSince(r.publishDate, now);
  if (age != null && age > maxAge) return { stale: true, out: `posted ${age} d ago (> ${maxAge} d)` };
  return { keep: true, note: [rg.note, age == null ? 'fecha sin verificar' : ''].filter(Boolean).join(' · ') };
}

export function toRow(r, kw, v, cc = 'co', now = Date.now()) {
  const salary = r.toAgree ? 'A convenir'
    : r.salary ? `${r.currencyUnit || '$'} ${Number(r.minSalary || r.salary).toLocaleString('es-CO')}${r.maxSalary ? ` – ${Number(r.maxSalary).toLocaleString('es-CO')}` : ''} ${r.currencyCode || ''}`.trim() : '';
  return { site: 'magneto', kw, url: jobUrl(r, cc), id: String(r.id), title: r.title, company: r.confidential ? 'Confidencial' : (r.companyName || ''),
    location: r.isRemote ? `Remoto (${COUNTRY[cc] || cc.toUpperCase()})` : (r.cities || []).join(', '), salary, posted: r.publishDate || '',
    postedDays: daysSince(r.publishDate, now), contract: r.contractOrder?.name || '', urgent: !!r.isUrgent, apply: 'manual', note: v.note || '', mapped: today };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const blk = readJ(BLOCK, null);
  if (blk && blk.date === today) { console.error(`⛔ magneto blocked earlier today (${blk.reason}). Not retrying until tomorrow.`); process.exit(2); }
  let CFG = {};
  try { CFG = JSON.parse(readFileSync('config/easyapply-filter.json', 'utf8')); } catch { console.error('⛔ config/easyapply-filter.json missing — generate the user\'s filters first.'); process.exit(2); }
  const real = (v) => v && !String(v).includes('{{');
  const kws = (arg('--kw', '') ? arg('--kw', '').split(',') : (CFG.localTitles?.length ? CFG.localTitles : CFG.titles || []))
    .map((s) => String(s).trim()).filter(real).filter((s, i, a) => s && a.indexOf(s) === i).slice(0, MAX_KW);
  if (!kws.length) { console.error('⛔ no keywords: pass --kw or generate config titles (CV titles) first.'); process.exit(2); }
  const G = buildGates(CFG, { maxAge: MAX_AGE });
  await acquireSiteLock('magneto365.com');
  let browser;
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { console.error(`CDP ${PORT} down — start the automation Chrome first.`); process.exit(1); }
  const ctx = browser.contexts()[0];
  // prefer a country-portal tab (/co/…): the root www.magneto365.com/ is a global landing without session UI
  let page = ctx.pages().find((p) => /^https:\/\/www\.magneto365\.com\/[a-z]{2}(\/|$)/.test(p.url()))
    || ctx.pages().find((p) => /^https:\/\/www\.magneto365\.com\//.test(p.url())), opened = false;
  if (!page) { page = await ctx.newPage(); opened = true; }
  if (!/^https:\/\/www\.magneto365\.com\/[a-z]{2}(\/|$)/.test(page.url())) {
    await page.goto(`https://www.magneto365.com/${CC}`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(3000);
  }
  const nap = async (a, b) => { await page.waitForTimeout(Math.round((a + Math.random() * (b - a)) * 1000 * machinePace())); await breathe(); };
  let blockReason = '';
  const rows = new Map();                                   // id → { row, kw }
  let currentKw = '', hits = {}, lastRows = 0;
  page.on('response', async (r) => {
    const u = r.url();
    if (r.request().resourceType() === 'document' && /magneto365\.com/.test(u) && [401, 403, 429].includes(r.status())) blockReason = `HTTP ${r.status()} on ${new URL(u).pathname}`;
    if (!API.test(u)) return;
    if ([401, 403, 429].includes(r.status())) { blockReason = `search API HTTP ${r.status()}`; return; }
    if (r.status() !== 200) return;                         // 400 = the app's own empty pre-flight (pageSize=0)
    try {
      const d = await r.json();
      if (typeof d?.totalHits === 'number') hits[currentKw] = d.totalHits;
      lastRows = (d?.rows || []).length;
      for (const row of d?.rows || []) if (row?.id && !rows.has(row.id)) rows.set(row.id, { row, kw: currentKw });
    } catch { /* body gone (navigation) */ }
  });
  await page.bringToFront().catch(() => {});
  const sess = await verifyPage(page, CONNECTIONS.find((c) => c.site === 'Magneto'));
  if (!sess.yes) {
    console.error(`⏸ MAGNETO-LOGIN-NEEDED: no Magneto session in the automation browser (${sess.how}). Ask the user to sign in from Conexiones → Magneto → Conectar, then run this again.`);
    if (opened) await page.close().catch(() => {});
    await browser.close(); process.exit(6);
  }
  let views = 0;
  for (const [i, kw] of kws.entries()) {
    if (blockReason) break;
    if (i > 0) await nap(45, 90); else await nap(3, 6);
    currentKw = kw; lastRows = 0;
    await page.goto(searchUrl(kw, CC), { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    views++;
    await page.waitForTimeout(4000 + Math.round(Math.random() * 3000));
    if (/\/(login|ingresar|sign-?in)\b/i.test(page.url())) { blockReason = 'login wall'; break; }
    for (let s = 0; s < 3; s++) { await page.mouse.wheel(0, 600 + Math.round(Math.random() * 500)); await page.waitForTimeout(900 + Math.round(Math.random() * 1400)); }
    for (let pg = 2; pg <= PAGES && !blockReason && lastRows >= 20; pg++) {
      const link = page.locator(`a[href$="paginator[page]=${pg}"]`).first();
      if (!(await link.count())) break;
      await nap(8, 15);
      await link.scrollIntoViewIfNeeded().catch(() => {});
      lastRows = 0;
      await link.click({ timeout: 8000 }).catch(() => {});
      views++;
      await page.waitForTimeout(4000 + Math.round(Math.random() * 3000));
      for (let s = 0; s < 2; s++) { await page.mouse.wheel(0, 700); await page.waitForTimeout(900 + Math.round(Math.random() * 1200)); }
    }
    console.log(`  ${kw}: ${hits[kw] ?? '?'} cupos · ${[...rows.values()].filter((x) => x.kw === kw).length} rows read`);
  }

  const seen = readJ(SEEN, {});
  const master = existsSync('data/offers-master.md') ? readFileSync('data/offers-master.md', 'utf8') : '';
  const prev = readJ(OUT, { jobs: [] });
  const byUrl = new Map((prev.jobs || []).filter((j) => j.mapped === today).map((j) => [j.url, j]));
  const c = { read: rows.size, kept: 0, stale: 0, out: 0, inMap: 0 };
  const outs = {};
  for (const { row, kw } of rows.values()) {
    if (master.includes(jobUrl(row, CC))) { c.inMap++; continue; }
    const v = judge(row, G, { maxAge: MAX_AGE, cc: CC });
    if (v.keep) { const j = toRow(row, kw, v, CC); byUrl.set(j.url, j); c.kept++; }
    else if (v.stale) c.stale++;
    else { c.out++; const k = v.out.replace(/\d+/g, 'N').slice(0, 50); outs[k] = (outs[k] || 0) + 1; }
    seen[row.id] = { v: v.keep ? 'mapped' : v.out, at: seen[row.id]?.at || new Date().toISOString() };
  }
  if (blockReason) writeFileSync(BLOCK, JSON.stringify({ site: 'magneto', date: today, reason: blockReason }, null, 2));
  const jobs = [...byUrl.values()];
  if (!DRY) {
    writeFileSync(OUT, JSON.stringify({ site: 'magneto', updated: new Date().toISOString(), keywords: kws, results: hits, jobs }, null, 2));
    writeFileSync(SEEN, JSON.stringify(seen, null, 2));
  }
  console.log(`Magneto: ${kws.length} keyword(s) · ${views} page view(s) · ${c.read} offers read → ${c.kept} kept (≤${MAX_AGE} d) · ${c.stale} older · ${c.out} out by gates · ${c.inMap} already in the map`);
  if (Object.keys(outs).length) console.log(`  out: ${Object.entries(outs).map(([k, n]) => `${k} ×${n}`).join(' · ')}`);
  if (blockReason) console.error(`\n⛔ MAGNETO-BLOCK: ${blockReason}. Progress saved. Do NOT retry today.`);
  else if (!rows.size) console.error('⚠ BOARD-BETA magneto: 0 offers read — the search API was not seen (layout or API changed; check the tab).');
  console.log(`${DRY ? '(dry run — nothing written) ' : ''}Saved → ${OUT} (${jobs.length} offers today; apply: manual)`);
  if (opened) await page.close().catch(() => {});
  await browser.close();
}
