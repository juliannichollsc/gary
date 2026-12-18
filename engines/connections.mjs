// ============================================================================
// connections.mjs — THE single registry of GARY's connections (Conexiones panel) and HOW each one is verified.
//
// Every connection has an EXPLICIT verification rule + the reason it exists. The generic text heuristic is only
// for a NEW site under analysis (website-analyzer) — never for a mapped connection, because page text is user
// content (feeds, inboxes, job titles) and changes every day:
//   2026-11-10  GetOnBoard false YES: job title "Account Manager" matched the generic "account" signal.
//   2026-11-10  Gmail false NO: the inbox is full of "sign in"/"regístrate" e-mails.
//   2026-11-10  LinkedIn false NO: tightening the GENERIC rule for GetOnBoard removed the signals LinkedIn relied
//               on, and its feed shows "Regístrate" in posts → a shared heuristic fixed one site, broke another.
//   2026-11-10  Dice/Hireline false YES: login buttons hidden in a hamburger menu; Hireline keeps its login modal
//               in the DOM even when signed in.
// Rule types (checked on the tab the user already has open for that site — no navigation):
//   yes: selector that ONLY exists inside a session (logout link, messaging nav…) → present ⇒ logged in.
//   no:  { sel, text } logged-out markers (login/register links/buttons, HIDDEN ones count) → present ⇒ NOT logged in;
//        a settled page (≥3 s, >300 chars) without them ⇒ logged in. Used where a page renders WITHOUT a session.
//   A login/authwall/checkpoint URL is always NOT logged in.
// CHANGE PROTOCOL (MANDATORY — see .claude/skills/connections/SKILL.md): change ONLY the rule of the site you are
// fixing, never a shared heuristic; then run `node engines/check-connections.mjs` and confirm EVERY connection
// still reads correctly before and after the change. `src/components/Sidebar.tsx → INITIAL_CONNS` must list the
// same sites + login URLs (the self-test checks it).
// ============================================================================

export const CONNECTIONS = [
  { site: 'Gmail', loginUrl: 'https://mail.google.com/', host: 'mail.google.com',
    yes: 'a[href*="accounts.google.com/SignOutOptions"]',
    why: 'the inbox text is user content (e-mails say "sign in"/"regístrate"); the account switcher link exists only signed in' },
  { site: 'LinkedIn', loginUrl: 'https://www.linkedin.com/login', host: 'www.linkedin.com',
    yes: 'a[href*="/messaging/"], a[href*="/mynetwork/"], a[href$="linkedin.com/mynetwork"], a[href$="linkedin.com/messaging"]',
    why: 'feed posts contain "Regístrate"/"sign in"; the Messaging / My Network nav links exist only in a session. 2026-11-17: the nav now links "https://www.linkedin.com/mynetwork" WITHOUT the trailing slash → false NO on /notifications/' },
  { site: 'Indeed', loginUrl: 'https://www.indeed.com/', host: 'www.indeed.com',
    yes: 'a[href*="/account/logout"]',
    why: 'listings render logged out; the account menu (logout link) hydrates after JS. Regional tabs (co.indeed.com) share the session' },
  { site: 'GetOnBoard', loginUrl: 'https://www.getonbrd.com/', host: 'www.getonbrd.com',
    yes: 'a[href*="/webpros/logout"]',
    no: { sel: 'a[href*="/webpros/login"]', text: /^(sign ?in|ingresa|iniciar sesi[oó]n)$/i },
    why: 'listings render logged out and job titles ("Account Manager") fooled the generic rule' },
  { site: 'Himalayas', loginUrl: 'https://himalayas.app/', host: 'himalayas.app',
    no: { sel: 'a[href="/login"], a[href^="/login?"], a[href="/signup"], a[href^="/signup?"], a[href*="himalayas.app/login"]', text: /^(log ?in|sign ?in|sign ?up)$/i },
    why: 'home/jobs render logged out; signed in shows the avatar + "Upgrade" and no Log in / Sign up controls' },
  { site: 'Computrabajo', loginUrl: 'https://www.computrabajo.com/', host: 'www.computrabajo.com',
    generic: true,
    why: 'KNOWN WEAK: www.computrabajo.com is a country picker with no session UI; the real session lives on <cc>.computrabajo.com (candidate area). Map a yes-marker there before relying on it' },
  { site: 'Dice', loginUrl: 'https://www.dice.com/dashboard/login', host: 'www.dice.com',
    no: { sel: 'a[href*="/dashboard/login"], a[href*="/register"]', text: /^(log ?in|sign ?in)$/i },
    why: 'listings render logged out; narrow windows hide the login button in a hamburger menu (hidden markers count)' },
  { site: 'Hireline', loginUrl: 'https://hireline.io/', host: 'hireline.io',
    yes: 'a[href*="hireline.io/auth/logout"], a[href="/auth/logout"]',
    why: 'the "Iniciar sesión" modal stays in the DOM even when signed in → only the logout link is reliable' },
  { site: 'Glassdoor', loginUrl: 'https://www.glassdoor.com/', host: 'www.glassdoor.com',
    no: { sel: 'a[href*="/profile/login"]', text: /^sign ?in$/i },
    why: 'pages render logged out; the Sign In link disappears inside a session' },
  { site: 'Dover', loginUrl: 'https://jobs.dover.com/', host: 'jobs.dover.com',
    yes: 'a[href="/candidate/dashboard"]',
    no: { sel: 'a[href*="/login?app=candidate"], a[href*="/signup?app=candidate"]', text: /^(sign ?in|sign ?up)$/i },
    why: 'the board renders logged out; "My dashboard" points to /candidate/dashboard only inside a session (logged out it goes to /login?app=candidate, next to "Sign in" / "Sign up")' },
  // ── MORE CONNECTIONS (2026-12-17, Sidebar "Más conexiones", map only — board-sweep link-board adapters + skill
  // source-more-boards). Every one is BETA: generic text rule until the user's first login maps a yes-marker. `region`
  // groups them in the Sidebar. Exact `www.` hosts on purpose: the base-domain fallback of connectionFor/findTab is the
  // last two labels, which for occ.com.mx / bumeran.com.ar / catho.com.br / seek.com.au is the country suffix.
  ...[
    ['Torre', 'https://torre.ai/', 'torre.ai', 'global'],
    ['Wellfound', 'https://wellfound.com/login', 'wellfound.com', 'global'],
    ['Welcome to the Jungle', 'https://www.welcometothejungle.com/', 'www.welcometothejungle.com', 'global'],
    ['Tecla', 'https://app.tecla.io/', 'app.tecla.io', 'global'],
    ['VanHack', 'https://vanhack.com/', 'vanhack.com', 'global'],
    ['OCC Mundial', 'https://www.occ.com.mx/', 'www.occ.com.mx', 'latam'],
    ['Bumeran', 'https://www.bumeran.com.ar/', 'www.bumeran.com.ar', 'latam'],
    ['Laborum', 'https://www.laborum.cl/', 'www.laborum.cl', 'latam'],
    ['Catho', 'https://www.catho.com.br/', 'www.catho.com.br', 'latam'],
    ['Magneto', 'https://www.magneto365.com/co', 'www.magneto365.com', 'latam'],
    // 2026-12-18 (owner: "las que más tráfico manejen de Latinoamérica, falta Centroamérica") — Similarweb "Jobs and
    // Employment" top-5 per country, Nov 2026 (+ Techmap postings): ZonaJobs AR #5 · Multitrabajos EC #2 · Chiletrabajos
    // CL #2 · Trabajando CL #3 · InfoJobs BR #2 · Konzerta PA #2 · Tecoloco = regional CA board (CR/GT/SV/HN/NI/DO).
    ['ZonaJobs', 'https://www.zonajobs.com.ar/', 'www.zonajobs.com.ar', 'latam'],
    ['Multitrabajos', 'https://www.multitrabajos.com/', 'www.multitrabajos.com', 'latam'],
    ['Chiletrabajos', 'https://www.chiletrabajos.cl/chtlogin', 'www.chiletrabajos.cl', 'latam'],
    ['Trabajando', 'https://www.trabajando.cl/', 'www.trabajando.cl', 'latam'],
    ['InfoJobs Brasil', 'https://www.infojobs.com.br/', 'www.infojobs.com.br', 'latam'],
    ['Konzerta', 'https://www.konzerta.com/', 'www.konzerta.com', 'ca'],
    ['Tecoloco', 'https://www.tecoloco.com/', 'www.tecoloco.com', 'ca'],
    ['ZipRecruiter', 'https://www.ziprecruiter.com/', 'www.ziprecruiter.com', 'na'],
    ['InfoJobs', 'https://www.infojobs.net/', 'www.infojobs.net', 'eu'],
    ['StepStone', 'https://www.stepstone.de/', 'www.stepstone.de', 'eu'],
    ['SEEK', 'https://www.seek.com.au/', 'www.seek.com.au', 'apac'],
    ['Naukri', 'https://www.naukri.com/nlogin/login', 'www.naukri.com', 'apac'],
  ].map(([site, loginUrl, host, region]) => ({ site, loginUrl, host, region, generic: true, beta: true,
    why: `NEW ${['ZonaJobs', 'Multitrabajos', 'Chiletrabajos', 'Trabajando', 'InfoJobs Brasil', 'Konzerta', 'Tecoloco'].includes(site) ? '2026-12-18' : '2026-12-17'} — generic text rule until the user's first login maps a session yes-marker (connections protocol)` }))
    // MAPPED after the user's first login:
    .map((c) => (c.site === 'Wellfound' ? { ...c, generic: false, beta: false,
      yes: 'a[href="/jobs/applications"], a[href="/jobs/messages"], a[href^="/profile/edit"]',
      why: 'MAPPED 2026-12-17 (user logged in): the candidate nav (Applied / Messages / Profile edit) exists only signed in; job listings render logged out' } : c))
    .map((c) => (c.site === 'Welcome to the Jungle' ? { ...c, generic: false, beta: false,
      yes: '[data-testid="nav-logout-button"], a[href*="/me/application-tracker"], a[href*="/me/settings"]',
      why: 'MAPPED 2026-12-18 (user logged in): the generic rule read NO because the footer always shows "Have an account? Log in" (/authenticate/signin); the header Log out button + the /me/ candidate links (application tracker, settings) exist only signed in' } : c))
    .map((c) => (c.site === 'Magneto' ? { ...c, generic: false, beta: false,
      yes: '[class*="bottom--authenticated"], [aria-controls^="magneto-user-menu"]',
      tabPath: /^\/[a-z]{2}(\/|$)/,
      why: 'MAPPED 2026-12-18 (user logged in): www pages render logged out; signed in the header section gets the "…bottom--authenticated" class and the avatar button opens the magneto-user-menu (CSS-module hash suffixes change → attribute-contains selectors). The root www.magneto365.com/ is a global landing with NO session UI → Conectar opens /co and Verificar prefers a /<cc>/ tab (tabPath)' } : c))
    .map((c) => (c.site === 'Torre' ? { ...c, generic: false, beta: false,
      // Flutter web app: everything is drawn on a <canvas> → body text is EMPTY and the generic rule always read "wall/blank"
      // (2026-12-17, the user was logged in). Session = the same-origin GET the Torre app itself makes on every load:
      // /api/users/me/flags → 200 + {username} only inside a session (values never read or logged).
      api: { path: '/api/users/me/flags', key: 'username' },
      why: 'Flutter canvas app (no DOM text): the app\'s own /api/users/me/flags answers 200 + username only signed in' } : c)),
];

// registrable domain — 3 labels for 2-level country suffixes (occ.com.mx ≠ any other .com.mx tab; same rule as _site-lock.mjs)
const base = (h) => { const p = String(h || '').toLowerCase().split('.'); return p.slice(/\.(com|co|net|org|gob|gov|edu|ac|or|ne)\.[a-z]{2}$/i.test(String(h || '')) ? -3 : -2).join('.'); };
export const hostOf = (u) => { try { return new URL(String(u).startsWith('http') ? u : 'https://' + u).host; } catch { return String(u); } };
export const connectionFor = (urlOrHost) => {
  const h = hostOf(urlOrHost);
  return CONNECTIONS.find((c) => c.host === h) || CONNECTIONS.find((c) => base(c.host) === base(h)) || null;
};

const LOGIN_URL = /\/(login|signin|sign-in|register|authwall|checkpoint|uas\/login)\b/i;

// Verify ONE connection on an already-open page. Returns { yes: boolean, how: string }.
export async function verifyPage(page, conn) {
  try { await page.waitForLoadState('load', { timeout: 15000 }); } catch { /* still poll */ }
  const start = Date.now();
  // `api` rule (opt-in, one site at a time): a same-origin GET the site's OWN app makes on load — 2xx + the key present ⇒
  // logged in; 401/403 or no key ⇒ not. For canvas apps (Flutter) that render no DOM text. Only status/key presence is read.
  if (conn && conn.api) {
    for (let t = 0; t < 3; t++) {
      const r = await page.evaluate(async ({ path, key }) => {
        try { const x = await fetch(path, { credentials: 'include', headers: { accept: 'application/json' } }); let j = null; try { j = await x.json(); } catch {} return { status: x.status, has: !!(j && typeof j === 'object' && j[key]) }; }
        catch { return { status: 0, has: false }; }
      }, conn.api).catch(() => ({ status: 0, has: false }));
      if (r.status >= 200 && r.status < 300) return r.has ? { yes: true, how: 'session API' } : { yes: false, how: 'session API: no account' };
      if (r.status === 401 || r.status === 403) return { yes: false, how: `session API ${r.status}` };
      await page.waitForTimeout(1500);
    }
    return { yes: false, how: 'session API unreachable' };
  }
  if (conn && !conn.generic) {
    const noSrc = conn.no ? conn.no.text.source : '';
    for (;;) {
      let r = { yes: false, no: false, loginUrl: false, len: 0 };
      try {
        r = await page.evaluate(({ yes, noSel, noSrc, loginRe }) => {
          const re = noSrc ? new RegExp(noSrc, 'i') : null;
          return {
            yes: !!yes && document.querySelector(yes) !== null,
            // logged-out markers count even when HIDDEN (hamburger menus) — a session doesn't render them at all
            no: !!noSel && (document.querySelector(noSel) !== null || [...document.querySelectorAll('a,button')].some((e) => re.test((e.textContent || '').trim()))),
            loginUrl: new RegExp(loginRe, 'i').test(location.pathname),
            len: (document.body?.innerText || '').length,
          };
        }, { yes: conn.yes || '', noSel: conn.no?.sel || '', noSrc, loginRe: LOGIN_URL.source });
      } catch { /* mid-navigation */ }
      if (r.loginUrl) return { yes: false, how: 'login URL' };
      if (r.yes) return { yes: true, how: 'session marker' };
      if (r.no) return { yes: false, how: 'logged-out marker' };
      if (conn.no && r.len > 300 && Date.now() - start > 3000) return { yes: true, how: 'no logged-out marker (settled)' };
      if (Date.now() - start > 10000) return { yes: false, how: conn.yes ? 'session marker absent' : 'page never settled' };
      await page.waitForTimeout(600);
    }
  }
  // GENERIC heuristic — only for an unmapped site (or a connection explicitly marked `generic`).
  for (;;) {
    let r = { blank: true, wall: false, inside: false };
    try {
      r = await page.evaluate(() => {
        const txt = document.body ? document.body.innerText : '';
        return {
          blank: !txt.trim(),
          wall: /\b(sign in|log in|iniciar sesi[oó]n|create account|reg[ií]strate|registr)/i.test(txt),
          inside: /\b(sign out|log out|cerrar sesi[oó]n|my profile|mi perfil|mi cuenta|my account)\b/i.test(txt),
        };
      });
    } catch { /* mid-navigation */ }
    if (r.inside) return { yes: true, how: 'generic: account text' };
    if (!r.blank && !r.wall) return { yes: true, how: 'generic: no sign-in wall' };
    if (Date.now() - start > 8000) return { yes: false, how: 'generic: wall/blank' };
    await page.waitForTimeout(600);
  }
}

// The tab the user already has open for this connection: exact host first, then the registrable domain.
export function findTab(ctx, urlOrHost) {
  const h = hostOf(urlOrHost);
  const hp = (p) => { try { return new URL(p.url()).host; } catch { return ''; } };
  // `tabPath` (OPT-IN, per connection — 2026-12-18, Magneto): among the site's tabs prefer one whose path matches, because
  // the site's root is a landing page without any session UI. Undefined for every other connection = unchanged.
  const tp = connectionFor(urlOrHost)?.tabPath;
  const pathOk = (p) => { try { return tp.test(new URL(p.url()).pathname); } catch { return false; } };
  if (tp) { const pref = ctx.pages().find((p) => hp(p) === h && pathOk(p)); if (pref) return pref; }
  return ctx.pages().find((p) => hp(p) === h) || ctx.pages().find((p) => base(hp(p)) === base(h)) || null;
}
