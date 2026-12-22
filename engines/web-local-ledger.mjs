// web-local-ledger.mjs — "the same employer at most once every 3 months" for the Web local channel (skill
// `source-web-local`, owner order 2026-12-21: no spam). Sources, all checked every time (0 tokens, no network):
//   1. data/offers-master.md → `## CANAL Web local` rows (the canonical cross-session record; the row URL is the
//      employer's official site and the notes carry `contacto <address>`);
//   2. output/web-local/contacted.json (gitignored runtime cache written by engines/gmail-outreach.mjs — survives a
//      run whose rows were not merged yet).
// Identity = the employer's registrable domain (site or contact address) + the exact contact address.
//   3. the per-city plan files output/web-local/plan-<city>.json get `employers[].contacted = { date, to, status }`
//      (markInPlans, written by gmail-outreach.mjs) so the next run of that city sees who was contacted and when.
// Consumers: engines/web-contacts.mjs (`--skip-contacted`), engines/gmail-outreach.mjs (hard gate before composing),
// engines/web-local-plan.mjs (`--targets` skips employers contacted < 90 days ago).
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { registrableDomain } from './web-companies.mjs';

export const DIR = 'output/web-local';
export const LEDGER = path.join(DIR, 'contacted.json');
const MAP = process.env.GARY_OFFERS_FILE || 'data/offers-master.md';
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|aol|proton|protonmail|msn)\.[a-z.]+$/i;

export const isFreeMail = (domain) => FREE_MAIL.test(String(domain || ''));
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
export const domainOfUrl = (u) => registrableDomain(hostOf(u));
export const domainOfEmail = (e) => registrableDomain(String(e || '').split('@')[1] || '');

export function loadLedger() {
  try { return JSON.parse(readFileSync(LEDGER, 'utf8')); } catch { return { contacted: [] }; }
}
export function saveLedger(l) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(LEDGER, JSON.stringify(l, null, 2));
}

// Owner order 2026-12-21: an employer is contacted AT MOST ONCE EVERY 3 MONTHS — "no tiene sentido spamear". A contact
// older than RECONTACT_DAYS no longer blocks: the employer becomes eligible again on the next Web local run.
export const RECONTACT_DAYS = 90;
const DAY = 86_400_000;
export const daysSince = (date, now = Date.now()) => { const t = Date.parse(String(date || '').slice(0, 10)); return Number.isFinite(t) ? Math.floor((now - t) / DAY) : Infinity; };

// Contacts inside the window → { domains: Map(domain → date), emails: Map(email → date) }. A free-mail address never
// marks its domain (gmail.com is not an employer); the employer's site domain is used instead. A row/entry without a
// date counts as contacted today (safe side).
export function contactedSets(mapText = null, { days = RECONTACT_DAYS, now = Date.now() } = {}) {
  const domains = new Map(), emails = new Map();
  const add = (site, email, date) => {
    const d0 = date || new Date(now).toLocaleDateString('sv');
    if (daysSince(d0, now) >= days) return;               // older than 3 months → renewable
    const keep = (m, k) => { if (k && (!m.has(k) || m.get(k) < d0)) m.set(k, d0); };
    const e = String(email || '').toLowerCase().trim();
    keep(emails, e);
    keep(domains, site ? domainOfUrl(site) : '');
    const ed = domainOfEmail(e);
    if (ed && !isFreeMail(ed)) keep(domains, ed);
  };
  for (const c of loadLedger().contacted || []) add(c.site, c.to, c.date);
  let text = mapText;
  if (text == null) { try { text = existsSync(MAP) ? readFileSync(MAP, 'utf8') : ''; } catch { text = ''; } }
  let inLocal = false;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('## ')) { inLocal = /^## canal web local\b/i.test(t); continue; }
    if (!inLocal || !t.startsWith('- [')) continue;
    const url = (t.match(/https?:\/\/[^\s)>\]]+/) || [])[0];
    const mail = (t.match(/contacto\s+([^\s,;()]+@[^\s,;()]+)/i) || [])[1];
    const date = (t.match(/(?:enviado|borrador)\s+(\d{4}-\d{2}-\d{2})/i) || [])[1];
    add(url, mail, date);
  }
  return { domains, emails };
}

export function alreadyContacted(sets, { site, to }) {
  const e = String(to || '').toLowerCase().trim();
  const when = (d) => `contacted ${d} — eligible again after ${RECONTACT_DAYS} days`;
  if (e && sets.emails.has(e)) return `address ${when(sets.emails.get(e))}`;
  const d = site ? domainOfUrl(site) : '';
  if (d && sets.domains.has(d)) return `employer ${when(sets.domains.get(d))}`;
  const ed = domainOfEmail(e);
  if (ed && !isFreeMail(ed) && sets.domains.has(ed)) return `employer ${when(sets.domains.get(ed))}`;
  return '';
}

// Mark the employer in every per-city plan file that lists it (output/web-local/plan-*.json) — the plan is where the
// next Web local run sees who was contacted and when (owner 2026-12-21). Returns the plan files touched.
export function markInPlans({ site, to, status, date }) {
  const d = domainOfUrl(site); if (!d) return [];
  const touched = [];
  let files = []; try { files = readdirSync(DIR).filter((f) => /^plan-.+\.json$/.test(f)); } catch {}
  for (const f of files) {
    const file = path.join(DIR, f);
    try {
      const plan = JSON.parse(readFileSync(file, 'utf8'));
      const e = (plan.employers || []).find((x) => domainOfUrl(x.site) === d);
      if (!e) continue;
      e.contacted = { date, to, status };
      (e.history ||= []).push({ date, to, status });
      writeFileSync(file, JSON.stringify(plan, null, 2));
      touched.push(file);
    } catch {}
  }
  return touched;
}
