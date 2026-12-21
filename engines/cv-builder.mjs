// cv-builder.mjs — per-role CV generator (kept for its CLI; the full per-offer flow is engines/apply-kit.mjs).
// NOTHING about the candidate lives in this file: the CV comes from data/cv/base/cv-data.json (gitignored, created
// ONCE by the LM from the NotebookLM RAG using data/cv/base/cv-data.json.example). A variant = one entry of its
// `variants` (role families from gary-context.md) — only headline, summary and competencies change between roles;
// experience stays the same real data. Per offer you pass --variant, --company, --format and optionally --summary.
//
// Usage:
//   node engines/cv-builder.mjs --variant <role-family-id> --company "Base" --format a4
//   node engines/cv-builder.mjs --variant <role-family-id> --company "Acme" --out output/cv-acme.pdf
import { resolve, dirname, join } from 'path';
import { existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { renderHtmlToPdf, normalizeTextForATS } from './generate-pdf.mjs';
import { renderCv, merge, missingData, slugify } from './apply-kit.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const getArg = (name, def) => { const i = args.indexOf(`--${name}`); return i !== -1 && args[i + 1] ? args[i + 1] : def; };

const basePath = join(ROOT, 'data', 'cv', 'base', 'cv-data.json');
if (!existsSync(basePath)) {
  console.error('⏸ CV-DATA-MISSING: data/cv/base/cv-data.json does not exist — create it ONCE from the NotebookLM RAG using data/cv/base/cv-data.json.example (skill apply-kit §1).');
  process.exit(2);
}
const { variants = {}, _comment, _generated, ...base } = JSON.parse(readFileSync(basePath, 'utf8'));
const variant = getArg('variant', Object.keys(variants)[0] || '');
if (variant && !variants[variant]) { console.error(`unknown --variant "${variant}" — cv-data.json has: ${Object.keys(variants).join(', ') || '(none)'}`); process.exit(2); }
const company = getArg('company', 'Base');
const format = getArg('format', 'a4');
const summary = getArg('summary', '');
const d = merge(merge(base, variants[variant] || {}), summary ? { summary } : {});
const missing = missingData(d);
if (missing.length) { console.error(`⏸ CV-DATA-INCOMPLETE — fill from the RAG (never invent): ${missing.slice(0, 12).join(', ')}`); process.exit(2); }
// Default output stays under output/ (gitignored) — per-offer CVs are throwaway (operating-rules §6).
const out = getArg('out', `output/cv-variants/cv-${slugify(company)}-${slugify(variant || 'base')}.pdf`);

// Headless Chrome = a bot for the machine budget → lock + _machine-guard before launching it.
const { acquireSiteLock } = await import('./_site-lock.mjs');
await acquireSiteLock('pdf-render.gary');
const res = await renderHtmlToPdf(normalizeTextForATS(renderCv(d, { format })).html, resolve(ROOT, out), { format, baseDir: ROOT });
console.log(`OK ${variant || 'base'} / ${company} -> ${out} | pages=${res.pageCount} | ${(res.size / 1024).toFixed(1)}KB`);
