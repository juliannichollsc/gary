// ============================================================================
// _pid-lock.mjs — create-only lock files that are NEVER seen empty and NEVER stolen from a live owner (2026-12-22).
//
// Used by _site-lock (one bot per site), hunt-runner (one runner per lane) and _hunt-session (write mutex). With up to
// 3 GARY terminals starting engines at once, the old "exists? → write" and even `wx` + write had two holes (optimization
// judge 2026-12-22): (1) `wx` creates the file and writes it AFTER, so a racer reads it empty, calls it stale, deletes it
// and both bots run on one site; (2) two processes that both find a stale lock can delete each other's fresh lock.
// Fixes: the content is written to a private tmp file and published with link() — atomic create WITH content (falls back
// to `wx` on file systems without hard links); an unreadable lock younger than 5 s is "being written" = busy; a stale
// lock is removed only under a `<lock>.takeover` guard and only if it is STILL stale under that guard.
// ============================================================================
import { readFileSync, writeFileSync, unlinkSync, linkSync, statSync } from 'node:fs';

export const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const NO_LINK = ['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EINVAL'];
const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const ageMs = (f) => { try { return Date.now() - statSync(f).mtimeMs; } catch { return -1; } };

// → { ok: true } when this process now holds `file`; { ok: false, owner } when a live owner (or a lock being written) has it.
// `isStale(owner)` decides takeover (dead pid, taken before the last boot, too old…).
export function tryCreateLock(file, meta, isStale) {
  const body = typeof meta === 'string' ? meta : JSON.stringify(meta);
  const tmp = `${file}.${process.pid}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  writeFileSync(tmp, body);
  try {
    for (let i = 0; i < 25; i++) {
      try { linkSync(tmp, file); return { ok: true }; }
      catch (e) {
        if (e.code !== 'EEXIST') {
          if (!NO_LINK.includes(e.code)) throw e;
          try { writeFileSync(file, body, { flag: 'wx' }); return { ok: true }; }   // no hard links here (FAT, some mounts)
          catch (e2) { if (e2.code !== 'EEXIST') throw e2; }
        }
      }
      const cur = read(file);
      if (!cur) {
        const age = ageMs(file);
        if (age < 0) continue;                       // vanished meanwhile → try again
        if (age < 5000) return { ok: false, owner: null };   // being written by another process right now = busy
      } else if (!isStale(cur)) return { ok: false, owner: cur };
      // stale (or unreadable for > 5 s): take over under a guard, re-checking under it
      const guard = `${file}.takeover`;
      try { writeFileSync(guard, String(process.pid), { flag: 'wx' }); }
      catch { if (ageMs(guard) > 10000) { try { unlinkSync(guard); } catch {} } nap(30 + Math.random() * 70); continue; }
      try {
        const again = read(file);
        if ((again && isStale(again)) || (!again && ageMs(file) >= 5000)) { try { unlinkSync(file); } catch {} }
      } finally { try { unlinkSync(guard); } catch {} }
    }
    return { ok: false, owner: read(file) };
  } finally { try { unlinkSync(tmp); } catch {} }
}

// Release only our own lock.
export function releaseLock(file, pid = process.pid) {
  try { if (read(file)?.pid === pid) unlinkSync(file); } catch {}
}
