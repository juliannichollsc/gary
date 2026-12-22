// Offline test for the Web local channel (0 tokens, no network, no browser): node engines/web-local.test.mjs
// web-contacts.mjs (address extraction + classification) · web-local-ledger.mjs (90-day window) · merge-offers section split.
import { extractEmails, classifyEmail, cfDecode, deobfuscate, contactsOf, areaRegex } from './web-contacts.mjs';
import { contactedSets, alreadyContacted, RECONTACT_DAYS } from './web-local-ledger.mjs';
import { mergeRows, sectionMatches } from './merge-offers.mjs';
import { placeFromContext, placeFromCv, resolvePlace, buildQueries, planFile, slug } from './web-local-plan.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };

// ── extraction ──
const cfHex = (s, k = 0x2a) => k.toString(16).padStart(2, '0') + [...s].map((c) => (c.charCodeAt(0) ^ k).toString(16).padStart(2, '0')).join('');
eq('cloudflare email protection decodes', cfDecode(cfHex('talento@acme.example')), 'talento@acme.example');
eq('deobfuscate [at]/[dot]', deobfuscate('rrhh [at] acme [dot] com'), 'rrhh@acme.com');
const html = `<a href="mailto:%20Talento@Acme.example?subject=HV">Escríbenos</a> <p>Ventas: ventas@acme.example</p>
  <span data-cfemail="${cfHex('info@acme.example')}"></span> <img src="logo@2x.png"> <p>Datos personales: habeasdata@acme.example</p>`;
eq('extractEmails: mailto + text + cf, junk dropped', extractEmails(html).emails.sort(), ['habeasdata@acme.example', 'info@acme.example', 'talento@acme.example', 'ventas@acme.example']);

// ── classification ──
const C = (e, o = {}) => { const r = classifyEmail(e, { siteDomain: 'acme.example', ...o }); return r && r.kind; };
eq('hr address on domain', C('talento@acme.example'), 'hr');
eq('hojasdevida', C('hojasdevida@acme.example'), 'hr');
eq('sales / privacy / billing never', [C('ventas@acme.example'), C('habeasdata@acme.example'), C('facturacion@acme.example')], [null, null, null]);
eq('another company domain never', C('rrhh@agency.example'), null);
eq('area address from --area', C('analytics@acme.example', { areaRe: /analytics|data/i }), 'area');
eq('area keywords match whole tokens (ti ≠ santiago)', [C('santiago@acme.example', { areaRe: areaRegex('ti|analytics') }), C('ti@acme.example', { areaRe: areaRegex('ti|analytics') }), C('analytics.team@acme.example', { areaRe: areaRegex('ti|analytics') })], [null, 'area', 'area']);
eq('person without recruiting context never', C('juan.perez@acme.example'), null);
eq('person the page presents as recruiting contact', C('juan.perez@acme.example', { context: 'Envía tu hoja de vida a juan.perez@acme.example' }), 'hr-person');
eq('free-mail only with recruiting context', [C('acmerrhh@gmail.com'), C('acme@gmail.com')], ['hr', null]);
eq('general address = last resort', C('info@acme.example'), 'general');

// ── contactsOf with a stub fetcher (home → careers page) ──
const pages = {
  'https://acme.example/': '<a href="/trabaja-con-nosotros">Trabaja con nosotros</a> <a href="/contacto">Contacto</a> info@acme.example',
  'https://acme.example/trabaja-con-nosotros': '<p>Envía tu hoja de vida a seleccion@acme.example</p>',
  'https://acme.example/contacto': '<p>ventas@acme.example</p>',
};
const r = await contactsOf('https://acme.example', { get: async (u) => { if (!(u in pages)) throw new Error('404'); return pages[u]; } });
eq('contactsOf picks the published recruiting address', [r.best?.email, r.best?.kind, r.best?.page], ['seleccion@acme.example', 'hr', 'https://acme.example/trabaja-con-nosotros']);
eq('contactsOf reads ≤5 pages of the same site', r.pagesRead.length, 3);
pages['https://acme.example/vacante-x'] = '<p>Envía tu hoja de vida a talento.humano@acme.example</p>';
const r2 = await contactsOf('https://acme.example', { extra: ['https://acme.example/vacante-x', 'https://evil.example/x'], get: async (u) => { if (!(u in pages)) throw new Error('404'); return pages[u]; } });
eq('contactsOf reads the extra page of the same site only', [r2.pagesRead.includes('https://acme.example/vacante-x'), r2.pagesRead.some((u) => u.includes('evil')), r2.all.some((a) => a.email === 'talento.humano@acme.example')], [true, false, true]);

// ── ledger (at most once every 90 days) ──
const today = new Date().toLocaleDateString('sv');
const old = new Date(Date.now() - (RECONTACT_DAYS + 5) * 86400000).toLocaleDateString('sv');
const MAP = ['## CANAL Web', '- [ ] **W** — Dev — 4 — https://w.io/jobs/1 — x', '', '## CANAL Web local — empresas locales (correo)',
  `- [x] **Acme** — Postulación espontánea — https://acme.example — enviado ${today} · contacto seleccion@acme.example`,
  `- [ ] **Old** — Postulación espontánea — https://old.example — borrador ${old} · contacto rrhh@old.example`, ''].join('\n');
const sets = contactedSets(MAP);
eq('ledger: same employer domain inside 90 days', alreadyContacted(sets, { site: 'https://www.acme.example/x', to: 'otro@acme.example' }).startsWith('employer contacted'), true);
eq('ledger: CANAL Web rows are not "contacted"', alreadyContacted(sets, { site: 'https://w.io', to: 'rrhh@w.io' }), '');
eq('ledger: older than 90 days → renewable', alreadyContacted(sets, { site: 'https://old.example', to: 'rrhh@old.example' }), '');

// ── merge-offers: Web and Web local are different sections ──
eq('sectionMatches Web ≠ Web local', [sectionMatches('## CANAL Web local — x', 'Web'), sectionMatches('## CANAL Web — x', 'Web'), sectionMatches('## CANAL Web local — x', 'Web local')], [false, true, true]);
const m = mergeRows(MAP, [{ channel: 'Web local', status: ' ', company: 'Beta', role: 'Postulación espontánea', url: 'https://beta.example', notes: 'borrador 2026-12-21 · contacto rrhh@beta.example' },
  { channel: 'Web', status: ' ', company: 'Z', role: 'Dev', score: 4.2, url: 'https://z.io/jobs/2', notes: 'y' }]);
const L = m.text.split('\n');
eq('merge: Web local row lands in its section', L.indexOf('- [ ] **Beta** — Postulación espontánea — https://beta.example — borrador 2026-12-21 · contacto rrhh@beta.example') > L.indexOf('## CANAL Web local — empresas locales (correo)'), true);
eq('merge: Web row stays in CANAL Web', L.indexOf('- [ ] **Z** — Dev — 4.2 — https://z.io/jobs/2 — y') < L.indexOf('## CANAL Web local — empresas locales (correo)'), true);

// ── per-city plan (temporary file, nothing about the place in code) ──
eq('placeFromContext: template placeholder → empty', placeFromContext('- Ubicación: {{CITY}}'), { city: '', country: '' });
eq('placeFromContext: "City, Country"', placeFromContext('- Ubicación: Springfield, Freedonia'), { city: 'Springfield', country: 'Freedonia' });
eq('plan file per city slug', [slug('São Tomé  City'), planFile('São Tomé City').endsWith('plan-sao-tome-city.json')], ['sao-tome-city', true]);
eq('placeFromCv: basics.location / placeholder', [placeFromCv('{"basics":{"location":"Springfield, Freedonia"}}').city, placeFromCv('{"location":"{{CITY}}, {{COUNTRY}}"}').city], ['Springfield', '']);
eq('resolvePlace: asked city wins', resolvePlace({ city: 'Shelbyville', source: 'request' }, '- Ubicación: Springfield, Freedonia', ''), { city: 'Shelbyville', country: '', source: 'request' });
eq('resolvePlace: gary-context › cv', resolvePlace({}, '- Ubicación: Springfield, Freedonia', '{"location":"Ogdenville, X"}').source, 'gary-context');
eq('resolvePlace: cv when context is a template', resolvePlace({}, '- Ubicación: {{CITY}}', '{"location":"Ogdenville, X"}'), { city: 'Ogdenville', country: 'X', source: 'cv' });
const qs = buildQueries({ city: 'Springfield', lang: ['en'], sectors: ['logistics'], area: { keywords: ['analytics'] }, titles: [] });
eq('queries = generic shapes × sector × city', [qs.length, qs.every((q) => q.q.includes('Springfield')), qs.some((q) => q.q.includes('analytics'))], [6, true, true]);
eq('no sectors → no queries (the LM reasons them first)', buildQueries({ city: 'X', lang: ['es'], sectors: [], area: { keywords: [] }, titles: [] }).length, 0);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
