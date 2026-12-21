// Regression test for engines/web-companies.mjs (0 tokens, no network): node engines/web-companies.test.mjs
// Add a case whenever a non-direct or unsafe link slips into the Web channel.
import { classify, findEmbeddedAts, titleMatcher, urlSafety, htmlToText, requirementsOf, placeOf, jdSource, parseRobots, robotsAllow, foldMassPostings, boardHealth,
  registrableDomain, careerLinks, jsonLdJobs, sitemapJobs, skillSignals } from './web-companies.mjs';
import { sectorOf, coreName } from './web-discovery.mjs';
import { parseBreezy } from './web-providers/breezy.mjs';
import { parseTeamtailorRss } from './web-providers/teamtailor.mjs';
import { parsePersonioXml } from './web-providers/personio.mjs';
import { parseJobviteList } from './web-providers/jobvite.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const kind = (u) => classify(u).kind;

// direct = the company's own ATS board / own domain
eq('lever board', classify('https://jobs.lever.co/acme/1234-abcd'), { kind: 'ats', provider: 'lever', slug: 'acme', careers_url: 'https://jobs.lever.co/acme' });
eq('ashby board', classify('https://jobs.ashbyhq.com/acme/53c2').provider, 'ashby');
eq('greenhouse legacy host', classify('https://boards.greenhouse.io/acme/jobs/1').careers_url, 'https://job-boards.greenhouse.io/acme');
eq('greenhouse embed', classify('https://boards.greenhouse.io/embed/job_board?for=acme').slug, 'acme');
eq('workday', classify('https://acme.wd5.myworkdayjobs.com/en-US/External/job/x').slug, 'acme/external');
eq('bamboohr = direct ats (no list provider)', kind('https://acme.bamboohr.com/careers/12'), 'ats');
eq('company domain → site (LM confirms)', kind('https://www.acme.com/careers'), 'site');
// NOT direct
eq('mipleo = board (2026-11-18 incident)', kind('https://www.mipleo.com.co/ofertas-de-trabajo/x-12796949.html'), 'board');
eq('linkedin → its own channel', classify('https://www.linkedin.com/jobs/view/1').channel, 'LinkedIn');
eq('computrabajo → its own channel', classify('https://co.computrabajo.com/ofertas-de-trabajo/x').channel, 'Computrabajo');
eq('jobgether = board', kind('https://jobgether.com/offer/abc'), 'board');
eq('turing = marketplace', kind('https://www.turing.com/jobs/x'), 'marketplace');
eq('hirelatam = marketplace', kind('https://hirelatam.com/jobs/x'), 'marketplace');
eq('freehire.me = board (2026-11-18 run 2)', kind('https://freehire.me/jobs/123'), 'board');
eq('jobtarget = board', kind('https://jobs.jobtarget.com/job/123'), 'board');
eq('jobvite = direct ats, listed by its own page (2026-12-04)', classify('https://jobs.jobvite.com/acme/job/o1g6').provider, 'jobvite');
eq('breezy tenant = listed', classify('https://acme.breezy.hr/p/abc-dev').provider, 'breezy');
eq('breezy shared role link = no tenant', classify('https://jobs.breezy.hr/p/abc-dev').provider, null);
eq('teamtailor tenant = listed', classify('https://acme.na.teamtailor.com/jobs/1-dev').provider, 'teamtailor');
eq('personio tenant = listed', classify('https://acme.jobs.personio.de/job/123').provider, 'personio');
eq('bamboohr still unlisted (feed not verifiable)', classify('https://acme.bamboohr.com/careers/12').provider, null);
eq('vendor marketing host is not a tenant', findEmbeddedAts('<a href="https://www.teamtailor.com">Powered by Teamtailor</a><a href="https://app.breezy.hr">x</a>'), []);
eq('embedded personio + teamtailor', findEmbeddedAts('<a href="https://acme.jobs.personio.de">jobs</a><a href="https://beta.teamtailor.com/jobs">x</a>').map((c) => c.provider).sort(), ['personio', 'teamtailor']);
eq('aggregator board on Lever = board (2026-11-18 run 4)', kind('https://jobs.lever.co/jobgether/abc-123'), 'board');
eq('marketplace board on Workable = board', kind('https://apply.workable.com/workana-premium/j/ABC'), 'board');
eq('javascript.jobs = board', kind('https://javascript.jobs/x/123'), 'board');
eq('shared-host ATS slug = company, not "jobs"', classify('https://jobs.jobvite.com/acme/job/o1g6').slug, 'acme');
eq('shared-host ATS board url', classify('https://jobs.jobvite.com/acme/job/o1g6').careers_url, 'https://jobs.jobvite.com/acme');
// unsafe links never get fetched
eq('http rejected', urlSafety('http://acme.com/careers').reason, 'not https');
eq('ip literal', urlSafety('https://192.168.1.1/jobs').reason, 'IP literal');
eq('localhost', urlSafety('https://localhost/jobs').reason, 'local host');
eq('credentials', urlSafety('https://u:p@acme.com/jobs').reason, 'credentials in URL');
eq('port', urlSafety('https://acme.com:8443/jobs').reason, 'non-standard port 8443');
eq('shortener', urlSafety('https://bit.ly/3xyz').reason, 'link shortener');
eq('punycode look-alike', urlSafety('https://xn--pple-43d.com/careers').reason, 'punycode host (possible look-alike)');
eq('file download', urlSafety('https://acme.com/apply/form.exe').reason, 'file download');
eq('unsafe classify', kind('http://acme.com/careers'), 'unsafe');
// embedded ATS on a careers page
eq('embedded ats', findEmbeddedAts('<iframe src="https://boards.greenhouse.io/embed/job_board?for=acme"></iframe><a href="http://jobs.lever.co/beta">x</a> Grnhse.Settings.boardToken = "gamma"').map((c) => `${c.provider}:${c.slug}`).sort(),
  ['greenhouse:acme', 'greenhouse:gamma', 'lever:beta']);
// title keywords
const m = titleMatcher(['data engineer', 'site reliability', 'sre']);
eq('title match hyphen', m('Senior Site-Reliability Engineer'), true);
eq('title match accent-free', m('Ingeniero de Datos / Data Engineer Sénior'), true);
eq('title no match', m('Product Designer'), false);
// JD extraction (--jd) and place tagging (--places)
eq('greenhouse escaped html → text', htmlToText('&lt;p&gt;Hello &amp;amp; bye&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Go&lt;/li&gt;&lt;/ul&gt;'), 'Hello & bye\n- Go');
eq('requirements section picked', requirementsOf('About us\nWe sell things\nRequirements\n- 5 years TS\n- SQL').split('\n')[0], 'Requirements');
eq('no heading → start of text', requirementsOf('Just a short JD'), 'Just a short JD');
const P = ['{country}', 'latam', '{city}'];
eq('place match', placeOf('Remote - LATAM', P), 'match');
eq('place remote-open', placeOf('Remote - International', P), 'remote-open');
eq('place foreign (US-locked)', placeOf('Remote (US)', P), 'foreign');
eq('place unspecified', placeOf('', P), 'unspecified');
eq('jd api lever', jdSource('https://jobs.lever.co/acme/5057a0ef-1111').api, 'https://api.lever.co/v0/postings/acme/5057a0ef-1111');
eq('jd api greenhouse', jdSource('https://job-boards.greenhouse.io/acme/jobs/7732220003').api, 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/7732220003');
eq('jd api smartrecruiters', jdSource('https://jobs.smartrecruiters.com/Acme/743999660809044-react-dev').api, 'https://api.smartrecruiters.com/v1/companies/Acme/postings/743999660809044');
eq('jd api ashby board', jdSource('https://jobs.ashbyhq.com/acme/880b299b-2222').api, 'https://api.ashbyhq.com/posting-api/job-board/acme');
eq('jd: board url (no role) → none', jdSource('https://jobs.lever.co/acme'), false);
// robots.txt (employer pages are read only if allowed)
const R = parseRobots('User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /careers/internal\nAllow: /careers/internal/public\nDisallow: /*.pdf$\n');
eq('robots: allowed path', robotsAllow(R, '/careers/jobs/1'), true);
eq('robots: disallowed prefix', robotsAllow(R, '/careers/internal/x'), false);
eq('robots: longer allow wins', robotsAllow(R, '/careers/internal/public/1'), true);
eq('robots: $ anchor', robotsAllow(R, '/files/jd.pdf'), false);
eq('robots: other agent group ignored', robotsAllow(parseRobots('User-agent: Googlebot\nDisallow: /'), '/careers'), true);
eq('robots: empty disallow = allow all', robotsAllow(parseRobots('User-agent: *\nDisallow:'), '/careers'), true);
eq('robots: disallow all', robotsAllow(parseRobots('User-agent: *\nDisallow: /'), '/careers'), false);
eq('robots: gary group wins over *', robotsAllow(parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: gary\nAllow: /'), '/careers'), true);
// mass-posting fold (same title in several cities = one role)
const F = foldMassPostings([
  { title: 'Backend Engineer', url: 'u1', location: 'Madrid', postedDays: 3, place: 'foreign' },
  { title: 'Backend  engineer', url: 'u2', location: 'Remote - LATAM', postedDays: 5, place: 'match' },
  { title: 'Backend Engineer', url: 'u3', location: 'Lisbon', postedDays: 1, place: 'foreign' },
  { title: 'Data Engineer', url: 'u4', location: 'Remote', postedDays: 2, place: 'remote-open' },
]);
eq('fold: 2 roles left', F.length, 2);
eq('fold: best place kept as the row', F[0].url, 'u2');
eq('fold: copies + locations noted', [F[0].copies, F[0].locations.length], [3, 3]);
eq('fold: single role untouched', F[1].copies, undefined);
// board health
eq('health: empty after roles', boardHealth([], 12)[0].startsWith('0 open roles now'), true);
eq('health: empty and always empty = fine', boardHealth([], 0), []);
eq('health: garbled titles', boardHealth([{ title: 'Dev &amp; Ops', url: 'https://x' }, { title: '<b>QA</b>', url: 'https://y' }], 2), ['HTML/entities in titles']);
eq('health: healthy board', boardHealth([{ title: 'Dev', url: 'https://x' }], 1), []);
// registrable domain — the "same employer site" test (2026-12-04: `com.co` let any .com.co site through)
eq('rd .com.co', registrableDomain('careers.acme.com.co'), 'acme.com.co');
eq('rd .co', registrableDomain('www.acme.co'), 'acme.co');
eq('rd .co.uk', registrableDomain('jobs.acme.co.uk'), 'acme.co.uk');
eq('rd .com', registrableDomain('careers.acme.com'), 'acme.com');
eq('rd .com.mx', registrableDomain('acme.com.mx'), 'acme.com.mx');
const home = '<a href="/trabaja-con-nosotros">Trabaja con nosotros</a><a href="https://otraempresa.com.co/empleos">Empleos aliados</a>'
  + '<a href="https://empleos.portal.com.co/acme">Vacantes</a><a href="/blog/careers-tips">Blog</a><a href="https://jobs.lever.co/acme">Open roles</a><a href="/nosotros">Nosotros</a>';
eq('careers links: same site + ATS only, never another .com.co', careerLinks(home, 'https://www.acme.com.co/'), ['https://jobs.lever.co/acme', 'https://www.acme.com.co/trabaja-con-nosotros']);
// JSON-LD JobPosting on an employer page (ItemList + @graph, expired dropped, off-site url → the page)
const ld = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"ItemList","itemListElement":[
 {"@type":"ListItem","item":{"@type":"JobPosting","title":"Backend Developer","url":"https://acme.com.co/empleos/backend","datePosted":"2026-11-30","jobLocationType":"TELECOMMUTE","applicantLocationRequirements":{"@type":"Country","name":"Colombia"}}},
 {"@type":"ListItem","item":{"@type":"JobPosting","title":"Old role","validThrough":"2020-01-01"}},
 {"@type":"ListItem","item":{"@type":"JobPosting","title":"QA Analyst","url":"https://evil.example.net/x","jobLocation":{"address":{"addressLocality":"Lima","addressCountry":"CO"}}}}]}</script>`;
const J = jsonLdJobs(ld, 'https://acme.com.co/empleos');
eq('jsonld: expired dropped', J.length, 2);
eq('jsonld: url + remote + country', [J[0].url, J[0].location], ['https://acme.com.co/empleos/backend', 'Colombia · Remote']);
eq('jsonld: off-site url → the employer page', J[1].url, 'https://acme.com.co/empleos');
eq('jsonld: SEO "Work with us" posting is not a role', jsonLdJobs('<script type="application/ld+json">{"@type":"JobPosting","title":"Work with us - Acme"}</script>', 'https://acme.com/careers'), []);
// sitemap → role detail pages of the SAME site (title from the slug), ATS links → boards
const SM = sitemapJobs(['https://acme.com.co/empleos/desarrollador-backend-node-4821', 'https://acme.com.co/empleos/', 'https://acme.com.co/blog/x-y',
  'https://otra.com.co/empleos/dev-ops', 'https://jobs.lever.co/acme/1234-5678', 'https://acme.com.co/careers/apply'], 'acme.com.co');
eq('sitemap: one role, slug title', SM.jobs.map((j) => j.title), ['desarrollador backend node']);
eq('sitemap: ATS link found', SM.ats.map((c) => `${c.provider}:${c.slug}`), ['lever:acme']);
// skill signals (pre-rank only)
const sig = skillSignals('Requirements\n- 5+ years with Node.js and NestJS\n- PostgreSQL\nMust be located in the US', ['nestjs', 'node js', 'react native', 'postgresql']);
eq('skills found', sig.skillHits, ['nestjs', 'node js', 'postgresql']);
eq('lock hint', /located in the US/.test(sig.lockHint), true);
eq('no lock hint on LATAM text', skillSignals('Remote — anywhere in LATAM', ['go']).lockHint, undefined);
// Wikidata helpers
eq('sector software', sectorOf(['software as a service']), 'software / IT');
eq('sector bank', sectorOf(['economics of banking', 'financial services']), 'fintech / finance');
eq('sector unknown', sectorOf([]), 'unknown');
eq('core name drops legal suffix', coreName('Acme Software S.A.S.'), coreName('acme software'));
// Web-only providers (fixtures shaped like the live feeds probed 2026-12-04)
eq('breezy parse', parseBreezy([{ name: 'Dev', url: 'https://acme.breezy.hr/p/1-dev', published_date: '2026-11-05T14:35:05Z', location: { name: 'Colombia', is_remote: true } },
  { name: 'Bad', url: 'https://evil.example/p/1' }], 'Acme').map((j) => [j.title, j.url, j.location]), [['Dev', 'https://acme.breezy.hr/p/1-dev', 'Colombia · Remote'], ['Bad', '', '']]);
const tt = parseTeamtailorRss('<rss><channel><item><title>Data &amp; AI Engineer</title><description>&lt;p&gt;Build&lt;/p&gt;</description><pubDate>Tue, 20 Oct 2026 11:25:56 -0400</pubDate><link>https://acme.na.teamtailor.com/jobs/1-data</link><remoteStatus>fully</remoteStatus><tt:locations><tt:location><tt:city>Lima</tt:city><tt:country>Colombia</tt:country></tt:location></tt:locations></item></channel></rss>', 'Acme');
eq('teamtailor parse', [tt[0].title, tt[0].url, tt[0].location, tt[0].descriptionHtml], ['Data & AI Engineer', 'https://acme.na.teamtailor.com/jobs/1-data', 'Lima, Colombia · remote: fully', '<p>Build</p>']);
const pe = parsePersonioXml('<workzag-jobs><position><id>42</id><name>Backend Engineer</name><office>Remote; Quito</office><createdAt>2026-11-01T10:00:00+00:00</createdAt><jobDescriptions><jobDescription><name>Profile</name><value><![CDATA[<p>Go</p>]]></value></jobDescription></jobDescriptions></position></workzag-jobs>', 'Acme', 'acme.jobs.personio.de');
eq('personio parse', [pe[0].title, pe[0].url, pe[0].location, pe[0].descriptionHtml], ['Backend Engineer', 'https://acme.jobs.personio.de/job/42', 'Remote; Quito', '<h3>Profile</h3><p>Go</p>']);
eq('jobvite parse', parseJobviteList('<tr><td class="jv-job-list-name"><a href="/acme/job/o1">Senior DevOps Engineer</a></td><td class="jv-job-list-location"> Lima, Colombia </td></tr><tr><td class="jv-job-list-name"><a href="/other/job/o2">X</a></td></tr>', 'Acme', 'acme'),
  [{ title: 'Senior DevOps Engineer', url: 'https://jobs.jobvite.com/acme/job/o1', company: 'Acme', location: 'Lima, Colombia' }]);
eq('jd api teamtailor = its RSS', jdSource('https://acme.na.teamtailor.com/jobs/1-data').api, 'https://acme.na.teamtailor.com/jobs.rss');
eq('jd api personio = its XML', jdSource('https://acme.jobs.personio.de/job/42').api, 'https://acme.jobs.personio.de/xml');
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
