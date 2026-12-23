// Offline test for engines/hunt-parallel.mjs (0 tokens, no files touched): node engines/hunt-parallel.test.mjs
import { terminalsFor, layout, claim, brief, blocksWanted } from './hunt-parallel.mjs';
import { orderByYield, activeSession, workerGone } from './_hunt-session.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const B = (level, availGB, mlevel = 'ok', maxBots = 2) => ({ level, maxBots, machine: { level: mlevel, availGB, why: mlevel === 'ok' ? '' : 'CPU 95%' } });
eq('medium + 14 GB + 12 cores → 3 terminals', terminalsFor(B('medium', 14.8), 12).n, 3);
eq('very_low → 1 terminal', terminalsFor(B('very_low', 14.8, 'ok', 1), 12).n, 1);
eq('low → 2 terminals', terminalsFor(B('low', 14.8, 'ok', 1), 12).n, 2);
eq('4 cores → at most 2', terminalsFor(B('high', 14.8), 4).n, 2);
eq('2 cores → 1', terminalsFor(B('high', 14.8), 2).n, 1);
eq('5 GB free, 2 bots → 2 terminals (RAM)', terminalsFor(B('medium', 5), 12).n, 2);
eq('4 GB free → 1 terminal', terminalsFor(B('medium', 4), 12).n, 1);
eq('busy computer → 1 terminal, says why', [terminalsFor(B('high', 14.8, 'high'), 12).n, /busy computer/.test(terminalsFor(B('high', 14.8, 'high'), 12).why)], [1, true]);
eq('--max-terminals caps it', terminalsFor(B('high', 14.8), 12, 2).n, 2);

const MORE = { m1: true, m2: true };
eq('layout 3 (owner blocks): main | Global+LATAM | other regions + Web', layout(3, true, MORE).map((x) => [x.t, x.lanes.join(','), x.web]), [[1, 'a,b,c,d', false], [2, 'm1', false], [3, 'm2', true]]);
eq('layout 2: main | every region + Web', layout(2, true, MORE).map((x) => [x.t, x.lanes.join(','), x.web]), [[1, 'a,b,c,d', false], [2, 'm1,m2', true]]);
eq('layout 1: everything in T1', layout(1, true, MORE).map((x) => [x.t, x.lanes.join(','), x.web]), [[1, 'a,b,c,d,m1,m2', true]]);
eq('no region boards enabled, Web on → main + Web terminal', layout(3, true, { m1: false, m2: false }).map((x) => [x.t, x.lanes.join(','), x.web]), [[1, 'a,b,c,d', false], [2, '', true]]);
eq('Estándar (no Más conexiones, no Web) → one terminal', layout(3, false, { m1: false, m2: false }).length, 1);
eq('blocksWanted counts only blocks with work', [blocksWanted(true, MORE), blocksWanted(false, { m1: true, m2: false }), blocksWanted(false, { m1: false, m2: false })], [3, 2, 1]);

const now = Date.parse('2026-12-22T15:41:00Z');
const S = { row: '2026-12-22T10:40', date: '2026-12-22', nonce: '0123456789abcdef', status: 'requested', createdAt: '2026-12-22T15:40:00Z', scope: 'completo', goal: 50, web: true, more: MORE,
  terminals: layout(3, true, MORE).map((x) => ({ ...x, status: x.t === 1 ? 'running' : 'pending' })) };
let c = claim(S, '0123456789abcdef', 2, now);
eq('claim: 2 free slots → T2 + T3 open', [c.session.status, c.workers.map((w) => w.t)], ['claimed', [2, 3]]);
c = claim(S, '0123456789abcdef', 1, now);
eq('claim: 1 free slot → both region blocks + Web in T2', [c.workers.map((w) => [w.t, w.lanes.join(','), w.web]), c.session.terminals[0].lanes.join(',')], [[[2, 'm1,m2', true]], 'a,b,c,d']);
c = claim(S, '0123456789abcdef', 0, now);
eq('claim: no free slot → T1 keeps every lane', [c.session.status, c.workers.length, c.session.terminals[0].lanes.join(',')], ['no-slots', 0, 'a,b,c,d,m1,m2']);
eq('claim: a late claim after T1 gave up waiting (manual) still opens them', claim({ ...S, status: 'manual' }, '0123456789abcdef', 2, now).workers?.length, 2);
// --reopen (live test 2026-12-23): T2 joined, T3 never did → only T3 is opened again; 0 slots → T1 takes lane m2 + Web.
const R = { ...S, status: 'requested', requestedAt: '2026-12-22T15:40:30Z', terminals: [{ t: 1, lanes: ['a', 'b', 'c', 'd'], web: false, status: 'running' }, { t: 2, lanes: ['m1'], web: false, status: 'running' }, { t: 3, lanes: ['m2'], web: true, status: 'pending' }] };
c = claim(R, '0123456789abcdef', 1, now);
eq('reopen: only the missing T3 opens, T2 untouched', [c.workers.map((w) => w.t), c.session.terminals.find((x) => x.t === 2).status], [[3], 'running']);
c = claim(R, '0123456789abcdef', 0, now);
eq('reopen: no slot → T1 takes m2 + Web, T2 keeps m1', [c.session.terminals.map((x) => [x.t, x.lanes.join(','), x.web]), c.session.status], [[[1, 'a,b,c,d,m2', true], [2, 'm1', false]], 'no-slots']);
// Closed / dead workers (live test 2026-12-23): the app's --left marks `closed`; a joined agent pid that died = gone.
const C = { ...R, terminals: [{ t: 1, lanes: ['a', 'b', 'c', 'd'], web: false, status: 'running' }, { t: 2, lanes: ['m1'], web: false, status: 'closed' }, { t: 3, lanes: ['m2'], web: true, status: 'running', cliPid: 2 ** 22 + 12345 }] };
eq('workerGone: closed chat, dead agent pid, live one', [workerGone(C.terminals[1]), workerGone(C.terminals[2]), workerGone({ status: 'running', cliPid: process.pid })], [true, true, false]);
c = claim(C, '0123456789abcdef', 2, now);
eq('reopen: closed T2 and dead T3 are opened again', c.workers.map((w) => w.t), [2, 3]);
eq('claim: a marker with a forged nonce is refused', claim(S, 'ffffffffffffffff', 2, now).error, 'unknown nonce');
eq('claim: a non-hex "nonce" is refused', claim(S, '../../x', 2, now).error, 'unknown nonce');
eq('claim: only once', claim({ ...S, status: 'claimed' }, '0123456789abcdef', 2, now).error, 'session already claimed');
eq('claim: expires after 10 min', claim(S, '0123456789abcdef', 2, now + 11 * 60e3).error, 'request expired');

const b1 = brief(S, 1), b2 = brief(S, 2), b3 = brief(S, 3);
eq('brief T1: the whole main block (a b c d) with its session row', ['a', 'b', 'c', 'd'].map((l) => new RegExp(`--lane ${l} --session 2026-12-22T10:40`).test(b1)), [true, true, true, true]);
eq('brief T2: ONLY lane m1, --session auto merges, never re-asks', [/--lane m1 --session/.test(b2), /--lane (a|b|c|d|m2)\b/.test(b2), /--session auto/.test(b2), /never ask them again/.test(b2), /--done 2/.test(b2)], [true, false, true, true, true]);
eq('brief T3: lane m2 + the Web channel in the foreground', [/--lane m2/.test(b3), /Web channel IN THIS TERMINAL/.test(b3)], [true, true]);
eq('brief T1: coordinator closes the row', /--end/.test(b1), true);
eq('brief rápido: lane b only runs the Gmail steps', /--lane b --session \S+ --only gmail,gmail-reader/.test(brief({ ...S, scope: 'rapido' }, 1)), true);
eq('brief personalizado: the user picks are passed', /--lane b --session \S+ --only dice,indeed/.test(brief({ ...S, scope: 'personalizado', only: { b: ['dice', 'indeed'] } }, 1)), true);
eq('brief: unknown terminal', brief(S, 7).startsWith('⛔'), true);

// Lane b by yield (owner-approved 2026-12-22): Gmail head fixed, the rest by real offers per minute; no history = fixed order.
const ch = { gmail: 'Gmail', 'gmail-reader': 'Gmail', himalayas: 'Himalayas', dice: 'Dice', glassdoor: 'Glassdoor', dover: 'Dover', indeed: 'Indeed', 'indeed-gmail': 'Indeed', getonbrd: 'GetOnBoard' };
const LB = Object.keys(ch).map((id) => ({ id, channel: ch[id] }));
eq('orderByYield: measured channels first, unknown ones at the median', orderByYield(LB, { Himalayas: { avg4: 20, minutes: 10 }, Indeed: { avg4: 4, minutes: 54 }, Dover: { avg4: 0, minutes: 6 }, Dice: { avg4: 3, minutes: 5 } }).map((x) => x.id),
  ['gmail', 'gmail-reader', 'himalayas', 'dice', 'glassdoor', 'getonbrd', 'indeed', 'indeed-gmail', 'dover']);
eq('orderByYield: no history → the fixed order', orderByYield(LB, {}).map((x) => x.id), Object.keys(ch));

// Sessions: yesterday's unclosed session never steers today (judge 2026-12-22) — run in a temp dir.
const tmp = mkdtempSync(path.join(tmpdir(), 'gary-sess-')), cwd = process.cwd();
process.chdir(tmp);
mkdirSync('output/hunt', { recursive: true });
const NOW = Date.now(), y = new Date(NOW - 864e5).toLocaleDateString('sv');
writeFileSync(`output/hunt/session-${y}.json`, JSON.stringify({ row: `${y}T09:00`, status: 'claimed', createdAt: new Date(NOW - 20 * 3600e3).toISOString(), goalReachedAt: 'x', terminals: [] }));
eq('activeSession: a 20-h-old unclosed session is not active', activeSession(NOW), null);
writeFileSync(`output/hunt/session-${y}.json`, JSON.stringify({ row: `${y}T23:00`, status: 'claimed', createdAt: new Date(NOW - 2 * 3600e3).toISOString(), terminals: [] }));
eq('activeSession: a hunt that crossed midnight (2 h old) still is', activeSession(NOW)?.row, `${y}T23:00`);
process.chdir(cwd);
rmSync(tmp, { recursive: true, force: true });

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
