// Regression test for engines/computrabajo-kq.mjs (0 tokens, no network): node engines/computrabajo-kq.test.mjs
// Pure option matching + (if the automation Chrome :9333 is up) the conversational filler on a LOCAL page set with
// setContent() in an isolated context — an open step, a Sí/No step that ignores typed text (the 2026-12-16 incident)
// and an unknown question that must PAUSE with the options it saw. Nothing is navigated, nothing is sent.
import { optionMatches, fillConversational, fillLegacy } from './computrabajo-kq.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

eq('Sí ↔ "Si"', optionMatches('Si', 'Sí'), true);
eq('yes polarity "Sí, tengo experiencia" ↔ "Sí"', optionMatches('Sí, tengo experiencia', 'sí'), true);
eq('no ↔ "No"', optionMatches('No', 'no'), true);
eq('no ≠ sí', optionMatches('No', 'Sí'), false);
eq('prefix "Profesional" ↔ "Profesional universitario"', optionMatches('Profesional universitario', 'Profesional'), true);
eq('different option', optionMatches('Técnico', 'Profesional'), false);

const CONV = `<html><body><form form-apply-kq>
 <div data-div-kq-id="0" style="display:block"><label data-kq-question-text="¿Cuál es tu aspiración salarial?">¿Cuál es tu aspiración salarial?</label><input type="hidden" data-kq-answer-hidden></div>
 <div data-div-kq-id="1" style="display:none" data-closed="1"><label data-kq-question-text="¿Tienes experiencia en desarrollo de inteligencia artificial?">¿Tienes experiencia en desarrollo de inteligencia artificial?</label><input type="hidden" data-kq-answer-hidden>
   <div class="kq-options"><button type="button" class="kq-option">Sí</button><button type="button" class="kq-option">No</button></div></div>
 <div data-div-kq-id="2" style="display:none"><label data-kq-question-text="¿Cuál es tu signo zodiacal?">¿Cuál es tu signo zodiacal?</label><input type="hidden" data-kq-answer-hidden></div>
 <input id="inputText"><a data-apply-ac-kq style="display:none">Enviar mi HdV</a><a back-show-detail-container-click>Volver</a>
</form><script>(() => {
 const steps = [...document.querySelectorAll('[data-div-kq-id]')];
 const cur = () => steps.find((s) => s.style.display !== 'none' && !s.querySelector('[data-kq-answer-hidden]').value);
 const next = (s) => { const n = steps[steps.indexOf(s) + 1]; if (n) n.style.display = 'block'; else document.querySelector('[data-apply-ac-kq]').style.display = 'inline'; };
 document.getElementById('inputText').addEventListener('keydown', (e) => {
   if (e.key !== 'Enter') return; e.preventDefault(); const s = cur(); const v = e.target.value; e.target.value = '';
   if (!s || s.dataset.closed) return;                       // closed question: typed text is ignored (the incident)
   s.querySelector('[data-kq-answer-hidden]').value = v; next(s);
 });
 document.querySelectorAll('.kq-option').forEach((b) => b.addEventListener('click', () => { const s = b.closest('[data-div-kq-id]'); s.querySelector('[data-kq-answer-hidden]').value = b.innerText; next(s); }));
})();</script></body></html>`;

try {
  const r = await fetch('http://127.0.0.1:9333/json/version', { signal: AbortSignal.timeout(1500) });
  if (!r.ok) throw new Error('down');
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const jitter = async () => {};
  const KNOWN = [[/aspiraci/i, '7000000'], [/inteligencia artificial/i, 'Sí']];
  const answerKq = (q) => (KNOWN.find(([re]) => re.test(q)) || [])[1] ?? null;
  await page.setContent(CONV);
  let res = await fillConversational(page, { steps: 3, answerKq, jitter });
  const vals = await page.locator('[data-kq-answer-hidden]').evaluateAll((ns) => ns.map((n) => n.value));
  eq('open step typed + Sí/No step answered by clicking the option', vals.slice(0, 2), ['7000000', 'Sí']);
  eq('unknown question → pause at step 2', [res.at, res.unknown[0]?.why, res.unknown[0]?.label], [2, 'UNKNOWN', '¿Cuál es tu signo zodiacal?']);
  eq('options of an answered step are not listed for the next one', res.unknown[0]?.options, []);
  eq('send stays hidden while a step is empty', await page.locator('a[data-apply-ac-kq]').isVisible(), false);
  // resume from the paused step with the user's answer
  res = await fillConversational(page, { steps: 3, startAt: res.at, answerKq: (q) => /zodiacal/.test(q) ? 'Prefiero no responder' : answerKq(q), jitter });
  eq('resume fills the paused step → send visible', [res.unknown.length, await page.locator('a[data-apply-ac-kq]').isVisible()], [0, true]);
  // an answer that matches no option on a step that ignores typing → pause WITH the options seen
  await page.setContent(CONV);
  res = await fillConversational(page, { steps: 3, answerKq: (q) => /aspiraci/.test(q) ? '7000000' : /inteligencia/.test(q) ? 'Tal vez' : null, jitter });
  eq('no matching option → TYPE_MISMATCH with the options listed', [res.at, res.unknown[0]?.why, res.unknown[0]?.options.includes('Sí')], [1, 'TYPE_MISMATCH', true]);
  // legacy radios
  await page.setContent(`<form form-apply-kq><div div-kq><label>¿Nivel académico?</label><label><input type="radio" name="a">Técnico</label><label><input type="radio" name="a">Profesional universitario</label></div>
    <div div-kq><label>¿Algo más?</label><textarea></textarea></div></form>`);
  const un = await fillLegacy(page, { answerKq: (q) => /nivel/i.test(q) ? 'Profesional' : null, jitter });
  eq('legacy: radio picked by prefix, open field left for the user', [await page.locator('input[type=radio]').nth(1).isChecked(), un.map((u) => u.why)], [true, ['UNKNOWN']]);
  await ctx.close(); await browser.close();
} catch (e) { console.log(`· automation Chrome not up — browser tests skipped (${e.message})`); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
