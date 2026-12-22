// Offline test for engines/merge-offers.mjs (0 tokens, no files touched): node engines/merge-offers.test.mjs
import { urlKey, rowLine, mergeRows, updateMetrics, expireRows, parseRow } from './merge-offers.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

eq('urlKey drops tracking, keeps the offer id', urlKey('https://co.indeed.com/viewjob?jk=abc123&from=serp&utm_source=x'), 'co.indeed.com/viewjob?jk=abc123');
eq('urlKey trailing slash + www', urlKey('https://www.linkedin.com/jobs/view/42/?trk=a'), 'linkedin.com/jobs/view/42');
eq('rowLine escapes the field separator', rowLine({ status: ' ', company: 'Acme — Labs', role: 'Dev', score: 4.1, url: 'https://x.io/1', notes: 'remoto LATAM' }), '- [ ] **Acme – Labs** — Dev — 4.1 — https://x.io/1 — remoto LATAM');

const MAP = ['# map', '', '## CANAL D — Himalayas', '- [ ] **Old** — Dev — 4.0 — https://himalayas.app/jobs/old — x', '', '## CANAL ATS', '_(not run — placeholder)_', '', '## CANAL Web', '- [ ] **W** — r — 4 — https://w.io/1 — filt:2026-01-01', ''].join('\n');
const m = mergeRows(MAP, [
  { channel: 'Himalayas', status: ' ', company: 'New', role: 'Backend', score: 4.5, url: 'https://himalayas.app/jobs/new?utm=1', notes: 'remoto' },
  { channel: 'Himalayas', status: ' ', company: 'Old', role: 'Dev', score: 4, url: 'https://himalayas.app/jobs/old' },
  { channel: 'ATS', status: ' ', company: 'Gh', role: 'Eng', titleOnly: true, url: 'https://boards.greenhouse.io/gh/jobs/1', notes: 'filt:2026-12-01 _(ATS: solo título, sin WebFetch)_' },
  { channel: 'Bolsas', status: ' ', company: 'B', role: 'Dev', titleOnly: true, url: 'https://www.elempleo.com/co/x-1', notes: 'Bolsas (elempleo) — filt:2026-12-17' },
]);
eq('merge: 3 added, 1 duplicate', [m.added.length, m.dup.map((d) => d.why)], [3, ['already in the map']]);
const L = m.text.split('\n');
eq('merge: row lands at the end of its section', L[L.indexOf('## CANAL D — Himalayas') + 2].startsWith('- [ ] **New** — Backend — 4.5'), true);
eq('merge: placeholder removed, title-only row gets s/JD', L[L.indexOf('## CANAL ATS') + 1], '- [ ] **Gh** — Eng — s/JD — https://boards.greenhouse.io/gh/jobs/1 — filt:2026-12-01 _(ATS: solo título, sin WebFetch)_');
eq('merge: missing section created before CANAL Web', L.indexOf('## CANAL Bolsas') > 0 && L.indexOf('## CANAL Bolsas') < L.indexOf('## CANAL Web'), true);

const MET = ['## Hunts', '- 2026-12-17T10:30 — m — tokens=100 — total=50 — real=6 — LinkedIn:0, Gmail:4, Indeed:0, GetOnBoard:0, Himalayas:0, Computrabajo:0, Dice:0, Hireline:0, Glassdoor:0, Dover:0, ATS:2, Web:0', ''].join('\n');
let u = updateMetrics(MET, { session: '2026-12-17T10:30', add: { Himalayas: 1, Bolsas: 1 } });
eq('metrics: add + Bolsas column + real recomputed', parseRow(u.line.slice(0)), { date: '2026-12-17T10:30', model: 'm', tokens: 100, total: 50, real: 8, by: { LinkedIn: 0, Gmail: 4, Indeed: 0, GetOnBoard: 0, Himalayas: 1, Computrabajo: 0, Dice: 0, Hireline: 0, Glassdoor: 0, Dover: 0, ATS: 2, Bolsas: 1, Web: 0, 'Web local': 0 }, extra: [] });
u = updateMetrics(MET, { session: '2026-12-17T10:30', set: { Gmail: 60 } });
eq('metrics: real > total is reported', /real=62 > total=50/.test(u.warn), true);
u = updateMetrics('## Hunts\n', { session: '2026-12-18T08:00', set: { LinkedIn: 3 }, total: 10, model: 'm' });
eq('metrics: new row appended with every column', u.line, '- 2026-12-18T08:00 — m — tokens=0 — total=10 — real=3 — LinkedIn:3, Gmail:0, Indeed:0, GetOnBoard:0, Himalayas:0, Computrabajo:0, Dice:0, Hireline:0, Glassdoor:0, Dover:0, ATS:0, Bolsas:0, Web:0, Web local:0');

u = updateMetrics(MET, { session: '2026-12-17T10:30', add: { Torre: 2 } });
eq('metrics: a new channel gets its own column after the fixed ones', [u.line.endsWith('ATS:2, Bolsas:0, Web:0, Web local:0, Torre:2'), parseRow(u.line).real], [true, 8]);
u = updateMetrics(u.text, { session: '2026-12-17T10:30', add: { Gmail: 1 } });
eq('metrics: an extra column survives later updates, order kept', [u.line.endsWith('Web local:0, Torre:2'), parseRow(u.line).real], [true, 9]);

const ex = expireRows(m.text, 7, '2026-12-17');
eq('expire: old title-only row → [x], fresh one and Web untouched', [ex.expired, /- \[x\] \*\*Gh\*\*.*fuera de la ventana de 7 días$/m.test(ex.text), /- \[ \] \*\*B\*\*/.test(ex.text), /- \[ \] \*\*W\*\*/.test(ex.text)], [1, true, true, true]);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
