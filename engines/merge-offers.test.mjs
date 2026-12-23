// Offline test for engines/merge-offers.mjs (0 tokens, no files touched): node engines/merge-offers.test.mjs
import { urlKey, rowLine, mergeRows, updateMetrics, expireRows, parseRow, joinModel, rowDate } from './merge-offers.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

// Parallel hunt (2026-12-22): tokens/total ADD per terminal, models joined once.
u = updateMetrics(MET, { session: '2026-12-17T10:30', addTokens: 50, addTotal: 7, model: 'gemini-x' });
eq('metrics: --add-tokens/--add-total add, model joined', [parseRow(u.line).tokens, parseRow(u.line).total, parseRow(u.line).model], [150, 57, 'm+gemini-x']);
eq('joinModel: unknown replaced, no duplicates', [joinModel('unknown', 'a'), joinModel('a+b', 'a'), joinModel('a', '')], ['a', 'a+b', 'a']);

// 6 terminals merging AT THE SAME TIME into the same stores (temp dir — the real data/ is never touched):
// without the hunt-stores mutex the last writer wins and rows / metric counts are lost.
const dir = mkdtempSync(path.join(tmpdir(), 'gary-merge-'));
const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'merge-offers.mjs');
mkdirSync(path.join(dir, 'data'), { recursive: true });
writeFileSync(path.join(dir, 'data/offers-master.md'), '# map\n\n## CANAL D — Himalayas\n\n## CANAL Web\n');
writeFileSync(path.join(dir, 'data/metrics.md'), '## Hunts\n');
const N = 6, PER = 5;
await Promise.all(Array.from({ length: N }, (_, w) => {
  const rows = Array.from({ length: PER }, (_, i) => ({ channel: 'Himalayas', status: ' ', company: `C${w}-${i}`, role: 'Dev', score: 4, url: `https://himalayas.app/jobs/w${w}-${i}` }));
  writeFileSync(path.join(dir, `rows-${w}.json`), JSON.stringify({ rows }));
  return new Promise((res) => spawn(process.execPath, [ENGINE, '--rows', `rows-${w}.json`, '--session', '2026-12-22T10:00', '--add-tokens', '10'], { cwd: dir, stdio: 'ignore' }).on('close', res));
}));
const mapRows = readFileSync(path.join(dir, 'data/offers-master.md'), 'utf8').split('\n').filter((l) => l.startsWith('- [ ]')).length;
const row = parseRow(readFileSync(path.join(dir, 'data/metrics.md'), 'utf8').split('\n').find((l) => l.startsWith('- 2026-12-22T10:00')) || '');
eq('parallel merge: no row and no count lost (6 writers at once)', [mapRows, row?.by.Himalayas, row?.tokens], [N * PER, N * PER, N * 10]);
rmSync(dir, { recursive: true, force: true });

// Owner decision 2026-12-23: every pending row >7 days expires (not only title-only), Web / Web local never.
const MAP2 = ['## CANAL D — Himalayas',
  '- [ ] **A** — Dev — 4.2 — https://h.app/1 — remoto · Himalayas 2026-12-10',
  '- [ ] **B** — Dev — 4.0 — https://h.app/2 — publicada 2026-12-01 · filt: 2026-12-20',
  '- [ ] **C** — Dev — 4.0 — https://h.app/3 — remoto · Himalayas 2026-12-20',
  '- [ ] **D** — Dev — 4.0 — https://h.app/4 — sin fecha',
  '- [x] **E** — Dev — 4.0 — https://h.app/5 — aplicada 2026-12-01',
  '- [~] **F** — Dev — 4.0 — https://h.app/6 — flag 2026-12-01',
  '## CANAL Web', '- [ ] **G** — Dev — 4 — https://g.io/1 — filt:2026-11-01',
  '## CANAL Web local', '- [ ] **H** — Contacto — https://h.io — borrador 2026-12-01'].join('\n');
const e2 = expireRows(MAP2, 7, '2026-12-23');
eq('expire: every pending >7 d (card date, posted date beats filt), never undated/applied/flag/Web/Web local',
  [e2.expired, ...['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((c) => e2.text.split('\n').find((l) => l.includes(`**${c}**`)).slice(0, 5))],
  [2, '- [x]', '- [x]', '- [ ]', '- [ ]', '- [x]', '- [~]', '- [ ]', '- [ ]']);
eq('rowDate: posted › filt › latest other, never an "intento" date', [rowDate('x publicada 2026-12-01 filt: 2026-12-20'), rowDate('x filt:2026-12-05 2026-12-09'), rowDate('x intento 2026-12-22 · 2026-12-02'), rowDate('x')], ['2026-12-01', '2026-12-05', '2026-12-02', null]);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
