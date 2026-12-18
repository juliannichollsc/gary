---
name: source-linkedin
description: LinkedIn source node for GARY — find auto-applicable LinkedIn offers (Easy Apply + external ATS) and Gmail-harvested LinkedIn URLs, offer-by-offer, reading each JD. Use when sourcing LinkedIn for the user. A GARY skill by Julián Nicholls (@jnichollsc).
metadata:
  author: "Julián Nicholls (@jnichollsc)"
---

# LinkedIn source (by @jnichollsc)

> **Before changing anything for this channel** (engine, selectors, verification, defaults): follow the `connections` skill §1 change protocol — baseline + re-run `node engines/check-connections.mjs`, change only this site's own rule, keep defaults, log the incident. Verification rule for this site lives ONLY in `engines/connections.mjs`.

> Candidate-agnostic. Canonical rules: `docs/operating-rules.md`; per-board runbook: `docs/career-ops-map.md` §4.
> **When a LinkedIn sweep returns `scanned 0` / empty JDs / a `writeSeen` RangeError → read
> [`references/linkedin-dom-recovery.md`](references/linkedin-dom-recovery.md)** (Gmail URLs open through the e-mail's own link —
> never a crafted currentJobId URL, self-healing selectors + `ENGINE-SELECTOR-STALE` escalation, corrupt-`seen` recovery).

One engine, offer-by-offer: `engines/linkedin-scan.mjs` drives the logged-in automation browser
(CDP debug Chrome — port/profile are DATA in `config/profile.yml` → `job_search.automation_browser`;
never the user's personal browser). Easy Apply is the ONLY truly auto-fillable node; the rest open-and-hand-off.
Candidate facts (titles, comp floor, YOE, eligibility, gap skills) come from `config/profile.yml`,
`config/easyapply-filter.json` and the NotebookLM RAG — never hardcoded. Never click Submit.

**The one command (full sweep):** `node engines/linkedin-scan.mjs --all --tpr r604800` (past week;
`--tpr r86400` = daily fresh). Single combo: `--kw "{TITLE}" --loc "{LOCATION}"` (Worldwide via `--geo 92000000`).
URL filters: Easy Apply `f_AL=true`, recency `f_TPR`, early-applicant `f_EA=true`, newest `sortBy=DD`, and
**work-type `f_WT` FROM THE CANDIDATE'S MODALITY** (`easyapply-filter.json` `workType`; default `2`=remote):
`1`=on-site/presencial · `2`=remote · `3`=hybrid (comma list ok). **If presencial/hybrid-only, `locations` = the
candidate's current CITY, not the remote regions** (both derived at session start — operating-rules §4/§1).
Titles/locations/workType come from the filter config, not this file. Override per run: `--wt 1` / `--loc "<city>"`.

## 1. BLOCKS / anti-bot
- **429 rate-limit** is the dominant risk → **keep ONE tab, SERIAL.** All combos run in a single reused
  tab, one at a time. Real parallelism is across SOURCES (a separate process may harvest Gmail), never
  multiple LinkedIn tabs (3 tabs → 429). Applying stays serial too (one Easy Apply modal at a time).
- **MANDATORY PACING (account-integrity guard — numbers, not "gentle").** Bursts trip LinkedIn's 429 AND the
  account **integrity/security checkpoint**. `engines/linkedin-scan.mjs` enforces, JITTERED (never fixed, never batched):
  **open each offer/card every 4–9 s (≈8–10/min max, NEVER >1 per 4 s)** · results page → next page **8–15 s** ·
  combo → next combo **60–150 s** · **≤120 offer views per run** (`--max-views`), the rest resumes next session via
  `linkedin-seen.json`. `--pace 1.5` slows everything; values <1 are refused (these are the floor).
- **DAILY budget + rotation (incident 2026-11-25).** `--max-views` is per PROCESS; the block came from adding them up
  (Gmail URLs 48 + a full sweep 120 + a 2nd sweep right after ≈190 offers + ~15 AI searches in one morning; on
  2026-11-17 a chain script ran 12 processes). `engines/_linkedin-guard.mjs` keeps ONE budget for the whole day and
  EVERY LinkedIn engine (scan, apply-from-linkedin, enrich): `output/linkedin-budget.json` — default **150 offer views
  + 12 typed searches + 100 results pages/day** (2026-12-16: fewer, DEEPER searches — the typed AI search is the most
  sensitive signal; card-only mapping pages deeper without opening), per user `config/easyapply-filter.json →
  "linkedinDaily": { "views", "searches", "pages" }` or `--daily-views/--daily-searches/--daily-pages`. `--all` plans the day: zones in config order (city → country → continent/region
  → big markets) with **Worldwide ALWAYS LAST**, titles shuffled inside each zone; the day's searches go to the
  user's OWN places first (city · country · region — the combos run longest ago among them, never-run first) and the
  big markets (`market: true`) + Worldwide only get `linkedinMarketSlots` searches/day (default 2), each ≥
  `linkedinMarketEvery` days apart (default 7) — **ZONE TIERS, 2026-12-17**: the old "least-recently-run first" spent
  105 views on 9 US + 3 Canada combos for 0 offers that passed the region-lock (`--market-slots/--market-every`);
  rotation file `output/linkedin-rotation.json`, and each combo gets a FAIR SHARE of the
  views left (cards beyond it are mapped `pending` and stay unseen → next run). Cards whose TITLE already hits a
  `reject` pattern are marked rejected without opening (same result as the JD pre-filter, 0 views). NEVER chain
  LinkedIn processes or start a 2nd sweep to "get more" — over budget the engine stops cleanly
  (`⏸ LINKEDIN-DAILY-BUDGET`), the rest rotates to tomorrow.
- **ONE reading rhythm for every offer view** (search split view and Gmail URLs alike): open → JD selector (bounded) →
  settle 1.5–3 s → read (2–4 jittered scrolls × 1.2–3.2 s with the pointer on the JD, "…more") → scrape → 4–9 s.
  Empty-JD and closed offers wait the same 4–9 s (no bursts).
  **NEVER launch several `linkedin-scan`/`easyapply-batch` processes at once** (one per tab/partition) — they share ONE
  account budget. The engine **auto-STOPS** on any HTTP 429 or 999 on linkedin.com, a 403 on a PAGE, a
  `/checkpoint`/`/challenge`/authwall URL, "unusual activity / security verification" text, or a **SILENT block** —
  the search page renders no results header / location control / Date-posted pill and 0 cards (2× in a row, or 1×
  with LinkedIn API 403s), or 3 empty JDs in a row with API 403s (API 403s alone are NOT a block: non-Premium accounts
  get 403 on Premium-insight endpoints). It saves progress, writes **`output/linkedin-block.json`** (reason, views,
  last 403 URL) and exits → **every LinkedIn engine refuses to start again that day (exit 3, `⛔ LINKEDIN-BLOCKED-TODAY`)**.
  The LM must NOT retry the same day: tell the user to clear the check in Chrome:9333 by hand and resume tomorrow.
- **OAuth/login is anti-bot** → the browser is already logged in over CDP (looks human, `navigator.webdriver`
  false); never trigger a fresh Google/LinkedIn OAuth mid-run.
- **Already-applied** → the apply script detects the "Applied" state and skips.
- **Captcha / any anti-bot wall** → STOP for the user; never auto-solve.
- **Closed/expired** → if the detail pane renders no JD, the offer is left UNSEEN (retried next run), never rejected.

- **MAP WIDE, READ NARROW (owner order 2026-12-16 — volume recovery).** Read mode `easy` (default; `--read all` /
  config `"linkedinRead": "all"` = previous behavior): the logged-in account OPENS only the **Easy Apply** cards (they feed
  `easyapply-batch` / `apply-from-linkedin`); every other card that passes the card gates (modality · city · ≤7 days ·
  title reject) is **mapped from the card — 0 views** → `output/linkedin-cards.json` + `v:'card'` in
  `linkedin-seen.json`, and the combo keeps paging after its view share is used (cards cost no views; the daily
  results-pages budget bounds it). **LinkedIn is NEVER read logged out** (live test 2026-12-16: HTTP 429 on the first
  logged-out page). AFTER the day's search + Easy Apply, the views LEFT go to the card-only offers and the Gmail LinkedIn
  URLs: `node engines/offer-reader.mjs --linkedin-cards --in <gmail offers>` (card pre-filter, 0 requests) →
  `node engines/linkedin-scan.mjs --urls output/gmail-harvest/reader-linkedin-pending.json` (WITH the session; `v:'card'`
  entries count as unread there; stops cleanly at the daily cap, the rest waits for the next day). Cards
  never read go to `## CANAL LinkedIn · solo tarjeta`, SEPARATED like the ATS rows: `- [ ] **{Company}** — {Role}
  — s/JD — https://www.linkedin.com/jobs/view/{id}/ — LinkedIn — filt:{date} — {location (modality)} · _(LinkedIn: solo
  tarjeta, sin JD)_ · apply: manual` (no score). Offline regression (same fixture as §3): `--read all` = 6 opened · 6
  survivors (2 auto · 4 manual), identical to before; `easy` = 2 opened (the Easy Apply ones) · 4 card-only.
- **TITLES BY TRAFFIC (owner order 2026-12-16).** Every search records LinkedIn's own "N results" per title × zone in
  `output/linkedin-title-stats.json`; the sweep prints the ranking (`Title traffic …`) and orders rotation ties busiest
  first. Config `"linkedinTopTitles": N` (or `--top-titles N`) keeps only the N busiest MEASURED CV titles (a title not
  measured yet still runs once). A CV title with little LinkedIn traffic stops eating searches.
- **ZONES:** the user's places (city · country · region) + the big remote markets the user opted into (United States ·
  Canada · European Union · United Kingdom) as `{ "loc": …, "market": true }` + Worldwide LAST. Market zones are searched
  for REMOTE offers only and are never eligible places: the region-lock (the zero-token pre-filter + the LM triage) drops offers
  locked to them unless the JD opens them to the user's region.

## 2. AUTOMATION
- Core CDP loop (agent-browser): `open <url>` → `snapshot -i` (`@eN` refs) → `click/fill @eN` → **re-`snapshot -i`**
  (refs go stale after every navigation). Never `close`/`close --all` (kills the shared session) — just `open` the next URL.
- **One-click Easy Apply** = the auto-fillable node: `node engines/apply-from-linkedin.mjs "<url>" "<cvPath>"`
  walks the multi-step modal, fills mapped fields from `config/apply-fieldmap.json`, attaches the CV, picks CV by JD language,
  advances to "Submit application"/"Enviar solicitud" and **STOPS**. Years-of-X / English-level fields grounded in the
  RAG (`cv-data.md`); unmapped/eligibility/legal → leave blank, flag **ASK_USER**, then `learn()`. Mandatory-C1/C2 when the
  candidate is below → do NOT lie, DISCARD.
- **External ATS** offers (non-EasyApply) = open-and-hand-off; the same script follows the external tab, fills safe fields, stops before Submit.

## 3. FILTER MAPPING — HUMAN-LIKE (MANDATORY, owner order 2026-11-10: LinkedIn must not detect the bot or the AI)
LinkedIn's jobs search is now **conversational** (`/jobs/search-results/`, box "Describe the job you want"): it
**ignores** the legacy URL filters (`f_WT`, `f_TPR`, `f_AL`, `geoId`, `&start=`) and a hand-built filter URL is a
bot signature. `engines/linkedin-scan.mjs` therefore maps like a person:
- **Do what a person does, in THREE steps (owner order 2026-11-10, after "Full Stack Developer Colombia" + an unapplied date):**
  1. **Type ONLY the role** into LinkedIn's box ("Describe the job you want"), keystroke jitter; the previous query is
     cleared first and the box value is verified (autocomplete guard). Never the place, never a prompt-like sentence.
  2. **Region = LinkedIn's own location control** — the "📍 <place> ▾" beside "N results": click it, type the region
     (`locations[]`; Worldwide for `geo 92000000`), pick the matching suggestion, verify the control now shows it.
  3. **Date posted → Past week in its own pill** (bar button `[aria-label="Filter by Date posted"]` → the on-screen
     "Past week" radio → "Show results"), then verify the pill reads/marks the period. NOT via "All filters" (its
     hidden duplicate inputs made the tick silently fail).
  Each step that LinkedIn doesn't take prints `⚠ LINKEDIN-REGION` / `⚠ LINKEDIN-DATE-FILTER`; the ≤7-day gate on
  every card/JD still enforces the window. Log line: `LinkedIn search → role · region · date · N results`.
  **Offline regression test (run after ANY change here, no account touched):**
  `GARY_LI_HOME=file://$PWD/engines/fixtures/linkedin-search-results.html node engines/linkedin-scan.mjs --all --pages 2 --max-views 6`
  from a scratch folder with its own `config/easyapply-filter.json` + `output/` (so it doesn't share the real lock/seen file);
  expected: role typed alone · region applied · date applied · 24 results · Easy Apply → auto / others → manual ·
  On-site skipped when remote-only. Update the fixture when LinkedIn's UI changes.
- **Modality is read from each card's text** ("(Remote)/(Hybrid)/(On-site)") against `workType` — other modalities are
  not even opened (0 extra requests).
- **Location = the user's onboarding answer, by SCENARIO (owner order 2026-11-10).** Read `Ubicación` (country + city of
  residence) and `Modalidad aceptada` from the RAG / `gary-context.md`; if either is missing, ASK before mapping
  ("¿Dónde vives y qué modalidad aceptas?") and persist the answer to the RAG. Then:

  | Accepted modality | `workType` | `locations` (each = one region typed in LinkedIn's location control) | `city` |
  |---|---|---|---|
  | Remote only | `2` | country of residence → its continent/region (e.g. Latin America) → (optional, ASK) United States · European Union · United Kingdom → **Worldwide LAST** | — |
  | On-site only | `1` | the CITY of residence | that city |
  | Hybrid only | `3` | the CITY | that city |
  | Mixed (remote + on-site/hybrid) | `1,2,3` (or the accepted subset) | remote regions + the city | that city |

  With `city` set, an On-site/Hybrid card outside that city is skipped without opening it; remote cards are judged
  by region-lock in triage. A user who moves → update the RAG answer and regenerate `easyapply-filter.json`.
  Before mapping, show the plan in one line ("Busco remoto en <país>, <región>, EE. UU., Unión Europea, Reino Unido y al final Worldwide + presencial/híbrido en <city>. ¿Correcto?"). Big remote markets (US/EU/UK): most of their LinkedIn remote offers are region-locked to residents → they cost views for few survivors; include them only if the user wants (they rotate after the home zones), never before Worldwide-last..
- **Validity + full map:** every opened offer is checked for "No longer accepting applications" (closed → never a
  survivor). Every card of the run lands in `output/linkedin-jobs.json` with its outcome (survivor auto/manual ·
  rejected: <why> · closed · skipped: modality / outside city / older than 7 d · seen before) — the temp map the LM
  triages from (region-lock + profile); survivors with JD excerpts stay in the `--out` survivors file.
- **EVERY offer is mapped; Easy Apply is only a FLAG** (card or detail pane): survivors carry `easy` + `apply: "auto"`
  (Easy Apply → `easyapply-batch` / `apply-from-linkedin` auto-fill) or `apply: "manual"` (no Easy Apply → merged into the
  offers map for the USER to apply by hand). Never drop an offer for lacking Easy Apply (`easyApplyOnly: true` is an
  explicit opt-in only).
- **Titles come from the CV, zone + modality are ASKED at search time** (stored RAG answers shown for one-line
  confirmation) and written to `config/easyapply-filter.json` (`titles`/`locations`/`workType`); without them the engine
  refuses to search (`⛔ LINKEDIN-FILTERS`, exit 2).
- Experience level / employment type / AI-suggested tags (`linkedinFilters`) are **OFF by default** — only if the user
  explicitly asks; every extra click is more activity for LinkedIn to analyse.
- **Paginate with the "Page N" buttons** (hover → click, 8–15 s), hover the list and wheel-scroll it; title/location
  order is **shuffled every run** so the query sequence never repeats. Stop when a page yields no new ids.
- The engine prints the effective tags (`LinkedIn filter tags → date · … · N results`) and per page how many cards were skipped as `not Easy Apply` / `other modality`. If the
  conversational box is missing (classic layout / A-B test) it falls back to the legacy URL filters.
- **≤1-week window** = the Past week tag; apply the recency window from the card/JD date when needed.
- **Zero-token keyword PRE-FILTER per card** (in the engine): auto-discards clear misses (junior/intern, off-stack languages,
  US-only/work-auth, 10+ yrs) using `config/easyapply-filter.json` `positive`/`reject`. Conservative — anything ambiguous SURVIVES to the LLM.
- **Global persistent dedup:** `output/gmail-harvest/linkedin-seen.json` (jobId → record, written incrementally, resumable). Each offer processed once, ever — across pages, combos, and runs.

## 4. WEBFETCH FILTERING
- **No extra WebFetch for the EasyApply sweep** — the engine reads the REAL JD *in-session* by CLICKING each card so the
  detail pane loads it (navigating straight to `/jobs/view/{id}` does NOT render the JD). The full JD is captured into
  `output/gmail-harvest/survivors.json`, so the LLM scores fit 0–5 from that.
- **Gmail-harvested LinkedIn URLs → the SAME bot, NOT WebFetch (token reduction).** Feed them to the same engine:
  `node engines/linkedin-scan.mjs --urls output/gmail-harvest/offers-<date>.json` — it reads each `/jobs/view/{id}` JD
  in the logged-in :9333 tab, runs the SAME zero-token pre-filter, dedups against `linkedin-seen.json`, and writes the
  SAME `survivors.json` (JD ≤1500 captured). **The LLM triages FROM the file** — no per-offer WebFetch. Serial, one
  reused tab, gentle pacing (logged-in CDP → no rate-limit; stay serial to avoid detection). *(WebFetch stays only as a
  fallback if the CDP tab is unavailable — see `source-gmail`.)*
- **Rule: read the real JD, never title/card alone.**
