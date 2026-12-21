#!/usr/bin/env node
// GARY — application kit renderer (0 tokens, no network): tailored CV + cover letter PDFs for ONE offer, verified the
// way an ATS reads them, so everything is ready when the user applies. The LM (skill `apply-kit`) WRITES the content;
// this engine only renders and checks it.
//
// NOTHING ABOUT THE CANDIDATE LIVES IN THIS FILE OR IN THE REPO. Two LOCAL, gitignored inputs:
//   · data/cv/base/cv-data.json — the candidate's base CV as data (from data/cv/base/cv-data.json.example), created
//     ONCE by the LM from the NotebookLM RAG (like gary-context.md), validated per session, never committed.
//   · output/applications/<slug>/kit.json — the per-offer tailoring the LM writes (summary, competencies, ordered and
//     reworded bullets, letter paragraphs, the offer's must-have keywords). Overrides the base, field by field.
// Optional output/applications/<slug>/jd.txt = the GUARDED JD text (engines/posting-guard.mjs) → echo-trap check.
// Output, in the kit's folder (gitignored, throwaway per operating-rules §6): cv-<slug>.pdf, cover-<slug>.pdf (when the
// kit has a letter), the .html sources, and report.json (pages, ATS text layer, keyword coverage, echo traps).
//
//   node engines/apply-kit.mjs --kit output/applications/<slug>/kit.json [--base data/cv/base/cv-data.json] [--format a4|letter] [--no-pdf]
// Exit: 0 ready · 1 rendered but a check failed (fix the kit and re-run) · 2 bad input (missing/placeholder data).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SECTIONS = {
  en: { summary: 'Professional Summary', competencies: 'Core Competencies', experience: 'Work Experience', projects: 'Projects', education: 'Education', certifications: 'Certifications', skills: 'Skills', languages: 'Languages', cover: 'Cover Letter' },
  es: { summary: 'Perfil profesional', competencies: 'Competencias clave', experience: 'Experiencia laboral', projects: 'Proyectos', education: 'Educación', certifications: 'Certificaciones', skills: 'Habilidades', languages: 'Idiomas', cover: 'Carta de presentación' },
  pt: { summary: 'Resumo profissional', competencies: 'Competências', experience: 'Experiência profissional', projects: 'Projetos', education: 'Formação', certifications: 'Certificações', skills: 'Habilidades', languages: 'Idiomas', cover: 'Carta de apresentação' },
};

export const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
// Plain text → safe HTML; `**bold**` is the only markup the LM may use.
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
// An ATS reads the link TEXT, not the href → the shown text is the URL itself (domain/path), never "in/handle".
const linkText = (display, url) => (/\.[a-z]{2,}\//i.test(String(display || '')) ? String(display) : String(url || '').replace(/^https:\/\/(www\.)?/, ''));
const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u) : '');
// Arrays REPLACE (the kit reorders/rewords whole lists); objects merge key by key.
export function merge(base, over) {
  if (Array.isArray(over) || typeof over !== 'object' || over === null) return over === undefined ? base : over;
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  for (const [k, v] of Object.entries(over)) out[k] = merge(out[k], v);
  return out;
}
// Any `{{TOKEN}}` or empty identity field = the data was never generated from the RAG → refuse (never render a CV
// with template tokens, never guess a value).
export function missingData(d) {
  const bad = [];
  const walk = (v, p) => { if (typeof v === 'string' && /\{\{[A-Z0-9_]+\}\}/.test(v)) bad.push(p); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${p}.${k}`); };
  walk(d, 'cv');
  for (const k of ['name', 'email']) if (!String(d?.candidate?.[k] || '').trim()) bad.push(`cv.candidate.${k} (empty)`);
  if (!(d?.experience || []).length) bad.push('cv.experience (empty)');
  if (!String(d?.summary || '').trim()) bad.push('cv.summary (empty)');
  return bad;
}

export function renderCv(d, { format = 'a4' } = {}) {
  const S = { ...(DEFAULT_SECTIONS[d.lang] || DEFAULT_SECTIONS.en), ...(d.sections || {}) };
  const c = d.candidate || {};
  const exp = (d.experience || []).map((j) => `
    <div class="job">
      <div class="job-header"><span class="job-company">${esc(j.company)}</span><span class="job-period">${esc(j.period)}</span></div>
      <div class="job-role">${esc(j.role)}${j.location ? ` <span class="job-location">${esc(j.location)}</span>` : ''}</div>
      ${(j.bullets || []).length ? `<ul>${j.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
    </div>`).join('');
  const proj = (d.projects || []).map((p) => `
    <div class="project"><div class="project-title">${esc(p.title)}</div><div class="project-desc">${esc(p.desc)}</div>${p.tech ? `<div class="project-tech">${esc(p.tech)}</div>` : ''}</div>`).join('');
  const edu = (d.education || []).map((e) => `
    <div class="edu-item"><div class="edu-header"><span class="edu-title">${esc(e.title)}${e.org ? ` — <span class="edu-org">${esc(e.org)}</span>` : ''}</span>${e.year ? `<span class="edu-year">${esc(e.year)}</span>` : ''}</div>${e.desc ? `<div class="edu-desc">${esc(e.desc)}</div>` : ''}</div>`).join('');
  const certs = (d.certifications || []).map((x) => `<div class="cert-item"><span class="cert-title">${esc(x.title)}</span><span class="cert-org">${esc(x.org || '')}</span>${x.year ? `<span class="cert-year">${esc(x.year)}</span>` : ''}</div>`).join('');
  const skills = [...(d.skills || []), ...((d.languages || []).length ? [{ category: S.languages, items: d.languages.map((l) => `${l.language}${l.level ? ` (${l.level})` : ''}`).join(', ') }] : [])]
    .map((s) => `<div class="skill-item"><span class="skill-category">${esc(s.category)}:</span> ${esc(Array.isArray(s.items) ? s.items.join(', ') : s.items)}</div>`).join('');
  const comps = (d.competencies || []).map((x) => `<span class="competency-tag">${esc(x)}</span>`).join('');
  const linkedin = safeUrl(c.linkedin?.url); const portfolio = safeUrl(c.portfolio?.url);
  const fill = {
    LANG: esc(d.lang || 'en'), NAME: esc(c.name), PAGE_WIDTH: format === 'letter' ? '8.5in' : '210mm',
    PHONE: esc(c.phone || ''), EMAIL: esc(c.email || ''), LOCATION: esc(c.location || ''),
    LINKEDIN_URL: linkedin, LINKEDIN_DISPLAY: esc(linkText(c.linkedin?.display, linkedin)),
    PORTFOLIO_URL: portfolio, PORTFOLIO_DISPLAY: esc(linkText(c.portfolio?.display, portfolio)),
    SECTION_SUMMARY: esc(S.summary), SUMMARY_TEXT: esc(d.summary), SECTION_COMPETENCIES: esc(S.competencies), COMPETENCIES: comps,
    SECTION_EXPERIENCE: esc(S.experience), EXPERIENCE: exp, SECTION_PROJECTS: esc(S.projects), PROJECTS: proj,
    SECTION_EDUCATION: esc(S.education), EDUCATION: edu, SECTION_CERTIFICATIONS: esc(S.certifications), CERTIFICATIONS: certs,
    SECTION_SKILLS: esc(S.skills), SKILLS: skills,
  };
  let html = readFileSync(path.join(ROOT, 'templates', 'cv-template.html'), 'utf8').replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in fill ? fill[k] : m));
  if (d.headline) html = html.replace('</h1>', `</h1>\n    <div class="header-sub" style="font-size:11px;font-weight:600;margin:2px 0 6px">${esc(d.headline)}</div>`);
  // Contact items the candidate doesn't have (no portfolio, no phone…) → drop the item and its separator.
  html = html.replace(/\s*<span class="separator">\|<\/span>\s*<a href="">\s*<\/a>/g, '').replace(/\s*<span class="separator">\|<\/span>\s*<span>\s*<\/span>/g, '')
    .replace(/<span>\s*<\/span>\s*<span class="separator">\|<\/span>/g, '').replace(/<a href="">\s*<\/a>\s*<span class="separator">\|<\/span>/g, '');
  // Empty sections (no projects, no certifications…) → removed, not printed as a bare heading.
  html = html.replace(/<!-- [A-Z ]+ -->\s*<div class="section[^"]*">\s*<div class="section-title">[^<]*<\/div>\s*(?:<div class="(?:cert-table|competencies-grid)">\s*<\/div>)?\s*<\/div>/g, '');
  return html;
}

export function renderLetter(d, L) {
  const c = d.candidate || {};
  const S = { ...(DEFAULT_SECTIONS[d.lang] || DEFAULT_SECTIONS.en), ...(d.sections || {}) };
  const links = [safeUrl(c.linkedin?.url), safeUrl(c.portfolio?.url)].filter(Boolean).map((u) => `<a href="${u}">${esc(u.replace(/^https:\/\/(www\.)?/, ''))}</a>`);
  const fill = {
    NAME: esc(c.name), CONTACT_LINE: [esc(c.email), esc(c.phone), esc(c.location), ...links].filter(Boolean).join(' | '),
    CREDENTIALS_BLOCK: L.credentials ? `<div class="credentials">${esc(L.credentials)}</div>` : '',
    ROLE_TITLE: esc(L.roleTitle || d.role || ''), DATELINE: esc(L.dateline || new Date().toISOString().slice(0, 10)),
    OPENING: esc(L.opening), PROFILE_INTRO: esc(L.profileIntro),
    ACHIEVEMENTS_BLOCK: (L.achievements || []).length ? `<ul class="achievements">${L.achievements.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : '',
    PROBLEMS_BLOCK: (L.problems || []).map((p) => `<p>${esc(p)}</p>`).join(''),
    CLOSING_BLOCK: L.closing ? `<p>${esc(L.closing)}</p>${L.signature ? `<p>${esc(L.signature)}</p>` : `<p>${esc(c.name)}</p>`}` : '',
    LANGUAGE_CLOSING_BLOCK: L.languageClosing ? `<p class="language-closing">${esc(L.languageClosing)}</p>` : '',
    FOOTNOTES_BLOCK: (L.footnotes || []).length ? `<div class="footnotes">${L.footnotes.map((f) => `<p>${esc(f)}</p>`).join('')}</div>` : '',
  };
  return readFileSync(path.join(ROOT, 'templates', 'cover-letter-template.html'), 'utf8')
    .replace(/Cover Letter: \{\{ROLE_TITLE\}\}/, `${esc(S.cover)}: {{ROLE_TITLE}}`)
    .replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in fill ? fill[k] : m));
}

async function main() {
  const argv = process.argv.slice(2);
  const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  const kitPath = val('--kit', '');
  if (!kitPath || !existsSync(kitPath)) { console.error('usage: node engines/apply-kit.mjs --kit output/applications/<slug>/kit.json [--base data/cv/base/cv-data.json] [--format a4|letter]'); process.exit(2); }
  const kitAbs = path.resolve(kitPath);
  if (!kitAbs.startsWith(path.join(ROOT, 'output') + path.sep)) { console.error('refused: the kit must live under output/ (gitignored) — candidate data never goes into tracked files'); process.exit(2); }
  const basePath = path.resolve(val('--base', path.join(ROOT, 'data', 'cv', 'base', 'cv-data.json')));
  if (!existsSync(basePath)) { console.error(`⏸ CV-DATA-MISSING: ${path.relative(ROOT, basePath)} does not exist — create it ONCE from the NotebookLM RAG using data/cv/base/cv-data.json.example (skill apply-kit §1), then re-run.`); process.exit(2); }
  const kit = JSON.parse(readFileSync(kitAbs, 'utf8'));
  const base = JSON.parse(readFileSync(basePath, 'utf8'));
  // Base variant (role family) first, then the kit's per-offer overrides.
  const variant = kit.variant && base.variants?.[kit.variant] ? base.variants[kit.variant] : {};
  const { variants, _comment, _generated, ...baseData } = base;
  const d = merge(merge(baseData, variant), { ...(kit.cv || {}), lang: kit.lang || kit.cv?.lang || base.lang, role: kit.role });
  const missing = missingData(d);
  if (missing.length) { console.error(`⏸ CV-DATA-INCOMPLETE — fill these from the RAG (never invent): ${missing.slice(0, 12).join(', ')}`); process.exit(2); }
  const format = val('--format', kit.format || 'a4');
  const dir = path.dirname(kitAbs);
  const slug = slugify(`${kit.company}-${kit.role}`) || 'offer';
  mkdirSync(dir, { recursive: true });
  const cvHtml = renderCv(d, { format });
  writeFileSync(path.join(dir, `cv-${slug}.html`), cvHtml);
  const letterHtml = kit.letter ? renderLetter(d, kit.letter) : null;
  if (letterHtml) writeFileSync(path.join(dir, `cover-${slug}.html`), letterHtml);
  if (argv.includes('--no-pdf')) { console.log(`HTML written to ${path.relative(ROOT, dir)}/ (no PDF)`); return; }

  // A headless Chrome is a BOT for the machine budget (CLAUDE.md "protect the user's computer"): take the lock,
  // which runs _machine-guard (refuses over budget / under overload), and render both PDFs with ONE browser.
  const { acquireSiteLock } = await import('./_site-lock.mjs');
  await acquireSiteLock('pdf-render.gary');
  const { renderHtmlToPdf, normalizeTextForATS, launchPdfBrowser } = await import('./generate-pdf.mjs');
  const browser = await launchPdfBrowser();
  const { verifyPdf, printReport } = await import('./verify-cv.mjs');
  const jdFile = path.join(dir, 'jd.txt'); const jd = existsSync(jdFile) ? readFileSync(jdFile, 'utf8') : '';
  const keywords = (kit.keywords || []).filter(Boolean);
  const report = { company: kit.company, role: kit.role, offerUrl: kit.offerUrl || null, generated: new Date().toISOString(), files: {}, checks: {} };
  const cvPdf = path.join(dir, `cv-${slug}.pdf`);
  await renderHtmlToPdf(normalizeTextForATS(cvHtml).html, cvPdf, { format, baseDir: ROOT, browser });
  report.files.cv = path.relative(ROOT, cvPdf);
  report.checks.cv = verifyPdf(cvPdf, { maxPages: kit.maxPages || 2, keywords, jd });
  if (letterHtml) {
    const lp = path.join(dir, `cover-${slug}.pdf`);
    await renderHtmlToPdf(normalizeTextForATS(letterHtml).html, lp, { format, baseDir: ROOT, browser });
    report.files.cover = path.relative(ROOT, lp);
    report.checks.cover = verifyPdf(lp, { letter: true, jd });
  }
  await browser.close().catch(() => {});
  report.ready = Object.values(report.checks).every((c) => c.ok);
  writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${report.ready ? '✓ KIT READY' : '✗ KIT NEEDS FIXES'} — ${kit.company} · ${kit.role}`);
  for (const c of Object.values(report.checks)) printReport(c);
  process.exit(report.ready ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`apply-kit: ${e.stack || e}`); process.exit(1); });
}
