#!/usr/bin/env node
// ui-lang.mjs — GARY's interface language for the terminal LMs (0 tokens; owner request 2026-12-23: "whatever terminal LM
// the user picks — Claude, OpenCode, Gemini… — in one terminal or in the parallel ones, it answers in the SAME language as
// GARY"). The app runs it at boot and on every language change (Ajustes / Onboarding) through run_engine; it writes:
//   output/gary-ui.json  { lang, name, updatedAt }           — machine-readable (engines, briefs)
//   output/gary-lang.md  one instruction line                — imported by CLAUDE.md / AGENTS.md (`@output/gary-lang.md`)
// Both are gitignored user-local state (output/). No candidate data.
//   node engines/ui-lang.mjs --set es|en|pt|de|zh     ·     node engines/ui-lang.mjs   (prints the current one)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

export const LANGS = { en: 'English', es: 'Español', pt: 'Português', de: 'Deutsch', zh: '中文 (Chinese)' };
export function readUiLang(file = 'output/gary-ui.json') {
  try { const j = JSON.parse(readFileSync(file, 'utf8')); return LANGS[j.lang] ? j.lang : null; } catch { return null; }
}
export function instruction(lang) {
  return `**GARY's interface is in ${LANGS[lang]} (\`${lang}\`).** Write EVERY message to the user — answers, questions `
    + `(AskUserQuestion options too), summaries, warnings — in ${LANGS[lang]}, in this terminal and in every parallel terminal `
    + `(T1/T2/T3), whatever the CLI or model. Keep code, commands, file paths, engine markers and offer titles as they are. `
    + `If the user writes in another language, still answer in ${LANGS[lang]} unless they explicitly ask otherwise.\n`;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const i = process.argv.indexOf('--set');
  if (i < 0) { console.log(readUiLang() || 'not set'); process.exit(0); }
  const lang = String(process.argv[i + 1] || '').toLowerCase();
  if (!LANGS[lang]) { console.error(`--set ${Object.keys(LANGS).join('|')}`); process.exit(1); }
  mkdirSync('output', { recursive: true });
  writeFileSync('output/gary-ui.json', JSON.stringify({ lang, name: LANGS[lang], updatedAt: new Date().toISOString() }, null, 2));
  writeFileSync('output/gary-lang.md', `# GARY interface language\n\n${instruction(lang)}`);
  console.log(`ui-lang: ${lang} (${LANGS[lang]}) → output/gary-ui.json · output/gary-lang.md`);
}
