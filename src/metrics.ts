// GARY 🐾 — metrics bridge. Reads the hunt log (data/metrics.md) via the Rust `read_metrics` command
// (spec 07, NOT built yet). Mirrors the settings.ts pattern: tryInvoke swallows the error when the
// command isn't registered / we're not under Tauri. GARY arranca DE 0: sin datos reales la vista queda
// vacía (empty state) — no inventamos hunts. Los datos los genera el terminal al correr búsquedas.
//
// Cada hunt registra el MODELO LLM que lo corrió y los TOKENS gastados en esa sesión, para analizar
// el filtrado (métricas actuales vs viejas, coste por hunt, comparativa por website).
import { invoke } from "@tauri-apps/api/core";

// Fixed set of sources/websites (same order as data/metrics.md). "ATS" = jobs conseguidos por el scanner
// zero-token (engines/scan.mjs) en tableros ATS de empresas; "Bolsas" = las bolsas de empleo que lee ese mismo scanner
// (SimplyHired, Jooble, elempleo, tableros remotos…), separadas de los ATS desde 2026-12-17. "Web" = ofertas
// en páginas de empresa halladas por la búsqueda web del propio LM del usuario, EN la sesión (source-web). "Web local" =
// postulaciones espontáneas por correo a empresas locales del área del usuario (source-web-local, 2026-12-21).
export type Source = "LinkedIn" | "Gmail" | "Indeed" | "GetOnBoard" | "Himalayas" | "Computrabajo" | "Dice" | "Hireline" | "Glassdoor" | "Dover" | "ATS" | "Bolsas" | "Web" | "Web local";

export const SOURCES: Source[] = ["LinkedIn", "Gmail", "Indeed", "GetOnBoard", "Himalayas", "Computrabajo", "Dice", "Hireline", "Glassdoor", "Dover", "ATS", "Bolsas", "Web", "Web local"];

// Columnas de métricas SEPARADAS por canal: las fijas (SOURCES) primero y, después, CUALQUIER otra clave `Nombre:N`
// que traiga una fila (Torre, Wellfound, OCC, InfoJobs, SEEK… — cada conexión nueva es su propia columna, nunca
// se suma a otra). Orden estable: el de primera aparición en el log.
export type Channel = Source | (string & {});

// One hunt = one búsqueda/filtrado.
export type Hunt = {
  date: string;                     // ISO-8601 local, ej. "2026-07-02T11:05"
  model: string;                    // modelo LLM que corrió el hunt (ej. "claude-opus-4-8")
  tokens: number;                   // tokens gastados en esa sesión
  total: number;                    // jobs encontrados
  real: number;                     // jobs reales para el perfil (survivors)
  bySource: Record<string, number>; // jobs reales por canal (fijos + extras; suma == real)
};

export type MetricsData = { hunts: Hunt[] };

async function tryInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  try { return await invoke<T>(cmd, args); }
  catch { return undefined; } // command not registered yet, or not running under Tauri
}

export async function loadMetrics(): Promise<MetricsData> {
  const fromRust = await tryInvoke<MetricsData>("read_metrics");
  if (fromRust && fromRust.hunts?.length) return fromRust;
  return { hunts: [] }; // sin backend/datos → vacío (GARY arranca de 0)
}

// ---------- Helpers de agregación (para overview + chart) ----------

// Canales de un conjunto de hunts: los fijos + los extra vistos en los datos (orden estable).
export function sourcesOf(d: MetricsData): Channel[] {
  const out: Channel[] = [...SOURCES];
  for (const h of d.hunts) for (const k of Object.keys(h.bySource ?? {})) if (!out.includes(k)) out.push(k);
  return out;
}

// Total de consultas hechas.
export const totalQueries = (d: MetricsData): number => d.hunts.length;

// Jobs encontrados (suma de total).
export const totalFound = (d: MetricsData): number => d.hunts.reduce((a, h) => a + h.total, 0);

// Jobs reales (suma de real).
export const totalReal = (d: MetricsData): number => d.hunts.reduce((a, h) => a + h.real, 0);

// Tokens gastados (suma sobre todos los hunts).
export const totalTokens = (d: MetricsData): number => d.hunts.reduce((a, h) => a + h.tokens, 0);

// Jobs reales por canal, sumados sobre todos los hunts (para el JobsBySourceChart). Incluye los canales extra.
export const realBySource = (d: MetricsData, sources: Channel[] = sourcesOf(d)): Record<string, number> => {
  const acc: Record<string, number> = Object.fromEntries(sources.map((s) => [s, 0]));
  for (const h of d.hunts) for (const s of sources) acc[s] += h.bySource?.[s] ?? 0;
  return acc;
};

// Fuentes activas = nº de canales con >0 jobs reales acumulados.
export const activeSources = (d: MetricsData): number => {
  const by = realBySource(d);
  return Object.values(by).filter((v) => v > 0).length;
};

// Invariantes de data/metrics.md: suma por canal (TODAS las claves) == real, real <= total.
export const sourceSum = (h: Hunt): number => Object.values(h.bySource ?? {}).reduce((a, v) => a + (Number(v) || 0), 0);
export const huntIsConsistent = (h: Hunt): boolean => sourceSum(h) === h.real && h.real <= h.total;

// Actual vs anteriores: la consulta actual es la ÚLTIMA fila del log (data/metrics.md agrega al final);
// las anteriores son todas las demás. Se muestran por separado para no mezclar la sesión en curso con el histórico.
export const splitHunts = (d: MetricsData): { current: MetricsData; previous: MetricsData } => ({
  current: { hunts: d.hunts.slice(-1) },
  previous: { hunts: d.hunts.slice(0, -1) },
});

// ---------- Rendimiento del hunt (Rust `read_hunt_runs` ← output/hunt/state-*.json + advice-*.json) ----------
export type StepStatus = "ok" | "blocked" | "login-needed" | "advisor-skip" | "goal-skip" | "nothing-to-do" | "error" | "paused" | "budget"
  | "running" | "waiting" | "site-busy" | "over-budget" | "overload" | (string & {});
export type HuntStep = { id: string; channel: string; status: StepStatus; minutes: number; startedAt: string; endedAt: string; exit: number | null; why?: string };
export type LaneRun = { date: string; lane: string; steps: HuntStep[] };
export type Advice = { date: string; confirmed: boolean; channels: Record<string, { verdict: string; why: string; every?: number | null; due?: boolean }> };
export type HuntRunsData = { runs: LaneRun[]; advice: Advice[] };
export type HuntDay = { date: string; lanes: { lane: string; wall: number; busy: number; steps: HuntStep[] }[]; duration: number; advice?: Advice };

// Objetivo del dueño (2026-12-17): una cacería completa en 2–2.5 h.
export const TARGET_MINUTES: [number, number] = [120, 150];

const underTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export type Loaded<T> = { ok: true; data: T } | { ok: false; error: string };
async function load<T>(cmd: string, empty: T, args?: Record<string, unknown>): Promise<Loaded<T>> {
  if (!underTauri()) return { ok: true, data: empty };   // vite sin Tauri → vacío, nunca un error falso
  try { return { ok: true, data: await invoke<T>(cmd, args) }; }
  catch (e) { return { ok: false, error: String(e) }; }
}
export const loadHuntRuns = () => load<HuntRunsData>("read_hunt_runs", { runs: [], advice: [] });

// Duración en reloj de un carril = último fin − primer inicio (los pasos corren en serie, con esperas); sin
// marcas de tiempo → suma de minutos. La duración del DÍA = el carril más largo (a y b corren en paralelo).
export function laneMinutes(steps: HuntStep[]): { wall: number; busy: number } {
  const busy = steps.reduce((a, s) => a + (s.minutes || 0), 0);
  const starts = steps.map((s) => Date.parse(s.startedAt)).filter(Number.isFinite);
  const ends = steps.map((s) => Date.parse(s.endedAt)).filter(Number.isFinite);
  const wall = starts.length && ends.length ? Math.max(0, (Math.max(...ends) - Math.min(...starts)) / 60000) : busy;
  return { wall, busy };
}
export function huntDays(d: HuntRunsData): HuntDay[] {
  const by = new Map<string, HuntDay>();
  for (const r of d.runs) {
    const day = by.get(r.date) ?? { date: r.date, lanes: [], duration: 0 };
    day.lanes.push({ lane: r.lane, steps: r.steps, ...laneMinutes(r.steps) });
    day.lanes.sort((a, b) => a.lane.localeCompare(b.lane));
    day.duration = Math.max(...day.lanes.map((l) => l.wall));
    by.set(r.date, day);
  }
  for (const a of d.advice) { const day = by.get(a.date); if (day) day.advice = a; }
  return [...by.values()].sort((a, b) => b.date.localeCompare(a.date)); // la más reciente primero
}

// ---------- Informes semanales (Rust `list_reports` / `read_report` ← reports/hunt-YYYY-Www.md) ----------
export type ReportInfo = { name: string; week: string; modified: number };
export const listReports = () => load<ReportInfo[]>("list_reports", []);
export const readReport = (name: string) => load<string>("read_report", "", { name });
