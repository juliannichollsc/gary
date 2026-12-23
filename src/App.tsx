// GARY 🐾 — app shell. Entry flow: Intro splash → (Onboarding if new, else Chat) → Sidebar shell.
// App-level services: toasts (ToastProvider), the Ctrl/Cmd+K command palette and a short view crossfade.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar, MAX_CHATS, type ViewId, type ChatMeta } from "./components/Sidebar";
import { ChatView } from "./views/ChatView";
import { SettingsView } from "./views/SettingsView";
import { OnboardingView } from "./views/OnboardingView";
import { OffersView, setOfferStatus, type Offer } from "./views/OffersView";
import type { OfferStatus } from "./components/ui";
import { MetricsView } from "./views/MetricsView";
import { InterviewsView } from "./views/InterviewsView";
import { IntroView } from "./views/IntroView";
import { useTutorial } from "./tutorial";
import { TutorialOverlay } from "./components/TutorialOverlay";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { loadOnboarding } from "./onboarding";
import { visibleOffers } from "./offerVisibility";
import { loadSettings, startBrowser } from "./settings";
import { useTheme } from "./theme";
import { useSidebar, setSidebarAvailable, setAppReady, toggleSidebar } from "./layout";
import { ToastProvider, useToast } from "./toast";
import { useT } from "./i18n";
import { MessageSquare, Map, Briefcase, Sparkles, BarChart, Settings, Sun, HelpCircle, Globe, Send, PanelLeft } from "./icons";

// Contenedor animado de la sidebar: al ocultar/mostrar desliza a la izquierda (ancho → 0 + contenido -16px y
// fade). Sigue montada mientras está oculta (conserva el estado de Conexiones) pero `inert` → sin foco ni clics.
// `animateIn`: la primera aparición tras completar el onboarding entra animada; en un arranque normal no.
function SidebarDock({ open, animateIn, children }: { open: boolean; animateIn: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const dock = ref.current, inner = dock?.firstElementChild as HTMLElement | null;
    if (!dock || !inner) return;
    dock.toggleAttribute("inert", !open);
    if (!open) dock.classList.remove("is-open"); // .is-open = totalmente abierto (permite tooltips fuera del rail)
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isFirst = first.current;
    first.current = false;
    if (reduced || (isFirst && !(open && animateIn))) {
      gsap.set(dock, open ? { clearProps: "width" } : { width: 0 });
      dock.classList.toggle("is-open", open);
      gsap.set(inner, open ? { clearProps: "transform,opacity" } : { x: -16, opacity: 0 });
      return;
    }
    gsap.killTweensOf([dock, inner]);
    if (open) {
      const w = inner.offsetWidth; // ancho natural (260 o el icon-rail de 64 en ventanas angostas)
      gsap.fromTo(dock, { width: dock.offsetWidth }, { width: w, duration: 0.28, ease: "power3.inOut", clearProps: "width",
                                                       onComplete: () => dock.classList.add("is-open") });
      gsap.fromTo(inner, { x: -16, opacity: 0 }, { x: 0, opacity: 1, duration: 0.24, delay: 0.06, ease: "power2.out", clearProps: "transform,opacity" });
    } else {
      gsap.to(inner, { x: -16, opacity: 0, duration: 0.16, ease: "power2.in" });
      gsap.fromTo(dock, { width: dock.offsetWidth }, { width: 0, duration: 0.24, ease: "power3.inOut" });
    }
  }, [open]);
  return <div className="sidebar-dock" ref={ref} aria-hidden={!open}>{children}</div>;
}

export default function App() {
  // El TutorialProvider vive en main.tsx (lo comparten la Titlebar —botón de ayuda— y el shell).
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}

function AppShell() {
  const { theme, toggle } = useTheme();
  const tut = useTutorial();
  const t = useT();
  const toast = useToast();
  // App entry (SESSION-CONTEXT): the Intro splash receives the user, then routes forward.
  const [phase, setPhase] = useState<"intro" | "app">("intro");
  const [view, setView] = useState<ViewId>("chat");
  // La sidebar sólo existe cuando el usuario ya completó el onboarding (mismo criterio que el ruteo inicial:
  // `done` o ya tiene su notebook). Durante el tutorial se muestra porque el recorrido la explica.
  const [configured, setConfigured] = useState(false);
  const justConfigured = useRef(false); // true sólo al terminar el onboarding en esta sesión → entrada animada
  const sidebar = useSidebar();
  const sidebarShown = phase === "app" && (configured || tut.active);
  useEffect(() => { setSidebarAvailable(sidebarShown); }, [sidebarShown]);
  useEffect(() => { setAppReady(phase === "app"); }, [phase]);
  // Al navegar a Onboarding DESDE EL SIDEBAR (usuario ya con CV/notebook/preguntas) → reanudar en el paso
  // Mapa de roles para VER lo que mapeó el agente. "Actualizar CV" (Ajustes, usa setView directo) NO activa
  // esto → arranca en el paso 1 para re-subir el CV y correr el flujo completo.
  const [onbResume, setOnbResume] = useState(false);
  // Entrar a Métricas desde el nav = vista general (una búsqueda concreta sólo vía onOpenHunt, que fija el foco DESPUÉS).
  const navigate = (v: ViewId) => { setOnbResume(v === "onboarding"); if (v === "metrics") setMetricsFocus(null); setView(v); };
  const entered = useRef(false);
  // Apply-intent seed: "Preparar aplicación" (offers) hands off to the CHAT/supervisor — no modal
  // (SESSION-CONTEXT 2026-07-02). We prefill the Chat composer; the user reviews & sends (GARY no envía).
  const [applySeed, setApplySeed] = useState<string | null>(null);
  // Oferta que se está trabajando en el chat → su detalle en el panel lateral del Chat (estilo artifact).
  const [chatOffer, setChatOffer] = useState<Offer | null>(null);
  // Varios chats = varias terminales (2026-12-22). Cada uno es una ChatView con su propia sesión PTY; siguen vivos
  // (montados, ocultos) al cambiar de chat o de vista. Tope = MAX_CHATS (el core Rust rechaza más de 4).
  const [chats, setChats] = useState<ChatMeta[]>([{ key: 1, title: null, agent: null, autoStart: false }]);
  const [activeChat, setActiveChat] = useState(1);
  const chatSeq = useRef(1);
  const newChat = () => {
    if (chats.length >= MAX_CHATS) { toast.show({ type: "warning", message: t("sb.chat.max").replace("{n}", String(MAX_CHATS)) }); return; }
    const key = ++chatSeq.current;
    setChats((cs) => [...cs, { key, title: null, agent: null, autoStart: true }]);
    setActiveChat(key);
    setChatOffer(null);
    setView("chat");
  };
  const openChat = (key: number) => { setActiveChat(key); setView("chat"); };
  // Cerrar = desmontar su ChatView → mata su shell y el agente. Siempre queda al menos un chat.
  const closeChat = (key: number) => {
    // A worker of a parallel hunt: tell the session it left (T1's runner reports it, --reopen opens it again).
    const par = chats.find((c) => c.key === key)?.par;
    if (par === 2 || par === 3) invoke("run_engine", { name: "hunt-parallel", args: ["--left", String(par)] }).catch(() => {});
    const rest = chats.filter((c) => c.key !== key);
    if (!rest.length) {
      const fresh = ++chatSeq.current;
      setChats([{ key: fresh, title: null, agent: null, autoStart: false }]);
      setActiveChat(fresh);
      return;
    }
    setChats(rest);
    if (key === activeChat) setActiveChat(rest[rest.length - 1].key);
  };
  const patchChat = (key: number, p: Partial<ChatMeta>) => setChats((cs) => cs.map((c) => (c.key === key ? { ...c, ...p } : c)));

  // Reparto en paralelo (2026-12-22, engines/hunt-parallel.mjs): T1 imprime `⇶ GARY-PARALLEL {nonce}` → la app RECLAMA
  // la sesión (el motor valida el nonce contra el archivo que sólo él escribe y ajusta el reparto a los chats libres) y
  // abre una terminal por trabajador, que arranca el MISMO CLI de T1 con su encargo. Cada terminal es su propio agente
  // (contexto propio), no un sub-agente de T1. Nada se abre si el motor no lo confirma.
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const parallelSeen = useRef(new Set<string>());
  const startParallel = async (fromKey: number, nonce: string) => {
    if (parallelSeen.current.has(nonce)) return;
    parallelSeen.current.add(nonce);
    const free = MAX_CHATS - chatsRef.current.length;
    const lines: { runId: number; line?: string }[] = [];
    let runId = -1, settle: (v: string | null) => void = () => {};
    const done = new Promise<string | null>((r) => { settle = r; });
    const pick = () => { const l = lines.find((x) => x.runId === runId && x.line?.startsWith("GARY-PARALLEL-CLAIMED ")); if (l) settle(l.line!); };
    const un = await listen<{ runId: number; name: string; line?: string }>("engine://data", (e) => {
      if (e.payload.name !== "hunt-parallel") return;
      lines.push(e.payload); pick();
    });
    const timer = window.setTimeout(() => settle(null), 20000);
    try {
      runId = await invoke<number>("run_engine", { name: "hunt-parallel", args: ["--claim", nonce, "--slots", String(Math.max(0, free))] });
      pick();
      const line = await done;
      let res: { row?: string; workers?: { t: number; lanes: string[]; web: boolean }[]; error?: string } = {};
      try { res = JSON.parse((line ?? "").slice("GARY-PARALLEL-CLAIMED ".length)); } catch { /* sin respuesta */ }
      const workers = (res.workers ?? []).filter((w) => (w.t === 2 || w.t === 3) && w.lanes.every((l) => /^[abc]$/.test(l)));
      const row = /^[\w:.-]{1,40}$/.test(res.row ?? "") ? res.row! : ""; // same rule as hunt-parallel --row
      if (!workers.length || !row) {
        toast.show({ type: free > 0 ? "warning" : "info", message: res.error ? `${t("par.failed")}: ${res.error}` : t("par.noslots") });
        return;
      }
      const cli = chatsRef.current.find((c) => c.key === fromKey)?.agent ?? null;
      const opened = workers.map((w) => {
        const lanes = w.lanes.map((l) => l.toUpperCase()).join(" + ") + (w.web ? " + Web" : "");
        return { key: ++chatSeq.current, autoStart: true, agent: null, cli, par: w.t,
                 title: t("par.title").replace("{t}", String(w.t)).replace("{lanes}", lanes),
                 prompt: t("par.prompt").replace("{row}", row).replace(/\{t\}/g, String(w.t)).replace("{lanes}", lanes) } as ChatMeta;
      });
      // T1 = el chat donde se pidió la búsqueda (cuenta dentro del tope de 3): se renombra para que se vea cuál es.
      const t1 = chatsRef.current.find((c) => c.key === fromKey)?.title;
      patchChat(fromKey, { title: `T1 · ${t1 && !/^T1 · /.test(t1) ? t1 : "A + D"}` });
      // De a una (prueba en vivo 2026-12-23): abrir T2 y T3 a la vez multiplicaba las aperturas de terminal.
      for (const [i, o] of opened.entries()) {
        if (i) await new Promise((r) => setTimeout(r, 1500));
        setChats((cs) => (cs.length >= MAX_CHATS ? cs : [...cs, o]));
      }
      toast.show({ type: "success", message: t("par.opened").replace("{list}", opened.map((o) => o.title).join(" · ")) });
    } catch (e) {
      toast.show({ type: "danger", message: `${t("par.failed")}: ${e}` });
    } finally {
      window.clearTimeout(timer);
      un();
    }
  };

  // Búsqueda concreta a mostrar en Métricas (clic en "Búsquedas recientes" de la sidebar).
  const [metricsFocus, setMetricsFocus] = useState<string | null>(null);
  // Oferta a enfocar en el Mapa (desde la paleta de comandos).
  const [focusOffer, setFocusOffer] = useState<string | null>(null);

  // ---- Command palette (Ctrl/Cmd+K) ----
  // Listener en fase de CAPTURA: llega antes que xterm, así el atajo funciona también con la terminal
  // enfocada (y no se envía Ctrl+K = kill-line al shell).
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteOffers, setPaletteOffers] = useState<Offer[]>([]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      // Sin onboarding completo no hay navegación libre (ni paleta ni sidebar): el flujo guía al usuario.
      if (key === "k") {
        if (phase !== "app" || tut.active || !configured) return;
        e.preventDefault(); e.stopPropagation();
        setPaletteOpen((o) => !o);
      } else if (key === "b") {
        // Ctrl+B se respeta en la terminal y en el composer del chat: claude lo usa para mandar tareas a
        // segundo plano (el composer se lo reenvía al agente).
        if (!sidebarShown || tut.active || (e.target as HTMLElement).closest?.(".xterm, .composer")) return;
        e.preventDefault(); e.stopPropagation();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  useEffect(() => {
    if (paletteOpen) invoke<Offer[]>("read_offers").then((o) => setPaletteOffers(visibleOffers(o))).catch(() => setPaletteOffers([]));
  }, [paletteOpen]);

  // Leave the splash once (skip button or boot animation end). Returning users land on Chat; new users
  // are taken to Onboarding first.
  const enterApp = () => {
    if (entered.current) return;
    entered.current = true;
    loadOnboarding().then((s) => {
      // Ya configurado = onboarding terminado O ya tiene su notebook (CV ingestado) → al Chat. Usamos
      // notebookId además de `done` porque `done` solo se marca al pulsar "Terminar" (si no, cada arranque
      // reenviaría a onboarding aunque el usuario ya tenga su NotebookLM).
      const ok = !!(s.done || s.notebookId);
      setConfigured(ok);
      setView(ok ? "chat" : "onboarding");
      setPhase("app");
    });
  };

  // Prompts de traspaso al chat (i18n, con {company}/{role}/{url}). El agente usa las skills apply-kit /
  // interview-prep; el contexto del candidato sale de NotebookLM, nunca de este texto.
  const offerPrompt = (key: string, o: Offer) =>
    t(key).replace("{company}", o.company).replace("{role}", o.role).replace("{url}", o.url || "-");
  const prepareApply = (offer: Offer) => {
    setApplySeed(offerPrompt("of.prompt.prepare", offer));
    setChatOffer(offer);
    setView("chat");
  };
  const prepareInterview = (offer: Offer) => { setApplySeed(offerPrompt("iv.prompt.prepare", offer)); setChatOffer(offer); setView("chat"); };
  const mockInterview = (offer: Offer) => { setApplySeed(offerPrompt("iv.prompt.mock", offer)); setChatOffer(offer); setView("chat"); };
  // Cambiar el estado desde el panel del chat: mismo comando determinista que el Mapa de ofertas.
  const chatOfferStatus = (o: Offer, status: OfferStatus) => {
    setOfferStatus(o, status)
      .then(() => { setChatOffer((c) => (c && c.id === o.id ? { ...c, status } : c)); toast.show({ type: "success", message: `${o.company}: ${t(`of.status.${status}`)}` }); })
      .catch((e) => toast.show({ type: "danger", message: `${t("of.status.failed")}: ${e}` }));
  };

  // Lleva una tarea común al composer del Chat (prefill: el usuario revisa y envía).
  const seedChat = (text: string) => { setApplySeed(text); setView("chat"); };

  const onStartBrowser = async () => {
    const cfg = await loadSettings();
    const s = await startBrowser(cfg.browser, cfg.browserPort);
    toast.show(s?.running
      ? { type: "success", message: t("toast.browser.started") }
      : { type: "danger", message: t("toast.browser.failed") });
  };

  const commands = useMemo<PaletteCommand[]>(() => {
    const go = t("palette.group.go"), act = t("palette.group.actions"), ask = t("palette.group.chat");
    const nav: [ViewId, string, JSX.Element][] = [
      ["chat", "nav.chat", <MessageSquare width={16} height={16} />],
      ["offers", "nav.offers", <Map width={16} height={16} />],
      ["interviews", "nav.interviews", <Briefcase width={16} height={16} />],
      ["onboarding", "nav.onboarding", <Sparkles width={16} height={16} />],
      ["metrics", "nav.metrics", <BarChart width={16} height={16} />],
      ["settings", "nav.settings", <Settings width={16} height={16} />],
    ];
    const list: PaletteCommand[] = nav.map(([id, key, icon]) => ({
      id: `go-${id}`, group: go, label: t(key), icon, run: () => navigate(id),
    }));
    for (const key of ["ch.quick.search", "ch.quick.gmail", "ch.quick.continue"]) {
      list.push({ id: `ask-${key}`, group: ask, label: t(key), icon: <Send width={16} height={16} />,
                  hint: t("palette.hint.prefill"), run: () => seedChat(t(key)) });
    }
    list.push(
      { id: "act-theme", group: act, label: theme === "dark" ? t("theme.toLight") : t("theme.toDark"),
        icon: <Sun width={16} height={16} />, keywords: "theme tema dark light oscuro claro", run: toggle },
      { id: "act-browser", group: act, label: t("palette.act.browser"), icon: <Globe width={16} height={16} />,
        keywords: "chrome 9333 cdp", run: onStartBrowser },
      { id: "act-tutorial", group: act, label: t("tut.button"), icon: <HelpCircle width={16} height={16} />,
        keywords: "help ayuda", run: tut.start },
      { id: "act-sidebar", group: act, label: sidebar.open ? t("sidebar.hide") : t("sidebar.show"),
        icon: <PanelLeft width={16} height={16} />, hint: "Ctrl B", keywords: "sidebar barra lateral menu", run: toggleSidebar },
    );
    const og = t("palette.group.offers");
    for (const o of paletteOffers) {
      list.push({ id: `offer-${o.id}`, group: og, label: `${o.company} — ${o.role}`,
                  hint: `${o.channel} · ${o.score.toFixed(1)}`, keywords: o.meta,
                  icon: <Map width={16} height={16} />,
                  run: () => { setFocusOffer(o.id); setView("offers"); } });
    }
    return list;
  }, [t, theme, paletteOffers, tut.start, sidebar.open]);

  // Crossfade corto al cambiar de vista (140ms, sólo opacidad; reduced-motion → nada).
  const mainRef = useRef<HTMLElement>(null);
  const effViewForFade = tut.active ? (tut.current?.view ?? view) : view;
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const shown = Array.from(main.children).filter((el) => !(el as HTMLElement).hidden);
    gsap.fromTo(shown, { opacity: 0 }, { opacity: 1, duration: 0.14, ease: "power1.out", clearProps: "opacity" });
  }, [effViewForFade, phase]);

  if (phase === "intro") return <IntroView onEnter={enterApp} />;

  // Vista EFECTIVA: durante el tutorial mostramos la superficie del paso (o la vista actual en la bienvenida);
  // NUNCA tocamos `view`, así al cerrar el tutorial la app queda exactamente donde estaba. El scrim del overlay
  // bloquea la interacción con la vista de fondo (sin ingestas/conexiones accidentales).
  const effView: ViewId = tut.active ? (tut.current?.view ?? view) : view;
  const onbForceStep = tut.active ? tut.current?.onbStep : undefined;
  const onbTutorial = tut.active && effView === "onboarding";

  return (
    <div className="app">
      {sidebarShown && (
        <SidebarDock open={sidebar.open} animateIn={justConfigured.current}>
          <Sidebar view={effView} onNavigate={navigate} theme={theme} onToggleTheme={toggle}
                   onOpenPalette={() => setPaletteOpen(true)} onNewSearch={newChat} canNewSearch={chats.length < MAX_CHATS}
                   chats={chats} activeChat={activeChat} onOpenChat={openChat} onCloseChat={closeChat}
                   onOpenHunt={(date) => { navigate("metrics"); setMetricsFocus(date); }} />
        </SidebarDock>
      )}
      <main className="main" ref={mainRef}>
        {/* ChatView queda SIEMPRE montado (sólo oculto cuando otra vista está activa). Desmontarlo corría el
            cleanup del efecto → term.dispose() + quitaba los listeners del PTY, y al volver re-invocaba
            open_terminal → reiniciaba la terminal y mataba la sesión del agente. Mantenerlo montado preserva
            la sesión al cambiar de pestaña; `active` dispara un refit al reaparecer (xterm mide 0 mientras
            está display:none). */}
        <div className="viewhost" hidden={effView !== "chat"}>
          {chats.map((c) => {
            const on = c.key === activeChat;
            return (
              <div key={c.key} className="chatslot" hidden={!on}>
                <ChatView theme={theme} active={effView === "chat" && on} autoStart={c.autoStart}
                          startCli={c.cli} initialPrompt={c.prompt}
                          onParallel={(nonce) => startParallel(c.key, nonce)}
                          onAttention={(attention) => { if (!!c.attention !== attention) patchChat(c.key, { attention }); }}
                          seed={on ? applySeed : null} onSeedConsumed={() => setApplySeed(null)}
                          offer={on ? chatOffer : null} onCloseOffer={() => setChatOffer(null)} onNavigate={navigate}
                          onOfferStatus={chatOfferStatus}
                          onOfferAction={(kind, o) => (kind === "apply" ? prepareApply(o) : prepareInterview(o))}
                          onTitle={(title) => patchChat(c.key, { title })} onAgent={(agent) => patchChat(c.key, { agent })} />
              </div>
            );
          })}
        </div>
        {effView === "offers" && (
          <OffersView onPrepareApply={prepareApply} onPrepareInterview={prepareInterview} onStartSearch={() => seedChat(t("ch.quick.search"))}
                      focusOfferId={focusOffer} onFocusConsumed={() => setFocusOffer(null)} />
        )}
        {effView === "interviews" && (
          <InterviewsView onPrepare={prepareInterview} onMock={mockInterview} onOpenOffers={() => setView("offers")} />
        )}
        {effView === "onboarding" && (
          <OnboardingView onDone={() => { justConfigured.current = !configured; setConfigured(true); setView("chat"); }}
                          resume={onbResume} returning={configured}
                          forceStep={onbForceStep} tutorial={onbTutorial} />
        )}
        {effView === "metrics" && <MetricsView onStartSearch={() => seedChat(t("ch.quick.search"))}
                                               focusHunt={metricsFocus} onFocusHunt={setMetricsFocus} />}
        {effView === "settings" && <SettingsView onNavigate={setView} />}
      </main>
      <TutorialOverlay />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
    </div>
  );
}
