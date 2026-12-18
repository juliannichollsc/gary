// Offline regression test for the keyword job-board providers (0 tokens, no network): node engines/board-providers.test.mjs
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Never read the real user's key file from a test.
const KEYS_FILE = path.join(os.tmpdir(), `gary-test-source-keys-${process.pid}.json`);
process.env.GARY_SOURCE_KEYS_FILE = KEYS_FILE;
import simplyhired, { parsePage as shParse } from './providers/simplyhired.mjs';
import jooble, { toEpoch } from './providers/jooble.mjs';
import elempleo, { parsePage as eeParse, listingPath as eePath, ageDays } from './providers/elempleo.mjs';
import rwfa, { parseFeed as rwParse } from './providers/realworkfromanywhere.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const throwsAsync = async (name, fn, re) => { try { await fn(); eq(name, 'no error', String(re)); } catch (e) { eq(name, re.test(e.message), true); } };

// ── SimplyHired ──
const shHtml = readFileSync('engines/fixtures/simplyhired-search.html', 'utf8');
const sh = shParse(shHtml, 'https://www.simplyhired.com');
eq('simplyhired: sponsored dropped', sh.jobs.map((j) => j.title), ['Backend Engineer', 'Data Analyst', 'Nurse']);
eq('simplyhired: canonical job URL', sh.jobs[0].url, 'https://www.simplyhired.com/job/KEY1');
eq('simplyhired: remote attribute kept on a city location', sh.jobs[1].location, 'Austin, TX (Remote)');
eq('simplyhired: postedAt from dateOnIndeed', sh.jobs[0].postedAt, 1765411200000);
eq('simplyhired: next cursor', sh.next, 'CURSOR2');
eq('simplyhired: detect', Boolean(simplyhired.detect({ careers_url: 'https://www.simplyhired.com/search?l=remote' })), true);
eq('simplyhired: detect rejects other hosts', simplyhired.detect({ careers_url: 'https://evil.example/search' }), null);
await throwsAsync('simplyhired: no queries → refuses (candidate-agnostic)', () => simplyhired.fetch({ name: 'SimplyHired', careers_url: 'https://www.simplyhired.com/search?l=remote' }, {}), /no queries/);
const seen = [];
const ctx = { fetchText: async (u) => { seen.push(new URL(u).searchParams.get('q')); return shHtml; } };
const jobs = await simplyhired.fetch({ name: 'SimplyHired', careers_url: 'https://www.simplyhired.com/search?l=remote&t=7&s=d', queries: ['backend engineer'], pages: 1 }, ctx);
eq('simplyhired: fetch with a fake ctx (1 query × 1 page)', [seen, jobs.length], [['backend engineer'], 3]);
let blocked = false;
try { shParse('<html>Just a moment…</html>', 'https://www.simplyhired.com'); } catch (e) { blocked = Boolean(e.blocked); }
eq('simplyhired: page without results JSON = block signal', blocked, true);

// ── Jooble (api-key, optional) ──
delete process.env.GARY_JOOBLE_KEY;
const jEntry = { name: 'Jooble', careers_url: 'https://jooble.org/api/', remote: true, queries: ['backend engineer', 'remote data analyst'] };
eq('jooble: no key → [] (optional, no error)', await jooble.fetch(jEntry, {}), []);
await throwsAsync('jooble: key inside careers_url refused', () => jooble.fetch({ ...jEntry, careers_url: 'https://jooble.org/api/abc123' }, {}), /no key in it/);
eq('jooble: detect country site', Boolean(jooble.detect({ careers_url: 'https://uk.jooble.org/api/' })), true);
eq('jooble: zone-less updated read as UTC', toEpoch('2026-12-14T09:30:00.0000000'), Date.UTC(2026, 11, 14, 9, 30));
process.env.GARY_JOOBLE_KEY = 'test-key-1234567890';
const jCalls = [];
const jCtx = { fetchJson: async (u, o) => { jCalls.push([u, JSON.parse(o.body).keywords, o.method, JSON.parse(o.body).location, JSON.parse(o.body).ResultOnPage, JSON.parse(o.body).datecreatedfrom]); return { totalCount: 1, jobs: [{ id: 1, title: '<b>Backend</b> Engineer', link: 'https://jooble.org/desc/1', company: 'Acme Corp', location: 'Remote', updated: '2026-12-14T09:30:00.0000000' }] }; } };
const jJobs = await jooble.fetch(jEntry, jCtx);
eq('jooble: one POST per query, key only in the path', jCalls.map((c) => [c[0], c[1], c[2]]), [['https://jooble.org/api/test-key-1234567890', 'backend engineer remote', 'POST'], ['https://jooble.org/api/test-key-1234567890', 'remote data analyst', 'POST']]);
eq('jooble: no location by default, 50 results per page', [jCalls[0][3], jCalls[0][4]], ['', '50']);
eq('jooble: datecreatedfrom = today − 7 days', jCalls[0][5], new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10));
eq('jooble: job mapped (html stripped, postedAt)', jJobs[0], { title: 'Backend Engineer', url: 'https://jooble.org/desc/1', company: 'Acme Corp', location: 'Remote', postedAt: Date.UTC(2026, 11, 14, 9, 30) });
await throwsAsync('jooble: error message never carries the key', () => jooble.fetch(jEntry, { fetchJson: async (u) => { throw Object.assign(new Error(`HTTP 403: denied ${u}`), { status: 403 }); } }), /^(?!.*test-key-1234567890).*\*\*\*/);
delete process.env.GARY_JOOBLE_KEY;
writeFileSync(KEYS_FILE, JSON.stringify({ jooble: 'file-key-1234567890' }));
const fCalls = [];
await jooble.fetch(jEntry, { fetchJson: async (u) => { fCalls.push(u); return { jobs: [] }; } });
eq('jooble: key read from the user-only file (Settings)', fCalls[0], 'https://jooble.org/api/file-key-1234567890');
writeFileSync(KEYS_FILE, JSON.stringify({ jooble: 'us-key-1234567890', jooble_co: 'co-key-1234567890' }));
const cCalls = [];
await jooble.fetch({ ...jEntry, careers_url: 'https://co.jooble.org/api/' }, { fetchJson: async (u) => { cCalls.push(u); return { jobs: [] }; } });
eq('jooble: country site uses ITS key (jooble_co), never the US one', cCalls[0], 'https://co.jooble.org/api/co-key-1234567890');
eq('jooble: country site without its key → [] (no fallback to another country)', await jooble.fetch({ ...jEntry, careers_url: 'https://uk.jooble.org/api/' }, { fetchJson: async () => { throw new Error('must not call'); } }), []);
rmSync(KEYS_FILE, { force: true });

// ── elempleo (public SEO pages, Colombia — role-agnostic listing) ──
const NOW = Date.UTC(2026, 11, 15, 12);
const eeHtml = readFileSync('engines/fixtures/elempleo-search.html', 'utf8');
const ee = eeParse(eeHtml, 'https://www.elempleo.com', NOW);
eq('elempleo: ad slots skipped, offers parsed', ee.jobs.map((j) => j.title), ['Desarrollador backend', 'Analista de datos', 'Ingeniero QA']);
eq('elempleo: pagination read', [ee.page, ee.totalPages, ee.oldestDays], [1, 3, 31]);
eq('elempleo: canonical offer URL', ee.jobs[0].url, 'https://www.elempleo.com/co/ofertas-trabajo/desarrollador-backend-1000000001');
eq('elempleo: remote modality tagged, entities decoded', [ee.jobs[0].location, ee.jobs[1].location], ['Bogotá (Remote)', 'Medellín']);
eq('elempleo: relative dates → postedAt', ee.jobs.map((j) => j.postedAt), [NOW, NOW - 3 * 864e5, NOW - 31 * 864e5]);
eq('elempleo: date labels', ['Hoy', 'Ayer', 'Hace 6 días', 'Hace 1 semana', 'Hace 2 semanas', 'Hace más de 1 mes', 'Publicada'].map(ageDays), [0, 1, 6, 7, 14, 31, null]);
eq('elempleo: listing paths (the site\'s own SEO paths)', [
  eePath({ modality: 'remoto' }), eePath({ modality: 'remoto', page: 2 }), eePath({ modality: 'Híbrido', city: 'Bogotá' }),
  eePath({ city: 'Cali' }), eePath({ query: 'Desarrollador Full-Stack .NET', modality: 'remoto', page: 3 }),
], ['/co/ofertas-empleo/modalidad-remoto', '/co/ofertas-empleo/modalidad-remoto/2', '/co/ofertas-empleo/bogota/modalidad-hibrido',
  '/co/ofertas-empleo/cali', '/co/ofertas-empleo/trabajo-desarrollador-full-stack-net-modalidad-remoto/3']);
eq('elempleo: page without results markup = block signal', (() => { try { eeParse('<html>challenge</html>', 'https://www.elempleo.com'); return 'parsed'; } catch (e) { return e.blocked === true; } })(), true);
await throwsAsync('elempleo: only the public listing path', () => elempleo.fetch({ careers_url: 'https://www.elempleo.com/co/api/joboffers/findbyfilter', modality: 'remoto' }, {}), /careers_url must be/);
await throwsAsync('elempleo: unknown modality refused', () => elempleo.fetch({ careers_url: 'https://www.elempleo.com/co/ofertas-empleo/', modality: 'anywhere' }, {}), /modality must be/);
await throwsAsync('elempleo: neither modality nor city refused (whole country)', () => elempleo.fetch({ careers_url: 'https://www.elempleo.com/co/ofertas-empleo/' }, {}), /modality and\/or city/);
// Listing walk: page 1 fresh (oldest 0 d), page 2 has a card past the window → stops there (page 3 never requested).
const fresh = eeHtml.replace(/Hace 3 d&#237;as|Hace m&#225;s de 1 mes/g, 'Hoy');
const eeCalls = [];
const eeJobs = await elempleo.fetch({ careers_url: 'https://www.elempleo.com/co/ofertas-empleo/', modality: 'remoto', queries: [] },
  { fetchText: async (u) => { eeCalls.push(u); return eeCalls.length === 1 ? fresh : eeHtml.replace('pageIndex&quot;:1', 'pageIndex&quot;:2'); } });
eq('elempleo: whole listing walked by path, stops past the 7-day window', eeCalls, ['https://www.elempleo.com/co/ofertas-empleo/modalidad-remoto', 'https://www.elempleo.com/co/ofertas-empleo/modalidad-remoto/2']);
eq('elempleo: all cards of the walked pages returned (scan.mjs gates age + title)', eeJobs.length, 6);

// ── Real Work From Anywhere (public RSS, 2026-12-17) ──
const rw = rwParse(readFileSync('engines/fixtures/realworkfromanywhere.xml', 'utf8'));
eq('rwfa: "Role at Company" split, off-host link dropped', rw.map((j) => [j.title, j.company]), [['Senior Backend Engineer', 'Acme Labs'], ['Data Analyst (Remote)', 'Beta & Co']]);
eq('rwfa: postedAt from pubDate', rw[0].postedAt, Date.UTC(2026, 11, 16, 20, 6, 33));
eq('rwfa: worldwide location', rw[1].location, 'Remote — Worldwide (work from anywhere)');
eq('rwfa: detect', Boolean(rwfa.detect({ careers_url: 'https://www.realworkfromanywhere.com/rss.xml' })), true);
await throwsAsync('rwfa: other host refused', () => rwfa.fetch({ careers_url: 'https://evil.example/rss.xml' }, {}), /untrusted host/);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
