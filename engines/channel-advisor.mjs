#!/usr/bin/env node
// channel-advisor.mjs — which channels to run TODAY (0 tokens, offline). Owner order 2026-12-17: "the AI recommends
// which methods to search and which not; channels that bring no remote results → local only; ATS apart".
// Reads the hunt history the LM already keeps — data/metrics.md (one row per hunt, `Fuente:N` per channel) +
// data/offers-master.md (rows per `## CANAL …`, status boxes, location notes) + the runner's state files
// (output/hunt/state-*.json: when each channel last ran and how long it took) — and proposes per channel:
//   run · local-only (survivors are almost never remote-open → only the user's city/country) · rotate N days · skip.
// Thresholds (optimization judge 2026-12-17, over 7 hunts 11-10…12-17):
//   run      ≥2 real/run, or ≥1 applied [x] in the map, or a 0-token channel (ATS / Bolsas APIs)
//   rotate 3 <1 real/run over the last 4 runs · rotate 7: 4+ zero runs in a row on a session channel
//   skip 14  0 real in the last ≥4 runs AND 0 applied (re-probed every 14 days)
//   local    ≥3 runs, ≥3 survivors, <10 % remote-open
// It only PROPOSES: the LM shows the one-line proposal ("Asesor: …  ¿cambias algo?") and runs `--confirm` (optionally
// `--set Dice=run`) after the user's answer — the runner applies skips only from a CONFIRMED advice file. Skipped
// channels still get their metrics column (0, note "omitido (asesor)"). Never hides a channel the user asked for.
// Usage: node engines/channel-advisor.mjs [--confirm] [--set Canal=run|local-only|rotate:N|skip] [--json]
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const sets = argv.flatMap((a, i) => (a === '--set' && argv[i + 1] ? [argv[i + 1]] : []));
const today = new Date().toLocaleDateString('sv');
const DIR = 'output/hunt';
mkdirSync(DIR, { recursive: true });
const OUT = `${DIR}/advice-${today}.json`;
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };

// Channels the runner knows (metrics column → runner step ids). ATS and Bolsas = 0-token APIs, kept apart.
const CHANNELS = ['LinkedIn', 'Gmail', 'Indeed', 'GetOnBoard', 'Himalayas', 'Computrabajo', 'Dice', 'Hireline', 'Glassdoor', 'Dover', 'ATS', 'Bolsas', 'Web', 'Web local'];
const SESSION = new Set(['LinkedIn', 'Indeed', 'Dice', 'Hireline', 'Glassdoor', 'Dover', 'Computrabajo', 'GetOnBoard', 'Himalayas']);
const ZERO_TOKEN = new Set(['ATS', 'Bolsas']);
const STEPS = { LinkedIn: ['linkedin', 'linkedin-cards', 'linkedin-urls'], Gmail: ['gmail', 'gmail-reader'], Indeed: ['indeed', 'indeed-gmail'],
  GetOnBoard: ['getonbrd'], Himalayas: ['himalayas'], Computrabajo: ['computrabajo'], Dice: ['dice'], Hireline: ['hireline'],
  Glassdoor: ['glassdoor'], Dover: ['dover'], ATS: ['ats'], Bolsas: ['ats'] };

// 1. history: the last 8 hunt rows of data/metrics.md
const rows = [];
let inHunts = false;
for (const line of read('data/metrics.md').split('\n')) {
  const t = line.trim();
  if (t.startsWith('## ')) { inHunts = /^## hunts$/i.test(t); continue; }
  if (!inHunts || !t.startsWith('- ')) continue;
  const parts = t.slice(2).split(' — ');
  if (parts.length < 6) continue;
  const by = {};
  for (const kv of parts[5].split(',')) { const m = kv.trim().match(/^([^:]+):\s*~?([\d.,]+)/); if (m) by[m[1].trim()] = parseInt(m[2].replace(/[.,]/g, ''), 10) || 0; }
  rows.push({ date: parts[0].slice(0, 10), by });
}
const recent = rows.slice(-8);

// 2. offers map: applied rows and remote-open share per channel section
const master = read('data/offers-master.md');
const secOf = (h) => { const l = h.toLowerCase();
  for (const c of CHANNELS) if (l.includes(c.toLowerCase())) return c;
  if (/canal (a|c)\b|linkedin/.test(l)) return 'LinkedIn';
  if (/bolsas/.test(l)) return 'Bolsas';
  return null; };
const mapStats = Object.fromEntries(CHANNELS.map((c) => [c, { rows: 0, applied: 0, remote: 0 }]));
let sec = null;
for (const line of master.split('\n')) {
  if (/^##\s/.test(line)) { sec = secOf(line); continue; }
  if (!sec || !/^- \[[ x~>+\-]\]/.test(line)) continue;
  const m = mapStats[sec]; m.rows++;
  if (/^- \[[x>+]\]/.test(line)) m.applied++;
  if (/remot|remote|anywhere|worldwide|latam|desde casa|home office|teletrabajo/i.test(line)) m.remote++;
}

// 3. runner state: when each step last ran + minutes
const lastRun = {}, minutes = {};
for (const f of existsSync(DIR) ? readdirSync(DIR).filter((x) => /^state-\d{4}-\d{2}-\d{2}-[a-d]\.json$/.test(x)) : []) {
  try {
    const st = JSON.parse(read(`${DIR}/${f}`));
    for (const [id, s] of Object.entries(st.steps || {})) {
      if (!['ok', 'paused', 'budget'].includes(s.status)) continue;
      const d = (s.endedAt || '').slice(0, 10) || st.date;
      if (!lastRun[id] || d > lastRun[id]) lastRun[id] = d;
      if (s.minutes) (minutes[id] ||= []).push(s.minutes);
    }
  } catch {}
}
const daysSince = (d) => (d ? Math.floor((Date.parse(today) - Date.parse(d)) / 864e5) : Infinity);

// 4. verdicts
const advice = {};
for (const c of CHANNELS) {
  if (c === 'Web' || c === 'Web local') { advice[c] = { verdict: 'run', due: true, why: 'in the session, foreground — never in the runner' }; continue; }
  const series = recent.map((r) => r.by[c]).filter((v) => v !== undefined);
  const last4 = series.slice(-4), avg4 = last4.length ? last4.reduce((a, b) => a + b, 0) / last4.length : null;
  let zeroStreak = 0; for (const v of [...series].reverse()) { if (v === 0) zeroStreak++; else break; }
  const m = mapStats[c], remoteShare = m.rows ? m.remote / m.rows : null;
  let ran = Math.min(...(STEPS[c] || []).map((id) => daysSince(lastRun[id])));
  if (!Number.isFinite(ran) && series.length) ran = daysSince(recent.at(-1).date);   // before the runner existed: the last hunt
  // Minutes per run (median of each of its steps, summed) and real offers per minute — hunt-runner orders lane b by it
  // (owner-approved 2026-12-22: the first actionable offers come sooner; nothing is skipped by this, only reordered).
  const med = (a) => { const x = [...a].sort((p, q) => p - q); return x.length ? x[Math.floor(x.length / 2)] : null; };
  const mins = (STEPS[c] || []).map((id) => med(minutes[id] || [])).filter((v) => v != null);
  const chMin = mins.length ? +mins.reduce((a, b) => a + b, 0).toFixed(1) : null;
  const stats = { runs: series.length, last4, avg4: avg4 == null ? null : +avg4.toFixed(1), zeroStreak, applied: m.applied, mapRows: m.rows,
    remoteShare: remoteShare == null ? null : +remoteShare.toFixed(2), lastRunDaysAgo: Number.isFinite(ran) ? ran : null,
    minutes: chMin, yieldPerMin: chMin && avg4 != null ? +(avg4 / Math.max(chMin, 1)).toFixed(3) : null };
  let verdict = 'run', every = 0, why = '';
  if (ZERO_TOKEN.has(c)) { why = '0 tokens, API only — kept apart (title-only rows)'; }
  else if (series.length < 3) { why = 'not enough history yet'; }
  else if (last4.length >= 4 && last4.every((v) => v === 0) && m.applied === 0) { verdict = 'skip'; every = 14; why = `0 real in the last ${last4.length} hunts and nothing applied — re-probe every 14 days`; }
  else if (SESSION.has(c) && zeroStreak >= 4) { verdict = 'rotate'; every = 7; why = `${zeroStreak} hunts in a row with 0`; }
  else if (avg4 != null && avg4 < 1 && m.applied === 0) { verdict = 'rotate'; every = 3; why = `${avg4.toFixed(1)} real/hunt over the last 4`; }
  else { why = avg4 != null ? `${avg4.toFixed(1)} real/hunt over the last 4${m.applied ? ` · ${m.applied} applied` : ''}` : 'producing'; }
  if (verdict === 'run' && !ZERO_TOKEN.has(c) && series.length >= 3 && m.rows >= 3 && remoteShare != null && remoteShare < 0.1) {
    verdict = 'local-only'; why += ` · only ${Math.round(remoteShare * 100)} % of its offers are remote-open → your city/country only`;
  }
  const due = verdict === 'run' || verdict === 'local-only' || !Number.isFinite(ran) || ran >= every;
  advice[c] = { verdict, every: every || undefined, due, why, stats };
  if (verdict === 'local-only' && c === 'Indeed') advice[c].args = ['--no-markets'];
}
for (const s of sets) {                                   // the user's answer wins
  const [c, v] = s.split('='); if (!advice[c] || !v) continue;
  const [verdict, n] = v.split(':');
  advice[c] = { ...advice[c], verdict, every: n ? +n : undefined, due: verdict !== 'skip', why: 'set by the user' };
}

const prev = (() => { try { return JSON.parse(read(OUT)); } catch { return {}; } })();
const doc = { date: today, confirmed: has('--confirm') || (!!prev.confirmed && !sets.length && !has('--reset')), hunts: recent.map((r) => r.date), channels: advice };
writeFileSync(OUT, JSON.stringify(doc, null, 2));
if (has('--json')) { console.log(JSON.stringify(doc, null, 2)); process.exit(0); }
const group = (pred) => CHANNELS.filter((c) => pred(advice[c])).map((c) => `${c}${advice[c].every ? ` (${advice[c].every} d)` : ''}`);
console.log(`Asesor (${recent.length} cacerías): correr ${group((a) => a.verdict === 'run').join(', ') || '—'}`
  + ` · solo local ${group((a) => a.verdict === 'local-only').join(', ') || '—'}`
  + ` · rotar ${group((a) => a.verdict === 'rotate').map((x) => x + (advice[x.split(' ')[0]].due ? ' [toca hoy]' : '')).join(', ') || '—'}`
  + ` · omitir ${group((a) => a.verdict === 'skip').join(', ') || '—'}`);
for (const c of CHANNELS) console.log(`  ${c.padEnd(13)} ${advice[c].verdict.padEnd(10)} ${advice[c].why}`);
console.log(doc.confirmed ? `✓ confirmed → ${OUT} (hunt-runner applies it)` : `→ ${OUT} — PROPOSAL: show it to the user in one line, then \`node engines/channel-advisor.mjs --confirm [--set Canal=run]\`. Until confirmed the runner runs every channel.`);
