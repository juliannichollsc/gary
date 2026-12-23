// GARY 🐾 — tarjetas de evento del chat (rediseño 2026-12-22). Lee las líneas-marcador que los motores YA imprimen
// (`✔ HUNT-STEP-DONE {json}`, `⏸ <SITE>-NEEDS-ANSWERS`, `⏸ <SITE>-LOGIN-NEEDED`, `NEEDS_HUMAN`, `GARY-MACHINE …`)
// en la salida del PTY y de run_engine, y las convierte en avisos legibles sobre la terminal. Sólo INFORMA: el
// agente LM sigue reaccionando a esas líneas como dicen las reglas; la UI no responde ni reanuda nada por sí sola.
// Estricto a propósito: el marcador debe ABRIR la línea (tras el margen del TUI), así un doc o skill que el agente
// muestre en pantalla y que mencione `⏸ <SITE>-NEEDS-ANSWERS` no dispara una tarjeta falsa.

export type ChatEventKind = "step" | "needs" | "human" | "login" | "machine" | "overload" | "tabs" | "machine-ok" | "parallel" | "goal";
export type ChatEventTone = "success" | "warning" | "danger" | "muted";

export interface ChatEvent {
  key: string;        // identidad para deduplicar (el TUI redibuja la misma línea varias veces)
  kind: ChatEventKind;
  tone: ChatEventTone;
  site?: string;      // canal / sitio (LinkedIn, Indeed…)
  lane?: string;      // carril del hunt-runner (a · b · c · d = postulación · m1/m2 = Más conexiones por región)
  status?: string;    // status del paso (ok, paused, login-needed, blocked…)
  detail?: string;    // texto breve tras el marcador (sin JSON)
  nonce?: string;     // reparto en paralelo: id de la sesión que la app reclama (hunt-parallel --claim)
  count?: number;     // reparto en paralelo: terminales pedidas
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;
// Margen que los TUIs anteponen a la salida de una herramienta (Claude Code: "  ⎿  ", cajas "│ ").
const GUTTER = /^[\s│┃|⎿>•·]*/;

export const stripAnsi = (s: string) => s.replace(ANSI, "");

const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const siteName = (token: string) => token.split("-").map(cap).join(" ");
const field = (json: string, name: string) => new RegExp(`"${name}"\\s*:\\s*"([^"]{1,80})"`).exec(json)?.[1];

const STEP_TONE: Record<string, ChatEventTone> = {
  ok: "success", "advisor-skip": "muted", "nothing-to-do": "muted", budget: "muted",
  paused: "warning", "login-needed": "warning", "site-busy": "muted", "over-budget": "muted",
  blocked: "danger", overload: "danger", error: "danger", "goal-skip": "muted",
};

export function parseEventLine(raw: string): ChatEvent | null {
  const line = stripAnsi(raw).replace(GUTTER, "").trimEnd();
  if (!line) return null;

  // ✔ HUNT-STEP-DONE {"lane":"a","id":"linkedin","channel":"LinkedIn","status":"ok",…}
  let m = /^✔\s*HUNT-STEP-DONE\s+(\{.*)$/.exec(line);
  if (m) {
    const lane = field(m[1], "lane"), id = field(m[1], "id"), site = field(m[1], "channel"), status = field(m[1], "status");
    if (!lane || !site || !status || !/^([a-d]|m[12])$/.test(lane)) return null; // el texto de un doc ("{json}") no cuenta
    return { key: `step:${lane}:${id ?? site}:${status}`, kind: "step", tone: STEP_TONE[status] ?? "danger", site, lane, status };
  }
  // ⇶ GARY-PARALLEL {"nonce":"<16 hex>","terminals":3,"row":"…"} — T1 pide repartir la búsqueda (engines/hunt-parallel.mjs).
  // La tarjeta sólo dispara el CLAIM: la app valida el nonce contra el archivo de sesión que sólo ese motor escribe.
  m = /^⇶\s*GARY-PARALLEL\s+(\{.*)$/.exec(line);
  if (m) {
    const nonce = field(m[1], "nonce"), n = /"terminals"\s*:\s*([23])\b/.exec(m[1])?.[1];
    if (!nonce || !/^[a-f0-9]{16}$/.test(nonce) || !n) return null;
    return { key: `parallel:${nonce}`, kind: "parallel", tone: "success", nonce, count: +n };
  }
  if (/^🎯\s*HUNT-GOAL-REACHED\b/.test(line)) return { key: "goal", kind: "goal", tone: "success", detail: line.replace(/^🎯\s*HUNT-GOAL-REACHED\s*/, "").slice(0, 160) };
  m = /^⏸\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)-NEEDS-ANSWERS\b\s*(.*)$/.exec(line);
  if (m) return { key: `needs:${m[1]}`, kind: "needs", tone: "warning", site: siteName(m[1]), detail: m[2].slice(0, 160) };
  m = /^⏸\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)-LOGIN-NEEDED\b/.exec(line);
  if (m) return { key: `login:${m[1]}`, kind: "login", tone: "warning", site: siteName(m[1]) };
  if (/^⏸.*\bNEEDS_HUMAN\b/.test(line) || /"status"\s*:\s*"NEEDS_HUMAN"/.test(line)) {
    return { key: "human", kind: "human", tone: "warning" };
  }
  if (/^⛔\s*GARY-MACHINE(-OVERLOAD)?\b/.test(line)) return { key: "overload", kind: "overload", tone: "danger", detail: line.replace(/^⛔\s*/, "").slice(0, 200) };
  if (/^⚠\s*GARY-MACHINE tabs\b/.test(line)) return { key: "tabs", kind: "tabs", tone: "warning" };
  if (/^⚠\s*GARY-MACHINE (high|critical)\b/.test(line)) return { key: "machine", kind: "machine", tone: "warning", detail: line.replace(/^⚠\s*/, "").slice(0, 200) };
  if (/^✓\s*GARY-MACHINE ok\b/.test(line)) return { key: "machine-ok", kind: "machine-ok", tone: "success" };
  return null;
}

// Parte un flujo de chunks del PTY en líneas completas (\r o \n). Devuelve las líneas listas y conserva el resto.
export function splitLines(buf: string, chunk: string): { lines: string[]; rest: string } {
  const parts = (buf + chunk).split(/\r\n|\r|\n/);
  const rest = parts.pop() ?? "";
  return { lines: parts, rest: rest.length > 4000 ? rest.slice(-4000) : rest };
}
