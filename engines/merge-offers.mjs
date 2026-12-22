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
//   node engines/merge-offers.mjs --expire [--days 7]   title-only rows (ATS · Bolsas · LinkedIn solo tarjeta) still `[ ]`
//         whose `filt:` date is older than N days → `[x] … — fuera de la ventana de 7 días` (CANAL Web is never touched).
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';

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

export function updateMetrics(text, { session, set = {}, add = {}, total, tokens, model }) {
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
  if (model) r.model = model;
  const { line, real } = formatRow(r);
  if (i >= 0) lines[i] = line; else { let end = lines.length; while (end > h + 1 && !lines[end - 1].trim()) end--; lines.splice(end, 0, line); i = end; }
  const warn = real > r.total ? `⚠ METRICS: real=${real} > total=${r.total} on ${session} — pass --total with the jobs scanned` : '';
  return { text: lines.join('\n'), line, warn };
}

export function expireRows(text, days = 7, now = today) {
  const lines = text.split('\n');
  let sec = '', n = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { sec = fold(lines[i]); continue; }
    if (!/^- \[ \]/.test(lines[i]) || /canal web/.test(sec)) continue;
    const titleOnly = /canal (ats|bolsas)|solo tarjeta/.test(sec) || /_\((ats|bolsa|linkedin): solo/i.test(lines[i]);
    const m = lines[i].match(/filt:\s*(\d{4}-\d{2}-\d{2})/);
    if (!titleOnly || !m) continue;
    const age = Math.floor((Date.parse(now) - Date.parse(m[1])) / 864e5);
    if (age > days) { lines[i] = lines[i].replace(/^- \[ \]/, '- [x]') + ` — fuera de la ventana de ${days} días`; n++; }
  }
  return { text: lines.join('\n'), expired: n };
}

const backup = (f) => { mkdirSync('output', { recursive: true }); copyFileSync(f, `output/${f.split('/').pop()}.bak-merge`); };
const kv = (list) => Object.fromEntries(list.map((s) => s.split('=')).filter(([k, v]) => isColumn(k) && /^-?\d+$/.test(v)).map(([k, v]) => [colName(k), +v]));

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const session = arg('--session', '');
  const num = (k) => (arg(k, '') !== '' ? parseInt(arg(k), 10) : undefined);
  if (arg('--rows')) {
    const rows = JSON.parse(readFileSync(arg('--rows'), 'utf8')).rows || [];
    if (!existsSync(MAP)) { console.error(`⛔ ${MAP} missing — instantiate it from data/offers-master.md.example first.`); process.exit(2); }
    const { text, added, dup } = mergeRows(readFileSync(MAP, 'utf8'), rows);
    console.log(`offers map: +${added.length} rows · ${dup.length} skipped${dup.length ? ` (${dup.slice(0, 5).map((d) => `${d.company || '?'}: ${d.why}`).join('; ')}${dup.length > 5 ? '…' : ''})` : ''}`);
    if (!DRY && added.length) { backup(MAP); writeFileSync(MAP, text); }
    if (session) {
      const add = {};
      for (const r of added) if (isColumn(r.channel) && [' ', 'x', undefined, ''].includes(r.status)) { const c = colName(r.channel); add[c] = (add[c] || 0) + 1; }
      const m = updateMetrics(existsSync(MET) ? readFileSync(MET, 'utf8') : '', { session, add, total: num('--total'), tokens: num('--tokens'), model: arg('--model', '') });
      console.log(`metrics: ${m.line}`); if (m.warn) console.log(m.warn);
      if (!DRY) { if (existsSync(MET)) backup(MET); writeFileSync(MET, m.text); }
    }
  } else if (argv.includes('--metrics')) {
    if (!session) { console.error('--metrics needs --session <hunt row prefix>'); process.exit(1); }
    const m = updateMetrics(existsSync(MET) ? readFileSync(MET, 'utf8') : '', { session, set: kv(all('--set')), add: kv(all('--add')), total: num('--total'), tokens: num('--tokens'), model: arg('--model', '') });
    console.log(`metrics: ${m.line}`); if (m.warn) console.log(m.warn);
    if (!DRY) { if (existsSync(MET)) backup(MET); writeFileSync(MET, m.text); }
  } else if (argv.includes('--expire')) {
    const days = parseInt(arg('--days', '7'), 10) || 7;
    const { text, expired } = expireRows(readFileSync(MAP, 'utf8'), days);
    console.log(`expired ${expired} title-only rows older than ${days} days${DRY ? ' (dry run)' : ''}`);
    if (!DRY && expired) { backup(MAP); writeFileSync(MAP, text); }
  } else {
    console.error('usage: merge-offers.mjs --rows <file.json> [--session <prefix>] | --metrics --session <prefix> [--set Canal=N] [--add Canal=N] | --expire [--days 7]');
    process.exit(1);
  }
}
