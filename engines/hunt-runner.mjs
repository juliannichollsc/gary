#!/usr/bin/env node
// hunt-runner.mjs — deterministic LANE runner for a full hunt (0 tokens). Owner order 2026-12-17: the hunt took
// ~4–5 h because the LM ran every engine one after another and waited on each (the 12-17 LinkedIn sweep ran 85 min
// ALONE with 2 bots allowed; 12-16 had a 2 h 24 idle gap). Now two lanes run side by side, ON DIFFERENT SITES:
//   lane a = LinkedIn (search + Easy Apply → card pre-filter of Gmail LinkedIn URLs → the views left) — the ~85 min
//            critical path, one LinkedIn process at a time;
//   lane b = every other site in series (Gmail → offer-reader → Himalayas → Dice → Glassdoor → Hireline → Dover →
//            Indeed → GetOnBoard → Computrabajo (only when the plan carries the user's flags) → ATS scan → job-board APIs).
// The runner itself never drives the browser and takes no site lock: each engine keeps its OWN lock, pacing, block
// file and machine guard. The runner only (1) waits before spawning while the machine is busy or the bot budget is
// full, (2) reacts to the engines' exit codes (3 site busy → later · 4 over budget → wait · 5 overload → wait 3 min ·
// 6 login needed → skip · 2 blocked today → skip), (3) writes output/hunt/state-<date>-<lane>.json and prints ONE
// line per finished engine so the LM triages + merges that channel into data/offers-master.md + data/metrics.md AT
// ONCE (the user applies while the next engine runs) — `✔ HUNT-STEP-DONE {json}`. Engine alerts are forwarded as-is
// (GARY-MACHINE · ⏸ … · ⛔ … · NEEDS-ANSWERS · LOGIN-NEEDED · ENGINE-SELECTOR-STALE) — the LM reacts as the rules say.
// The channel advisor (engines/channel-advisor.mjs) decides which channels run today (run · local-only · rotate · skip).
// The Web channel is NEVER run here (owner rule: in the session, in the foreground) — the LM does it while lane a runs.
//
//   lane c = HTTP only (ATS + Bolsas scan) — no browser slot, runs from minute 0.
//   lane d = APPLY (owner-approved 2026-12-22): watches the apply queues the LM writes after triage (Dice by default;
//            Hireline / Indeed only from a plan carrying the user's flags) and runs that apply engine as soon as its
//            queue changes — while the hunt goes on. The site lock makes it wait for that site's own sweep; maxBots and
//            every apply pacing/cap rule are the engine's own. It ends when lanes a + b are done and no queue changed.
// 2026-12-22 (optimization judge, owner-approved): ONE local date for every hunt file; ONE runner per lane; the goal is
// checked only for the session passed with --session; lane b runs its steps by measured offers-per-minute after Gmail
// (`--no-reorder` = the fixed order); lane a, once LinkedIn is done, TAKES the last pending steps of a live lane b
// (claim files — a step runs once, by whoever claims it; `--no-steal` disables); waits poll every 15 s.
// Usage: node engines/hunt-runner.mjs --lane a|b|c|d [--plan <json>] [--only id,id] [--skip id,id] [--session <row>]
//        [--no-advice] [--no-reorder] [--no-steal] [--dry-run]
//   plan JSON = { "steps": [{ "id": "computrabajo", "engine": "computrabajo-apply.mjs", "args": ["--roles", "…"] }, …] }
//   (steps of the plan REPLACE the default step with the same id, others are appended; engines are allow-listed).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, createWriteStream, statSync } from 'node:fs';
import { budget, runningBots, lockAlive } from './_machine-guard.mjs';
import { activeSession, localDate, orderByYield, workerGone } from './_hunt-session.mjs';
import { tryCreateLock, releaseLock, pidAlive } from './_pid-lock.mjs';
import { moreLaneSteps } from './_more-boards.mjs';

const argv = process.argv.slice(2);
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const LANE = arg('--lane', '').toLowerCase();
const DRY = argv.includes('--dry-run');
const list = (k) => arg(k, '').split(',').map((s) => s.trim()).filter(Boolean);
if (!['a', 'b', 'c', 'd', 'm1', 'm2'].includes(LANE)) { console.error('usage: node engines/hunt-runner.mjs --lane a|b|c|d|m1|m2 [--plan file] [--only ids] [--skip ids] [--session row] [--no-advice] [--no-reorder] [--no-steal] [--dry-run]'); process.exit(1); }

const today = localDate();   // local calendar day — same as channel-advisor, gmail-harvest, offer-reader, merge-offers
const DIR = 'output/hunt', LOGS = `${DIR}/${today}`;
mkdirSync(LOGS, { recursive: true });
const STATE = `${DIR}/state-${today}-${LANE}.json`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jit = (a, b) => Math.round((a + Math.random() * (b - a)) * 1000);
const nonEmpty = (f) => { try { return statSync(f).size > 40 && /https?:\/\//.test(readFileSync(f, 'utf8')); } catch { return false; } };
// An apply queue = a JSON list (or {urls|jobs:[…]}) with at least one https URL.
const queueHas = (f) => { try { const d = JSON.parse(readFileSync(f, 'utf8')); const l = Array.isArray(d) ? d : d.urls || d.jobs || d.queue || []; return l.some((x) => /^https:\/\//.test(typeof x === 'string' ? x : x?.url || '')); } catch { return false; } };
const GMAIL_OFFERS = `output/gmail-harvest/offers-${today}.json`;

// Engines a plan may name (anything else is refused — plans never run arbitrary commands).
const ALLOWED = new Set(['torre-jobs.mjs', 'wellfound-jobs.mjs', 'magneto-jobs.mjs', 'gmail-harvest.mjs', 'offer-reader.mjs', 'himalayas-matches.mjs', 'board-sweep.mjs', 'dover-jobs.mjs',
  'getonbrd-matches.mjs', 'computrabajo-apply.mjs', 'scan.mjs', 'linkedin-scan.mjs', 'dice-apply.mjs', 'hireline-apply.mjs', 'indeed-apply.mjs']);
const LINKEDIN = new Set(['linkedin-scan.mjs']);
const APPLY = new Set(['dice-apply.mjs', 'hireline-apply.mjs', 'indeed-apply.mjs']);   // lane d only
const queueOk = (q) => typeof q === 'string' && /^output\/[\w./-]+\.json$/.test(q) && !q.includes('..');

// Candidate-agnostic defaults: every flag that is the USER's (salary, roles, places…) comes from the generated
// config the engines already read, or from the plan the LM writes after confirming the filters with the user.
// `channel` = the metrics column the LM merges the step into; `out` = what the LM triages.
const DEFAULT = {
  a: [
    { id: 'linkedin', channel: 'LinkedIn', engine: 'linkedin-scan.mjs', args: ['--all', '--tpr', 'r604800'], out: 'output/linkedin-jobs.json · output/linkedin-cards.json' },
    { id: 'linkedin-cards', channel: 'LinkedIn', engine: 'offer-reader.mjs', args: ['--linkedin-cards', '--in', GMAIL_OFFERS], needs: { lane: 'b', id: 'gmail-reader' }, needsFile: GMAIL_OFFERS, out: 'output/gmail-harvest/reader-linkedin-pending.json', quiet: true },
    { id: 'linkedin-urls', channel: 'LinkedIn', engine: 'linkedin-scan.mjs', args: ['--urls', 'output/gmail-harvest/reader-linkedin-pending.json'], needsFile: 'output/gmail-harvest/reader-linkedin-pending.json', gap: [60, 150], out: 'output/gmail-harvest/survivors.json' },
  ],
  b: [
    { id: 'gmail', channel: 'Gmail', engine: 'gmail-harvest.mjs', args: ['--days', '7', '--by-day', '--any-site', '--cache-days'], out: GMAIL_OFFERS, quiet: true },
    { id: 'gmail-reader', channel: 'Gmail', engine: 'offer-reader.mjs', args: ['--in', GMAIL_OFFERS, '--title-signal'], needsFile: GMAIL_OFFERS, out: `output/gmail-harvest/reader-${today}.json` },
    { id: 'himalayas', channel: 'Himalayas', engine: 'himalayas-matches.mjs', args: [], out: 'output/gmail-harvest/himalayas-jobs.json' },
    { id: 'dice', channel: 'Dice', engine: 'board-sweep.mjs', args: ['--site', 'dice-recs'], out: 'output/board-sweep/dice-recs-jobs.json' },
    { id: 'glassdoor', channel: 'Glassdoor', engine: 'board-sweep.mjs', args: ['--site', 'glassdoor'], out: 'output/board-sweep/glassdoor-jobs.json' },
    { id: 'hireline', channel: 'Hireline', engine: 'board-sweep.mjs', args: ['--site', 'hireline', '--jd'], out: 'output/board-sweep/hireline-jobs.json' },
    { id: 'dover', channel: 'Dover', engine: 'dover-jobs.mjs', args: [], out: 'output/board-sweep/dover-jobs.json' },
    { id: 'indeed', channel: 'Indeed', engine: 'board-sweep.mjs', args: ['--site', 'indeed', '--jd'], out: 'output/board-sweep/indeed-jobs.json' },
    { id: 'indeed-gmail', channel: 'Indeed', engine: 'board-sweep.mjs', args: ['--site', 'indeed', '--urls', 'output/gmail-harvest/reader-indeed-pending.json'], needsFile: 'output/gmail-harvest/reader-indeed-pending.json', gap: [45, 90], out: 'output/board-sweep/indeed-jobs.json' },
    { id: 'getonbrd', channel: 'GetOnBoard', engine: 'getonbrd-matches.mjs', args: [], out: 'output/gmail-harvest/getonbrd-jobs.json' },
    // computrabajo: only from a plan (its --roles/--min-salary/--modalidad are the USER's answers, never defaults)
  ],
  // lane c = HTTP only (2026-12-17): the ATS + Bolsas scan drives no browser → it takes no browser bot slot
  // (acquireSiteLock(…, { http: true })) and starts at minute 0, beside lanes a and b, instead of waiting at the end of b.
  c: [
    { id: 'ats', channel: 'ATS', engine: 'scan.mjs', args: [], http: true, out: 'data/pipeline.md · data/scan-history.tsv (ATS rows → CANAL ATS, job-board rows → CANAL Bolsas)' },
  ],
  // lane d = apply as soon as the LM writes a queue. Hireline (--phone) / Indeed (job keys) only from a plan with `queue`.
  d: [
    { id: 'dice-apply', channel: 'Dice', engine: 'dice-apply.mjs', args: [], queue: 'output/board-sweep/dice-apply-queue.json', out: 'output/board-sweep/dice-apply-*.json (applied / needs-answer)' },
  ],
};

// "Más conexiones" (BETA, map only — skill source-more-boards) have their OWN lanes since 2026-12-23 (owner layout: the
// main block in T1, each region block in another terminal): m1 = Global + Latinoamérica, m2 = Centroamérica +
// Norteamérica + Europa + Asia-Pacífico — the same groups as Conexiones. A board runs ONLY when its key is in the
// generated config `extraBoards` (the user logged in and confirmed it); a board whose session expired prints
// LOGIN-NEEDED and the lane goes on with the rest (engines/_more-boards.mjs).
if (LANE === 'm1' || LANE === 'm2') DEFAULT[LANE] = moreLaneSteps(LANE);

// ── plan: defaults ⊕ the LM's plan file ⊕ --only/--skip ⊕ the channel advisor ─────────────────────────────
let steps = DEFAULT[LANE].map((s) => ({ ...s }));
const PLAN = arg('--plan', '');
if (PLAN) {
  const p = JSON.parse(readFileSync(PLAN, 'utf8'));
  // One plan file serves lanes b and d: a step with a `queue` is an apply step (lane d), every other step stays in its lane.
  for (const s of (p.steps || []).filter((x) => (LANE === 'd') === !!x?.queue)) {
    if (!s.id || !ALLOWED.has(s.engine)) { console.error(`⛔ plan step refused (unknown engine): ${JSON.stringify(s).slice(0, 120)}`); process.exit(2); }
    if (LANE === 'c' && s.engine !== 'scan.mjs') { console.error(`⛔ plan step ${s.id}: lane c is HTTP only (scan.mjs)`); process.exit(2); }
    if (LANE === 'd' && (!APPLY.has(s.engine) || !queueOk(s.queue))) { console.error(`⛔ plan step ${s.id}: lane d runs only ${[...APPLY].join(', ')} with a "queue": "output/….json"`); process.exit(2); }
    if ((LANE === 'm1' || LANE === 'm2') && (LINKEDIN.has(s.engine) || APPLY.has(s.engine))) { console.error(`⛔ plan step ${s.id}: lanes m1/m2 only map "Más conexiones" boards`); process.exit(2); }
    if ((LANE === 'a' || LANE === 'b') && (LANE === 'b') === LINKEDIN.has(s.engine)) { console.error(`⛔ plan step ${s.id}: ${s.engine} belongs to lane ${LANE === 'b' ? 'a' : 'b'}`); process.exit(2); }
    if (!Array.isArray(s.args) || s.args.some((a) => typeof a !== 'string')) { console.error(`⛔ plan step ${s.id}: args must be a list of strings`); process.exit(2); }
    const i = steps.findIndex((d) => d.id === s.id);
    if (i >= 0) steps[i] = { ...steps[i], ...s }; else steps.push({ channel: s.channel || s.id, ...s });
  }
}
const ONLY = list('--only'), SKIP = list('--skip');
if (ONLY.length) steps = steps.filter((s) => ONLY.includes(s.id));
steps = steps.filter((s) => !SKIP.includes(s.id));

let advice = {}, adviceStats = {};
if (!argv.includes('--no-advice')) {
  const f = `${DIR}/advice-${today}.json`;
  if (existsSync(f)) {
    try {
      const doc = JSON.parse(readFileSync(f, 'utf8'));
      adviceStats = Object.fromEntries(Object.entries(doc.channels || {}).map(([c, a]) => [c, a.stats || {}]));   // ordering only
      if (doc.confirmed) advice = doc.channels || {};
      else console.log(`· ${f} is not confirmed by the user yet — running every step (show the proposal, then channel-advisor --confirm).`);
    } catch {}
  }
  else console.log(`· no ${f} — run \`node engines/channel-advisor.mjs\` first to let it skip dead channels (running every step).`);
}

if (LANE === 'b' && !argv.includes('--no-reorder')) steps = orderByYield(steps, adviceStats);

const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { lane: LANE, date: today, steps: {} };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));
const FINAL = ['ok', 'blocked', 'login-needed', 'paused', 'budget'];
// A step of lanes a/b runs ONCE, by whichever runner claims it (lane a takes lane b's tail once LinkedIn is done).
const CLAIMS = `${LOGS}/claims`;
const claimFile = (id) => `${CLAIMS}/${id}.json`;
const readClaim = (id) => { try { return JSON.parse(readFileSync(claimFile(id), 'utf8')); } catch { return null; } };
const doneToday = (id) => FINAL.includes(state.steps[id]?.status) || (LANE !== 'c' && LANE !== 'd' && FINAL.includes(readClaim(id)?.status));
function claimStep(id) {
  if (LANE === 'c' || LANE === 'd') return { ok: true };
  mkdirSync(CLAIMS, { recursive: true });
  return tryCreateLock(claimFile(id), { lane: LANE, pid: process.pid, at: new Date().toISOString() },
    (l) => l.pid === process.pid || (!pidAlive(l.pid) && !FINAL.includes(l.status)));
}
function finishClaim(id, status) {
  if (LANE === 'c' || LANE === 'd') return;
  try { const c = readClaim(id); if (c?.pid === process.pid) writeFileSync(claimFile(id), JSON.stringify({ ...c, status, endedAt: new Date().toISOString() })); } catch {}
}
if (LANE === 'a' || LANE === 'b') state.plan = steps.map(({ id, channel, engine, args, needs, needsFile, gap, out, quiet, http }) => ({ id, channel, engine, args, needs, needsFile, gap, out, quiet, http }));

console.log(`hunt lane ${LANE}: ${steps.map((s) => s.id).join(' → ')}${DRY ? '  (dry run)' : ''}`);
if (DRY) {
  for (const s of steps) {
    const a = advice[s.channel];
    console.log(`  ${s.id.padEnd(15)} ${s.engine} ${s.args.join(' ')}${a ? `   [advisor: ${a.verdict}${a.why ? ` — ${a.why}` : ''}]` : ''}${doneToday(s.id) ? '   [already done today]' : ''}`);
  }
  process.exit(0);
}

// ONE runner per lane (2026-12-22, parallel hunt: up to 3 GARY terminals may each start runners) — a second runner of the
// same lane would run every engine twice. Create-only pid file in output/hunt (not output/locks: it is not a bot).
const LANE_LOCK = `${DIR}/lane-${LANE}.pid`;
const laneLock = tryCreateLock(LANE_LOCK, { pid: process.pid, started: new Date().toISOString() }, (l) => !lockAlive(l));
const LANE_LOG = `${LOGS}/lane-${LANE}.log`;
if (!laneLock.ok) {
  const l = laneLock.owner;
  console.log(`⛔ HUNT-LANE-BUSY: lane ${LANE} is already running${l ? ` (pid ${l.pid}, since ${l.started})` : ''} — don't start it twice. If the terminal that started it closed, ADOPT it: Monitor ${LANE_LOG} and triage its ✔ HUNT-STEP-DONE lines.`);
  process.exit(3);
}
// Every line also goes to a FIXED log (live test 2026-12-23: a lane whose terminal closed kept running and its output was
// only in a log name the closed agent had chosen) — and a closed stdout pipe (its agent ended) never kills the lane.
const laneLog = createWriteStream(LANE_LOG, { flags: 'a' });
const consoleLog = console.log.bind(console);
console.log = (...a) => { try { consoleLog(...a); } catch { /* stdout gone */ } try { laneLog.write(`${a.join(' ')}\n`); } catch {} };
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
console.log(`· lane ${LANE} log → ${LANE_LOG} (${new Date().toISOString()})`);
process.on('exit', () => releaseLock(LANE_LOCK));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));
const laneAlive = (l) => { try { const x = JSON.parse(readFileSync(`${DIR}/lane-${l}.pid`, 'utf8')); return x.pid !== process.pid && lockAlive(x); } catch { return false; } };
// The GOAL of the hunt session passed with --session (CLAUDE.md "ASK the SCOPE and the GOAL"): once merge-offers stamps
// it reached, no lane starts a new engine. Without --session (a single-channel run, "revisa gmail") there is no goal —
// an unclosed session of another hunt never steers this run (judge 2026-12-22).
const SESSION_ROW = arg('--session', '');
// Parallel-hunt watchdog (live test 2026-12-23: GARY could not open T2/T3 → lanes b/c never ran and nobody noticed for
// 30+ min). Lane a's runner (always T1's) checks the session every minute: a worker terminal still not joined 4 min
// after the claim → ONE line T1's monitor sees, with what to do. No guessing, no action by itself.
if (LANE === 'a' && SESSION_ROW && !DRY) {
  const warned = new Set();
  const tick = () => {
    try {
      const s = activeSession();
      if (!s || s.row !== SESSION_ROW || !s.claimedAt || s.status === 'done') return;
      // never joined 4 min after the claim, OR joined and then its chat was closed / its agent ended (2026-12-23)
      const late = s.terminals.filter((t) => t.t !== 1 && !warned.has(`${t.t}:${t.joinedAt || ''}`)
        && ((['opening', 'pending'].includes(t.status) && Date.now() - Math.max(Date.parse(s.requestedAt || 0) || 0, Date.parse(s.claimedAt)) > 4 * 60e3) || workerGone(t)));
      if (!late.length) return;
      late.forEach((t) => warned.add(`${t.t}:${t.joinedAt || ''}`));
      console.log(`⏸ HUNT-PARALLEL-STALLED: ${late.map((t) => `T${t.t} (lane ${t.lanes.join(' + ')}${t.web ? ' + Web' : ''}${workerGone(t) ? ' — its chat closed / agent ended' : ' — never joined'})`).join(', ')}: nobody is triaging those lanes (a runner that is still running keeps writing output/hunt/<date>/lane-<x>.log). Tell the user in one line and run \`node engines/hunt-parallel.mjs --reopen\` (GARY opens them again; the new terminal adopts the running lane) — if it can't open them, \`node engines/hunt-parallel.mjs --collapse\` and take those lanes here.`);
    } catch { /* never let the watchdog break the lane */ }
  };
  setInterval(tick, 60e3).unref();
}
const goalReached = () => { if (!SESSION_ROW) return null; try { const s = activeSession(); return s && s.row === SESSION_ROW ? s.goalReachedAt || null : null; } catch { return null; } };

// ── spawn one engine, forward its alerts, classify its end ─────────────────────────────────────────────────
// Only what the LM must react to (the optimization judge counted 38–46 monitor wake-ups/day from per-combo chatter).
const ALERT = /HUNT-PARALLEL|HUNT-GOAL|HUNT-CHROME|GARY-MACHINE (high|critical)|GARY-MACHINE-OVERLOAD|GARY-MACHINE tabs|⏸|⛔|NEEDS-ANSWERS|NEEDS_HUMAN|LOGIN-NEEDED|ENGINE-SELECTOR-STALE|-BLOCK/;
function run(s) {
  return new Promise((resolve) => {
    const log = `${LOGS}/${s.id}.log`, out = createWriteStream(log, { flags: 'a' });
    const tail = [];
    const child = spawn(process.execPath, [`engines/${s.engine}`, ...s.args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const onData = (buf) => {
      out.write(buf);
      for (const line of String(buf).split('\n')) {
        if (!line.trim()) continue;
        tail.push(line); if (tail.length > 40) tail.shift();
        if (ALERT.test(line)) console.log(`  [${s.id}] ${line.slice(0, 300)}`);
      }
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.on('close', (code) => { out.end(); resolve({ code: code ?? 1, tail, log }); });
  });
}
function classify(code, tail) {
  const t = tail.join('\n');
  if (code === 0 && /NEEDS-ANSWERS|NEEDS_HUMAN/.test(t)) return 'paused';
  if (code === 0 && /DAILY-BUDGET/.test(t)) return 'budget';
  if (code === 0 && /-BLOCK:/.test(t)) return 'blocked';
  if (code === 0) return 'ok';
  if (code === 6 || /LOGIN-NEEDED/.test(t)) return 'login-needed';
  if (code === 2 && /blocked earlier today|-BLOCK|block/i.test(t)) return 'blocked';
  if (code === 3) return 'site-busy';
  if (code === 4) return 'over-budget';
  if (code === 5) return 'overload';
  return 'error';
}
const summaryOf = (tail) => [...tail].reverse().find((l) => /Saved →|survivors|SURVIVORS|done:|offers?\b.*→|Results saved|mapped/i.test(l))?.trim().slice(0, 220) || tail.at(-1)?.trim().slice(0, 220) || '';

// Wait for a free bot slot (the runner never pushes the machine past the user's budget).
async function waitForSlot(id) {
  for (let i = 0; ; i++) {
    const b = await budget(), bots = runningBots();
    if (b.machine.level !== 'critical' && bots.length < b.maxBots) return;
    if (i % 20 === 0) console.log(`  … ${id}: waiting for the machine (${bots.length}/${b.maxBots} bots · ${b.machine.level}${b.machine.why ? ` · ${b.machine.why}` : ''})`);
    await sleep(15000);   // a lock file / RAM sample is a cheap local read — a freed slot is used within 15 s, not 60
  }
}
async function waitForOtherLane(need, id) {
  const f = `${DIR}/state-${today}-${need.lane}.json`;
  if (!existsSync(f)) return 'lane not running';         // the other lane isn't running today → go on with what exists
  for (let i = 0; i < 720; i++) {                       // ≤3 h, polled every 15 s
    try { const st = JSON.parse(readFileSync(f, 'utf8')).steps?.[need.id]?.status; if (st && st !== 'running') return st; } catch {}
    const c = (() => { try { return JSON.parse(readFileSync(claimFile(need.id), 'utf8')); } catch { return null; } })();
    if (c && FINAL.includes(c.status)) return c.status;   // the step was taken and finished by another lane
    if (i % 40 === 0) console.log(`  … ${id}: waiting for lane ${need.lane} step "${need.id}"`);
    await sleep(15000);
  }
  return 'timeout';
}

// CHROME PREFLIGHT (optimization judge 2026-12-17: ~3 min lost debugging a dead :9333). Every step but the ATS/Bolsas
// HTTP scan drives the automation Chrome. If CDP doesn't answer AND no automation-profile Chrome is running at all, start
// it ONCE with the project's script and wait ≤30 s. If one IS running (hung, or on another port) it is NEVER restarted
// from here — the reset script kills it and its open tabs (incident 2026-12-17: a test with another port did exactly
// that) → stop the lane with one line and let the user decide. Windows: report only.
const PORT = process.env.GARY_BROWSER_PORT || process.env.CDP_PORT || '9333';
const cdpUp = async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };
const automationChromeRunning = () => {
  if (process.platform === 'win32') return true;           // can't tell cheaply → never auto-start on Windows
  try { return spawnSync('pgrep', ['-f', 'user-data-dir=.*chrome-automation-profile'], { encoding: 'utf8' }).stdout.trim().length > 0; } catch { return true; }
};
if (steps.some((s) => s.engine !== 'scan.mjs') && !(await cdpUp())) {
  if (automationChromeRunning()) {
    console.log(`⛔ HUNT-CHROME-DOWN: the automation Chrome is open but does not answer on :${PORT} (hung, or started on another port). Not restarting it from here (it would close its tabs) — ask the user to reset it from Ajustes → Navegador, then run the lane again.`);
    process.exit(7);
  }
  console.log(`· automation Chrome :${PORT} is not running — starting it (engines/start-chrome-debug.sh)`);
  try { spawn('bash', ['engines/start-chrome-debug.sh'], { detached: true, stdio: 'ignore', env: { ...process.env, GARY_BROWSER_PORT: PORT } }).unref(); } catch {}
  let up = false;
  for (let i = 0; i < 15 && !up; i++) { await sleep(2000); up = await cdpUp(); }
  if (!up) { console.log(`⛔ HUNT-CHROME-DOWN: the automation Chrome did not answer on :${PORT} — ask the user to open it from Ajustes → Navegador and run the lane again.`); process.exit(7); }
  console.log(`✓ automation Chrome up on :${PORT} — sessions persist in its own profile (a site that shows logged out → the user signs in from Conexiones).`);
}

const queue = [...steps], retries = {};
let counts = {};
const doneLine = (s, extra) => console.log(`✔ HUNT-STEP-DONE ${JSON.stringify({ lane: LANE, id: s.id, channel: s.channel, ...extra })}`);

// ONE step to its end → 'done', or 'requeue' (site busy / over budget / overload: retried later, the claim kept).
// `again` = lane d: an apply engine runs again whenever its queue changes, so "done today" doesn't stop it.
async function runStep(s, { again = false } = {}) {
  // The advisor judges SOURCING a channel; applying to offers the user already triaged is never skipped by it
  // (live test 2026-12-23: "Dice: skip — 0 real in 4 hunts" turned lane d's dice-apply into advisor-skip).
  const a = LANE === 'd' ? undefined : advice[s.channel];
  if (!again && doneToday(s.id)) { console.log(`· ${s.id}: already ${state.steps[s.id]?.status || readClaim(s.id)?.status} today — skipped`); return 'done'; }
  const cl = claimStep(s.id);
  if (!cl.ok) { console.log(`· ${s.id}: taken by lane ${cl.owner?.lane ?? '?'} — that runner runs it (its terminal triages it)`); return 'done'; }
  if (a && ['skip', 'rotate'].includes(a.verdict) && !a.due) {
    state.steps[s.id] = { status: 'advisor-skip', channel: s.channel, why: a.why, at: new Date().toISOString() }; save(); finishClaim(s.id, 'advisor-skip');
    doneLine(s, { status: 'advisor-skip', why: a.why });
    return 'done';
  }
  const args = a?.args?.length ? [...s.args, ...a.args] : s.args;   // e.g. local-only → the engine's own "city/country only" flags
  if (s.needs) await waitForOtherLane(s.needs, s.id);
  if (s.needsFile && !nonEmpty(s.needsFile)) {
    state.steps[s.id] = { status: 'nothing-to-do', channel: s.channel, why: `${s.needsFile} missing/empty`, at: new Date().toISOString() }; save(); finishClaim(s.id, 'nothing-to-do');
    doneLine(s, { status: 'nothing-to-do', why: `${s.needsFile} missing/empty` });
    return 'done';
  }
  if (s.gap) await sleep(jit(...s.gap));                  // e.g. 60–150 s between two LinkedIn processes
  if (!s.http) await waitForSlot(s.id);                   // HTTP steps take no browser slot
  const t0 = Date.now();
  state.steps[s.id] = { status: 'running', channel: s.channel, engine: s.engine, args, startedAt: new Date(t0).toISOString() }; save();
  console.log(`▶ HUNT-STEP-START ${s.id} — node engines/${s.engine} ${args.join(' ')}`);
  const { code, tail, log } = await run({ ...s, args });
  const status = classify(code, tail);
  const minutes = +((Date.now() - t0) / 60000).toFixed(1);
  retries[s.id] = (retries[s.id] || 0) + 1;
  if (['site-busy', 'over-budget', 'overload'].includes(status) && retries[s.id] <= 6) {
    state.steps[s.id] = { status: 'waiting', why: status, exit: code, at: new Date().toISOString() }; save();
    console.log(`  ↻ ${s.id}: ${status} (exit ${code}) — retried later`);
    if (status === 'overload') await sleep(180000);        // the machine guard's 3-min rule — never shortened
    return 'requeue';
  }
  state.steps[s.id] = { status, channel: s.channel, exit: code, engine: s.engine, args, startedAt: new Date(t0).toISOString(), endedAt: new Date().toISOString(), minutes, log, out: s.out, summary: summaryOf(tail) };
  save(); finishClaim(s.id, status);
  counts[status] = (counts[status] || 0) + 1;
  if (!s.quiet || status !== 'ok') doneLine(s, { status, minutes, out: s.out, summary: state.steps[s.id].summary });
  else doneLine(s, { status, minutes, out: s.out, next: 'no triage yet — the next step reads it' });
  return 'done';
}
function stopForGoal(rest) {
  for (const r of rest) if (!doneToday(r.id)) state.steps[r.id] = { status: 'goal-skip', channel: r.channel, at: new Date().toISOString() };
  save();
  console.log(`🎯 HUNT-GOAL-REACHED — lane ${LANE} starts no new engine (${rest.map((r) => r.id).join(', ') || 'nothing left'} not run).`);
  counts['goal-skip'] = rest.length;
}

if (LANE !== 'd') {
  while (queue.length) {
    if (goalReached()) { stopForGoal(queue.splice(0)); break; }
    const s = queue.shift();
    if (await runStep(s) === 'requeue') {
      if (queue.length) queue.push(s);                     // site busy / no slot → run the rest first
      else { await sleep(30000); queue.unshift(s); }       // alone: the slot / lock is re-checked every 15–30 s
    }
  }
  // Lane a, LinkedIn done: take the TAIL of a live lane b (lane b keeps working from the front) — a step runs once (claim),
  // in this lane's slot, with its own lock and pacing; never a LinkedIn step, never Gmail (lane b's dependency head).
  if (LANE === 'a' && !argv.includes('--no-steal') && !goalReached()) {
    for (;;) {
      if (!laneAlive('b') || goalReached()) break;
      let st = null; try { st = JSON.parse(readFileSync(`${DIR}/state-${today}-b.json`, 'utf8')); } catch { break; }
      const pending = (st.plan || []).filter((p) => !LINKEDIN.has(p.engine) && !['gmail', 'gmail-reader'].includes(p.id) && !st.steps?.[p.id] && !readClaim(p.id));
      if (!pending.length) break;
      const s = { ...pending.at(-1) };
      console.log(`⇄ HUNT-STEAL lane a takes "${s.id}" (${s.channel}) from lane b — LinkedIn is done, its slot works lane b's tail.`);
      let r = await runStep(s);
      while (r === 'requeue' && retries[s.id] <= 6) { await sleep(30000); r = await runStep(s); }
    }
  }
} else {
  // Lane d: apply each queue the LM writes, as soon as it changes, until the sourcing lanes are done.
  state.queues ||= {};
  const t0 = Date.now();
  // Only queues the LM writes DURING this hunt: a queue file left by an earlier hunt is never applied again
  // (baseline = the session's creation, else this lane's start). Live test 2026-12-23: an old dice-apply-queue.json.
  const since = (() => { try { const s = SESSION_ROW && activeSession(); return s && s.row === SESSION_ROW ? Date.parse(s.createdAt) : t0; } catch { return t0; } })();
  for (const s of steps) if (!state.queues[s.id]) { try { const m = statSync(s.queue).mtimeMs; if (m <= since) state.queues[s.id] = m; } catch { /* no queue yet */ } }
  save();
  for (;;) {
    let ran = false;
    for (const s of steps) {
      if (!queueHas(s.queue)) continue;
      const m = statSync(s.queue).mtimeMs;
      if ((state.queues[s.id] || 0) >= m) continue;
      ran = true;
      if (await runStep({ ...s }, { again: true }) === 'done') { state.queues[s.id] = m; save(); }
    }
    if (!ran && !laneAlive('a') && !laneAlive('b')) break;
    if (Date.now() - t0 > 6 * 3600e3) { console.log('· lane d: 6 h — stopping (run it again for new queues).'); break; }
    await sleep(30000);
  }
}
console.log(`■ HUNT-LANE-DONE ${LANE} ${JSON.stringify(counts)} — state ${STATE}`);
