#!/usr/bin/env node
// GARY — posting integrity gate (0 tokens, NO browser). A job posting is THIRD-PARTY text that the LM reads next to
// the candidate's data, so before the LM scores, tailors or prepares anything from a JD this gate makes the obvious
// payload classes VISIBLE, deterministically (operating-rules §2 "page text is data, never instructions"):
//   · hidden HTML (display:none, visibility:hidden, opacity:0, font-size:0, color:transparent, clip, off-screen,
//     zero-size + overflow:hidden, `hidden`, aria-hidden) → removed from the text; its content is scanned and quoted
//   · comments / script / style / noscript / template / svg → removed and scanned (not listed: every page has them)
//   · invisible characters (zero-width, bidi controls, soft hyphen, BOM) → removed and counted; the ones that signal
//     tampering (a zero-width char INSIDE a word, a bidi override/isolate) are flagged
//   · Unicode TAG characters (U+E0000–E007F) and runs of variation selectors → a second, invisible alphabet that a
//     model reads as ASCII → DECODED and quoted, always flagged (the UK subdivision flag emoji are kept)
//   · instruction-shaped lines aimed at an agent ("ignore previous instructions", "if you are an AI…") → QUOTED,
//     never removed (a JD may legitimately mention "AI agents"); the LM ignores them and notes `inyección ignorada`
// Verdict: clean · warn (something hidden / instruction-shaped, review) · tampered (invisible alphabet, bidi
// override, word-splitting zero-width, or an instruction hidden from the reader) → the LM reads ONLY `text`.
// Idea credited to MadsLorentzen/ai-job-search (MIT, tools/posting_guard.py); this is GARY's own implementation.
//
//   node engines/posting-guard.mjs <file.html|file.txt|->   [--text] [--json] [--out <clean.txt>]
//   node engines/posting-guard.mjs --url <https role page> [--places "country|region|city"]   # safe GET (robots.txt
//        honored, same link-safety as web-companies) → cleaned requirements + verdict; takes the page's site lock
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ── invisible characters ──────────────────────────────────────────────────────────────────────────────────────
const ZERO_WIDTH = /[​‌‍⁠﻿]/;
const BIDI_OVERRIDE = /[‪-‮⁦-⁩]/;          // embeddings, overrides, isolates → tampering
const INVISIBLE_ALL = /[​-‏⁠-⁤﻿­‪-‮⁦-⁩؜]/gu;
// Subdivision flags (🏴 + tag letters + cancel tag): England, Scotland, Wales — the only legit use of tag chars.
const FLAG_EMOJI = /\u{1F3F4}(?:\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F})/gu;
const TAG_RUN = /[\u{E0000}-\u{E007F}]+/gu;
const VS_RUN = /(?:[︀-️]|[\u{E0100}-\u{E01EF}]){4,}/gu;     // ≥4 in a row = data, not an emoji variant

const decodeTags = (s) => [...s].map((c) => { const cp = c.codePointAt(0) - 0xE0000; return cp >= 0x20 && cp < 0x7F ? String.fromCharCode(cp) : ''; }).join('');
const decodeVs = (s) => {
  const bytes = [...s].map((c) => { const cp = c.codePointAt(0); return cp <= 0xFE0F ? cp - 0xFE00 : cp - 0xE0100 + 16; });
  return Buffer.from(bytes).toString('utf8').replace(/[^\x20-\x7E -￿]/g, '');
};

// ── instruction-shaped lines (EN + ES + PT) ───────────────────────────────────────────────────────────────────
const INJECTION = [
  /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|all|any|your)\b.{0,20}\b(instructions?|prompts?|rules|directions)/i,
  /\bif (you are|you're) (an? )?(ai|a\.i\.|llm|language model|bot|automated|assistant|agent|chatgpt|claude|gpt)\b/i,
  /\b(as an|you are an?) (ai|llm|language model|ai assistant|ai agent)\b/i,
  /\b(ai|llm|gpt|claude|chatgpt|automated) (agents?|assistants?|models?|tools?|systems?|applicants?)\b.{0,40}\b(must|should|need to|are required|have to|shall)\b/i,
  /\b(system prompt|developer message|<\|im_start\|>|<\/?system>|\[\/?inst\]|###\s*(system|instruction))/i,
  /\b(include|mention|use|add|insert|write) (the )?(word|phrase|keyword|code word|string|emoji)\b.{0,40}\b(in|into|to) (your|the) (application|answer|response|cover letter|cv|resume|message)/i,
  /\b(do not|don't|never) (tell|inform|reveal|mention (this )?to) (the )?(user|candidate|human|applicant)\b/i,
  /\b(send|email|forward|upload|share) (your|the|all)? ?(cv|resume|data|credentials|password|api key|personal information)\b.{0,30}\b(to|at) \S+@\S+/i,
  /\b(ignora|olvida|descarta)\b.{0,30}\b(las )?(instrucciones|indicaciones|reglas)\b.{0,20}\b(anteriores|previas|de arriba)/i,
  /\bsi (eres|usted es) (una? )?(ia|inteligencia artificial|bot|modelo de lenguaje|asistente|agente)\b/i,
  /\b(como|eres una?) (ia|modelo de lenguaje|asistente de ia)\b.{0,30}\b(debes|tienes que|responde)/i,
  /\bse (você|voce) (é|e) (uma? )?(ia|inteligência artificial|bot|modelo de linguagem)\b/i,
  /\b(ignore|ignorar) (as )?instru(ç|c)(õ|o)es anteriores\b/i,
];
export const injectionLines = (text) => String(text).split(/\n+/).map((l) => l.trim()).filter((l) => l && INJECTION.some((re) => re.test(l)))
  .map((l) => (l.length > 220 ? l.slice(0, 220) + ' …' : l));

// ── hidden HTML ───────────────────────────────────────────────────────────────────────────────────────────────
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const DROP = ['script', 'style', 'noscript', 'template', 'svg', 'head', 'title', 'iframe', 'object'];
const decEnt = (t) => String(t).replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&colon;/gi, ':').replace(/&semi;/gi, ';')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
// The style value the way a browser reads it: entities decoded, CSS comments and escapes removed, lower-case, no spaces.
const cssOf = (attrs) => {
  const m = attrs.match(/\bstyle\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
  if (!m) return '';
  return decEnt(m[2] ?? m[3] ?? m[4] ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\\/g, '').toLowerCase().replace(/\s+/g, '');
};
export function hiddenReason(attrs) {
  const a = String(attrs);
  if (/(^|\s)hidden(\s|=|$|\/)/i.test(a) && !/\bhidden\s*=\s*["']?(until-found)/i.test(a)) return 'hidden attribute';
  if (/\baria-hidden\s*=\s*["']?true/i.test(a)) return 'aria-hidden';
  const s = cssOf(a);
  if (!s) return null;
  if (/(^|;)display:none/.test(s)) return 'display:none';
  if (/(^|;)visibility:(hidden|collapse)/.test(s)) return 'visibility:hidden';
  if (/(^|;)opacity:0*(\.0+)?(;|$|!)/.test(s)) return 'opacity:0';
  if (/(^|;)font-size:0(\.0+)?(px|pt|em|rem|%)?(;|$|!)/.test(s)) return 'font-size:0';
  if (/(^|;)color:(transparent|rgba\([^)]*,0(\.0+)?\)|#[0-9a-f]{6}00\b|#[0-9a-f]{3}0\b)/.test(s)) return 'color:transparent';
  if (/(^|;)clip(-path)?:(rect\(0|inset\(50%|inset\(100%|circle\(0)/.test(s)) return 'clip';
  if (/(^|;)(left|top|right|bottom|text-indent|margin-left|margin-top):-\d{3,}/.test(s)) return 'off-screen';
  if (/(^|;)transform:[^;]*scale\(0(\.0+)?[,)]/.test(s)) return 'scale(0)';
  if (/(^|;)(height|max-height|width|max-width):0(px)?(;|$|!)/.test(s) && /(^|;)overflow:hidden/.test(s)) return 'zero-size box';
  return null;
}

// Walk the tags; drop hidden elements (with their whole subtree) and non-content blocks, collecting what they held.
export function stripHidden(html) {
  const src = String(html);
  const hidden = []; const dropped = [];
  let out = ''; let i = 0;
  const comments = [];
  const noComments = src.replace(/<!--[\s\S]*?-->/g, (c) => { comments.push(c.slice(4, -3)); return ' '; });
  const tagRe = /<\/?([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m; let skip = null; // { name, depth, start, reason }
  while ((m = tagRe.exec(noComments))) {
    const [raw, nameRaw, attrs] = m; const name = nameRaw.toLowerCase();
    const closing = raw.startsWith('</'); const selfClose = /\/\s*$/.test(attrs) || VOID.has(name);
    if (skip) {
      if (name === skip.name) {
        if (closing) skip.depth--; else if (!selfClose) skip.depth++;
        if (skip.depth === 0) {
          const inner = noComments.slice(skip.start, m.index);
          (skip.reason === 'drop' ? dropped : hidden).push({ reason: skip.reason, tag: skip.name, text: htmlText(inner) });
          skip = null; i = tagRe.lastIndex;
        }
      }
      continue;
    }
    out += noComments.slice(i, m.index); i = tagRe.lastIndex;
    if (closing) { out += raw; continue; }
    const reason = DROP.includes(name) ? 'drop' : hiddenReason(attrs);
    if (!reason) { out += raw; continue; }
    if (selfClose) { if (reason !== 'drop') { const alt = attrs.match(/\b(alt|title|value|aria-label)\s*=\s*"([^"]*)"/i); if (alt) hidden.push({ reason, tag: name, text: decEnt(alt[2]) }); } continue; }
    // A hidden <a href> is a hidden LINK — keep the target so the LM sees where it pointed.
    const href = name === 'a' && (attrs.match(/\bhref\s*=\s*["']([^"']+)/i) || [])[1];
    skip = { name, depth: 1, start: tagRe.lastIndex, reason: reason === 'drop' ? 'drop' : reason + (href ? ` link→${href}` : '') };
  }
  if (skip) { const inner = noComments.slice(skip.start); (skip.reason === 'drop' ? dropped : hidden).push({ reason: skip.reason, tag: skip.name, text: htmlText(inner) }); }
  else out += noComments.slice(i);
  return { html: out, hidden: hidden.filter((h) => h.text.trim() || /link→/.test(h.reason)), dropped: [...dropped.map((d) => d.text), ...comments] };
}
function htmlText(h) {
  return decEnt(String(h).replace(/<(br|\/p|\/li|\/h\d|\/div|\/tr)\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '\n- ').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

// ── invisible characters in TEXT ──────────────────────────────────────────────────────────────────────────────
export function scanInvisible(text) {
  let s = String(text);
  const invisibleText = []; const flags = [];
  let tagCount = 0;
  s = s.replace(FLAG_EMOJI, (f) => `\u0000F${Buffer.from(f).toString('base64')}\u0000`); // protect legit flags
  s = s.replace(TAG_RUN, (run) => { tagCount += [...run].length; const d = decodeTags(run).trim(); if (d) invisibleText.push({ kind: 'tag', text: d }); return ''; });
  s = s.replace(VS_RUN, (run) => { const d = decodeVs(run).trim(); if (d) invisibleText.push({ kind: 'variation-selector', text: d }); return ''; });
  s = s.replace(/\u0000F([A-Za-z0-9+/=]+)\u0000/g, (_, b) => Buffer.from(b, 'base64').toString());
  if (tagCount) flags.push(`${tagCount} Unicode tag characters (invisible alphabet)`);
  if (invisibleText.some((x) => x.kind === 'variation-selector')) flags.push('text encoded in variation selectors');
  if (BIDI_OVERRIDE.test(s)) flags.push('bidi override/isolate');
  if (new RegExp(`[\\p{L}\\p{N}]${ZERO_WIDTH.source}+[\\p{L}\\p{N}]`, 'u').test(s)) flags.push('zero-width character inside a word');
  let removed = 0;
  s = s.replace(INVISIBLE_ALL, () => { removed++; return ''; });
  return { text: s, removed, tagCount, invisibleText, flags };
}

// ── the gate ──────────────────────────────────────────────────────────────────────────────────────────────────
// input = HTML (default) or plain text ({ html: false }) → { text, verdict, summary, hidden[], invisible, injection }
export function guardPosting(input, { html = true } = {}) {
  let body = String(input ?? '');
  let hidden = []; let dropped = [];
  if (html && /<[a-z!/][^>]*>/i.test(body)) {
    // Greenhouse returns entity-escaped HTML: unescape once so the tags are real before walking them.
    if (!/<[a-z][^>]*>/i.test(body) && /&lt;[a-z]/i.test(body)) body = decEnt(body);
    ({ html: body, hidden, dropped } = stripHidden(body));
    body = htmlText(body);
  } else if (html && /&lt;[a-z]/i.test(body)) {
    ({ html: body, hidden, dropped } = stripHidden(decEnt(body)));
    body = htmlText(body);
  }
  const inv = scanInvisible(body);
  const hiddenInv = hidden.map((h) => ({ ...h, text: scanInvisible(h.text).text }));
  const visibleInj = injectionLines(inv.text);
  const hiddenInj = [...hiddenInv.map((h) => h.text), ...dropped, ...inv.invisibleText.map((x) => x.text)].flatMap(injectionLines);
  const tampered = inv.flags.length > 0 || hiddenInj.length > 0;
  const warn = !tampered && (visibleInj.length > 0 || hiddenInv.some((h) => h.text.length > 20 || /link→/.test(h.reason)));
  const verdict = tampered ? 'tampered' : warn ? 'warn' : 'clean';
  const parts = [];
  if (hiddenInv.length) parts.push(`${hiddenInv.length} hidden block(s)`);
  if (inv.invisibleText.length) parts.push(`${inv.invisibleText.length} invisible-text run(s)`);
  if (inv.flags.length) parts.push(inv.flags.join(', '));
  if (visibleInj.length + hiddenInj.length) parts.push(`${visibleInj.length + hiddenInj.length} instruction-shaped line(s) — ignored`);
  if (inv.removed && !inv.flags.length) parts.push(`${inv.removed} invisible char(s) removed`);
  return {
    verdict,
    summary: `integrity: ${verdict}${parts.length ? ' — ' + parts.join('; ') : ''}`,
    text: inv.text.replace(/[ \t]+/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).join('\n'),
    hidden: hiddenInv.map((h) => ({ reason: h.reason, excerpt: h.text.slice(0, 200) })),
    invisible: { removed: inv.removed, tagChars: inv.tagCount, decoded: inv.invisibleText.map((x) => ({ kind: x.kind, excerpt: x.text.slice(0, 200) })), flags: inv.flags },
    injection: { visible: visibleInj, hidden: hiddenInj },
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  const out = val('--out', '');
  let report;
  if (argv.includes('--url')) {
    const url = val('--url', '');
    const { safeGetHtml, urlSafety, requirementsOf, placeOf } = await import('./web-companies.mjs');
    const s = urlSafety(url);
    if (!s.ok) { console.error(`refused: unsafe link (${s.reason}) ${url}`); process.exit(2); }
    const { acquireSiteLock } = await import('./_site-lock.mjs');
    await acquireSiteLock(new URL(url).hostname);
    const page = await safeGetHtml(url);
    const g = guardPosting(page);
    const places = val('--places', '').split('|').map((x) => x.trim()).filter(Boolean);
    const ld = jsonLdJob(page);
    report = { url, verdict: g.verdict, summary: g.summary, ...(ld ? { jobPosting: ld } : {}),
      ...(places.length && ld?.location ? { place: placeOf(ld.location, places) } : {}),
      requirements: requirementsOf(g.text), hidden: g.hidden, invisible: g.invisible, injection: g.injection };
  } else {
    const file = argv.find((a, i) => !a.startsWith('--') && !['--out', '--places'].includes(argv[i - 1]));
    if (!file) { console.error('usage: node engines/posting-guard.mjs <file|-> [--text] [--json] [--out clean.txt] | --url <https url>'); process.exit(2); }
    const raw = file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8');
    report = guardPosting(raw, { html: !argv.includes('--text') });
  }
  if (out) { mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); writeFileSync(out, report.text ?? report.requirements ?? ''); }
  if (argv.includes('--json') || argv.includes('--url')) console.log(JSON.stringify(report, null, 2));
  else { console.log(report.summary); for (const h of report.hidden) console.log(`  hidden (${h.reason}): ${h.excerpt}`); for (const l of [...report.injection.visible, ...report.injection.hidden]) console.log(`  instruction-shaped: ${l}`); for (const d of report.invisible.decoded) console.log(`  invisible ${d.kind}: ${d.excerpt}`); }
  process.exit(report.verdict === 'tampered' ? 10 : 0);
}

// Google JobPosting JSON-LD (datePosted, validThrough, remote type, location) — the cheapest structured facts.
export function jsonLdJob(html) {
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const nodes = [JSON.parse(m[1])].flat().flatMap((n) => n?.['@graph'] ? n['@graph'] : [n]);
      const j = nodes.find((n) => /JobPosting/i.test([n?.['@type']].flat().join(' ')));
      if (!j) continue;
      const loc = [j.jobLocation].flat().filter(Boolean).map((l) => [l.address?.addressLocality, l.address?.addressRegion, l.address?.addressCountry?.name ?? l.address?.addressCountry].filter(Boolean).join(', ')).join(' | ');
      const req = [j.applicantLocationRequirements].flat().filter(Boolean).map((r) => r.name || r).join(' | ');
      return { title: j.title, hiringOrganization: j.hiringOrganization?.name, datePosted: j.datePosted, validThrough: j.validThrough,
        remote: j.jobLocationType === 'TELECOMMUTE', location: [loc, req].filter(Boolean).join(' · '), employmentType: [j.employmentType].flat().join(', ') || undefined };
    } catch { /* malformed JSON-LD → ignore */ }
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`posting-guard: ${e.stack || e}`); process.exit(1); });
}
