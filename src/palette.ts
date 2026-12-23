// GARY 🐾 — paletas de color (owner request 2026-12-23). Ajustes → "Paleta de colores": la elegida recolorea TODO GARY,
// con una variante OSCURA y otra CLARA (el botón de tema de siempre elige cuál) y se recuerda entre sesiones. "GARY"
// (piedra + ámbar, src/styles/tokens.css) es la de siempre y la por defecto: sin atributo, sin reglas extra.
// Cada paleta da unas pocas SEMILLAS por modo; el resto de tokens se DERIVA con mínimos de contraste garantizados
// (texto secundario y apagado ≥4.6:1 sobre el fondo, ámbar-como-texto ≥4.6:1, tinta sobre el acento la de más
// contraste) — así ninguna paleta rompe la accesibilidad de la UI. Las reglas van en un <style> propio con selectores
// :root[data-palette=…] más específicos que tokens.css; el cambio de tema sigue siendo CSS puro.
import { getLang, type Lang } from "./i18n";

type Mode = { base: string; tint: string; text: string; accent: string };   // dark: base = el más oscuro · light: base = el más claro
export type Palette = { id: string; name: Record<Lang, string>; swatch: string[]; dark?: Mode; light?: Mode };

// ── color math (sRGB) ────────────────────────────────────────────────────────────────────────────────────────────
const rgb = (h: string) => { const n = parseInt(h.replace("#", ""), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hex = (c: number[]) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
const rgba = (h: string, a: number) => `rgba(${rgb(h).join(", ")}, ${a})`;
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// Acerca `c` a `toward` hasta lograr `ratio` contra `bg` (la tinta conserva el matiz mientras se pueda).
// `bg` puede ser una lista: el mínimo se cumple contra TODAS (fondo, tarjetas, superficies elevadas).
const ensure = (c: string, bg: string | string[], ratio: number, toward: string) => {
  const bgs = Array.isArray(bg) ? bg : [bg];
  for (let t = 0; t <= 1.0001; t += 0.02) { const v = mix(c, toward, t); if (bgs.every((b) => contrast(v, b) >= ratio)) return v; }
  return toward;
};
const ink = (accent: string) => (contrast(accent, "#141413") >= contrast(accent, "#ffffff") ? "#141413" : "#ffffff");
// El relleno del acento se corrige un poco si ninguna tinta llega a 4.5:1 sobre él (p. ej. un naranja medio).
const fillable = (a: string) => {
  const k = ink(a);
  for (let t = 0; t <= 0.5; t += 0.02) { const v = mix(a, k === "#ffffff" ? "#000000" : "#ffffff", t); if (contrast(v, ink(v)) >= 4.5) return v; }
  return a;
};
const chevron = (c: string) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23${c.slice(1)}' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`;

// Semillas → todos los tokens de color que usa la UI (mismos nombres que tokens.css).
export function tokensFor(m: Mode, dark: boolean): Record<string, string> {
  const { base: D, tint: T } = m;
  const A = fillable(m.accent);
  const bg = dark ? mix(D, T, 0.28) : mix(D, "#ffffff", 0.45);
  const text = dark ? ensure(m.text, bg, 12, "#ffffff") : ensure(m.text, bg, 12, "#000000");
  const surface = dark ? mix(D, T, 0.4) : mix(D, "#ffffff", 0.85);
  const surface2 = dark ? mix(D, T, 0.5) : mix(D, "#ffffff", 0.25);
  const surface3 = dark ? mix(D, T, 0.64) : mix(D, T, 0.3);
  const surfaces = [bg, surface, surface2];
  const muted = ensure(mix(text, bg, 0.45), surfaces, 4.6, text);
  const border = ensure(dark ? mix(D, T, 0.58) : mix(D, T, 0.4), bg, dark ? 1.3 : 1.22, text);
  const t: Record<string, string> = {
    "--bg": bg,
    "--sidebar-bg": dark ? mix(D, T, 0.14) : mix(D, "#ffffff", 0.12),
    "--surface": surface,
    "--surface-2": surface2,
    "--surface-3": surface3,
    "--composer-bg": dark ? surface2 : surface,
    "--nav-active": dark ? surface2 : mix(D, T, 0.35),
    "--border": border,
    "--border-strong": ensure(dark ? mix(D, T, 0.9) : mix(D, T, 0.75), bg, dark ? 1.7 : 1.5, text),
    "--text": text,
    "--text-secondary": ensure(mix(text, bg, 0.22), surfaces, 7, text),
    "--text-muted": muted,
    "--accent": A,
    "--accent-hover": dark ? mix(A, "#ffffff", 0.18) : mix(A, "#000000", 0.12),
    "--accent-pressed": dark ? mix(A, "#000000", 0.15) : mix(A, "#000000", 0.25),
    "--accent-soft": rgba(A, dark ? 0.16 : 0.13),
    "--accent-on": ink(A),
    "--text-on-accent": ink(A),
    "--accent-text": ensure(A, surfaces, 4.6, text),
    "--info": dark ? mix(text, T, 0.35) : mix(text, T, 0.25),
    "--info-soft": rgba(dark ? mix(text, T, 0.35) : mix(text, T, 0.25), dark ? 0.16 : 0.1),
    "--scrim": rgba(dark ? D : mix(D, "#000000", 0.85), dark ? 0.62 : 0.32),
    "--term-black": dark ? surface2 : text,
    "--term-bright-black": muted,
    "--term-white": ensure(mix(text, bg, 0.22), surfaces, 7, text),
    "--term-bright-white": text,
    "--select-chevron": chevron(muted),
  };
  return t;
}

const N = (es: string, en: string, pt: string, de: string, zh: string): Record<Lang, string> => ({ es, en, pt, de, zh });
// Las 12 propuestas del dueño (imágenes 2026-12-23), en pares oscuro/claro + la de siempre.
export const PALETTES: Palette[] = [
  { id: "gary", name: N("GARY (por defecto)", "GARY (default)", "GARY (padrão)", "GARY (Standard)", "GARY（默认）"),
    swatch: ["#1f1e1d", "#262624", "#3a3936", "#c2c0b6", "#faf9f5", "#ce812d"] },
  { id: "oceano", name: N("Océano y cobre", "Ocean & copper", "Oceano e cobre", "Ozean & Kupfer", "海洋与铜"),
    swatch: ["#0A0F14", "#0F3D3E", "#2E6F73", "#7FB3B8", "#EADCC8", "#C6601F"],
    dark: { base: "#0A0F14", tint: "#0F3D3E", text: "#EADCC8", accent: "#C6601F" },
    light: { base: "#F4ECE1", tint: "#7FB3B8", text: "#0A0F14", accent: "#C6601F" } },
  { id: "atardecer", name: N("Atardecer naval", "Navy sunset", "Pôr do sol naval", "Marine-Abendrot", "海军日落"),
    swatch: ["#151E2F", "#242F49", "#384358", "#FFA586", "#B51A2B", "#541A2E"],
    dark: { base: "#151E2F", tint: "#384358", text: "#FFE9DF", accent: "#FFA586" },
    light: { base: "#FFF1EB", tint: "#FFA586", text: "#151E2F", accent: "#B51A2B" } },
  { id: "uva", name: N("Uva", "Grape", "Uva", "Traube", "葡萄"),
    swatch: ["#190019", "#2B124C", "#522B5B", "#854F6C", "#DFB6B2", "#FBE4D8"],
    dark: { base: "#190019", tint: "#2B124C", text: "#FBE4D8", accent: "#DFB6B2" },
    light: { base: "#FBE4D8", tint: "#DFB6B2", text: "#190019", accent: "#854F6C" } },
  { id: "rosa-ceniza", name: N("Rosa ceniza", "Ash rose", "Rosa cinza", "Aschrose", "灰玫瑰"),
    swatch: ["#4A3B48", "#6E5767", "#957A86", "#B8979B", "#D9BDB4", "#F4EAE4"],
    dark: { base: "#2A2128", tint: "#4A3B48", text: "#F4EAE4", accent: "#D9A9A0" },
    light: { base: "#F4EAE4", tint: "#D9BDB4", text: "#2A2128", accent: "#8E6273" } },
  { id: "medianoche", name: N("Medianoche", "Midnight", "Meia-noite", "Mitternacht", "午夜"),
    swatch: ["#111522", "#1E263B", "#303D59", "#536684", "#98A9C4", "#DCE3EF"],
    dark: { base: "#111522", tint: "#303D59", text: "#DCE3EF", accent: "#98A9C4" },
    light: { base: "#DCE3EF", tint: "#98A9C4", text: "#111522", accent: "#303D59" } },
  { id: "salvia", name: N("Salvia", "Sage", "Sálvia", "Salbei", "鼠尾草"),
    swatch: ["#2F5A55", "#4D7A73", "#6F9B90", "#9EC2B3", "#CFD8C4", "#E8DDCF", "#FAF6F0"],
    dark: { base: "#132422", tint: "#2F5A55", text: "#FAF6F0", accent: "#9EC2B3" },
    light: { base: "#F4EFE6", tint: "#CFD8C4", text: "#1F3B37", accent: "#4D7A73" } },
  { id: "ciruela", name: N("Ciruela nocturna", "Night plum", "Ameixa noturna", "Nachtpflaume", "夜李"),
    swatch: ["#00030E", "#0B0E1A", "#2C1B2F", "#5E3A5C", "#B47A9A", "#F3E9EC"],
    dark: { base: "#0B0E1A", tint: "#2C1B2F", text: "#F3E9EC", accent: "#B47A9A" },
    light: { base: "#F3E9EC", tint: "#B47A9A", text: "#0B0E1A", accent: "#5E3A5C" } },
  { id: "coral", name: N("Coral", "Coral", "Coral", "Koralle", "珊瑚"),
    swatch: ["#FFBB94", "#FB9590", "#DC586D", "#A33757", "#852E4E", "#4C1D3D"],
    dark: { base: "#1E0B19", tint: "#4C1D3D", text: "#FFE8DA", accent: "#FB9590" },
    light: { base: "#FFF3EC", tint: "#FFBB94", text: "#4C1D3D", accent: "#A33757" } },
  { id: "clasico", name: N("Clásico ámbar", "Classic amber", "Âmbar clássico", "Klassisch Bernstein", "经典琥珀"),
    swatch: ["#FFFFFF", "#E5E5E5", "#FCA311", "#14213D", "#000000"],
    dark: { base: "#05080F", tint: "#14213D", text: "#FFFFFF", accent: "#FCA311" },
    light: { base: "#F4F4F4", tint: "#E5E5E5", text: "#14213D", accent: "#FCA311" } },
  { id: "girasol", name: N("Girasol", "Sunflower", "Girassol", "Sonnenblume", "向日葵"),
    swatch: ["#D6D6D6", "#FFEE32", "#FFD100", "#202020", "#333533"],
    dark: { base: "#171717", tint: "#333533", text: "#F4F4F0", accent: "#FFD100" },
    light: { base: "#F2F2F0", tint: "#D6D6D6", text: "#202020", accent: "#FFD100" } },
  { id: "miel", name: N("Miel", "Honey", "Mel", "Honig", "蜂蜜"),
    swatch: ["#1A141A", "#423738", "#8E5915", "#D3AF85", "#F4B315", "#E59312"],
    dark: { base: "#1A141A", tint: "#423738", text: "#FBF1E3", accent: "#F4B315" },
    light: { base: "#FBF3E8", tint: "#D3AF85", text: "#1A141A", accent: "#E59312" } },
  { id: "holst", name: N("Holst", "Holst", "Holst", "Holst", "Holst"),
    swatch: ["#2B0710", "#5C0F21", "#921733", "#C82A4C", "#E4677F", "#F2A9B7", "#FCE3E8"],
    dark: { base: "#2B0710", tint: "#5C0F21", text: "#FCE3E8", accent: "#E4677F" },
    light: { base: "#FCE3E8", tint: "#F2A9B7", text: "#2B0710", accent: "#C82A4C" } },
];

// Colores para la miniatura de cada paleta en Ajustes (la de GARY = los valores de tokens.css).
export type Preview = { bg: string; sidebar: string; surface: string; border: string; text: string; muted: string; accent: string; on: string };
const GARY_PREVIEW: Record<"dark" | "light", Preview> = {
  dark: { bg: "#262624", sidebar: "#1f1e1d", surface: "#30302e", border: "#363532", text: "#faf9f5", muted: "#9c9a92", accent: "#ce812d", on: "#141413" },
  light: { bg: "#faf9f5", sidebar: "#f5f4ed", surface: "#ffffff", border: "#e8e6dc", text: "#141413", muted: "#6f6e68", accent: "#ce812d", on: "#141413" },
};
export function previewOf(p: Palette, mode: "dark" | "light"): Preview {
  const m = p[mode];
  if (!m) return GARY_PREVIEW[mode];
  const t = tokensFor(m, mode === "dark");
  return { bg: t["--bg"], sidebar: t["--sidebar-bg"], surface: t["--surface-2"], border: t["--border"], text: t["--text"], muted: t["--text-muted"], accent: t["--accent"], on: t["--accent-on"] };
}

// ── aplicar + recordar ──────────────────────────────────────────────────────────────────────────────────────────
const LS = "gary-palette";
export const PALETTE_EVENT = "gary:palette";   // ChatView re-pinta el xterm al recibirlo
const decl = (t: Record<string, string>) => Object.entries(t).map(([k, v]) => `${k}: ${v};`).join(" ");
function buildCss(): string {
  return PALETTES.filter((p) => p.dark && p.light).map((p) =>
    `:root[data-palette="${p.id}"]:not([data-theme="light"]) { ${decl(tokensFor(p.dark!, true))} color-scheme: dark; }\n`
    + `:root[data-palette="${p.id}"][data-theme="light"] { ${decl(tokensFor(p.light!, false))} color-scheme: light; }`).join("\n");
}
export function readPalette(): string {
  try { const v = localStorage.getItem(LS); return PALETTES.some((p) => p.id === v) ? v! : "gary"; } catch { return "gary"; }
}
export function applyPalette(id: string): void {
  const root = document.documentElement;
  if (!document.getElementById("gary-palettes")) {
    const style = document.createElement("style");
    style.id = "gary-palettes";
    style.textContent = buildCss();
    document.head.appendChild(style);
  }
  if (id === "gary") root.removeAttribute("data-palette"); else root.setAttribute("data-palette", id);
  try { localStorage.setItem(LS, id); } catch { /* sin storage: sólo esta sesión */ }
  window.dispatchEvent(new Event(PALETTE_EVENT));
}
export const paletteName = (p: Palette, lang: Lang = getLang()) => p.name[lang] ?? p.name.en;

// Textos de la sección (en este módulo para no tocar i18n.ts mientras una búsqueda corre en los chats).
export const PALETTE_TEXT: Record<Lang, { title: string; desc: string; dark: string; light: string; current: string }> = {
  es: { title: "Paleta de colores", desc: "Cambia el color de todo GARY. Cada paleta tiene versión oscura y clara (el botón de tema elige cuál) y se recuerda al volver.", dark: "Oscuro", light: "Claro", current: "En uso" },
  en: { title: "Color palette", desc: "Recolors all of GARY. Each palette has a dark and a light version (the theme button picks one) and is remembered.", dark: "Dark", light: "Light", current: "In use" },
  pt: { title: "Paleta de cores", desc: "Muda a cor de todo o GARY. Cada paleta tem versão escura e clara (o botão de tema escolhe) e fica salva.", dark: "Escuro", light: "Claro", current: "Em uso" },
  de: { title: "Farbpalette", desc: "Färbt ganz GARY ein. Jede Palette hat eine dunkle und eine helle Version (der Theme-Schalter wählt) und wird gespeichert.", dark: "Dunkel", light: "Hell", current: "Aktiv" },
  zh: { title: "配色方案", desc: "更改整个 GARY 的颜色。每个方案都有深色和浅色版本（由主题按钮选择），并会被记住。", dark: "深色", light: "浅色", current: "使用中" },
};

// Al cargar el módulo (lo importa Ajustes, que App carga al arrancar): la paleta recordada, antes del primer render.
if (typeof document !== "undefined") applyPalette(readPalette());
