#!/usr/bin/env node
// known-questions.mjs — the screening questions apply forms ALREADY asked (0 tokens, offline). Optimization judge
// 2026-12-22: every unknown question costs a round trip (engine pauses → LM asks the RAG / the user → --resume on the
// same tab), and the same questions come back offer after offer ("years of experience with React", "notice period",
// "salary expectation"…). Before an apply batch the LM runs this, answers the recurring ones from the user's RAG in ONE
// query, and passes a PER-RUN answers file on the FIRST run (`indeed-apply --answers`, `computrabajo-apply --answers`,
// `apply-from-linkedin --answers`) — those questions are then filled without a pause. Nothing else changes: a value of
// the wrong shape is still refused by field-types.mjs (→ the same pause as before), human-verification questions are
// never answered by GARY, the answers file is deleted after the run (no candidate data on disk), and only what the RAG
// actually says is answered (anything else stays out of the file → asked as today).
// Sources (labels only — never answers): output/apply-pending-fields.json (cumulative, every engine via recordUnknowns),
// output/indeed-pending.json, output/computrabajo-pending.json. Catalog → output/known-questions.json.
//   node engines/known-questions.mjs [--top 25] [--site indeed|computrabajo|linkedin] [--min 2]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const argv = process.argv.slice(2);
const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d; };
const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

export const norm = (l) => String(l || '').replace(/[*✱]/g, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[?:.]+$/, '');
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A regex the engines' `--answers` accept ({ re, value }): the label's core, whitespace-tolerant, case-insensitive.
export const reFor = (label) => escRe(norm(label)).replace(/\\? /g, '\\s+').slice(0, 160);
const HUMAN = /(prove you('| a)re (a )?human|are you a (bot|robot)|type the word|captcha|no soy un robot)/i;
const siteOf = (url = '') => (/indeed\./.test(url) ? 'indeed' : /computrabajo\./.test(url) ? 'computrabajo' : /linkedin\./.test(url) ? 'linkedin' : 'other');

export function collect({ apf, indeed, ct }) {
  const cat = new Map();
  const add = (label, { site, policy, type, options, when }) => {
    const k = norm(label);
    // not a question: a file-upload control's file name (the CV already attached) or the paused-step placeholder
    if (!k || k.length < 3 || HUMAN.test(k) || k.startsWith('(paso') || /\.(pdf|docx?|rtf|odt|txt)$/i.test(k)) return;
    const e = cat.get(k) || { label: String(label).replace(/\s+/g, ' ').trim(), re: reFor(label), count: 0, sites: [], policy: policy || '', type: type || '', options: [], lastSeen: '' };
    e.count++;
    if (site && !e.sites.includes(site)) e.sites.push(site);
    if (options?.length) e.options = [...new Set([...e.options, ...options.map(String)])].slice(0, 20);
    if (type && !e.type) e.type = type;
    if (when && when > e.lastSeen) e.lastSeen = when;
    cat.set(k, e);
  };
  for (const p of apf?.pending || []) for (const f of p.fields || []) add(f.label, { site: siteOf(p.url), policy: f.policy, when: p.when });
  for (const p of Object.values(indeed || {})) for (const q of p?.questions || []) add(q.label, { site: 'indeed', policy: q.policy || q.why, type: q.type, options: q.options, when: p.at });
  for (const q of ct?.questions || []) add(q.label, { site: 'computrabajo', policy: q.why, type: q.type, options: q.options, when: ct.at });
  return [...cat.values()].sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const all = collect({ apf: read('output/apply-pending-fields.json'), indeed: read('output/indeed-pending.json'), ct: read('output/computrabajo-pending.json') });
  mkdirSync('output', { recursive: true });
  writeFileSync('output/known-questions.json', JSON.stringify({ updated: new Date().toISOString(), count: all.length, questions: all }, null, 1));
  const site = arg('--site', ''), min = parseInt(arg('--min', '2'), 10) || 1, top = parseInt(arg('--top', '25'), 10) || 25;
  const list = all.filter((q) => (!site || q.sites.includes(site)) && q.count >= min).slice(0, top);
  console.log(`known-questions: ${all.length} distinct questions seen → output/known-questions.json · top ${list.length}${site ? ` for ${site}` : ''} (asked ≥${min}×):`);
  for (const q of list) console.log(`  ${String(q.count).padStart(3)}× ${q.label.slice(0, 110)}${q.options.length ? `  [${q.options.slice(0, 6).join(' | ')}]` : ''}`);
  console.log('→ answer these from the user\'s RAG in ONE query; write ONLY what the RAG states as [{ "re": "<re from the catalog>", "value": "…" }] to the per-run answers file and pass --answers on the first run (delete it after).');
}
