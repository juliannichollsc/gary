// Offline test for engines/hunt-report.mjs (0 tokens, temp dir only, synthetic data): node engines/hunt-report.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isoWeek, weekDays, parseMetrics, parseOffers, channelOfHeader, laneSummary, int, previousEvaluation } from './hunt-report.mjs';

let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

// ── pure helpers ──
eq('isoWeek mid-December', isoWeek(new Date('2026-12-17T12:00:00')), '2026-W51');
eq('isoWeek year boundary (Jan 1 2027 belongs to 2026-W53)', isoWeek(new Date('2027-01-01T12:00:00')), '2026-W53');
eq('weekDays Monday → Sunday', [weekDays('2026-W51')[0], weekDays('2026-W51')[6]], ['2026-12-14', '2026-12-20']);
eq('weekDays rejects a week that does not exist', [weekDays('2025-W53'), weekDays('2026-W00'), weekDays('junk')], [null, null, null]);
eq('int tolerates LM-written numbers', [int('32,819'), int('~60k'), int('1.2m'), int('')], [32819, 60000, 1200000, 0]);
eq('channelOfHeader fixed + new connection', [channelOfHeader('## CANAL A — LinkedIn EasyApply'), channelOfHeader('## CANAL D — Himalayas'), channelOfHeader('## CANAL Torre'), channelOfHeader('## Summary by channel')], ['LinkedIn', 'Himalayas', 'Torre', null]);

const METRICS = ['# Metrics', '', '## Hunts',
  '- 2026-12-08T09:00 — m — tokens=999 — total=10 — real=1 — LinkedIn:1, Gmail:0',                          // previous week
  '- 2026-12-15T09:00 — m — tokens=40000 — total=500 — real=6 — LinkedIn:2, Gmail:1, Himalayas:0, ATS:1, Bolsas:0, Web:0, Torre:2',
  '- 2026-12-17T10:30 — m — tokens=20000 — total=300 — real=4 — LinkedIn:0, Gmail:3, Himalayas:0, ATS:1, Bolsas:0, Web:0', ''].join('\n');
const rows = parseMetrics(METRICS);
eq('parseMetrics keeps extra columns', [rows.length, rows[1].by.Torre, rows[2].real], [3, 2, 4]);

const OFFERS = ['# map', '## Summary by channel', '- [ ] not a row of a channel', '',
  '## CANAL A — LinkedIn EasyApply',
  '- [x] **Co** — Dev — 4.2 — https://example.com/1 — aplicada 2026-12-15',
  '- [ ] **Co** — Dev — 4.0 — https://example.com/2 — filt:2026-12-16',
  '- [x] **Co** — Dev — s/JD — https://example.com/3 — filt:2026-12-01 — fuera de la ventana de 7 días',
  '## CANAL Torre',
  '- [>] **Co** — Dev — 4.5 — https://example.com/4 — 2026-12-17 entrevista', ''].join('\n');
const off = parseOffers(OFFERS, weekDays('2026-W51'));
eq('parseOffers: applied excludes expired [x]; week counts', [off.LinkedIn.rows, off.LinkedIn.applied, off.LinkedIn.discarded, off.LinkedIn.week, off.LinkedIn.weekApplied, off.Torre.active, off.Torre.weekApplied], [3, 1, 1, 2, 1, 1, 1]);

const lane = laneSummary({ steps: { gmail: { status: 'ok', minutes: 20, startedAt: '2026-12-17T10:00:00Z', endedAt: '2026-12-17T10:20:00Z' },
  himalayas: { status: 'ok', minutes: 40, startedAt: '2026-12-17T10:30:00Z', endedAt: '2026-12-17T11:10:00Z' }, dover: { status: 'advisor-skip' } } });
eq('laneSummary: wall clock vs busy minutes', [lane.wall, lane.busy, lane.steps.map((s) => s.channel)], [70, 60, ['Gmail', 'Himalayas', 'Dover']]);

// ── end-to-end in a temp workspace ──
const root = mkdtempSync(join(tmpdir(), 'gary-report-'));
try {
  mkdirSync(join(root, 'data'), { recursive: true });
  mkdirSync(join(root, 'output', 'hunt'), { recursive: true });
  mkdirSync(join(root, 'output', 'board-sweep'), { recursive: true });
  mkdirSync(join(root, 'output', 'gmail-harvest'), { recursive: true });
  writeFileSync(join(root, 'data', 'metrics.md'), METRICS);
  writeFileSync(join(root, 'data', 'offers-master.md'), OFFERS);
  const st = (steps) => JSON.stringify({ steps });
  writeFileSync(join(root, 'output', 'hunt', 'state-2026-12-17-a.json'), st({
    linkedin: { status: 'ok', exit: 0, minutes: 85, startedAt: '2026-12-17T08:00:00Z', endedAt: '2026-12-17T09:25:00Z' } }));
  writeFileSync(join(root, 'output', 'hunt', 'state-2026-12-17-b.json'), st({
    gmail: { status: 'ok', exit: 0, minutes: 10, startedAt: '2026-12-17T08:00:00Z', endedAt: '2026-12-17T08:10:00Z' },
    dice: { status: 'ok', exit: 0, minutes: 45, startedAt: '2026-12-17T08:10:00Z', endedAt: '2026-12-17T08:55:00Z' },
    glassdoor: { status: 'login-needed', exit: 6, minutes: 1, startedAt: '2026-12-17T08:55:00Z', endedAt: '2026-12-17T08:56:00Z' },
    hireline: { status: 'blocked', exit: 2, minutes: 2, startedAt: '2026-12-17T08:56:00Z', endedAt: '2026-12-17T08:58:00Z' } }));
  writeFileSync(join(root, 'output', 'hunt', 'state-2026-12-01-a.json'), st({ linkedin: { status: 'ok', minutes: 300 } }));   // other week
  writeFileSync(join(root, 'output', 'hunt', 'advice-2026-12-17.json'), JSON.stringify({ date: '2026-12-17', confirmed: true,
    channels: { Dice: { verdict: 'run', why: 'set by the user' }, Dover: { verdict: 'skip', every: 14, due: false, why: 'x' } } }));
  writeFileSync(join(root, 'output', 'linkedin-budget.json'), JSON.stringify({ date: '2026-12-17', views: 120, searches: 12, pages: 79 }));
  writeFileSync(join(root, 'output', 'board-sweep', 'indeed-budget.json'), JSON.stringify({ date: '2026-12-02', views: 30 }));   // other week → omitted
  writeFileSync(join(root, 'output', 'linkedin-block.json'), JSON.stringify({ date: '2026-12-16', reason: 'HTTP 429 https://example.com/x' }));
  writeFileSync(join(root, 'output', 'board-sweep', 'hireline-block.json'), JSON.stringify({ site: 'hireline', date: '2026-12-15', reason: 'login wall' }));
  writeFileSync(join(root, 'output', 'gmail-harvest', 'reader-blocks.json'), JSON.stringify({ date: '2026-12-17', sites: { 'co.example.com': 'login wall' } }));

  const engine = fileURLToPath(new URL('./hunt-report.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [engine, '--week', '2026-W51'], { cwd: root, encoding: 'utf8' });
  const r = run();
  eq('cli exits 0', [r.status, /HUNT-REPORT 2026-W51/.test(r.stdout)], [0, true]);
  const file = join(root, 'reports', 'hunt-2026-W51.md');
  const md = readFileSync(file, 'utf8');
  const heads = md.split('\n').filter((l) => /^## /.test(l));
  eq('all sections present, in order', heads, ['## Resumen', '## Tiempo', '## Volumen y rendimiento por canal', '## Cupos y bloqueos', '## Asesor', '## Tokens', '## Recomendaciones deterministas', '## Evaluación del agente']);
  eq('only this week: 2 hunts, 10 real, tokens 60000', [/Cacerías registradas \(data\/metrics\.md\): \*\*2\*\*/.test(md), /reales: \*\*10\*\*/.test(md), /\*\*60000\*\*/.test(md), !/300 min|5 h 00 min/.test(md)], [true, true, true, true]);
  eq('extra channel Torre gets its own row', /\| Torre \| 2 \|/.test(md), true);
  eq('hunt duration = slowest lane (85 min)', /1 h 25 min/.test(md), true);
  eq('budget in the week shown, other week omitted', [/LinkedIn \(2026-12-17\): views 120\/150/.test(md), /Indeed \(2026-12-02\)/.test(md)], [true, false]);
  eq('blocks listed, URLs stripped', [/⛔ 2026-12-16 · linkedin — HTTP 429/.test(md), /https?:\/\//.test(md)], [true, false]);
  eq('recommendations: slow engine with 0 real (dice), hireline blocked twice, login needed', [/\*\*dice\*\* tardó/.test(md), /\*\*hireline\*\* bloqueado 2 veces/.test(md), /Sesión caída en: Glassdoor/.test(md)], [true, true, true]);
  eq('advisor: user override flagged', /run: Dice \(cambiado por el usuario\)/.test(md), true);
  eq('evaluation section carries the LM hint', /<!-- LM: append your STRATEGY EVALUATION/.test(md), true);

  // idempotent + the agent's evaluation survives a rewrite
  writeFileSync(file, `${md}\nMantener LinkedIn; rotar Dice.\n`);
  const r2 = run();
  const md2 = readFileSync(file, 'utf8');
  eq('rewrite keeps the agent evaluation, once', [r2.status, md2.split('Mantener LinkedIn; rotar Dice.').length - 1, /<!-- LM: append/.test(md2)], [0, 1, false]);
  eq('previousEvaluation strips the hint comment', previousEvaluation(md), '');
  const bad = spawnSync(process.execPath, [engine, '--week', '2026-12'], { cwd: root, encoding: 'utf8' });
  eq('bad --week → usage, exit 1', bad.status, 1);
} finally { rmSync(root, { recursive: true, force: true }); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
