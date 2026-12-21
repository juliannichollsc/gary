// Offline test for engines/torre-jobs.mjs (0 tokens, no network, neutral sample data): node engines/torre-jobs.test.mjs
import { offerUrl, placeText, matchOf, compText, judge, toJob, ageDays } from './torre-jobs.mjs';
import { buildGates } from './offer-reader.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const NOW = Date.UTC(2026, 11, 17, 12);
const G = buildGates({ titles: ['Backend Developer'], city: 'Valparaíso', locations: [{ loc: 'Chile' }, { loc: 'Latin America' }, { loc: 'United States', market: true }],
  positive: ['python'], reject: [{ re: '\\b(junior|intern)\\b', why: 'junior/entry' }] });
const base = { id: 'Ab12Cd34', objective: 'Senior Backend Engineer', status: 'open', remote: true, created: '2026-12-15T10:00:00.000Z',
  place: { remote: true, anywhere: true, locationType: 'remote_anywhere', location: [] }, organizations: [{ name: 'Acme Labs' }],
  compensation: { visible: true, data: { currency: 'USD', minAmount: 3000, maxAmount: 4000, periodicity: 'monthly', negotiable: true } },
  _meta: { scorer: { score: 0.42, max: 1 } }, quickApply: true, external: false, tagline: 'Build APIs.' };
eq('canonical post URL', offerUrl(base), 'https://torre.ai/post/Ab12Cd34');
eq('remote anywhere', placeText(base), 'Remote (anywhere)');
eq('match from Torre scorer', matchOf(base), { min: 42, max: 100 });
eq('compensation text', compText(base), 'USD 3K–4K/monthly (negotiable)');
eq('age in days', ageDays(base.created, NOW), 2);
eq('"submit your quote" (0 amounts) → no fake USD 0', compText({ ...base, compensation: { visible: true, data: { currency: 'USD', minAmount: 0, maxAmount: 0, periodicity: 'hourly', negotiable: true } } }), 'negotiable');
eq('fresh remote-anywhere offer kept', judge(base, G, { now: NOW }).keep, true);
eq('open but old → stale (not mapped)', judge({ ...base, created: '2026-10-03T06:00:00.000Z' }, G, { now: NOW }).stale, true);
eq('closed → out', judge({ ...base, status: 'closed' }, G, { now: NOW }).out, 'status closed');
eq('deadline passed → out', judge({ ...base, deadline: '2026-12-01T00:00:00.000Z' }, G, { now: NOW }).out, 'deadline passed');
eq('title reject', judge({ ...base, objective: 'Junior Backend Engineer' }, G, { now: NOW }).out, 'title: junior/entry');
eq('remote locked to another country → out', /region-locked/.test(judge({ ...base, place: { remote: true, anywhere: false, locationType: 'remote_country' }, locations: [{ name: 'Canada' }] }, G, { now: NOW }).out || ''), true);
eq('remote in the user region → kept', judge({ ...base, place: { remote: true, anywhere: false, locationType: 'remote_country' }, locations: [{ name: 'Chile' }] }, G, { now: NOW }).keep, true);
eq('on-site outside the user city → out', /fuera de/.test(judge({ ...base, remote: false, place: { remote: false, locationType: 'onsite' }, locations: [{ name: 'Lima, Peru' }] }, G, { now: NOW }).out || ''), true);
eq('--min-match filters', judge(base, G, { now: NOW, minMatch: 60 }).out, 'match 42% < 60%');
const j = toJob(base, '');
eq('job row: map only, quick-apply only as a label', [j.apply, j.quickApply, j.match, j.company], ['manual', true, '42–100%', 'Acme Labs']);
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
