# GARY 🐾 — Design System

> The single source of truth for GARY's visual language. **Candidate-agnostic, model-agnostic.**
> Brand voice: *"tu copiloto que caza empleos"* — close & friendly, but professional and trustworthy.
> Authored for GARY by Julián Nicholls (@jnichollsc). Built with `ui-ux-pro-max` rules + the GSAP suite.
> Targets a **desktop window** (Tauri + React). Dark is the default theme; light is a first-class peer.

---

## 0. Brand foundations

| Aspect | Decision | Why |
|--------|----------|-----|
| **Name / mark** | GARY + the official dog/husky face isotipo | A copilot that *hunts* jobs — the frontal canine mark is distinctive, trustworthy, and immediately ties the product to the companion metaphor. |
| **Personality** | Calm competence. Friendly, never cute-to-a-fault. Speaks plainly, shows its work, never oversells. | It handles a stressful task (job hunting). Trust > flash. |
| **Tone in UI copy** | Spanish or English, short, encouraging, honest about limits ("GARY se detiene antes de Enviar; el click final es tuyo" — and say so when a channel is the exception, e.g. Computrabajo auto-applies). | Matches the operating rules (§2, §6) and reduces user anxiety. |
| **Style family** | **Claude-Desktop-style product UI (redesign 2026-12-22)** — warm DESATURATED stone neutrals, one amber accent, a serif voice for GARY, a quiet sidebar, one centred reading column and a floating composer. Dark-first, light as a first-class peer. | Calm and familiar for people who already use desktop AI apps; the warmth comes from the mark, the serif and the single amber accent — not from brown surfaces. |
| **Mascot usage** | The isotipo appears as: the app avatar in the sidebar, GARY's chat message avatar, the onboarding hero, and a subtle loading mark. Used **with restraint** — never as a structural/nav icon (those are line icons). | `no-emoji-icons`: emoji are not used for controls; the isotipo is the brand asset and should be rendered from the official image/SVG source, not replaced with the 🐾 glyph in product UI. |

---

## 1. Color tokens

Colors are **semantic tokens**, never raw hex in components (`color-semantic`). Each token has a dark
and light value, designed **as a pair** (`dark-mode-pairing`). All foreground/background pairs below meet
**WCAG AA (4.5:1 body, 3:1 large/UI)** — verified per pair.

### 1.1 Accent — "Amber eye" (the brand color)

A warm amber drawn from the isotipo's eyes. It is the ONLY vivid accent; everything else is warm stone gray.
Since the 2026-12-22 redesign the amber is reserved for **fills** (primary CTA, send, the "+ Nueva búsqueda"
icon, badges, focus glow) — the active nav item is a NEUTRAL pill. On an amber fill the glyph/text is always
dark ink (`--accent-on` #141413, ≈6.6:1) in BOTH themes. Amber used as TEXT (links, "Verificar") goes through
`--accent-text`, a tone that passes AA on each canvas.

| Token | Dark | Light | Use |
|-------|------|-------|-----|
| `--accent`          | `#CE812D` | `#CE812D` | Fills: primary CTA, send, badges, focus glow source |
| `--accent-hover`    | `#DEA152` | `#B86D1B` | Hover on primary surfaces |
| `--accent-pressed`  | `#B86D1B` | `#9A5A12` | Active/pressed |
| `--accent-soft`     | `rgba(206,129,45,0.16)` | `rgba(206,129,45,0.13)` | Focus ring, score ≥ 4 ring |
| `--accent-on`       | `#141413` | `#141413` | Text/icon **on** an accent fill |
| `--accent-text`     | `#DEA152` | `#9A5A12` | Amber as text/link (≥ 4.5:1 on `--bg`) |

> Why amber and not blue: every dev tool is blue. Amber is warm + distinctive, reads "companion" not
> "enterprise", and ties directly to the eyes of the isotipo.

### 1.2 Neutrals — warm stone ramp (surfaces & text)

| Token | Dark | Light | Use |
|-------|------|-------|-----|
| `--bg`              | `#262624` | `#FAF9F5` | App canvas (chat, views) |
| `--sidebar-bg`      | `#1F1E1D` | `#F5F4ED` | Sidebar + Titlebar + side panels (one step deeper than the canvas) |
| `--surface`         | `#2B2A27` | `#FFFFFF` | Cards, event cards |
| `--surface-2`       | `#30302E` | `#F5F4ED` | Raised: modal, popover, inputs, hovered row |
| `--surface-3`       | `#3A3936` | `#ECEBE3` | Hover surface, code blocks |
| `--composer-bg`     | `#30302E` | `#FFFFFF` | The floating composer + the offers search box |
| `--nav-active`      | `#30302E` | `#E8E6DC` | Active sidebar item (neutral pill) |
| `--border`          | `#363532` | `#E8E6DC` | Hairline dividers (separation comes from spacing first) |
| `--border-strong`   | `#4A4945` | `#D1CFC5` | Input / composer borders, focus-adjacent |
| `--text`            | `#FAF9F5` | `#141413` | Primary text |
| `--text-secondary`  | `#C2C0B6` | `#3D3D3A` | Secondary/labels |
| `--text-muted`      | `#9C9A92` | `#6F6E68` | Hints, timestamps (≥ 4.5:1 on `--bg`) |
| `--text-on-accent`  | `#141413` | `#141413` | mirror of `--accent-on` |

### 1.3 Semantic status (functional color — always paired with an icon/text, `color-not-only`)

| Token | Dark | Light | Meaning |
|-------|------|-------|---------|
| `--success` / `-soft` | `#79C27A` / `rgba(121,194,122,.16)` | `#2F7D4B` / `rgba(47,125,75,.10)` | Connected ✓, applied `[x]`, success toast |
| `--warning` / `-soft` | `#CE812D` / `rgba(206,129,45,.16)` | `#B86D1B` / `rgba(206,129,45,.12)` | Flag `[~]`, "verificando…", stretch fit |
| `--danger`  / `-soft` | `#E17E67` / `rgba(225,126,103,.16)` | `#B3473A` / `rgba(179,71,58,.10)` | Disconnected ✗, error, destructive |
| `--info`    / `-soft` | `#C9B8A0` / `rgba(201,184,160,.16)` | `#6B5D4C` / `rgba(107,93,76,.10)` | Neutral info, streaming indicator |

### 1.4 Score scale (Mapa de ofertas, 0–5 two-way-fit)

A perceptual ramp danger→amber→success. Always shown as a number **and** color **and** filled-dot meter
(`color-not-only`, `pattern-texture`): `0–1.9` danger · `2–2.9` warning · `3–3.9` info · `4–5` success.
`4.0` is the apply threshold (operating-rules §6) — render ≥4.0 with a subtle accent ring.

### 1.5 Connection / login status (Sidebar "Conexiones")

`conectado ✓` → `--success` dot + label · `desconectado ✗` → `--danger` · `verificando…` → `--warning`
with a pulsing dot. Status is **never color-only**: dot + glyph (check / x / spinner) + text label.

---

### 1.6 User palettes (Ajustes → "Paleta de colores", 2026-12-23)
The stone + amber tokens above are the **default palette ("GARY")**. The user can pick one of 12 more palettes
(`src/palette.ts`); each one has a **dark and a light variant** (the theme toggle still picks which) and the choice is
remembered (`localStorage gary-palette`, applied at boot). A palette is a few SEEDS per mode (darkest/lightest base, a
tint, the text ink, the accent); every other color token is DERIVED with guaranteed minimums — text ≥12:1, secondary
≥7:1, muted ≥4.6:1 and accent-as-text ≥4.6:1 against bg + surfaces, ink on the accent fill ≥4.5:1 (the fill is nudged
if no ink reaches it), visible borders. Rules live in a `<style id="gary-palettes">` with `:root[data-palette=…]`
selectors (more specific than tokens.css), so a theme switch stays pure CSS. Status colors (success/warning/danger),
type, spacing, radius and motion never change with the palette. Components keep referencing tokens only — never hex.

## 2. Typography

Pairing chosen for a friendly-but-precise product (`font-pairing`, `weight-hierarchy`). All three are
variable Google fonts (`font-loading: swap`).

| Role | Font | Notes |
|------|------|-------|
| **UI / body** | **Inter** (or system fallback) | Neutral, highly legible at small sizes, great for dense desktop UI. |
| **GARY's voice** (`--font-serif`, alias `--font-brand`) | **Source Serif 4** (400/500) | Since 2026-12-22 (Claude-Desktop style): the chat greeting, view titles, the "GARY" wordmark, empty-state / drawer / interview-card headings. Never for body text or controls. Replaced Plus Jakarta Sans. |
| **Mono (terminal, code, JD snippets, scores)** | **JetBrains Mono** | The chat is a terminal underneath; mono ties the two worlds. Also `number-tabular` for scores/comp. |

Fonts are **bundled** (`@fontsource-variable/inter`, `…/source-serif-4`, `…/jetbrains-mono`, imported in
`src/main.tsx`) — no Google Fonts request, so GARY renders identically offline and without a fallback flash.
xterm draws on canvas and can't resolve `var()`: pass it the **resolved** `--font-mono` value.

### Type scale (desktop, base 16px, `font-scale`, line-height `line-height` 1.5)

| Token | Size / line-height | Weight | Use |
|-------|--------------------|--------|-----|
| `display` | 28–40 (clamp) / 1.15 | 400 (serif) | Chat greeting, onboarding hero |
| `h1` | 26 / 32 | 500 (serif) | Screen titles (`.viewhead__title`) |
| `h2` | 20 / 28 | 600 | Section headers |
| `h3` | 16 / 24 | 600 | Card titles, group labels |
| `body` | 14 / 21 | 400 | Default UI/body text (desktop-dense; 16 reserved for chat messages) |
| `chat`  | 15 / 24 | 400 | Chat message text (comfortable reading) |
| `label` | 13 / 18 | 500 | Buttons, nav, form labels, chips |
| `caption` | 12 / 16 | 400 | Timestamps, helper text, meta |
| `mono` | 13 / 20 | 400 | Terminal, code blocks, scores, comp |

Body text never below 12px. Long-form (JD, chat) wraps rather than truncates (`truncation-strategy`);
single-line meta truncates with ellipsis + tooltip.

---

## 3. Spacing, radius, shadow, layout

### 3.1 Spacing — 4/8 rhythm (`spacing-scale`)
`space-1`=4 · `2`=8 · `3`=12 · `4`=16 · `5`=20 · `6`=24 · `8`=32 · `10`=40 · `12`=48 · `16`=64.
Section rhythm tiers: 16 / 24 / 32 / 48. Component inner padding default 12–16; card 16–20; modal 24.

### 3.2 Radius
`radius-sm`=6 (chips, inputs, small buttons) · `md`=10 (cards, buttons) · `lg`=14 (panels, modals) ·
`xl`=20 (hero/empty cards) · `full`=9999 (avatars, status dots, the accent nav pill, paw badge).
Consistent rounding = the "friendly" feel without skeuomorphism.

### 3.3 Elevation / shadow (consistent scale, `elevation-consistent`)
Dark mode leans on **borders + subtle bg lift** more than shadow (shadows read weak on dark). Light mode
uses soft shadows.

| Token | Dark | Light |
|-------|------|-------|
| `elev-0` | flat, `--border` hairline | flat, `--border` hairline |
| `elev-1` (card) | `--surface` + 1px border | `0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.10)` |
| `elev-2` (popover/dropdown) | `--surface-2` + border + `0 8px 24px rgba(0,0,0,.4)` | `0 4px 12px rgba(16,24,40,.10)` |
| `elev-3` (modal) | `--surface-2` + `0 16px 48px rgba(0,0,0,.55)` | `0 16px 48px rgba(16,24,40,.18)` |
| `focus-ring` | `0 0 0 3px var(--accent-soft)` + 1px `--accent` border | same |
| `scrim` (modal backdrop) | `rgba(2,6,12,.62)` | `rgba(16,24,40,.45)` | (40–60% per `scrim-and-modal-legibility`) |

### 3.4 App layout (desktop window, `adaptive-navigation`)
- **Sidebar** fixed left, `260px` on `--sidebar-bg` (collapsible → `64px` icon-rail at window < 880px): "+ Nueva búsqueda" · Buscar · nav · Recientes · footer (Conexiones chip → popover, Ajustes, theme). See `components.md §C`.
- **Main area** fluid. Chat = one centred column `--chat-w` (920px: the CLI TUIs need ~100 columns) with the terminal unboxed and a floating composer; before the first send the Chat is a centred HOME (greeting + composer + suggestions). Reading screens (onboarding, metrics, settings) keep `--content-w` 880px; the offers list is centred up to 1120px.
- Min window: `960×640`; responsive breakpoints inside the window: `< 880` collapse sidebar, `< 720` stack modal/forms full-width.
- Z-index scale (`z-index-management`): base `0` · sticky header `10` · dropdown `20` · sidebar overlay `40` · modal scrim `100` · modal `110` · toast `1000`.

---

## 4. Interaction states

Every interactive element defines **hover · focus-visible · active/pressed · disabled · loading** in
**both themes** (`state-contrast-parity`). Transitions 120–180ms ease-out; press uses scale 0.98 (`scale-feedback`).

| State | Treatment |
|-------|-----------|
| **Hover** | Surface lifts one step (`--surface`→`--surface-3`) or accent brightens; cursor pointer (`cursor-pointer`). |
| **Focus-visible** | Always-visible `focus-ring` (3px accent-soft glow + accent border). **Never remove focus rings.** Tab order = visual order (`keyboard-nav`). |
| **Active/pressed** | `--accent-pressed` / `--surface` darker + scale 0.98, 90ms. |
| **Disabled** | opacity 0.45 + `not-allowed` cursor + `aria-disabled`; never looks tappable (`disabled-states`). |
| **Loading** | Buttons: inline spinner, label persists, button disabled (`loading-buttons`). Regions: skeleton shimmer for >300ms (`progressive-loading`). |
| **Selected** | Neutral lift, no amber: nav item = `--nav-active` pill; offer row = `--surface-2` (open in the drawer = `--surface-3`). |

Touch/click targets ≥ 36px desktop (≥44 where the same UI may be touched); 8px min gap (`touch-spacing`).

---

## 5. Motion — GSAP micro-animations (tasteful, never excessive)

> Driven by the GSAP suite (`gsap-core`, `gsap-react` `useGSAP`, `gsap-timeline`, `gsap-scrolltrigger`).
> **Rules:** animate `transform`/`opacity` only (`transform-performance`); 1–2 elements per view
> (`excessive-motion`); enter `ease-out`, exit ~65% faster (`exit-faster-than-enter`); everything wrapped in
> `gsap.matchMedia()` honoring **`prefers-reduced-motion`** (`reduced-motion`) — reduced = instant opacity, no movement.

| Moment | Animation | Tokens |
|--------|-----------|--------|
| **App boot** | Paw mark draws in (SVG stroke via DrawSVG-style), wordmark fades up 8px. | 420ms, `power2.out`, once |
| **Chat message in** | User msg slides from right +8px/fade; GARY msg from left +8px/fade. | 180ms `power2.out` |
| **Streaming / "escribiendo"** | 3-dot paw-amber bounce (staggered 120ms) + soft caret blink in the bubble. | loop, 1.0s |
| **Sidebar nav switch** | ONE shared neutral `.nav__pill` slides to the active item (GSAP on `offsetTop`/height); content crossfades. | pill 260ms `power3.inOut`, content 140ms crossfade |
| **Connection status → connected** | Dot scales 0.6→1 with a tiny overshoot + check draws in; row flashes `--success-soft`. | 300ms `back.out(2)` |
| **Onboarding progress** | Progress bar tweens width; step dots fill + check stamp (CustomBounce-lite). | width 500ms `power2.out` |
| **Offer row reveal** | Stagger rows in on load/filter (30–50ms each, `stagger-sequence`); score meter dots fill left→right. | 40ms stagger, dots 250ms |
| **Modal open** | Scrim fades; modal scales 0.96→1 + fade from trigger origin (`modal-motion`). Exit 65% faster. | enter 220ms `power3.out`, exit 140ms |
| **Toast** | Slide-up + fade, auto-dismiss 3–5s, `aria-live=polite` (doesn't steal focus). | 200ms in |
| **Hover paw idle** | Sidebar paw does a subtle 2° wag on hover (rotation), respects reduced-motion. | 300ms `sine.inOut`, yoyo once |

All animations are **interruptible** and never block input (`interruptible`, `no-blocking-animation`).
A global `motion` token set keeps duration/easing consistent everywhere (`motion-consistency`).

---

## 6. Accessibility commitments (WCAG, `web-design-guidelines`)

- Contrast: body ≥ 4.5:1, large/UI ≥ 3:1 — verified per token pair, both themes.
- Full keyboard operability; visible focus ring everywhere; logical tab order; `Esc` closes modals/sheets (`escape-routes`).
- Icon-only buttons carry `aria-label` (`aria-labels`); status conveyed by icon+text+color, never color alone.
- Form fields: visible label, helper text, inline validation on blur, error below field + `role="alert"`, focus moves to first invalid field (`form-labels`, `inline-validation`, `error-placement`, `focus-management`).
- `prefers-reduced-motion` fully honored; text scales without breaking layout (`dynamic-type`).
- Live regions: streaming chat + toasts announced politely without grabbing focus (`toast-accessibility`).
- The Submit guardrail is also an a11y/clarity feature: a persistent notice on every apply surface stating the TRUE behavior — "GARY llena hasta Enviar y se detiene; el click final es tuyo. Excepción: Computrabajo, que postula automáticamente con tus filtros." Per-offer (drawer), Computrabajo offers show the auto-apply rule instead of the generic guard. Never claim "GARY no envía" unconditionally.

---

## 7. Component primitives (the kit)

Buttons (`primary` accent · `secondary` surface+border · `ghost` · `danger`), Icon button, Input/Textarea,
Select/Dropdown, Toggle (Dark/Light, settings), Segmented control (CLI picker), Chip/Tag (filters, status),
Card, Table row (offers), Score meter (5 dots + number), Status pill (connection), Avatar (paw + user),
Chat bubble (user/GARY/code/table), Code block (mono + copy), Modal/Sheet, Toast, Progress bar + step dots,
Skeleton, Empty/Loading/Error/Offline states, Tooltip, Sidebar nav item, Connection list item.
Full spec + props in [`docs/components.md`](./components.md).

---

## 8. Theming implementation note (for the build phase, not now)

Tokens ship as CSS custom properties on `:root` (dark default) and `[data-theme="light"]`. The Dark/Light
toggle flips `data-theme` and persists to settings; GSAP reads the same `--accent` so motion stays on-theme.
The xterm chat theme is derived from the same tokens (bg `--bg`, fg `--text`, accent cursor) **plus the full
16-color ANSI palette** (`--term-{black,red,green,yellow,blue,magenta,cyan,white}` and `--term-bright-*`, one
set per theme) so CLI/engine output reads on-brand instead of xterm's stock primaries.
</content>
</invoke>
