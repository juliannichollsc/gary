#!/usr/bin/env node
// triage-pack.mjs — a COMPACT triage input for the LM (0 tokens, offline). Optimization judge 2026-12-22: the LM read whole
// engine outputs to triage one channel — reader-<date>.json 1.29 MB of which 1.12 MB were offers the reader had ALREADY
// discarded (`mapped`), himalayas-jobs.json 1.2 MB (194 full JDs, 125 flagged stale by the engine), dice-recs-jobs.json
// 2.6 MB (cumulative since November). Several read calls per channel, ~40–60 % of the triage tokens.
// The pack keeps EXACTLY the offers the LM must judge, with what the gates need, and points at the full JD:
//   · drops what the ENGINE already decided (deterministic gates the LM never re-checks): `stale: true`, the reader's
//     `mapped` (discarded) list, LinkedIn outcomes skipped / rejected / seen before / pending (read on its next run);
//   · drops offers already in data/offers-master.md (same URL key as merge-offers) — they were triaged before;
//   · drops rows of cumulative files mapped BEFORE --since (default today: earlier days were triaged in their own hunt);
//   · per offer: title, company, place, modality, posted, apply mode, salary, the engine's note, and `req` = the
//     requirements part of the JD (≤ --chars, default 1500) passed through the integrity gate (posting-guard: hidden
//     text / invisible characters / instruction-shaped lines removed — `guard` says so when it is not clean);
//   · `jd: "<file>#<index>"` = where the full description is, for a borderline offer (read only that one).
// Quality is unchanged: the same offers reach the same LM gates; only already-decided rows and bulk text are left out.
//   node engines/triage-pack.mjs --in <engine output.json> [--out <file>] [--since YYYY-MM-DD | all] [--chars 1500]
//   → prints one summary line; writes output/triage/<name>-pack.json (or --out)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { urlKey } from './merge-offers.mjs';
import { guardPosting } from './posting-guard.mjs';

const argv = process.argv.slice(2);
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
const MAP = process.env.GARY_OFFERS_FILE || 'data/offers-master.md';

// The list to triage inside an engine output (reader: survivors only — `mapped` was discarded by its gates).
export function offersOf(doc) {
  if (Array.isArray(doc)) return { list: doc, key: '' };
  if (Array.isArray(doc?.survivors)) return { list: doc.survivors, key: 'survivors' };
  for (const k of ['jobs', 'cards', 'offers', 'results']) if (Array.isArray(doc?.[k])) return { list: doc[k], key: k };
  const k = Object.keys(doc || {}).filter((x) => Array.isArray(doc[x])).sort((a, b) => doc[b].length - doc[a].length)[0];
  return { list: k ? doc[k] : [], key: k || '' };
}

// Outcomes the engine already gated (deterministic, 0 tokens) — never sent to the LM again.
// `pending:` = LinkedIn deferred it to its next run (views budget) — it is read then, not triaged now.
const DECIDED = /^(skipped|rejected|seen before|closed|gone|duplicate|dup\b|pending\b)/i;
export function decided(o) {
  if (o?.stale === true || o?.gone === true) return 'stale';
  if (typeof o?.outcome === 'string' && DECIDED.test(o.outcome)) return 'engine-gated';
  return '';
}

// The requirements part of a JD (where the must-haves are), else its beginning.
const REQ = /(requirements?|requisitos|qualifications?|what you('ll)? (need|bring)|must[- ]haves?|you have|you bring|skills|experience|perfil|lo que buscamos|buscamos|responsabilidades|responsibilities)\s*[:\n]/i;
export function reqExcerpt(text, chars = 1500) {
  const t = String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length <= chars) return t;
  const m = REQ.exec(t);
  const from = m && m.index > chars / 3 ? m.index : 0;
  return t.slice(from, from + chars).trim() + ' …';
}

// Some feeds carry no title (Himalayas cards, live 2026-12-23) → the job slug of its URL, humanized.
export const titleFromUrl = (u) => { try { const seg = new URL(u).pathname.split('/').filter(Boolean).pop() || ''; const t = seg.replace(/[-_]+[a-f0-9]{6,}$/i, '').replace(/[-_]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : undefined; } catch { return undefined; } };
const pick = (o, ...ks) => { for (const k of ks) if (o?.[k] != null && o[k] !== '') return o[k]; return undefined; };
export function packOne(o, i, file, chars) {
  const desc = pick(o, 'description', 'jd', 'text', 'snippet', 'card') ?? '';
  const g = desc ? guardPosting(String(desc), { html: /<[a-z!/][^>]*>/i.test(String(desc)) }) : null;
  const row = {
    i, url: pick(o, 'url', 'link'), title: pick(o, 'title', 'role') ?? titleFromUrl(pick(o, 'url', 'link')), company: pick(o, 'company'),
    place: pick(o, 'location', 'where', 'countries'), mode: pick(o, 'mode', 'workplace', 'commitment'),
    posted: pick(o, 'postedDays', 'posted', 'emailDate'), apply: pick(o, 'easy', 'indeedApply', 'quickApply', 'applyType', 'apply'),
    salary: pick(o, 'salary'), note: pick(o, 'note', 'outcome', 'match'),
    req: g ? reqExcerpt(g.text, chars) : '', jd: `${file}#${i}`,
  };
  if (g && g.verdict !== 'clean') row.guard = `${g.verdict}: ${g.summary || ''}`.trim();
  for (const k of Object.keys(row)) if (row[k] === undefined || row[k] === '') delete row[k];
  return row;
}

export function pack(doc, { file = '', known = new Set(), since = '', chars = 1500 } = {}) {
  const { list, key } = offersOf(doc);
  const out = [], dropped = { decided: 0, inMap: 0, older: 0, noUrl: 0 };
  list.forEach((o, i) => {
    if (!o || typeof o !== 'object') return;
    if (decided(o)) { dropped.decided++; return; }
    const u = pick(o, 'url', 'link');
    if (!u) { dropped.noUrl++; return; }
    if (known.has(urlKey(u))) { dropped.inMap++; return; }
    const m = typeof o.mapped === 'string' ? o.mapped.slice(0, 10) : '';
    if (since && m && m < since) { dropped.older++; return; }
    out.push(packOne(o, i, key ? `${file}:${key}` : file, chars));
  });
  return { total: list.length, kept: out.length, dropped, offers: out };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const IN = arg('--in');
  if (!IN || !existsSync(IN)) { console.error('usage: triage-pack.mjs --in <engine output.json> [--out file] [--since YYYY-MM-DD|all] [--chars 1500]'); process.exit(1); }
  const since = arg('--since', new Date().toLocaleDateString('sv'));
  const known = new Set();
  try { for (const m of readFileSync(MAP, 'utf8').matchAll(/https?:\/\/[^\s)>\]]+/g)) known.add(urlKey(m[0])); } catch { /* no map yet */ }
  const res = pack(JSON.parse(readFileSync(IN, 'utf8')), { file: IN, known, since: since === 'all' ? '' : since, chars: Math.max(300, parseInt(arg('--chars', '1500'), 10) || 1500) });
  const OUT = arg('--out', path.join('output/triage', `${path.basename(IN, '.json')}-pack.json`));
  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ from: IN, packedAt: new Date().toISOString(), since: since === 'all' ? null : since, ...res }, null, 1));
  const d = res.dropped;
  console.log(`triage-pack: ${res.kept}/${res.total} to triage → ${OUT} (dropped: ${d.decided} already gated by the engine · ${d.inMap} already in the offers map · ${d.older} mapped before ${since}${d.noUrl ? ` · ${d.noUrl} without URL` : ''})`);
}
