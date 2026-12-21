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
// Usage: node engines/hunt-runner.mjs --lane a|b|c [--plan <json>] [--only id,id] [--skip id,id] [--no-advice] [--dry-run]
//   plan JSON = { "steps": [{ "id": "computrabajo", "engine": "computrabajo-apply.mjs", "args": ["--roles", "…"] }, …] }
//   (steps of the plan REPLACE the default step with the same id, others are appended; engines are allow-listed).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, createWriteStream, statSync } from 'node:fs';
import { budget, runningBots } from './_machine-guard.mjs';

const argv = process.argv.slice(2);
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const LANE = arg('--lane', '').toLowerCase();
const DRY = argv.includes('--dry-run');
const list = (k) => arg(k, '').split(',').map((s) => s.trim()).filter(Boolean);
if (!['a', 'b', 'c'].includes(LANE)) { console.error('usage: node engines/hunt-runner.mjs --lane a|b|c [--plan file] [--only ids] [--skip ids] [--no-advice] [--dry-run]'); process.exit(1); }

const today = new Date().toISOString().slice(0, 10);
const DIR = 'output/hunt', LOGS = `${DIR}/${today}`;
mkdirSync(LOGS, { recursive: true });
const STATE = `${DIR}/state-${today}-${LANE}.json`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jit = (a, b) => Math.round((a + Math.random() * (b - a)) * 1000);
const nonEmpty = (f) => { try { return statSync(f).size > 40 && /https?:\/\//.test(readFileSync(f, 'utf8')); } catch { return false; } };
const GMAIL_OFFERS = `output/gmail-harvest/offers-${today}.json`;

// Engines a plan may name (anything else is refused — plans never run arbitrary commands).
const ALLOWED = new Set(['torre-jobs.mjs', 'wellfound-jobs.mjs', 'magneto-jobs.mjs', 'gmail-harvest.mjs', 'offer-reader.mjs', 'himalayas-matches.mjs', 'board-sweep.mjs', 'dover-jobs.mjs',
  'getonbrd-matches.mjs', 'computrabajo-apply.mjs', 'scan.mjs', 'linkedin-scan.mjs', 'dice-apply.mjs', 'hireline-apply.mjs', 'indeed-apply.mjs']);
const LINKEDIN = new Set(['linkedin-scan.mjs']);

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
    { id: 'gmail', channel: 'Gmail', engine: 'gmail-harvest.mjs', args: ['--days', '7', '--by-day', '--any-site'], out: GMAIL_OFFERS, quiet: true },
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
};

// "Más conexiones" (2026-12-17, BETA, map only — skill source-more-boards): a board-sweep step per site the user LOGGED
// INTO, ONLY when its key is listed in the generated config `config/easyapply-filter.json → "extraBoards": ["torre", …]`
// (the LM writes it after the user confirms which ones they logged into; absent = none run). Appended to lane b.
// key → channel = its Conexiones name (metrics column / offers-map section).
const EXTRA_BOARDS = { torre: 'Torre', wellfound: 'Wellfound', wttj: 'Welcome to the Jungle', tecla: 'Tecla', vanhack: 'VanHack',
  occ: 'OCC Mundial', bumeran: 'Bumeran', laborum: 'Laborum', catho: 'Catho', magneto: 'Magneto',
  zonajobs: 'ZonaJobs', multitrabajos: 'Multitrabajos', chiletrabajos: 'Chiletrabajos', trabajando: 'Trabajando', infojobsbr: 'InfoJobs Brasil',
  konzerta: 'Konzerta', tecoloco: 'Tecoloco',
  ziprecruiter: 'ZipRecruiter', infojobs: 'InfoJobs', stepstone: 'StepStone', seek: 'SEEK', naukri: 'Naukri' };
if (LANE === 'b') {
  let extra = [];
  try { extra = JSON.parse(readFileSync('config/easyapply-filter.json', 'utf8')).extraBoards || []; } catch { /* no config → none */ }
  const keys = [...new Set((Array.isArray(extra) ? extra : []).map((k) => String(k).trim().toLowerCase()))].filter((k) => EXTRA_BOARDS[k]);
  const OWN = { torre: { engine: 'torre-jobs.mjs', args: [] }, wellfound: { engine: 'wellfound-jobs.mjs', args: [] }, magneto: { engine: 'magneto-jobs.mjs', args: [] } };   // sites with their own engine (live-mapped)
  DEFAULT.b.push(...keys.map((k) => ({ id: k, channel: EXTRA_BOARDS[k], engine: OWN[k]?.engine || 'board-sweep.mjs', args: OWN[k]?.args || ['--site', k], out: `output/board-sweep/${k}-jobs.json` })));
}

// ── plan: defaults ⊕ the LM's plan file ⊕ --only/--skip ⊕ the channel advisor ─────────────────────────────
let steps = DEFAULT[LANE].map((s) => ({ ...s }));
const PLAN = arg('--plan', '');
if (PLAN) {
  const p = JSON.parse(readFileSync(PLAN, 'utf8'));
  for (const s of p.steps || []) {
    if (!s.id || !ALLOWED.has(s.engine)) { console.error(`⛔ plan step refused (unknown engine): ${JSON.stringify(s).slice(0, 120)}`); process.exit(2); }
    if (LANE === 'c' && s.engine !== 'scan.mjs') { console.error(`⛔ plan step ${s.id}: lane c is HTTP only (scan.mjs)`); process.exit(2); }
    if (LANE !== 'c' && (LANE === 'b') === LINKEDIN.has(s.engine)) { console.error(`⛔ plan step ${s.id}: ${s.engine} belongs to lane ${LANE === 'b' ? 'a' : 'b'}`); process.exit(2); }
    if (!Array.isArray(s.args) || s.args.some((a) => typeof a !== 'string')) { console.error(`⛔ plan step ${s.id}: args must be a list of strings`); process.exit(2); }
    const i = steps.findIndex((d) => d.id === s.id);
    if (i >= 0) steps[i] = { ...steps[i], ...s }; else steps.push({ channel: s.channel || s.id, ...s });
  }
}
const ONLY = list('--only'), SKIP = list('--skip');
if (ONLY.length) steps = steps.filter((s) => ONLY.includes(s.id));
steps = steps.filter((s) => !SKIP.includes(s.id));

let advice = {};
if (!argv.includes('--no-advice')) {
  const f = `${DIR}/advice-${today}.json`;
  if (existsSync(f)) {
    try {
      const doc = JSON.parse(readFileSync(f, 'utf8'));
      if (doc.confirmed) advice = doc.channels || {};
      else console.log(`· ${f} is not confirmed by the user yet — running every step (show the proposal, then channel-advisor --confirm).`);
    } catch {}
  }
  else console.log(`· no ${f} — run \`node engines/channel-advisor.mjs\` first to let it skip dead channels (running every step).`);
}

const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { lane: LANE, date: today, steps: {} };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));
const doneToday = (id) => ['ok', 'blocked', 'login-needed', 'paused', 'budget'].includes(state.steps[id]?.status);

console.log(`hunt lane ${LANE}: ${steps.map((s) => s.id).join(' → ')}${DRY ? '  (dry run)' : ''}`);
if (DRY) {
  for (const s of steps) {
    const a = advice[s.channel];
    console.log(`  ${s.id.padEnd(15)} ${s.engine} ${s.args.join(' ')}${a ? `   [advisor: ${a.verdict}${a.why ? ` — ${a.why}` : ''}]` : ''}${doneToday(s.id) ? '   [already done today]' : ''}`);
  }
  process.exit(0);
}

// ── spawn one engine, forward its alerts, classify its end ─────────────────────────────────────────────────
// Only what the LM must react to (the optimization judge counted 38–46 monitor wake-ups/day from per-combo chatter).
const ALERT = /HUNT-CHROME|GARY-MACHINE (high|critical)|GARY-MACHINE-OVERLOAD|GARY-MACHINE tabs|⏸|⛔|NEEDS-ANSWERS|NEEDS_HUMAN|LOGIN-NEEDED|ENGINE-SELECTOR-STALE|-BLOCK/;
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
    if (i % 5 === 0) console.log(`  … ${id}: waiting for the machine (${bots.length}/${b.maxBots} bots · ${b.machine.level}${b.machine.why ? ` · ${b.machine.why}` : ''})`);
    await sleep(60000);
  }
}
async function waitForOtherLane(need, id) {
  const f = `${DIR}/state-${today}-${need.lane}.json`;
  if (!existsSync(f)) return 'lane not running';         // the other lane isn't running today → go on with what exists
  for (let i = 0; i < 180; i++) {                       // ≤3 h
    try { const st = JSON.parse(readFileSync(f, 'utf8')).steps?.[need.id]?.status; if (st && st !== 'running') return st; } catch {}
    if (i % 10 === 0) console.log(`  … ${id}: waiting for lane ${need.lane} step "${need.id}"`);
    await sleep(60000);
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
while (queue.length) {
  const s = queue.shift();
  const a = advice[s.channel];
  if (doneToday(s.id)) { console.log(`· ${s.id}: already ${state.steps[s.id].status} today — skipped`); continue; }
  if (a && ['skip', 'rotate'].includes(a.verdict) && !a.due) {
    state.steps[s.id] = { status: 'advisor-skip', channel: s.channel, why: a.why, at: new Date().toISOString() }; save();
    console.log(`✔ HUNT-STEP-DONE ${JSON.stringify({ lane: LANE, id: s.id, channel: s.channel, status: 'advisor-skip', why: a.why })}`);
    continue;
  }
  if (a?.args?.length) s.args = [...s.args, ...a.args];   // e.g. local-only → the engine's own "city/country only" flags
  if (s.needs) await waitForOtherLane(s.needs, s.id);
  if (s.needsFile && !nonEmpty(s.needsFile)) {
    state.steps[s.id] = { status: 'nothing-to-do', channel: s.channel, why: `${s.needsFile} missing/empty`, at: new Date().toISOString() }; save();
    console.log(`✔ HUNT-STEP-DONE ${JSON.stringify({ lane: LANE, id: s.id, channel: s.channel, status: 'nothing-to-do', why: `${s.needsFile} missing/empty` })}`);
    continue;
  }
  if (s.gap) await sleep(jit(...s.gap));                  // e.g. 60–150 s between two LinkedIn processes
  if (!s.http) await waitForSlot(s.id);                   // HTTP steps take no browser slot
  const t0 = Date.now();
  state.steps[s.id] = { status: 'running', channel: s.channel, engine: s.engine, args: s.args, startedAt: new Date(t0).toISOString() }; save();
  console.log(`▶ HUNT-STEP-START ${s.id} — node engines/${s.engine} ${s.args.join(' ')}`);
  const { code, tail, log } = await run(s);
  const status = classify(code, tail);
  const minutes = +((Date.now() - t0) / 60000).toFixed(1);
  retries[s.id] = (retries[s.id] || 0) + 1;
  if (['site-busy', 'over-budget', 'overload'].includes(status) && retries[s.id] <= 6) {
    state.steps[s.id] = { status: 'waiting', why: status, exit: code, at: new Date().toISOString() }; save();
    console.log(`  ↻ ${s.id}: ${status} (exit ${code}) — retried later`);
    if (status === 'site-busy' && queue.length) queue.push(s);  // another bot holds that site → run the rest first
    else { await sleep(status === 'overload' ? 180000 : 90000); queue.unshift(s); }
    continue;
  }
  state.steps[s.id] = { status, channel: s.channel, exit: code, engine: s.engine, args: s.args, startedAt: new Date(t0).toISOString(), endedAt: new Date().toISOString(), minutes, log, out: s.out, summary: summaryOf(tail) };
  save();
  counts[status] = (counts[status] || 0) + 1;
  if (!s.quiet || status !== 'ok') console.log(`✔ HUNT-STEP-DONE ${JSON.stringify({ lane: LANE, id: s.id, channel: s.channel, status, minutes, out: s.out, summary: state.steps[s.id].summary })}`);
  else console.log(`✔ HUNT-STEP-DONE ${JSON.stringify({ lane: LANE, id: s.id, channel: s.channel, status, minutes, out: s.out, next: 'no triage yet — the next step reads it' })}`);
}
console.log(`■ HUNT-LANE-DONE ${LANE} ${JSON.stringify(counts)} — state ${STATE}`);
