// GARY — Web channel: deterministic EMPLOYER discovery (0 LM tokens), used by engines/web-companies.mjs.
// Source = Wikidata (public, CC0, no login): the curated "official website" (P856) of every company of a country,
// so the target-employer map comes from DATA instead of the LM's memory, and no domain is ever guessed.
//   · employersOf(country)  → companies with an official website whose country (P17) or headquarters (P159) is in
//     the country — their industries (P452), HQ city, employees (P1128). Big employers are covered well; young
//     startups often aren't in Wikidata → the LM's plan + searches still fill that part (skill source-web §3).
//   · officialSites(names)  → for each employer NAME, the Wikidata item whose label/alias matches it exactly and
//     has an official website (prefers the candidate's country). No exact match → null (never a fuzzy guess).
// Candidate-agnostic: the country/city come from the run's flags (the user's onboarding answers), never from here.
// Network: query.wikidata.org + www.wikidata.org only, through providers/_http.mjs (one request in flight per host,
// jittered gap, 429 breaker) with a descriptive User-Agent as Wikimedia asks.

const UA = { 'user-agent': 'GARY/0.1 (job-search desktop app; https://github.com/juliannichollsc/gary)' };
const SPARQL = 'https://query.wikidata.org/sparql';
const API = 'https://www.wikidata.org/w/api.php';
// "Is a company" types (instance of, no subclass walk — the walk times out): business, enterprise, company, public
// company, startup, subsidiary, bank, holding, privately held company, software company, cooperative, state-owned
// enterprise, conglomerate.
const COMPANY_TYPES = 'wd:Q4830453 wd:Q6881511 wd:Q783794 wd:Q891723 wd:Q20019 wd:Q658255 wd:Q22687 wd:Q1589009 wd:Q219577 wd:Q18388277 wd:Q1137109 wd:Q2085381 wd:Q210167';

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const LEGAL = /\b(s a s|sas|s a|sa|s a b|ltda|ltd|limited|inc|llc|corp|corporation|gmbh|plc|bv|s de r l|de c v|sa de cv|group|grupo)\b/g;
export const coreName = (s) => norm(s).replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();

// Industry labels (English, from Wikidata) → the sector checklist of skill source-web §3 Step 0. Order = priority
// when resolving leads (employers that most often hire tech roles first).
export const SECTORS = [
  ['software / IT', /software|information technology|computer|internet|web service|saas|cloud|artificial intelligence|cyber|computer security|data|video game|it service|it consulting|information and communications/],
  ['fintech / finance', /fintech|financ|bank|insur|payment|credit|invest|stock exchange|pension|asset management/],
  ['telecom / media', /telecom|mobile phone|broadcast|media|publishing|television|radio|advertising|entertainment|music/],
  ['retail / e-commerce', /retail|e-commerce|ecommerce|wholesale|supermarket|consumer goods|marketplace|delivery/],
  ['consulting / BPO', /consult|outsourc|business process|professional services|staffing|human resources/],
  ['energy / utilities', /energy|electric|petroleum|oil|gas|mining|utility|water|renewable/],
  ['logistics / transport', /logistic|transport|airline|air transport|aviation|shipping|rail|courier|mail/],
  ['health / education', /health|hospital|pharma|medical|biotech|education|university|research/],
  ['industry / other', /./],
];
export function sectorOf(industries) {
  const text = norm([].concat(industries || []).join(' | '));
  if (!text) return 'unknown';
  return SECTORS.find(([, re]) => re.test(text))[0];
}
export const sectorRank = (s) => { const i = SECTORS.findIndex(([n]) => n === s); return i < 0 ? SECTORS.length : i; };

const httpsSite = (s) => { try { const u = new URL(String(s).replace(/^http:/i, 'https:')); return u.protocol === 'https:' ? `https://${u.host}/` : null; } catch { return null; } };

async function sparql(ctx, query) {
  const j = await ctx.fetchJson(`${SPARQL}?query=${encodeURIComponent(query)}`, { headers: { ...UA, accept: 'application/sparql-results+json' }, timeoutMs: 70_000 });
  return j?.results?.bindings || [];
}

/** Country name in es/en/pt (as the user wrote it) → Wikidata QID, or a QID passed through. */
export async function countryQid(ctx, name) {
  if (/^Q\d+$/.test(name)) return name;
  const lit = JSON.stringify(String(name).trim().toLowerCase());
  const rows = await sparql(ctx, `SELECT ?c WHERE { VALUES ?t { wd:Q6256 wd:Q3624078 } ?c wdt:P31 ?t; rdfs:label|skos:altLabel ?l.
    FILTER(LANG(?l) IN ("es","en","pt") && LCASE(STR(?l)) = ${lit}) } LIMIT 1`);
  const uri = rows[0]?.c?.value || '';
  return uri.split('/').pop() || null;
}

/** Companies of a country with an official website. → [{ name, qid, site, industries[], sector, hq, employees }] */
export async function employersOf(ctx, qid, { limit = 3000 } = {}) {
  const rows = await sparql(ctx, `SELECT ?co ?coLabel (SAMPLE(?s) AS ?site) (GROUP_CONCAT(DISTINCT ?indL; separator="|") AS ?inds)
    (SAMPLE(?hqL) AS ?hq) (MAX(?e) AS ?emp) WHERE {
    { ?co wdt:P17 wd:${qid} } UNION { ?co wdt:P159 ?h. ?h wdt:P17 wd:${qid} }
    ?co wdt:P856 ?s.
    { ?co wdt:P452 [] } UNION { VALUES ?t { ${COMPANY_TYPES} } ?co wdt:P31 ?t }
    FILTER NOT EXISTS { ?co wdt:P576 [] }
    OPTIONAL { ?co wdt:P452 ?ind. ?ind rdfs:label ?indL. FILTER(LANG(?indL)="en") }
    OPTIONAL { ?co wdt:P159 ?h2. ?h2 rdfs:label ?hqL. FILTER(LANG(?hqL) IN ("es","en")) }
    OPTIONAL { ?co wdt:P1128 ?e }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "es,en,pt". }
  } GROUP BY ?co ?coLabel ORDER BY DESC(?emp) LIMIT ${Number(limit) || 3000}`);
  const out = [];
  for (const b of rows) {
    const name = b.coLabel?.value || ''; const site = httpsSite(b.site?.value);
    if (!site || !name || /^Q\d+$/.test(name)) continue;
    const industries = (b.inds?.value || '').split('|').filter(Boolean);
    out.push({ name, qid: (b.co?.value || '').split('/').pop(), site, industries, sector: sectorOf(industries), hq: b.hq?.value || '', employees: Number(b.emp?.value) || null });
  }
  return out;
}

/** Employer names → Map(name → { site, qid, label } | null). Exact label/alias match only (legal suffixes ignored). */
export async function officialSites(ctx, names, { qid = null } = {}) {
  const res = new Map();
  const cands = new Map(); // name → [ids]
  for (const name of names) {
    const j = await ctx.fetchJson(`${API}?action=wbsearchentities&format=json&type=item&limit=7&language=es&uselang=es&search=${encodeURIComponent(name)}`, { headers: UA });
    const want = coreName(name);
    cands.set(name, (j?.search || []).filter((s) => [s.label, ...(s.aliases || []), s.match?.text].some((l) => l && coreName(l) === want)).map((s) => s.id));
  }
  const ids = [...new Set([...cands.values()].flat())];
  const ent = {};
  for (let i = 0; i < ids.length; i += 50) {
    const j = await ctx.fetchJson(`${API}?action=wbgetentities&format=json&props=claims|labels&languages=es|en&ids=${ids.slice(i, i + 50).join('|')}`, { headers: UA });
    Object.assign(ent, j?.entities || {});
  }
  const claim = (e, p) => (e?.claims?.[p] || []).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);
  for (const name of names) {
    const ok = (cands.get(name) || []).map((id) => ({ id, e: ent[id] })).filter(({ e }) => claim(e, 'P856').length && !claim(e, 'P576').length);
    // Prefer the item located in the user's country (a name shared by two companies in two countries).
    const best = (qid && ok.find(({ e }) => claim(e, 'P17').some((v) => v.id === qid))) || ok[0];
    const site = best && httpsSite(claim(best.e, 'P856')[0]);
    res.set(name, site ? { site, qid: best.id, label: best.e.labels?.es?.value || best.e.labels?.en?.value || name } : null);
  }
  return res;
}
