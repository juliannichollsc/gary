---
name: source-gmail
description: Gmail source node for GARY — harvest the user's job-alert inbox over the automation browser (CDP), 7 days day by day, EVERY job offer of ANY site with its e-mail card text; engines/offer-reader.mjs reads the non-LinkedIn offers LOGGED OUT (0 tokens, card pre-filter, closed/≤7-day/stack/region-lock gates) and sends the card-pre-filtered LinkedIn offers to the logged-in reader. Use when sourcing the user's job-alert emails. A GARY skill by Julián Nicholls (@jnichollsc).
metadata:
  author: "Julián Nicholls (@jnichollsc)"
---

# Gmail source (by @jnichollsc)

> **Before changing anything for this channel** (engine, selectors, verification, defaults): follow the `connections` skill §1 change protocol — baseline + re-run `node engines/check-connections.mjs`, change only this site's own rule, keep defaults, log the incident. Verification rule for this site lives ONLY in `engines/connections.mjs`.

> Candidate-agnostic. Canonical rules: `docs/operating-rules.md`; per-board runbook: `docs/career-ops-map.md` §4.

Mine the user's job-alert inbox over the logged-in automation browser (CDP). The alert account is DATA
(`config/profile.yml` → `job_search.gmail_alerts_account`) — NOT a Claude Gmail-connector account, and NOT the
user's personal browser. Never applies. Candidate facts come from `config/profile.yml` + the NotebookLM RAG.

**THE flow (owner order 2026-12-16 — volume recovery; the canonical rule is in CLAUDE.md "volume recovery"):**
```
node engines/gmail-harvest.mjs --days 7 --by-day --any-site --cache-days   # one Gmail search per CALENDAR day, EVERY site;
#   --cache-days (hunt-runner default since 2026-12-22): finished days come from output/gmail-harvest/day-<date>-u<acct>-any.json
#   → only today + the days not harvested yet are searched (without it: the previous rolling 24-h searches)
node engines/offer-reader.mjs --in output/gmail-harvest/offers-<date>.json   # non-LinkedIn: read LOGGED OUT, 0 tokens
# → LM triages output/gmail-harvest/reader-<date>.json (survivors + JD excerpt) → offers map + metrics (Gmail column)
#   … the logged-in LinkedIn search + Easy Apply (source-linkedin) …
node engines/offer-reader.mjs --in output/gmail-harvest/offers-<date>.json --linkedin-cards   # 0 requests for LinkedIn
node engines/linkedin-scan.mjs --urls output/gmail-harvest/reader-linkedin-pending.json        # WITH the session, views left
```
- **Indeed** links from the e-mails → `reader-indeed-pending.json` → `node engines/board-sweep.mjs --site indeed --urls
  output/gmail-harvest/reader-indeed-pending.json` (JD read WITH the session; logged-out Indeed answers 403). **Glassdoor**
  links → map-only rows from the e-mail card (its job pages are never opened by a bot).
- **LinkedIn is NEVER read logged out** (live test 2026-12-16: the first logged-out `/jobs/view/` page answered HTTP 429,
  same IP as the account). LinkedIn offers from the e-mails (and the search's card-only offers with `--linkedin-cards`)
  only get dedup + the 0-request card pre-filter → `reader-linkedin-pending.json` → read WITH the session after the day's
  search + Easy Apply, inside the daily budget (it stops cleanly at the cap; the rest waits for the next day). The card
  pre-filter is what saves account views: alert e-mails skew region-locked (US/Canada) and those die on the card text.
- `--by-day`: a 7-day search shows ~50 threads and `--max` caps them → days were silently skipped (the LM had to
  script it day by day). Now one search per day of the window, 20–40 s apart, merged into ONE `offers-<date>.json`.
- `--any-site`: not only LinkedIn/Indeed — every job offer in the alert inbox (any board, ATS, company page). Each link
  carries `text` (the anchor) + `card` (the text of its card in the e-mail: title · company · location · age).
- `offer-reader.mjs` = the "web scraping" step for every NON-LinkedIn site, a SEPARATE volume: an isolated, cookie-less
  context in the automation Chrome (no session). Dedup (seen files + offers map — already-mapped offers stay as they
  are, new ones are discovered) → card pre-filter with 0 requests → page read → closed · ≤7 days · stack ·
  **region-lock** (US/EU/UK/Canada-only → dropped unless the JD opens it to the user's region). The LM then does the
  final two-way-fit triage on the survivors only.
- **Computrabajo** is read WITH the user's session (`--session-sites`, default `computrabajo.com`; logged out its detail pages hit a
  login wall after 6 reads, 2026-12-17). **`--title-signal`** (passed by `hunt-runner`) drops cards whose title has neither a CV-title
  word nor a stack keyword ("Profesional Tributario" from broad alerts) before any read.
- `--dry-run` shows the plan (per site + the LinkedIn session list) without opening anything. Caps: `--max 150` per run,
  `--per-site 60`; `--sites` / `--skip-sites` to narrow.

## 1. BLOCKS / anti-bot
- **Reading your own inbox is legitimate** — no scraping, so no captcha wall on harvest. The browser is already
  logged in over CDP (looks human).
- **Already-applied confirmations** in the inbox → filter them out (they are not fresh offers).
- **Logged-out reads** (`offer-reader.mjs`) follow the global anti-block rule: one site at a time with its
  `output/locks/<domain>.lock` (a site busy with another bot, or with a block file dated today, is skipped), 4–9 s
  between pages of the same site, a 429/999/403 page, captcha/Cloudflare or 3 empty pages in a row → that site stops
  for the day (`output/gmail-harvest/reader-blocks.json`). LinkedIn is never opened by the reader (see above). Never
  retry a block the same day.
- **Closed/expired** offers are dropped on the page read (closed text / `validThrough` past), never on the alert subject alone.

## 2. AUTOMATION
- Harvest runs over the CDP debug browser (`config/profile.yml` → `job_search.automation_browser`), a DIFFERENT
  site from LinkedIn — so it may run CONCURRENTLY with the serial LinkedIn tab (it does not share the 429 budget).
- `gmail-harvest.mjs` opens each alert thread, extracts every offer URL (default: LinkedIn / Indeed / GetOnBoard /
  Computrabajo / ATS hosts; `--any-site`: any job link) + its card text. It fills NOTHING and clicks no apply.
- Survivors flow to the apply engines of their home board (LinkedIn → `apply-from-linkedin.mjs`, external ATS → same),
  which fill to the Submit step and **STOP**. Gmail itself never touches an apply button.

## 3. PAGINATION
- Traverse the whole alert set via `--days N` (the recency window) across the alert threads for the period.
- **≤1-week early-stop:** default the harvest to the recent window (`--days`); older alerts are out of scope.
- **Card-pattern pre-filter:** LinkedIn alert emails skew region-locked (US/Canada) + native-mobile → low yield; triage hard and drop obvious region/stack mismatches before spending a JD read.

## 4. JD READ — non-LinkedIn: `offer-reader.mjs` (logged out); LinkedIn: the logged-in bot on the PRE-FILTERED list
- **Non-LinkedIn sites:** `node engines/offer-reader.mjs --in output/gmail-harvest/offers-<date>.json` (see the flow at the top).
- **LinkedIn URLs → the logged-in CDP bot, NOT WebFetch, NEVER logged out.** Feed it the card-pre-filtered list, not the raw
  harvest: `node engines/linkedin-scan.mjs --urls output/gmail-harvest/reader-linkedin-pending.json` (it also reads the
  search's card-only offers, `v:'card'`). It reads
  each JD in the logged-in :9333 tab, runs the SAME zero-token pre-filter, dedups against `linkedin-seen.json`, and
  writes the SAME `output/gmail-harvest/survivors.json` (JD ≤1500 captured). **The LLM triages FROM that file — no
  per-offer WebFetch → big token reduction.** Serial, one reused tab, gentle pacing (logged-in CDP → no 429; stay serial
  to avoid detection).
- **Open each offer the way a person does — through the e-mail's OWN link (owner order 2026-11-13).** A person
  reading an alert clicks its link (`/comm/jobs/view/{id}/?trackingId=…`) and lands on the offer. So the engine opens
  that same e-mail link (fallback: the canonical `/jobs/view/{id}/`), with Gmail as the referrer, READS the page
  (jittered wheel scrolls + "…more" on the JD) and only then scrapes. **NEVER** build
  `/jobs/search/?currentJobId={id}` for each offer: that crafted URL lands on LinkedIn's AI-powered search ("You're
  now using AI-powered job search" toast) dozens of times in a row — a bot signature. It survives only as the opt-in
  `--split-view` escape hatch. The page hydrates a beat AFTER the selector attaches, so the engine waits for the
  selector (≤14s) **and then** a settle delay before reading.
- **GENERIC, self-healing JD selector.** `scrapeDetail()` picks stable-id-first (`#job-details`) then GENERIC
  `[class*="jobs-description"]` fallbacks, so a LinkedIn class rename keeps matching. If the JD pane stops rendering
  entirely, the engine's consecutive-empty guard (`--fail-limit`, default 3 — ≤3 wasted views of the user's account) ABORTS after N empty JDs in a row and
  prints `ENGINE-SELECTOR-STALE` → **that is the signal for the LM supervisor to refresh the selectors** in
  `engines/linkedin-scan.mjs` against the current DOM, rather than burning the whole batch. (This is the supervisor's
  case #1 — an unexpected engine error to recover/adapt.) Full failure-mode reference:
  [`../source-linkedin/references/linkedin-dom-recovery.md`](../source-linkedin/references/linkedin-dom-recovery.md).
- **WebFetch = FALLBACK only** for a non-LinkedIn JD the reader couldn't read. Never for LinkedIn (logged-out LinkedIn
  reads answer 429 — owner decision 2026-12-16). WebFetch **costs tokens** (the JD enters the agent's context), so prefer the bots.
- **Dedup vs `output/gmail-harvest/linkedin-seen.json`:** dedup harvested LinkedIn jobIds against the global seen set, mark
  the new ones seen, so an offer already covered by the EasyApply sweep is not re-triaged.
- **Rule: read the real JD, never the alert subject/title alone.** The alert email is only a URL feed — fit is decided on the fetched JD, then merged into the master doc.

## 5. AFTER the read (CDP `survivors.json` OR WebFetch) — the MANDATORY order, NEVER re-navigate
Whether the JDs came from the CDP bot (`survivors.json`) or the WebFetch fallback, the offers are now
**read once and captured**. Do the following IN ORDER — and never re-open/re-fetch an offer whose JD you
already have:
1. **Triage FROM the captured JD** (the `survivors.json` file, or the WebFetch results already in context).
   Apply the agnostic gate — region-lock + language + role/skill fit; comp & company-dedup follow the
   candidate PREFERENCE in the RAG/`gary-context.md`. Keep or discard each; do NOT re-navigate to re-read.
2. **MERGE survivors → `data/offers-master.md`** (score 0–5, status boxes) **and UPDATE `data/metrics.md`**
   (channel row + Applied/Actionable totals). This is the persist-after-every-connection rule. On a STOP
   mid-run, write the ACTUAL processed + the EXPECTED remainder, and note where to resume.
3. **The read artifact is TRANSIENT.** `output/gmail-harvest/survivors.json` (and any WebFetch JD held in
   context) is scratch for THIS session only — once merged into the master it is **deprecated/disposable**.
   The ONLY cross-session stores are `data/offers-master.md` + `data/metrics.md`. Don't treat `survivors.json`
   as a record and don't re-run the scan to "refresh" it — re-navigating 60+ offers you already read is the
   waste this pipeline exists to avoid.
