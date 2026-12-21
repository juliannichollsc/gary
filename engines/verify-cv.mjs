#!/usr/bin/env node
// GARY — verify a generated CV / cover-letter PDF the way an ATS reads it (0 tokens, no network, no browser).
// An ATS reads the PDF's TEXT LAYER, not the rendered page, so this extracts it (poppler `pdftotext`) and checks:
//   · pages          — CV ≤ --max-pages (default 2), cover letter exactly 1 (`--letter`)
//   · placeholders   — no `{{TOKEN}}` left unfilled (a template slot the kit forgot)
//   · contact        — an e-mail, a phone-like number and a profile link exist as LITERAL text (patterns only —
//                      this engine never knows the candidate's values; nothing about the user is hardcoded here)
//   · garbling       — replacement chars / private-use glyphs (icon fonts) / letter-spaced words in the text layer
//   · keywords       — coverage of the offer's must-haves (`--keywords "a|b|c"`, written by the LM from the guarded
//                      JD): present vs missing. Missing ones stay VISIBLE — never stuffed in without real evidence.
//   · echo traps     — phrases of ≥ 8 words copied verbatim from the JD (`--jd <guarded jd.txt>`): reads as pasted,
//                      rewrite them in the candidate's own words (skill names and short terms are fine)
// Without pdftotext the text checks are skipped (`textLayer: "unchecked"`) and only the page count is reported.
// Idea credited to MadsLorentzen/ai-job-search (MIT — ATS text-layer check, echo traps); GARY's own implementation.
//
//   node engines/verify-cv.mjs <file.pdf> [--max-pages 2] [--letter] [--keywords "react|node.js|sql"] [--jd jd.txt] [--json]
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const has = (bin) => { try { execFileSync(bin, ['-v'], { stdio: 'ignore' }); return true; } catch (e) { return e.code !== 'ENOENT'; } };

export function pdfText(pdf) {
  if (!has('pdftotext')) return null;
  try { return execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }); }
  catch { return null; }
}
export function pdfPages(pdf, text) {
  if (text != null) return text.split('\f').filter((p, i, a) => p.trim() || i < a.length - 1).length;
  const raw = readFileSync(pdf).toString('latin1');
  return (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const words = (s) => norm(s).replace(/[^a-z0-9+#.\s-]/g, ' ').split(/\s+/).map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean);

export function contactChecks(text) {
  return {
    email: /[\w.+-]+@[\w-]+(\.[\w-]+)+/.test(text),
    phone: /(\+?\d[\d\s().-]{7,}\d)/.test(text),
    link: /(linkedin\.com\/|github\.com\/|https?:\/\/|www\.)\S+/i.test(text),
  };
}
export function garbling(text) {
  const issues = [];
  const repl = (text.match(/�/g) || []).length;
  const pua = (text.match(/[-]/g) || []).length;
  if (repl) issues.push(`${repl} replacement character(s) (font without a text mapping)`);
  if (pua) issues.push(`${pua} private-use glyph(s) (icon font in the text layer)`);
  const spaced = text.match(/\b(?:[A-Za-z] ){5,}[A-Za-z]\b/g) || [];
  if (spaced.length) issues.push(`letter-spaced text reads as single letters: "${spaced[0].slice(0, 40)}"`);
  return issues;
}
// Keyword present = every word of it appears as a whole token (case/accent-insensitive; "node.js" ≈ "nodejs").
export function keywordCoverage(text, keywords) {
  const flat = ' ' + words(text).join(' ') + ' ';
  const squash = (s) => s.replace(/[.\s-]/g, '');
  const flatSq = squash(flat);
  const present = []; const missing = [];
  for (const k of keywords) {
    const kw = words(k).join(' ');
    if (!kw) continue;
    (flat.includes(` ${kw} `) || flatSq.includes(squash(kw)) ? present : missing).push(k);
  }
  return { present, missing, ratio: keywords.length ? +(present.length / keywords.length).toFixed(2) : null };
}
// Echo traps: n-grams (n ≥ 8 words) shared by the document and the JD, merged into maximal phrases.
export function echoPhrases(doc, jd, n = 8) {
  const d = words(doc); const j = words(jd);
  if (d.length < n || j.length < n) return [];
  const jset = new Set(); for (let i = 0; i + n <= j.length; i++) jset.add(j.slice(i, i + n).join(' '));
  const out = []; let i = 0;
  while (i + n <= d.length) {
    if (jset.has(d.slice(i, i + n).join(' '))) {
      let e = i + n; while (e < d.length && jset.has(d.slice(e - n + 1, e + 1).join(' '))) e++;
      out.push(d.slice(i, e).join(' ')); i = e;
    } else i++;
  }
  return [...new Set(out)];
}

export function verifyPdf(pdf, { maxPages = 2, letter = false, keywords = [], jd = '' } = {}) {
  if (!existsSync(pdf)) return { pdf, ok: false, problems: [`missing file ${pdf}`] };
  const text = pdfText(pdf);
  const pages = pdfPages(pdf, text);
  const problems = []; const notes = [];
  const want = letter ? 1 : maxPages;
  if (letter ? pages !== 1 : pages > maxPages) problems.push(`${pages} page(s) — ${letter ? 'a cover letter must be exactly 1' : `the CV must be ≤ ${maxPages}`}`);
  const r = { pdf, pages, maxPages: want, textLayer: text == null ? 'unchecked (install poppler-utils for pdftotext)' : 'ok' };
  if (text != null) {
    if (text.replace(/\s/g, '').length < 200) problems.push('almost no extractable text — an ATS would read an empty document');
    const ph = [...new Set(text.match(/\{\{[A-Z0-9_]+\}\}/g) || [])];
    if (ph.length) problems.push(`unfilled placeholders: ${ph.join(', ')}`);
    const c = contactChecks(text); r.contact = c;
    if (!letter) for (const [k, ok] of Object.entries(c)) if (!ok) problems.push(`no ${k} found as literal text`);
    const g = garbling(text); if (g.length) problems.push(...g);
    if (keywords.length) { r.keywords = keywordCoverage(text, keywords); if (r.keywords.missing.length) notes.push(`missing keywords (add ONLY if the candidate really has them): ${r.keywords.missing.join(', ')}`); }
    if (jd) { r.echo = echoPhrases(text, jd); if (r.echo.length) problems.push(`${r.echo.length} phrase(s) copied verbatim from the JD — rewrite in the candidate's own words`); }
  }
  return { ...r, ok: problems.length === 0, problems, notes };
}

async function main() {
  const argv = process.argv.slice(2);
  const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  const pdf = argv.find((a, i) => a.endsWith('.pdf') && !['--jd'].includes(argv[i - 1]));
  if (!pdf) { console.error('usage: node engines/verify-cv.mjs <file.pdf> [--max-pages 2] [--letter] [--keywords "a|b"] [--jd jd.txt] [--json]'); process.exit(2); }
  const jdFile = val('--jd', '');
  const r = verifyPdf(pdf, { maxPages: Number(val('--max-pages', 2)), letter: argv.includes('--letter'),
    keywords: val('--keywords', '').split('|').map((s) => s.trim()).filter(Boolean), jd: jdFile ? readFileSync(jdFile, 'utf8') : '' });
  if (argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else printReport(r);
  process.exit(r.ok ? 0 : 1);
}
export function printReport(r) {
  console.log(`${r.ok ? '✓' : '✗'} ${path.basename(r.pdf)} — ${r.pages} page(s), text layer ${r.textLayer}`);
  if (r.keywords) console.log(`  keywords ${r.keywords.present.length}/${r.keywords.present.length + r.keywords.missing.length}${r.keywords.missing.length ? ` (missing: ${r.keywords.missing.join(', ')})` : ''}`);
  for (const p of r.problems) console.log(`  ✗ ${p}`);
  for (const e of r.echo || []) console.log(`    echo: "${e}"`);
  for (const n of r.notes) console.log(`  · ${n}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`verify-cv: ${e.stack || e}`); process.exit(1); });
}
