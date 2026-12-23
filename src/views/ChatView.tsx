// GARY 🐾 — Chat view (spec 01, components.md §B). The chat IS a real system terminal (PTY) opened
// at the project root, skinned from the same tokens so chat + terminal read as one surface. We do NOT
// preload any LLM: the user types `claude` / `gemini` / `opencode` in the COMPOSER to start their agent,
// which then loads GARY's .claude/ skills + agents + docs. All the intelligence lives in the docs.
// ONE input: the terminal is output-only; everything is typed in the composer (empty composer → ↑↓/Enter/
// Esc/Tab reach the terminal for the agent's menus). While the agent works the composer shows "pensando…".
// The composer chips are just common task prompts sent verbatim to the terminal (no launcher buttons).
// Rediseño estilo Claude Desktop (2026-12-22): hasta el primer envío la vista es un INICIO (saludo + composer
// centrado + sugerencias; la terminal sigue montada y viva, sólo oculta); después, una columna centrada con la
// terminal sin caja, tarjetas de evento de los motores encima del composer (src/chatEvents.ts) y, si se trabaja una
// oferta ("Preparar aplicación" / entrevista), su detalle en un panel lateral a la derecha.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Send, TerminalIcon, Globe, Cpu, RotateCcw, X, Check, AlertTriangle, Info } from "../icons";
import { cssVar, type Theme } from "../theme";
import { FilterPreflight } from "../components/FilterPreflight";
import { StatusDot, ISOTIPO_SRC } from "../components/ui";
import { OPEN_CONNS_EVENT, type ViewId } from "../components/Sidebar";
import { OfferDrawer, type Offer } from "./OffersView";
import type { OfferStatus } from "../components/ui";
import { parseEventLine, splitLines, type ChatEvent } from "../chatEvents";
import { orphansClosed } from "../pty";
import { useSidebar } from "../layout";
import { PALETTE_EVENT } from "../palette";
import { useBrowserStatus } from "../hooks";
import { loadSettings, startBrowser } from "../settings";
import { useToast } from "../toast";
import { useT, translate, getLang } from "../i18n";

// Chips de acción rápida: se envían (traducidos) a la terminal. `search` dispara el preflight breve.
// Chips de tareas comunes. `key` = etiqueta del chip; `prompt` (opcional) = texto REAL enviado al agente
// (para instrucciones más largas que la etiqueta). `search` = arranca el preflight breve.
const QUICK: { key: string; prompt?: string; search?: boolean }[] = [
  { key: "ch.quick.search", search: true },
  { key: "ch.quick.gmail" },
  { key: "ch.quick.continue", search: true },
  { key: "ch.quick.map" },
  { key: "ch.quick.filters", prompt: "ch.quick.filters.prompt" },
];

// Tema COMPLETO de xterm desde los tokens: fondo/texto/cursor + los 16 colores ANSI (--term-*). Sin la
// paleta ANSI, la salida de claude/gemini/engines usa los primarios de xterm, que chocan con la marca.
const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
function xtermTheme() {
  const theme: Record<string, string> = {
    background: cssVar("--bg"),
    foreground: cssVar("--text"),
    cursor: cssVar("--accent"),
    cursorAccent: cssVar("--bg"),
    selectionBackground: cssVar("--accent-soft"),
  };
  for (const c of ANSI) {
    theme[c] = cssVar(`--term-${c}`);
    theme[`bright${cap(c)}`] = cssVar(`--term-bright-${c}`);
  }
  return theme;
}

// xterm dibuja en canvas: NO entiende `var(--font-mono)` → hay que pasarle la familia ya resuelta.
const monoFont = () => cssVar("--font-mono") || "ui-monospace, monospace";

// Detección best-effort del agente que el usuario lanza en la terminal: una línea que es EXACTAMENTE el
// nombre de un CLI soportado (opcionalmente con flags) → ese es el agente activo. Sólo informativo (barra
// de estado); GARY nunca lanza ni elige el CLI por el usuario.
// `claude "…"` / `gemini -i "…"` (arranque con encargo, reparto en paralelo 2026-12-22) también cuentan.
// Sólo flags o un prompt entre comillas: "claude, ¿qué opinas…?" escrito en el composer no es arrancar un agente.
const AGENT_RE = /^\s*(claude|gemini|opencode|codex)(\s+(-\S.*|".*"))?\s*$/;
export function detectAgent(line: string): string | null {
  const m = AGENT_RE.exec(line);
  return m ? m[1] : null;
}

// CLIs que el usuario puede iniciar con un clic (mismos nombres que detectAgent). GARY sólo TECLEA el comando en
// la terminal, como si lo escribiera el usuario; nunca elige por él: recuerda el último que usó (por defecto Claude).
const CLIS = [
  { id: "claude", label: "Claude" },
  { id: "gemini", label: "Gemini" },
  { id: "opencode", label: "OpenCode" },
  { id: "codex", label: "Codex" },
] as const;
type CliId = (typeof CLIS)[number]["id"];
const LS_CLI = "gary-cli";
const readCli = (): CliId => {
  try { const v = localStorage.getItem(LS_CLI); return CLIS.some((c) => c.id === v) ? (v as CliId) : "claude"; } catch { return "claude"; }
};
const isCli = (v: unknown): v is CliId => CLIS.some((c) => c.id === v);

// Reparto en paralelo (2026-12-22): una terminal nueva arranca el CLI CON su encargo como prompt inicial (cada CLI
// tiene su forma; el CLI sigue interactivo). El texto viene de una plantilla i18n + valores validados, y aun así se
// filtra a una lista blanca: va dentro de comillas en el shell del usuario (bash, zsh, cmd, PowerShell).
const PROMPT_ARG: Record<CliId, string> = { claude: "", codex: "", gemini: "-i ", opencode: "--prompt " };
export const shellSafe = (s: string) => s.replace(/[^\p{L}\p{N} .,:()/+_·–—-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 400);
export const cliCommand = (id: CliId, prompt?: string) => {
  const p = prompt ? shellSafe(prompt) : "";
  return p ? `${id} ${PROMPT_ARG[id]}"${p}"` : id;
};

// Saludo según la hora local (la voz de GARY va en serif).
const greetingKey = () => {
  const h = new Date().getHours();
  return h < 12 ? "ch.hello.morning" : h < 19 ? "ch.hello.afternoon" : "ch.hello.evening";
};

// Una tarjeta vuelve a mostrarse si el mismo evento reaparece pasados 10 min (p. ej. otra pausa tras reanudar).
const EVENT_TTL = 10 * 60_000;
const MAX_EVENTS = 3;

// Varias terminales (2026-12-22): cada chat = una ChatView con SU sesión PTY (id que devuelve `open_terminal`);
// los eventos pty://data / pty://exit traen {session} y cada vista sólo pinta los suyos. `autoStart` = la terminal
// nueva teclea sola el último CLI usado ("+ Nueva búsqueda"); `onTitle` / `onAgent` alimentan la lista de Chats.
export function ChatView({ theme, active = true, seed, onSeedConsumed, offer, onCloseOffer, onOfferAction, onOfferStatus, onNavigate,
                           autoStart, startCli, initialPrompt, onTitle, onAgent, onParallel, onAttention }: {
  theme: Theme; active?: boolean; seed?: string | null; onSeedConsumed?: () => void;
  autoStart?: boolean; onTitle?: (title: string) => void; onAgent?: (agent: string | null) => void;
  // Reparto en paralelo: CLI + encargo con los que arranca esta terminal; `onParallel` = T1 pidió repartir;
  // `onAttention` = un motor de ESTE chat pide algo al usuario mientras el chat no está a la vista.
  startCli?: string | null; initialPrompt?: string | null;
  onParallel?: (nonce: string, count: number) => void; onAttention?: (on: boolean) => void;
  offer?: Offer | null; onCloseOffer?: () => void;
  onOfferAction?: (kind: "apply" | "interview", o: Offer) => void;
  onOfferStatus?: (o: Offer, s: OfferStatus) => void;
  onNavigate?: (v: ViewId) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [preflight, setPreflight] = useState(false); // overlay breve al iniciar una búsqueda
  const t = useT();
  const toast = useToast();
  const sidebarUi = useSidebar();   // la flecha a Conexiones sólo si la barra lateral está a la vista
  // Barra de estado: sesión de la terminal, agente detectado, navegador :9333 y engines en ejecución.
  const [session, setSession] = useState<"starting" | "alive" | "ended" | "error">("starting");
  const [agent, setAgent] = useState<string | null>(null);
  const [engines, setEngines] = useState<Set<number>>(new Set());
  const [startingBrowser, setStartingBrowser] = useState(false);
  const browser = useBrowserStatus(active);
  const lineBuf = useRef(""); // línea que el usuario está tecleando (para detectAgent)
  // "Pensando…": se activa al enviar y se apaga cuando la salida del PTY queda quieta. Los CLIs (claude,
  // gemini) animan su spinner mientras trabajan → hay salida continua; al terminar o al pedir permiso, se
  // detiene. Heurística sin parsear la UI del CLI: >1.4s sin salida (y >0.9s desde el envío) = libre.
  const [busy, setBusy] = useState(false);
  const lastOut = useRef(0);
  const sentAt = useRef(0);
  const agentRef = useRef<string | null>(null);
  agentRef.current = agent;
  useEffect(() => { onAgent?.(agent); }, [agent]);
  // Sesión PTY de ESTE chat. Hasta conocer el id, la salida que llega se guarda (el shell imprime su prompt
  // antes de que `open_terminal` responda) y se vuelca al saberlo.
  const sid = useRef<number | null>(null);
  const early = useRef<{ session: number; data: string }[]>([]);
  const titled = useRef(false);
  // CLI preferido para el botón "Iniciar …" (Ctrl+Enter mientras no hay agente).
  const [cli, setCli] = useState<CliId>(readCli);
  // Inicio (antes del primer envío) vs. conversación. Trabajar una oferta abre la conversación directamente.
  const [home, setHome] = useState(true);
  useEffect(() => { if (offer) setHome(false); }, [offer]);

  // ---- Tarjetas de evento (marcadores de los motores en la salida del PTY / run_engine) ----
  const [events, setEvents] = useState<(ChatEvent & { at: number })[]>([]);
  const [lanes, setLanes] = useState<Record<string, { done: number; last: string; tone: ChatEvent["tone"] }>>({});
  const seenEv = useRef(new Map<string, number>());
  const lineRest = useRef("");
  const claimed = useRef(new Set<string>());
  const activeRef = useRef(active);
  activeRef.current = active;
  const pushEvent = (ev: ChatEvent) => {
    const now = Date.now();
    const prev = seenEv.current.get(ev.key);
    if (prev && now - prev < EVENT_TTL) return; // el TUI redibuja la misma línea
    seenEv.current.set(ev.key, now);
    // Un nonce se reclama UNA vez por chat (el TUI puede volver a pintar la línea pasado el TTL).
    if (ev.kind === "parallel" && ev.nonce && !claimed.current.has(ev.nonce)) { claimed.current.add(ev.nonce); onParallelRef.current?.(ev.nonce, ev.count ?? 3); }
    const asks = ev.kind === "needs" || ev.kind === "human" || ev.kind === "login"
      || (ev.kind === "step" && (ev.status === "paused" || ev.status === "login-needed"));
    if (asks && !activeRef.current) onAttentionRef.current?.(true);
    if (ev.kind === "step" && ev.lane) {
      setLanes((l) => ({ ...l, [ev.lane!]: { done: (l[ev.lane!]?.done ?? 0) + 1, last: ev.site ?? "", tone: ev.tone } }));
      if (ev.tone === "muted") return; // omitido / nada que hacer: sólo cuenta en la franja de carriles
    }
    if (ev.kind === "machine-ok") { setEvents((es) => es.filter((e) => e.kind !== "machine" && e.kind !== "overload")); return; }
    setEvents((es) => [{ ...ev, at: now }, ...es.filter((e) => e.key !== ev.key)].slice(0, MAX_EVENTS));
  };
  const onParallelRef = useRef(onParallel);
  onParallelRef.current = onParallel;
  const onAttentionRef = useRef(onAttention);
  onAttentionRef.current = onAttention;
  const pushRef = useRef(pushEvent);
  pushRef.current = pushEvent;
  const scanOutput = (chunk: string) => {
    const { lines, rest } = splitLines(lineRest.current, chunk);
    lineRest.current = rest;
    for (const l of lines) { const ev = parseEventLine(l); if (ev) pushRef.current(ev); }
  };
  const dismissEvent = (key: string) => setEvents((es) => es.filter((e) => e.key !== key));

  // Alimenta el detector de agente con lo que va a stdin (teclas de xterm + chips/composer).
  const track = (data: string) => {
    if (data.startsWith("\x1b")) return; // flechas / secuencias de escape: no son texto de la línea
    for (const ch of data) {
      if (ch === "\r" || ch === "\n") {
        const a = detectAgent(lineBuf.current);
        if (a) setAgent(a);
        lineBuf.current = "";
      } else if (ch === "\x7f" || ch === "\b") {
        lineBuf.current = lineBuf.current.slice(0, -1);
      } else if (ch === "\x03" || ch === "\x15") {
        lineBuf.current = ""; // Ctrl+C / Ctrl+U
      } else if (ch >= " ") {
        lineBuf.current += ch;
      }
    }
  };

  // Pinta un chunk de ESTA sesión en la terminal (y lo escanea para las tarjetas de evento).
  const paint = (term: Terminal, data: string) => { lastOut.current = Date.now(); term.write(data); scanOutput(data); };

  // Abre (o reabre) el shell del sistema en la raíz del proyecto → nueva sesión. Error → estado visible + toast.
  // `gone()` = la vista se desmontó mientras tanto (StrictMode / cerrar el chat): la sesión recién creada se cierra.
  // Reintento (prueba en vivo 2026-12-23): en dev, StrictMode monta cada chat DOS veces → dos PTY transitorias por chat
  // nuevo; con T1 + T2 + T3 abriéndose a la vez eran 5 aperturas contra el tope de 3 del core y T2/T3 fallaban. La
  // duplicada se cierra sola en milisegundos: si el core responde "máximo …", se reintenta (≤8 veces, 0,4–1,6 s).
  const openWithRetry = async (gone: () => boolean): Promise<number> => {
    for (let i = 0; ; i++) {
      try { return await invoke<number>("open_terminal"); }
      catch (err) {
        if (i >= 7 || gone() || !/máximo|max/i.test(String(err))) throw err;
        await new Promise((r) => setTimeout(r, 400 + i * 180));
      }
    }
  };
  const openTerminal = (term: Terminal, fit: FitAddon, gone: () => boolean = () => false) => {
    setSession("starting");
    return orphansClosed.then(() => openWithRetry(gone))
      .then((id) => {
        if (gone()) { invoke("close_terminal", { session: id }); return; }
        sid.current = id;
        for (const e of early.current.splice(0)) if (e.session === id) paint(term, e.data);
        setSession("alive");
        fit.fit();
        invoke("resize_pty", { session: id, rows: term.rows, cols: term.cols });
      })
      .catch((err) => {
        setSession("error");
        term.writeln(`\x1b[31m[error] ${translate(getLang(), "ch.term.error")}: ${err}\x1b[0m`);
        toast.show({ type: "danger", message: `${translate(getLang(), "ch.term.error")}: ${err}` });
      });
  };

  const writeBanner = (term: Terminal) => {
    const [r, g, b] = (cssVar("--accent").match(/[0-9a-f]{2}/gi) ?? ["ce", "81", "2d"]).map((x) => parseInt(x, 16));
    term.writeln(`\x1b[38;2;${r};${g};${b}m${translate(getLang(), "ch.banner1")}\x1b[0m`);
    term.writeln(translate(getLang(), "ch.banner2"));
    term.writeln(translate(getLang(), "ch.banner3"));
    term.writeln("");
  };

  const restartTerminal = () => {
    const term = termRef.current, fit = fitRef.current;
    if (!term || !fit) return;
    term.reset();
    setAgent(null);
    lineBuf.current = "";
    if (sid.current !== null) invoke("close_terminal", { session: sid.current });
    sid.current = null;
    writeBanner(term);
    openTerminal(term, fit).then(() => inputRef.current?.focus());
  };

  const onStartBrowser = async () => {
    setStartingBrowser(true);
    const cfg = await loadSettings();
    const s = await startBrowser(cfg.browser, cfg.browserPort);
    setStartingBrowser(false);
    if (s?.running) { browser.setStatus(s); toast.show({ type: "success", message: t("toast.browser.started") }); }
    else toast.show({ type: "danger", message: t("toast.browser.failed") });
  };

  // Engines lanzados por el core (run_engine) → contador en la barra. run_id 0 = aviso del core, no un run.
  useEffect(() => {
    // Rust EngineData/EngineExit son camelCase (`runId`) — leer `run_id` dejaba el contador siempre vacío (juez 2026-12-22).
    const unData = listen<{ runId: number; line?: string }>("engine://data", (e) => {
      const id = e.payload.runId;
      if (id) setEngines((s) => (s.has(id) ? s : new Set(s).add(id)));
      if (e.payload.line) { const ev = parseEventLine(e.payload.line); if (ev) pushRef.current(ev); }
    });
    const unExit = listen<{ runId: number }>("engine://exit", (e) => {
      setEngines((s) => { const n = new Set(s); n.delete(e.payload.runId); return n; });
    });
    return () => { unData.then((f) => f()); unExit.then((f) => f()); };
  }, []);

  // Apply-intent handoff from the Offers map (spec 04): prefill the composer with the Spanish prompt so
  // the user reviews and sends it to the supervisor. We never auto-send — "el click final es tuyo".
  useEffect(() => {
    if (!seed) return;
    setDraft(seed);
    inputRef.current?.focus();
    onSeedConsumed?.();
  }, [seed]);

  // Boot the terminal once. We open the *system shell* (no LLM preloaded) at the project root, so any
  // agent the user launches sees .claude/. The user types the CLI (`claude` / `gemini` / …) themselves.
  useEffect(() => {
    if (!hostRef.current) return;
    const term = new Terminal({
      fontFamily: monoFont(),
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      allowProposedApi: false,
      theme: xtermTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    // Las fuentes van empaquetadas (@fontsource) pero cargan async: al estar listas, re-aplicamos la familia
    // para que xterm re-mida las celdas con JetBrains Mono (si no, queda medido con el fallback).
    document.fonts?.ready.then(() => { term.options.fontFamily = monoFont(); fit.fit(); });

    let disposed = false;
    const un1 = listen<{ session: number; data: string }>("pty://data", (e) => {
      if (sid.current === null) { early.current.push(e.payload); return; }
      if (e.payload.session === sid.current) paint(term, e.payload.data);
    });
    const un2 = listen<{ session: number }>("pty://exit", (e) => {
      if (e.payload.session !== sid.current) return;
      setSession("ended");
      setAgent(null);
      term.write(`\r\n\x1b[33m[GARY] ${translate(getLang(), "ch.term.ended")}\x1b[0m\r\n`);
    });
    // La terminal es SÓLO SALIDA: se escribe únicamente desde el composer del chat (una sola entrada, sin
    // duplicidad). Bloqueamos el teclado y el pegado sobre xterm, pero NO usamos `disableStdin`: eso también
    // cortaría las respuestas automáticas de xterm a las consultas del CLI (cursor/DA), que siguen por onData.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && term.hasSelection()) {
        navigator.clipboard?.writeText(term.getSelection()).catch(() => {}); // copiar sigue funcionando
      }
      return false;
    });
    term.textarea?.addEventListener("paste", (e) => { e.preventDefault(); e.stopPropagation(); }, true);
    term.textarea?.setAttribute("aria-label", translate(getLang(), "ch.term.readonly"));
    term.textarea?.setAttribute("readonly", "");
    term.onData((d) => { if (sid.current !== null) invoke("write_stdin", { session: sid.current, data: d }); });

    // Re-encuadre por tamaño del CONTENEDOR (no sólo de la ventana): mostrar/ocultar la sidebar cambia el ancho
    // sin disparar window.resize. fit() por frame; el resize del PTY se agrupa (el shell no necesita 15 SIGWINCH).
    let raf = 0, ptyTimer = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!hostRef.current?.offsetWidth) return; // oculto (otra vista activa): xterm mediría 0
        fit.fit();
        clearTimeout(ptyTimer);
        ptyTimer = window.setTimeout(() => {
          if (sid.current !== null) invoke("resize_pty", { session: sid.current, rows: term.rows, cols: term.cols });
        }, 120);
      });
    });
    ro.observe(hostRef.current);

    // Welcome banner (guides the non-technical user). No agent is started automatically.
    writeBanner(term);

    // Open the real system shell at the project root. CWD "." → Rust resolves it to project root.
    openTerminal(term, fit, () => disposed);

    return () => {
      disposed = true;
      // Cerrar el chat (o el doble montaje de StrictMode en dev) termina SU shell y el agente que corría en él.
      if (sid.current !== null) { invoke("close_terminal", { session: sid.current }); sid.current = null; }
      ro.disconnect(); cancelAnimationFrame(raf); clearTimeout(ptyTimer);
      un1.then((f) => f()); un2.then((f) => f());
      term.dispose();
    };
  }, []);

  // Al reaparecer (volver a la pestaña Chat), la vista estuvo display:none y el xterm quedó medido en 0.
  // Reajustamos al frame siguiente y sincronizamos el tamaño del PTY, luego enfocamos. La sesión NUNCA se
  // desmontó, así que el agente que corría sigue vivo — sólo re-encuadramos.
  useEffect(() => {
    if (!active) return;
    onAttentionRef.current?.(false); // el usuario ya está mirando este chat
    const raf = requestAnimationFrame(() => {
      fitRef.current?.fit();
      const term = termRef.current;
      if (term && sid.current !== null) invoke("resize_pty", { session: sid.current, rows: term.rows, cols: term.cols });
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [active]);

  // Re-skin the terminal when the theme flips. Defer to the next frame so the parent has already flipped
  // `data-theme` on <html> (child effects run before parent effects) → xtermTheme() reads the NEW tokens,
  // not the stale ones; then force a full repaint so existing cells recolor.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    const raf = requestAnimationFrame(() => {
      term.options.theme = xtermTheme();
      term.refresh(0, term.rows - 1);
    });
    return () => cancelAnimationFrame(raf);
  }, [theme]);
  // Paleta nueva (Ajustes → Paleta de colores): los tokens cambian sin cambiar `theme` → mismo re-pintado.
  useEffect(() => {
    const repaint = () => requestAnimationFrame(() => {
      const term = termRef.current;
      if (!term) return;
      term.options.theme = xtermTheme();
      term.refresh(0, term.rows - 1);
    });
    window.addEventListener(PALETTE_EVENT, repaint);
    return () => window.removeEventListener(PALETTE_EVENT, repaint);
  }, []);

  // Vigila la salida mientras está ocupado → apaga "pensando" cuando el PTY se queda quieto.
  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      if (now - sentAt.current > 900 && now - lastOut.current > 1400) setBusy(false);
    }, 250);
    return () => clearInterval(id);
  }, [busy]);

  const markBusy = () => { sentAt.current = Date.now(); lastOut.current = Date.now(); setBusy(true); };
  const write = (data: string) => (sid.current === null ? Promise.resolve() : invoke("write_stdin", { session: sid.current, data }));

  // Envío desde el composer. El texto y el Enter van en escrituras separadas: los TUIs (ink) tratan un bloque
  // rápido "texto\r" como pegado y no lo envían. Multilínea → bracketed paste para que llegue como un todo.
  const send = (text: string, isSearch = false) => {
    setHome(false);
    // Título del chat en la barra lateral = lo primero que se le PIDE (no el comando que inicia el CLI).
    if (!titled.current && !detectAgent(text) && text.trim()) { titled.current = true; onTitle?.(text.trim().replace(/\s+/g, " ").slice(0, 80)); }
    if (isSearch) setPreflight(true); // arranca el preflight breve
    track(text + "\r");
    write(text.includes("\n") ? `\x1b[200~${text}\x1b[201~` : text);
    window.setTimeout(() => write("\r"), 30);
    markBusy();
    inputRef.current?.focus();
  };

  // Con el composer VACÍO, las teclas de navegación pasan a la terminal (menús de permisos del agente:
  // ↑/↓ + Enter, Esc para interrumpir, Tab/Shift+Tab del CLI). Respeta el modo "application cursor".
  const forwardKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (draft !== "") return false;
    const app = termRef.current?.modes.applicationCursorKeysMode;
    const arrows: Record<string, string> = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D" };
    let seq: string | null = null;
    if (arrows[e.key] && !e.shiftKey && !e.altKey && !e.ctrlKey) seq = (app ? "\x1bO" : "\x1b[") + arrows[e.key];
    else if (e.key === "Enter" && !e.shiftKey) seq = "\r";
    else if (e.key === "Escape") seq = "\x1b";
    else if (e.key === "Tab" && agentRef.current) seq = e.shiftKey ? "\x1b[Z" : "\t"; // sin agente, Tab = foco
    else if (e.ctrlKey && e.key.toLowerCase() === "c") seq = "\x03";
    else if (e.ctrlKey && e.key.toLowerCase() === "b" && agentRef.current) seq = "\x02"; // claude: a segundo plano
    if (seq === null) return false;
    e.preventDefault();
    write(seq);
    if (seq === "\r") markBusy();
    return true;
  };

  // Iniciar el agente = teclear su nombre en la terminal (igual que si el usuario lo escribiera) → detectAgent lo ve.
  const startAgent = (id: CliId = cli, prompt?: string | null) => {
    try { localStorage.setItem(LS_CLI, id); } catch { /* sin storage: sólo esta sesión */ }
    setCli(id);
    send(cliCommand(id, prompt ?? undefined));
  };

  // "+ Nueva búsqueda": en cuanto el shell está vivo, teclea el último CLI usado (una sola vez por chat).
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || session !== "alive" || agentRef.current) return;
    // deja que el shell pinte su prompt; la marca va DENTRO del timeout (StrictMode re-ejecuta el efecto en dev)
    const id = window.setTimeout(() => { autoStarted.current = true; startAgent(isCli(startCli) ? startCli : cli, initialPrompt); }, 250);
    return () => clearTimeout(id);
  }, [autoStart, session]);

  const onComposerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // IME (chino, etc.)
    if (!agentRef.current && session === "alive" && e.key === "Enter" && (e.ctrlKey || e.metaKey) && !draft.trim()) {
      e.preventDefault(); startAgent(); return;
    }
    if (forwardKey(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (draft.trim()) { send(draft); setDraft(""); }
    }
  };

  // Detener: Esc interrumpe al agente (claude/gemini); en el shell, Ctrl+C.
  const stop = () => { write(agentRef.current ? "\x1b" : "\x03"); inputRef.current?.focus(); };

  // Autoajuste del alto del composer (1–6 líneas).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 6 * 24 + 12)}px`;
  }, [draft, home]);

  const agentName = agent ? agent[0].toUpperCase() + agent.slice(1) : null;

  // Texto de cada tarjeta de evento (i18n). El detalle crudo del motor se muestra tal cual, en mono.
  const eventView = (ev: ChatEvent) => {
    const site = ev.site ?? "";
    switch (ev.kind) {
      case "step": {
        const key = ev.status === "ok" ? "ev.done" : ev.status === "paused" ? "ev.paused"
          : ev.status === "login-needed" ? "ev.login" : "ev.blocked";
        return { title: t(key).replace("{channel}", site), sub: `${t("ev.lane").replace("{lane}", (ev.lane ?? "").toUpperCase())} · ${ev.status}`,
                 action: ev.status === "ok" ? { label: t("ev.viewOffers"), run: () => onNavigate?.("offers") }
                   : ev.status === "login-needed" ? { label: t("ev.connections"), run: () => window.dispatchEvent(new Event(OPEN_CONNS_EVENT)) }
                   : undefined };
      }
      case "needs": return { title: t("ev.paused").replace("{channel}", site), sub: t("ev.needs.sub") };
      case "login": return { title: t("ev.login").replace("{channel}", site), sub: undefined,
                             action: { label: t("ev.connections"), run: () => window.dispatchEvent(new Event(OPEN_CONNS_EVENT)) } };
      case "human": return { title: t("ev.human"), sub: t("ev.human.sub") };
      case "machine": return { title: t("ev.machine"), sub: ev.detail };
      case "overload": return { title: t("ev.overload"), sub: ev.detail };
      case "tabs": return { title: t("ev.tabs"), sub: undefined };
      case "parallel": return { title: t("ev.parallel").replace("{n}", String(ev.count ?? 3)), sub: t("ev.parallel.sub") };
      case "goal": return { title: t("ev.goal"), sub: ev.detail, action: { label: t("ev.viewOffers"), run: () => onNavigate?.("offers") } };
      default: return { title: "", sub: undefined };
    }
  };
  const laneIds = (["a", "b", "c", "d", "m1", "m2"] as const).filter((l) => lanes[l]);

  // Sin agente, las sugerencias irían al shell pelado ("command not found"): en su lugar, el paso 1 = iniciar el agente.
  const cliLabel = CLIS.find((c) => c.id === cli)?.label ?? "Claude";
  const startRow = (
    <div className="agentstart" role="group" aria-label={t("ch.start.title")}>
      <span className="agentstart__step">{t("ch.start.title")}</span>
      <button type="button" className="btn btn--primary agentstart__go" onClick={() => startAgent()} disabled={session !== "alive"}
              aria-keyshortcuts="Control+Enter">
        <TerminalIcon width={15} height={15} aria-hidden />
        <span>{t("ch.start.btn").replace("{agent}", cliLabel)}</span>
        <kbd className="kbd agentstart__kbd">Ctrl ↵</kbd>
      </button>
      <span className="agentstart__or">{t("ch.start.or")}</span>
      {CLIS.filter((c) => c.id !== cli).map((c) => (
        <button key={c.id} type="button" className="agentstart__alt" onClick={() => startAgent(c.id)} disabled={session !== "alive"}>
          {c.label}
        </button>
      ))}
    </div>
  );
  const quickChips = agent ? (
    <div className="composer__quick">
      {QUICK.map((q) => (
        <button key={q.key} className="chip" onClick={() => send(t(q.prompt ?? q.key), q.search)}>{t(q.key)}</button>
      ))}
    </div>
  ) : startRow;

  const composer = (
    <div className="composer">
      {!home && !busy && quickChips}
      <form
        className="composer__card"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) { send(draft); setDraft(""); }
        }}
      >
        <textarea
          ref={inputRef} name="msg" value={draft} rows={home ? 2 : 1}
          onChange={(e) => setDraft(e.target.value)} onKeyDown={onComposerKey}
          placeholder={!agent ? t("ch.start.placeholder").replace("{agent}", cliLabel) : home ? t("ch.home.placeholder") : t("ch.placeholder")}
          autoComplete="off" spellCheck={false}
          aria-label={t("ch.placeholder")} aria-describedby="composer-hint"
        />
        <div className="composer__bar">
          {busy ? (
            <span className="composer__busy" role="status" aria-live="polite">
              <span className="thinking" aria-hidden><span /><span /><span /></span>
              <span className="composer__busytext">
                {agentName ? t("ch.thinking").replace("{agent}", agentName) : t("ch.running")}
              </span>
            </span>
          ) : (
            <span className="composer__agent" title={t("ch.status.agent")}>
              <TerminalIcon width={14} height={14} aria-hidden />
              {t("ch.status.agent")}: {agentName ?? t("ch.agent.none")}
            </span>
          )}
          {busy && (
            <button type="button" className="composer__stop" onClick={stop}>
              <X width={12} height={12} aria-hidden /> {t("ch.stop")} <kbd className="kbd">Esc</kbd>
            </button>
          )}
          <button type="submit" className="composer__send" aria-label={t("ch.send")} disabled={!draft.trim()}>
            <Send width={16} height={16} />
          </button>
        </div>
      </form>
      {!home && <p className="composer__hint" id="composer-hint">{t("ch.composer.hint")}</p>}
    </div>
  );

  return (
    <div className={`chat ${home ? "chat--home" : ""}`}>
      <header className="chathead">
        {!home && <span className="chathead__title">{t("nav.chat")}</span>}
        <div className="chatstatus" role="status" aria-label={t("ch.status.label")}>
          <span className="chatstatus__item" title={t("ch.status.terminal")}>
            <TerminalIcon width={14} height={14} aria-hidden />
            <StatusDot status={session === "alive" ? "success" : session === "starting" ? "warning" : "danger"}
                       pulse={session === "starting"} />
            <span className="chatstatus__text">{t(`ch.session.${session}`)}</span>
            {(session === "ended" || session === "error") && (
              <button className="chatstatus__action" onClick={restartTerminal}>
                <RotateCcw width={12} height={12} aria-hidden /> {t("ch.term.restart")}
              </button>
            )}
          </span>
          {browser.known && (
            <span className="chatstatus__item" title={t("ch.status.browser")}>
              <Globe width={14} height={14} aria-hidden />
              <StatusDot status={browser.status.running ? "success" : "danger"} />
              <span className="chatstatus__text">
                {browser.status.running ? t("ch.browser.on") : t("ch.browser.off")}
                <span className="chatstatus__port">:{browser.status.port}</span>
              </span>
              {!browser.status.running && (
                <button className="chatstatus__action" onClick={onStartBrowser} disabled={startingBrowser}>
                  {t("ch.browser.start")}
                </button>
              )}
            </span>
          )}
          {engines.size > 0 && (
            <span className="chatstatus__item" title={t("ch.status.engines")}>
              <Cpu width={14} height={14} aria-hidden />
              <StatusDot status="info" pulse />
              <span className="chatstatus__text">{t("ch.engines.running").replace("{n}", String(engines.size))}</span>
            </span>
          )}
        </div>
      </header>

      <div className="chat__body">
        <div className="chat__main">
          {home && (
            <div className="chat__hello">
              <img className="chat__mark" src={ISOTIPO_SRC} alt="" draggable={false} />
              <h1 className="chat__greeting">{t(greetingKey())}</h1>
            </div>
          )}

          {/* Clic en la terminal → el foco va al composer (salvo que el usuario esté seleccionando para copiar).
              En el inicio la terminal sigue montada y viva (el shell ya corre), sólo oculta. */}
          <div className="chat__term" aria-hidden={home || undefined}
               onMouseUp={() => { if (!termRef.current?.hasSelection()) inputRef.current?.focus(); }}>
            <div ref={hostRef} className="chat__xterm" />
            {preflight && <FilterPreflight onDone={() => setPreflight(false)} />}
          </div>

          {!home && (events.length > 0 || laneIds.length > 0) && (
            <div className="chatevents" aria-live="polite">
              {events.map((ev) => {
                const v = eventView(ev);
                return (
                  <div key={ev.key} className={`evcard evcard--${ev.tone}`}>
                    <span className="evcard__icon" aria-hidden>
                      {ev.tone === "success" ? <Check width={14} height={14} />
                        : ev.tone === "danger" ? <AlertTriangle width={14} height={14} /> : <Info width={14} height={14} />}
                    </span>
                    <div className="evcard__text">
                      <span className="evcard__title">{v.title}</span>
                      {v.sub && <span className="evcard__sub">{v.sub}</span>}
                    </div>
                    {v.action && <button className="btn btn--sm btn--secondary" onClick={v.action.run}>{v.action.label}</button>}
                    <button className="evcard__x" onClick={() => dismissEvent(ev.key)} aria-label={t("ev.dismiss")}>
                      <X width={13} height={13} />
                    </button>
                  </div>
                );
              })}
              {laneIds.length > 0 && (
                <div className="lanes" aria-label={t("ev.lanes")}>
                  {laneIds.map((l) => (
                    <span key={l} className={`lanes__item lanes__item--${lanes[l].tone}`}>
                      <span className="lanes__name">{t("ev.lane").replace("{lane}", l.toUpperCase())}</span>
                      <span className="lanes__last">{lanes[l].last}</span>
                      <span className="lanes__count">{t("ev.steps").replace("{n}", String(lanes[l].done))}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {composer}

          {home && (
            <div className="chat__homefoot">
              {quickChips}
              <p className="chat__homehint" id="composer-hint">
                {t(agent ? "ch.home.hint" : "ch.start.after")}{" "}
                <button type="button" className="chat__showterm" onClick={() => { setHome(false); inputRef.current?.focus(); }}>
                  {t("ch.home.showTerm")}
                </button>
              </p>
            </div>
          )}
          {/* Recordatorio (owner 2026-12-23): solo se mapea lo que tiene sesión iniciada → conectar según el alcance deseado */}
          {home && (
            <p className="chat__conntip">
              {t("ch.home.conntip")}{" "}
              <button type="button" className="chat__showterm" onClick={() => window.dispatchEvent(new Event(OPEN_CONNS_EVENT))}>
                {t("ch.home.conntip.open")}
              </button>
            </p>
          )}
          {home && <p className="chat__guard">{t("ch.guard")}</p>}
          {/* Flecha hacia el botón Conexiones de la barra lateral (owner 2026-12-23): dónde conectar lo que quieres mapear */}
          {home && sidebarUi.available && sidebarUi.open && (
            <button type="button" className="chat__connarrow" onClick={() => window.dispatchEvent(new Event(OPEN_CONNS_EVENT))}
                    aria-label={t("ch.home.conntip.open")}>
              <svg width="64" height="28" viewBox="0 0 64 28" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M60 4C42 4 24 9 8 22" /><path d="M8 22l10-1M8 22l3-9" />
              </svg>
              <span>{t("ch.home.conntip.open")}</span>
            </button>
          )}
        </div>

        {offer && (
          <OfferDrawer offer={offer} onClose={() => onCloseOffer?.()}
                       onPrepare={(o) => onOfferAction?.("apply", o)}
                       onPrepareInterview={(o) => onOfferAction?.("interview", o)}
                       onStatus={(o, st) => onOfferStatus?.(o, st)}
                       onOpen={(path) => invoke("open_path", { path }).catch((e) => toast.show({ type: "danger", message: `${t("toast.open.failed")}: ${e}` }))} />
        )}
      </div>
    </div>
  );
}
