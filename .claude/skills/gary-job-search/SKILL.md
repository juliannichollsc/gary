---
name: gary-job-search
description: GARY's core job-search engine — source offers across boards, validate fit by reading the real JD, tailor an ATS CV per role, and prepare human-quality applications, stopping before submit. Use whenever the user wants to find jobs, scan boards, evaluate fit, tailor a CV, or continue the hunt. A GARY skill created by Julián Nicholls (@jnichollsc).
metadata:
  author: "Julián Nicholls (@jnichollsc)"
  origin: "GARY — ported & generalized from proyecto26/career-ops"
---

# GARY job-search engine (by @jnichollsc)

The full, user-agnostic methodology lives in **`docs/operating-rules.md`** — load it. The **per-board execution runbook** (exact steps, URLs/APIs, apply mechanisms, Himalayas ≤2-bot/429 rule, ask-on-untracked→continue) lives in **`docs/career-ops-map.md`** — load it too. This skill is the entry point; it does NOT restate the rules.

## Candidate context = NotebookLM RAG (not a static file)
The user's context is a **NotebookLM notebook** built from their **CV + the questions answered over time** (ask-on-unmapped). Query the notebook (via the `notebooklm-ai-plugin` skill) for any candidate fact — stack, YOE, gaps, comp, language, eligibility, EEO, screening answers. **When a fact is missing: ask the user, then store the answer back into the notebook** so the RAG converges and it's never re-asked. Never fabricate.

## Flow (see operating-rules.md for detail)
0. **ATS provider scan (0 tokens, ISOLATED)** — "buscar ofertas" ALSO triggers `node engines/scan.mjs` → `data/pipeline.md`: the mature 16-provider zero-token scanner (Ashby/Greenhouse/Lever/Workday/…), reading `portals.yml` (derived agnostically from an **ATS-only per-session NotebookLM clone**, decoupled from the connections' `gary-context.md`). Runs ALONGSIDE the connections below — never replaces or touches them. Its jobs are recorded under the `ATS` column in `data/metrics.md`. Full rule: `operating-rules.md §4`.
1. **Filters first (MANDATORY, every search request):** keep the run's search filters MINIMAL — titles FROM THE CV (RAG / `gary-context.md`), ASK the user zone(s) + modality (+ only what a channel needs: salary floor, work authorization); date = past week — confirm stored RAG answers in one line, persist new ones to the RAG, write `config/easyapply-filter.json` + engine flags. Never a silent default.
1b. **Scope (0 tokens):** `node engines/sources-for.mjs --country <the user's ISO2> --modality <remote|onsite|hybrid|mixed>` → the wired channels to run for THAT user + the top backlog sources (P1 first) to PROPOSE — never wire or log in without their OK (`config/job-sources.yml` = the scope map).
2. **Source** per board — since 2026-12-17 in TWO LANES: `node engines/channel-advisor.mjs` (proposal → user's one-line OK → `--confirm`), then `node engines/hunt-runner.mjs --lane a` (LinkedIn) + `--lane b` (every other site) in the background, side by side; each `✔ HUNT-STEP-DONE` = triage + merge THAT channel at once (steps 3–6) so the user applies while the hunt continues (`/job-network` has the exact loop). Web channel = foreground while lane a runs. **Big hunts (Estándar/Completo) are split across up to 3 GARY terminals, one lane each** — `node engines/hunt-parallel.mjs --plan …` (skill `hunt-parallel`); every terminal merges with `merge-offers.mjs --session auto`.
3. **Triage** with the two-way-fit gate (modality/language/profile/YOE/one-per-company/closed).
4. **Evaluate** A–G + tailor the CV to the mapped role variant.
5. **Apply-prep** — fill to the Submit step; **the final click + captcha stay the user's**.
6. **Merge** survivors into `data/offers-master.md` (the one canonical map).

## Onboarding (CV → roles → per-offer CV)
User delivers a base CV → build the NotebookLM context + map role families (variants) → derive the scanner filter → tailor per offer from the role variant. Log into each mapped site in the automation browser once.
