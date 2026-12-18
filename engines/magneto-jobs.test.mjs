// Offline test for engines/magneto-jobs.mjs (2026-12-18): node engines/magneto-jobs.test.mjs — 0 tokens, NO navigation.
// Synthetic rows in the shape of the JSON the Magneto app fetches (api.magneto365.com/jobs/v1/jobs/search) + a made-up
// user config → judge() / toRow() / searchUrl(). Nothing about a real user here.
import { judge, toRow, searchUrl, slugOf, daysSince } from './magneto-jobs.mjs';
import { buildGates } from './offer-reader.mjs';

let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const NOW = Date.parse('2026-12-18T12:00:00Z');
const ago = (d) => new Date(NOW - d * 86400000).toISOString();
const CFG = { titles: ['Backend Developer'], positive: ['node', 'react', 'typescript'], reject: [{ re: '\\bjunior\\b', why: 'junior/entry' }],
  city: 'Springfield', workType: '1,2,3', locations: [{ loc: 'Colombia' }] };
const G = buildGates(CFG, { maxAge: 7 });
const base = { id: 1, jobSlug: 'desarrollador-backend-1', status: 'published', title: 'Desarrollador Backend Node', cities: ['Springfield'],
  isRemote: false, publishDate: ago(2), expirationDate: ago(-30), companyName: 'Acme', keywords: ['Node.js'], skills: [{ name: 'TypeScript' }],
  description: '<p>APIs con Node</p>', salary: 5000000, minSalary: 5000000, maxSalary: 0, currencyUnit: '$', currencyCode: 'COP', toAgree: false };
const J = (o) => judge({ ...base, ...o }, G, { maxAge: 7, cc: 'co', now: NOW });

eq('slug + path search URL (no query string: robots.txt Disallow /*?)', [slugOf('Desarrollador Full Stack Señor'), searchUrl('Desarrollador Full Stack', 'co')],
  ['desarrollador-full-stack-senor', 'https://www.magneto365.com/co/trabajos/buscar/desarrollador-full-stack']);
eq('on-site in the user\'s city, fresh, stack signal → keep', !!J({}).keep, true);
eq('remote in the user\'s country → keep', !!J({ isRemote: true, cities: ['Otherville'] }).keep, true);
eq('on-site in another city → out', J({ cities: ['Otherville'] }).out?.startsWith('on-site fuera de'), true);
eq('older than 7 days → stale', !!J({ publishDate: ago(12) }).stale, true);
eq('already applied → out', J({ isApplied: true }).out, 'ya aplicada (Magneto)');
eq('expired → out', J({ expirationDate: ago(1) }).out, 'expired');
eq('title reject (junior) → out', J({ title: 'Desarrollador Junior Node' }).out, 'title: junior/entry');
eq('no stack signal in title/keywords/skills/description → out', J({ title: 'Auxiliar de bodega', keywords: [], skills: [], description: 'inventarios' }).out, 'no required stack signal (off-CV)');
eq('unpublished → out', J({ status: 'closed' }).out, 'status closed');
const row = toRow({ ...base, isRemote: true, confidential: true }, 'backend', { note: '' }, 'co', NOW);
eq('row: url · confidential company · remote location · salary · days · manual',
  [row.url, row.company, row.location, row.salary, row.postedDays, row.apply],
  ['https://www.magneto365.com/co/empleos/desarrollador-backend-1', 'Confidencial', 'Remoto (Colombia)', '$ 5.000.000 COP', 2, 'manual']);
eq('row: "a convenir" salary', toRow({ ...base, toAgree: true }, 'k', {}, 'co', NOW).salary, 'A convenir');
eq('daysSince: unknown date → null', daysSince('', NOW), null);

console.log(fail ? `\n✗ ${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
