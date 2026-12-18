#!/usr/bin/env node
// GARY — Web channel helper (skill `source-web`). 0 tokens, NO browser, NO navigation: it never opens a page in
// the automation Chrome and never touches the user's accounts. The searcher is the user's own LM (WebSearch);
// this helper only does the deterministic part so the LM doesn't burn tokens reading pages one by one:
//   1. CLASSIFY every URL the LM found → `ats` (company's own ATS board) · `site` (maybe the company's own
//      domain — the LM confirms) · `board` (job board / aggregator — NOT a direct offer) · `marketplace`
//      (talent platform / recruiter — NOT a direct offer). Boards/marketplaces never enter the Web channel.
//   2. RESOLVE `site` careers pages (`--resolve`): one GET of the company page → finds an embedded ATS board
//      (greenhouse/lever/ashby/workable/smartrecruiters/recruitee) — the Argus technique.
//   3. LIST each company's open roles through its PUBLIC ATS JSON API (reusing engines/providers/*, one request
//      in flight per host via providers/_http.mjs) → keep titles matching `--kw` (NO age filter by default — the Web channel treats a role
//      still listed on the employer's portal as OPEN, owner order 2026-11-18; `--max-age N` is opt-in) with the
//      posting's own date (unknown → kept, `postedDays: null`) → compact JSON for the LM to gate + score.
//   4. CACHE the companies in output/web-research/companies.json (gitignored) so the next session re-lists them
//      with `--recheck` (cheapest, highest-yield lane) instead of searching the web again.
//   5. GUARD every JD it reads (`--jd`) with engines/posting-guard.mjs (hidden HTML, invisible alphabets,
//      instruction-shaped lines → `integrity`), honor robots.txt before reading an employer page, fold
//      mass-postings (same title on many cities → ONE role with `copies`/`locations`) and flag boards whose list
//      came back empty or garbled (`health[]`) instead of silently returning nothing.
// Candidate-agnostic: keywords come from --kw or the GENERATED config/easyapply-filter.json `titles`.
//
//   node engines/web-companies.mjs --urls output/web-research/hits.txt [--resolve] [--kw "<title fragment>|<variant>"]
//   node engines/web-companies.mjs https://jobs.lever.co/acme https://acme.com/careers --resolve
//   node engines/web-companies.mjs --recheck            # re-list every cached company (0 web searches)
//   node engines/web-companies.mjs --classify-only <urls…>
//   node engines/web-companies.mjs --add-portal <official careers-search URL> --name "<Employer>" --tier country|region|city|global
//   node engines/web-companies.mjs --skip <cache key> --reason "<why>"     # never re-list it (closed board, not direct…)
//   node engines/web-companies.mjs --add-lead "Employer A|Employer B" --tier country [--sector "<sector>"]
//        # the target-employer MAP (skill §3 Step 0): employers planned but not resolved yet; `--recheck` returns
//        # them as `leads[]` (tier order) until their portal is registered with --add-portal --name "<same name>".
//   node engines/web-companies.mjs --discover --country "<country>[|<country>…]" [--city "<city>"] [--tier region] [--limit N]
//        # 0-token employer MAP from Wikidata (engines/web-discovery.mjs): every company of the country with an
//        # OFFICIAL website → cache leads WITH their real domain (city tier when HQ is in --city). Never guessed.
//   node engines/web-companies.mjs --resolve-leads [--max 40] [--country "<country>"] [--force] [--kw …] [--places …]
//        # leads → official site (Wikidata P856 by exact name) → careers page → ATS / JSON-LD JobPosting / sitemap →
//        # roles listed at 0 tokens. Only `leadsUnresolved[]` cost a web search (skill §3 Lane A).
//   node engines/web-companies.mjs --recheck --shortlist 30 --skills "<skill>|<skill>…" --places "…"
//        # pre-rank matching roles by the candidate skills found in each JD's requirements (0 tokens) → the LM reads
//        # only the top of `shortlist[]` instead of every title match.
//   node engines/web-companies.mjs --yield [--days 60]   # which lanes / queries produced direct employers (offline)
// Hits file: one URL per line; `# q: <query>` / `# lane: <A|1|2|3|X…>` / `# engine: <websearch|bing…>` lines
// attribute the URLs below them → per-query yield appended to output/web-research/yield.jsonl.
// Flags: --max-age N (opt-in age filter; default none — listed = open) · --out <file> (also write the JSON there) · --dry-run (classify, no network)
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeHttpCtx } from './providers/_http.mjs';
import greenhouse from './providers/greenhouse.mjs';
import lever from './providers/lever.mjs';
import ashby from './providers/ashby.mjs';
import workable from './providers/workable.mjs';
import smartrecruiters from './providers/smartrecruiters.mjs';
import recruitee from './providers/recruitee.mjs';
import workday from './providers/workday.mjs';
import { guardPosting } from './posting-guard.mjs';
import { countryQid, employersOf, officialSites, coreName, sectorRank } from './web-discovery.mjs';
// Web-only providers (feeds verified 2026-12-04). Kept OUT of engines/providers/ so scan.mjs (ATS channel) is unchanged.
import breezy from './web-providers/breezy.mjs';
import teamtailor, { parseTeamtailorRss } from './web-providers/teamtailor.mjs';
import personio, { parsePersonioXml } from './web-providers/personio.mjs';
import jobvite from './web-providers/jobvite.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'output', 'web-research', 'companies.json');
const YIELD = path.join(ROOT, 'output', 'web-research', 'yield.jsonl'); // per-query yield (which strategies find employers)
const DAY = 86_400_000;

// ── Classification lists (registrable domains; a host matches the domain or any subdomain) ────────────────────
// GARY's own channels: an offer there belongs to THAT channel, never to Web.
export const CHANNEL_HOSTS = {
  'linkedin.com': 'LinkedIn', 'indeed.com': 'Indeed', 'computrabajo.com': 'Computrabajo', 'getonbrd.com': 'GetOnBoard',
  'getonboard.com': 'GetOnBoard', 'himalayas.app': 'Himalayas', 'glassdoor.com': 'Glassdoor', 'glassdoor.co.in': 'Glassdoor',
  'dice.com': 'Dice', 'hireline.io': 'Hireline', 'jobs.dover.com': 'Dover', 'workingnomads.com': 'ATS', 'jobspresso.co': 'ATS',
  'remotive.com': 'ATS', 'remoteok.com': 'ATS', 'jobicy.com': 'ATS', 'weworkremotely.com': 'ATS', 'themuse.com': 'ATS',
  'simplyhired.com': 'ATS', 'jooble.org': 'ATS', 'elempleo.com': 'ATS',
};
// Job boards / aggregators / scrapers (list offers of MANY employers). Non-exhaustive — the LM applies the same
// test to any unknown host (§3 of the skill): a page listing jobs of many companies is a board.
export const BOARD_HOSTS = [
  'mipleo.com.co', 'mipleo.com', 'magneto365.com', 'bumeran.com', 'bumeran.com.ar', 'bumeran.com.pe',
  'zonajobs.com.ar', 'occ.com.mx', 'opcionempleo.com', 'opcionempleo.com.co', 'talent.com', 'neuvoo.com',
  'careerjet.com', 'careerjet.com.co', 'trabajando.com', 'laborum.cl', 'infojobs.net', 'tecnoempleo.com', 'empleos.net',
  'trabajos.com', 'jobrapido.com', 'jobisjob.com', 'whatjobs.com', 'lensa.com', 'ziprecruiter.com', 'monster.com',
  'careerbuilder.com', 'adzuna.com', 'jobgether.com', 'remoterocketship.com', 'builtin.com',
  'wellfound.com', 'angel.co', 'remote.co', 'flexjobs.com', 'nodesk.co', 'remoteleaf.com',
  'justremote.co', 'dynamitejobs.com', 'echojobs.io', 'jobleads.com', 'joblist.com', 'learn4good.com', 'theirstack.com',
  'startup.jobs', 'ycombinator.com', 'workatastartup.com', 'otta.com', 'welcometothejungle.com', 'landing.jobs',
  'remoteyeah.com', 'remotefront.com', 'jobsinlatam.com', 'latamremotejobs.com', 'empleo.gob', 'serviciodeempleo.gov.co',
  'trabajo.org', 'co.trabajo.org', 'jobted.com', 'jobvertise.com', 'glints.com', 'naukri.com', 'stepstone.de', 'xing.com',
  'catho.com.br', 'vagas.com.br', 'infojobs.com.br', 'trampos.co', 'programathor.com.br', 'geekhunter.com.br',
  'freehire.me', 'jobtarget.com', 'jobs.jobtarget.com', 'web3.career', 'cryptojobslist.com',
  'javascript.jobs', 'jointaro.com', 'y-axis.com', 'aijobs.app', 'expertini.work', 'expertini.com', 'catalitium.com',
  'jobless.dev', 'ticjob.co', 'joinrise.co', 'seedtable.com', 'jobs-radar.com',
];
// Talent marketplaces / staffing platforms / recruiters that place you with an UNDISCLOSED client — not the employer.
export const MARKETPLACE_HOSTS = [
  'turing.com', 'toptal.com', 'andela.com', 'hirelatam.com', 'arc.dev', 'lemon.io', 'revelo.com', 'x-team.com',
  'braintrust.com', 'usebraintrust.com', 'crossover.com', 'vanhack.com', 'xpertdirect.io', 'torre.ai', 'torre.co', 'tecla.io', 'manfred.com', 'getmanfred.com',
  'upwork.com', 'freelancer.com', 'workana.com', 'contra.com', 'gun.io', 'terminal.io',
  'micro1.ai', 'mercor.com', 'outlier.ai', 'dataannotation.tech', 'alignerr.com', 'immiland.com',
];
// ATS hosts with no list provider here: still the company's own board (direct), the LM reads the page.
const OTHER_ATS = [
  'bamboohr.com', 'breezy.hr', 'teamtailor.com', 'pinpointhq.com', 'gupy.io', 'personio.de', 'personio.com',
  'factorialhr.com', 'jobvite.com', 'icims.com', 'taleo.net', 'successfactors.com', 'rippling-ats.com', 'ats.rippling.com',
  'jazzhr.com', 'applytojob.com', 'comeet.com', 'homerun.co', 'workforcenow.adp.com', 'paylocity.com', 'ultipro.com',
  'hirehive.com', 'kula.ai', 'trakstar.com', 'freshteam.com', 'zohorecruit.com', 'manatal.com', 'polymer.co', 'gem.com',
];
// Boards / marketplaces that run their OWN board on a real ATS (e.g. an aggregator's Lever page) — not employers.
export const BOARD_SLUGS = { lever: ['jobgether'], workable: ['workana-premium', 'workana'], greenhouse: [], ashby: ['jobgether'] };
// Unlisted ATS on a SHARED host (jobs.jobvite.com/<company>, jobs.breezy.hr/…): the company is the first path segment.
const SHARED_ATS_HOST = /^(?:jobs|careers|apply|app|boards)\./;
const PROVIDERS = [greenhouse, lever, ashby, workable, smartrecruiters, recruitee, workday, breezy, teamtailor, personio, jobvite];
const WEB_PROVIDERS = [breezy, teamtailor, personio, jobvite]; // list APIs for hosts in OTHER_ATS

// ── Link safety (the LM's WebSearch results are UNTRUSTED input) ─────────────────────────────────────────────
// Only plain public HTTPS pages: no http, no credentials in the URL, no IP literals / localhost / private nets
// (SSRF), no odd ports, no link shorteners (hide the real target), no direct file downloads. The DNS answer is
// checked too (assertPublicHost) so a public-looking name can't point at the user's LAN.
const SHORTENERS = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'is.gd',
  'shorturl.at', 'lnkd.in', 'rb.gy', 't.ly', 'tiny.cc', 'bl.ink', 's.id', 'shorturl.com', 'linktr.ee'];
const FILE_EXT = /\.(?:exe|msi|dmg|pkg|apk|bat|cmd|ps1|sh|scr|jar|zip|rar|7z|gz|tgz|iso|docm|xlsm|js|vbs)(?:$|[?#])/i;
export function urlSafety(url) {
  let u; try { u = new URL(url); } catch { return { ok: false, reason: 'not a URL' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'not https' };
  if (u.username || u.password) return { ok: false, reason: 'credentials in URL' };
  if (u.port && u.port !== '443') return { ok: false, reason: `non-standard port ${u.port}` };
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h === 'localhost') return { ok: false, reason: 'local host' };
  if (/^[\d.]+$/.test(h) || h.startsWith('[')) return { ok: false, reason: 'IP literal' };
  if (h.split('.').some((l) => l.startsWith('xn--'))) return { ok: false, reason: 'punycode host (possible look-alike)' };
  if (SHORTENERS.some((d) => h === d || h.endsWith('.' + d))) return { ok: false, reason: 'link shortener' };
  if (FILE_EXT.test(u.pathname)) return { ok: false, reason: 'file download' };
  return { ok: true };
}
const PRIVATE_IP = /^(?:10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|f[cd][0-9a-f]{2}:|fe80:|::ffff:(?:10|127|192\.168|169\.254)\.)/i;
export async function assertPublicHost(url) {
  const { lookup } = await import('dns/promises');
  const addrs = await lookup(new URL(url).hostname, { all: true });
  if (!addrs.length || addrs.some((a) => PRIVATE_IP.test(a.address))) throw new Error('host resolves to a private/loopback address');
}
// robots.txt — an employer page is read only if the site's robots.txt allows it for `*` (or for "gary").
// Google's semantics: 4xx / no file → allowed; 5xx / unreachable → NOT allowed (we don't know the site's wish).
// Longest matching rule wins, Allow wins a tie; `*` and `$` wildcards. One fetch per host per run.
const robotsCache = new Map();
const robotsSitemapCache = new Map(); // host → the `Sitemap:` URLs its robots.txt declares
export function parseRobots(txt) {
  const groups = []; let cur = null; let lastWasAgent = false;
  for (const raw of String(txt).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i); if (!m) continue;
    const k = m[1].toLowerCase(); const v = m[2].trim();
    if (k === 'user-agent') { if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', path: v });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a === 'gary' || a.startsWith('gary')));
  return (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
}
export function robotsAllow(rules, pathAndQuery) {
  let best = null;
  for (const r of rules) {
    if (!r.path) continue; // "Disallow:" (empty) = allow all
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(pathAndQuery) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}
export async function robotsAllows(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.host)) {
    robotsCache.set(u.host, (async () => {
      try {
        await assertPublicHost(`https://${u.host}/robots.txt`);
        const res = await fetch(`https://${u.host}/robots.txt`, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        if (res.status >= 500) return null;               // server error → don't read the site this run
        if (!res.ok) return [];                           // 4xx → no rules
        if (new URL(res.url).hostname !== u.hostname && urlSafety(res.url).ok === false) return [];
        const txt = (await res.text()).slice(0, 500_000);
        robotsSitemapCache.set(u.host, [...txt.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]).slice(0, 10));
        return parseRobots(txt);
      } catch { return null; }
    })());
  }
  const rules = await robotsCache.get(u.host);
  if (rules === null) return false;
  return robotsAllow(rules, u.pathname + u.search);
}
// GET a company page safely: re-validates every redirect hop (max 3), HTML only, 2 MB cap, 15 s timeout.
// Text only — nothing is executed, rendered or saved; the page never reaches the user's browser.
// robots.txt is honored on every hop (`robots:` error → the LM does not WebFetch that page either).
const HTML_TYPES = /text\/html|application\/xhtml/i;
const XML_TYPES = /xml|text\/plain/i;
export const safeGetHtml = (url) => safeGet(url, HTML_TYPES);
async function safeGet(url, types) {
  let cur = url;
  for (let hop = 0; hop <= 3; hop++) {
    const s = urlSafety(cur);
    if (!s.ok) throw new Error(`unsafe link (${s.reason}): ${cur}`);
    await assertPublicHost(cur);
    if (!(await robotsAllows(cur))) throw new Error(`robots: robots.txt does not allow reading ${cur}`);
    const res = await fetch(cur, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { accept: types === HTML_TYPES ? 'text/html' : 'application/xml, text/xml' } });
    if (res.status >= 300 && res.status < 400) { cur = new URL(res.headers.get('location') || '', cur).href; continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!types.test(res.headers.get('content-type') || '')) throw new Error(types === HTML_TYPES ? 'not an HTML page' : 'not an XML document');
    if (Number(res.headers.get('content-length') || 0) > 2_000_000) throw new Error('page too large');
    const reader = res.body.getReader(); const chunks = []; let size = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 2_000_000) { reader.cancel(); break; } chunks.push(value); }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error('too many redirects');
}

const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const onDomain = (host, d) => host === d || host.endsWith('.' + d);
// The registrable domain ("same site" test): `careers.acme.com.co` → `acme.com.co`, never `com.co` (the old
// last-two-labels rule let a careers link to ANY .com.co / .com.mx / .com.ar / .co.uk site pass as the same employer).
const SECOND_LEVEL = new Set(['com', 'net', 'org', 'gov', 'gob', 'edu', 'ac', 'co', 'mil', 'nom', 'int', 'or', 'ne', 'go', 'info', 'biz', 'ltd', 'plc', 'sch', 'web']);
export function registrableDomain(host) {
  const p = String(host || '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (p.length >= 3 && p[p.length - 1].length === 2 && SECOND_LEVEL.has(p[p.length - 2])) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}

// URL → { kind, provider?, slug?, careers_url?, channel? }
export function classify(url) {
  const safe = urlSafety(url);
  if (!safe.ok) return { kind: 'unsafe', reason: safe.reason };
  const host = hostOf(url);
  const u = url.replace(/^http:/, 'https:');
  const ats = [
    ['greenhouse', /(?:boards|job-boards(?:\.eu)?)\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?([\w-]+)/i, (s) => `https://job-boards.greenhouse.io/${s}`],
    ['greenhouse', /boards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)/i, (s) => `https://job-boards.greenhouse.io/${s}`],
    ['lever', /jobs(?:\.eu)?\.lever\.co\/([\w.-]+)/i, (s) => `https://jobs.lever.co/${s}`],
    ['ashby', /jobs\.ashbyhq\.com\/([\w.%-]+)/i, (s) => `https://jobs.ashbyhq.com/${s}`],
    ['workable', /apply\.workable\.com\/([\w-]+)/i, (s) => `https://apply.workable.com/${s}`],
    ['smartrecruiters', /(?:careers|jobs)\.smartrecruiters\.com\/([\w-]+)/i, (s) => `https://jobs.smartrecruiters.com/${s}`],
    ['recruitee', /([\w-]+)\.recruitee\.com/i, (s) => `https://${s}.recruitee.com`],
  ];
  for (const [provider, re, mk] of ats) {
    const m = u.match(re);
    if (m && /^\w[\w%-]*(?:\.[\w%-]+)*$/.test(m[1]) && !['embed', 'v1', 'api', 'www'].includes(m[1].toLowerCase())) {
      if (BOARD_SLUGS[provider]?.includes(m[1].toLowerCase())) return { kind: 'board' };
      return { kind: 'ats', provider, slug: m[1].toLowerCase(), careers_url: mk(m[1]) };
    }
  }
  const wd = u.match(/^https:\/\/([\w-]+)\.(wd[\w-]*)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)/);
  if (wd) return { kind: 'ats', provider: 'workday', slug: `${wd[1]}/${wd[3]}`.toLowerCase(), careers_url: `https://${wd[1]}.${wd[2]}.myworkdayjobs.com/${wd[3]}` };
  for (const [d, channel] of Object.entries(CHANNEL_HOSTS)) if (onDomain(host, d)) return { kind: 'board', channel };
  if (MARKETPLACE_HOSTS.some((d) => onDomain(host, d))) return { kind: 'marketplace' };
  if (BOARD_HOSTS.some((d) => onDomain(host, d))) return { kind: 'board' };
  if (OTHER_ATS.some((d) => onDomain(host, d))) {
    const seg = new URL(u).pathname.split('/').filter(Boolean)[0] || '';
    if (host === 'jobs.breezy.hr') return { kind: 'ats', provider: null, slug: null, careers_url: u }; // shared role link, no tenant
    const shared = SHARED_ATS_HOST.test(host) && seg;
    const careers_url = shared ? `https://${host}/${seg}` : `https://${host}`;
    const provider = WEB_PROVIDERS.find((p) => p.detect({ careers_url }))?.id || null;
    return { kind: 'ats', provider, slug: (shared ? seg : host.split('.')[0]).toLowerCase(), careers_url };
  }
  return { kind: 'site', host };
}

// Embedded ATS links inside a company careers page (iframes, "View openings" buttons, script configs).
export function findEmbeddedAts(html) {
  const out = new Map();
  const re = /https?:\/\/(?:boards|job-boards(?:\.eu)?)\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?[\w-]+|https?:\/\/jobs(?:\.eu)?\.lever\.co\/[\w.-]+|https?:\/\/jobs\.ashbyhq\.com\/[\w.%-]+|https?:\/\/apply\.workable\.com\/[\w-]+|https?:\/\/(?:careers|jobs)\.smartrecruiters\.com\/[\w-]+|https?:\/\/[\w-]+\.recruitee\.com|https?:\/\/[\w-]+\.wd[\w-]*\.myworkdayjobs\.com\/[^"'\s<>?#]+|https?:\/\/[\w-]+\.breezy\.hr|https?:\/\/[\w-]+(?:\.na|\.eu)?\.teamtailor\.com|https?:\/\/[\w-]+\.jobs\.personio\.(?:de|com)|https?:\/\/jobs\.jobvite\.com\/[\w-]+/gi;
  for (const m of String(html).matchAll(re)) {
    const c = classify(m[0].replace(/^http:/i, 'https:'));
    if (c.kind === 'ats' && c.provider) out.set(`${c.provider}:${c.slug}`, c);
  }
  // `Grnhse.Settings.boardToken = "acme"` / `data-board-token="acme"`
  for (const m of String(html).matchAll(/board[_-]?token["'\s:=]+["']([\w-]+)["']/gi)) {
    out.set(`greenhouse:${m[1].toLowerCase()}`, { kind: 'ats', provider: 'greenhouse', slug: m[1].toLowerCase(), careers_url: `https://job-boards.greenhouse.io/${m[1]}` });
  }
  return [...out.values()];
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9+#]+/g, ' ').trim();
export function titleMatcher(kws) {
  const list = kws.map(norm).filter(Boolean);
  return (title) => { const t = norm(title); return list.length === 0 || list.some((k) => t.includes(k)); };
}

// HTML (also entity-escaped HTML, as Greenhouse returns) → plain text.
export function htmlToText(h) {
  const dec = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  return dec(dec(String(h || ''))).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<(br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
// The requirements part of a JD (what §6.1 scores), else the start of the text. Capped so the LM reads little.
const REQ_HEAD = /(requirements|requisitos|qualifications|what you('|’)ll (need|bring)|what we('|’)re looking for|you (have|bring|are)|must[- ]haves?|about you|your profile|perfil|lo que buscamos|lo que necesitas|necesitamos|experiencia requerida|skills)/i;
export function requirementsOf(text, cap = 1800) {
  const lines = String(text).split('\n');
  const i = lines.findIndex((l) => l.length < 90 && REQ_HEAD.test(l));
  const body = (i >= 0 ? lines.slice(i) : lines).join('\n');
  return body.length > cap ? body.slice(0, cap) + ' …' : body;
}
// Location string vs the candidate's places (--places "country|region|city…"): match · remote-open · foreign · unspecified.
const LOCKED = /\b(us|usa|united states|u s|uk|united kingdom|europe|eu|emea|canada|india|apac|australia|germany|spain|poland)\b/;
const REGION_WORDS = /\b(latam|latin america|americas|emea|apac|europe|asia|africa|oceania|mena|dach|nordics|benelux)\b/;
export function placeOf(location, places) {
  const l = norm(location);
  if (!l) return 'unspecified';
  if (places.some((p) => p && l.includes(norm(p)))) return 'match';
  // Regions (LATAM, EMEA…) are not generic: they're `match` only when they're in the USER's --places.
  if (/\b(remote|remoto|anywhere|worldwide|international|global|work from home)\b/.test(l) && !LOCKED.test(l) && !REGION_WORDS.test(l)) return 'remote-open';
  return 'foreign';
}
// Role URL → its provider's public JSON (one GET, 0 tokens) + how to pick the JD text out of it.
export function jdSource(url) {
  const c = classify(url);
  if (c.kind !== 'ats' || !c.provider) return null;
  const segs = new URL(url).pathname.split('/').filter(Boolean);
  const id = segs[segs.length - 1] || '';
  if (c.provider === 'greenhouse') {
    const gid = (url.match(/jobs\/(\d+)/) || url.match(/gh_jid=(\d+)/) || [])[1];
    return gid && { api: `https://boards-api.greenhouse.io/v1/boards/${c.slug}/jobs/${gid}`, pick: (j) => htmlToText(j?.content), html: (j) => j?.content, loc: (j) => j?.location?.name };
  }
  if (c.provider === 'lever') return segs.length > 1 && { api: `https://api.lever.co/v0/postings/${c.slug}/${id}`,
    pick: (j) => [j?.descriptionPlain, ...(j?.lists || []).map((x) => `${x.text}\n${htmlToText(x.content)}`), j?.additionalPlain].filter(Boolean).join('\n'),
    html: (j) => [j?.description, ...(j?.lists || []).map((x) => `<h3>${x.text}</h3>${x.content}`), j?.additional].filter(Boolean).join('\n'),
    loc: (j) => [j?.categories?.location, j?.workplaceType].filter(Boolean).join(' · ') };
  if (c.provider === 'ashby') return segs.length > 1 && { api: `https://api.ashbyhq.com/posting-api/job-board/${c.slug}`,
    pick: (b) => { const j = (b?.jobs || []).find((x) => String(x.id) === id || String(x.jobUrl || '').includes(id)); return j ? (j.descriptionPlain || htmlToText(j.descriptionHtml)) : null; },
    html: (b) => (b?.jobs || []).find((x) => String(x.id) === id || String(x.jobUrl || '').includes(id))?.descriptionHtml,
    loc: (b) => { const j = (b?.jobs || []).find((x) => String(x.id) === id || String(x.jobUrl || '').includes(id)); return j && [j.location, j.workplaceType, ...(j.secondaryLocations || []).map((s) => s.location)].filter(Boolean).join(' · '); } };
  if (c.provider === 'smartrecruiters') { const pid = (id.match(/^\d{6,}/) || [])[0];
    return pid && { api: `https://api.smartrecruiters.com/v1/companies/${segs[0]}/postings/${pid}`,
      pick: (j) => Object.values(j?.jobAd?.sections || {}).map((x) => `${x.title || ''}\n${htmlToText(x.text)}`).join('\n'),
      html: (j) => Object.values(j?.jobAd?.sections || {}).map((x) => `<h3>${x.title || ''}</h3>${x.text || ''}`).join('\n'),
      loc: (j) => [j?.location?.city, j?.location?.country, j?.location?.remote ? 'remote' : ''].filter(Boolean).join(' · ') }; }
  // Text feeds (RSS / XML) that carry the full description — one GET per board, memoized per run.
  if (c.provider === 'teamtailor') {
    const find = (items) => items.find((x) => x.url.split('?')[0] === url.split('?')[0] || x.url.split('/').pop()?.split('-')[0] === id.split('-')[0]);
    return { api: `https://${new URL(url).hostname}/jobs.rss`, format: 'text', parse: (raw) => parseTeamtailorRss(raw, ''),
      pick: (items) => { const j = find(items); return j ? htmlToText(j.descriptionHtml) : null; }, html: (items) => find(items)?.descriptionHtml, loc: (items) => find(items)?.location };
  }
  if (c.provider === 'personio') {
    const pid = (url.match(/\/job\/(\d+)/) || [])[1]; const host = new URL(url).hostname;
    const find = (items) => items.find((x) => x.id === pid);
    return pid && { api: `https://${host}/xml`, format: 'text', parse: (raw) => parsePersonioXml(raw, '', host),
      pick: (items) => { const j = find(items); return j ? htmlToText(j.descriptionHtml) : null; }, html: (items) => find(items)?.descriptionHtml, loc: (items) => find(items)?.location };
  }
  return null;
}
// One provider read for a JD source, memoized per run (an Ashby board / Teamtailor RSS serves every role in it);
// one retry on a timeout, never on 4xx/429.
const jdMemo = new Map();
export function fetchJd(ctx, src) {
  if (!jdMemo.has(src.api)) {
    const get = () => (src.format === 'text' ? ctx.fetchText(src.api, { redirect: 'error' }) : ctx.fetchJson(src.api, { redirect: 'error' }));
    jdMemo.set(src.api, get().catch(async (e) => { if (!isTimeout(e)) throw e; await new Promise((r) => setTimeout(r, 3000)); return get(); })
      .then((raw) => (src.parse ? src.parse(raw) : raw)));
  }
  return jdMemo.get(src.api);
}
// Deterministic pre-rank of a role from its requirements (0 tokens): which of the candidate's skills appear, and
// whether the text locks the role to a market (US/EU/UK work authorization, "must be located in …"). This only
// ORDERS what the LM reads — the requirement-coverage judgment (skill §6.1) is still the LM's.
const LOCK_HINT = /\b(must|need to|required to|should)\s+(be\s+)?(located|based|resid\w*|living)\s+in\s+(the\s+)?(us|u\.s\.|usa|united states|uk|united kingdom|europe|eu|canada|india)\b|\b(us|u\.s\.)\s+(work\s+)?authori[sz]ation|\bgreen card\b|\bus citizen|\bw-?2 only\b|eligible to work in the (us|united states|uk|eu|european union)|security clearance/i;
export function skillSignals(text, skills) {
  const t = ` ${norm(text)} `;
  const hits = skills.filter((k) => norm(k) && t.includes(` ${norm(k)} `));
  const lock = String(text).match(LOCK_HINT);
  return { skillHits: hits, ...(lock ? { lockHint: lock[0].slice(0, 80) } : {}) };
}
// Mass-posting: the SAME title listed in several cities/locations is ONE role for the user (one row, the spread
// noted) — a distribution pattern, never an accusation. Folded within one employer's list, newest copy first.
const PLACE_RANK = { match: 0, 'remote-open': 1, unspecified: 2, foreign: 3 };
export function foldMassPostings(rows) {
  const byTitle = new Map();
  for (const r of rows) { const k = norm(r.title); byTitle.set(k, [...(byTitle.get(k) || []), r]); }
  return [...byTitle.values()].map((g) => {
    if (g.length === 1) return g[0];
    const best = [...g].sort((a, b) => (PLACE_RANK[a.place] ?? 2) - (PLACE_RANK[b.place] ?? 2) || (a.postedDays ?? 1e9) - (b.postedDays ?? 1e9))[0];
    const locations = [...new Set(g.map((r) => r.location).filter(Boolean))];
    return { ...best, copies: g.length, locations: locations.slice(0, 8), urls: g.map((r) => r.url).slice(0, 5) };
  });
}
// Board health: a provider whose list comes back garbled, or empty after it used to have roles, is reported (not
// silently treated as "no openings") — the parser or the board may have changed.
export function boardHealth(jobs, prevOpen) {
  const issues = [];
  if (jobs.length) {
    if (jobs.every((j) => !String(j.title || '').trim())) issues.push('every title empty');
    else if (jobs.filter((j) => /<\/?[a-z]|&(amp|lt|gt|quot|#\d+);/i.test(j.title || '')).length > jobs.length / 2) issues.push('HTML/entities in titles');
    if (jobs.some((j) => j.url && !/^https:\/\//.test(j.url))) issues.push('non-https role URLs');
    if (jobs.every((j) => !j.url)) issues.push('no role URLs');
  } else if (prevOpen > 0) issues.push(`0 open roles now (had ${prevOpen} last check) — board moved, closed or changed format`);
  return issues;
}
const isTimeout = (e) => /abort|timeout|ETIMEDOUT|ECONNRESET|fetch failed/i.test(String(e?.message || e));

// ── Deeper resolve: employer home → careers page → its ATS / JSON-LD JobPostings / sitemap (0 tokens) ─────────────
// Google `JobPosting` structured data (what Google for Jobs reads) — EVERY posting on the page, incl. ItemLists.
// A role URL must stay on the employer's domain (or its ATS); `validThrough` in the past → closed, dropped.
// A "JobPosting" whose title is the careers page itself ("Work with us - Acme") is SEO markup, not a role.
const GENERIC_JOB_TITLE = /^\s*(work with us|join (us|our team)|trabaj[ae] con nosotros|[uú]nete|careers?|carreras|empleos?|vacantes|ofertas( laborales)?|oportunidades( laborales)?|jobs?|open positions)\b/i;
export function jsonLdJobs(html, page) {
  const out = []; const site = registrableDomain(hostOf(page));
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let nodes; try { nodes = [JSON.parse(m[1].trim())].flat(); } catch { continue; }
    const flat = [];
    const walk = (n) => { if (!n || typeof n !== 'object') return; flat.push(n); for (const k of ['@graph', 'itemListElement']) [n[k]].flat().forEach((x) => walk(x?.item ?? x)); };
    nodes.forEach(walk);
    for (const j of flat.filter((n) => /JobPosting/i.test([n['@type']].flat().join(' ')))) {
      const until = Date.parse(j.validThrough || ''); if (Number.isFinite(until) && until < Date.now()) continue;
      let url = page; try { const u = new URL(j.url || page, page); if (urlSafety(u.href).ok && (registrableDomain(u.hostname) === site || classify(u.href).kind === 'ats')) url = u.href; } catch { /* keep page */ }
      const loc = [j.jobLocation].flat().filter(Boolean).map((l) => [l.address?.addressLocality, l.address?.addressRegion, l.address?.addressCountry?.name ?? l.address?.addressCountry].filter(Boolean).join(', ')).join(' | ');
      const req = [j.applicantLocationRequirements].flat().filter(Boolean).map((r) => r.name || r).join(' | ');
      const t = Date.parse(j.datePosted || '');
      out.push({ title: htmlToText(j.title || j.name || ''), url, location: [loc, req, j.jobLocationType === 'TELECOMMUTE' ? 'Remote' : ''].filter(Boolean).join(' · '),
        ...(Number.isFinite(t) ? { postedAt: t } : {}) });
    }
  }
  return out.filter((j) => j.title && !GENERIC_JOB_TITLE.test(j.title));
}
// Links that look like the employer's hiring page (path, subdomain or anchor text), same registrable domain or an
// ATS — best first, ≤ `max`. Blog/news/press links are never followed.
const CAREER_WORDS = /careers?|carreras?|trabaj[ae][- _]?con[- _]?nosotros|trabaja|trabalhe|empleos?|vacantes?|vagas|jobs?\b|join[- _]?(us|our[- _]?team)|work[- _]?with[- _]?us|oportunidades|talento|open[- _]?positions|ofertas[- _]?laborales|hiring/i;
export function careerLinks(html, page, max = 3) {
  const site = registrableDomain(hostOf(page)); const scored = new Map();
  for (const m of String(html).matchAll(/<a\b[^>]*?href=["']([^"'#\s]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    let u; try { u = new URL(m[1], page); } catch { continue; }
    if (u.href === page || !urlSafety(u.href).ok || /\/(blog|news|noticias|prensa|press|articulos?|articles?)\b/i.test(u.pathname)) continue;
    const ats = classify(u.href).kind === 'ats';
    if (!ats && registrableDomain(u.hostname) !== site) continue;
    const score = (CAREER_WORDS.test(u.pathname) ? 3 : 0) + (CAREER_WORDS.test(u.hostname.split('.')[0]) ? 3 : 0) + (CAREER_WORDS.test(htmlToText(m[2])) ? 2 : 0) + (ats ? 3 : 0);
    if (score >= 2) scored.set(u.href, Math.max(score, scored.get(u.href) || 0));
  }
  return [...scored].sort((a, b) => b[1] - a[1]).slice(0, max).map(([h]) => h);
}
// Sitemap → job-detail URLs (title from the slug) + any ATS link. Reads the robots.txt-declared sitemap (else
// /sitemap.xml) and, for a sitemap index, only the ≤2 children whose name says jobs/careers — never the whole site.
const JOB_PATH = /\/(careers?|carreras?|jobs?|empleos?|vacantes?|trabaja[\w-]*|oportunidades|vagas|positions?|ofertas)\/(?:[^/]+\/)*[^/]*[a-z][^/]*\/?$/i;
const locsOf = (xml) => [...String(xml).matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
export function sitemapJobs(urls, site) {
  const ats = new Map(); const jobs = [];
  for (const h of urls) {
    let u; try { u = new URL(h); } catch { continue; }
    const c = classify(u.href);
    if (c.kind === 'ats') { if (c.provider) ats.set(`${c.provider}:${c.slug}`, c); continue; }
    if (registrableDomain(u.hostname) !== site || !JOB_PATH.test(u.pathname)) continue;
    const slug = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    const title = slug.replace(/\.(html?|php|aspx?)$/i, '').replace(/(^|[-_])(\d{3,}|[0-9a-f]{8,})(?=[-_]|$)/gi, ' ').replace(/[-_+]+/g, ' ').trim();
    if (title.split(' ').length < 2) continue; // `/careers/apply`, `/jobs/123` — not a role
    jobs.push({ title, url: u.href, location: '' });
  }
  return { ats: [...ats.values()], jobs: jobs.slice(0, 300) };
}
async function sitemapOf(page) {
  const u = new URL(page); const site = registrableDomain(u.hostname);
  const declared = (robotsSitemapCache.get(u.host) || []).filter((x) => { try { return registrableDomain(new URL(x).hostname) === site; } catch { return false; } });
  const first = declared[0] || `https://${u.host}/sitemap.xml`;
  let xml = await safeGet(first, XML_TYPES);
  if (/<sitemapindex/i.test(xml)) {
    const kids = locsOf(xml).filter((x) => /job|career|carrera|empleo|vacan|trabaj|position|oportunidad|vaga/i.test(x)).slice(0, 2);
    const parts = []; for (const k of kids) parts.push(await safeGet(k, XML_TYPES).catch(() => '')); // serial: one request per host
    xml = parts.join('\n');
  }
  return { source: first, ...sitemapJobs(locsOf(xml), site) };
}
const isShell = (html) => /<script/i.test(html) && htmlToText(html).length < 600;
// One employer site → { ats[], jobs[], careers, via, jsShell }. ≤ maxPages HTML pages + ≤3 sitemap reads; every
// page through safeGet (link safety, private-IP block, robots.txt). A robots refusal on the HOME page propagates.
export async function resolveSite(url, { maxPages = 4 } = {}) {
  const out = { ats: [], jobs: [], careers: null, via: null, jsShell: false, pages: 1 };
  const look = (html, page) => {
    const a = findEmbeddedAts(html); if (a.length) { Object.assign(out, { ats: a, careers: page, via: 'embedded' }); return true; }
    const j = jsonLdJobs(html, page); if (j.length) { Object.assign(out, { jobs: j, careers: page, via: 'jsonld' }); return true; }
    return false;
  };
  const html = await safeGetHtml(url);
  if (look(html, url)) return out;
  let shell = isShell(html) ? url : null;
  const seen = new Set([url]); const queue = careerLinks(html, url);
  for (const link of queue) {
    if (out.pages >= maxPages) break;
    if (seen.has(link)) continue; seen.add(link);
    const lc = classify(link);
    if (lc.kind === 'ats') { Object.assign(out, { ats: [lc], careers: link, via: 'link' }); return out; }
    try {
      const h = await safeGetHtml(link); out.pages++;
      if (look(h, link)) return out;
      out.careers ||= link; if (isShell(h)) shell = link;
      queue.push(...careerLinks(h, link, 2).filter((l) => !seen.has(l))); // careers page → its "see openings" link
    } catch { /* robots / 404 on a sub-page → try the next link */ }
  }
  try {
    const sm = await sitemapOf(url);
    if (sm.ats.length) { Object.assign(out, { ats: sm.ats, careers: out.careers || sm.source, via: 'sitemap' }); return out; }
    if (sm.jobs.length) { Object.assign(out, { jobs: sm.jobs, careers: out.careers || sm.source, via: 'sitemap' }); return out; }
  } catch { /* no sitemap */ }
  // A JS-only HOME is not a careers portal (nothing to query) — only a JS careers page is (§3.2: its JSON).
  if (shell) Object.assign(out, { jsShell: true, careers: out.careers || (shell !== url ? shell : null) });
  return out;
}

function defaultKeywords() {
  try {
    const f = JSON.parse(readFileSync(path.join(ROOT, 'config', 'easyapply-filter.json'), 'utf8'));
    return (f.titles || []).filter((t) => t && !/\{\{/.test(t));
  } catch { return []; }
}
// Geographic tiers of the target-employer plan (skill source-web §3 Step 0), in search order.
export const TIERS = ['country', 'region', 'city', 'global'];
const leadSlug = (n) => String(n).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const tierRank = (t) => { const i = TIERS.indexOf(t); return i < 0 ? TIERS.length : i; };
const loadCache = () => { try { return JSON.parse(readFileSync(CACHE, 'utf8')); } catch { return { companies: {} }; } };
const today = () => new Date().toISOString().slice(0, 10);
// Cache key of an employer's own portal: `portal:<host>` (or `portal:<host>/<tenant>` on a shared ATS host).
const portalKey = (url) => { const c = classify(url); return c.kind === 'ats' && c.slug ? `portal:${hostOf(url)}/${c.slug}` : `portal:${hostOf(url)}`; };

// --yield: which lanes / engines / queries produced DIRECT employers (offline, reads yield.jsonl). The LM reads it
// at the start of a run to spend its search budget on the strategies that worked (skill §3.5).
function yieldReport(days) {
  const since = Date.now() - days * DAY;
  let rows = [];
  try { rows = readFileSync(YIELD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => Date.parse(r.date) >= since); } catch { /* none yet */ }
  const F = ['urls', 'direct', 'notDirect', 'newEmployers', 'matching'];
  const agg = (keyf) => {
    const m = new Map();
    for (const r of rows) { const k = keyf(r) || '—'; const a = m.get(k) || { queries: 0, ...Object.fromEntries(F.map((f) => [f, 0])) }; a.queries++; for (const f of F) a[f] += r[f] || 0; m.set(k, a); }
    return [...m].map(([key, a]) => ({ key, ...a, newPerQuery: +(a.newEmployers / a.queries).toFixed(2), directShare: a.urls ? +(a.direct / a.urls).toFixed(2) : 0 }))
      .sort((x, y) => y.newPerQuery - x.newPerQuery || y.directShare - x.directShare);
  };
  return { days, queries: rows.length, byLane: agg((r) => r.lane), byEngine: agg((r) => r.engine),
    best: [...rows].filter((r) => r.newEmployers || r.matching).sort((a, b) => (b.newEmployers * 2 + b.matching) - (a.newEmployers * 2 + a.matching)).slice(0, 10)
      .map(({ q, lane, engine, newEmployers, matching }) => ({ q, lane, engine, newEmployers, matching })),
    dead: rows.filter((r) => !r.direct).slice(-15).map(({ q, lane, engine, notDirect }) => ({ q, lane, engine, notDirect })) };
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (n) => argv.includes(n);
  const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  const maxAge = Number(val('--max-age', Infinity));
  const out = val('--out', '');
  const valued = new Set(['--urls', '--kw', '--max-age', '--out', '--jd', '--places']);
  const places = (val('--places', '') || '').split('|').map((x) => x.trim()).filter(Boolean);
  let urls = argv.filter((a, i) => /^https?:\/\//i.test(a) && !valued.has(argv[i - 1]));
  const file = val('--urls', '');
  // `# q: <query>` / `# lane: …` / `# engine: …` lines attribute the URLs below them (per-query yield, §3.5).
  const urlQuery = new Map();
  if (file) {
    let cur = {};
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*#\s*(q|query|lane|engine)\s*:\s*(.*)$/i);
      if (m) { cur = { ...cur, [m[1].toLowerCase() === 'query' ? 'q' : m[1].toLowerCase()]: m[2].trim() }; continue; }
      for (const u of line.split(/\s+/).filter((x) => /^https?:\/\//i.test(x))) { urls.push(u); if (cur.q && !urlQuery.has(u)) urlQuery.set(u, { ...cur }); }
    }
  }
  urls = [...new Set(urls)];
  if (flag('--yield')) return emit(yieldReport(Number(val('--days', 60))), out);
  const kws = (val('--kw', '') || '').split('|').map((s) => s.trim()).filter(Boolean);
  const keywords = kws.length ? kws : defaultKeywords();

  const classified = urls.map((url) => ({ url, ...classify(url) }));
  const report = {
    generated: new Date().toISOString(), maxAgeDays: Number.isFinite(maxAge) ? maxAge : null, keywords,
    notDirect: classified.filter((c) => c.kind === 'board' || c.kind === 'marketplace')
      .map(({ url, kind, channel }) => ({ url, kind, ...(channel ? { channel } : {}) })),
    unsafe: classified.filter((c) => c.kind === 'unsafe').map(({ url, reason }) => ({ url, reason })),
    toConfirm: [], jsShell: [], atsUnlisted: [], closedHits: [], portals: [], leads: [], leadsResolved: [], leadsUnresolved: [], companies: [],
    shortlist: [], shortlistUnread: [], robotsBlocked: [], health: [], errors: [],
  };
  // Cache maintenance (no network): register an employer's own careers portal / mark an entry as skipped.
  if (flag('--add-portal') || flag('--skip') || flag('--add-lead')) {
    const cache = loadCache();
    const tier = val('--tier', '');
    if (tier && !TIERS.includes(tier)) { console.error(`--tier must be one of ${TIERS.join('|')}`); process.exit(2); }
    if (flag('--add-lead')) {
      if (!tier) { console.error('--add-lead needs --tier'); process.exit(2); }
      const sector = val('--sector', '');
      for (const name of val('--add-lead', '').split('|').map((n) => n.trim()).filter(Boolean)) {
        const key = `lead:${leadSlug(name)}`;
        if (Object.values(cache.companies).some((c) => c.kind !== 'lead' && leadSlug(c.name || '') === leadSlug(name))) continue; // already resolved
        cache.companies[key] = { ...(cache.companies[key] || {}), kind: 'lead', name, tier, ...(sector ? { sector } : {}),
          firstSeen: cache.companies[key]?.firstSeen || new Date().toISOString().slice(0, 10) };
      }
      console.log(`leads: ${Object.values(cache.companies).filter((c) => c.kind === 'lead').length}`);
    }
    if (flag('--add-portal')) {
      const url = val('--add-portal', ''); const c = classify(url);
      if (c.kind === 'unsafe' || c.kind === 'board' || c.kind === 'marketplace') { console.error(`refused: ${c.kind} ${c.reason || ''} ${url}`); process.exit(2); }
      const key = c.kind === 'ats' && c.provider ? `${c.provider}:${c.slug}` : c.kind === 'ats' ? `portal:${hostOf(url)}/${c.slug}` : `portal:${hostOf(url)}`;
      cache.companies[key] = { ...(cache.companies[key] || {}), ...(c.provider ? c : { kind: 'portal', careers_url: url }), name: val('--name', hostOf(url)),
        ...(tier ? { tier } : {}), firstSeen: cache.companies[key]?.firstSeen || new Date().toISOString().slice(0, 10) };
      const lead = `lead:${leadSlug(cache.companies[key].name)}`;
      if (cache.companies[lead]) { cache.companies[key].tier ||= cache.companies[lead].tier; delete cache.companies[lead]; } // lead resolved
      console.log(`added ${key}`);
    }
    if (flag('--skip')) {
      const key = val('--skip', '');
      if (!cache.companies[key]) { console.error(`no cache entry ${key}`); process.exit(2); }
      cache.companies[key].skip = val('--reason', 'skipped');
      console.log(`skipped ${key}`);
    }
    mkdirSync(path.dirname(CACHE), { recursive: true });
    writeFileSync(CACHE, JSON.stringify(cache, null, 2));
    return;
  }
  if (flag('--classify-only') || flag('--dry-run')) {
    report.ats = classified.filter((c) => c.kind === 'ats');
    report.toConfirm = classified.filter((c) => c.kind === 'site').map((c) => c.url);
    return emit(report, out);
  }

  // Same API hosts as the ATS scan → same lock: never both at once (one bot per site, CLAUDE.md).
  const { acquireSiteLock } = await import('./_site-lock.mjs');
  await acquireSiteLock('ats-scan', { http: true });   // HTTP only (no browser): never takes a browser bot slot
  const ctx = makeHttpCtx();
  // --jd <role url>: the JD's requirements straight from the provider's public JSON (Ashby/Lever/Greenhouse/
  // SmartRecruiters) — replaces a WebFetch of a JS-only page or a 700k-char board (0 tokens until the LM reads it).
  if (flag('--jd')) {
    const url = val('--jd', ''); const src = jdSource(url);
    if (!src) { console.error(`--jd: not a role URL of a supported ATS (greenhouse/lever/ashby/smartrecruiters/teamtailor/personio): ${url}`); process.exit(2); }
    const j = await fetchJd(ctx, src);
    const raw = src.html?.(j);
    const g = raw ? guardPosting(raw) : null;
    const text = g?.text || src.pick(j);
    if (!text) { console.log(JSON.stringify({ url, closed: true, why: 'role not in the provider data any more' })); return; }
    const location = src.loc(j) || '';
    // The LM reads ONLY the guarded text; anything hidden/instruction-shaped is quoted under `integrity`, never obeyed.
    const integrity = g ? { verdict: g.verdict, summary: g.summary, ...(g.verdict !== 'clean' ? { hidden: g.hidden, injection: g.injection, invisible: g.invisible.flags } : {}) } : { verdict: 'unchecked' };
    return emit({ url, location, ...(places.length ? { place: placeOf(location, places) } : {}), integrity, requirements: requirementsOf(text) }, out);
  }
  const cache = loadCache();
  const knownBefore = new Set(Object.keys(cache.companies));
  const hitUrls = new Map(); // target key → the role URLs the search returned (to flag the ones no longer listed)
  const targets = new Map();
  const siteLists = []; // employers' own sites read at 0 tokens (JSON-LD JobPosting / sitemap) → listed like a board
  const addTarget = (c, source) => { if (c.provider) targets.set(`${c.provider}:${c.slug}`, { ...c, source }); };
  const meta = (c) => ({ name: c.name, ...(c.tier ? { tier: c.tier } : {}), ...(c.sector ? { sector: c.sector } : {}), firstSeen: c.firstSeen || today(), ...(c.home ? { home: c.home } : {}) });

  // --discover: the employer MAP from Wikidata (0 LM tokens) — every company of the country with an OFFICIAL website,
  // added as leads WITH their real domain (never a guessed one). Big employers first (employees), every sector.
  if (flag('--discover')) {
    const countries = val('--country', '').split('|').map((x) => x.trim()).filter(Boolean);
    if (!countries.length) { console.error('--discover needs --country "<country>[|<country>…]"'); process.exit(2); }
    const tierOverride = val('--tier', '');
    if (tierOverride && !TIERS.includes(tierOverride)) { console.error(`--tier must be one of ${TIERS.join('|')}`); process.exit(2); }
    const city = norm(val('--city', ''));
    cache.meta ||= {}; cache.meta.countries ||= {};
    const known = new Set(Object.values(cache.companies).flatMap((c) => [c.home, c.kind === 'portal' ? c.careers_url : null].filter(Boolean).map((u) => registrableDomain(hostOf(u)))));
    const knownNames = new Set(Object.values(cache.companies).map((c) => coreName(c.name || '')).filter(Boolean));
    const summary = { added: 0, alreadyKnown: 0, notEmployerSite: 0, byTier: {}, bySector: {} };
    for (const country of countries) {
      try {
        const qid = cache.meta.countries[country] || await countryQid(ctx, country);
        if (!qid) { report.errors.push({ discover: `country not found on Wikidata: ${country}` }); continue; }
        cache.meta.countries[country] = qid;
        for (const e of await employersOf(ctx, qid, { limit: Number(val('--limit', 3000)) })) {
          if (!['site', 'ats'].includes(classify(e.site).kind)) { summary.notEmployerSite++; continue; }
          const d = registrableDomain(hostOf(e.site));
          if (known.has(d) || knownNames.has(coreName(e.name))) { summary.alreadyKnown++; continue; }
          known.add(d); knownNames.add(coreName(e.name));
          const tier = tierOverride || (city && norm(e.hq).includes(city) ? 'city' : 'country');
          cache.companies[`lead:${leadSlug(e.name)}`] = { kind: 'lead', name: e.name, tier, sector: e.sector, home: e.site, qid: e.qid,
            ...(e.employees ? { employees: e.employees } : {}), ...(e.hq ? { hq: e.hq } : {}), source: 'wikidata', firstSeen: today() };
          summary.added++; summary.byTier[tier] = (summary.byTier[tier] || 0) + 1; summary.bySector[e.sector] = (summary.bySector[e.sector] || 0) + 1;
        }
      } catch (e) { report.errors.push({ discover: country, error: String(e.message || e).slice(0, 160) }); }
    }
    report.discovered = summary;
    if (!flag('--resolve-leads') && !flag('--recheck')) { writeCache(cache); return emit(report, out); }
  }

  // ATS without a list provider (iCIMS, SuccessFactors, BambooHR…) are DIRECT — the LM just reads the board page.
  for (const c of classified) if (c.kind === 'ats') {
    if (!c.provider) { report.atsUnlisted.push(c.careers_url); continue; }
    addTarget(c, c.url);
    const k = `${c.provider}:${c.slug}`; hitUrls.set(k, [...(hitUrls.get(k) || []), c.url]);
  }
  const relist = [];
  if (flag('--recheck')) for (const [key, c] of Object.entries(cache.companies).sort((a, b) => tierRank(a[1].tier) - tierRank(b[1].tier))) {
    if (c.skip) continue;
    if (c.kind === 'lead') { report.leads.push({ name: c.name, tier: c.tier, ...(c.sector ? { sector: c.sector } : {}), ...(c.home ? { home: c.home } : {}), ...(c.unresolved ? { unresolved: c.unresolved } : {}) }); continue; }
    if (c.kind === 'portal') {
      const pc = classify(c.careers_url);
      if (pc.kind === 'ats' && pc.provider) { // a portal on an ATS that now has a list provider → migrate it
        const k = `${pc.provider}:${pc.slug}`; cache.companies[k] = { ...pc, ...meta(c) }; delete cache.companies[key]; addTarget({ ...pc, ...meta(c) }, 'cache'); continue;
      }
      if (c.listing) { relist.push([key, c]); continue; } // JSON-LD / sitemap portal → re-read at 0 tokens
      report.portals.push({ key, name: c.name, careers_url: c.careers_url, tier: c.tier || null, ...(c.jsShell ? { jsShell: true } : {}) });
    } else addTarget(c, 'cache');
  }
  for (const [key, c] of relist) {
    try {
      const r = await resolveSite(c.home || c.careers_url);
      if (r.ats.some((f) => f.provider)) for (const f of r.ats.filter((x) => x.provider)) addTarget({ ...f, ...meta(c) }, 'cache');
      else if (r.jobs.length) siteLists.push({ key, ...meta(c), careers_url: r.careers, via: r.via, jobs: r.jobs, source: 'cache' });
      else { report.health.push({ key, careers_url: c.careers_url, issues: [`no ${c.listing} listing found any more — portal changed or closed`] }); report.portals.push({ key, name: c.name, careers_url: c.careers_url, tier: c.tier || null }); }
    } catch (e) { report.errors.push({ key, error: String(e.message || e).slice(0, 160) }); }
  }

  // --resolve-leads: the map's leads → official site (Wikidata P856, exact name) → careers page → ATS / JSON-LD /
  // sitemap, at 0 tokens. Tier order, then the sectors that hire tech roles most, then the biggest employers.
  if (flag('--resolve-leads')) {
    const max = Number(val('--max', 40)); const force = flag('--force');
    const recent = (d) => d && Date.now() - Date.parse(d) < 14 * DAY;
    const leads = Object.entries(cache.companies).filter(([, c]) => c.kind === 'lead' && !c.skip && (force || !recent(c.lastTried)))
      .sort((a, b) => tierRank(a[1].tier) - tierRank(b[1].tier) || sectorRank(a[1].sector) - sectorRank(b[1].sector) || (b[1].employees || 0) - (a[1].employees || 0))
      .slice(0, max);
    let qid = null; const country = val('--country', '').split('|')[0].trim();
    if (country) { cache.meta ||= {}; cache.meta.countries ||= {}; qid = cache.meta.countries[country] || await countryQid(ctx, country).catch(() => null); if (qid) cache.meta.countries[country] = qid; }
    const need = leads.filter(([, c]) => !c.home).map(([, c]) => c.name);
    const sites = need.length ? await officialSites(ctx, need, { qid }).catch((e) => { report.errors.push({ wikidata: String(e.message || e).slice(0, 160) }); return new Map(); }) : new Map();
    const unresolved = (c, why, home) => { c.unresolved = why; report.leadsUnresolved.push({ name: c.name, tier: c.tier, ...(home ? { home } : {}), why }); };
    for (const [key, c] of leads) {
      c.lastTried = today();
      const home = c.home || sites.get(c.name)?.site;
      if (!home) { unresolved(c, 'no official website on Wikidata for this exact name → search it (§3 Lane A)'); continue; }
      const hc = classify(home);
      if (!['site', 'ats'].includes(hc.kind)) { c.skip = `official site is not an employer page (${hc.kind})`; continue; }
      c.home = home;
      try {
        const r = hc.kind === 'ats' ? { ats: [hc], jobs: [], careers: home } : await resolveSite(home);
        const listed = r.ats.filter((f) => f.provider);
        if (listed.length) {
          for (const f of listed) { const k = `${f.provider}:${f.slug}`; cache.companies[k] = { ...(cache.companies[k] || {}), ...f, ...meta(c) }; addTarget({ ...f, ...meta(c) }, home); }
          delete cache.companies[key]; report.leadsResolved.push({ name: c.name, how: `ATS ${listed.map((f) => f.provider).join('+')}`, careers_url: listed[0].careers_url }); continue;
        }
        if (r.jobs.length) {
          const k = portalKey(r.careers); cache.companies[k] = { ...(cache.companies[k] || {}), kind: 'portal', careers_url: r.careers, listing: r.via, ...meta(c) };
          siteLists.push({ key: k, ...meta(c), careers_url: r.careers, via: r.via, jobs: r.jobs, source: home });
          delete cache.companies[key]; report.leadsResolved.push({ name: c.name, how: r.via, careers_url: r.careers }); continue;
        }
        const url = r.ats[0]?.careers_url || r.careers;
        if (url) {
          const k = portalKey(url); cache.companies[k] = { ...(cache.companies[k] || {}), kind: 'portal', careers_url: url, ...meta(c), ...(r.jsShell ? { jsShell: true } : {}) };
          delete cache.companies[key];
          report.leadsResolved.push({ name: c.name, how: r.ats.length ? 'ATS sin lector (leer la página)' : r.jsShell ? 'portal JS (§3.2: su JSON)' : 'portal propio (§3.2: su buscador)', careers_url: url });
          report.portals.push({ key: k, name: c.name, careers_url: url, tier: c.tier || null, ...(r.jsShell ? { jsShell: true } : {}) });
          continue;
        }
        unresolved(c, r.jsShell ? 'official site is a JavaScript app (no readable links) → search "{employer} careers"'
          : 'official site found, no careers page linked from it → search "{employer} careers"', home);
      } catch (e) {
        const msg = String(e.message || e);
        if (msg.startsWith('robots:')) { report.robotsBlocked.push(home); unresolved(c, 'robots.txt asks not to read the site — only its own ATS board may be searched', home); }
        else unresolved(c, msg.slice(0, 120), home);
      }
    }
  }

  for (const c of classified.filter((x) => x.kind === 'site')) {
    if (!flag('--resolve')) { report.toConfirm.push(c.url); continue; }
    try {
      // Employer home or careers page → embedded ATS · JSON-LD JobPostings · up to 3 careers links (+1 level) · sitemap.
      const r = await resolveSite(c.url);
      for (const f of r.ats) { if (f.provider) addTarget(f, c.url); else report.atsUnlisted.push(f.careers_url); }
      if (r.jobs.length) {
        const k = portalKey(r.careers);
        cache.companies[k] = { ...(cache.companies[k] || {}), kind: 'portal', careers_url: r.careers, listing: r.via, name: cache.companies[k]?.name || hostOf(c.url), home: c.url, firstSeen: cache.companies[k]?.firstSeen || today() };
        siteLists.push({ key: k, ...meta(cache.companies[k]), careers_url: r.careers, via: r.via, jobs: r.jobs, source: c.url });
      }
      if (!r.ats.length && !r.jobs.length) {
        report.toConfirm.push(r.careers || c.url);
        // A JavaScript shell (little text, scripts) can't be read as text — look for its JSON or skip (§3.2).
        if (r.jsShell) report.jsShell.push(r.careers || c.url);
      }
    } catch (e) {
      const msg = String(e.message || e);
      if (msg.startsWith('robots:')) { report.robotsBlocked.push(c.url); continue; } // the site asked not to be read → not even WebFetch
      report.toConfirm.push(c.url); report.errors.push({ url: c.url, error: msg.slice(0, 160) });
    }
  }

  const match = titleMatcher(keywords);
  const now = Date.now();
  const listCompany = (key, t, jobs, via) => {
    let old = 0, other = 0;
    const keep = [];
    for (const j of jobs) {
      if (!match(j.title)) { other++; continue; }
      const days = typeof j.postedAt === 'number' ? Math.floor((now - j.postedAt) / DAY) : null;
      if (days !== null && days > maxAge) { old++; continue; }
      keep.push({ title: j.title, url: j.url, location: j.location || '', postedDays: days, ...(places.length ? { place: placeOf(j.location, places) } : {}) });
    }
    const folded = foldMassPostings(keep);
    folded.sort((a, b) => (a.postedDays ?? 1e9) - (b.postedDays ?? 1e9)); // newest first, undated last
    const health = boardHealth(jobs, cache.companies[key]?.lastOpen ?? 0);
    if (health.length) report.health.push({ key, careers_url: t.careers_url, issues: health });
    const name = cache.companies[key]?.name || t.name || t.slug;
    report.companies.push({ key, name, tier: cache.companies[key]?.tier || t.tier || null, provider: via, ...(t.slug ? { slug: t.slug } : {}), careers_url: t.careers_url,
      found_via: t.source, open: jobs.length, matching: folded, olderThanWindow: old, otherTitles: other });
    cache.companies[key] = { ...(cache.companies[key] || {}), ...(t.slug ? { provider: t.provider, slug: t.slug } : {}), careers_url: t.careers_url, name,
      ...(t.tier && !cache.companies[key]?.tier ? { tier: t.tier } : {}), ...(t.sector && !cache.companies[key]?.sector ? { sector: t.sector } : {}),
      firstSeen: cache.companies[key]?.firstSeen || t.firstSeen || today(), lastChecked: today(), lastMatches: folded.length, lastOpen: jobs.length };
  };
  for (const [key, t] of targets) {
    const provider = PROVIDERS.find((p) => p.id === t.provider);
    const entry = { name: t.name || t.slug, careers_url: t.careers_url };
    if (!provider?.detect?.(entry)) { report.atsUnlisted.push(t.careers_url); continue; }
    try {
      let jobs;
      try { jobs = await provider.fetch(entry, ctx); }
      catch (e) { if (!isTimeout(e)) throw e; await new Promise((r) => setTimeout(r, 3000)); jobs = await provider.fetch(entry, ctx); } // one retry on timeout, never on 4xx/429
      // Search hits for this board that are no longer on its live list → closed (don't spend a read on them).
      const listed = jobs.map((j) => j.url).join(' ');
      for (const h of hitUrls.get(key) || []) {
        const last = new URL(h).pathname.split('/').filter(Boolean).pop() || '';
        const id = (h.match(/gh_jid=(\d+)/) || [])[1] || (last.match(/^\d{6,}/) || [])[0] || last;
        if (id.length > 5 && id.toLowerCase() !== t.slug && !listed.includes(id)) report.closedHits.push(h);
      }
      listCompany(key, t, jobs, t.provider);
    } catch (e) { report.errors.push({ key, error: String(e.message || e).slice(0, 160) }); }
  }
  for (const s of siteLists) listCompany(s.key, s, s.jobs, s.via); // employer's own site: JSON-LD / sitemap

  // --shortlist N --skills "a|b": read the requirements of the N best-placed matching roles from their provider's
  // public data (0 tokens, posting guard applied) and rank them by the candidate skills they mention; roles whose
  // text locks them to another market go last. The LM then spends its reads on the top of this list only.
  const shortN = Number(val('--shortlist', 0));
  if (shortN > 0) {
    const skills = (val('--skills', '') || '').split('|').map((x) => x.trim()).filter(Boolean);
    const rows = report.companies.flatMap((co) => co.matching.map((m) => ({ company: co.name, tier: co.tier, ...m })))
      .filter((r) => r.place !== 'foreign')
      .sort((a, b) => (PLACE_RANK[a.place] ?? 2) - (PLACE_RANK[b.place] ?? 2) || tierRank(a.tier) - tierRank(b.tier) || (a.postedDays ?? 1e9) - (b.postedDays ?? 1e9));
    let read = 0;
    for (const r of rows) {
      const src = jdSource(r.url);
      if (!src || read >= shortN) { if (report.shortlistUnread.length < 60) report.shortlistUnread.push({ company: r.company, title: r.title, url: r.url, place: r.place, postedDays: r.postedDays, why: src ? 'beyond --shortlist N' : 'no JD API (posting-guard --url)' }); continue; }
      read++;
      try {
        const data = await fetchJd(ctx, src);
        const raw = src.html?.(data); const g = raw ? guardPosting(raw) : null; const text = g?.text || src.pick(data);
        if (!text) { report.closedHits.push(r.url); continue; }
        report.shortlist.push({ ...r, ...skillSignals(text, skills), ...(g && g.verdict !== 'clean' ? { integrity: g.verdict } : {}) });
      } catch (e) { report.errors.push({ url: r.url, error: String(e.message || e).slice(0, 160) }); }
    }
    report.shortlist.sort((a, b) => (a.lockHint ? 1 : 0) - (b.lockHint ? 1 : 0) || b.skillHits.length - a.skillHits.length
      || (PLACE_RANK[a.place] ?? 2) - (PLACE_RANK[b.place] ?? 2) || (a.postedDays ?? 1e9) - (b.postedDays ?? 1e9));
  }

  // Per-query yield (hits file `# q:` lines): what each search produced → yield.jsonl → `--yield` (§3.5).
  if (urlQuery.size) {
    const byQ = new Map();
    const stat = (u) => {
      const q = urlQuery.get(u); if (!q) return null;
      const k = JSON.stringify([q.q, q.lane || '', q.engine || '']);
      if (!byQ.has(k)) byQ.set(k, { date: today(), q: q.q, lane: q.lane || null, engine: q.engine || null, urls: 0, direct: 0, notDirect: 0, unsafe: 0, newEmployers: 0, matching: 0 });
      return byQ.get(k);
    };
    for (const c of classified) {
      const st = stat(c.url); if (!st) continue;
      st.urls++;
      if (c.kind === 'board' || c.kind === 'marketplace') st.notDirect++;
      else if (c.kind === 'unsafe') st.unsafe++;
      else if (c.kind === 'ats' && !c.provider) st.direct++;
    }
    for (const co of report.companies) {
      const st = stat(co.found_via); if (!st) continue;
      st.direct++; st.matching += co.matching.length; if (!knownBefore.has(co.key)) st.newEmployers++;
    }
    report.yield = [...byQ.values()];
    mkdirSync(path.dirname(YIELD), { recursive: true });
    appendFileSync(YIELD, report.yield.map((r) => JSON.stringify(r)).join('\n') + '\n');
  }
  report.toConfirm = [...new Set(report.toConfirm)];
  report.atsUnlisted = [...new Set(report.atsUnlisted)];
  report.jsShell = [...new Set(report.jsShell)];
  report.closedHits = [...new Set(report.closedHits)];
  writeCache(cache);
  emit(report, out);
}

function writeCache(cache) {
  mkdirSync(path.dirname(CACHE), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(cache, null, 2));
}

function emit(report, out) {
  const s = JSON.stringify(report, null, 2);
  if (out) { mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); writeFileSync(out, s); }
  console.log(s);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`web-companies: ${e.stack || e}`); process.exit(1); });
}
