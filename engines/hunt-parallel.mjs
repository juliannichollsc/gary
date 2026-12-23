#!/usr/bin/env node
// hunt-parallel.mjs — split ONE big hunt across up to 3 GARY chat TERMINALS (owner order 2026-12-22, 0 tokens).
// Why: with ~25 connections the lanes (hunt-runner a · b · c) already run side by side, but ONE terminal LM triages and
// merges every channel in series and also does the Web research — the bots wait for the LM. Three DIFFERENT terminals
// (each its own LM process with its own, smaller context — NOT sub-agents of one terminal, which re-send one shared,
// growing context) each own a whole lane:
//   T1 = coordinator: lane a (LinkedIn + Easy Apply) + the user's scope/goal/filters/advisor answers + the final row
//   T2 = lane b (Gmail → offer-reader → every other session board + the user's extraBoards)
//   T3 = lane c (ATS + Bolsas, HTTP only) + the Web channel in the foreground when the scope includes it
// Fewer terminals when the computer can't take them (2: T1 = a + c, T2 = b + Web · 1: everything in T1, as before).
// Everything else is UNCHANGED: one bot per site (site locks), the machine budget counts browser bots on this computer
// whatever terminal started them, LinkedIn's daily budget is shared, every engine keeps its pacing and block files.
// All terminals merge into ONE metrics row through `merge-offers.mjs --session auto` (mutex + atomic writes).
//
//   T1 (after scope + goal + filters + advisor are confirmed with the user):
//     node engines/hunt-parallel.mjs --plan --scope rapido|estandar|completo|personalizado --goal 50|0 [--web]
//          [--only-a ids] [--only-b ids] [--only-c ids] [--max-terminals 1-3] [--wait 90]
//     → writes output/hunt/session-<date>.json, prints `⇶ GARY-PARALLEL {json}` (the GARY app opens the other
//       terminals and starts the user's CLI in each with its role prompt), waits for that, prints T1's brief.
//   GARY app:   --claim <nonce> --slots <free chat slots>   → `GARY-PARALLEL-CLAIMED {json}` (fewer slots → fewer terminals)
//   T2 / T3:    --join <t>                                  → that terminal's brief (lanes, commands, rules)
//   any:        --done <t> [--tokens N] [--model M]         → its job-search tokens ADDED to the row; `■ HUNT-PARALLEL-DONE` when all are
//   T1:         --status · --reopen (GARY opens again the terminals that never joined, were closed or whose agent ended) ·
//               --collapse (take their lanes) · the app: --left <t> when the user closes a worker's chat · --end (expire title-only rows >7 d,
//               check the row's invariants, close the session — the whole closing bookkeeping in one call)
// Every command after --plan works on the ACTIVE session (a hunt that crossed midnight keeps its date).
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { budget } from './_machine-guard.mjs';
import { HUNT_DIR, localDate, sessionFile, readSession, updateSession, withFileLock, writeAtomic, activeSession, agentPid, workerGone, workerMissing } from './_hunt-session.mjs';
import { updateMetrics, expireRows, parseRow } from './merge-offers.mjs';
import { measure } from './hunt-tokens.mjs';
import { moreLaneSteps, enabledBoards, MORE_BOARDS } from './_more-boards.mjs';
import { readUiLang, LANGS } from './ui-lang.mjs';

const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const ids = (k) => arg(k, '').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9-]{1,40}$/.test(s));
const SCOPES = ['rapido', 'estandar', 'completo', 'personalizado'];
const CLAIM_TTL = 10 * 60e3;

// How many terminals THIS computer can take now. An agent CLI is ~0.4–0.7 GB of RAM and mostly waits on the network;
// the browser bots are what load the machine, and they are capped by maxBots no matter how many terminals there are.
export function terminalsFor(b, cores = os.cpus().length, max = 3) {
  const why = [];
  let n = { very_low: 1, low: 2, medium: 3, high: 3, very_high: 3 }[b.level] ?? 2;
  if (n < 3) why.push(`Rendimiento "${b.level}"`);
  if (cores < 4) { n = 1; why.push(`${cores} CPU cores`); } else if (cores < 6 && n > 2) { n = 2; why.push(`${cores} CPU cores`); }
  // keep ~2 GB for the user + ~1 GB per browser bot the lanes may run + ~0.7 GB per EXTRA agent CLI
  const spare = b.machine.availGB - 2 - Math.min(b.maxBots, 2);
  const ramN = 1 + Math.max(0, Math.floor(spare / 0.7));
  if (ramN < n) { n = ramN; why.push(`free RAM ${b.machine.availGB} GB`); }
  if (b.machine.level !== 'ok') { n = 1; why.push(`busy computer (${b.machine.why || b.machine.level})`); }
  return { n: Math.max(1, Math.min(n, max)), why: why.join(' · ') };
}

// Who runs what. T1 always keeps lane a (LinkedIn, the 85-min critical path) and the user's questions.
// Lane d (apply queues as soon as the LM writes them) stays with T1: its pauses are questions for the user.
// Owner layout 2026-12-23 — by BLOCKS of connections, like Conexiones: T1 = the whole MAIN block (a LinkedIn · b the other
// main boards · c ATS/Bolsas · d apply queues); T2 = "Más conexiones" Global + Latinoamérica (lane m1); T3 = "Más
// conexiones" Centroamérica + Norteamérica + Europa + Asia-Pacífico (lane m2) + the Web channel. A block with nothing to
// do (no board logged in there, no Web) gets no terminal; fewer terminals → the blocks fold into fewer of them.
// `more` = which region lanes have boards the user enabled ({ m1, m2 }).
export function layout(n, web, more = { m1: false, m2: false }) {
  const main = ['a', 'b', 'c', 'd'];
  const m1 = more.m1 ? ['m1'] : [], m2 = more.m2 ? ['m2'] : [];
  if (n >= 3 && m1.length && (m2.length || web)) return [{ t: 1, lanes: main, web: false }, { t: 2, lanes: m1, web: false }, { t: 3, lanes: m2, web }];
  if (n >= 2 && (m1.length || m2.length || web)) return [{ t: 1, lanes: main, web: false }, { t: 2, lanes: [...m1, ...m2], web }];
  return [{ t: 1, lanes: [...main, ...m1, ...m2], web }];
}
// How many terminals the blocks can use (1 = main only).
export const blocksWanted = (web, more) => 1 + (more.m1 ? 1 : 0) + ((more.m2 || web) ? 1 : 0);

// The app's claim: validate the nonce (a marker line in a terminal can be printed by anything — a JD, a doc — but only
// this engine writes the session file), then shrink the split to the chat slots that are free.
export function claim(s, nonce, slots, now = Date.now()) {
  if (!s) return { error: 'no session today' };
  if (!/^[a-f0-9]{16}$/.test(nonce || '') || s.nonce !== nonce) return { error: 'unknown nonce' };
  // `manual` too: T1's 90-s wait can end before the CLI shows the marker (some TUIs print a command's output at the end).
  if (s.status !== 'requested' && s.status !== 'manual') return { error: `session already ${s.status}` };
  if (now - Date.parse(s.requestedAt || s.createdAt) > CLAIM_TTL) return { error: 'request expired' };
  // Only the workers that are not running yet are opened (a --reopen keeps the ones that joined).
  const open = s.terminals.filter(workerMissing);
  const fit = Math.max(0, Math.min(open.length, slots | 0));
  let terminals;
  if (fit === open.length) terminals = s.terminals.map((x) => (open.includes(x) ? { ...x, status: 'opening' } : x));
  else if (open.length === s.terminals.length - 1) terminals = layout(1 + fit, s.web, s.more).map((x) => ({ ...x, status: x.t === 1 ? 'running' : 'opening' }));
  else {                                                      // some joined, not every other one fits → T1 takes the rest
    const keep = open.slice(0, fit), rest = open.slice(fit);
    terminals = s.terminals.filter((x) => !rest.includes(x)).map((x) => (keep.includes(x) ? { ...x, status: 'opening' }
      : x.t === 1 ? { ...x, lanes: [...new Set([...x.lanes, ...rest.flatMap((r) => r.lanes)])].sort(), web: x.web || rest.some((r) => r.web) } : x));
  }
  const workers = terminals.filter((x) => x.t !== 1 && x.status === 'opening');
  return { session: { ...s, status: workers.length ? 'claimed' : 'no-slots', claimedAt: new Date(now).toISOString(), terminals }, workers };
}

// Rápido = Gmail alerts → offer-reader + LinkedIn + the ATS/Bolsas scan (CLAUDE.md "ASK the SCOPE").
const scopeOnly = (scope, lane) => (scope === 'rapido' && lane === 'b' ? ['gmail', 'gmail-reader'] : []);

export function brief(s, t) {
  const me = s.terminals.find((x) => x.t === t);
  if (!me) return `⛔ T${t} is not part of session ${s.row} (terminals: ${s.terminals.map((x) => `T${x.t}`).join(', ')})`;
  const total = s.terminals.length;
  const plan = `output/hunt/plan-${s.date}.json`;
  const runner = me.lanes.map((l) => {
    const only = (s.only?.[l]?.length ? s.only[l] : scopeOnly(s.scope, l));
    return `node engines/hunt-runner.mjs --lane ${l} --session ${s.row}${only.length ? ` --only ${only.join(',')}` : ''}${(l === 'b' || l === 'd') && existsSync(plan) ? ` --plan ${plan}` : ''}`;
  });
  const L = [
    `━━ GARY parallel hunt · row ${s.row} · you are T${t} of ${total} ━━`,
    `lanes: ${me.lanes.join(' + ')}${me.web ? ' + Web (foreground)' : ''} · scope: ${s.scope} · goal: ${s.goal > 0 ? `${s.goal} offers` : 'no cap'}`,
    `1. In the BACKGROUND (one Monitor per lane on HUNT-STEP-DONE|HUNT-LANE-DONE|HUNT-GOAL|⛔|⏸|NEEDS-ANSWERS|LOGIN-NEEDED|GARY-MACHINE):`,
    ...runner.map((r) => `     ${r}`),
    `   If one answers ⛔ HUNT-LANE-BUSY, its runner is ALREADY running (started by a terminal that closed): don't start it — Monitor its log output/hunt/${s.date}/lane-<x>.log instead (older runners: ls output/hunt/${s.date}/*lane-<x>*.log) and triage every ✔ HUNT-STEP-DONE already in it that is not merged yet.`,
    `2. Every ✔ HUNT-STEP-DONE → triage THAT channel → rows JSON → node engines/merge-offers.mjs --rows <file> --session auto [--add-total <jobs scanned>] — tell the user in one line what is ready to apply.`,
    ...(me.web ? [`3. Meanwhile, the Web channel IN THIS TERMINAL, foreground (skill source-web, its budget) → merge with --session auto.`] : []),
    `${me.web ? 4 : 3}. When your lanes print ■ HUNT-LANE-DONE (or 🎯 HUNT-GOAL-REACHED): node engines/hunt-parallel.mjs --done ${t} --tokens <your job-search tokens> --model <your model id>`,
  ];
  if (t === 1) {
    L.push(`${me.web ? 5 : 4}. Coordinator: after your own --done, when \`node engines/hunt-parallel.mjs --status\` shows every other terminal done (■ HUNT-PARALLEL-DONE) → node engines/hunt-parallel.mjs --end (expires title-only rows, checks the row, closes the session; + hunt-report at the end of the week).`);
    if (total > 1) L.push(`   The split is shown by GARY a moment after the marker; if this brief came before it, re-check with --status (status "claimed").`);
    if (total > 1) L.push(`   Your monitor on lane a ALSO watches the split: on ⏸ HUNT-PARALLEL-STALLED (a terminal not joined 4 min after opening) tell the user in one line and run --reopen; if GARY still can't open it, --collapse (you take its lanes) and start them here.`);
  }
  const ui = readUiLang();
  if (ui) L.push(`Language: GARY's interface is in ${LANGS[ui]} — write every message to the user in ${LANGS[ui]} (output/gary-lang.md).`);
  L.push(`Rules: scope, goal, filters and advisor are ALREADY confirmed${t === 1 ? '' : ' in T1 — never ask them again'}. Ask the user only what YOUR lane needs (NEEDS-ANSWERS, login) — GARY flags this chat in the sidebar. Never start an engine of another terminal's lane. Merge ONLY with --session auto (never a hand-made row)${t === 1 ? '' : '; T1 closes the row'}. On any GARY-MACHINE line: tell the user and start no new engine until _machine-guard reports ok.`);
  return L.join('\n');
}

const nowIso = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = localDate();
// The session every command after --plan works on: the active one (today's or a hunt that crossed midnight).
const sessionDate = () => activeSession()?.date ?? today;

async function cmdPlan() {
  const scope = arg('--scope', '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!SCOPES.includes(scope)) { console.error(`--scope must be one of ${SCOPES.join(' | ')} (the user's answer to the SCOPE question)`); process.exit(1); }
  if (arg('--goal', '') === '' || !/^\d+$/.test(arg('--goal'))) { console.error('--goal <N | 0 = no cap> (the user\'s answer to the GOAL question)'); process.exit(1); }
  const ROW_RE = /^[\w:.-]{1,40}$/;                        // same rule as the app (it goes into a prompt + a metrics row)
  if (arg('--row', '') && !ROW_RE.test(arg('--row'))) { console.error('--row: letters, digits, ":", ".", "-" only (≤40)'); process.exit(1); }
  // An unclosed session that is no longer active (>14 h, no lane runner alive) is closed here, never inherited.
  for (const d of [today, localDate(new Date(Date.now() - 864e5))]) {
    const old = readSession(d);
    if (old && old.status !== 'done' && (activeSession()?.date !== d)) updateSession(d, (x) => ({ ...x, status: 'done', endedAt: nowIso(), why: 'stale — closed by the next --plan' }));
  }
  const cur = readSession(today);
  if (cur && cur.status !== 'done' && !has('--replace')) {
    // Live test 2026-12-23: the user asked Completo again after closing T2/T3 → T1 silently joined the open session and no
    // chat was reopened. Now: same session, same row — reopen every worker that is not running, then T1's brief.
    const missing = cur.terminals.filter(workerMissing);
    console.log(`· a parallel hunt is already open today (row ${cur.row}) — this request continues it (a NEW one instead: --end, then --plan --replace).`);
    if (missing.length) { console.log(`· reopening ${missing.map((y) => `T${y.t} (lane ${y.lanes.join(' + ')}${y.web ? ' + Web' : ''}${workerGone(y) ? ', its chat was closed' : ''})`).join(' · ')}`); await cmdReopen(); }
    else console.log(brief(cur, 1));
    return;
  }
  const b = await budget();
  const max = Math.min(3, Math.max(1, parseInt(arg('--max-terminals', '3'), 10) || 3));
  const web = has('--web') || scope === 'completo';
  // "Más conexiones" belong to Completo (or --more): only the boards the user logged into (extraBoards) — the rest are
  // skipped, never logged into for the user; the app reminds them to connect what they want in scope.
  const includeMore = scope === 'completo' || has('--more');
  const more = { m1: includeMore && moreLaneSteps('m1').length > 0, m2: includeMore && moreLaneSteps('m2').length > 0 };
  const fit = terminalsFor(b, os.cpus().length, Math.min(max, blocksWanted(web, more)));
  const n = fit.n, why = fit.why || (blocksWanted(web, more) < 3 && n < 3 ? `only ${blocksWanted(web, more)} block(s) with work: main${more.m1 ? ' · Global/LATAM' : ''}${more.m2 ? ' · other regions' : ''}${web ? ' · Web' : ''}` : '');
  if (includeMore) {
    const on = enabledBoards();
    console.log(`· Más conexiones in scope: ${on.length ? on.map((k) => MORE_BOARDS[k].channel).join(', ') : 'none enabled'} — boards without a session are skipped (connect them in Conexiones to widen the scope).`);
  }
  const d = new Date();
  const s = {
    version: 1, date: today, row: arg('--row', '') || `${today}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    nonce: randomBytes(8).toString('hex'), scope, goal: +arg('--goal'), web, more,
    only: { a: ids('--only-a'), b: ids('--only-b'), c: ids('--only-c') },
    createdAt: nowIso(), status: n > 1 ? 'requested' : 'running',
    terminals: layout(n, web, more).map((x) => ({ ...x, status: x.t === 1 ? 'running' : 'pending' })),
    machine: { level: b.level, maxBots: b.maxBots, availGB: b.machine.availGB, cores: os.cpus().length, why },
  };
  mkdirSync(HUNT_DIR, { recursive: true });
  withFileLock('hunt-session', () => writeAtomic(sessionFile(today), JSON.stringify(s, null, 2)));
  expireOld('start');                                   // owner 2026-12-23: the map shows only what is still in the window
  if (n === 1) {
    console.log(`· one terminal for this hunt${why ? ` (${why})` : ''} — every lane runs here, as before.`);
    console.log(brief(s, 1));
    return;
  }
  await announceAndWait(s, n, today);
}

// Print the marker the GARY app claims, wait for the claim, then print T1's brief (or the manual fallback).
async function announceAndWait(s, n, date) {
  console.log(`⇶ GARY-PARALLEL ${JSON.stringify({ nonce: s.nonce, terminals: n, row: s.row })}`);
  const wait = Math.min(300, Math.max(10, parseInt(arg('--wait', '90'), 10) || 90));
  for (let i = 0; i < wait; i += 2) {
    await sleep(2000);
    const x = readSession(date);
    if (x && x.status !== 'requested') {
      const others = x.terminals.filter((y) => y.t !== 1 && y.status === 'opening');
      console.log(others.length
        ? `✓ GARY is opening ${others.map((y) => `T${y.t} (lane ${y.lanes.join(' + ')}${y.web ? ' + Web' : ''})`).join(' · ')} — they report with --join; if one hasn't joined in 4 min lane a's runner prints ⏸ HUNT-PARALLEL-STALLED.`
        : '· no free chat slot (close a chat to split next time) — the lanes below run in this terminal.');
      console.log(brief(x, 1));
      return;
    }
  }
  // Not claimed: not running inside the GARY app (VS Code, a plain terminal…) or the app is busy → the user opens them.
  const x = updateSession(date, (y) => (y.status === 'requested' ? { ...y, status: 'manual' } : y));
  const todo = x.terminals.filter(workerMissing);
  console.log(`· GARY did not open the other terminals (not inside the GARY app?). Ask the user to open ${todo.length} more terminal(s) at the project root, start their CLI and send:`);
  for (const y of todo) console.log(`     T${y.t}: "GARY parallel hunt ${x.row}: you are terminal T${y.t}. Run node engines/hunt-parallel.mjs --join ${y.t} and follow it (skill hunt-parallel)."`);
  console.log('   …or run `node engines/hunt-parallel.mjs --collapse` to keep every lane here.');
  console.log(brief(x, 1));
}

// T1: open AGAIN the worker terminals that never joined (same session, same metrics row — a new nonce for the app).
async function cmdReopen() {
  const d = sessionDate();
  let n = 0;
  const s = updateSession(d, (x) => {
    const todo = x.terminals.filter(workerMissing);
    n = todo.length;
    if (!n) return x;
    return { ...x, status: 'requested', nonce: randomBytes(8).toString('hex'), requestedAt: new Date().toISOString(),
      terminals: x.terminals.map((y) => (todo.includes(y) ? { ...y, status: 'pending' } : y)) };
  });
  if (!s) { console.error('⛔ no active parallel hunt session.'); process.exit(2); }
  if (!n) { console.log('· every worker terminal already joined — nothing to reopen.'); return; }
  await announceAndWait(s, 1 + n, d);
}

function cmdClaim() {
  const nonce = arg('--claim', ''), slots = parseInt(arg('--slots', '0'), 10) || 0;
  let out = null;
  updateSession(sessionDate(), (s) => { out = claim(s, nonce, slots); return out.session || s; });
  if (!out || out.error) { console.log(`GARY-PARALLEL-CLAIMED ${JSON.stringify({ workers: [], error: out?.error || 'no session today' })}`); process.exit(2); }
  console.log(`GARY-PARALLEL-CLAIMED ${JSON.stringify({ row: out.session.row, workers: out.workers.map(({ t, lanes, web }) => ({ t, lanes, web })) })}`);
}

async function cmdJoin() {
  const t = parseInt(arg('--join', ''), 10);
  const cliPid = agentPid();                              // this terminal's agent CLI — liveness for the watchdog / --reopen
  const s = updateSession(sessionDate(), (x) => ({ ...x, terminals: x.terminals.map((y) => (y.t === t && y.status !== 'done' ? { ...y, status: 'running', joinedAt: nowIso(), cliPid } : y)) }));
  if (!s) { console.error('⛔ no active parallel hunt session — ask T1 / the user.'); process.exit(2); }
  // T1 continuing ("continúa", a resumed chat) with workers missing → open them again, never just carry on alone
  // (live test 2026-12-23: a resumed T1 ran --collapse and the split silently became one terminal).
  const missing = t === 1 ? s.terminals.filter(workerMissing) : [];
  if (missing.length) { console.log(`· T1 continues session ${s.row} — reopening ${missing.map((y) => `T${y.t}`).join(', ')} (not running)`); await cmdReopen(); return; }
  console.log(brief(s, t));
}

// The GARY app, when the user closes a worker's chat: that terminal is gone (its lanes' runners may still be running).
function cmdLeft() {
  const t = parseInt(arg('--left', ''), 10);
  if (!(t > 1)) { console.error('--left <2|3>'); process.exit(1); }
  const s = updateSession(sessionDate(), (x) => ({ ...x, terminals: x.terminals.map((y) => (y.t === t && y.status !== 'done' ? { ...y, status: 'closed', closedAt: nowIso() } : y)) }));
  console.log(s ? `· T${t} left (chat closed) — T1's runner reports it; --reopen opens it again.` : 'no active parallel hunt session.');
}

function cmdDone() {
  const t = parseInt(arg('--done', ''), 10), tokens = parseInt(arg('--tokens', '0'), 10) || 0, model = arg('--model', '');
  // Idempotent: a second --done for the same terminal adds only the difference (never counts its tokens twice).
  let prev = 0;
  const s = updateSession(sessionDate(), (x) => ({ ...x, terminals: x.terminals.map((y) => {
    if (y.t !== t) return y;
    prev = y.tokens || 0;
    return { ...y, status: 'done', doneAt: nowIso(), tokens: Math.max(prev, tokens) };
  }) }));
  if (!s) { console.error('⛔ no active parallel hunt session.'); process.exit(2); }
  const delta = Math.max(0, tokens - prev);
  if (delta || model) {
    const MET = process.env.GARY_METRICS_FILE || 'data/metrics.md';
    withFileLock('hunt-stores', () => {
      const m = updateMetrics(existsSync(MET) ? readFileSync(MET, 'utf8') : '', { session: s.row, addTokens: delta, model });
      writeAtomic(MET, m.text);
      console.log(`metrics: ${m.line}`);
    });
  }
  const open = s.terminals.filter((y) => y.status !== 'done');
  console.log(open.length ? `· T${t} done — still running: ${open.map((y) => `T${y.t} (${y.status})`).join(', ')}` : `■ HUNT-PARALLEL-DONE ${s.row} — every terminal finished; T1: node engines/hunt-parallel.mjs --end`);
}

function cmdStatus() {
  const s = readSession(sessionDate());
  if (!s) { console.log('no active parallel hunt session.'); return; }
  const lanes = {};
  for (const l of ['a', 'b', 'c', 'd', 'm1', 'm2']) {
    try {
      const st = JSON.parse(readFileSync(`${HUNT_DIR}/state-${s.date}-${l}.json`, 'utf8')).steps || {};
      lanes[l] = Object.entries(st).map(([id, v]) => `${id}:${v.status}`).join(' ');
    } catch { /* lane not started */ }
  }
  console.log(JSON.stringify({ row: s.row, status: s.status, scope: s.scope, goal: s.goal, goalReachedAt: s.goalReachedAt || null,
    terminals: s.terminals.map((y) => ({ t: y.t, lanes: y.lanes, web: y.web, status: workerGone(y) && y.status === 'running' ? 'gone (agent ended)' : y.status, tokens: y.tokens })), lanes, machine: s.machine }, null, 2));
  const missing = s.terminals.filter(workerMissing);
  if (missing.length && s.status !== 'done') console.log(`⚠ next: ${missing.map((y) => `T${y.t} (lane ${y.lanes.join(' + ')}${y.web ? ' + Web' : ''})`).join(', ')} not running → node engines/hunt-parallel.mjs --reopen  (GARY opens them; a busy lane is adopted). --collapse only if GARY can't open them.`);
}

function cmdCollapse() {
  // Only when GARY could NOT open the workers (outside the app → `manual`, no free chat → `no-slots`) or the user asked
  // for one terminal (--force). Live test 2026-12-23: a resumed T1 collapsed while GARY could have reopened T2/T3.
  const cur = readSession(sessionDate());
  if (cur && !['manual', 'no-slots'].includes(cur.status) && !has('--force') && cur.terminals.some(workerMissing)) {
    console.log(`⛔ not collapsing: GARY can open the missing terminals — run node engines/hunt-parallel.mjs --reopen first. (--collapse --force = the user wants one terminal.)`);
    process.exit(2);
  }
  const s = updateSession(sessionDate(), (x) => {
    const gone = x.terminals.filter(workerMissing);
    if (!gone.length) return x;
    const keep = x.terminals.filter((y) => !gone.includes(y));
    const t1 = keep.find((y) => y.t === 1);
    t1.lanes = [...new Set([...t1.lanes, ...gone.flatMap((y) => y.lanes)])].sort();
    t1.web = t1.web || gone.some((y) => y.web);
    return { ...x, status: 'running', terminals: keep };
  });
  if (!s) { console.error('⛔ no active parallel hunt session.'); process.exit(2); }
  console.log(brief(s, 1));
}

// Pending offers older than 7 days → `[x] … fuera de la ventana` (hidden by the app), at the start and the end of a hunt.
function expireOld(when) {
  const MAP = process.env.GARY_OFFERS_FILE || 'data/offers-master.md';
  if (!existsSync(MAP)) return 0;
  return withFileLock('hunt-stores', () => {
    const { text, expired } = expireRows(readFileSync(MAP, 'utf8'), 7);
    if (expired) writeAtomic(MAP, text);
    console.log(`offers map (${when}): ${expired} pending offer(s) older than 7 days → expired (hidden in the app; CANAL Web untouched)`);
    return expired;
  });
}

// T1's closing bookkeeping in ONE call (judge 2026-12-22): expire pending rows >7 days (owner 2026-12-23), check the row's invariants
// (real = Σ columns, real ≤ total), close the session. Refuses while another terminal is still running (--force).
function cmdEnd() {
  const d = sessionDate(), s = readSession(d);
  if (!s) { console.log('no active parallel hunt session.'); return; }
  const open = s.terminals.filter((y) => y.t !== 1 && y.status !== 'done');
  if (open.length && !has('--force')) { console.log(`⛔ still running: ${open.map((y) => `T${y.t} (${y.status})`).join(', ')} — wait for their --done, or --collapse / --end --force.`); process.exit(2); }
  const MET = process.env.GARY_METRICS_FILE || 'data/metrics.md';
  expireOld('end');
  // Tokens MEASURED from every terminal's transcript in the hunt window (owner 2026-12-23: they must add up across all
  // terminals, also the ones that closed without --done). Set, not added: it is the whole hunt.
  const used = measure({ since: s.createdAt, until: new Date().toISOString() });
  if (used.measured) withFileLock('hunt-stores', () => {
    const r = updateMetrics(existsSync(MET) ? readFileSync(MET, 'utf8') : '', { session: s.row, tokens: used.tokens, model: used.models.join('+') });
    writeAtomic(MET, r.text);
    console.log(`tokens (measured): ${used.tokens} = input ${used.input} + cache writes ${used.cacheWrite} + output ${used.output} · ${used.sessions} session(s) · cache reads ${used.cacheRead} apart`);
  });
  else console.log('tokens: not measurable from transcripts here — the terminals\' --done reports stand.');                                     // its own lock — never nested inside the one below
  withFileLock('hunt-stores', () => {
    const line = (existsSync(MET) ? readFileSync(MET, 'utf8') : '').split('\n').find((l) => l.startsWith(`- ${s.row}`));
    const r = line ? parseRow(line) : null;
    if (!r) console.log(`⚠ METRICS: no row "${s.row}" in ${MET} — nothing was merged with --session auto?`);
    else {
      const sum = Object.values(r.by).reduce((a, b) => a + b, 0);
      const bad = [sum !== r.real && `real=${r.real} ≠ Σ columns ${sum}`, r.real > r.total && `real=${r.real} > total=${r.total} (pass --add-total with the jobs scanned)`].filter(Boolean);
      console.log(bad.length ? `⚠ METRICS: ${bad.join(' · ')}` : `✓ metrics row OK — ${line.slice(2)}`);
    }
  });
  updateSession(d, (x) => ({ ...x, status: 'done', endedAt: nowIso() }));
  console.log(`■ session ${s.row} closed${s.goalReachedAt ? ' (goal reached)' : ''}. End of the week → node engines/hunt-report.mjs`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  if (has('--plan')) await cmdPlan();
  else if (has('--claim')) cmdClaim();
  else if (has('--join')) await cmdJoin();
  else if (has('--done')) cmdDone();
  else if (has('--status')) cmdStatus();
  else if (has('--collapse')) cmdCollapse();
  else if (has('--reopen')) await cmdReopen();
  else if (has('--left')) cmdLeft();
  else if (has('--end')) cmdEnd();
  else { console.error('usage: hunt-parallel.mjs --plan --scope <s> --goal <N> [--web] | --claim <nonce> --slots N | --join <t> | --done <t> [--tokens N --model M] | --status | --reopen | --collapse | --end'); process.exit(1); }
}
