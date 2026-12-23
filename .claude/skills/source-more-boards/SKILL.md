---
name: source-more-boards
description: The "Más conexiones" job boards of GARY (BETA, map only, added 2026-12-17) — Torre, Wellfound, Welcome to the Jungle, Tecla, VanHack (global/remote), OCC Mundial, Bumeran, Laborum, Catho, Magneto, ZonaJobs, Multitrabajos, Chiletrabajos, Trabajando, InfoJobs Brasil (Latin America), Konzerta, Tecoloco (Central America & Caribbean), ZipRecruiter (North America), InfoJobs, StepStone (Europe), SEEK, Naukri (Asia-Pacific). How each login is verified (generic until mapped), how to map one after the user's first login (≤3 views), the generic link-board mapper in engines/board-sweep.mjs, pacing, the BOARD-BETA guard and the `extraBoards` opt-in of the hunt runner. Use when the user connects / sources / asks about any of these boards, or when one of them prints BOARD-BETA / LOGIN-NEEDED / MANUAL.
metadata:
  author: "Julián Nicholls (@jnichollsc)"
---

# More boards — beta session boards, map only (by @jnichollsc)
> Candidate-agnostic. Queries come ONLY from `config/easyapply-filter.json → titles` or `--kw` at run time; the user's
> city / modality come from that generated config (`city`, `workType`). Nothing about the user lives in this skill.
> Cross-channel rules + change protocol: `connections` skill (read it before touching any rule or adapter).

## 1. The boards
| Conexiones name | Login URL (Conectar opens it) | `--site` key | Lock (registrable domain) | Mapping |
|---|---|---|---|---|
| Torre | https://torre.ai/ | `torre` | `torre.ai` | link board, card decides remote, 1 page (SPA scroll) |
| Wellfound | https://wellfound.com/login | `wellfound` | `wellfound.com` | link board, `/role/r/<role>` = remote listing |
| Welcome to the Jungle | https://www.welcometothejungle.com/ | `wttj` | `welcometothejungle.com` | link board, remote refinement |
| Tecla | https://app.tecla.io/ | `tecla` | — | **MANUAL** (`⏸ TECLA-MANUAL`) → skill `tecla-offers` |
| VanHack | https://vanhack.com/ | `vanhack` | — | **MANUAL** (`⏸ VANHACK-MANUAL`) → skill `vanhack-offers` |
| OCC Mundial | https://www.occ.com.mx/ | `occ` | `occ.com.mx` | link board, home-office/remote path |
| Bumeran | https://www.bumeran.com.ar/ | `bumeran` | `bumeran.com.ar` | link board (Jobint engine), card decides |
| Laborum | https://www.laborum.cl/ | `laborum` | `laborum.cl` | link board (Jobint engine), card decides |
| Catho | https://www.catho.com.br/ | `catho` | `catho.com.br` | link board, card decides |
| Magneto | https://www.magneto365.com/co | `magneto` | `magneto365.com` | **own engine** `magneto-jobs.mjs` (§1d) |
| ZonaJobs | https://www.zonajobs.com.ar/ | `zonajobs` | `zonajobs.com.ar` | link board (Jobint engine), card decides |
| Multitrabajos | https://www.multitrabajos.com/ | `multitrabajos` | `multitrabajos.com` | link board (Jobint engine), card decides |
| Chiletrabajos | https://www.chiletrabajos.cl/chtlogin | `chiletrabajos` | `chiletrabajos.cl` | link board, `/encuentra-un-empleo?2=<kw>`, card decides |
| Trabajando | https://www.trabajando.cl/ | `trabajando` | `trabajando.cl` | link board, `/trabajo-empleo/<kw>`, card decides |
| InfoJobs Brasil | https://www.infojobs.com.br/ | `infojobsbr` | `infojobs.com.br` | link board, `empregos.aspx?palabra=`, card decides (plain HTTP = 403 → session only) |
| Konzerta (CA) | https://www.konzerta.com/ | `konzerta` | `konzerta.com` | link board (Jobint engine, Panamá), card decides |
| Tecoloco (CA) | https://www.tecoloco.com/ | `tecoloco` | `tecoloco.com` | link board, ONE search for CR/GT/SV/HN/NI/DO (`/empleos?Keywords=`); offers live on the country sites → map only, no `--jd` |
| ZipRecruiter | https://www.ziprecruiter.com/ | `ziprecruiter` | `ziprecruiter.com` | link board, `location=Remote` + `days` |
| InfoJobs | https://www.infojobs.net/ | `infojobs` | `infojobs.net` | link board, teleworking + `sinceDate` |
| StepStone | https://www.stepstone.de/ | `stepstone` | `stepstone.de` | link board, `wfh=1` + `ag=age_7` |
| SEEK | https://www.seek.com.au/ | `seek` | `seek.com.au` | link board, `daterange`, card decides |
| Naukri | https://www.naukri.com/nlogin/login | `naukri` | `naukri.com` | link board, `wfhType=2` + `jobAge` |

Tecla / VanHack keep their own skills' apply rules: profile-based, vetting-gated, the user's click —
the listings live behind an app / profile-matched feed with no URL search contract, so GARY only checks the login
(Conexiones) and the LM hands off: open the user's feed in the automation browser, the user reviews and applies.

**Apply = MANUAL for every board here** (`apply: manual`, never an auto-apply engine, never Submit).

## 1b. Torre — MAPPED 2026-12-17 (own engine `engines/torre-jobs.mjs`)
- **Torre is a Flutter web app**: everything is drawn on a `<canvas>` (body text empty) → no DOM cards, and the generic
  login rule always read "wall/blank". **Verify** = the same-origin GET the Torre app makes on load,
  `/api/users/me/flags` → 200 + username only inside a session (`connections.mjs` rule type `api`; only status/key read).
- **Feed** = Torre's OWN "best for me" ranking for the user (`POST /api/search/opportunities/_search`, purpose
  `job_search.results`, 20 per page; built from the CV, compensation, location/remote and languages the user set in
  Torre). Ranked by MATCH, not by date: 2026-12-17, top 60 = 1 posted ≤7 d, 49 at 8–14 d, rest older.
- **Passive strategy (judge 2026-12-17, ToS B.6.9/B.8, robots disallows /app + API):** the bot NEVER calls Torre's API
  itself and never forges headers. It (re)loads the results page in the user's tab, turns on Flutter's accessibility
  layer (the "Enable accessibility" placeholder), scrolls like a person to "‹ Showing results … ›" and clicks ›
  (page 1: one merged button → click at its › position; later pages: two arrow buttons → the rightmost), and READS the
  JSON the Torre app fetched for itself (`page.on('response')`). 8–15 s per page, `--max-batches` 10 (≤200 offers),
  ≤2 runs/day; 401/403/429/sign-in wall/no feed → `output/board-sweep/torre-block.json`, no retry today.
- **0 keyword searches**: Torre's personalization IS the search. To improve it the USER edits, inside Torre: target
  roles, compensation floor (currency + periodicity), remote / city, contract type, languages, full genome (skills with
  level), and marks "not interested" on bad results; Torre **e-mail job alerts** bring FRESH postings through the Gmail
  channel (`/post/` links → offer-reader).
- **Gates** (deterministic, offer-reader `buildGates/regionGate` over the user's config): open, deadline not past, title
  reject, region-lock, `--max-age` by `created` (**default 14 for Torre — owner decision 2026-12-17**; older open offers
  counted as `stale`, not mapped), optional `--min-match N` (Torre's score). Rows: title · company · location · Torre match % · compensation ·
  quick-apply/external label · `apply: manual` (Torre terms C.3: never automate the application).
- Run: `node engines/torre-jobs.mjs [--max-batches 10] [--max-age 7] [--min-match 0] [--dry-run]` → `output/board-sweep/
  torre-jobs.json` → source-boards triage → `## CANAL Torre` (own metrics column). In the hunt: `extraBoards: ["torre"]`.

## 1c. Wellfound — MAPPED 2026-12-17 (own engine `engines/wellfound-jobs.mjs`)
- **Verify** = the candidate nav that exists only signed in (`a[href="/jobs/applications"]`, `/jobs/messages`,
  `/profile/edit`).
- **Feed** = the user's SAVED SEARCH on `https://wellfound.com/jobs`: roles, location, salary floor, skills, job type and
  remote culture, all set by the user in Wellfound. Wellfound adds its own eligibility gate ("Hiding jobs that do not
  accept applications from your location: <city>"). That search IS the query → 0 keyword searches; robots.txt disallows
  `/search`, `/_jobs/` and `/*?role=*`, so the old `/role/r/<role>` adapter was retired.
- **DOM** (Next.js, server-rendered): company blocks `[data-testid="job-listing-list"]` → `a[class*="styles_jobLink"]`
  with title / location spans / compensation / "Posted N … ago"; the header badge says "Apply on Wellfound" or the
  company's site. More results load as the user scrolls.
- **Passive** (judge 2026-12-17; ToS §III.4/§III.6, the site is behind DataDome): reuse the user's tab, one reload, then
  person-like scrolls (8–15 s per load, ≤ `--max-loads` 10, ≤2 runs/day). The bot never makes its own `/graphql` calls
  or forges headers. A captcha iframe (captcha-delivery.com) / 403 / 429 / login redirect →
  `output/board-sweep/wellfound-block.json`, no retry today.
- **Gates:** title reject; region — when Wellfound's eligibility banner is on, remote cards are KEPT (they accept the
  user's location) with the note "Wellfound: acepta tu ubicación", while on-site cards still need the user's city;
  ≤ `--max-age` 7 by the card date (older = `stale`).
- **Gmail Wellfound alerts** are read WITH the session by offer-reader (`--session-sites` default includes
  `wellfound.com`), never logged out (DataDome).
- **What the USER sets in Wellfound to widen the feed** (2026-12-17 the saved search showed 1 result):
  - drop the 17-skill filter, or keep only the core skills;
  - keep the roles plus Remote / "Show remote jobs of companies based in" their region;
  - set a salary floor with "include jobs with no salary listed";
  - create a saved search with e-mail alerts.
- **Run:** `node engines/wellfound-jobs.mjs [--max-loads 10] [--max-age 7] [--dry-run]` → `output/board-sweep/wellfound-jobs.json`
  → `## CANAL Wellfound`. In the hunt: `extraBoards: ["wellfound"]`.

## 1d. Magneto — MAPPED 2026-12-18 (own engine `engines/magneto-jobs.mjs`)
- **Verify** = the signed-in header: section class `…bottom--authenticated` / avatar button `aria-controls="magneto-user-menu-…"`
  (CSS-module hashes change → attribute-contains selectors). The ROOT `www.magneto365.com/` is a global landing with NO
  session UI → Conectar opens `/co` and `findTab` prefers a `/<cc>/` tab (opt-in `tabPath`, Magneto only).
- **robots.txt**: every PATH allowed, `Disallow: /*?` except `paginator[page]`; `profile.magneto365.com` = `Disallow: /`. So the
  bot opens ONLY `https://www.magneto365.com/<cc>/trabajos/buscar/<slug>` and the page-number links `?paginator[page]=N`; never
  `?q=` searches and never the profile area (the "suggested jobs" page lives there → the user opens it by hand).
  The SEO listing `/co/trabajos/ofertas-empleo-trabajo-remoto` answered 500 "Algo salió mal" (site-side, 2026-12-18) → unused.
  Plain HTTP (curl) also gets 500 → never retried with browser-like headers.
- **Passive** (like Torre): the Magneto app itself calls `api.magneto365.com/jobs/v1/jobs/search` (20 rows/page) and the bot
  READS that JSON (`publishDate`, `isRemote`, `cities`, `salary`/`toAgree`, `expirationDate`, `isApplied`, `confidential`,
  keywords, skills, description). "Ver Más (N)" is the *frequent searches* expander — NOT pagination, never clicked.
- **Gates**: published · not expired · not already applied · title reject · stack signal (title + keywords + skills +
  description) · region-lock (`isRemote` → "Remote — <country>"; else its cities must hold the user's city) · ≤7 d by
  `publishDate` (older = `stale`).
- **Keywords**: `--kw`, else config `localTitles` (the CV titles in the language of the user's local boards — the LM writes
  them from the RAG; Magneto is Spanish), else `titles`; ≤ `--max-kw` 4; `--pages` 2 (only while a page comes back full).
- **Pacing**: 8–15 s per results page, 45–90 s between keywords, ≤2 runs/day; 401/403/429 / login wall →
  `output/board-sweep/magneto-block.json`. Live 2026-12-18: 1 keyword = 19 offers in ~20 s; "desarrollador" 2 pages = 40 offers.
- **Run:** `node engines/magneto-jobs.mjs [--kw "a,b"] [--max-kw 4] [--pages 2] [--max-age 7] [--dry-run]` →
  `output/board-sweep/magneto-jobs.json` → `## CANAL Magneto`. In the hunt: `extraBoards: ["magneto"]`. Test:
  `node engines/magneto-jobs.test.mjs`.

## 1e. Welcome to the Jungle — Verificar MAPPED 2026-12-18
The generic rule read NO while signed in: the footer always shows "Have an account? Log in" (`/authenticate/signin`). Yes-marker
= the header `[data-testid="nav-logout-button"]` + the candidate links `/me/application-tracker`, `/me/settings`. The search
adapter (`board-sweep --site wttj`) is still BETA. The user's matches page `/en/jobs-matches` follows their Search preferences
(5 locations max; Medellín alone gave 0 — country-level places + Permanent opened 1,311 matches, 152 in the last 7 days).

## 1f. Retired
- **Xpert Direct** (2026-12-18, owner): no browsable offers — you register and matches arrive by e-mail (the alerts still reach
  the Gmail channel). Removed from Conexiones, board-sweep, the runner, Rust and the skill `xpertdirect-offers`.
- **Aldaba** was NOT added although Similarweb files aldaba.com under DO "Jobs and Employment": it is not a job board.

## 2. Verification (Conexiones) — BETA until mapped
Every row in `engines/connections.mjs` has `generic: true, beta: true` and the why "NEW 2026-12-17 — generic text rule
until the user's first login maps a session yes-marker". The generic rule reads page TEXT (account words → YES, a
sign-in wall → NO), which is weak (see the 2026-11-10 incidents in `connections` §5): a logged-in page that still shows
"Regístrate" for employers can read NO, a page with no wall can read YES. `check-connections.mjs` prints
`[WEAK: generic rule]` for them. The Sidebar shows them under **Más conexiones** (grouped by region, collapsed except
Global/remoto) with a **beta** badge; "Verificar" on the section header only re-checks the extras the user pressed
Conectar on (check-login opens a tab when a site has none).

Pitfall: `connectionFor`/`findTab` fall back to the LAST TWO host labels; for `occ.com.mx`, `bumeran.com.ar`,
`catho.com.br`, `seek.com.au` that is the country suffix → the rules use the exact `www.` host. If the user's tab is on
a host without `www.`, it may match another `.com.mx` / `.com.br` tab — map an exact marker (§3) before relying on it.

## 3. Map one board after the user's FIRST login (≤3 views, ask first)
Protocol = `connections` §1. Only after the user logged in from Conexiones and agreed to a tiny live test:
1. Baseline: `node engines/check-connections.mjs` (keep the output).
2. On the tab the user already has open (no new navigation for the verify part), find a selector that exists ONLY
   inside a session (logout link, account/avatar menu link, `/my-applications`, …) and, if useful, the logged-out
   markers. Any probe script MUST `await acquireSiteLock('<registrable domain>')`.
3. Edit ONLY that site's row in `engines/connections.mjs`: add `yes` (and/or `no`), remove `generic: true`, keep
   `beta: true` until the mapping test passes, rewrite `why` (what the marker is and why it is reliable).
4. Mapping test: `node engines/board-sweep.mjs --site <key> --kw "<one CV title>" --pages 1 --max-views 3`.
   - `⚠ BOARD-BETA <key>: 0 cards on page 1` → open the page the bot left (one view), read the real search URL and
     job-detail links, then fix ONLY that adapter's `searchUrl` / `jobHref` (and `remoteFilter` / `keepParams`) in the
     MORE-BOARDS block of `engines/board-sweep.mjs`; never the shared `linkBoardExtract` for one site.
   - `⏸ <KEY>-LOGIN-NEEDED` while the user IS logged in → the generic rule failed → step 2–3 (yes-marker) first.
   - Cards mapped → check `output/board-sweep/<key>-jobs.json` (title / company / location / posted sensible).
5. After: `node engines/check-connections.mjs` (every other row = baseline) · `node --check engines/board-sweep.mjs` ·
   `node engines/more-boards.test.mjs` (update that site's sample URL if the pattern changed).
6. When verified, drop `beta: true` (registry + `Sidebar.tsx`), update the card in `connections` §2 and log a §5 row.

## 4. The mapper (engines/board-sweep.mjs, 0 tokens)
`node engines/board-sweep.mjs --site <key> [--kw "a,b"] [--pages N] [--jd] [--max-views N]` — keywords = `--kw` or the
config `titles`. Each adapter = one generic **link-board** helper (opt-in, used ONLY by these sites): `searchUrl(kw, page)`
(the site's public search URL; its remote filter where it has one, else the CARD decides: remote on the card, or in the
user's `city` when `workType` accepts on-site/hybrid) + `jobHref` (RegExp of job-detail URLs). Extraction: visible
anchors matching `jobHref` (hidden / aria-hidden / transparent ones skipped, deduped by URL), title = anchor text or
the card's heading, company / location / posted / salary = short lines of the card. Output
`output/board-sweep/<key>-jobs.json` (same shape as every board-sweep site → same triage). Session pre-check =
`needsSession` (its Conexiones name): logged out → `⏸ <KEY>-LOGIN-NEEDED`, exit 6, nothing mapped → the user signs in
from Conexiones → Conectar, presses Verificar, the LM re-runs. **BOARD-BETA guard:** every adapter is `beta: true`
("pattern unverified live (2026-12-17)") → page 1 with 0 cards prints
`⚠ BOARD-BETA <key>: 0 cards on page 1 — selectors need mapping on the user's first live run (≤3 views)` and stops that
site (no more pages / keywords, no block file). Manual sites print `⏸ <KEY>-MANUAL: open-and-hand-off per its skill`, exit 0.

## 5. Pacing + blocks (session-board rules, CLAUDE.md MANDATORY)
ONE process, ONE tab, serial, the user's logged-in automation Chrome. Results page 8–15 s · JD 4–9 s · between
keywords 45–90 s · ≤120 views/run (all jittered, from the shared board-sweep loop). One bot per site
(`acquireSiteLock(<registrable domain>)` + machine guard). 405/423/429 or an uncleared 403/Cloudflare/captcha →
`output/board-sweep/<key>-block.json` → **no retry the same day**. Never log in for the user, never solve a captcha.
The ≤7-day recency gate applies (card date when present, else the site's own date filter; unknown → "fecha sin verificar").

## 6. Hunt runner opt-in — `extraBoards`
The hunt runner's REGION lanes run a board step ONLY if its key is listed in the generated (gitignored)
`config/easyapply-filter.json → "extraBoards": ["torre", "occ", …]` — the LM writes it AFTER the user confirms which
boards they logged into (absent = none run). Since 2026-12-23 (owner layout by blocks): `--lane m1` = Global +
Latinoamérica, `--lane m2` = Centroamérica + Norteamérica + Europa + Asia-Pacífico (same groups as Conexiones,
`engines/_more-boards.mjs`); in a parallel hunt T2 owns m1 and T3 owns m2 (+ Web). A board whose session expired prints
LOGIN-NEEDED and the lane goes on with the rest. Each step's `channel` = the Conexiones name (metrics column /
`## CANAL <name>` section of `data/offers-master.md`; Rust `channel_of` resolves the host or that header). Triage +
merge as any board-sweep site (`source-boards` skill: two-way-fit gate, region-lock, ≤7 days), rows `apply: manual`.
