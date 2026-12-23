// GARY 🐾 — Ajustes. NO configuramos el modelo/CLI ni la API key: eso se decide en el Chat (terminal
// libre) y no intervenimos. Aquí gestionas tu CONTEXTO (el CV que GARY ingesta en NotebookLM) y el
// navegador de automatización. El "Actualizar CV" re-ingesta para refrescar el contexto.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, StatusDot, Input, PasswordInput, Toggle } from "../components/ui";
import { File } from "../icons";
import type { ViewId } from "../components/Sidebar";
import { loadOnboarding, type CvFile } from "../onboarding";
import {
  DEFAULTS, BROWSERS, type BrowserId, type Settings,
  PERF_LEVELS, type PerfLevel, recommendPerf,
  loadSettings, saveSettings, detectBrowsers,
  browserStatus, startBrowser, stopBrowser, type BrowserStatus,
  openInBrowser,
} from "../settings";
import { useToast } from "../toast";
import { useT, useLang, setLang, LANGS, type Lang } from "../i18n";
import { EV_SPRITES_TEXT, readEvSprites, applyEvSprites } from "../evSprites";
import "../uiLang";   // the terminal LMs answer in GARY's interface language (output/gary-lang.md)
import { PALETTES, PALETTE_TEXT, applyPalette, readPalette, paletteName, previewOf, type Palette, type Preview } from "../palette";

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Ruta convencional del CV base en disco (best-effort para "Ver CV"; el comando Rust open_path llega en spec 07).
const cvPath = (name: string) => `data/cv/base/${name}`;
const openLocalPath = (path: string) => { invoke("open_path", { path }).catch(() => {}); };

export function SettingsView({ onNavigate }: { onNavigate?: (v: ViewId) => void }) {
  const t = useT();
  const toast = useToast();
  const lang = useLang();
  const recommended = recommendPerf();
  const [cv, setCv] = useState<CvFile | null>(null);
  const [notebookId, setNotebookId] = useState<string | undefined>(undefined);
  const [browser, setBrowser] = useState<BrowserStatus>({ running: false, port: DEFAULTS.browserPort });
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [browsers, setBrowsers] = useState(BROWSERS);

  // URL del notebook del usuario (el específico si ya existe; si no, la home de NotebookLM).
  // Host post-migración a Gemini: NotebookLM vive en notebook.google.com (el dominio viejo sólo redirige).
  const notebookUrl = notebookId
    ? `https://notebook.google.com/notebook/${notebookId}`
    : "https://notebook.google.com/";

  useEffect(() => {
    loadOnboarding().then((s) => { setCv(s.file); setNotebookId(s.notebookId); });
    loadSettings().then(setSettings);
    detectBrowsers().then(setBrowsers);
    // Sondea el estado del navegador para reflejar cierres (manuales o Detener) → "Corriendo/Detenido".
    const refresh = () => browserStatus().then(setBrowser);
    refresh();
    const id = window.setInterval(refresh, 3000);
    return () => clearInterval(id);
  }, []);

  // Persiste al vuelo (sin SaveBar): navegador elegido + puerto.
  const patch = (p: Partial<Settings>) =>
    setSettings((prev) => { const next = { ...prev, ...p }; saveSettings(next); return next; });

  const onStartBrowser = async () => {
    const s = await startBrowser(settings.browser, settings.browserPort);
    if (s) setBrowser(s);
    toast.show(s?.running
      ? { type: "success", message: t("toast.browser.started") }
      : { type: "danger", message: t("toast.browser.failed") });
  };
  const onStopBrowser = async () => {
    const s = await stopBrowser();
    if (s) setBrowser(s);
    if (s && !s.running) toast.show({ type: "info", message: t("toast.browser.stopped") });
    else toast.show({ type: "danger", message: t("toast.browser.stopFailed") });
  };

  // Abrir NotebookLM en el MISMO navegador de automatización (:9333) donde vive la sesión de Google —
  // NO en el navegador por defecto del SO (antes abría Brave). Si no corre, lo arranca y luego abre la URL.
  const onOpenNotebook = async () => {
    let b = browser;
    if (!b.running) { const s = await startBrowser(settings.browser, settings.browserPort); if (s) { setBrowser(s); b = s; } }
    await openInBrowser(notebookUrl);
  };

  return (
    <div className="view">
      <header className="viewhead"><h1 className="viewhead__title">{t("settings.title")}</h1></header>

      <div className="settings">
        <p className="settings__intro">{t("settings.intro")}</p>

        {/* 1) Contexto: CV / NotebookLM */}
        <section className="settings__section">
          <div className="settings__head">
            <h2>{t("settings.cv.title")}</h2>
            <p>{t("settings.cv.desc")}</p>
          </div>
          <div className="settings__control">
            {cv ? (
              <div className="filechip">
                <span className="filechip__icon"><File width={18} height={18} /></span>
                <span className="filechip__meta">
                  <span className="filechip__name">{cv.name}</span>
                  <span className="filechip__size">{fmtSize(cv.size)} · {cvPath(cv.name)}</span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => openLocalPath(cvPath(cv.name))}>{t("settings.cv.viewcv")}</Button>
              </div>
            ) : (
              <p className="settings__hint">{t("settings.cv.none")}</p>
            )}
            <div className="settings__control settings__control--row">
              <Button variant="primary" onClick={() => onNavigate?.("onboarding")}>
                {cv ? t("settings.cv.update") : t("settings.cv.upload")}
              </Button>
              <Button variant="secondary" onClick={onOpenNotebook}>
                {t("settings.cv.opennotebook")}
              </Button>
            </div>
          </div>
        </section>

        {/* 2) Navegador de automatización */}
        <section className="settings__section">
          <div className="settings__head">
            <h2>{t("settings.browser.title")}</h2>
            <p>{t("settings.browser.desc")}</p>
          </div>
          <div className="settings__control">
            {/* Selector de navegador — Chrome es el probado/recomendado */}
            <label className="field">
              <span className="field__label">{t("settings.browser.pick")}</span>
              <select
                className="input"
                value={settings.browser}
                onChange={(e) => patch({ browser: e.currentTarget.value as BrowserId })}
              >
                {browsers.map((b) => (
                  <option key={b.id} value={b.id} title={b.tested ? "Probado y recomendado" : undefined}>
                    {b.label}{b.tested ? " · recomendado" : ""}
                  </option>
                ))}
              </select>
              <span className="field__helper">{t("settings.browser.helper")}</span>
            </label>

            <div className="settings__control settings__control--row">
              <span className={`pill ${browser.running ? "pill--ok" : "pill--muted"}`}>
                <StatusDot status={browser.running ? "success" : "info"} />
                {browser.running ? `${t("settings.browser.running")} :${browser.port}` : t("settings.browser.stopped")}
              </span>
              {/* Un solo botón según el estado (no dos, uno siempre deshabilitado). */}
              {browser.running
                ? <Button variant="danger" onClick={onStopBrowser}>{t("settings.browser.toggle.stop")}</Button>
                : <Button variant="primary" onClick={onStartBrowser}>{t("settings.browser.toggle.start")}</Button>}
              <label className="field field--inline">
                <span className="field__label">{t("settings.browser.port")}</span>
                <Input type="number" className="input--port" aria-label="Puerto de depuración (CDP)"
                  title="Puerto de depuración remota (CDP) del navegador"
                  value={settings.browserPort}
                  onChange={(e) => patch({ browserPort: Number(e.currentTarget.value) || DEFAULTS.browserPort })} />
              </label>
            </div>
          </div>
        </section>

        {/* 3) Rendimiento — fuentes DISTINTAS en paralelo (nunca más bots por sitio) */}
        <section className="settings__section">
          <div className="settings__head">
            <h2>{t("perf.title")}</h2>
            <p>{t("perf.desc")}</p>
          </div>
          <div className="settings__control">
            <label className="field">
              <select className="input" value={settings.performance}
                      onChange={(e) => patch({ performance: e.currentTarget.value as PerfLevel })}>
                {PERF_LEVELS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {t(`perf.${p.id}`)} · {p.parallel} {t("perf.parallel")}
                    {p.id === recommended ? ` · ${t("perf.recommended")}` : ""}
                  </option>
                ))}
              </select>
              <span className="field__helper">{t("perf.recommended")}: {t(`perf.${recommended}`)}</span>
            </label>
          </div>
        </section>

        {/* 4) Claves de fuentes opcionales (Jooble) — archivo solo-usuario fuera del proyecto (docs/api-keys.md) */}
        <SourceKeys />

        {/* 5) Paleta de colores (2026-12-23) — oscura + clara por paleta; se recuerda */}
        <PaletteSection />

        {/* 6) Husky en los avisos del chat (opcional; por defecto íconos) */}
        <EvSpritesSection />

        {/* 7) Idioma */}
        <section className="settings__section">
          <div className="settings__head">
            <h2>{t("lang.title")}</h2>
            <p>{t("lang.desc")}</p>
          </div>
          <div className="settings__control">
            <label className="field">
              <select className="input" value={lang} onChange={(e) => setLang(e.currentTarget.value as Lang)}>
                {LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}

// Paleta de colores: radios nativos (flechas ←→ / ↑↓ del teclado, lector de pantalla) con una miniatura de cada
// variante — oscura arriba, clara abajo — pintada con sus propios colores.
function PaletteThumb({ c, label }: { c: Preview; label: string }) {
  return (
    <span className="palthumb" style={{ background: c.bg, borderColor: c.border }} aria-hidden>
      <span className="palthumb__side" style={{ background: c.sidebar }} />
      <span className="palthumb__body">
        <span className="palthumb__line" style={{ background: c.text }} />
        <span className="palthumb__line palthumb__line--short" style={{ background: c.muted }} />
        <span className="palthumb__card" style={{ background: c.surface, borderColor: c.border }}>
          <span className="palthumb__btn" style={{ background: c.accent, color: c.on }}>Aa</span>
        </span>
      </span>
      <span className="palthumb__tag" style={{ color: c.muted }}>{label}</span>
    </span>
  );
}
function PaletteSection() {
  const lang = useLang();
  const tx = PALETTE_TEXT[lang] ?? PALETTE_TEXT.en;
  const [current, setCurrent] = useState(readPalette);
  const pick = (p: Palette) => { applyPalette(p.id); setCurrent(p.id); };
  return (
    <section className="settings__section">
      <div className="settings__head">
        <h2 id="palette-title">{tx.title}</h2>
        <p>{tx.desc}</p>
      </div>
      <div className="palgrid" role="radiogroup" aria-labelledby="palette-title">
        {PALETTES.map((p) => {
          const on = p.id === current;
          return (
            <label key={p.id} className={`palcard ${on ? "palcard--on" : ""}`}>
              <input type="radio" name="gary-palette" className="palcard__radio" checked={on} onChange={() => pick(p)} />
              <span className="palcard__thumbs">
                <PaletteThumb c={previewOf(p, "dark")} label={tx.dark} />
                <PaletteThumb c={previewOf(p, "light")} label={tx.light} />
              </span>
              <span className="palcard__swatch" aria-hidden>
                {p.swatch.map((h, i) => <span key={i} style={{ background: h }} />)}
              </span>
              <span className="palcard__name">
                {paletteName(p, lang)}
                {on && <span className="palcard__current">{tx.current}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}

// Personalización opcional: el husky animado en las tarjetas de avisos del chat (por defecto, íconos simples).
function EvSpritesSection() {
  const lang = useLang();
  const tx = EV_SPRITES_TEXT[lang] ?? EV_SPRITES_TEXT.en;
  const [on, setOn] = useState(readEvSprites);
  return (
    <section className="settings__section">
      <div className="settings__head">
        <h2>{tx.title}</h2>
        <p>{tx.desc}</p>
      </div>
      <div className="settings__control settings__control--row evsprites">
        <Toggle checked={on} onChange={(v) => { applyEvSprites(v); setOn(v); }} label={tx.label} />
        <span className="evsprites__label">{tx.label}</span>
      </div>
      {/* Vista previa grande: los 4 estados (siempre animados para poder apreciarlos) + una tarjeta de aviso real */}
      <div className="evsprites__states" aria-hidden>
        {(["busca", "listo", "pregunta", "pausa"] as const).map((n, i) => (
          <figure key={n} className="evsprites__state">
            <img src={`/sprites/${n}.gif`} alt="" width={64} height={64} />
            <figcaption>{tx.states[i]}</figcaption>
          </figure>
        ))}
      </div>
      <div className="evsprites__sample" aria-hidden>
        <div className="evcard evcard--success">
          <span className="evcard__icon">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
          </span>
          <div className="evcard__text"><span className="evcard__title">{tx.sample}</span><span className="evcard__sub">{tx.sampleSub}</span></div>
        </div>
      </div>
    </section>
  );
}

// Optional job-source API keys: each user registers their OWN free key (docs/api-keys.md). Saved by Rust
// save_source_key in a user-only file outside the project (owner decision 2026-12-15 — the keychain froze Linux on a
// locked keyring); the engines read it directly, so no terminal restart is needed.
const SOURCE_KEY_FIELDS = [
  { id: "jooble", label: "Jooble API key — jooble.org (US)", signup: "https://jooble.org/api/about" },
  { id: "reed", label: "Reed API key — reed.co.uk (UK)", signup: "https://www.reed.co.uk/developers/jobseeker" },
] as const;
// Jooble gives one key PER COUNTRY SITE (<cc>.jooble.org) — same list as engines/providers/_source-keys.mjs.
const LS_KEYS_OPEN = "gary-keys-open";
const JOOBLE_COUNTRIES = ["co", "mx", "ar", "cl", "pe", "ec", "ve", "uy", "pa", "cr", "br", "es", "uk", "ca", "de", "fr", "nl", "it", "ie", "pt", "au", "in"];

function SourceKeys() {
  const t = useT();
  const toast = useToast();
  const [stored, setStored] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  // "+" adds one Jooble country row per click (one key per country site); "−" folds the whole list (remembered).
  const [rows, setRows] = useState<string[]>([]);
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(LS_KEYS_OPEN) !== "0"; } catch { return true; } });
  const refresh = () => invoke<Record<string, boolean>>("source_keys_status").then(setStored).catch(() => {});
  useEffect(() => { refresh(); }, []);
  const toggle = () => setOpen((o) => { try { localStorage.setItem(LS_KEYS_OPEN, o ? "0" : "1"); } catch { /* memory only */ } return !o; });

  const savedCcs = JOOBLE_COUNTRIES.filter((cc) => stored[`jooble_${cc}`]);
  const freeCcs = JOOBLE_COUNTRIES.filter((cc) => !stored[`jooble_${cc}`] && !rows.includes(cc));
  const addRow = () => { if (freeCcs.length) setRows((r) => [...r, freeCcs[0]]); };
  const setRowCc = (i: number, cc: string) => setRows((r) => {
    const old = r[i];
    setDraft((d) => { const { [`jooble_${old}`]: v, ...rest } = d; return v ? { ...rest, [`jooble_${cc}`]: v } : rest; });
    return r.map((x, k) => (k === i ? cc : x));
  });
  const dropRow = (i: number) => setRows((r) => { setDraft((d) => { const { [`jooble_${r[i]}`]: _v, ...rest } = d; return rest; }); return r.filter((_, k) => k !== i); });

  const save = async () => {
    const entries = Object.entries(draft).filter(([, v]) => v.trim());
    if (!entries.length) return;
    try {
      for (const [id, key] of entries) await invoke("save_source_key", { id, key: key.trim() });
      setDraft({});
      setRows([]);
      await refresh();
      toast.show({ type: "success", message: t("keys.saved") });
    } catch {
      toast.show({ type: "danger", message: t("keys.error") });
    }
  };
  const remove = async (id: string) => {
    await invoke("delete_source_key", { id }).catch(() => {});
    refresh();
  };
  const savedCount = Object.values(stored).filter(Boolean).length;
  return (
    <section className="settings__section">
      <div className="settings__head settings__head--toggle">
        <div>
          <h2 id="keys-title">{t("keys.title")}</h2>
          <p>{t("keys.desc")}</p>
        </div>
        <Button variant="ghost" className="settings__fold" onClick={toggle} aria-expanded={open} aria-controls="keys-list"
          aria-label={open ? t("keys.hide") : t("keys.show")} title={open ? t("keys.hide") : t("keys.show")}>
          <span aria-hidden="true">{open ? "−" : "+"}</span>
          {!open && <span className="settings__fold-count">{savedCount} {t("keys.stored").toLowerCase()}</span>}
        </Button>
      </div>
      {open && (
        <div className="settings__control" id="keys-list" role="group" aria-labelledby="keys-title">
          {SOURCE_KEY_FIELDS.map((f) => (
            <div key={f.id} className="settings__control settings__control--row settings__keyrow">
              <PasswordInput label={f.label} stored={stored[f.id]} storedLabel={t("keys.stored")} autoComplete="off" spellCheck={false}
                value={draft[f.id] ?? ""} placeholder={stored[f.id] ? "••••••••" : ""}
                onChange={(e) => { const v = e.currentTarget.value; setDraft((d) => ({ ...d, [f.id]: v })); }} />
              {stored[f.id]
                ? <Button variant="ghost" onClick={() => remove(f.id)}>{t("keys.remove")}</Button>
                : <Button variant="ghost" onClick={() => openInBrowser(f.signup)}>{t("keys.get")}</Button>}
            </div>
          ))}
          <h3 className="settings__subhead">{t("keys.joobleCountries")} <span className="settings__fold-count">({savedCcs.length})</span></h3>
          {savedCcs.map((cc) => (
            <div key={cc} className="settings__control settings__control--row settings__keyrow">
              <span className="settings__keychip">{cc}.jooble.org · {t("keys.stored")}</span>
              <Button variant="ghost" onClick={() => remove(`jooble_${cc}`)} aria-label={`${t("keys.remove")} ${cc}.jooble.org`}>{t("keys.remove")}</Button>
            </div>
          ))}
          {rows.map((cc, i) => (
            <div key={`${cc}-${i}`} className="settings__control settings__control--row settings__keyrow">
              <label className="field settings__cc">
                <select className="input" value={cc} onChange={(e) => setRowCc(i, e.currentTarget.value)} aria-label={t("keys.joobleCountry")}>
                  {JOOBLE_COUNTRIES.filter((x) => x === cc || (!stored[`jooble_${x}`] && !rows.includes(x))).map((x) => <option key={x} value={x}>{x}.jooble.org</option>)}
                </select>
              </label>
              <PasswordInput label={`Jooble — ${cc}.jooble.org`} autoComplete="off" spellCheck={false} value={draft[`jooble_${cc}`] ?? ""}
                onChange={(e) => { const v = e.currentTarget.value; setDraft((d) => ({ ...d, [`jooble_${cc}`]: v })); }} />
              <Button variant="ghost" onClick={() => openInBrowser(`https://${cc}.jooble.org/api/about`)}>{t("keys.get")}</Button>
              <Button variant="ghost" onClick={() => dropRow(i)} aria-label={`${t("keys.dropRow")} ${cc}.jooble.org`} title={t("keys.dropRow")}>−</Button>
            </div>
          ))}
          <div className="settings__control settings__control--row">
            <Button variant="ghost" onClick={addRow} disabled={!freeCcs.length} aria-label={t("keys.addCountry")}>+ {t("keys.addCountry")}</Button>
          </div>
          <div className="settings__control settings__control--row">
            <Button variant="primary" onClick={save} disabled={!Object.values(draft).some((v) => v.trim())}>{t("keys.save")}</Button>
            <span className="field__helper">{t("keys.helper")}</span>
          </div>
        </div>
      )}
    </section>
  );
}
