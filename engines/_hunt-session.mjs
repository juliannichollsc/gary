// ============================================================================
// _hunt-session.mjs — the SHARED HUNT SESSION of a parallel hunt (owner order 2026-12-22, 0 tokens).
//
// A big hunt ("buscar en todas partes / internacional") can be split across up to 3 GARY chat TERMINALS — each one
// its OWN terminal LM with its own context (never sub-agents of one terminal: they share and re-send one big context),
// each owning one hunt-runner lane (T1 = lane a LinkedIn + the user's questions, T2 = lane b, T3 = lane c + Web).
// They all write into the SAME two hunt stores, so this module gives them:
//   · the session file  output/hunt/session-<local date>.json — ONE metrics row (`row`), scope, goal, who runs what;
//   · withFileLock()    a cross-process mutex (output/locks/<name>.mutex — NOT `.lock`, so the machine guard never
//                       counts it as a bot) around every read-modify-write of data/offers-master.md + data/metrics.md;
//   · writeAtomic()     tmp file + rename, so the app (Rust read_offers / read_metrics) never reads a half-written file.
// Without a session file every engine behaves exactly as before (single terminal).
// ============================================================================
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync, renameSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tryCreateLock, releaseLock, pidAlive, nap } from './_pid-lock.mjs';

export const HUNT_DIR = 'output/hunt';
const LOCKS = 'output/locks';
// ONE date convention for the hunt files (judge 2026-12-22: hunt-runner used UTC, the advisor/merge local → after 19:00
// in UTC-5 the runner read tomorrow's advice and the other lane's state file). Local calendar day, YYYY-MM-DD.
export const localDate = (d = new Date()) => d.toLocaleDateString('sv');
export const sessionFile = (date = localDate()) => path.join(HUNT_DIR, `session-${date}.json`);

// Cross-process mutex (sync — merge-offers is a short sync script) over _pid-lock (atomic create with content, guarded
// takeover). A mutex whose pid is gone, or older than 2 min (a crashed writer), is stale. Waits ≤ timeoutMs, then throws.
export function withFileLock(name, fn, { timeoutMs = 30000 } = {}) {
  mkdirSync(LOCKS, { recursive: true });
  const f = path.join(LOCKS, `${name}.mutex`);
  const stale = (l) => !pidAlive(l.pid) || Date.now() - Date.parse(l.at) > 120000;
  const t0 = Date.now();
  let warned = false;
  for (;;) {
    const r = tryCreateLock(f, { pid: process.pid, at: new Date().toISOString() }, stale);
    if (r.ok) break;
    if (Date.now() - t0 > timeoutMs) throw new Error(`${name}: another GARY terminal is writing (pid ${r.owner?.pid ?? '?'}) — retry in a moment`);
    if (!warned && Date.now() - t0 > 3000) { warned = true; console.error(`· ${name}: waiting for another terminal's write…`); }
    nap(40 + Math.random() * 120);
  }
  try { return fn(); }
  finally { releaseLock(f); }
}

// tmp + rename in the same directory. Windows: rename over a file another process has open can fail (EPERM/EBUSY)
// for a moment → retry, then fall back to a plain write (same behavior as before this module existed).
export function writeAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try { renameSync(tmp, file); return; }
    catch (e) {
      if (i < 5 && ['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { nap(60); continue; }
      try { unlinkSync(tmp); } catch {}
      writeFileSync(file, text); return;
    }
  }
}

export function readSession(date = localDate()) {
  try { return JSON.parse(readFileSync(sessionFile(date), 'utf8')); } catch { return null; }
}
// Session file writes go through the same mutex (the app's claim, the workers' join/done and merge-offers' goal stamp).
export function updateSession(date, fn) {
  return withFileLock('hunt-session', () => {
    const s = readSession(date);
    if (!s) return null;
    const next = fn(s) || s;
    mkdirSync(HUNT_DIR, { recursive: true });
    writeAtomic(sessionFile(date), JSON.stringify(next, null, 2));
    return next;
  });
}

// The ACTIVE session (status ≠ done): today's or yesterday's (a hunt that crossed midnight), ONLY while it is plausibly
// still running: created < 14 h ago, or one of its lane runners is alive. An unclosed session from a previous day
// must never steer today's runs (judge 2026-12-22: yesterday's reached goal made today's runner goal-skip everything).
export const SESSION_MAX_AGE_MS = 14 * 3600e3;
const laneAlive = () => ['a', 'b', 'c', 'd', 'm1', 'm2'].some((l) => { try { return pidAlive(JSON.parse(readFileSync(path.join(HUNT_DIR, `lane-${l}.pid`), 'utf8')).pid); } catch { return false; } });
export function activeSession(now = Date.now()) {
  const days = [localDate(new Date(now)), localDate(new Date(now - 864e5))];
  for (const d of days) {
    const s = readSession(d);
    if (!s || s.status === 'done') continue;
    if (now - Date.parse(s.createdAt) < SESSION_MAX_AGE_MS || laneAlive()) return { date: d, ...s };
  }
  return null;
}

// `--session auto` → the active session's metrics row prefix (refuses when there is none: never guess a row).
export function resolveSessionRow(arg) {
  if (arg !== 'auto') return arg;
  const s = activeSession();
  if (!s?.row) { console.error('⛔ --session auto: no active hunt session (output/hunt/session-<date>.json) — pass the row prefix.'); process.exit(2); }
  return s.row;
}

// Lane b by measured yield (owner-approved 2026-12-22): Gmail → offer-reader stay first (lane a's LinkedIn cards wait on
// the reader), then the channels with the most real offers per minute (channel-advisor stats: avg real/hunt over the last
// 4 hunts ÷ minutes per run; unknown minutes → 15). Nothing is skipped by this — only the order changes; a channel with
// no history keeps its default place relative to the others. `--no-reorder` = the fixed order.
export function orderByYield(list, stats) {
  const head = list.filter((s) => s.id === 'gmail' || s.id === 'gmail-reader');
  const rest = list.filter((s) => !head.includes(s));
  const score = (s) => { const st = stats[s.channel]; return st && st.avg4 != null ? st.avg4 / Math.max(st.minutes ?? 15, 1) : null; };
  const known = [...new Map(rest.map((s) => [s.channel, score(s)])).values()].filter((v) => v != null).sort((p, q) => p - q);   // one value per channel
  const mid = known.length ? known[Math.floor(known.length / 2)] : 0;
  return [...head, ...rest.map((s, i) => ({ s, i, v: score(s) ?? mid })).sort((p, q) => q.v - p.v || p.i - q.i).map((x) => x.s)];
}

// ── Worker liveness (live test 2026-12-23: T2/T3's chats were closed after joining; the session still said "running",
// so nothing reopened them and lane b's runner kept going with no LM triaging it). At --join the engine records the pid
// of the terminal's AGENT CLI (the first ancestor whose command is a supported CLI); a worker is GONE when its chat was
// closed (`--left`, sent by the app) or that pid is no longer alive. Windows: no pid walk (the app's --left still works).
const CLI_RE = /(^|[/\\])(claude|gemini|opencode|codex|qwen|crush)(\.exe|\.cmd|\.js|\.mjs)?(\s|$)/i;
export function agentPid(start = process.ppid) {
  if (process.platform === 'win32') return null;
  let pid = start;
  for (let i = 0; i < 8 && pid > 1; i++) {
    let args = '', ppid = 0;
    try {
      if (process.platform === 'linux') {
        args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').slice(0, 2).join(' ');
        const st = readFileSync(`/proc/${pid}/stat`, 'utf8');
        ppid = +st.slice(st.lastIndexOf(')') + 2).split(' ')[1];
      } else {
        const m = execFileSync('ps', ['-o', 'ppid=,args=', '-p', String(pid)], { encoding: 'utf8' }).trim().match(/^(\d+)\s+(.*)$/);
        if (!m) return null;
        ppid = +m[1]; args = m[2].split(/\s+/).slice(0, 2).join(' ');
      }
    } catch { return null; }
    if (CLI_RE.test(args)) return pid;
    pid = ppid;
  }
  return null;
}
export const workerGone = (y) => y.status === 'closed' || (y.status === 'running' && !!y.cliPid && !pidAlive(y.cliPid));
// A worker that must be (re)opened: never opened/joined, or gone.
export const workerMissing = (y) => y.t !== 1 && (!['running', 'done'].includes(y.status) || workerGone(y));
