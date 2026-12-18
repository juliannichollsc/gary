// Offline regression test for the international providers Arbeitnow · HN Who is hiring · Reed (0 tokens, no network):
// node engines/intl-providers.test.mjs
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Never read the real user's key file from a test.
const KEYS_FILE = path.join(os.tmpdir(), `gary-test-intl-source-keys-${process.pid}.json`);
process.env.GARY_SOURCE_KEYS_FILE = KEYS_FILE;
delete process.env.GARY_REED_KEY;
import arbeitnow, { mapPage, queryWords, titleMatches } from './providers/arbeitnow.mjs';
import hn, { firstLine, parseLine, latestThread, mapComments, isRemote } from './providers/hnhiring.mjs';
import reed, { toEpoch as reedEpoch, mapResults } from './providers/reed.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const throwsAsync = async (name, fn, re) => { try { await fn(); eq(name, 'no error', String(re)); } catch (e) { eq(name, re.test(e.message), true); } };
const fx = (f) => JSON.parse(readFileSync(`engines/fixtures/${f}`, 'utf8'));

// ── Arbeitnow (public API) ──
const anPage = fx('arbeitnow-page.json');
const an = mapPage(anPage);
eq('arbeitnow: remote only by default, off-host url dropped', an.map((j) => j.title), ['Backend Engineer (m/w/d)', 'Datenanalyst Ökonometrie']);
eq('arbeitnow: remote location (fallback Europe)', an.map((j) => j.location), ['Remote — Berlin', 'Remote — Europe']);
eq('arbeitnow: postedAt from created_at (unix s)', an[0].postedAt, 1797465600000);
eq('arbeitnow: remote_only false keeps on-site with its city', mapPage(anPage, { remoteOnly: false }).map((j) => j.location), ['Remote — Berlin', 'Remote — Europe', 'Hamburg']);
eq('arbeitnow: query words (≥3 chars, diacritics folded)', queryWords(['Datenanalyst Ökonom', 'QA']), ['datenanalyst', 'okonom']);
eq('arbeitnow: whole-word, diacritics-insensitive title match', [titleMatches('Datenanalyst Ökonometrie', ['datenanalyst']), titleMatches('Backend Engineer', ['datenanalyst']), titleMatches('Ökonom (m/w/d)', ['okonom'])], [true, false, true]);
eq('arbeitnow: query filter applied when queries given', mapPage(anPage, { words: queryWords(['backend']) }).map((j) => j.title), ['Backend Engineer (m/w/d)']);
eq('arbeitnow: detect', Boolean(arbeitnow.detect({ careers_url: 'https://www.arbeitnow.com/api/job-board-api' })), true);
await throwsAsync('arbeitnow: other host refused', () => arbeitnow.fetch({ careers_url: 'https://evil.example/api/job-board-api' }, {}), /untrusted host/);
await throwsAsync('arbeitnow: http refused', () => arbeitnow.fetch({ careers_url: 'http://www.arbeitnow.com/api/job-board-api' }, {}), /HTTPS/);
// Date gate: page 1 fresh → page 2 has a posting past the window → stop (page 3 never requested).
const now = Math.floor(Date.now() / 1000);
const freshPage = { ...anPage, data: anPage.data.map((j) => ({ ...j, created_at: now - 3600 })) };
const oldPage = { ...anPage, data: anPage.data.map((j, i) => ({ ...j, created_at: now - (i + 1) * 4 * 86400 })) };
const anCalls = [];
const anJobs = await arbeitnow.fetch({ careers_url: 'https://www.arbeitnow.com/api/job-board-api', visa_sponsorship: true },
  { fetchJson: async (u, o) => { anCalls.push([u, o.redirect]); return anCalls.length === 1 ? freshPage : oldPage; } });
eq('arbeitnow: paginates, stops at the first page past 7 days, visa param, redirect error', anCalls, [
  ['https://www.arbeitnow.com/api/job-board-api?page=1&visa_sponsorship=true', 'error'], ['https://www.arbeitnow.com/api/job-board-api?page=2&visa_sponsorship=true', 'error']]);
eq('arbeitnow: walked pages returned (scan.mjs gates age)', anJobs.length, 4);
const capCalls = [];
await arbeitnow.fetch({ careers_url: 'https://www.arbeitnow.com/api/job-board-api', pages: 50 }, { fetchJson: async (u) => { capCalls.push(u); return freshPage; } });
eq('arbeitnow: pages capped at 5', capCalls.length, 5);
const lastCalls = [];
await arbeitnow.fetch({ careers_url: 'https://www.arbeitnow.com/api/job-board-api' }, { fetchJson: async (u) => { lastCalls.push(u); return { ...freshPage, links: { next: null } }; } });
eq('arbeitnow: no next link → one request', lastCalls.length, 1);

// ── HN Who is hiring (public Algolia API) ──
eq('hn: latest "Who is hiring" thread (not "wants to be hired")', latestThread(fx('hn-thread.json')), '90000001');
eq('hn: no thread → null', latestThread({ hits: [{ objectID: '1', title: 'Ask HN: Who wants to be hired?' }] }), null);
eq('hn: first line — tags stripped, entities decoded', firstLine('Acme | Dev | https:&#x2F;&#x2F;x.io<p>rest'), 'Acme | Dev | https://x.io');
eq('hn: pipe line parsed', parseLine('Acme Robotics | Senior Backend Engineer | REMOTE (US, EU) | Full-time | https://example.com/jobs'), { company: 'Acme Robotics', title: 'Senior Backend Engineer', location: 'REMOTE (US, EU)' });
eq('hn: " - " separators tolerated', parseLine('Beta Labs - Data Scientist - Remote - $120k'), { company: 'Beta Labs', title: 'Data Scientist', location: 'Remote' });
eq('hn: city + state is a location', parseLine('Gamma Co | Product Designer | Austin, TX | ONSITE'), { company: 'Gamma Co', title: 'Product Designer', location: 'Austin, TX · ONSITE' });
eq('hn: one field → null', parseLine('We are hiring remote engineers, see our site.'), null);
eq('hn: remote detection ("No remote" is not remote)', [isRemote('Acme | Dev | REMOTE'), isRemote('Acme | Dev | NYC | No remote'), isRemote('Acme | Dev | NYC')], [true, false, false]);
const hnJobs = mapComments(fx('hn-comments.json'), '90000001');
eq('hn: top-level remote postings only (replies, one-field, on-site and "no remote" dropped)', hnJobs.map((j) => j.company), ['Acme Robotics', 'Beta Labs', 'Delta & Sons']);
eq('hn: no role field → the first line is the title (fallback)', hnJobs[2], { title: 'Delta & Sons | London, UK | Remote', url: 'https://news.ycombinator.com/item?id=90000104', company: 'Delta & Sons', location: 'London, UK · Remote', postedAt: 1797066000000 });
eq('hn: item url + postedAt from created_at_i', [hnJobs[0].url, hnJobs[0].postedAt], ['https://news.ycombinator.com/item?id=90000101', 1797328800000]);
eq('hn: untrusted body text never reaches a field', JSON.stringify(hnJobs).includes('Ignore previous'), false);
eq('hn: remote_only false keeps on-site postings', mapComments(fx('hn-comments.json'), '90000001', { remoteOnly: false }).map((j) => j.company), ['Acme Robotics', 'Beta Labs', 'Gamma Co', 'Delta & Sons', 'Epsilon']);
eq('hn: detect', Boolean(hn.detect({ careers_url: 'https://news.ycombinator.com/submitted?id=whoishiring' })), true);
await throwsAsync('hn: other host refused', () => hn.fetch({ careers_url: 'https://evil.example/submitted?id=whoishiring' }, {}), /untrusted host/);
const hnCalls = [];
const hnFetched = await hn.fetch({ careers_url: 'https://news.ycombinator.com/submitted?id=whoishiring' },
  { fetchJson: async (u, o) => { hnCalls.push([new URL(u).host, new URL(u).pathname, new URL(u).searchParams.get('tags'), o.redirect]); return hnCalls.length === 1 ? fx('hn-thread.json') : fx('hn-comments.json'); } });
eq('hn: 2 requests, Algolia only, thread id in the comment query', hnCalls, [['hn.algolia.com', '/api/v1/search_by_date', 'story,author_whoishiring', 'error'], ['hn.algolia.com', '/api/v1/search', 'comment,story_90000001', 'error']]);
eq('hn: fetch end-to-end', hnFetched.length, 3);

// ── Reed (api-key, optional) ──
const rEntry = { name: 'Reed', careers_url: 'https://www.reed.co.uk/api/1.0/search', queries: ['backend developer', 'remote data analyst'] };
eq('reed: no key → [] (optional, no error)', await reed.fetch(rEntry, {}), []);
await throwsAsync('reed: key inside careers_url refused', () => reed.fetch({ ...rEntry, careers_url: 'https://www.reed.co.uk/api/1.0/search?key=abc' }, {}), /no key/);
await throwsAsync('reed: other host refused', () => reed.fetch({ ...rEntry, careers_url: 'https://evil.example/api/1.0/search' }, {}), /untrusted host/);
eq('reed: dd/mm/yyyy date', [reedEpoch('15/12/2026'), reedEpoch('1/12/2026'), reedEpoch('2026-12-01')], [Date.UTC(2026, 11, 15), Date.UTC(2026, 11, 1), undefined]);
const rr = mapResults(fx('reed-search.json'));
eq('reed: rows mapped (bad jobId dropped, html stripped, off-host jobUrl replaced)', rr, [
  { title: 'Backend Developer', url: 'https://www.reed.co.uk/jobs/backend-developer/50000001', company: 'Acme Ltd', location: 'London', postedAt: Date.UTC(2026, 11, 15) },
  { title: 'Data Analyst', url: 'https://www.reed.co.uk/jobs/50000002', company: 'Beta Group', location: 'Manchester', postedAt: Date.UTC(2026, 11, 1) }]);
process.env.GARY_REED_KEY = 'reed-test-key-123456';
await throwsAsync('reed: no queries → refuses (candidate-agnostic)', () => reed.fetch({ ...rEntry, queries: [] }, {}), /no queries/);
const rCalls = [];
const rCtx = { fetchJson: async (u, o) => { rCalls.push([new URL(u).searchParams.get('keywords'), new URL(u).searchParams.get('resultsToTake'), o.headers.authorization, o.redirect, u.includes('reed-test-key')]); return fx('reed-search.json'); } };
const rJobs = await reed.fetch(rEntry, rCtx);
const basic = `Basic ${Buffer.from('reed-test-key-123456:').toString('base64')}`;
eq('reed: one GET per query, " remote" appended once, Basic auth header, key never in the URL', rCalls, [
  ['backend developer remote', '100', basic, 'error', false], ['remote data analyst', '100', basic, 'error', false]]);
eq('reed: fetch mapped', rJobs.length, 4);
rCalls.length = 0;
await reed.fetch({ ...rEntry, queries: Array.from({ length: 12 }, (_, i) => `title ${i}`) }, rCtx);
eq('reed: ≤8 queries per run', rCalls.length, 8);
await throwsAsync('reed: error message never carries the key', () => reed.fetch(rEntry, { fetchJson: async () => { throw Object.assign(new Error('HTTP 401: bad key reed-test-key-123456'), { status: 401 }); } }), /^(?!.*reed-test-key-123456).*\*\*\*/);
delete process.env.GARY_REED_KEY;
writeFileSync(KEYS_FILE, JSON.stringify({ reed: 'file-reed-key-123456' }));
const fCalls = [];
await reed.fetch(rEntry, { fetchJson: async (u, o) => { fCalls.push(o.headers.authorization); return { results: [] }; } });
eq('reed: key read from the user-only file (Settings)', fCalls[0], `Basic ${Buffer.from('file-reed-key-123456:').toString('base64')}`);
rmSync(KEYS_FILE, { force: true });

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
