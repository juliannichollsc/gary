#!/usr/bin/env node
// GARY — "how far should I search?" (0 tokens, OFFLINE: no network, no browser, no lock needed).
// Turns config/job-sources.yml (the candidate-agnostic SCOPE MAP: where the live offers are, by country, with traffic /
// posting evidence and how GARY may read each source) into the run plan for ONE user. The country, region and modality
// are the USER's onboarding answers (NotebookLM RAG / gary-context.md) passed as flags — never stored here.
//
//   node engines/sources-for.mjs --country MX --modality remote [--json]
//   node engines/sources-for.mjs --country DE --modality onsite
// Output: 1) wired channels to run now (country block + global/remote when remote), 2) the employer-direct layer
// (ATS / Web channel), 3) gaps the LM should PROPOSE to the user — never wire or log into silently:
// public-api (can be wired, 0 tokens) · api-key (the user registers a free key) · session (the user logs in; scout with
// website-analyzer first). A country without a block → global + Web channel, and say the map doesn't cover it yet.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Neighbours whose boards often list roles open to the whole region (only used for REMOTE users).
export const REGION = {
  LATAM: ['CO', 'MX', 'AR', 'CL', 'PE', 'EC', 'BR', 'VE', 'UY', 'BO', 'PY', 'GT', 'PA', 'CR', 'SV', 'HN', 'NI', 'DO', 'PR'],
  EU: ['ES', 'FR', 'DE', 'PT', 'IT', 'NL', 'PL', 'AT', 'CH'],
  NA: ['US', 'CA'],
  APAC: ['IN', 'AU', 'SG', 'JP', 'KR'],
};
export const regionOf = (cc) => Object.keys(REGION).find((r) => REGION[r].includes(cc)) || null;

export function plan(map, { country, modality }) {
  const cc = String(country || '').toUpperCase();
  const remote = /remote|mixed/.test(modality);
  const local = /onsite|hybrid|mixed/.test(modality);
  const own = map.countries?.[cc] || [];
  const region = regionOf(cc);
  const neighbours = remote && region ? REGION[region].filter((c) => c !== cc) : [];
  const pick = (list, why) => list.map((s) => ({ ...s, why }));
  const sources = [
    ...pick(own, local && !remote ? `${cc} (on-site/hybrid: only the user's city)` : cc),
    ...pick((map.global || []).filter((g) => remote || !g.remoteOnly), remote ? 'global / remote' : 'global (on-site/hybrid listings too)'),
    ...neighbours.flatMap((c) => pick((map.countries[c] || []).filter((s) => s.status === 'wired'), `${region} remote (${c})`)),
  ];
  const seen = new Set();
  const uniq = sources.filter((s) => { const k = `${s.domain}|${s.name}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const wired = uniq.filter((s) => s.status === 'wired');
  const PR = { P1: 0, P2: 1, P3: 2 };
  const gaps = uniq.filter((s) => s.status === 'candidate').sort((a, b) => (PR[a.priority] ?? 3) - (PR[b.priority] ?? 3) || (b.postings || 0) - (a.postings || 0));
  const tag = (s) => `${s.name}${s.priority ? ` [${s.priority}${s.postings ? ` · ${s.postings >= 1000 ? `${Math.round(s.postings / 1000)}k` : s.postings} ofertas/mes` : ''}${s.traffic ? ` · tráfico #${s.traffic}` : ''}]` : ''}`;
  const byAccess = (a) => gaps.filter((s) => s.access === a);
  return {
    country: cc, modality, covered: own.length > 0, region,
    run: wired.map(({ name, domain, why, notes }) => ({ name, domain, why, ...(notes ? { notes } : {}) })),
    direct: { ats: (map.ats || []).filter((a) => a.status === 'wired').map((a) => a.host), webChannel: 'source-web (employer career pages of the country/region/city)' },
    propose: {
      publicApi: byAccess('public-api').map(tag),
      apiKey: byAccess('api-key').map(tag),
      session: byAccess('session').map((s) => `${tag(s)} (${s.domain})`),
      web: byAccess('web').map(tag),
      ats: (map.ats || []).filter((a) => a.status === 'candidate').sort((a, b) => (PR[a.priority] ?? 3) - (PR[b.priority] ?? 3)).map((a) => `${a.host} [${a.priority}]`),
      employers: (map.employers || []).filter((e) => e.status === 'candidate').map((e) => `${e.name} (${e.domain})`),
    },
  };
}

function main() {
  const argv = process.argv.slice(2);
  const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  const country = val('--country', ''), modality = val('--modality', '');
  if (!/^[A-Za-z]{2}$/.test(country) || !/^(remote|onsite|hybrid|mixed)$/.test(modality)) {
    console.error('usage: node engines/sources-for.mjs --country <ISO2 from the user\'s answers> --modality remote|onsite|hybrid|mixed [--json]');
    process.exit(2);
  }
  const map = yaml.load(readFileSync(path.join(ROOT, 'config', 'job-sources.yml'), 'utf8'));
  const p = plan(map, { country, modality });
  if (argv.includes('--json')) return console.log(JSON.stringify(p, null, 2));
  console.log(`Plan — ${p.country} · ${p.modality}${p.region ? ` · región ${p.region}` : ''}${p.covered ? '' : '  ⚠ este país aún no está en el mapa: canales globales + canal Web; propón agregarlo'}`);
  console.log(`\n1) Correr (ya conectados): ${p.run.length}`);
  for (const s of p.run) console.log(`   · ${s.name} — ${s.domain}  [${s.why}]${s.notes ? `  ${s.notes}` : ''}`);
  console.log(`\n2) Ofertas DIRECTAS del empleador: ATS ${p.direct.ats.join(', ')} + ${p.direct.webChannel}`);
  console.log('\n3) Para PROPONER al usuario, por prioridad (nunca conectar ni iniciar sesión sin su OK):');
  const line = (t, l) => l.length && console.log(`   · ${t}: ${l.join(', ')}`);
  line('API pública (0 tokens)', p.propose.publicApi);
  line('API con clave gratuita (la registra el usuario)', p.propose.apiKey);
  line('Requieren SU sesión en el Chrome de automatización (website-analyzer primero)', p.propose.session);
  line('Sólo páginas públicas (canal Web)', p.propose.web);
  line('Más ATS de empleadores por cubrir', p.propose.ats);
  line('Portales propios de grandes empleadores (canal Web --add-portal)', p.propose.employers);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
