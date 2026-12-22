#!/usr/bin/env node
// web-local-plan.mjs — the Web local research PLAN as a TEMPORARY per-city file (skill `source-web-local`, owner order
// 2026-12-21: "esa consulta debe quedar como un archivo temporal que según la ciudad del usuario se cree"). Nothing about
// the place, the area or the sectors lives in the repo; it works for ANY user, like a web research on demand. The city is
// taken, in this order (owner 2026-12-21): (1) the city the user ASKS for in the chat (`--city … --source request`);
// (2) the querying user's NotebookLM RAG, read by the LM (`--city … --source rag`); (3) that user's generated (gitignored)
// data/cv/base/gary-context.md → `Ubicación`; (4) the user's temporary CV data/cv/base/cv-data.json → `location`.
// Sectors + area keywords are the LM's reasoning, written INTO the plan. 0 tokens, no network.
//
//   node engines/web-local-plan.mjs [--city "<city>" --country "<country>"] [--lang es|en|pt] [--titles "a|b"]   # create / load
//   node engines/web-local-plan.mjs --sectors "<s1>|<s2>…" --area-keywords "<k1>|<k2>…"   # LM fills → queries (re)built
//   node engines/web-local-plan.mjs --next [N]                 # next N pending queries (default 5)
//   node engines/web-local-plan.mjs --done "<query>" [--yield N]
//   node engines/web-local-plan.mjs --add-employers <file.json>   # [{ name, site, sector, fit }] (dedup by domain)
//   node engines/web-local-plan.mjs --contacts output/web-local/contacts-<date>.json   # web-contacts result → employer.contact
//   node engines/web-local-plan.mjs --skip "<domain>|<domain>" --reason "<why>"   # the LM's judgment (sales-only address, form-only,
//        open role → CANAL Web, no area fit…) — not re-examined for 90 days (owner 2026-12-21: a rerun never repeats)
//   node engines/web-local-plan.mjs --targets                  # employers without a contact yet → output/web-local/targets.json
//   node engines/web-local-plan.mjs --reset                    # drop this city's plan and start over
// File: output/web-local/plan-<city-slug>.json (gitignored). A different city → a different plan file; the old one is
// left alone (the user may move back). The plan is a cache, not a hunt store — rows/metrics go to data/*.md as usual.
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registrableDomain, urlSafety } from './web-companies.mjs';
import { DIR, RECONTACT_DAYS, daysSince } from './web-local-ledger.mjs';

const CONTEXT = 'data/cv/base/gary-context.md';
const CV_DATA = 'data/cv/base/cv-data.json';
export const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

// "- Ubicación: <city>, <country>" (template line `Ubicación: {{CITY}}`) → { city, country }. Placeholder → empty.
export function placeFromContext(text) {
  const m = String(text || '').match(/^\s*-\s*Ubicaci[oó]n\s*:\s*(.+)$/im);
  if (!m || /\{\{|pendiente/i.test(m[1])) return { city: '', country: '' };
  const [city, ...rest] = m[1].split(/[,·|]/).map((s) => s.trim()).filter(Boolean);
  return { city: city || '', country: rest.join(', ') };
}

// Generic search SHAPES per language — no place, no sector, no candidate data. {city} / {sector} / {area} are filled
// from the plan at run time; the LM may add its own queries with --done/--add-query.
const SHAPES = {
  es: ['empresas de {sector} en {city}', 'directorio empresas {sector} {city}', 'mejores empresas para trabajar {city} {sector}',
    '"trabaja con nosotros" {sector} {city}', '"hoja de vida" {area} {city} empresa', 'clúster {sector} {city} empresas miembros'],
  pt: ['empresas de {sector} em {city}', 'diretório empresas {sector} {city}', 'melhores empresas para trabalhar {city} {sector}',
    '"trabalhe conosco" {sector} {city}', '"envie seu currículo" {area} {city}', 'polo {sector} {city} empresas associadas'],
  en: ['{sector} companies in {city}', '{sector} companies directory {city}', 'best companies to work for {city} {sector}',
    '"work with us" {sector} {city}', '"send your cv" {area} {city}', '{sector} cluster {city} member companies'],
};
export function buildQueries(plan) {
  const out = [];
  const langs = plan.lang.filter((l) => SHAPES[l]);
  const area = plan.area.keywords[0] || plan.titles[0] || '';
  for (const lang of langs) for (const sector of plan.sectors) for (const shape of SHAPES[lang]) {
    const q = shape.replace('{city}', plan.city).replace('{sector}', sector).replace('{area}', area).replace(/\s+/g, ' ').trim();
    if (!out.some((x) => x.q === q)) out.push({ q, lang, sector, status: 'todo' });
  }
  return out;
}

// cv-data.json → the first `location` ("<city>, <country>") that isn't a template placeholder.
export function placeFromCv(json) {
  try {
    const loc = String(JSON.parse(json)?.basics?.location ?? JSON.parse(json)?.location ?? (String(json).match(/"location"\s*:\s*"([^"]+)"/) || [])[1] ?? '');
    if (!loc || /\{\{/.test(loc)) return { city: '', country: '' };
    const [city, ...rest] = loc.split(/[,·|]/).map((x) => x.trim()).filter(Boolean);
    return { city: city || '', country: rest.join(', ') };
  } catch { return { city: '', country: '' }; }
}
const readOr = (f) => { try { return existsSync(f) ? readFileSync(f, 'utf8') : ''; } catch { return ''; } };
// Precedence: explicit --city (request / rag) › gary-context.md › cv-data.json. → { city, country, source }
export function resolvePlace({ city = '', country = '', source = '' } = {}, ctx = readOr(CONTEXT), cv = readOr(CV_DATA)) {
  if (city) return { city, country, source: source || 'request' };
  const a = placeFromContext(ctx); if (a.city) return { ...a, source: 'gary-context' };
  const b = placeFromCv(cv); if (b.city) return { ...b, source: 'cv' };
  return { city: '', country: '', source: '' };
}

export function planFile(city) { return path.join(DIR, `plan-${slug(city)}.json`); }

async function main() {
  const argv = process.argv.slice(2);
  const has = (k) => argv.includes(k);
  const val = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const list = (k) => val(k).split('|').map((s) => s.trim()).filter(Boolean);
  const r = resolvePlace({ city: val('--city'), country: val('--country'), source: val('--source') });
  const { city, source } = r; const country = r.country || val('--country');   // context gave only the city → the LM's country
  if (!city) { console.error('⏸ WEB-LOCAL-CITY-NEEDED: no city asked for, none passed from the RAG, none in gary-context.md (Ubicación) or the CV (cv-data.json location). Read it from the user\'s NotebookLM (or ASK once and persist it there), then pass --city/--country --source rag.'); process.exit(6); }
  const file = planFile(city);
  if (has('--reset') && existsSync(file)) unlinkSync(file);
  let plan;
  try { plan = JSON.parse(readFileSync(file, 'utf8')); }
  catch {
    plan = { city, country, source, created: new Date().toISOString(), lang: list('--lang').length ? list('--lang') : ['en'], titles: list('--titles'),
      area: { keywords: [] }, sectors: [], queries: [], employers: [] };
  }
  if (country && !plan.country) plan.country = country;
  if (list('--lang').length) plan.lang = list('--lang');
  if (list('--titles').length) plan.titles = list('--titles');
  let rebuild = false;
  if (list('--sectors').length) { plan.sectors = [...new Set([...plan.sectors, ...list('--sectors')])]; rebuild = true; }
  if (list('--area-keywords').length) { plan.area.keywords = list('--area-keywords'); rebuild = true; }
  if (has('--lang')) rebuild = true;
  if (rebuild) {
    const done = new Map(plan.queries.filter((q) => q.status === 'done').map((q) => [q.q, q]));
    plan.queries = [...plan.queries.filter((q) => q.status === 'done' || q.custom), ...buildQueries(plan).filter((q) => !done.has(q.q))];
  }
  if (has('--add-query')) { const q = val('--add-query'); if (q && !plan.queries.some((x) => x.q === q)) plan.queries.push({ q, status: 'todo', custom: true }); }
  if (has('--done')) {
    const q = val('--done'); const row = plan.queries.find((x) => x.q === q) || (plan.queries.push({ q, custom: true }), plan.queries.at(-1));
    Object.assign(row, { status: 'done', at: new Date().toISOString(), yield: Number(val('--yield', '0')) || 0 });
  }
  if (has('--add-employers')) {
    const rows = JSON.parse(readFileSync(val('--add-employers'), 'utf8'));
    const known = new Set(plan.employers.map((e) => registrableDomain(hostOf(e.site))));
    let added = 0;
    for (const e of rows) {
      const d = registrableDomain(hostOf(e.site));
      if (!e.site || !urlSafety(e.site).ok || !d || known.has(d)) continue;
      known.add(d); plan.employers.push({ name: e.name || d, site: e.site, sector: e.sector || '', fit: e.fit || '', added: new Date().toLocaleDateString('sv') }); added++;
    }
    console.error(`employers: +${added} (total ${plan.employers.length})`);
  }
  if (has('--contacts')) {
    const r = JSON.parse(readFileSync(val('--contacts'), 'utf8'));
    const by = new Map((r.results || []).map((x) => [registrableDomain(hostOf(x.site)), x]));
    for (const e of plan.employers) {
      const x = by.get(registrableDomain(hostOf(e.site)));
      if (x && !x.error) { e.contact = x.best ? `${x.best.email} (${x.best.kind})` : 'none'; e.contactChecked = new Date().toLocaleDateString('sv'); }   // 'none' = no published contact → re-checked after 90 days
    }
  }
  if (has('--skip')) {
    const doms = list('--skip').map((x) => registrableDomain(x.replace(/^https?:\/\//, '').split('/')[0]));
    for (const e of plan.employers) if (doms.includes(registrableDomain(hostOf(e.site)))) e.skip = { date: new Date().toLocaleDateString('sv'), reason: val('--reason', 'LM judgment') };
  }
  plan.updated = new Date().toISOString();
  mkdirSync(DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(plan, null, 2));
  if (has('--targets')) {
    // Skip employers contacted < 90 days ago (owner 2026-12-21) and those already checked with no published contact
    // (re-checked after the same 90 days — a site may publish one later).
    const recent = (d) => daysSince(d) < RECONTACT_DAYS;
    const fresh = (e) => !(e.contacted && recent(e.contacted.date)) && !(e.contact === 'none' && recent(e.contactChecked)) && !(e.skip && recent(e.skip.date));
    const t = plan.employers.filter(fresh).map(({ name, site, sector }) => ({ name, site, sector }));
    writeFileSync(path.join(DIR, 'targets.json'), JSON.stringify(t, null, 2));
    console.error(`targets: ${t.length} → ${path.join(DIR, 'targets.json')}`);
  }
  const n = Number(val('--next', '5')) || 5;
  const pending = plan.queries.filter((q) => q.status !== 'done');
  console.log(JSON.stringify({
    file, city: plan.city, country: plan.country, source, lang: plan.lang, sectors: plan.sectors, areaKeywords: plan.area.keywords,
    queries: { done: plan.queries.length - pending.length, pending: pending.length }, employers: plan.employers.length,
    skipped: plan.employers.filter((e) => e.skip && daysSince(e.skip.date) < RECONTACT_DAYS).length,
    contacted: { inWindow: plan.employers.filter((e) => e.contacted && daysSince(e.contacted.date) < RECONTACT_DAYS).length, renewable: plan.employers.filter((e) => e.contacted && daysSince(e.contacted.date) >= RECONTACT_DAYS).length, windowDays: RECONTACT_DAYS },
    ...(has('--next') || rebuild ? { next: pending.slice(0, n).map((q) => q.q) } : {}),
    ...(!plan.sectors.length ? { todo: 'LM: reason which sectors hire the candidate\'s area in this city + the area keywords, then --sectors/--area-keywords' } : {}),
  }, null, 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
