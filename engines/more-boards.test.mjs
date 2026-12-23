// Offline regression test for the "Más conexiones" boards (2026-12-17): node engines/more-boards.test.mjs
// 0 tokens, NO navigation. It evaluates the self-contained MORE-BOARDS block of engines/board-sweep.mjs (the engine itself
// can't be imported: it attaches to Chrome at load) and checks, for every new adapter: searchUrl = https on the right host
// with the keyword · jobHref matches a sample detail URL and rejects the search URL · the card helpers; then the generic
// link extractor on engines/fixtures/boards/link-board.html — in an ISOLATED context of the automation Chrome with
// page.setContent() (skipped when the Chrome isn't up), like engines/offer-reader.test.mjs. Also checks the registry /
// Sidebar / runner / Rust channel names stay in sync for the new sites.
import { readFileSync } from 'node:fs';
import { CONNECTIONS } from './connections.mjs';

let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

const src = readFileSync('engines/board-sweep.mjs', 'utf8');
const begin = src.indexOf('// ── MORE-BOARDS BEGIN'), end = src.indexOf('// ── MORE-BOARDS END');
if (begin < 0 || end < begin) { console.error('✗ MORE-BOARDS markers not found in engines/board-sweep.mjs'); process.exit(1); }
const block = `const MAX_AGE = 7; const CFG = { workType: '1,2', city: 'Springfield' };\n${src.slice(begin, end)}\nexport { MORE_BOARDS, linkBoardExtract, linkCardAge, linkCardKeep };`;
const { MORE_BOARDS, linkBoardExtract, linkCardAge, linkCardKeep } = await import(`data:text/javascript,${encodeURIComponent(block)}`);

// key → [Conexiones name, host, sample job-detail URL] (samples follow each site's known pattern — unverified live)
const SITES = {
  wttj: ['Welcome to the Jungle', 'www.welcometothejungle.com', 'https://www.welcometothejungle.com/en/companies/acme/jobs/senior-developer_paris'],
  occ: ['OCC Mundial', 'www.occ.com.mx', 'https://www.occ.com.mx/empleo/oferta/19876543-desarrollador-backend/'],
  bumeran: ['Bumeran', 'www.bumeran.com.ar', 'https://www.bumeran.com.ar/empleos/desarrollador-backend-acme-1116012345.html'],
  laborum: ['Laborum', 'www.laborum.cl', 'https://www.laborum.cl/empleos/desarrollador-backend-acme-1116012345.html'],
  catho: ['Catho', 'www.catho.com.br', 'https://www.catho.com.br/vagas/desenvolvedor-backend/27654321/'],
  // 2026-12-18 — chiletrabajos / trabajando / tecoloco samples are REAL detail URLs read from their public pages
  zonajobs: ['ZonaJobs', 'www.zonajobs.com.ar', 'https://www.zonajobs.com.ar/empleos/desarrollador-backend-acme-1116012345.html'],
  multitrabajos: ['Multitrabajos', 'www.multitrabajos.com', 'https://www.multitrabajos.com/empleos/desarrollador-backend-acme-1116012345.html'],
  chiletrabajos: ['Chiletrabajos', 'www.chiletrabajos.cl', 'https://www.chiletrabajos.cl/trabajo/analista-desarrollador-a-senior-oracle-informix-2-vacantes-3944689'],
  trabajando: ['Trabajando', 'www.trabajando.cl', 'https://www.trabajando.cl/trabajo/6161935-administrador-a-de-redes-sociales-marketing-digital-y-e-commerce'],
  infojobsbr: ['InfoJobs Brasil', 'www.infojobs.com.br', 'https://www.infojobs.com.br/vaga-de-desenvolvedor-backend-em-sao-paulo__1234567.aspx'],
  konzerta: ['Konzerta', 'www.konzerta.com', 'https://www.konzerta.com/empleos/desarrollador-backend-acme-1116012345.html'],
  tecoloco: ['Tecoloco', 'www.tecoloco.com', 'https://www.tecoloco.co.cr/1135761/arquitecto-de-software.aspx'],
  ziprecruiter: ['ZipRecruiter', 'www.ziprecruiter.com', 'https://www.ziprecruiter.com/c/Acme/Job/Senior-Developer/-in-Remote?jid=abc123'],
  infojobs: ['InfoJobs', 'www.infojobs.net', 'https://www.infojobs.net/madrid/desarrollador-backend/of-i1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c'],
  stepstone: ['StepStone', 'www.stepstone.de', 'https://www.stepstone.de/stellenangebote--Senior-Developer-Berlin-Acme--12345678-inline.html'],
  seek: ['SEEK', 'www.seek.com.au', 'https://www.seek.com.au/job/81234567?type=standard'],
  naukri: ['Naukri', 'www.naukri.com', 'https://www.naukri.com/job-listings-senior-developer-acme-bengaluru-5-to-8-years-121224001234'],
};
const MANUAL = { wellfound: 'Wellfound', torre: 'Torre', magneto: 'Magneto', tecla: 'Tecla', vanhack: 'VanHack' };   // torre / wellfound / magneto: own engines

eq('every MORE-BOARDS adapter is covered', Object.keys(MORE_BOARDS).sort(), [...Object.keys(SITES), ...Object.keys(MANUAL)].sort());
const KW = 'React Developer';
for (const [key, [conn, host, sample]] of Object.entries(SITES)) {
  const S = MORE_BOARDS[key];
  const u1 = new URL(S.searchUrl(KW, 1)), u2 = S.searchUrl(KW, 2);
  eq(`${key}: searchUrl https on ${host} with the keyword`, [u1.protocol, u1.host, /react/i.test(u1.href) && /developer/i.test(u1.href)], ['https:', host, true]);
  eq(`${key}: jobHref matches a detail URL`, S.jobHref.test(sample), true);
  eq(`${key}: jobHref rejects the search URLs (page 1 + 2)`, [S.jobHref.test(u1.href), S.jobHref.test(u2)], [false, false]);
  eq(`${key}: beta + needsSession = its Conexiones name + map-only extractor`, [S.beta, S.needsSession, typeof S.extract, !!CONNECTIONS.find((c) => c.site === conn)], [true, conn, 'string', true]);
  eq(`${key}: lock host = registrable domain of the connection`, CONNECTIONS.find((c) => c.site === conn).host.endsWith(S.host), true);
}
for (const [key, conn] of Object.entries(MANUAL)) {
  const S = MORE_BOARDS[key];
  eq(`${key}: manual hand-off (no mapping), Conexiones ${conn}`, [!!S.manual, S.needsSession, !!S.searchUrl, !!CONNECTIONS.find((c) => c.site === conn)], [true, conn, false, true]);
}

// card helpers (pure)
eq('cardAge: today / yesterday / 3 days / hace 2 días / vor 2 Wochen / 30+ days / unknown',
  ['Today', 'Yesterday', '3 days ago', 'hace 2 días', 'vor 2 Wochen', '30+ days ago', 'Acme'].map(linkCardAge), [0, 1, 3, 2, 14, 30, null]);
eq('cardKeep: remote card kept', linkCardKeep({ title: 'Dev', location: 'Remote' }, { workType: '2' }), null);
eq('cardKeep: on-site card in the user\'s city kept when on-site is accepted', linkCardKeep({ title: 'Dev', location: 'Springfield, Northland' }, { workType: '1,2', city: 'Springfield' }), null);
eq('cardKeep: on-site elsewhere dropped', linkCardKeep({ title: 'Dev', location: 'Shelbyville' }, { workType: '1,2', city: 'Springfield' }) !== null, true);
eq('cardKeep: remote-only user drops non-remote cards', linkCardKeep({ title: 'Dev', location: 'Springfield' }, { workType: '2', city: 'Springfield' }) !== null, true);
eq('remote-filter adapters carry no cardKeep; others do', ['wellfound', 'occ', 'catho', 'seek'].map((k) => !!MORE_BOARDS[k].cardKeep), [false, false, true, true]);

// registry ↔ Sidebar ↔ runner ↔ Rust stay in sync for the new sites
const beta = CONNECTIONS.filter((c) => c.beta);
eq('registry: 18 beta connections (generic, "NEW 2026-12-17/18") + Torre mapped with its session-API rule', [beta.length, beta.every((c) => c.generic && /^NEW 2026-12-1[78]/.test(c.why)), !!CONNECTIONS.find((c) => c.site === 'Torre' && c.api && !c.generic)], [18, true, true]);
eq('registry: WTTJ + Magneto mapped with yes-markers (2026-12-18), Magneto prefers a /<cc>/ tab', ['Welcome to the Jungle', 'Magneto'].map((n) => { const c = CONNECTIONS.find((x) => x.site === n); return !!c?.yes && !c.generic; }).concat([CONNECTIONS.find((x) => x.site === 'Magneto').tabPath.test('/co/trabajos/buscar/x'), CONNECTIONS.find((x) => x.site === 'Magneto').tabPath.test('/')]), [true, true, true, false]);
eq('Xpert Direct retired (2026-12-18)', [CONNECTIONS.some((c) => /xpert/i.test(c.site)), 'xpertdirect' in MORE_BOARDS], [false, false]);
const sidebar = readFileSync('src/components/Sidebar.tsx', 'utf8');
eq('Sidebar lists every beta connection with beta: true', beta.every((c) => new RegExp(`site: "${c.site}", url: "${c.loginUrl.replace(/[.?]/g, '\\$&')}"[^}]*beta: true`).test(sidebar)), true);
// 2026-12-23: the key → channel map moved to engines/_more-boards.mjs (region lanes m1/m2 of hunt-runner).
const moreBoards = readFileSync('engines/_more-boards.mjs', 'utf8');
eq('hunt-runner (via _more-boards) knows every adapter key → channel', Object.entries({ ...Object.fromEntries(Object.entries(SITES).map(([k, v]) => [k, v[0]])), ...MANUAL }).every(([k, ch]) => moreBoards.includes(`${k}: { channel: '${ch}'`)), true);
const rust = readFileSync('src-tauri/src/data.rs', 'utf8');
eq('Rust channel_of names every new channel', beta.every((c) => rust.includes(`Some("${c.site}")`)), true);

// in-page extraction (only if the automation Chrome is up — local content in an isolated context, no navigation)
let browser = null;
try {
  const r = await fetch('http://127.0.0.1:9333/json/version', { signal: AbortSignal.timeout(1500) });
  if (r.ok) { const { chromium } = await import('playwright'); browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); }
} catch { /* not up */ }
if (!browser) console.log('· automation Chrome not up — browser extraction test skipped');
else {
  const ctx = await browser.newContext({ acceptDownloads: false });
  try {
    const page = await ctx.newPage();
    await page.setContent(readFileSync('engines/fixtures/boards/link-board.html', 'utf8'));
    const cards = await page.evaluate(`(${linkBoardExtract.toString()})(${JSON.stringify({ href: '^https://board\\.example/jobs/\\d+-[^/?#]+', flags: 'i', keepParams: [] })})`);
    eq('browser: 3 visible offers, duplicates + hidden/aria-hidden/transparent decoys skipped', cards.map((c) => c.url), [
      'https://board.example/jobs/1001-senior-backend-developer', 'https://board.example/jobs/1002-data-engineer', 'https://board.example/jobs/1003-qa-analyst']);
    eq('browser: title from the anchor / heading (generic "Ver oferta" ignored)', cards.map((c) => c.title), ['Senior Backend Developer', 'Data Engineer', 'QA Analyst']);
    eq('browser: company / location / posted / salary from the card lines', cards.map((c) => [c.company, c.location, c.posted, c.salary]), [
      ['Acme Corp', 'Remote', '3 days ago', '$5,000 / month'], ['Beta Labs', 'Springfield, Northland', 'hace 2 días', ''], ['Gamma Soft', 'Hybrid', 'Today', '']]);
    eq('browser: an adapter\'s own extract string evaluates (0 cards on a foreign page)', (await page.evaluate(MORE_BOARDS.seek.extract)).length, 0);
    eq('browser: isolated context has no cookies (no session)', (await ctx.cookies()).length, 0);
  } catch (e) { fail++; console.log(`✗ browser extraction threw: ${e.message.split('\n')[0]}`); }
  finally { await ctx.close().catch(() => {}); await browser.close().catch(() => {}); }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
