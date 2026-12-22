#!/usr/bin/env node
// gmail-outreach.mjs — Web local channel (skill `source-web-local`): spontaneous applications by e-mail to LOCAL employers'
// PUBLISHED recruiting addresses, from the Gmail account the user chose, through GARY's logged-in automation Chrome (:9333)
// over CDP — never the Claude Gmail MCP connector, never an API key, never SMTP.
//
// Owner decision 2026-12-21 (the 4th exception to "never Submit", after Computrabajo, Dice and Hireline): ≤20 e-mails per
// day, HALF sent automatically (never more than 10 sent a day — owner 2026-12-22) and HALF left in Gmail Drafts for the USER to review and send, with varied delays between
// messages so Gmail does not flag the account. The LM researches the employers + writes each e-mail (truthful, from the
// RAG); this engine only checks, composes, attaches the CV and sends or saves — 0 tokens.
//
//   node engines/gmail-outreach.mjs --from "<sending address, from the RAG>" [--queue output/web-local/queue.json]
//        [--max 20] [--max-send 10] [--send-ratio 0.5] [--drafts-only] [--dry-run] [--reconcile [--as-of YYYY-MM-DD]] [--pace 1] [--port 9333]
//   queue file (written by the LM, gitignored, deleted after a complete run):
//     { "cv": "<absolute or project-relative path of the base CV PDF>",
//       "items": [{ "company": "Acme", "site": "https://example.com", "to": "talento@example.com", "kind": "hr",
//                   "sourcePage": "https://example.com/careers", "subject": "…", "body": "…" }] }
//
// Gates (each item, deterministic): valid address · the address is on the employer's domain (or a free-mail address the
// employer published on its own page — `kind` from web-contacts.mjs) · not contacted in the last 90 days (owner order
// 2026-12-21, web-local-ledger.mjs: `## CANAL Web local` + output/web-local/contacted.json; each success is also marked
// in the city plan file) · subject + body present, no `{{…}}` left · CV file exists.
// Daily cap: --max (default 20) e-mails per calendar day across runs (sent + drafts), split by --send-ratio (default 0.5:
// the mode of each e-mail is chosen to keep today's sent/draft counts balanced; ties → draft).
// Pacing (anti-block, owner orders 2026-12-21 "delays diferentes" / 2026-12-22 shorter): ONE process, ONE tab; 20–45 s between
// e-mails drawn from a few different ranges, and after every 5–7 e-mails a pause of 1–2 min; compose steps 2–5 s; all jittered and
// multiplied by the machine back-off. Gmail "limit"/"unusual activity"/captcha/sign-in wall → output/web-local/gmail-block.json
// → STOP, do not retry today. Every browser wait is bounded; an unknown state → the item is reported `failed` with the
// reason (never a half-sent message: a compose that didn't reach a known state is left as a draft and reported).
// Output: output/web-local/result-<date>.json + one `RESULT {json}` line per item + `✔ WEB-LOCAL-DONE sent=N drafts=M`.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { contactedSets, alreadyContacted, loadLedger, saveLedger, markInPlans, domainOfUrl, domainOfEmail, isFreeMail, DIR } from './web-local-ledger.mjs';

const argv = process.argv.slice(2);
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const has = (k) => argv.includes(k);
const FROM = arg('--from').trim().toLowerCase();
const QUEUE = arg('--queue', path.join(DIR, 'queue.json'));
const MAX_DAY = Math.max(0, Math.min(20, Number(arg('--max', '20')) || 20));   // owner cap: 20/day — never above
const RATIO = has('--drafts-only') ? 0 : Math.max(0, Math.min(1, Number(arg('--send-ratio', '0.5'))));
// Owner order 2026-12-22: at most 10 e-mails SENT per day by Web local — the rest are left as drafts for the user.
const MAX_SEND = Math.max(0, Math.min(10, Number(arg('--max-send', '10'))));
const DRY = has('--dry-run');
const RECONCILE = has('--reconcile');   // record queue items already sitting in Drafts/Sent (after a failed verification) — composes nothing
const PACE = Math.max(1, Number(arg('--pace', '1')) || 1);                      // can only slow down
const PORT = arg('--port', process.env.CDP_PORT || '9333');
// --as-of YYYY-MM-DD (only with --reconcile): the day the drafts/sends were actually made, so yesterday's e-mails count
// in yesterday's cap and in the 90-day window from the right date (2026-12-22).
const AS_OF = RECONCILE && /^\d{4}-\d{2}-\d{2}$/.test(arg('--as-of')) ? arg('--as-of') : '';
const today = AS_OF || new Date().toLocaleDateString('sv');
const BLOCK = path.join(DIR, 'gmail-block.json');
const DAILY = path.join(DIR, `daily-${today}.json`);
const RESULT = path.join(DIR, `result-${today}.json`);
const EMAIL_RE = /^[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}$/i;

if (!FROM || !EMAIL_RE.test(FROM)) { console.error('--from "<sending Gmail address>" is required (read it from the RAG; never stored in the repo).'); process.exit(2); }
if (existsSync(BLOCK)) {
  try { const b = JSON.parse(readFileSync(BLOCK, 'utf8')); if (b.date === today) { console.error(`⛔ Gmail outreach blocked earlier today (${b.reason}). Not retrying until tomorrow.`); process.exit(2); } } catch {}
}
let queue;
try { queue = JSON.parse(readFileSync(QUEUE, 'utf8')); } catch { console.error(`queue not found or invalid: ${QUEUE}`); process.exit(2); }
const items = Array.isArray(queue.items) ? queue.items : [];
const cv = queue.cv ? path.resolve(queue.cv) : '';
if (!items.length) { console.log(`Nothing to send (queue: ${QUEUE}).`); process.exit(0); }
if (!cv || !existsSync(cv) || !/\.pdf$/i.test(cv)) { console.error(`queue.cv must be an existing PDF (got: ${queue.cv || 'none'}).`); process.exit(2); }

let daily = { sent: 0, drafts: 0 };
try { daily = { ...daily, ...JSON.parse(readFileSync(DAILY, 'utf8')) }; } catch {}
const left = () => MAX_DAY - daily.sent - daily.drafts;

// ── Gate every item before touching the browser ──────────────────────────────────────────────────────────────────
const sets = contactedSets();
const seenNow = new Set();
const plan = [], results = [];
for (const it of items) {
  const to = String(it.to || '').trim().toLowerCase();
  const rec = { company: it.company || '?', site: it.site || '', to };
  let why = '';
  if (!EMAIL_RE.test(to)) why = 'invalid address';
  else if (!it.site || !/^https:\/\//.test(it.site)) why = 'missing employer site';
  else if (domainOfEmail(to) !== domainOfUrl(it.site) && !(isFreeMail(domainOfEmail(to)) && /^hr/.test(it.kind || ''))) why = 'address not on the employer domain';
  else if (/^(general)$/.test(it.kind || '') && !it.allowGeneral) why = 'only a general address (info@/contacto@) — the LM must set allowGeneral after checking the page';
  else if (!String(it.subject || '').trim() || String(it.body || '').trim().length < 200) why = 'subject/body missing or too short';
  else if (/\{\{|\}\}|\[(nombre|company|empresa|cargo)\]/i.test(`${it.subject} ${it.body}`)) why = 'unfilled placeholder in subject/body';
  else why = alreadyContacted(sets, { site: it.site, to }) || (seenNow.has(domainOfUrl(it.site)) ? 'duplicate in queue' : '');
  if (why) { results.push({ ...rec, status: 'skipped', why }); continue; }
  seenNow.add(domainOfUrl(it.site));
  plan.push({ ...it, to });
}
const willDo = plan.slice(0, Math.max(0, left()));
for (const it of plan.slice(willDo.length)) results.push({ company: it.company, site: it.site, to: it.to, status: 'skipped', why: `daily cap ${MAX_DAY} reached` });

// Mode of each e-mail decided UP FRONT from today's counts (2026-12-21 incident: deciding it from successes made every
// e-mail a draft once the first verifications failed — nothing was ever sent).
const modes = (() => { let s = daily.sent, d = daily.drafts; return willDo.map(() => { const m = (RATIO > 0 && s < MAX_SEND && s < Math.floor((s + d + 1) * RATIO)) ? 'send' : 'draft'; m === 'send' ? s++ : d++; return m; }); })();
if (DRY || (!willDo.length && !RECONCILE)) {
  console.log(JSON.stringify({ dryRun: DRY, today: daily, capLeft: left(), plan: willDo.map((it, i) => ({ company: it.company, to: it.to, mode: modes[i], subject: it.subject })), skipped: results }, null, 1));
  if (!willDo.length) console.log('Nothing left to compose today.');
  process.exit(0);
}

// ── Browser ───────────────────────────────────────────────────────────────────────────────────────────────────────
const { acquireSiteLock } = await import('./_site-lock.mjs');
const { breathe, machinePace } = await import('./_machine-guard.mjs');
await acquireSiteLock('google.com');   // shared with gmail-harvest: ONE Gmail bot at a time (+ machine budget)

let browser;
try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); }
catch { console.error(`CDP ${PORT} down — start the automation Chrome and retry.`); process.exit(1); }
const page = await browser.contexts()[0].newPage();
const wait = (a, z) => page.waitForTimeout(Math.round((a + Math.random() * (z - a)) * 1000 * PACE * machinePace()));
const step = async () => { await wait(2, 5); await breathe(); };
// Between e-mails: several DIFFERENT ranges, picked at random, + a longer pause every 5–7 e-mails (owner 2026-12-21
// "delays diferentes"; 2026-12-22 the owner shortened them — 20 e-mails in ~20–25 min, not 1.5 h: 20/day is tiny for
// Gmail, the risk is a burst, and each e-mail already takes ~40–50 s to compose, attach and verify). --pace N slows down.
const BETWEEN = [[20, 30], [25, 40], [30, 45]];
let untilLong = 5 + Math.floor(Math.random() * 3);
const between = async () => {
  if (--untilLong <= 0) { untilLong = 5 + Math.floor(Math.random() * 3); const s = 60 + Math.random() * 60; console.error(`… pause ${Math.round(s)} s`); await page.waitForTimeout(s * 1000 * PACE * machinePace()); }
  else { const [a, z] = BETWEEN[Math.floor(Math.random() * BETWEEN.length)]; await wait(a, z); }
  await breathe();
};

const BLOCK_TEXT = /reached a limit for sending|l[ií]mite de env[ií]o|has alcanzado (el|un) l[ií]mite|unusual activity|actividad (inusual|sospechosa)|verify it'?s you|verifica que eres t[uú]|confirm it'?s you|account (has been )?(suspended|disabled)|cuenta (suspendida|inhabilitada)|captcha/i;
let ABORT = '';
const block = (reason) => {
  ABORT = reason;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(BLOCK, JSON.stringify({ site: 'gmail-outreach', date: today, reason }, null, 2));
  console.error(`\n⛔ GMAIL-OUTREACH-BLOCK: ${reason}. Run STOPPED, progress saved. Do NOT retry today.`);
};
const pageText = () => page.evaluate(() => document.body?.innerText?.slice(0, 20000) || '').catch(() => '');
const checkWall = async () => {
  const u = page.url();
  if (/accounts\.google\.com|\/signin|challenge/i.test(u)) { block(`sign-in / challenge page (${new URL(u).pathname})`); return true; }
  const t = await pageText();
  const m = t.match(BLOCK_TEXT);
  if (m) { block(`Gmail says: "${m[0]}"`); return true; }
  return false;
};

// Find the /mail/u/N/ index whose account is --from (the tab title carries the address). Cached by a hash only.
const ACCT = path.join(DIR, 'account.json');
const fromKey = createHash('sha256').update(FROM).digest('hex').slice(0, 16);
async function accountIndex() {
  let cache = {}; try { cache = JSON.parse(readFileSync(ACCT, 'utf8')); } catch {}
  const order = cache[fromKey] != null ? [cache[fromKey], 0, 1, 2, 3, 4] : [0, 1, 2, 3, 4];
  for (const n of [...new Set(order)]) {
    await page.goto(`https://mail.google.com/mail/u/${n}/#inbox`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await page.waitForFunction(() => /@/.test(document.title) || /accounts\.google/.test(location.href), null, { timeout: 20000 }).catch(() => {});
    if (/accounts\.google\.com/.test(page.url())) {
      if (n === order[0] && n === 0) { block('Gmail is not signed in in the automation Chrome'); return null; }
      continue;                                            // no account at this index
    }
    if (document_title_has(await page.title(), FROM)) {
      cache[fromKey] = n; mkdirSync(DIR, { recursive: true }); writeFileSync(ACCT, JSON.stringify(cache));
      return n;
    }
    await wait(4, 9);
  }
  return null;
}
function document_title_has(title, email) { return String(title || '').toLowerCase().includes(email); }

const composeUrl = (n, it) => `https://mail.google.com/mail/u/${n}/?view=cm&fs=1&tf=1&to=${encodeURIComponent(it.to)}&su=${encodeURIComponent(it.subject)}&body=${encodeURIComponent(it.body)}`;
// Verification reads the Drafts / Sent folder list (2026-12-21: a subject search broke on "|" — Gmail reads it as OR —
// and all 4 saved drafts were reported "not found").
const folderUrl = (n, box) => `https://mail.google.com/mail/u/${n}/#${box === 'sent' ? 'sent' : 'drafts'}`;

// Compose one e-mail in the engine's tab: prefilled compose URL → verify fields → attach CV → send or leave as draft →
// verify in Sent / Drafts. Returns { status: 'sent'|'draft'|'failed', why? }.
async function composeOne(n, it, mode) {
  await page.goto(composeUrl(n, it), { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  if (await checkWall()) return { status: 'failed', why: ABORT };
  const subject = page.locator('input[name="subjectbox"]').first();
  const body = page.locator('div[role="textbox"][contenteditable="true"]').first();
  try { await subject.waitFor({ state: 'visible', timeout: 25000 }); await body.waitFor({ state: 'visible', timeout: 10000 }); }
  catch { return { status: 'failed', why: 'compose window did not open' }; }
  const got = await page.evaluate(() => ({
    to: [...document.querySelectorAll('[data-hovercard-id], input[aria-label][type="text"], textarea[name="to"]')].map((e) => e.getAttribute('data-hovercard-id') || e.value || '').join(' ').toLowerCase(),
    subject: document.querySelector('input[name="subjectbox"]')?.value || '',
  })).catch(() => ({ to: '', subject: '' }));
  if (!got.to.includes(it.to) || got.subject.trim() !== it.subject.trim()) return { status: 'failed', why: `compose fields not prefilled (to ok: ${got.to.includes(it.to)}, subject ok: ${got.subject.trim() === it.subject.trim()})` };
  await step();
  // Attach the CV: Gmail's compose keeps a hidden file input for attachments.
  const fileInput = page.locator('input[type="file"][name="Filedata"]').first();
  try { await fileInput.setInputFiles(cv, { timeout: 10000 }); }
  catch { return { status: 'failed', why: 'attachment input not found (left as draft without CV — delete it)' }; }
  const name = path.basename(cv);
  try {
    await page.waitForFunction((fname) => document.body.innerText.includes(fname) || [...document.querySelectorAll('[aria-label], [title]')].some((e) => (e.getAttribute('aria-label') || e.getAttribute('title') || '').includes(fname)), name, { timeout: 45000 });
    await page.waitForFunction(() => !document.querySelector('[role="progressbar"]'), null, { timeout: 60000 });
  } catch { return { status: 'failed', why: 'CV upload did not finish (left as draft — check it)' }; }
  await step();
  if (await checkWall()) return { status: 'failed', why: ABORT };

  if (mode === 'send') {
    await body.click({ timeout: 5000 }).catch(() => {});
    await page.keyboard.press('Control+Enter');
    // The ONLY proof of a send is the message in the Sent folder (2026-12-22: the full-page compose stays on screen after
    // Ctrl+Enter, so "compose closed" reported a real send as failed). Give Gmail a moment, then check Sent.
    await wait(6, 9);
    if (await checkWall()) return { status: 'failed', why: ABORT };
    const sent = await verifyIn(n, 'sent', it.subject, 'sent');
    if (sent.status === 'sent') return sent;
    return { status: 'failed', why: 'not in Sent after Ctrl+Enter — it may sit in Drafts: check it (run --reconcile)' };
  }
  // Draft: Gmail autosaves the compose; give it time, then leave the page and confirm it is in Drafts.
  await wait(5, 8);
  return verifyIn(n, 'draft', it.subject, 'draft');
}
// Gmail keeps the previous folder's rows in the DOM (hidden) after a hash navigation — 2026-12-21: stale Drafts rows
// were read as Sent. So: wait for the tab title to change to the new folder, then read only VISIBLE rows.
async function inFolder(n, box, subject) {
  const before = await page.title().catch(() => '');
  await page.goto(folderUrl(n, box), { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await page.waitForFunction((t) => document.title !== t, before, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
  const seen = () => page.waitForFunction((s) => [...document.querySelectorAll('tr[role="row"], tr.zA')]
    .some((r) => r.offsetParent !== null && r.getClientRects().length > 0 && r.innerText.replace(/\s+/g, ' ').includes(s)), norm(subject), { timeout: 10000 }).then(() => true).catch(() => false);
  // Gmail saves the draft / files the sent copy a few seconds AFTER the compose is left (2026-12-22: a real draft was
  // reported missing) → up to 2 more looks, reloading the folder, before calling it missing.
  for (let k = 0; k < 3; k++) {
    if (await seen()) return true;
    if (k < 2) { await page.waitForTimeout(4000 + Math.random() * 3000); await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}); await page.waitForTimeout(2500); }
  }
  return false;
}
async function verifyIn(n, box, subject, status) {
  const found = await inFolder(n, box, subject);
  if (await checkWall()) return { status: 'failed', why: ABORT };
  return found ? { status } : { status: 'failed', why: `not found in ${box === 'sent' ? 'Sent' : 'Drafts'} after composing — check Gmail` };
}

const ledger = loadLedger();
ledger.contacted = ledger.contacted || [];
try {
  const n = await accountIndex();
  if (n == null) {
    if (!ABORT) console.error(`⏸ GMAIL-ACCOUNT-NEEDED: ${FROM} is not signed in in the automation Chrome. Ask the user to add that account in Gmail (Conexiones → Gmail), then re-run.`);
    process.exitCode = ABORT ? 2 : 6;
  } else {
    if (RECONCILE) {
      for (const it of plan) {
        const box = (await inFolder(n, 'sent', it.subject)) ? 'sent' : (await inFolder(n, 'draft', it.subject)) ? 'draft' : '';
        const rec = { company: it.company, site: it.site, to: it.to, kind: it.kind || '', sourcePage: it.sourcePage || '', subject: it.subject, mode: 'reconcile', status: box || 'missing', at: new Date().toISOString() };
        results.push(rec); console.log(`RESULT ${JSON.stringify(rec)}`);
        if (box) {
          box === 'sent' ? daily.sent++ : daily.drafts++;
          writeFileSync(DAILY, JSON.stringify(daily));
          ledger.contacted.push({ company: it.company, site: it.site, to: it.to, date: today, status: box });
          saveLedger(ledger);
          markInPlans({ site: it.site, to: it.to, status: box, date: today });
        }
        await wait(4, 9);
      }
    }
    for (const [i, it] of (RECONCILE ? [] : willDo).entries()) {
      if (ABORT || left() <= 0) break;
      const mode = modes[i];
      const r = await composeOne(n, it, mode);
      const rec = { company: it.company, site: it.site, to: it.to, kind: it.kind || '', sourcePage: it.sourcePage || '', subject: it.subject, mode, ...r, at: new Date().toISOString() };
      results.push(rec);
      console.log(`RESULT ${JSON.stringify(rec)}`);
      if (r.status === 'sent' || r.status === 'draft') {
        r.status === 'sent' ? daily.sent++ : daily.drafts++;
        mkdirSync(DIR, { recursive: true });
        writeFileSync(DAILY, JSON.stringify(daily));
        ledger.contacted.push({ company: it.company, site: it.site, to: it.to, date: today, status: r.status });
        saveLedger(ledger);
        markInPlans({ site: it.site, to: it.to, status: r.status, date: today });   // the city plan shows it until it renews (90 days)
      }
      if (ABORT) break;
      if (i + 1 < willDo.length && left() > 0) await between();
    }
  }
} finally {
  mkdirSync(DIR, { recursive: true });
  let prev = []; try { prev = JSON.parse(readFileSync(RESULT, 'utf8')); } catch {}
  writeFileSync(RESULT, JSON.stringify([...prev, ...results], null, 2));
  const pending = results.filter((r) => r.status === 'failed').length;
  if (!ABORT && !pending) { try { unlinkSync(QUEUE); } catch {} }   // the queue holds the e-mail texts — not kept once done
  await page.close().catch(() => {});      // its own tab only
  await browser.close().catch(() => {});   // connectOverCDP → detaches CDP only; the automation Chrome keeps running
  const s = results.filter((r) => r.status === 'sent').length, d = results.filter((r) => r.status === 'draft').length;
  console.error(`✔ WEB-LOCAL-DONE sent=${s} drafts=${d} failed=${pending} skipped=${results.filter((r) => r.status === 'skipped').length} · today ${daily.sent + daily.drafts}/${MAX_DAY} → ${RESULT}`);
}
process.exit(process.exitCode ?? 0);
