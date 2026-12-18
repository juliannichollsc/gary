// GARY 🐾 — Sidebar (components.md §C, gary.pen prompt 1/2). Deliberately quiet: search trigger, nav,
// connections (collapsed to a one-line summary by default) and the theme switch. The brand lives in the
// Titlebar (not repeated here). Only rendered once onboarding is complete; the user can hide it (Titlebar
// button / Ctrl+B) — the slide is animated by SidebarDock in App.tsx. The active nav item is marked by ONE
// shared pill that slides between items (design-system §5 "nav switch").
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import gsap from "gsap";
import { MessageSquare, Map, Briefcase, Sparkles, BarChart, Settings, Sun, Moon, Loader, Check, ChevronDown, ChevronRight, Search } from "../icons";
import { StatusDot } from "./ui";
import { openInBrowser, checkSiteLogin, startBrowser, browserStatus, loadSettings, DEFAULTS, type BrowserId } from "../settings";
import { useToast } from "../toast";
import { useT } from "../i18n";
import type { Theme } from "../theme";

export type ViewId = "chat" | "offers" | "interviews" | "onboarding" | "metrics" | "settings";

// Locked nav order (SESSION-CONTEXT): Chat → Offers → Interviews → Onboarding → Metrics → Settings. Labels are i18n keys.
const NAV: { id: ViewId; key: string; icon: ReactNode }[] = [
  { id: "chat", key: "nav.chat", icon: <MessageSquare /> },
  { id: "offers", key: "nav.offers", icon: <Map /> },
  { id: "interviews", key: "nav.interviews", icon: <Briefcase /> },
  { id: "onboarding", key: "nav.onboarding", icon: <Sparkles /> },
  { id: "metrics", key: "nav.metrics", icon: <BarChart /> },
  { id: "settings", key: "nav.settings", icon: <Settings /> },
];

// Sitios mapeados + su URL de login. Flujo (sin polling): Conectar (abre la URL) → pending (botón
// "Verificar sesión") → al pulsarlo valida UNA vez → checking → connected / pending.
type ConnStatus = "connected" | "disconnected" | "pending" | "checking";
// group: undefined = "Principales" (the 10 mapped connections); a region = "Más conexiones" (beta, map only).
type ConnGroup = "global" | "latam" | "ca" | "na" | "eu" | "apac";
type Conn = { site: string; url: string; status: ConnStatus; group?: ConnGroup; beta?: boolean };

const INITIAL_CONNS: Conn[] = [
  { site: "Gmail", url: "https://mail.google.com/", status: "disconnected" },
  { site: "LinkedIn", url: "https://www.linkedin.com/login", status: "disconnected" },
  { site: "Indeed", url: "https://www.indeed.com/", status: "disconnected" },
  { site: "GetOnBoard", url: "https://www.getonbrd.com/", status: "disconnected" },
  { site: "Himalayas", url: "https://himalayas.app/", status: "disconnected" },
  { site: "Computrabajo", url: "https://www.computrabajo.com/", status: "disconnected" },
  { site: "Dice", url: "https://www.dice.com/dashboard/login", status: "disconnected" },
  { site: "Hireline", url: "https://hireline.io/", status: "disconnected" },
  { site: "Glassdoor", url: "https://www.glassdoor.com/", status: "disconnected" },
  { site: "Dover", url: "https://jobs.dover.com/", status: "disconnected" },
];

// "Más conexiones" (2026-12-17): boards the user may log into, grouped by REGION (never by the user's country — every
// group starts collapsed except Global/remoto). Same site + login URL as engines/connections.mjs (check-connections
// static test). All are BETA: verified with a generic rule until the user's first login maps a session marker.
const MORE_CONNS: Conn[] = [
  { site: "Torre", url: "https://torre.ai/", status: "disconnected", group: "global" },
  { site: "Wellfound", url: "https://wellfound.com/login", status: "disconnected", group: "global" },
  { site: "Welcome to the Jungle", url: "https://www.welcometothejungle.com/", status: "disconnected", group: "global", beta: true },
  { site: "Tecla", url: "https://app.tecla.io/", status: "disconnected", group: "global", beta: true },
  { site: "VanHack", url: "https://vanhack.com/", status: "disconnected", group: "global", beta: true },
  { site: "OCC Mundial", url: "https://www.occ.com.mx/", status: "disconnected", group: "latam", beta: true },
  { site: "Bumeran", url: "https://www.bumeran.com.ar/", status: "disconnected", group: "latam", beta: true },
  { site: "Laborum", url: "https://www.laborum.cl/", status: "disconnected", group: "latam", beta: true },
  { site: "Catho", url: "https://www.catho.com.br/", status: "disconnected", group: "latam", beta: true },
  { site: "Magneto", url: "https://www.magneto365.com/co", status: "disconnected", group: "latam" },
  { site: "ZonaJobs", url: "https://www.zonajobs.com.ar/", status: "disconnected", group: "latam", beta: true },
  { site: "Multitrabajos", url: "https://www.multitrabajos.com/", status: "disconnected", group: "latam", beta: true },
  { site: "Chiletrabajos", url: "https://www.chiletrabajos.cl/chtlogin", status: "disconnected", group: "latam", beta: true },
  { site: "Trabajando", url: "https://www.trabajando.cl/", status: "disconnected", group: "latam", beta: true },
  { site: "InfoJobs Brasil", url: "https://www.infojobs.com.br/", status: "disconnected", group: "latam", beta: true },
  { site: "Konzerta", url: "https://www.konzerta.com/", status: "disconnected", group: "ca", beta: true },
  { site: "Tecoloco", url: "https://www.tecoloco.com/", status: "disconnected", group: "ca", beta: true },
  { site: "ZipRecruiter", url: "https://www.ziprecruiter.com/", status: "disconnected", group: "na", beta: true },
  { site: "InfoJobs", url: "https://www.infojobs.net/", status: "disconnected", group: "eu", beta: true },
  { site: "StepStone", url: "https://www.stepstone.de/", status: "disconnected", group: "eu", beta: true },
  { site: "SEEK", url: "https://www.seek.com.au/", status: "disconnected", group: "apac", beta: true },
  { site: "Naukri", url: "https://www.naukri.com/nlogin/login", status: "disconnected", group: "apac", beta: true },
];
const GROUPS: { id: ConnGroup; key: string }[] = [
  { id: "global", key: "conns.g.global" },
  { id: "latam", key: "conns.g.latam" },
  { id: "ca", key: "conns.g.ca" },
  { id: "na", key: "conns.g.na" },
  { id: "eu", key: "conns.g.eu" },
  { id: "apac", key: "conns.g.apac" },
];

const LS_CONNS_OPEN = "gary-conns-open";
const LS_CONNS_GROUPS = "gary-conns-groups";
// Extra connections the user pressed "Conectar" on: only those join "Verificar todas" (check-login opens a tab when a
// site has none — verifying 16 untouched boards would open 16 sites the user never chose).
const LS_CONNS_USED = "gary-conns-used";
const readJson = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const writeJson = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage bloqueado: sólo en memoria */ } };
const readGroups = (): Partial<Record<ConnGroup, boolean>> => {
  const v = readJson<unknown>(LS_CONNS_GROUPS, null);
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Partial<Record<ConnGroup, boolean>>) : { global: true };
};
const readUsed = (): string[] => { const v = readJson<unknown>(LS_CONNS_USED, []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; };
// Plegada por defecto: la sección sólo muestra el resumen (n/total + puntos) hasta que el usuario la abre.
const readOpen = () => { try { return localStorage.getItem(LS_CONNS_OPEN) === "1"; } catch { return false; } };

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function ConnectionRow({ c, onConnect, onVerify }: { c: Conn; onConnect: () => void; onVerify: () => void }) {
  const t = useT();
  return (
    <div className={`conn conn--${c.status}`}>
      <span className="conn__status" aria-hidden>
        {c.status === "connected" && <StatusDot status="success" />}
        {c.status === "checking" && <Loader width={12} height={12} />}
        {c.status === "pending" && <StatusDot status="warning" />}
        {c.status === "disconnected" && <span className="conn__ring" />}
      </span>
      <span className="conn__name" title={c.site}>{c.site}</span>
      {c.beta && <span className="conn__beta" title={t("conn.betaTip")}>{t("conn.beta")}</span>}
      {c.status === "connected" && (
        <span className="conn__state"><Check width={13} height={13} aria-hidden /> {t("conn.connected")}</span>
      )}
      {c.status === "checking" && <span className="conn__state conn__state--muted">{t("conn.checking")}</span>}
      {c.status === "pending" && (
        <button className="conn__connect" onClick={onVerify} aria-label={`${t("conn.verify")} · ${c.site}`}>{t("conn.verify")}</button>
      )}
      {c.status === "disconnected" && (
        <button className="conn__connect" onClick={onConnect} aria-label={`${t("conn.connect")} · ${c.site}`}>{t("conn.connect")}</button>
      )}
    </div>
  );
}

export function Sidebar({
  view, onNavigate, theme, onToggleTheme, onOpenPalette,
}: {
  view: ViewId; onNavigate: (v: ViewId) => void; theme: Theme; onToggleTheme: () => void;
  onOpenPalette: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [conns, setConns] = useState<Conn[]>(() => [...INITIAL_CONNS, ...MORE_CONNS]);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [open, setOpen] = useState(readOpen);
  const [groups, setGroups] = useState(readGroups);
  const [used, setUsed] = useState<string[]>(readUsed);
  // Navegador/puerto configurados (para poder iniciar :9333 si está cerrado).
  const [browser, setBrowser] = useState<BrowserId>(DEFAULTS.browser);
  const [port, setPort] = useState(DEFAULTS.browserPort);

  useEffect(() => { loadSettings().then((s) => { setBrowser(s.browser); setPort(s.browserPort); }); }, []);

  const toggleOpen = () => setOpen((o) => {
    try { localStorage.setItem(LS_CONNS_OPEN, o ? "0" : "1"); } catch { /* storage bloqueado: sólo en memoria */ }
    return !o;
  });

  const toggleGroup = (g: ConnGroup) => setGroups((gs) => {
    const next = { ...gs, [g]: !gs[g] };
    writeJson(LS_CONNS_GROUPS, next);
    return next;
  });

  const markUsed = (c: Conn) => {
    if (!c.group) return;
    setUsed((u) => {
      if (u.includes(c.site)) return u;
      const next = [...u, c.site];
      writeJson(LS_CONNS_USED, next);
      return next;
    });
  };

  const setStatus = (site: string, status: ConnStatus) =>
    setConns((cs) => cs.map((c) => (c.site === site ? { ...c, status } : c)));

  // Asegura el navegador de automatización arriba: si fue cerrado / no está iniciado, lo inicia.
  const ensureBrowser = async (): Promise<boolean> => {
    const b = await browserStatus();
    if (b.running) return true;
    const s = await startBrowser(browser, port);
    if (!s?.running) toast.show({ type: "danger", message: t("toast.browser.failed") });
    return !!s?.running;
  };

  const verifyOne = async (c: Conn) => {
    setStatus(c.site, "checking");
    // UNA verificación silenciosa (attachea a :9333, sin abrir pestañas visibles) con timeout anti-cuelgue.
    const timeout = new Promise<boolean>((r) => setTimeout(() => r(false), 70_000));
    return await Promise.race([checkSiteLogin(c.url), timeout]);
  };

  // Conectar: si el navegador no está iniciado, lo INICIA (ya no manda a Ajustes); luego abre la URL del
  // sitio en el navegador de automatización para que el usuario inicie sesión a mano → pasa a "pending".
  const connect = async (c: Conn) => {
    if (!(await ensureBrowser())) return;
    markUsed(c);
    await openInBrowser(c.url);
    setStatus(c.site, "pending");
    toast.show({ type: "info", message: t("toast.conn.signin").replace("{site}", c.site) });
  };

  // Verificar sesión: valida UNA vez (sin polling → sin bucle). Si detecta login → "Conectado";
  // si no, vuelve a "pending" para que el usuario reintente cuando ya inició sesión.
  const verify = async (c: Conn) => {
    if (c.status === "checking") return; // evita doble disparo mientras corre
    const ok = await verifyOne(c);
    setStatus(c.site, ok ? "connected" : "pending");
    toast.show(ok
      ? { type: "success", message: t("toast.conn.ok").replace("{site}", c.site) }
      : { type: "warning", message: t("toast.conn.missing").replace("{site}", c.site) });
  };

  // Verificar TODAS, una por una en serie (silencioso). Para usuarios que ya iniciaron sesión antes y
  // vuelven a la app: confirma en cuáles siguen logueados. Si el navegador fue cerrado, lo abre primero.
  // In scope of "Verificar todas" + the header summary: the 10 principal connections + every extra the user touched.
  const inScope = (c: Conn) => !c.group || c.status !== "disconnected" || used.includes(c.site);
  const verifyAll = async () => {
    if (verifyingAll) return;
    setVerifyingAll(true);
    if (!(await ensureBrowser())) { setVerifyingAll(false); return; }
    let ok = 0;
    const targets = conns.filter(inScope);
    for (const c of targets) {
      const r = await verifyOne(c);
      if (r) ok++;
      setStatus(c.site, r ? "connected" : "disconnected");
    }
    setVerifyingAll(false);
    toast.show({
      type: ok ? "success" : "warning",
      message: t("toast.conn.summary").replace("{n}", String(ok)).replace("{total}", String(targets.length)),
    });
  };

  // ---- Pastilla del nav: un único indicador que se desliza al ítem activo ----
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  const placePill = useCallback((animate: boolean) => {
    const nav = navRef.current, pill = pillRef.current;
    const el = nav?.querySelector<HTMLElement>(".navitem--active");
    if (!nav || !pill || !el) { if (pill) pill.style.opacity = "0"; return; }
    const to = { y: el.offsetTop, height: el.offsetHeight, opacity: 1 };
    if (animate && placed.current && !reduced()) gsap.to(pill, { ...to, duration: 0.26, ease: "power3.inOut" });
    else gsap.set(pill, to);
    placed.current = true;
  }, []);
  useLayoutEffect(() => { placePill(true); }, [view, placePill]);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const ro = new ResizeObserver(() => placePill(false)); // colapso a icon-rail (<880px) cambia alturas
    ro.observe(nav);
    return () => ro.disconnect();
  }, [placePill]);

  const summary = conns.filter(inScope);
  const connected = summary.filter((c) => c.status === "connected").length;
  const row = (c: Conn) => <ConnectionRow key={c.site} c={c} onConnect={() => connect(c)} onVerify={() => verify(c)} />;

  return (
    <aside className="sidebar">
      <button className="sidebar__search" onClick={onOpenPalette} aria-keyshortcuts="Control+K"
              aria-label={t("palette.trigger")} data-tip={`${t("palette.trigger")} · Ctrl K`}>
        <Search width={15} height={15} aria-hidden />
        <span className="sidebar__search-label">{t("palette.trigger")}</span>
        <kbd className="kbd">Ctrl K</kbd>
      </button>

      <nav className="nav" aria-label={t("nav.label")} ref={navRef}>
        <span className="nav__pill" ref={pillRef} aria-hidden />
        {NAV.map((n) => (
          <button
            key={n.id}
            className={`navitem ${view === n.id ? "navitem--active" : ""}`}
            aria-current={view === n.id ? "page" : undefined}
            onClick={() => onNavigate(n.id)}
            data-tip={t(n.key)}
          >
            {n.icon}
            <span>{t(n.key)}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar__scroll">
        <div className="conns">
          <div className="conns__head">
            <button className="conns__toggle" onClick={toggleOpen} aria-expanded={open} aria-controls="conns-list">
              {open ? <ChevronDown width={14} height={14} aria-hidden /> : <ChevronRight width={14} height={14} aria-hidden />}
              <span className="conns__label">{t("conns.title")}</span>
              {/* Resumen de un vistazo: un punto por sitio (lleno = conectado) + n/total */}
              <span className="conns__dots" aria-hidden>
                {summary.map((c) => <span key={c.site} className={`conns__dot conns__dot--${c.status}`} />)}
              </span>
              <span className="sr-only">
                {t("conns.count").replace("{n}", String(connected)).replace("{total}", String(summary.length))}
              </span>
            </button>
            <button className="conns__verify" onClick={verifyAll} disabled={verifyingAll}
                    title={t("conns.verifyAll")} aria-label={t("conns.verifyAll")}>
              {verifyingAll && <Loader width={12} height={12} />}
              <span>{t("conns.verify")}</span>
            </button>
          </div>

          {open && (
            <div className="conns__list" id="conns-list">
              <p className="conns__sub" id="conns-main-h">{t("conns.main")}</p>
              <div className="conns__rows" role="group" aria-labelledby="conns-main-h">
                {conns.filter((c) => !c.group).map(row)}
              </div>
              <p className="conns__sub" id="conns-more-h">{t("conns.more")}</p>
              <div className="conns__groups" role="group" aria-labelledby="conns-more-h">
                {GROUPS.map((g) => {
                  const items = conns.filter((c) => c.group === g.id);
                  const n = items.filter((c) => c.status === "connected").length;
                  const gOpen = !!groups[g.id];
                  return (
                    <div className="conns__group" key={g.id}>
                      <button className="conns__gtoggle" onClick={() => toggleGroup(g.id)}
                              aria-expanded={gOpen} aria-controls={`conns-g-${g.id}`}>
                        <span className="conns__pm" aria-hidden>{gOpen ? "\u2212" : "+"}</span>
                        <span className="conns__glabel">{t(g.key)}</span>
                        <span className="conns__gcount">
                          {t("conns.groupCount").replace("{n}", String(n)).replace("{total}", String(items.length))}
                        </span>
                      </button>
                      <div className="conns__rows conns__rows--nested" id={`conns-g-${g.id}`} role="group"
                           aria-label={t(g.key)} hidden={!gOpen}>
                        {items.map(row)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="sidebar__footer">
        <button className="themetoggle" onClick={onToggleTheme}
                aria-label={theme === "dark" ? t("theme.toLight") : t("theme.toDark")}>
          <span className={theme === "dark" ? "themetoggle__on" : ""}><Moon width={15} height={15} /></span>
          <span className={theme === "light" ? "themetoggle__on" : ""}><Sun width={15} height={15} /></span>
        </button>
      </div>
    </aside>
  );
}
