#!/usr/bin/env node
// merge-offers.mjs — deterministic writer for the two HUNT stores (0 tokens). Optimization judge 2026-12-17: the LM spent
// 35 python-heredoc edits on 12-17 (10 on 12-16) merging rows into data/offers-master.md and patching the metrics row by
// hand — slow, and a broken row silently disappears from the app. The LM still DECIDES (triage, score, status, notes);
// this helper only WRITES, keeping the formats the Rust parsers read (data.rs read_offers / read_metrics).
//
//   node engines/merge-offers.mjs --rows <file.json> [--session <hunt row prefix, e.g. 2026-12-17T10:30>] [--total N] [--tokens N] [--model M] [--dry-run]
//       rows file = { "rows": [{ "channel": "Himalayas", "section"?: "## CANAL D — Himalayas", "status": " "|"x"|"~"|">"|"+"|"-",
//                                "company": "…", "role": "…", "score": 4.2 | null, "url": "https://…", "notes": "…" }] }
//       → each row goes to the end of its `## CANAL …` section (created before `## CANAL Web` if missing), deduped by URL
//         (a URL already anywhere in the map is skipped and reported); with --session the hunt row of data/metrics.md gets
//         +N in that channel's column for every NEW row whose status is " " or "x" (actionable / applied), `real` = the
//         sum of the columns (invariants: sum == real, real ≤ total — a violation is printed, never hidden).
//   node engines/merge-offers.mjs --metrics --session <prefix> [--set Canal=N …] [--add Canal=N …] [--total N] [--tokens N] [--model M]
//       Columns = the fixed SOURCES, then any other channel (`--add Torre=2`, a row with channel "Torre") as its own column.
//   node engines/merge-offers.mjs --expire [--days 7]   EVERY pending `[ ]` row older than N days (owner 2026-12-23; was:
//         title-only rows) → `[x] … — fuera de la ventana de 7 días`, hidden by the app (CANAL Web / Web local never touched).
// PARALLEL HUNT (2026-12-22, engines/hunt-parallel.mjs): up to 3 GARY terminals merge into the SAME stores at once →
//   every read-modify-write runs under the `hunt-stores` mutex and is written atomically (tmp + rename); `--session auto`
//   = the active session's row; `--add-tokens N` / `--add-total N` ADD this terminal's share (never overwrite another
//   terminal's); a second model is joined into the row (`claude-x+gemini-y`); when the session has a goal and the row's
//   `real` reaches it → `🎯 HUNT-GOAL-REACHED` (every lane runner then starts no new engine).
import { readFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { withFileLock, writeAtomic, resolveSessionRow, activeSession, updateSession, readSession } from './_hunt-session.mjs';
import { measure } from './hunt-tokens.mjs';

const argv = process.argv.slice(2);
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
const all = (k) => argv.flatMap((a, i) => (a === k && argv[i + 1] ? [argv[i + 1]] : []));
const DRY = argv.includes('--dry-run');
const MAP = process.env.GARY_OFFERS_FILE || 'data/offers-master.md';
const MET = process.env.GARY_METRICS_FILE || 'data/metrics.md';
export const SOURCES = ['LinkedIn', 'Gmail', 'Indeed', 'GetOnBoard', 'Himalayas', 'Computrabajo', 'Dice', 'Hireline', 'Glassdoor', 'Dover', 'ATS', 'Bolsas', 'Web', 'Web local'];
const today = new Date().toLocaleDateString('sv');
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// URL identity: drop tracking params but keep the ones that ARE the offer id (jk, currentJobId, id, jobId, gh_jid…).
export function urlKey(u) {
  try {
    const p = new URL(u);
    const keep = ['jk', 'vjk', 'currentjobid', 'id', 'jobid', 'job_id', 'gh_jid', 'joblistingid', 'jl'];
    const q = [...p.searchParams].filter(([k]) => keep.includes(k.toLowerCase())).map(([k, v]) => `${k.toLowerCase()}=${v}`).sort().join('&');
    return `${p.hostname.replace(/^www\./, '')}${p.pathname.replace(/\/+$/, '')}${q ? `?${q}` : ''}`.toLowerCase();
  } catch { return String(u || '').trim().toLowerCase(); }
}

export function rowLine(r) {
  const box = ['x', '~', '>', '+', '-'].includes(r.status) ? r.status : ' ';
  const clean = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').replace(/ — /g, ' – ').trim();   // ` — ` is the field separator
  const parts = [`**${clean(r.company) || '?'}**`, clean(r.role) || '?'];
  if (r.score != null && r.score !== '') parts.push(String(r.score));
  else if (r.titleOnly) parts.push('s/JD');
  parts.push(String(r.url).trim());
  if (r.notes) parts.push(String(r.notes).replace(/\s*\n\s*/g, ' ').trim());
  return `- [${box}] ${parts.join(' — ')}`;
}

// Which `## …` header belongs to a channel (same vocabulary as Rust channel_of / channel-advisor).
export function sectionMatches(header, channel) {
  const h = fold(header), c = fold(channel);
  if (!h.startsWith('## ')) return false;
  if (c === 'linkedin') return /canal a\b|linkedin easyapply/.test(h);
  if (c === 'web') return /canal web\b/.test(h) && !/canal web local\b/.test(h);   // 2026-12-21: `## CANAL Web local` is its own channel
  return h.includes(`canal ${c}`) || (h.includes('canal') && h.includes(c));
}

export function mergeRows(text, rows) {
  const lines = text.split('\n');
  const known = new Set();
  for (const l of lines) for (const m of l.matchAll(/https?:\/\/[^\s)>\]]+/g)) known.add(urlKey(m[0]));
  const added = [], dup = [];
  for (const r of rows) {
    if (!r || !r.url || !/^https?:\/\//.test(r.url) || !r.channel) { dup.push({ ...r, why: 'invalid row (url/channel)' }); continue; }
    const k = urlKey(r.url);
    if (known.has(k)) { dup.push({ ...r, why: 'already in the map' }); continue; }
    let hi = lines.findIndex((l) => (r.section ? l.trim() === r.section.trim() : sectionMatches(l, r.channel)));
    if (hi < 0) {                                          // new section, before CANAL Web (or at the end)
      const web = lines.findIndex((l) => /^## CANAL Web/i.test(l));
      const at = web >= 0 ? web : lines.length;
      const header = r.section || `## CANAL ${r.channel}`;
      lines.splice(at, 0, header, '', '');
      hi = at;
    }
    let end = lines.findIndex((l, i) => i > hi && /^## /.test(l));
    if (end < 0) end = lines.length;
    for (let i = hi + 1; i < end; i++) if (/^_\(not run/.test(lines[i].trim())) { lines.splice(i, 1); end--; break; }   // template placeholder
    let at = end;
    while (at > hi + 1 && !lines[at - 1].trim()) at--;     // after the last non-empty line of the section
    lines.splice(at, 0, rowLine(r));
    known.add(k);
    added.push(r);
  }
  return { text: lines.join('\n'), added, dup };
}

export function parseRow(line) {
  const parts = line.replace(/^- /, '').split(' — ');
  if (parts.length < 6) return null;
  const by = {};
  for (const kv of parts[5].split(',')) { const m = kv.trim().match(/^([^:]+):\s*(-?\d+)/); if (m) by[m[1].trim()] = +m[2]; }
  const num = (p, pre) => (p && p.startsWith(pre) ? parseInt(p.slice(pre.length).replace(/[^\d]/g, ''), 10) || 0 : 0);
  return { date: parts[0], model: parts[1], tokens: num(parts[2], 'tokens='), total: num(parts[3], 'total='), real: num(parts[4], 'real='), by, extra: parts.slice(6) };
}
// Metrics columns: the fixed SOURCES first (same order as metrics.md.example), then EVERY other `Name:N` key the row
// carries (a new connection — Torre, Wellfound, OCC… — gets its own column; never folded into another one).
export const isColumn = (k) => /^[A-Za-z][A-Za-z0-9 .+&-]{0,39}$/.test(String(k || '')) && !/ — /.test(k);
export const colName = (k) => SOURCES.find((s) => fold(s) === fold(String(k || '').trim())) || String(k || '').trim();   // "linkedin" → "LinkedIn"
export const columnsOf = (by = {}) => [...SOURCES, ...Object.keys(by).filter((k) => !SOURCES.includes(k) && isColumn(k))];
export function formatRow(r) {
  const cols = columnsOf(r.by);
  const by = cols.map((s) => `${s}:${r.by[s] || 0}`).join(', ');
  const real = cols.reduce((a, s) => a + (r.by[s] || 0), 0);
  return { line: `- ${r.date} — ${r.model} — tokens=${r.tokens} — total=${r.total} — real=${real} — ${by}${r.extra?.length ? ` — ${r.extra.join(' — ')}` : ''}`, real };
}

export function updateMetrics(text, { session, set = {}, add = {}, total, tokens, model, addTokens, addTotal }) {
  const lines = text.split('\n');
  let h = lines.findIndex((l) => /^## Hunts\s*$/i.test(l.trim()));
  if (h < 0) { lines.push('', '## Hunts'); h = lines.length - 1; }
  let i = lines.findIndex((l, k) => k > h && l.startsWith(`- ${session}`));
  let r = i >= 0 ? parseRow(lines[i]) : null;
  if (!r) r = { date: session, model: model || 'unknown', tokens: 0, total: 0, real: 0, by: {}, extra: [] };
  for (const [s, v] of Object.entries(set)) r.by[s] = v;
  for (const [s, v] of Object.entries(add)) r.by[s] = (r.by[s] || 0) + v;
  if (total != null) r.total = total;
  if (tokens != null) r.tokens = tokens;
  if (addTotal) r.total += addTotal;
  if (addTokens) r.tokens += addTokens;
  if (model) r.model = joinModel(r.model, model);
  const { line, real } = formatRow(r);
  if (i >= 0) lines[i] = line; else { let end = lines.length; while (end > h + 1 && !lines[end - 1].trim()) end--; lines.splice(end, 0, line); i = end; }
  const warn = real > r.total ? `⚠ METRICS: real=${real} > total=${r.total} on ${session} — pass --total with the jobs scanned` : '';
  return { text: lines.join('\n'), line, warn };
}

// Several terminals may run different models on one hunt row → keep each once ("unknown" is replaced, never kept).
export function joinModel(cur, next) {
  const have = String(cur || '').split('+').map((m) => m.trim()).filter((m) => m && m !== 'unknown');
  const add = String(next || '').trim();
  if (add && !have.includes(add)) have.push(add);
  return have.join('+') || 'unknown';
}

// Owner decision 2026-12-23: EVERY pending offer older than N days expires (not only the title-only rows) — at the start
// (hunt-parallel --plan) and at the end (--end / --expire) of each hunt; the app HIDES them. CANAL Web and Web local are
// never touched (a role still listed on the employer's portal is open; Web local rows are e-mails). Only `[ ]` rows:
// applied / flagged / active / hired / rejected are never expired. The row's date = its posting date ("publicada
// YYYY-MM-DD") › its mapping date (`filt: YYYY-MM-DD`) › the latest other date on the row (never an "intento" date);
// a row without any date is left alone. Format kept: `[x] … — fuera de la ventana de N días` (the app reads that tag).
export function rowDate(line) {
  const posted = line.match(/publicad[ao]:?\s*(\d{4}-\d{2}-\d{2})/i) || line.match(/posted:?\s*(\d{4}-\d{2}-\d{2})/i);
  if (posted) return posted[1];
  const filt = line.match(/filt:\s*(\d{4}-\d{2}-\d{2})/);
  if (filt) return filt[1];
  const other = [...line.matchAll(/(\S*)\s*(\d{4}-\d{2}-\d{2})/g)].filter((m) => !/intento/i.test(m[1])).map((m) => m[2]).sort();
  return other.at(-1) || null;
}
export function expireRows(text, days = 7, now = today) {
  const lines = text.split('\n');
  let sec = '', n = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { sec = fold(lines[i]); continue; }
    if (!/^- \[ \]/.test(lines[i]) || /canal web/.test(sec)) continue;
    const d = rowDate(lines[i]);
    if (!d) continue;
    const age = Math.floor((Date.parse(now) - Date.parse(d)) / 864e5);
    if (age > days) { lines[i] = lines[i].replace(/^- \[ \]/, '- [x]') + ` — fuera de la ventana de ${days} días`; n++; }
  }
  return { text: lines.join('\n'), expired: n };
}

const backup = (f) => { mkdirSync('output', { recursive: true }); copyFileSync(f, `output/${f.split('/').pop()}.bak-merge`); };
const kv = (list) => Object.fromEntries(list.map((s) => s.split('=')).filter(([k, v]) => isColumn(k) && /^-?\d+$/.test(v)).map(([k, v]) => [colName(k), +v]));
const save = (f, text) => { if (existsSync(f)) backup(f); writeAtomic(f, text); };

// Goal of the parallel session (0 / none = no cap): stamped once, printed on every merge after it is reached.
function goalCheck(session, line) {
  const s = activeSession();
  if (!s || s.row !== session || !(s.goal > 0)) return;
  const real = parseRow(line.slice(0))?.real ?? 0;
  if (real < s.goal) { console.log(`goal: ${real}/${s.goal} offers mapped`); return; }
  if (DRY) { console.log(`goal: ${real}/${s.goal} — would be reached (dry run: nothing stamped, no marker)`); return; }
  if (!s.goalReachedAt) updateSession(s.date, (x) => ({ ...x, goalReachedAt: new Date().toISOString() }));
  console.log(`🎯 HUNT-GOAL-REACHED ${real}/${s.goal} — start NO new engine in any terminal; the running ones finish their step, merge and stop.`);
}

// Tokens of the hunt SO FAR, measured at every merge (owner 2026-12-23: after each mapping the metrics must add up, all
// terminals included): the CLI transcripts since the hunt started — the parallel session's start, else the row's own
// local date-time. Measured → it REPLACES any reported value (no double count); not measurable (another CLI) → the
// agent's --tokens / --add-tokens stand.
function measuredSoFar(row) {
  if (!row) return null;
  let since = null, until;
  try {   // the parallel session of that row (its file is named by the row's local date), closed or not
    const s = readSession(String(row).slice(0, 10));
    if (s && s.row === row) { since = s.createdAt; if (s.status === 'done' && s.endedAt) until = s.endedAt; }
  } catch {}
  if (!since) { const d = new Date(row); if (!Number.isNaN(d.getTime())) since = d.toISOString(); }
  if (!since) return null;
  try { const m = measure({ since, ...(until ? { until } : {}) }); return m.measured ? m : null; } catch { return null; }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const session = resolveSessionRow(arg('--session', ''));
  const num = (k) => (arg(k, '') !== '' ? parseInt(arg(k), 10) : undefined);
  const used = DRY ? null : measuredSoFar(session);
  if (used) console.log(`tokens (measured so far): ${used.tokens} · ${used.sessions} session(s) · ${used.models.join('+')}`);
  const metricsOpts = () => ({ session, total: num('--total'), addTotal: num('--add-total'),
    tokens: used ? used.tokens : num('--tokens'), addTokens: used ? undefined : num('--add-tokens'),
    model: used ? used.models.join('+') : arg('--model', '') });
  const metricsOut = (m) => { console.log(`metrics: ${m.line}`); if (m.warn) console.log(m.warn); goalCheck(session, m.line); };
  if (arg('--rows')) {
    const rows = JSON.parse(readFileSync(arg('--rows'), 'utf8')).rows || [];
    if (!existsSync(MAP)) { console.error(`⛔ ${MAP} missing — instantiate it from data/offers-master.md.example first.`); process.exit(2); }
    let m = null;
    withFileLock('hunt-stores', () => {                    // read INSIDE the lock: another terminal may have just merged
      const { text, added, dup } = mergeRows(readFileSync(MAP, 'utf8'), rows);
      console.log(`offers map: +${added.length} rows · ${dup.length} skipped${dup.length ? ` (${dup.slice(0, 5).map((d) => `${d.company || '?'}: ${d.why}`).join('; ')}${dup.length > 5 ? '…' : ''})` : ''}`);
      if (!DRY && added.length) save(MAP, text);
      if (session) {
        const add = {};
        for (const r of added) if (isColumn(r.channel) && [' ', 'x', undefined, ''].includes(r.status)) { const c = colName(r.channel); add[c] = (add[c] || 0) + 1; }
        m = updateMetrics(existsSync(MET) ? readFileSync(MET, 'utf8') : '', { ...metricsOpts(), add });
        if (!DRY) save(MET, m.text);
      }
    });
    if (m) metricsOut(m);
  } else if (argv.includes('--metrics')) {
    if (!session) { console.error('--metrics needs --session <hunt row prefix | auto>'); process.exit(1); }
    const m = withFileLock('hunt-stores', () => {
      const r = updateMetrics(existsSync(MET) ? readFileSync(MET, 'utf8') : '', { ...metricsOpts(), set: kv(all('--set')), add: kv(all('--add')) });
      if (!DRY) save(MET, r.text);
      return r;
    });
    metricsOut(m);
  } else if (argv.includes('--expire')) {
    const days = parseInt(arg('--days', '7'), 10) || 7;
    withFileLock('hunt-stores', () => {
      const { text, expired } = expireRows(readFileSync(MAP, 'utf8'), days);
      console.log(`expired ${expired} pending rows older than ${days} days${DRY ? ' (dry run)' : ''}`);
      if (!DRY && expired) save(MAP, text);
    });
  } else {
    console.error('usage: merge-offers.mjs --rows <file.json> [--session <prefix>|auto] [--add-total N --add-tokens N --model M] | --metrics --session <prefix>|auto [--set Canal=N] [--add Canal=N] | --expire [--days 7]');
    process.exit(1);
  }
}
