# GARY 🐾 — Component Inventory (React-ready)

> Implementation-ready catalog of every UI component across GARY's screens. Maps 1:1 to the Pencil
> `.pen` mockups in `pencil/` and to the tokens in [`docs/design-system.md`](./design-system.md).
> **Design only — no implementation yet.** Props are the contract for the build phase.
> All components: themed (dark/light), keyboard-accessible, GSAP-animated per the design system §5.

---

## A. Foundation / primitives

| Component | Variants | Key props | A11y / notes |
|-----------|----------|-----------|--------------|
| **Button** | `primary` (accent) · `secondary` · `ghost` · `danger` · sizes `sm/md` | `variant, size, loading, disabled, iconLeft/Right, onClick` | `loading` → spinner + disabled, label persists; focus ring; press scale 0.98 |
| **IconButton** | same variants | `icon, aria-label (required), tooltip` | never icon-only without `aria-label` |
| **Input / Textarea** | text, password (show/hide), number | `label, value, placeholder, error, helper, required, type` | visible label; error below + `role=alert`; mono for numbers |
| **Select / Dropdown** | single | `label, options, value, onChange` | keyboard nav; `elev-2` popover |
| **Toggle (Switch)** | — | `checked, onChange, label` | used for Dark/Light + settings booleans |
| **SegmentedControl** | — | `options, value, onChange` | reserved for simple toggles; no longer used to choose the runtime model in Settings |
| **Chip / Tag** | `filter` (toggle) · `status` · `static` | `label, active, color, onRemove?` | filters in offers map; status colors from tokens |
| **Tooltip** | — | `content, side` | keyboard-reachable; truncation companion |
| **Avatar** | `paw` (GARY) · `user` · `site` | `kind, src, size` | paw = crafted SVG brand mark, not emoji |
| **StatusDot** | `success/warning/danger/info` | `status, pulse` | pulse for "verificando"; paired with label always |
| **Skeleton** | line · block · row | `width, height` | shimmer for >300ms loads |
| **Kbd** | — | children | keyboard hint chip (`.kbd`): Ctrl K, /, j/k, Esc |

## B. Chat (main view) — `chat.pen`

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **ChatHome** (2026-12-22) | Until the first send the Chat is a Claude-Desktop-style HOME: isotipo + serif greeting by local time ("Buenas tardes. ¿Qué cazamos hoy?"), the Composer centred (≤720px), QuickActions below, a one-line hint + **Ver terminal**, and the Submit guard at the bottom. The PTY is already running underneath — the terminal stays mounted, only invisible (`.chat--home`). Working an offer (panel) or "Ver terminal" opens the conversation directly. | `home` |
| **ChatLayout** | Slim header (ChatStatusBar pills on the right) · a centred column (`--chat-w` 920px — CLI TUIs need ~100 columns) with the embedded xterm terminal **without a box** (same background as the canvas, **output-only**, skinned from tokens) · EventCards · floating Composer · optional OfferPanel on the right. ONE input surface: keystrokes/paste on the terminal are blocked (`attachCustomKeyEventHandler` → false; NOT `disableStdin`, which would also drop xterm's automatic replies to CLI queries); click on the terminal focuses the composer; Ctrl+C copies a terminal selection. | — |
| **ChatMessage** | Bubble; `user` (right, surface-2) vs `gary` (left, with paw avatar). Renders markdown, **code blocks**, **tables**. | `author, content, timestamp, streaming` |
| **CodeBlock** | Mono, `--surface-3`, header with language + copy button. | `lang, code, onCopy` |
| **DataTable (in-message)** | Compact table for offers/results inside chat. | `columns, rows` |
| **EventCard** (2026-12-22) | Above the composer, max 3, dismissible, one line each: turns the marker lines the engines ALREADY print (`✔ HUNT-STEP-DONE {json}`, `⏸ <SITE>-NEEDS-ANSWERS`, `⏸ <SITE>-LOGIN-NEEDED`, `NEEDS_HUMAN`, `⚠/⛔ GARY-MACHINE …`) — read from the PTY stream and `engine://data` — into plain-language notices (`src/chatEvents.ts`). Strict: the marker must OPEN the line (after the TUI gutter), so a doc the agent prints that mentions a marker does not fire a card; the same event is shown again only after 10 min. Informational only — the LM still reacts to those lines per the rules. Actions: "Ver ofertas", "Abrir Conexiones" (opens the sidebar popover). | `kind, tone, site, lane, status` |
| **LaneStrip** | Under the cards once a `HUNT-STEP-DONE` arrives: one pill per hunt-runner lane (A · B · C) with the last channel and steps done. | `lanes` |
| **Parallel split** (2026-12-22) | `⇶ GARY-PARALLEL {nonce}` (printed by `engines/hunt-parallel.mjs --plan` in T1) → card "Búsqueda repartida en N terminales" + the app runs `hunt-parallel --claim <nonce> --slots <free chats>` through `run_engine`; only a `GARY-PARALLEL-CLAIMED` answer opens chats. Each new chat is titled "T2 · carril B" / "T3 · carril C + Web", is NOT focused (the user stays in T1, renamed "T1 · …"), is opened ONE AT A TIME (1.5 s apart; `open_terminal` is retried on the core's "máximo" answer — dev StrictMode opens a transient duplicate PTY per chat) and auto-starts the SAME CLI as T1 with its role prompt as the CLI's initial prompt (`claude "…"` · `codex "…"` · `gemini -i "…"` · `opencode --prompt "…"`; text from i18n `par.prompt` + validated values, then a character allow-list — it goes inside quotes in the user's shell). `🎯 HUNT-GOAL-REACHED` → card "Meta alcanzada" + "Ver ofertas". | `nonce, count` |
| **Husky in notices** (Ajustes, optional, 2026-12-23) | OFF by default = the event cards keep their plain icons (professional look). ON (`localStorage gary-ev-sprites`, `:root[data-ev-sprites]`) = the icon of each event card becomes the animated husky by tone/kind — success → *listo*, warning → *pregunta*, danger / machine → *pausa*, parallel → *busca* (`public/sprites/*.gif`, stills `*.png` under reduced motion; built by `python3 scripts/make-action-sprites.py`). Pure CSS: the chat code doesn't change. Settings shows the 4 states at 64 px + a sample card. | `evSprites.ts` |
| **Intro loop** (2026-12-23) | The boot screen plays ONE of 20 husky loops at random per launch, never the previous one (`localStorage gary-intro-last`): 4 styles (original 16-bit · chibi · pixel isotipo · flat geometric) × 5 scenes (play, fetch offers, sniff, alert mailbox, hello / logo builds). Built by `python3 scripts/make-intro-gifs.py` → `public/intro/*` (pixel styles = GIF with hard transparency, crisp ×4; geometric = APNG with smooth alpha) + `src/intro-gifs.json` (src, ms, smooth); the hold time follows the chosen loop. Reduced motion: the static isotipo, as before. | `intro-gifs.json` |
| **Palette picker** (Ajustes, 2026-12-23) | Section "Paleta de colores": a grid of cards, one native radio each (arrow keys + screen reader), with two thumbnails painted in THAT palette's own dark and light colors (sidebar, text lines, card, accent button "Aa"), the strip of the original palette and its name; the selected card has an accent ring + "En uso". Selecting applies instantly to the whole app and is remembered; the chat terminals re-skin live (`gary:palette` event). Texts live in `src/palette.ts` (5 languages). | `PALETTES`, `readPalette`, `applyPalette` |
| **Live hunt in the sidebar** (2026-12-23) | While a hunt-runner lane of TODAY is `running`/`waiting`, the newest metrics row of today (it exists from the first `merge-offers`) shows under **"En curso"** (pulsing dot, live `real`), the older ones under **"Previas"** (without a live hunt: "Recientes", as before). Sidebar, Offers map and Metrics re-read their files every 15 s while the window is visible (`useLivePoll`; `keepIfSame` → no re-render when nothing changed) on top of the reload on focus. Closing a T2/T3 chat sends `hunt-parallel --left <t>`. | `live`, `hunts` |
| **Chat attention dot** (2026-12-22) | Amber dot on a chat row in the sidebar when an engine of THAT chat asks the user something (`NEEDS-ANSWERS`, `LOGIN-NEEDED`, `NEEDS_HUMAN`, a paused/login step) while the chat is not on screen; cleared when the user opens it. `aria-label`/title "Necesita tu respuesta". | `ChatMeta.attention` |
| **OfferPanel** | The Offers-map `OfferDrawer`, reused at the right of the chat (artifact-style) while the agent works that offer ("Preparar aplicación" / "Preparar entrevista" / "Simulacro" open it); status changes use the same `set_offer_status`. No "Regenerar" there. | `offer, onClose` |
| **StreamingIndicator** | Inside the composer bar while the agent works: 3-dot amber bounce + "Claude está pensando…" (agent name detected; "Ejecutando…" in the bare shell) + **Detener** (Esc → agent, Ctrl+C → shell). Heuristic: on after a send / forwarded Enter, off after ~1.4 s without PTY output (CLIs animate their spinner while working; they go quiet when done or when asking for permission). | loops; `aria-live=polite` |
| **Composer** | Floating rounded card (`--composer-bg`, radius-xl, soft shadow): auto-growing textarea (1–6 lines) + a bar with the detected agent (or "ninguno aún"), **Detener** while busy, and send (accent square, dark glyph, disabled when empty); hint line below in the conversation. Enter = send (text and `\r` in separate writes; multi-line via bracketed paste), Shift+Enter = newline. With the box **empty**, ↑ ↓ ← → / Enter / Esc / Ctrl+C (and Tab / Shift+Tab once an agent is running) go to the terminal — so the agent's permission menus are answerable without typing in the terminal. | `value, onSend, onStop, busy` |
| **QuickActions** | Row of suggestion chips above composer ("Buscar ofertas", "Revisa Gmail", "Continuar hunt", "Mapa de ofertas"). | `actions[]` |
| **ChatStatusBar** | Separate pills at the right of the chat header: terminal session (activa / terminada → **Reiniciar**), automation browser `:port` (detenido → **Iniciar**), running engines (from `engine://data`/`engine://exit`). The detected agent moved into the Composer bar. | `session, browser, engines` |

## C. Sidebar — `sidebar.pen`

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **Sidebar** | 260px panel on `--sidebar-bg` (the Titlebar shares it); collapsible to 64px icon-rail. Claude-Desktop layout (2026-12-22): NewSearch + PaletteTrigger · NavItems · Recents · footer (ConnectionsChip + Ajustes + ThemeToggle). | `collapsed` |
| **NewSearch** | "+ Nueva búsqueda" (amber round icon) — opens a NEW chat = a new terminal (its own PTY session, ≤3 at once — each can run a full agent; the header shows n/3; a webview reload first closes the orphan PTYs of the previous load) and types the last-used CLI in it (`autoStart`). At the cap it is dimmed and explains why. | `onNewSearch, canNewSearch` |
| **ChatList** ("Chats") | One row per open terminal, titled with the first thing asked in it (never the CLI start command), "Terminal N" until then, + the detected agent. Click = switch (the others stay alive, mounted but hidden); X → "¿Cerrar?" → second click closes = kills that shell and its agent (`close_terminal`). There is always ≥1 chat. | `chats, activeChat` |
| **Recents** | REAL data only: "En proceso" = offers `[>]` (→ Entrevistas) and "Búsquedas recientes" = the last 3 hunts of `data/metrics.md` with their `real` count (→ Métricas). Hidden when empty; reloads on focus. | `hunts, offers` |
| **BrandHeader** | Removed from the sidebar — the brand lives in the Titlebar (isotipo + wordmark); repeating it cost a whole row. | — |
| **PaletteTrigger** | "Buscar · Ctrl K" flat row under NewSearch; opens the CommandPalette. | `onOpen` |
| **SidebarDock** (`App.tsx`) | Gate + motion: the sidebar exists ONLY once onboarding is complete (or during the tutorial). Hide/show from the Titlebar toggle, the palette or **Ctrl+B** (ignored inside the terminal); slides left (width → 0 + content −16px/fade, 280ms), stays mounted but `inert` while hidden; preference persisted. | `open, animateIn` |
| **TitlebarActions** | Sidebar toggle (left of the brand, only when the sidebar exists) + **Ayuda** (the single global entry to the tutorial, replacing the per-view button). | — |
| **NavItem** | Icon + label; active = ONE shared sliding NEUTRAL pill (`--nav-active`, GSAP; no amber, no bar). Items: **Chat · Mapa de ofertas (badge = pending offers with score ≥ 4) · Entrevistas · Perfil · Métricas**; **Ajustes** moved to the footer ("Perfil" = the onboarding view; first-run header reads "Configuración inicial", returning users get "Tu perfil" to edit what they entered). Collapsed icon-rail shows a CSS tooltip (`data-tip`). `Métricas` lives directly below `Onboarding` in the sidebar. | `icon, label, active, badge?` |
| **ConnectionsChip** | Footer chip "Conexiones · n de N" (dot = any connected); opens the full list (Principales + Más conexiones by region, Verificar todas) in a POPOVER above it — Esc / click outside closes; the chat's "Abrir Conexiones" opens it too (`gary:open-conns`). Browser-down state lives in the Chat status bar. | `open` |
| **ConnectionItem** | Site favicon/name + **StatusPill** (conectado ✓ / desconectado ✗ / verificando) + **"Conectar"** button (opens automation browser). Sites: Gmail · LinkedIn · Indeed · GetOnBoard · Himalayas · Computrabajo. | `site, status, onConnect` |
| **ThemeToggle** | Dark/Light switch with sun/moon, footer row next to Ajustes. | `theme, onToggle` |
| **UserFooter** | Removed: GARY is single-user and candidate-agnostic, a generic "Tú" row added noise. Footer = ThemeToggle only. | — |

## D. Ajustes (Settings) — `settings.pen`

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **SettingsLayout** | Grouped sections with headers + helper text. | — |
| **ChatRuntimeSummary** | Read-only block that explains the active CLI/model comes from the current chat session, not from Settings. | `cliLabel, modelLabel, sessionState` |
| **TokenUsageSummary** | Compact metrics showing approximate average tokens spent by major product views or workflows. | `items[]` |
| **ApiKeyField** | Password input (show/hide) + "guardada en keychain" badge + validate button. | `value, stored, onSave` |
| **BrowserControl** | Start/Stop automation browser (Chrome:9333) with running status pill + port field. | `running, port, onStart, onStop` |
| **SettingsRow** | Label + helper + control, consistent grid. | `label, helper, control` |
| **SaveBar** | Sticky footer: Save / Reset, dirty-state aware. | `dirty, onSave, onReset` |

## E. Onboarding — `onboarding.pen`

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **OnboardingStepper** | 3 steps: **Subir CV → Iniciar sesión e ingestar en NotebookLM (RAG) → Mapa de roles**. Step dots + progress bar. | `step, total` |
| **CvUpload** | Drag-and-drop zone + browse; file chip with name/size; replace/remove. | `file, onUpload, onRemove` |
| **NotebookLMLoginBanner** | High-visibility guidance telling the user to sign in to NotebookLM before ingest starts. | `signedIn, onContinue` |
| **IngestProgress** | Progress bar + status log ("Inicia sesión en NotebookLM…", "Creando notebook…", "Indexando CV…") with NotebookLM mark. | `progress, status` |
| **RoleMap** | Cards per role variant (frontend / fullstack / backend) with detected stack chips; editable. | `roles[]` |
| **OnboardingHero** | Official isotipo centered above the welcome heading (display type). | — |
| **StepNav** | Back / Continue (Continue disabled until step valid). | `canContinue, onBack, onNext` |

## E2. Intro / splash — `intro.pen`

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **IntroSplash** | Centered launch screen with official isotipo above the wordmark "GARY". Used as the polished pre-chat entry state and later motion target for GSAP. | `theme, loadingState?` |
| **IntroCaption** | Short supporting line under the wordmark clarifying the product role. | `text` |

## F. Mapa de ofertas — `offers-map.pen`

Renders `data/offers-master.md`.

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **OffersLayout** | Toolbar (filters + search) · per-channel grouped table · summary. | — |
| **FilterBar** | One row: search (`/`) · **FilterMenu** "Canal ▾" · **FilterMenu** "Estado ▾" · score-min slider · summary. | `filters, onChange` |
| **FilterMenu** | Compact multi-select popover (menuitemcheckbox) with active-count badge + "Limpiar filtros"; replaces rows of toggle chips. | `label, options, selected, onToggle, onClear` |
| **ChannelGroup** | Collapsible section per channel with count + summary row. | `channel, count` |
| **OfferRow** | Company · role · comp/location meta · **ScoreMeter** (0–5, dots fill in on mount) · **StatusBox** · **"Preparar aplicación"** (revealed on hover/selection/focus; always in the drawer). No channel column — rows are grouped by channel. Density: cómoda (multi-line) / compacta (one line), persisted. | `offer, onPrepare` |
| **OfferDrawer** | Right-side detail panel (table stays visible): company/role, score + status + channel, role summary + "Ver oferta", tailored CV (ver / regenerar), sticky footer with the Submit-guard + "Preparar aplicación". Keyboard: j/k move, Enter open/close, Esc close, "/" search. | `offer, onClose, onPrepare, onRegenerate` |
| **ScoreMeter** | 5 dots + number, perceptual color; ≥4.0 gets accent ring. | `score` (0–5) |
| **StatusBox** | Tri-state: colored mono glyph (`[ ]` / `[x]` / `[~]`) + label. No extra dot (glyph + label already carry it). | `status` |
| **OffersSummary** | Per-channel counts + totals header. | `summary` |

## F2. Métricas — `metrics.pen`

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **MetricsOverview** | Summary cards for total queries, jobs found, active sources, and apply-ready matches. | `stats[]` |
| **JobsBySourceChart** | Side-by-side comparison of total jobs found by website/source. | `series[]` |
| **QueryHistoryPanel** | Timeline/list of recent hunts or queries with counts and status. | `items[]` |
| **HuntFocus** (2026-12-22) | ONE hunt shown alone (its overview + per-channel chart) with "← Todas las búsquedas"; opened from the sidebar "Búsquedas recientes" or by clicking a QueryHistoryPanel row (`focusHunt` = the row's `date`). Entering Métricas from the nav clears it. | `focusHunt` |
| **TabDescription** | One plain-language line under the tabs (Ofertas · **Tiempos** · **Informes semanales** — renamed from Rendimiento/Informes, which users didn't understand) saying what each tab is for and how it fills. | `tab` |

## G. Modal de aplicación / revisión — `apply-modal.pen` — ❌ CANCELLED (2026-07-02)

> **Not implemented.** No apply modal — apply prep + dynamic screening questions happen in the **Chat**
> (supervisor asks → `learn()` → `--resume`). The Submit-guard notice lives on the offers/chat
> apply-initiation surface (already on the Offers map view). Table kept for history; ignore for the build.
> See `specs/05-apply-modal.md`.

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **ApplyModal** | `elev-3` modal, scrim, scales from trigger. Header = company/role. | `offer, onClose` |
| **SubmitGuardBanner** | **Persistent high-contrast notice: "GARY NO envía — el click final es tuyo."** Always visible, top of modal. | warning/info styling |
| **CvAttachment** | Tailored CV preview/filename + variant badge + "ver / regenerar". | `cv, variant` |
| **DraftAnswers** | List of screening Q + editable draft answer (textarea), source-cited from NotebookLM. | `answers[], onEdit` |
| **ApplyActions** | "Abrir en navegador y llenar hasta Submit" (primary) · "Cerrar". **No "Submit" button exists.** | `onPrepare, onClose` |

## H. Global states (every screen) — `states.pen`

| Component | Description | Props / states |
|-----------|-------------|----------------|
| **EmptyState** | Paw hero + heading + helper + primary action (e.g. "Aún no hay ofertas — inicia una búsqueda"). | `icon, title, body, action` |
| **LoadingState** | Skeletons (lists/cards) or centered paw loader for full-screen. | `kind` |
| **ErrorState** | Danger icon + cause + **recovery action** (retry/help) — never a dead end. | `message, onRetry` |
| **OfflineState** | "Sin conexión" banner + degraded-mode note (automation browser/CDP down). | `onRetry` |
| **Toast** | Success/warning/danger/info; slide-up, auto-dismiss (4–7s, pauses on hover/focus), max 3, `aria-live`; `useToast().show()` from `src/toast.tsx`. | `type, message, action?` |
| **CommandPalette** | Ctrl/Cmd+K (capture phase, works over the terminal): go to a view, app actions (theme, start browser, tutorial), prefill a Chat task (never auto-sent), open an offer. ARIA combobox + listbox. | `open, onClose, commands[]` |

---

## Component → screen matrix

| Screen (`.pen`) | Primary components |
|-----------------|--------------------|
| `chat` | ChatLayout, ChatMessage, CodeBlock, StreamingIndicator, Composer, QuickActions, Sidebar |
| `sidebar` | SidebarDock, PaletteTrigger, NavItem, ConnectionsSection, ConnectionItem, ThemeToggle (+ TitlebarActions) |
| `settings` | ChatRuntimeSummary, TokenUsageSummary, ApiKeyField, BrowserControl, SettingsRow, SaveBar |
| `onboarding` | OnboardingStepper, CvUpload, NotebookLMLoginBanner, IngestProgress, RoleMap, OnboardingHero, StepNav |
| `intro` | IntroSplash, IntroCaption |
| `offers-map` | FilterBar, ChannelGroup, OfferRow, ScoreMeter, StatusBox, OffersSummary |
| `metrics` | MetricsOverview, JobsBySourceChart, QueryHistoryPanel |
| `apply-modal` | ApplyModal, SubmitGuardBanner, CvAttachment, DraftAnswers, ApplyActions |
| `states` | EmptyState, LoadingState (SkeletonRows), ErrorState, Toast, CommandPalette — `src/components/states.tsx`, `src/toast.tsx`, `src/components/CommandPalette.tsx` |

> Build order suggestion (later phase): primitives (A) → Sidebar+Chat shell (C, B) → Settings (D) →
> Offers map (F) → Onboarding (E) → Apply modal (G) → polish global states + GSAP motion (H, §5).
</content>
