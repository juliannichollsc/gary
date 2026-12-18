// computrabajo-kq.mjs — Computrabajo employer questionnaire ("KillerQuestions") filler, shared by
// computrabajo-apply.mjs (normal run + --resume). Computrabajo ONLY — no other engine imports it.
//
// Two layouts (both mapped live): LEGACY form (all questions at once: textarea OpenQuestion / radios ClosedQuestion)
// and CONVERSATIONAL (ConversationVariant=A, 2026-11-10: one question per step, [data-div-kq-id] + label
// [data-kq-question-text] + hidden [data-kq-answer-hidden]; the answer goes into the chat box #inputText + Enter).
// 2026-12-16 (incident: "¿Tienes experiencia en desarrollo de inteligencia artificial?" → the typed "Sí" was NOT
// accepted 3×, the offer was sent by hand): when the typed answer doesn't fill the step's hidden input, the filler
// looks for a VISIBLE OPTION in the questionnaire whose text matches the answer (Sí/No, levels, ranges…) and clicks it.
// Anything still unanswered → the caller PAUSES on that step (tab kept, pending file, ⏸ line) — never guesses, never
// sends with an empty step. Each pause records the options it saw, so an unmapped widget is visible in the pending file.
export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// answer text ↔ option text: exact, prefix either way, or the same yes/no polarity.
export function optionMatches(optText, answer) {
  const t = norm(optText).replace(/[.!¡¿?]+$/g, ''), v = norm(answer).replace(/[.!¡¿?]+$/g, '');
  if (!t || !v) return false;
  if (t === v || t.startsWith(v) || v.startsWith(t)) return true;
  const yes = /^(si|sí|yes|claro|correcto)\b/, no = /^(no)\b/;
  return (yes.test(v) && yes.test(t)) || (no.test(v) && no.test(t));
}

// Visible, clickable option-like elements inside the questionnaire (never the send / back links, never the chat box).
// `step` = index of the current conversational step: options inside ANOTHER step (already answered) don't count.
async function visibleOptions(page, step = null) {
  return page.evaluate((step) => {
    const form = document.querySelector('[form-apply-kq]');
    if (!form) return [];
    const sels = 'button, [role=button], [role=option], [role=radio], label, li, a, [class*="option" i], [class*="answer" i], [data-kq-option], [data-option]';
    const out = [], seen = new Set();
    for (const el of form.querySelectorAll(sels)) {
      if (el.matches('a[data-apply-ac-kq], a[back-show-detail-container-click], [data-kq-question-text]') || el.closest('[data-kq-question-text]')) continue;
      if (el.querySelector(sels)) continue;                     // a container of options ("Sí No"), not an option
      const own = el.closest('[data-div-kq-id]');
      if (step != null && own && own.getAttribute('data-div-kq-id') !== String(step) && own !== document.querySelectorAll('[form-apply-kq] [data-div-kq-id]')[step]) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
      const t = (el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 80 || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
    return out;
  }, step).catch(() => []);
}
async function clickOption(page, answer, step = null) {
  const opts = await visibleOptions(page, step);
  const v = norm(answer);
  const hit = opts.find((o) => norm(o) === v) || opts.find((o) => optionMatches(o, answer));   // exact first
  if (!hit) return { clicked: false, options: opts };
  const scope = step != null ? page.locator('[form-apply-kq] [data-div-kq-id]').nth(step) : page.locator('[form-apply-kq]');
  let loc = scope.getByText(hit, { exact: true }).last();
  if (!(await loc.count())) loc = page.locator('[form-apply-kq]').getByText(hit, { exact: true }).last();
  await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  await loc.click({ timeout: 5000 }).catch(() => {});
  return { clicked: true, option: hit, options: opts };
}

// CONVERSATIONAL: answer steps [startAt, steps). → { unknown: [] } when every step took an answer, else
// { unknown: [{ label, step, why, answerTried?, options }], at } — the caller pauses there.
export async function fillConversational(page, { steps, startAt = 0, answerKq, jitter }) {
  for (let i = startAt; i < steps; i++) {
    const step = page.locator('[form-apply-kq] [data-div-kq-id]').nth(i);
    await step.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    await jitter(2500, 4500);                                   // the label is "typed" in — let it settle
    const q = ((await step.locator('label').first().getAttribute('data-kq-question-text').catch(() => '')) ||
               (await step.locator('label').first().innerText().catch(() => ''))).replace(/\s+/g, ' ').trim();
    const hidden = step.locator('[data-kq-answer-hidden]');
    if ((await hidden.inputValue().catch(() => '')).trim()) continue;   // already answered (resume)
    const ans = answerKq(q);
    if (ans == null || !String(ans).trim()) return { unknown: [{ label: q, step: i, why: 'UNKNOWN', options: await visibleOptions(page, i) }], at: i };
    const box = page.locator('#inputText');
    if (await box.isVisible().catch(() => false) && await box.isEditable().catch(() => false)) {
      await box.pressSequentially(String(ans), { delay: 30 + Math.random() * 50 });
      await page.keyboard.press('Enter');
      await jitter(2500, 4500);
    }
    if (!(await hidden.inputValue().catch(() => '')).trim()) {   // typed answer not taken → the step wants an OPTION
      const c = await clickOption(page, ans, i);
      if (c.clicked) await jitter(2500, 4500);
      if (!(await hidden.inputValue().catch(() => '')).trim()) {
        return { unknown: [{ label: q, step: i, why: c.clicked ? 'STEP_NOT_ACCEPTED' : (c.options.length ? 'TYPE_MISMATCH' : 'STEP_NOT_ACCEPTED'), answerTried: String(ans), options: c.options }], at: i };
      }
    }
  }
  return { unknown: [] };
}

// LEGACY: every [div-kq] at once (textarea / radios). Already-filled fields are kept (resume-safe).
export async function fillLegacy(page, { answerKq, jitter }) {
  const unknown = [];
  for (const d of await page.locator('[form-apply-kq] [div-kq]').all()) {
    const q = (await d.locator('label').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    const ans = answerKq(q);
    const ta = d.locator('textarea, input[type=text]');
    const radios = d.locator('input[type=radio]');
    if (await ta.count()) {
      if (await ta.first().inputValue()) continue;
      if (ans == null) { unknown.push({ label: q, why: 'UNKNOWN', accepts: 'texto libre' }); continue; }
      await ta.first().pressSequentially(ans, { delay: 30 + Math.random() * 50 });
    } else if (await radios.count()) {
      if (await radios.evaluateAll((ns) => ns.some((n) => n.checked))) continue;
      const options = await radios.evaluateAll((ns) => ns.map((n) => n.closest('label')?.innerText?.trim()).filter(Boolean));
      let ok = false;
      if (ans != null) for (const r of await radios.all()) {
        if (optionMatches(await r.evaluate((n) => n.closest('label')?.innerText || ''), ans)) { await r.evaluate((n) => n.closest('label').click()); ok = true; break; }
      }
      if (!ok) unknown.push({ label: q, why: ans == null ? 'UNKNOWN' : 'TYPE_MISMATCH', answerTried: ans ?? undefined, options });
    }
    await jitter(400, 1000);
  }
  return unknown;
}
