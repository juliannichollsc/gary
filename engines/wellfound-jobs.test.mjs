// Offline test for engines/wellfound-jobs.mjs (0 tokens; the DOM extractor runs on a local fixture in an isolated
// context of the automation Chrome if it's up — no navigation, no account): node engines/wellfound-jobs.test.mjs
import { postedDays, judge, EXTRACT } from './wellfound-jobs.mjs';
import { buildGates } from './offer-reader.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
eq('posted: today / yesterday / 3 days / 2 weeks / 3 months / a year', ['Posted today', 'POSTED YESTERDAY', 'Posted 3 days ago', 'Posted 2 weeks ago', 'POSTED 3 MONTHS AGO', 'Posted about a year ago', ''].map(postedDays), [0, 1, 3, 14, 90, 365, null]);
const G = buildGates({ titles: ['Backend Developer'], city: 'Valparaíso', locations: [{ loc: 'Chile' }, { loc: 'Latin America' }], positive: ['python'], reject: [{ re: '\\bjunior\\b', why: 'junior/entry' }] });
const card = { title: 'Senior Backend Engineer', locations: ['Remote only', 'Canada'], posted: 'Posted 2 days ago' };
eq('remote locked elsewhere → out (no eligibility banner)', /region-locked/.test(judge(card, G).out || ''), true);
eq('Wellfound eligibility banner → remote card kept', [judge(card, G, { eligible: true }).keep, judge(card, G, { eligible: true }).note], [true, 'Wellfound: acepta tu ubicación']);
eq('on-site outside the user city stays out even with the banner', /fuera de/.test(judge({ ...card, locations: ['Toronto'] }, G, { eligible: true }).out || ''), true);
eq('older than 7 d → stale', judge({ ...card, posted: 'Posted 3 months ago' }, G, { eligible: true }).stale, true);
eq('title reject', judge({ ...card, title: 'Junior Backend Engineer' }, G, { eligible: true }).out, 'title: junior/entry');

const HTML = `<div><div><a href="/company/acme-labs"><h2>Acme Labs</h2></a><a href="/company/acme-labs">Acme Labs Actively Hiring</a>
<div data-testid="job-listing-list"><header>Apply on Wellfound</header><div>
<a class="styles_component__x styles_jobLink__y" href="/jobs/1234567-senior-backend-engineer"><div><span class="styles_title__a">Senior Backend Engineer</span>
<span class="styles_locations__b"><span class="styles_location__c">Remote only</span><span class="styles_location__c">Chile</span><span class="styles_location__c">More</span></span>
<span class="styles_compensation__d">$90k – $120k</span></div><div><span>Posted 2 days ago</span></div></a>
<a class="styles_jobLink__y" href="/jobs/7654321-hidden" style="display:none"><span class="styles_title__a">Hidden</span></a></div></div></div></div>`;
try {
  const r = await fetch('http://127.0.0.1:9333/json/version', { signal: AbortSignal.timeout(1500) });
  if (!r.ok) throw new Error('down');
  const { chromium } = await import('playwright');
  const b = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const ctx = await b.newContext(); const p = await ctx.newPage();
  await p.setContent(HTML);
  const cards = await p.evaluate(EXTRACT);
  eq('extractor: one visible card, hidden skipped', cards.length, 1);
  eq('extractor: fields', [cards[0].id, cards[0].title, cards[0].company, cards[0].locations, cards[0].compensation, cards[0].posted, cards[0].applyOnWellfound],
    ['1234567', 'Senior Backend Engineer', 'Acme Labs', ['Remote only', 'Chile'], '$90k – $120k', 'Posted 2 days ago', true]);
  await ctx.close(); await b.close();
} catch (e) { console.log(`· automation Chrome not up — extractor test skipped (${e.message})`); }
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
