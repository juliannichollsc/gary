<h1 align="center">GARY 🐾</h1>

<p align="center">
  <img src="docs/assets/gary-hero.png" alt="GARY — your copilot that hunts jobs" width="820">
</p>

> **G**uided **A**pplication & **R**ole **Y**ield — your open-source desktop copilot that hunts, evaluates, tailors, and helps you apply to jobs. Named after a real pet.

**English** · [Español](README.es.md) · [Português](README.pt.md) · [Deutsch](README.de.md) · [中文](README.zh.md)

---

## 🐾 In plain words — what is GARY?

**GARY is a free desktop app that helps you find a job with far less manual work.**

You give it your CV once. From then on, GARY does the tedious part of the job hunt for you:

- 🔎 **Searches** across many job boards at the same time.
- ✅ **Checks which openings actually fit you** — it reads the real job description, not just the title.
- ✍️ **Tailors your CV for each offer** so you apply with the strongest possible version.
- 📋 **Fills in the application forms** up to the last step… **and then stops.**

**You always press "Send" yourself.** GARY never submits an application for you and never solves a captcha — the final decision, and the final click, are always yours. It's built to *assist* your search: fewer, better-matched jobs, way less copy-paste, and you stay in control.

You chat with GARY in plain language, and it works quietly in the background on your own computer.

## ✨ What's new in 0.1.9

- **Big searches split across up to 3 terminals.** Ask for a *Complete* search and GARY opens extra chats by blocks of connections — the main block in the first, "More connections" by region in the others — each with its own agent. GARY sizes the split to your computer and reopens a terminal if you close it by mistake.
- **One offers map and one metrics row, whatever the split.** Every terminal adds to the same files; nothing is lost when two write at once.
- **Tokens are measured, not guessed.** Each search records the real tokens used by all its terminals.
- **Old offers expire.** A pending offer older than 7 days is hidden at the start and at the end of every search (company career pages excepted).
- **Faster and lighter:** Gmail alerts are read by calendar day with a cache, the agent triages compact summaries instead of whole files, and recurring application questions are answered from your profile before they pause a form.
- **Your look:** 13 color palettes (dark and light versions), 20 animated boot screens of the husky picked at random, and an optional "husky in notices" mode (plain icons stay the default).
- **Your language:** whatever terminal AI you start (Claude, Gemini, OpenCode, Codex…), it answers in the language GARY's interface is set to.

## ⬇️ Download & install (no coding required)

Not a developer? You don't build anything. Go to the **[Releases page](https://github.com/juliannichollsc/gary/releases/latest)**, download `GARY_x.y.z_x64-setup.exe` (Windows) or `GARY_x.y.z_amd64.deb` / `.AppImage` (Ubuntu), and install it.

> On first launch Windows may show *"Windows protected your PC"* (the installer isn't code-signed yet) — click **More info → Run anyway**.

**Ubuntu (22.04+):** GARY needs **Node ≥ 22.13** and **Google Chrome/Chromium** already installed. Then:

```bash
# Option A — .deb (installs GARY in the app menu)
sudo apt install ./GARY_x.y.z_amd64.deb

# Option B — portable AppImage (no install)
chmod +x GARY_x.y.z_amd64.AppImage
./GARY_x.y.z_amd64.AppImage
```

---

## 🎬 A guided tour — how GARY works

This is the same walkthrough the app shows you under the **Tutorial** button in the top-right corner. Screenshots are from the Spanish UI; the app ships in 5 languages.

### 1. Connect your sources
Gmail, LinkedIn, Indeed, GetOnBoard, Himalayas, Computrabajo… You sign in **once** in GARY's own isolated automation browser (never your personal one). GARY only ever uses the sessions **you** logged in and verified here.

<p align="center"><img src="docs/assets/screenshots/connections.png" alt="Connections panel" width="280"></p>

### 2. Onboarding — give GARY your context (once)
Upload your CV → GARY ingests it into your NotebookLM notebook → it asks the handful of questions every application repeats (location, work mode, expected salary, contact details). From then on those answers are reused automatically, and any *new* question a site asks is asked once in the chat and remembered forever.

<p align="center"><img src="docs/assets/screenshots/onboarding-questions.png" alt="Onboarding — typical questions" width="620"></p>

### 3. Your role map
GARY reads your CV and derives the **role families** you can realistically apply to, with the stack behind each one. You can add or remove any tag — this map is what scores every offer later.

<p align="center"><img src="docs/assets/screenshots/onboarding-role-map.png" alt="Onboarding — role map" width="820"></p>

### 4. The offers map — the heart of GARY
Ask for a hunt in the chat and GARY sweeps every connected source, reads the **real job description** of each opening, and drops only the survivors here: company, role, channel, a **0–5 fit score**, status, and *why* it fits (region, stack, comp, red flags). Filter by source, by status, or by minimum score. **Prepare application** takes it to the final step — and stops: the banner *"GARY no envía — el click final es tuyo"* is always there.

<p align="center"><img src="docs/assets/screenshots/offers-map.png" alt="Offers map" width="900"></p>

### 5. Metrics
Every hunt is logged: model used, tokens spent, how many offers were found vs. how many were **really** a fit, and which source produced them — so you can see which boards are actually worth your time.

<p align="center"><img src="docs/assets/screenshots/metrics.png" alt="Metrics" width="900"></p>

### 6. Settings
Update your CV (it re-ingests into NotebookLM), start/stop the automation browser, tune how many sources run in parallel for your machine, and switch the interface language.

<p align="center"><img src="docs/assets/screenshots/settings.png" alt="Settings" width="900"></p>

---

## 🔌 Connections & channels

GARY only maps the sites **you are signed into** in *Connections* — it never logs in for you, and a site without a session is simply skipped.

| Block | Sites |
|---|---|
| **Main connections** | LinkedIn · Gmail (job alerts from any site) · Indeed · GetOnBoard · Himalayas · Computrabajo · Dice · Hireline · Glassdoor · Dover |
| **More connections · Global** | Torre · Wellfound · Welcome to the Jungle · Tecla · VanHack |
| **More connections · Latin America** | OCC Mundial · Bumeran · Laborum · Catho · Magneto · ZonaJobs · Multitrabajos · Chiletrabajos · Trabajando · InfoJobs Brasil |
| **More connections · Central America, North America, Europe, Asia-Pacific** | Konzerta · Tecoloco · ZipRecruiter · InfoJobs · StepStone · SEEK · Naukri |
| **No login needed** | ATS boards of thousands of companies and public job boards (title only, zero AI tokens) · **Web**: offers published on companies' own career pages, found by your AI in the session · **Web local**: spontaneous applications by e-mail to employers in your city (on request, capped per day) |

Applying stays yours: GARY fills forms up to the last step and stops. The only owner-approved exceptions that send on their own are Computrabajo, Dice and Hireline in-platform applications and the Web local e-mails (half sent, half left as drafts, never the same employer twice in 3 months).

## 🧪 Beta

- **More connections**: most are checked with a generic rule until your first login maps their session (Torre, Wellfound, Magneto and Welcome to the Jungle are already mapped). Tecla and VanHack only open the offer for you.
- **Parallel terminals**: new in this release; tested live with three terminals, still being tuned.
- **Web local** e-mail outreach and the **husky in notices** mode.

## 🗺️ Roadmap

- **Temporary profiles** for friends and family: their own NotebookLM context, isolated files and tabs, one-click delete — never applying with your accounts.
- **Job type** in your profile (full time, part time, freelance) with per-site filters and free freelance sources (map only).
- Live tests still pending for some sources (Indeed search with session, more international boards) before they leave beta.
- Designs of every screen in the Pencil file and weekly hunt reports with the agent's own strategy review.

## For developers

GARY is a **desktop app (Tauri + Rust)** that puts a friendly chat in front of a terminal-grade AI agent. You type; under the hood it drives your chosen AI coding CLI (Gemini / Claude / OpenCode) which loads GARY's skills + engines to: source offers across boards, validate fit by reading the real JD, tailor your CV per role, and prepare applications — **stopping before submit** (the click stays human).

**Model/CLI-agnostic** — you pick the backend in the chat; auth is the CLI's own login or an API key stored in the OS keychain. Everything candidate-specific is DATA, so it runs for anyone: deliver your base CV → GARY maps your roles → tailors per offer.

### Architecture (PTY-bridge)
- **Shell:** Tauri (Rust core + webview) — local access to files + launches the automation browser.
- **Chat = terminal:** `xterm.js` + a PTY (`portable-pty`) spawn the interactive AI CLI; what you type → CLI stdin; CLI output → chat.
- **Brain:** the CLI loads `.claude/skills` + `.claude/agents` + `docs/operating-rules.md` (portable, user-agnostic).
- **Deterministic engines:** `engines/*.mjs` (board scrapers, scoring, CV builder) — ~0 tokens. The LLM is a **supervisor**, invoked only for judgment: unexpected errors, unknown application questions, and ATS-tailored CVs.
- **Candidate context = NotebookLM RAG:** your CV + onboarding answers are consolidated into one queryable notebook, so nothing is re-asked and no PII is hardcoded.

### Languages
The interface ships in **5 languages** — English · Español · Português (pt-BR) · Deutsch · 中文 — auto-detected from your OS (English by default) and switchable in Settings. The name "GARY" is never translated.

### Skills (vetted before install — see `.claude/skills/SKILLS.md`)
GSAP (animations) · ui-ux-pro-max (design system) · MCP Pencil (design→code) · NotebookLM RAG (`proyecto26/notebooklm-ai-plugin`) · job engine (ported from career-ops).

### Getting started
```bash
corepack enable pnpm   # GARY uses pnpm (not npm)
pnpm install
pnpm tauri dev
```
Requires Rust ≥ 1.96 + Node ≥ 22.13 + pnpm ≥ 11 (Windows: MSVC C++ Build Tools + WebView2; Ubuntu: `sudo apt install libwebkit2gtk-4.1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev build-essential curl wget file`). See `CLAUDE.md` for the build task list and `docs/operating-rules.md` for the methodology.

#### Ubuntu — build & run from source (step by step)
```bash
# 1. System libraries Tauri needs (WebKitGTK, tray, SVG, SSL)
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev \
  libssl-dev libxdo-dev build-essential curl wget file

# 2. Rust (≥ 1.96) — then open a new terminal or load it now
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"

# 3. Node ≥ 22.13 (via nvm) + pnpm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source "$HOME/.nvm/nvm.sh"
nvm install 22
corepack enable pnpm

# 4. Google Chrome (automation browser on :9333) — skip if already installed
wget https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
sudo apt install -y ./google-chrome-stable_current_amd64.deb

# 5. Clone, install and run
git clone https://github.com/juliannichollsc/gary.git && cd gary
pnpm install
pnpm tauri dev          # development window

# 6. (Optional) Build your own installers
pnpm tauri build        # → src-tauri/target/release/bundle/deb/*.deb and bundle/appimage/*.AppImage
./scripts/repack-deb.sh # only if apt says "Cabecera de miembro del archivo inválida" (domain users with huge UIDs)
sudo apt install ./src-tauri/target/release/bundle/deb/GARY_*_amd64.deb
```
Inside GARY, the Chat view opens your Ubuntu shell (bash); type `claude` / `gemini` / `opencode` there to start your agent (install the CLI first, e.g. `npm i -g @anthropic-ai/claude-code`). To (re)launch the automation browser by hand: `./engines/start-chrome-debug.sh`.

> **Platforms: Windows + Ubuntu.** `pnpm tauri build` bundles for the OS it runs on — Windows → NSIS `.exe`; Ubuntu → `.deb` + `.AppImage` (Linux targets live in `src-tauri/tauri.linux.conf.json`). The chat terminal opens the OS shell (`cmd`/PowerShell on Windows, your `$SHELL` — e.g. bash — on Ubuntu). macOS is still on the roadmap.

## Responsible & respectful use

GARY exists to help **you** find the *right* job faster — **not** to break websites, spam, or flood anyone with junk. It is deliberately **controlled and respectful by design**:

- **No bot swarms per site.** GARY never fires many parallel bots at a single website — it **caps concurrency** (e.g. Himalayas ≤ 2 concurrent fetches, with pauses) specifically to **avoid rate-limits / HTTP 429** and stay gentle on each platform. Real parallelism is across *different* sources, not many tabs hammering one site.
- **Quality over volume — no spam, no junk.** GARY reads each offer's **real job description** and applies a two-way-fit gate, so it surfaces **fewer, better, profile-aligned** matches instead of blasting generic applications. It never mass-applies and never generates filler/garbage content.
- **The human makes the final call.** GARY fills an application **up to the Submit step and STOPS** — *you* review and click send. It never auto-submits and never solves captchas.
- **Respects each website.** Uses a **dedicated, isolated automation browser** (never your personal one), honors closed/expired postings, one-application-per-company, cooldowns, and each site's anti-bot signals (Cloudflare, 429). If a site blocks automation, GARY hands off to you instead of forcing it.
- **Your accounts, your responsibility.** Automating logged-in job sites can conflict with their Terms of Service; you run GARY against **your own** accounts, at your own discretion. The guardrails reduce risk but can't eliminate it — **respect each platform's ToS.**
- **The AI is used normally.** GARY does **not** alter, wrap, jailbreak, or resell any language model — it simply runs *your* chosen terminal CLI as an ordinary coding assistant, within your LLM provider's usage policy.

**In short:** an open-source tool to *assist* a real person's job search — speed up filtering and tailoring, keep it low-volume and honest, and leave every send to the human. It is built to **facilitate**, not to break processes or websites.

## Credits

GARY gives credit to [`proyecto26/career-ops`](https://github.com/proyecto26/career-ops) — the job-search automation project with which we **expanded the scope into a full desktop application**, bringing everything GARY offers today. We build on that foundation and take its reach much further.

## Status

**v0.1.9** — parallel searches by blocks, measured tokens, expired offers hidden, palettes, random boot screens and the interface language for every terminal AI. Built step by step from the specs in `docs/specs/`.

## ⚖️ Disclaimer & liability

GARY is free software provided **"as is", without warranty of any kind**, under the Apache-2.0 license (see its *Disclaimer of Warranty* and *Limitation of Liability* sections). GARY is a tool that **assists** a job search — **you are solely responsible for how you use it and for the AI/LM agent you run through it.** The author is **not responsible or liable** for misuse, for any breach of a website's or LLM provider's Terms of Service, for application outcomes, or for any damage arising from its use — **including the performance/concurrency level you choose in the app**, which you set for your own machine and accounts at your own risk. By using GARY you accept full responsibility for your actions, accounts and data.

## License
[Apache License 2.0](LICENSE) © 2026 Julián Nicholls ([@jnichollsc](https://github.com/jnichollsc)). Open source — free to use, modify and share; the license **requires keeping attribution** and protects the "GARY" name.

---

📜 Looking for the previous README? **[Read the old version](README.old.md)**.
