#!/usr/bin/env node
// GARY — Web local helper (skill `source-web-local`). 0 tokens, NO browser, NO account: it reads an employer's OFFICIAL
// site as text (same safe GET as the Web channel: https only, public host, robots.txt honored, HTML only, 2 MB cap) and
// returns the recruiting contact the EMPLOYER PUBLISHES — the address on its "trabaja con nosotros" / careers / contact
// page. It never guesses an address (no `nombre.apellido@` patterns), never reads LinkedIn or people-search sites, and
// drops privacy / legal / billing / sales addresses (a CV sent to `habeasdata@` or `ventas@` is spam, not an application).
//
//   node engines/web-contacts.mjs --sites "https://acme.example|https://beta.example" [--area "<area keywords from the plan>"] [--skip-contacted]
//   node engines/web-contacts.mjs --file output/web-local/targets.json [--area …] [--skip-contacted] [--max 25]
//        targets file = [{ "name": "Acme", "site": "https://acme.example", "sector": "…", "pages"?: ["<careers/vacancy page found>"] }, …]  or one URL per line
//   node engines/web-contacts.mjs --from-cache [--tier city] [--max 25] [--skip-contacted]
//        employers of the Web channel map (output/web-research/companies.json, `--discover --city`) that have an official site
//
// Output (stdout + output/web-local/contacts-<date>.json): per employer { name, site, best: { email, kind, page, context },
// all[], pagesRead, error? }. kind = hr (recruiting address) · area (address of the user's own area, from --area) ·
// hr-person (a named person the page presents as the recruiting contact) · general (info@/contacto@ — last resort).
// `--skip-contacted` drops employers already in `## CANAL Web local` / output/web-local/contacted.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeGetHtml, urlSafety, careerLinks, htmlToText, registrableDomain } from './web-companies.mjs';
import { contactedSets, alreadyContacted, isFreeMail, DIR } from './web-local-ledger.mjs';

const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

// ── Address extraction ────────────────────────────────────────────────────────────────────────────────────────────
const EMAIL = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}/gi;
// Cloudflare "email protection": <a data-cfemail="hex"> / /cdn-cgi/l/email-protection#hex — first byte is the XOR key.
export function cfDecode(hex) {
  try {
    const k = parseInt(hex.slice(0, 2), 16); let s = '';
    for (let i = 2; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ k);
    return s;
  } catch { return ''; }
}
// "rrhh [at] example [dot] com" / "rrhh(arroba)example.com" → rrhh@example.com
export function deobfuscate(text) {
  return String(text)
    .replace(/\s*(?:\[|\(|\{)\s*(?:at|arroba)\s*(?:\]|\)|\})\s*/gi, '@')
    .replace(/\s+arroba\s+/gi, '@')
    .replace(/\s*(?:\[|\(|\{)\s*(?:dot|punto)\s*(?:\]|\)|\})\s*/gi, '.');
}
const JUNK = /\.(png|jpe?g|gif|svg|webp|css|js)$|@(example|sentry|wixpress|domain|email|correo)\.|^(no-?reply|donotreply|mailer-daemon|postmaster)@|@\d+x\./i;

export function extractEmails(html) {
  const found = new Map(); // email → raw index in text (for context)
  const text = deobfuscate(htmlToText(html));
  const add = (e) => { e = e.toLowerCase().trim().replace(/^mailto:/, '').replace(/[.,;:]+$/, '').trim(); if (!JUNK.test(e) && !found.has(e)) found.set(e, true); };
  for (const m of String(html).matchAll(/href=["']mailto:([^"'?]+)/gi)) { try { add(decodeURIComponent(m[1])); } catch { add(m[1]); } }
  for (const m of String(html).matchAll(/data-cfemail=["']([0-9a-f]+)["']|email-protection#([0-9a-f]+)/gi)) add(cfDecode(m[1] || m[2]));
  for (const m of text.matchAll(EMAIL)) add(m[0]);
  return { emails: [...found.keys()].filter((e) => /^[^@]+@[^@]+\.[a-z]{2,}$/i.test(e)), text };
}

// ── Classification ────────────────────────────────────────────────────────────────────────────────────────────────
const HR_LOCAL = /rrhh|^rh[._-]?|talento|talent|selecci?on|recluta|recruit|hojas?[._-]?de[._-]?vida|^hv[._-]?|^cv[._-]?|curriculum|empleo|jobs?|careers?|carreras|trabaj|vacante|people|personas|gestion[._-]?humana|humanos|^hr[._-]?|hiring|postula/i;
const HR_CONTEXT = /trabaja con nosotros|trabaje con nosotros|hoja de vida|hojas de vida|curr[ií]cul|env[ií]a(nos)? tu (cv|hoja|perfil)|vacantes?|recursos humanos|talento humano|gesti[oó]n humana|selecci[oó]n de personal|work with us|join (us|our team)|careers|send (us )?your (cv|resume)|recruit/i;
const GENERAL_LOCAL = /^(info|informacion|contacto|contact|contactenos|hola|hello|hi|admin|administracion|gerencia|office|oficina|mail|correo)[._-]?\d*@/i;
// Never a CV recipient: privacy / legal / billing / purchasing / sales / support / complaints.
const NOT_FOR_CV = /datos|privacidad|privacy|habeas|legal|juridic|notificacion|facturaci|factura|billing|invoice|pqr|reclamo|queja|compras|proveedor|purchas|ventas|sales|comercial|soporte|support|servicio(al)?cliente|clientes|prensa|press|marketing|webmaster|abuse|security|seguridad|tesoreria|cartera|contabilidad|accounting/i;
const PERSONAL_LOCAL = /^[a-z]{2,}[._][a-z]{2,}[0-9]*@|^[a-z][a-z]{3,}[0-9]{0,2}@(?![a-z]+\.(?:gov|gob))/i;

function contextOf(text, email, span = 160) {
  const i = text.toLowerCase().indexOf(email);
  return i < 0 ? '' : text.slice(Math.max(0, i - span), i + email.length + span).replace(/\s+/g, ' ').trim();
}

// → { kind, rank } or null (dropped). Lower rank = better.
export function classifyEmail(email, { siteDomain, context = '', pageIsCareers = false, areaRe = null }) {
  const local = email.split('@')[0];
  const domain = registrableDomain(email.split('@')[1] || '');
  if (NOT_FOR_CV.test(local)) return null;
  const onDomain = domain === siteDomain;
  const free = isFreeMail(domain);
  if (!onDomain && !free) return null;                       // another company's address (agency, web designer…)
  const hrCtx = HR_CONTEXT.test(context) || pageIsCareers;
  // Area keywords match whole TOKENS of the local part (2026-12-21: `ti` matched inside `santiago@` → a person's address
  // was taken for an area mailbox). Short keywords (≤3 chars) must be the entire token; longer ones may prefix it.
  const area = areaRe && local.split(/[._+-]+/).some((t) => areaRe.test(t));
  if (HR_LOCAL.test(local)) return { kind: 'hr', rank: onDomain ? 0 : 3 };
  if (area && onDomain) return { kind: 'area', rank: 1 };
  if (GENERAL_LOCAL.test(email)) return onDomain ? { kind: 'general', rank: hrCtx ? 4 : 6 } : null;
  if (hrCtx) return { kind: PERSONAL_LOCAL.test(email) ? 'hr-person' : 'hr', rank: onDomain ? 2 : 5 };
  return null;                                               // a person's address with no recruiting context → never used
}

// --area "a|bc|tecnologia" → token matcher: ^(?:bc$|a$|tecnologia) — short keywords exact, longer ones as a prefix.
export function areaRegex(area) {
  const kws = String(area || '').split('|').map((x) => x.trim().toLowerCase().replace(/[.*+?^${}()[\]\\]/g, '\\$&')).filter(Boolean);
  return kws.length ? new RegExp(`^(?:${kws.map((k) => (k.length <= 3 ? `${k}$` : k)).join('|')})`, 'i') : null;
}
const CONTACT_WORDS = /contact|contacto|cont[aá]ct[ae]nos|contactenos|escr[ií]benos|hablemos|ubicaci[oó]n|sedes/i;
function contactLinks(html, page, max = 2) {
  const site = registrableDomain(hostOf(page)); const out = new Set();
  for (const m of String(html).matchAll(/<a\b[^>]*?href=["']([^"'#\s]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    let u; try { u = new URL(m[1], page); } catch { continue; }
    if (u.href === page || !urlSafety(u.href).ok || registrableDomain(u.hostname) !== site) continue;
    if (CONTACT_WORDS.test(u.pathname) || CONTACT_WORDS.test(htmlToText(m[2]))) out.add(u.href.split('#')[0]);
    if (out.size >= max) break;
  }
  return [...out];
}
const CAREERS_PAGE = /careers?|carreras?|trabaj|empleo|vacante|talento|jobs?|join|hoja-?de-?vida/i;

// `extra` = pages the LM already found for this employer (its careers / vacancy page from a search result — 2026-12-22:
// the recruiting address often lives only there, not linked from the home page). Same registrable domain only.
export async function contactsOf(site, { areaRe = null, maxPages = 5, get = safeGetHtml, extra = [] } = {}) {
  const home = new URL(site).origin + '/';
  const siteDomain = registrableDomain(hostOf(home));
  const res = { site: home, best: null, all: [], pagesRead: [] };
  const pages = [home, ...extra.filter((u) => urlSafety(u).ok && registrableDomain(hostOf(u)) === registrableDomain(hostOf(home)))]; const seen = new Set();
  const found = new Map();
  for (let i = 0; i < pages.length && res.pagesRead.length < maxPages; i++) {
    const page = pages[i]; if (seen.has(page)) continue; seen.add(page);
    let html;
    try { html = await get(page); } catch (e) { if (i === 0) { res.error = String(e.message || e).slice(0, 160); return res; } continue; }
    res.pagesRead.push(page);
    if (i === 0) for (const l of [...careerLinks(html, page, 3), ...contactLinks(html, page, 2)].filter((x) => !pages.includes(x))) if (hostOf(l) && !seen.has(l) && registrableDomain(hostOf(l)) === siteDomain) pages.push(l);
    const { emails, text } = extractEmails(html);
    const pageIsCareers = CAREERS_PAGE.test(new URL(page).pathname);
    for (const email of emails) {
      const context = contextOf(text, email);
      const c = classifyEmail(email, { siteDomain, context, pageIsCareers, areaRe });
      if (!c) continue;
      const prev = found.get(email);
      if (!prev || c.rank < prev.rank) found.set(email, { email, ...c, page, context: context.slice(0, 220) });
    }
    if (i + 1 < pages.length) await sleep(jitter(1200, 2600));   // one page at a time per employer site, jittered
  }
  res.all = [...found.values()].sort((a, b) => a.rank - b.rank);
  res.best = res.all[0] || null;
  return res;
}

// ── CLI ───────────────────────────────────────────────────────────────────────────────────────────────────────────
function targetsFromArgs(val, flag) {
  const out = [];
  for (const u of val('--sites', '').split('|').map((s) => s.trim()).filter(Boolean)) out.push({ site: u });
  const file = val('--file', '');
  if (file) {
    const raw = readFileSync(file, 'utf8');
    try { for (const t of JSON.parse(raw)) out.push(typeof t === 'string' ? { site: t } : t); }
    catch { for (const l of raw.split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'))) out.push({ site: l }); }
  }
  if (flag('--from-cache')) {
    const tier = val('--tier', '');
    try {
      const cache = JSON.parse(readFileSync('output/web-research/companies.json', 'utf8'));
      for (const c of Object.values(cache.companies || {})) {
        if (!c.home || c.skip || (tier && c.tier !== tier)) continue;
        out.push({ name: c.name, site: c.home, sector: c.sector, tier: c.tier });
      }
    } catch { console.error('--from-cache: output/web-research/companies.json not found — run web-companies.mjs --discover first'); }
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (k) => argv.includes(k);
  const val = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const max = Number(val('--max', '25')) || 25;
  const area = val('--area', '');
  const areaRe = areaRegex(area);
  let targets = targetsFromArgs(val, flag).filter((t) => t.site && urlSafety(t.site).ok);
  const byDomain = new Map();
  for (const t of targets) { const d = registrableDomain(hostOf(t.site)); if (d && !byDomain.has(d)) byDomain.set(d, t); }
  targets = [...byDomain.values()];
  const skipped = [];
  if (flag('--skip-contacted')) {
    const sets = contactedSets();
    targets = targets.filter((t) => { const why = alreadyContacted(sets, { site: t.site }); if (why) skipped.push({ site: t.site, why }); return !why; });
  }
  targets = targets.slice(0, max);
  if (!targets.length) { console.error('no targets: pass --sites, --file or --from-cache'); process.exit(2); }

  const { acquireSiteLock } = await import('./_site-lock.mjs');
  await acquireSiteLock('web-contacts', { http: true });   // HTTP only (no browser) — one run at a time

  const results = [];
  for (const [i, t] of targets.entries()) {
    const r = await contactsOf(t.site, { areaRe, extra: Array.isArray(t.pages) ? t.pages : [] });
    results.push({ ...(t.name ? { name: t.name } : {}), ...(t.sector ? { sector: t.sector } : {}), ...r });
    console.error(`[${i + 1}/${targets.length}] ${hostOf(t.site)} → ${r.best ? `${r.best.email} (${r.best.kind})` : r.error ? `error: ${r.error}` : 'no published recruiting contact'}`);
    if (i + 1 < targets.length) await sleep(jitter(1500, 3500));
  }
  const report = {
    date: new Date().toISOString(), withContact: results.filter((r) => r.best).length, total: results.length,
    results, skipped,
  };
  mkdirSync(DIR, { recursive: true });
  const out = path.join(DIR, `contacts-${new Date().toLocaleDateString('sv')}.json`);
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, results: results.map((r) => ({ name: r.name, site: r.site, best: r.best, others: r.all.slice(1, 3).map((a) => `${a.email} (${a.kind})`), error: r.error })) }, null, 1));
  console.error(`✔ WEB-CONTACTS-DONE ${report.withContact}/${report.total} with a published contact → ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
