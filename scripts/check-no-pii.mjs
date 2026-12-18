#!/usr/bin/env node
// GARY — "no candidate data in the repo" guard (CI + pre-commit friendly, 0 tokens, offline).
// GARY is candidate-agnostic: every fact about the user lives in their NotebookLM RAG and in GITIGNORED generated
// files (data/cv/base/*, config/easyapply-filter.json, output/). This check fails when a TRACKED file carries
// something that looks like a real person's data. It knows NOTHING about any user — it only looks for SHAPES:
//   · generated user files that must never be tracked (only their *.example templates are) · anything under reports/
//   · real-looking e-mails, phone numbers and LinkedIn profile handles outside tests / templates / placeholders
// Usage: node scripts/check-no-pii.mjs        (exit 1 + the offending lines when something is found)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const problems = [];

// 1) Generated, user-specific files: only the *.example template may be tracked.
const MUST_NOT_TRACK = [/^data\/cv\/base\/(?!.*\.example$)/, /^config\/easyapply-filter\.json$/, /^data\/offers-master\.md$/,
  /^data\/metrics\.md$/, /^data\/orchestrator-state\.md$/, /^portals\.yml$/, /^output\//, /(^|\/)\.env$/];
// Local reports (per-offer evaluations + the weekly hunt audit of engines/hunt-report.mjs) never enter the repo.
const REPORTS = /^reports\//;
for (const f of files) if (MUST_NOT_TRACK.some((re) => re.test(f))) problems.push(`${f}: generated user file is tracked (keep only its .example)`);
for (const f of files) if (REPORTS.test(f)) problems.push(`${f}: local report is tracked (reports/ is gitignored — git rm --cached it)`);

// 1b) Tracked hunt skeletons must stay EMPTY (the user's applications are written there at run time — never commit
// them): data/applications.md may only hold its header + commented example rows.
try {
  const rows = readFileSync('data/applications.md', 'utf8').split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l));
  if (rows.length) problems.push(`data/applications.md: ${rows.length} real application row(s) tracked — commit the empty skeleton only`);
} catch {}

// 2) Shapes of personal data in text files.
const SKIP = [/^pnpm-lock\.yaml$/, /\.lock$/, /^src-tauri\/(icons|gen)\//, /\.(png|jpe?g|gif|ico|icns|woff2?|ttf|otf|pdf|pen)$/i,
  /\.test\.mjs$/, /^engines\/fixtures\//, /^\.claude\/skills\/notebooklm-ai-plugin\//, /^LICENSE$/];
const ALLOWED_EMAIL = /@(example\.(com|org|net)|test|users\.noreply\.github\.com|anthropic\.com)\b|noreply@|^\{\{|^(you|name|user|your\.?name|email)@/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?<![\w/#.-])\+\d{1,3}[ .-]?\(?\d{2,4}\)?[ .-]?\d{3}[ .-]?\d{3,4}(?![\w.-])/g;
const LINKEDIN = /linkedin\.com\/in\/([A-Za-z0-9_-]{3,})/g;
const OK_HANDLE = /^(test|someone|example|handle|your-?handle|username|user|ada-example)$/i;
for (const f of files) {
  if (SKIP.some((re) => re.test(f))) continue;
  let text; try { text = readFileSync(f, 'utf8'); } catch { continue; }
  if (text.includes('\0')) continue; // binary
  text.split('\n').forEach((line, i) => {
    if (line.includes('{{')) return; // template placeholders
    for (const m of line.match(EMAIL) || []) if (!ALLOWED_EMAIL.test(m) && !/\.(png|svg|jpg|js|ts|mjs|css)$/i.test(m)) problems.push(`${f}:${i + 1}: e-mail "${m}"`);
    // obvious dummies (all zeros, 123 4567 runs) are UI placeholders, not anyone's number
    for (const m of line.match(PHONE) || []) { const d = m.replace(/\D/g, ''); if (!/^(\d)\1+$/.test(d.slice(-7)) && !/1234567|2345678|5550/.test(d) && !/^0+/.test(d.slice(1))) problems.push(`${f}:${i + 1}: phone-like "${m}"`); }
    for (const m of line.matchAll(LINKEDIN)) if (!OK_HANDLE.test(m[1])) problems.push(`${f}:${i + 1}: LinkedIn profile "${m[0]}"`);
  });
}

if (problems.length) {
  console.error(`✗ check-no-pii: ${problems.length} finding(s) — candidate data must live in the NotebookLM RAG / gitignored files:`);
  for (const p of problems.slice(0, 80)) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`✓ check-no-pii: ${files.length} tracked files, no candidate data found.`);
