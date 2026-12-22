#!/usr/bin/env node
// hunt-report.mjs — weekly AUDIT REPORT of the hunt (0 tokens, offline, deterministic). Owner order 2026-12-17:
// "separar métricas + optimizar el tiempo": once a week GARY writes reports/hunt-<YYYY>-W<ww>.md from what the hunt
// already records locally — data/metrics.md (one row per hunt) · data/offers-master.md (status boxes per channel) ·
// output/hunt/state-<date>-<lane>.json (hunt-runner: minutes per engine) · output/hunt/advice-<date>.json (channel
// advisor) · the daily budgets · the block files dated in that week. The BOT proposes (rule-based recommendations);
// the AGENT evaluates (the LM appends its strategy evaluation to the last section — kept on every rewrite).
// Privacy: only COUNTS, channel names, engine ids and durations — no company, role, URL, place or anything about the
// user. reports/ is gitignored (scripts/check-no-pii.mjs fails if a report is ever tracked).
//
// Usage: node engines/hunt-report.mjs [--week YYYY-Www] [--out reports/]   (default: the current ISO week, local time)
//   Run with CWD = project root (or the installed workspace). Idempotent: rewrites the week file, keeping the
//   "Evaluación del agente" section the LM already wrote.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SOURCES = ['LinkedIn', 'Gmail', 'Indeed', 'GetOnBoard', 'Himalayas', 'Computrabajo', 'Dice', 'Hireline', 'Glassdoor', 'Dover', 'ATS', 'Bolsas', 'Web', 'Web local'];
export const TARGET_MIN = [120, 150];                      // a full hunt should take 2–2.5 h (owner target 2026-12-17)
const EVAL_HEADING = '## Evaluación del agente';
const EVAL_HINT = '<!-- LM: append your STRATEGY EVALUATION of this week below (what to keep, rotate, stop; whether the deterministic\n     recommendations make sense). Counts and channel names only — never candidate data, companies or URLs.\n     This section is preserved when the report is regenerated. -->';

// ── dates (local time, ISO-8601 weeks) ────────────────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function isoWeek(d = new Date()) {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
  t.setDate(t.getDate() + 4 - (t.getDay() || 7));          // the Thursday of this week decides the year
  const y = t.getFullYear();
  const doy = Math.round((t - new Date(y, 0, 1, 12)) / 864e5);   // 0-based day of year of that Thursday (DST-safe)
  return `${y}-W${pad(Math.floor(doy / 7) + 1)}`;
}
export function weekDays(week) {
  const m = /^(\d{4})-W(\d{2})$/.exec(week || '');
  if (!m) return null;
  const y = +m[1], w = +m[2];
  if (w < 1 || w > 53) return null;
  const jan4 = new Date(y, 0, 4, 12);
  const mon = new Date(y, 0, 4 - ((jan4.getDay() + 6) % 7) + 7 * (w - 1), 12);
  const days = Array.from({ length: 7 }, (_, i) => ymd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i, 12)));
  return isoWeek(new Date(`${days[3]}T12:00:00`)) === week ? days : null;   // W53 only exists in some years
}

// ── readers (tolerant, never throw) ───────────────────────────────────────────────────────────────────────
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const list = (dir, re) => { try { return readdirSync(dir).filter((f) => re.test(f)).sort(); } catch { return []; } };
// Same tolerance as Rust read_metrics: "32,819" · "32.819" · "60k" · "~60000".
export function int(s) {
  const t = String(s ?? '').trim().replace(/^~/, '').toLowerCase();
  const m = /^([\d.,]+)\s*([km])$/.exec(t);
  if (m) return Math.round(parseFloat(m[1].replace(',', '.')) * (m[2] === 'k' ? 1e3 : 1e6)) || 0;
  return parseInt(t.replace(/\D/g, ''), 10) || 0;
}

export function parseMetrics(text) {
  const rows = [];
  let inHunts = false;
  for (const line of String(text).split('\n')) {
    const t = line.trim();
    if (t.startsWith('## ')) { inHunts = /^## hunts$/i.test(t); continue; }
    if (!inHunts || !t.startsWith('- ')) continue;
    const p = t.slice(2).split(' — ').map((x) => x.trim());
    if (p.length < 6) continue;
    const by = {};
    for (const kv of p[5].split(',')) { const i = kv.indexOf(':'); if (i > 0 && /\d/.test(kv.slice(i + 1))) by[kv.slice(0, i).trim()] = int(kv.slice(i + 1)); }
    const num = (s, pre) => (s && s.startsWith(pre) ? int(s.slice(pre.length)) : 0);
    rows.push({ date: p[0], day: p[0].slice(0, 10), tokens: num(p[2], 'tokens='), total: num(p[3], 'total='), real: num(p[4], 'real='), by });
  }
  return rows;
}

// `## CANAL …` header → channel column (fixed vocabulary first, then the header's own name for a new connection).
export function channelOfHeader(h) {
  const l = h.toLowerCase();
  if (!/^##\s+canal\b/.test(l)) return null;
  if (/canal (a|c)\b|linkedin/.test(l)) return 'LinkedIn';
  for (const s of SOURCES) if (l.includes(s.toLowerCase())) return s;
  if (/getonbrd/.test(l)) return 'GetOnBoard';
  const name = h.replace(/^##\s+canal\s+/i, '').split(/\s+[—–-]\s+/).pop().replace(/[()_*`]/g, '').trim();
  return name ? name.slice(0, 40) : null;
}
const DISCARDED = /fuera de la ventana|duplicad|descartad|cerrad|expired|closed|no aplica/i;
export function parseOffers(text, days) {
  const inWeek = new Set(days || []);
  const per = {};
  let ch = null;
  for (const line of String(text).split('\n')) {
    if (/^##\s/.test(line)) { ch = channelOfHeader(line); continue; }
    const m = /^- \[([ x~>+\-])\]/.exec(line);
    if (!ch || !m) continue;
    const s = (per[ch] ||= { rows: 0, pending: 0, applied: 0, flag: 0, active: 0, hired: 0, rejected: 0, discarded: 0, week: 0, weekApplied: 0 });
    s.rows++;
    const box = m[1];
    const isApplied = box === 'x' && !DISCARDED.test(line);
    if (box === ' ') s.pending++;
    else if (box === 'x') { if (isApplied) s.applied++; else s.discarded++; }
    else if (box === '~') s.flag++;
    else if (box === '>') s.active++;
    else if (box === '+') s.hired++;
    else if (box === '-') s.rejected++;
    const dated = (line.match(/\d{4}-\d{2}-\d{2}/g) || []).some((d) => inWeek.has(d));
    if (dated) { s.week++; if (isApplied || '>+'.includes(box)) s.weekApplied++; }
  }
  return per;
}

// Runner step id → metrics column (hunt-runner DEFAULT ids; unknown ids fall back to the step's own channel / id).
const STEP_CHANNEL = { linkedin: 'LinkedIn', 'linkedin-cards': 'LinkedIn', 'linkedin-urls': 'LinkedIn', gmail: 'Gmail', 'gmail-reader': 'Gmail',
  himalayas: 'Himalayas', dice: 'Dice', glassdoor: 'Glassdoor', hireline: 'Hireline', dover: 'Dover', indeed: 'Indeed', 'indeed-gmail': 'Indeed',
  getonbrd: 'GetOnBoard', computrabajo: 'Computrabajo', ats: 'ATS' };
export function stepChannel(id, step = {}) {
  if (step.channel) return String(step.channel);
  if (STEP_CHANNEL[id]) return STEP_CHANNEL[id];
  const base = String(id).split('-')[0];
  return SOURCES.find((s) => s.toLowerCase() === base.toLowerCase()) || base.charAt(0).toUpperCase() + base.slice(1);
}
const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };
export function laneSummary(state) {
  const steps = Object.entries(state?.steps || {}).map(([id, s]) => ({ id, channel: stepChannel(id, s), status: s.status || '?', minutes: +s.minutes || 0,
    start: ms(s.startedAt), end: ms(s.endedAt), exit: s.exit }));
  const starts = steps.map((s) => s.start).filter((x) => x != null), ends = steps.map((s) => s.end).filter((x) => x != null);
  const busy = steps.reduce((a, s) => a + s.minutes, 0);
  const wall = starts.length && ends.length ? Math.max(0, (Math.max(...ends) - Math.min(...starts)) / 6e4) : busy;
  return { steps, busy: +busy.toFixed(1), wall: +wall.toFixed(1) };
}

// ── collect everything for one week ───────────────────────────────────────────────────────────────────────
export function collect(root, week) {
  const days = weekDays(week);
  if (!days) throw new Error(`bad --week ${week} (expected YYYY-Www)`);
  const inWeek = (d) => days.includes(String(d || '').slice(0, 10));
  const P = (...p) => join(root, ...p);
  const metrics = parseMetrics(read(P('data', 'metrics.md'))).filter((r) => inWeek(r.day));
  const offers = parseOffers(read(P('data', 'offers-master.md')), days);
  const runs = [];
  for (const f of list(P('output', 'hunt'), /^state-\d{4}-\d{2}-\d{2}-[a-z0-9]+\.json$/)) {
    const [, date, lane] = /^state-(\d{4}-\d{2}-\d{2})-([a-z0-9]+)\.json$/.exec(f);
    if (!inWeek(date)) continue;
    const st = readJson(P('output', 'hunt', f));
    if (st) runs.push({ date, lane, ...laneSummary(st) });
  }
  const advice = [];
  for (const f of list(P('output', 'hunt'), /^advice-\d{4}-\d{2}-\d{2}\.json$/)) {
    const date = f.slice(7, 17);
    if (!inWeek(date)) continue;
    const a = readJson(P('output', 'hunt', f));
    if (a) advice.push({ date, confirmed: !!a.confirmed, channels: a.channels || {} });
  }
  const budgets = [];
  const lb = readJson(P('output', 'linkedin-budget.json'));
  if (lb && inWeek(lb.date)) budgets.push({ site: 'LinkedIn', date: lb.date, used: { views: +lb.views || 0, searches: +lb.searches || 0, pages: +lb.pages || 0 }, caps: { views: 150, searches: 12, pages: 100 } });
  const ib = readJson(P('output', 'board-sweep', 'indeed-budget.json'));
  if (ib && inWeek(ib.date)) budgets.push({ site: 'Indeed', date: ib.date, used: { views: +ib.views || 0 }, caps: { views: 60 } });
  const blocks = [];
  const reason = (r) => String(r || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90);
  const addBlock = (file, b) => {
    if (!b || !inWeek(b.date || b.at)) return;
    const site = String(b.site || file.replace(/-block\.json$/, '')).toLowerCase();
    blocks.push({ date: String(b.date || b.at).slice(0, 10), site, reason: reason(b.reason) });
  };
  for (const f of list(P('output'), /-block\.json$/)) addBlock(f, readJson(P('output', f)));
  for (const f of list(P('output', 'board-sweep'), /-block\.json$/)) addBlock(f, readJson(P('output', 'board-sweep', f)));
  const rb = readJson(P('output', 'gmail-harvest', 'reader-blocks.json'));
  if (rb && inWeek(rb.date)) for (const [host, why] of Object.entries(rb.sites || {})) blocks.push({ date: rb.date, site: String(host).split('.').slice(-2, -1)[0] || host, reason: `offer-reader: ${reason(why)}` });
  return { week, days, metrics, offers, runs, advice, budgets, blocks };
}

// ── build the markdown ────────────────────────────────────────────────────────────────────────────────────
export const fmtMin = (m) => { const n = Math.round(m || 0); return n >= 60 ? `${Math.floor(n / 60)} h ${pad(n % 60)} min` : `${n} min`; };
const table = (head, rows) => (rows.length ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n') : '_(sin datos)_');
const BLOCKING = new Set(['blocked', 'login-needed', 'error', 'overload']);

export function buildReport(d, prevEval = '') {
  const cols = [...SOURCES];
  for (const r of d.metrics) for (const k of Object.keys(r.by)) if (!cols.includes(k)) cols.push(k);
  for (const k of Object.keys(d.offers)) if (!cols.includes(k)) cols.push(k);
  const real = Object.fromEntries(cols.map((c) => [c, d.metrics.reduce((a, r) => a + (r.by[c] || 0), 0)]));
  const totReal = d.metrics.reduce((a, r) => a + r.real, 0), totFound = d.metrics.reduce((a, r) => a + r.total, 0);
  const tokens = d.metrics.reduce((a, r) => a + r.tokens, 0);
  const minutesBy = {}, statusBy = {};
  for (const run of d.runs) for (const s of run.steps) {
    minutesBy[s.channel] = (minutesBy[s.channel] || 0) + s.minutes;
    (statusBy[s.channel] ||= []).push(s.status);
    if (!cols.includes(s.channel)) cols.push(s.channel);
  }
  const huntDays = [...new Set(d.runs.map((r) => r.date))].sort();
  const dayDur = Object.fromEntries(huntDays.map((day) => [day, Math.max(...d.runs.filter((r) => r.date === day).map((r) => r.wall))]));
  const L = [];
  L.push(`# Informe semanal de la cacería — ${d.week}`, '');
  L.push(`> Generado por \`engines/hunt-report.mjs\` (0 tokens) el ${ymd(new Date())} · semana ${d.days[0]} → ${d.days[6]} · solo cifras, canales y duraciones (sin datos del candidato). El bot propone; el agente evalúa al final.`, '');

  L.push('## Resumen', '');
  const invalid = d.metrics.filter((r) => Object.values(r.by).reduce((a, b) => a + b, 0) !== r.real || r.real > r.total);
  L.push(`- Cacerías registradas (data/metrics.md): **${d.metrics.length}** · ofertas encontradas: **${totFound}** · reales: **${totReal}**${totFound ? ` (${(100 * totReal / totFound).toFixed(2)} %)` : ''}`);
  L.push(`- Días con hunt-runner: **${huntDays.length}**${huntDays.length ? ` · duración media: **${fmtMin(huntDays.reduce((a, k) => a + dayDur[k], 0) / huntDays.length)}** (objetivo ${fmtMin(TARGET_MIN[0])}–${fmtMin(TARGET_MIN[1])})` : ''}`);
  L.push(`- Canales con reales: **${cols.filter((c) => real[c] > 0).length}** / ${cols.length} · bloqueos: **${d.blocks.length}** · tokens LLM de búsqueda: **${tokens}**`);
  if (invalid.length) L.push(`- ⚠ ${invalid.length} fila(s) de métricas rompen las invariantes (suma por fuente == real, real ≤ total): ${invalid.map((r) => r.date).join(', ')}`);
  L.push('');

  L.push('## Tiempo', '');
  if (!d.runs.length) L.push('_(sin archivos output/hunt/state-*.json esta semana — el hunt-runner no corrió)_');
  else {
    L.push(table(['Día', 'Carril', 'Duración (reloj)', 'Motores (suma)', 'Pasos', 'vs objetivo'],
      d.runs.map((r) => [r.date, r.lane, fmtMin(r.wall), fmtMin(r.busy), String(r.steps.length), dayDur[r.date] === r.wall ? (r.wall > TARGET_MIN[1] ? `+${fmtMin(r.wall - TARGET_MIN[1])}` : 'en objetivo') : '—'])));
    L.push('');
    const eng = {};
    for (const r of d.runs) for (const s of r.steps) { const e = (eng[`${r.lane}·${s.id}`] ||= { lane: r.lane, id: s.id, channel: s.channel, runs: 0, minutes: 0, statuses: {} }); e.runs++; e.minutes += s.minutes; e.statuses[s.status] = (e.statuses[s.status] || 0) + 1; }
    L.push('Por motor (semana):', '');
    L.push(table(['Carril', 'Paso', 'Canal', 'Corridas', 'Minutos', 'Media', 'Estados'],
      Object.values(eng).sort((a, b) => b.minutes - a.minutes).map((e) => [e.lane, e.id, e.channel, String(e.runs), fmtMin(e.minutes), fmtMin(e.minutes / e.runs), Object.entries(e.statuses).map(([k, v]) => `${k}×${v}`).join(' ')])));
  }
  L.push('');

  L.push('## Volumen y rendimiento por canal', '');
  L.push(table(['Canal', 'Reales (semana)', 'Filas en el mapa', 'Pendientes', 'Aplicadas', 'Activas/contratado', 'Con fecha de la semana', 'Aplicadas de la semana', 'Minutos', 'Min / real'],
    cols.filter((c) => real[c] || d.offers[c]?.rows || minutesBy[c]).map((c) => {
      const o = d.offers[c] || {};
      const min = minutesBy[c] || 0;
      return [c, String(real[c] || 0), String(o.rows || 0), String(o.pending || 0), String(o.applied || 0), String((o.active || 0) + (o.hired || 0)), String(o.week || 0), String(o.weekApplied || 0),
        min ? fmtMin(min) : '—', min ? (real[c] ? (min / real[c]).toFixed(1) : '∞') : '—'];
    })));
  L.push('');

  L.push('## Cupos y bloqueos', '');
  if (d.budgets.length) {
    for (const b of d.budgets) L.push(`- ${b.site} (${b.date}): ${Object.entries(b.used).map(([k, v]) => `${k} ${v}/${b.caps[k] ?? '?'}`).join(' · ')} _(tope por defecto; el usuario puede tener otro)_`);
  } else L.push('- Cupos: _(ningún archivo de cupo fechado en la semana)_');
  if (d.blocks.length) for (const b of d.blocks.sort((x, y) => x.date.localeCompare(y.date))) L.push(`- ⛔ ${b.date} · ${b.site}${b.reason ? ` — ${b.reason}` : ''}`);
  else L.push('- Bloqueos: ninguno registrado en la semana ✓');
  const stepIssues = d.runs.flatMap((r) => r.steps.filter((s) => BLOCKING.has(s.status)).map((s) => `${r.date} ${r.lane}·${s.id}: ${s.status}${s.exit != null ? ` (exit ${s.exit})` : ''}`));
  if (stepIssues.length) L.push(`- Pasos con problema: ${stepIssues.join(' · ')}`);
  L.push('');

  L.push('## Asesor', '');
  if (!d.advice.length) L.push('_(sin output/hunt/advice-*.json esta semana — `node engines/channel-advisor.mjs` no corrió)_');
  for (const a of d.advice) {
    L.push(`- **${a.date}** — ${a.confirmed ? 'confirmado por el usuario' : 'NO confirmado (el runner corrió todo)'}`);
    const by = {};
    for (const [c, v] of Object.entries(a.channels)) (by[v.verdict || '?'] ||= []).push(`${c}${v.why === 'set by the user' ? ' (cambiado por el usuario)' : ''}`);
    for (const [verdict, chs] of Object.entries(by)) L.push(`  - ${verdict}: ${chs.join(', ')}`);
    const ran = new Set(d.runs.filter((r) => r.date === a.date).flatMap((r) => r.steps.filter((s) => s.status !== 'advisor-skip').map((s) => s.channel)));
    const skippedButRan = Object.entries(a.channels).filter(([c, v]) => ['skip', 'rotate'].includes(v.verdict) && !v.due && ran.has(c)).map(([c]) => c);
    if (skippedButRan.length) L.push(`  - propuesto omitir pero corrió igual: ${skippedButRan.join(', ')}`);
  }
  L.push('');

  L.push('## Tokens', '');
  L.push(`- Tokens LLM de búsqueda en la semana: **${tokens}** (los motores deterministas cuentan 0)`);
  L.push(`- Por cacería: ${d.metrics.length ? Math.round(tokens / d.metrics.length) : 0} · por oferta real: ${totReal ? Math.round(tokens / totReal) : '—'}`);
  L.push('');

  L.push('## Recomendaciones deterministas', '');
  const rec = recommendations(d, { real, minutesBy, dayDur, tokens, totReal });
  L.push(...(rec.length ? rec.map((r) => `- ${r}`) : ['- Nada que cambiar según las reglas: tiempos y volumen dentro de lo esperado.']));
  L.push('');

  L.push(EVAL_HEADING, '');
  L.push(prevEval.trim() ? prevEval.trim() : EVAL_HINT);
  L.push('');
  return L.join('\n');
}

export function recommendations(d, { real, minutesBy, dayDur, tokens, totReal }) {
  const out = [];
  // 1) slow engine with nothing real → rotate it
  const eng = {};
  for (const r of d.runs) for (const s of r.steps) { const k = `${r.lane}·${s.id}`; (eng[k] ||= { id: s.id, channel: s.channel, max: 0, minutes: 0 }); eng[k].max = Math.max(eng[k].max, s.minutes); eng[k].minutes += s.minutes; }
  for (const e of Object.values(eng)) if (e.max > 30 && !real[e.channel]) out.push(`**${e.id}** tardó hasta ${fmtMin(e.max)} y su canal (${e.channel}) dejó 0 reales en la semana → rotarlo (\`channel-advisor --set ${e.channel}=rotate:7\`) o bajar su \`--max\`.`);
  // 2) hunt over target → the heaviest engines
  for (const [day, dur] of Object.entries(dayDur)) if (dur > TARGET_MIN[1]) {
    const top = d.runs.filter((r) => r.date === day).flatMap((r) => r.steps.map((s) => ({ ...s, lane: r.lane }))).sort((a, b) => b.minutes - a.minutes).slice(0, 3);
    out.push(`${day}: la cacería duró ${fmtMin(dur)} (> ${fmtMin(TARGET_MIN[1])}). Más pesados: ${top.map((s) => `${s.lane}·${s.id} ${fmtMin(s.minutes)}`).join(', ')}.`);
  }
  // 3) lane imbalance → move a step
  for (const day of Object.keys(dayDur)) {
    const lanes = d.runs.filter((r) => r.date === day);
    const a = lanes.find((r) => r.lane === 'a'), b = lanes.find((r) => r.lane === 'b');
    if (!a || !b) continue;
    const [long, short] = a.wall >= b.wall ? [a, b] : [b, a];
    if (long.wall - short.wall > 30 && long.wall > 1.5 * short.wall) {
      const heavy = [...long.steps].sort((x, y) => y.minutes - x.minutes)[0];
      out.push(long.lane === 'b'
        ? `${day}: carril b (${fmtMin(b.wall)}) mucho más largo que a (${fmtMin(a.wall)}) → alternar días para **${heavy?.id || '?'}** (${fmtMin(heavy?.minutes)}) o rotar canales de bajo rendimiento de b.`
        : `${day}: carril a (${fmtMin(a.wall)}) mucho más largo que b (${fmtMin(b.wall)}) → LinkedIn no puede ir en b: bajar \`linkedinTopTitles\`/las vistas, o usar el carril b libre para el canal Web en la sesión.`);
    }
  }
  // 4) channel blocked twice → rest 7 days
  const blocked = {};
  for (const b of d.blocks) blocked[b.site] = (blocked[b.site] || 0) + 1;
  for (const r of d.runs) for (const s of r.steps) if (s.status === 'blocked') { const k = s.channel.toLowerCase(); blocked[k] = (blocked[k] || 0) + 1; }
  for (const [site, n] of Object.entries(blocked)) if (n >= 2) out.push(`**${site}** bloqueado ${n} veces esta semana → descansarlo 7 días (\`channel-advisor --set <Canal>=rotate:7\`) y revisar el ritmo; nunca reintentar el mismo día.`);
  // 5) login needed / errors
  const login = [...new Set(d.runs.flatMap((r) => r.steps.filter((s) => s.status === 'login-needed').map((s) => s.channel)))];
  if (login.length) out.push(`Sesión caída en: ${login.join(', ')} → el usuario inicia sesión desde Conexiones → Conectar → Verificar antes de la próxima cacería.`);
  const errs = d.runs.flatMap((r) => r.steps.filter((s) => s.status === 'error').map((s) => `${r.date} ${r.lane}·${s.id}`));
  if (errs.length) out.push(`Pasos con error (${errs.join(', ')}) → revisar su log en output/hunt/<fecha>/<paso>.log (protocolo del skill \`connections\`).`);
  // 6) LinkedIn real / views ratio
  const lb = d.budgets.find((b) => b.site === 'LinkedIn');
  if (lb && lb.used.views >= 30) {
    const realDay = d.metrics.filter((r) => r.day === lb.date).reduce((a, r) => a + (r.by.LinkedIn || 0), 0);
    const ratio = realDay / lb.used.views;
    if (ratio < 0.05) out.push(`LinkedIn ${lb.date}: ${realDay} reales / ${lb.used.views} vistas (${(ratio * 100).toFixed(1)} %) → menos títulos y más profundos (\`linkedinTopTitles\`), modo \`--read easy\`.`);
  }
  // 7) tokens per real
  if (totReal && tokens / totReal > 8000) out.push(`${Math.round(tokens / totReal)} tokens por oferta real → leer menos JDs con el LM (prefiltro de tarjeta, \`--shortlist\` en Web) antes de triar.`);
  // 8) metrics invariants
  const bad = d.metrics.filter((r) => Object.values(r.by).reduce((a, b) => a + b, 0) !== r.real || r.real > r.total);
  if (bad.length) out.push(`Recalcular ${bad.length} fila(s) de data/metrics.md con \`node engines/merge-offers.mjs --metrics --session <fecha> --total N\`.`);
  // 9) confirmed advice never produced
  if (d.runs.length && !d.advice.some((a) => a.confirmed)) out.push('El asesor de canales no se confirmó ningún día → mostrar la propuesta y correr `channel-advisor --confirm` para que el runner omita los canales muertos.');
  return out;
}

export function previousEvaluation(text) {
  const i = String(text).indexOf(EVAL_HEADING);
  if (i < 0) return '';
  const body = text.slice(i + EVAL_HEADING.length).replace(/<!--[\s\S]*?-->/g, '').trim();
  return body;
}

export function writeReport({ root = process.cwd(), week = isoWeek(), out = 'reports' } = {}) {
  const d = collect(root, week);
  const dir = join(root, out);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `hunt-${week}.md`);
  const prev = existsSync(file) ? previousEvaluation(read(file)) : '';
  const md = buildReport(d, prev);
  writeFileSync(file, md);
  return { file, lines: md.split('\n').length, data: d };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const argv = process.argv.slice(2);
  const arg = (k, def) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
  const week = arg('--week', isoWeek());
  if (!weekDays(week)) { console.error(`usage: node engines/hunt-report.mjs [--week YYYY-Www] [--out reports/]  (bad week: ${week})`); process.exit(1); }
  const outDir = arg('--out', 'reports').replace(/\/+$/, '');
  if (/(^|\/)\.\.(\/|$)/.test(outDir) || outDir.startsWith('/')) { console.error('--out must be a folder inside the project (no .. / absolute paths)'); process.exit(1); }
  const r = writeReport({ week, out: outDir });
  console.log(`✓ HUNT-REPORT ${week} → ${r.file.replace(process.cwd() + '/', '')} (${r.lines} lines · ${r.data.metrics.length} hunts · ${r.data.runs.length} lane runs · ${r.data.blocks.length} blocks)`);
}
