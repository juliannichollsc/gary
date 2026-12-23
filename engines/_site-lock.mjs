// ============================================================================
// _site-lock.mjs — ONE bot per site at a time (mandatory anti-block rule).
//
// Every engine that drives the user's logged-in automation Chrome takes a lock on its site's registrable
// domain before touching it: output/locks/<domain>.lock = { pid, started, cmd }. A second engine on the same
// site (e.g. board-sweep --site dice-recs while dice-apply runs) refuses to start instead of doubling the
// request rate on the user's account — the pattern that earns 423/429 blocks and "unusual activity" checks.
// Different sites still run side by side. The lock is released on exit/Ctrl-C; a lock whose pid is no
// longer alive (or was taken before the last reboot) is stale and is taken over.
// It also runs the MACHINE budget (_machine-guard.mjs): max concurrent bots on this computer + RAM/CPU back-off.
// Every engine — and every ad-hoc probe script the LM writes — MUST take it before touching a site.
// Usage: import { acquireSiteLock } from './_site-lock.mjs'; await acquireSiteLock('dice.com');
// ============================================================================
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { admit, lockAlive, onAbort } from './_machine-guard.mjs';
import { tryCreateLock, releaseLock } from './_pid-lock.mjs';

const DIR = 'output/locks';
const CDP_HTTP = `http://127.0.0.1:${process.env.CDP_PORT || process.env.GARY_BROWSER_PORT || '9333'}`;
const cdpTabs = async () => {
  try { const r = await fetch(`${CDP_HTTP}/json/list`, { signal: AbortSignal.timeout(1500) }); return (await r.json()).filter((t) => t.type === 'page'); }
  catch { return []; }
};

// opts.http (2026-12-17): an HTTP-only engine (no browser — the ATS/Bolsas scan) is marked `kind: 'http'`; it keeps the
// one-per-site rule and the machine-load check but does NOT take one of the `maxBots` BROWSER slots (lane c of hunt-runner).
// Registrable domain: last 2 labels, or 3 for 2-level country suffixes (occ.com.mx, bumeran.com.ar, seek.com.au, …) —
// 2026-12-17: "com.mx" as the lock key would make every Mexican site share ONE lock (and one tab lookup).
export const regDomain = (host) => { const p = String(host || '').toLowerCase().split('.'); return p.slice(/\.(com|co|net|org|gob|gov|edu|ac|or|ne)\.[a-z]{2}$/i.test(host) ? -3 : -2).join('.'); };

export async function acquireSiteLock(site, opts = {}) {
  const domain = regDomain(String(site).replace(/^https?:\/\//, '').split('/')[0]);
  mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `${domain}.lock`);
  const meta = JSON.stringify({ pid: process.pid, started: new Date().toISOString(), cmd: path.basename(process.argv[1] || '') + ' ' + process.argv.slice(2).join(' '), ...(opts.http ? { kind: 'http' } : {}) });
  // Atomic since 2026-12-22 (_pid-lock: create WITH content via link(), guarded takeover of a stale lock): with up to 3
  // GARY terminals launching engines, two bots could both take one site. A live owner — or a lock being written right
  // now — → exit 3 (the runner retries it later); a stale lock (dead pid / before the last boot / our own pid) → taken.
  const r = tryCreateLock(file, meta, (l) => l.pid === process.pid || !lockAlive(l));
  if (!r.ok) {
    const l = r.owner;
    console.error(l ? `⛔ Another bot is already working on ${domain} (pid ${l.pid}, since ${l.started}: ${l.cmd}).`
      + ` One bot per site — wait for it to finish, then run this one.`
      : `⛔ Another bot is taking ${domain} right now. One bot per site — run this one when it finishes.`);
    process.exit(3);
  }
  const release = () => releaseLock(file);
  process.on('exit', release);
  // A bot killed mid-run (Ctrl-C, timeout, overload stop) would leave its tabs open in the automation Chrome —
  // they pile up and eat RAM (part of the 2026-11-10 freeze). On ABORT only, close the tabs of THIS site that
  // appeared after this bot started (normal exits keep their tabs: apply engines leave the form for the user).
  const before = new Set((await cdpTabs()).map((t) => t.id));
  const closeMine = async () => {
    for (const t of await cdpTabs()) {
      let host = ''; try { host = new URL(t.url).hostname; } catch {}
      if (!before.has(t.id) && (host === domain || host.endsWith('.' + domain) || /^(about:blank|data:)/.test(t.url))) {
        await fetch(`${CDP_HTTP}/json/close/${t.id}`, { signal: AbortSignal.timeout(1500) }).catch(() => {});
      }
    }
  };
  onAbort(closeMine);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await Promise.race([closeMine().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); release(); process.exit(130); });
  await admit(domain, { http: !!opts.http });   // machine budget: refuses (exit 4) when this computer can't take another bot
  return domain;
}
