// ============================================================================
// LinkedIn-ONLY guard (incident 2026-11-25 — see connections skill §5). Used ONLY by the LinkedIn engines
// (linkedin-scan, apply-from-linkedin, easyapply-batch, linkedin-enrich); no other site imports it.
//   · Same-day BLOCK file   output/linkedin-block.json  → every LinkedIn engine refuses to start after a block.
//   · DAILY budget          output/linkedin-budget.json → offer views + searches summed over EVERY LinkedIn process
//     of the day. `--max-views` is per process, so a 2nd sweep or a chain script (li-chain.sh: 12 processes)
//     multiplied it — the 2026-11-25 block came after ~190 offers + ~15 AI searches in one morning.
//   · Combo ROTATION        output/linkedin-rotation.json → least-recently-run (title × zone) combos go first, so a
//     long title/zone list is covered across days instead of the first combos eating the whole budget.
//   · Block DETECTION on responses: 429/999 anywhere on linkedin.com or a 403 on a page = block. A 403 on an API
//     call alone is NOT (non-Premium accounts get 403 on Premium-insight endpoints); it only confirms a block when
//     the page also stops rendering (no results / no controls / empty JD) — see linkedin-scan.mjs.
// Paths are relative to CWD (= project root / workspace), like every other output/ file.
// ============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

export const BLOCK_FILE = 'output/linkedin-block.json';
export const BUDGET_FILE = 'output/linkedin-budget.json';
export const ROTATION_FILE = 'output/linkedin-rotation.json';
// Defaults stay BELOW the 2026-11-25 block (~190 views + ~15 searches). Override per user in
// config/easyapply-filter.json → "linkedinDaily": { "views": N, "searches": M, "pages": P } or --daily-views / --daily-searches.
// 2026-12-16 (owner order, volume recovery): FEWER, DEEPER searches — 12 typed searches/day (the AI search box is the
// most sensitive signal: the 11-25 block came at ~15) and a cap of 100 results pages/day, because card-only mapping
// (linkedin-scan --read easy) now pages deeper without opening offers. Views (offers opened) stay at 150.
export const DAILY_DEFAULTS = { views: 150, searches: 12, pages: 100 };
export const TRAFFIC_FILE = 'output/linkedin-title-stats.json';

const today = () => new Date().toLocaleDateString('sv');            // LOCAL YYYY-MM-DD (the user's day)
const read = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const write = (f, o) => { mkdirSync('output', { recursive: true }); writeFileSync(f, JSON.stringify(o, null, 2)); };

export function blockedToday() { const b = read(BLOCK_FILE, null); return b && b.date === today() ? b : null; }
export function refuseIfBlocked() {
  const b = blockedToday();
  if (!b) return;
  console.error(`⛔ LINKEDIN-BLOCKED-TODAY: ${b.reason} (at ${b.at}). No LinkedIn engine runs again today — the user`
    + ` clears any check in Chrome:9333 by hand; retry tomorrow (delete ${BLOCK_FILE} only if the user says so).`);
  process.exit(3);
}
export function writeBlock(reason, extra = {}) { write(BLOCK_FILE, { date: today(), at: new Date().toISOString(), reason, ...extra }); }

export function budget() { const b = read(BUDGET_FILE, {}); return b.date === today() ? { views: 0, searches: 0, ...b } : { date: today(), views: 0, searches: 0 }; }
export function spend(kind, n = 1) { const b = budget(); b[kind] = (b[kind] || 0) + n; write(BUDGET_FILE, b); return b; }

// TITLE TRAFFIC (owner order 2026-12-16): LinkedIn's own "N results" per title × zone, recorded on every search, so the
// sweep spends its searches on the titles that actually carry offers (a CV title with little traffic gets less).
// { "<title>": { "<zone>": { results, at } } } — a title's traffic = its best zone (max), unmeasured = null.
export function titleStats() { return read(TRAFFIC_FILE, {}); }
export function recordTraffic(title, zone, results) {
  if (!Number.isFinite(results)) return;
  const s = titleStats(); s[title] = s[title] || {}; s[title][zone] = { results, at: new Date().toISOString() }; write(TRAFFIC_FILE, s);
}
export function traffic(title) { const z = titleStats()[title]; return z ? Math.max(...Object.values(z).map((x) => x.results || 0)) : null; }

export function lastRuns() { return read(ROTATION_FILE, {}); }
export function markRun(label) { const r = lastRuns(); r[label] = new Date().toISOString(); write(ROTATION_FILE, r); }

// Telemetry / tracking endpoints 403 routinely and mean nothing.
const NOISE = /\/(li\/track|sensorCollect|realtime|tscp-serving|csp|platform-telemetry|collect|pixel|beacon)/i;
const LI = /^https?:\/\/([a-z0-9-]+\.)*linkedin\.com\//i;
// Returns { api403s(), last403() } — the caller decides with the page's own symptoms.
export function watchResponses(page, onBlock) {
  let api403 = 0, last = '';
  page.on('response', (r) => {
    const u = r.url();
    if (!LI.test(u)) return;
    const s = r.status(), t = r.request().resourceType();
    if (s === 429 || s === 999) return onBlock(`HTTP ${s} on ${u.slice(0, 90)}`);
    if (s !== 403 || NOISE.test(u)) return;
    if (t === 'document') return onBlock(`HTTP 403 on page ${u.slice(0, 90)}`);
    if (t === 'xhr' || t === 'fetch') { api403++; last = u.slice(0, 90); }
  });
  return { api403s: () => api403, last403: () => last };
}
