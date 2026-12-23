// GARY 🐾 — Métricas (components.md §F2, PROMPTS §8). Tres pestañas:
//   · Ofertas     — el registro de hunts (data/metrics.md): "Actual" (la última consulta) y "Anteriores" (el histórico
//                   sin ella), overview + jobs reales por canal. Columnas SEPARADAS: los canales fijos + cualquier
//                   conexión nueva que aparezca en una fila (Torre, Wellfound, OCC…) como su propia barra.
//   · Rendimiento — cuánto tardó cada cacería (output/hunt/state-*.json del hunt-runner): duración por día vs el
//                   objetivo de 2–2.5 h, minutos por motor y carril, estado de cada paso y los veredictos del asesor.
//   · Informes    — los informes semanales locales (reports/hunt-YYYY-Www.md de engines/hunt-report.mjs).
//   · Postulaciones — a qué empresas te postulaste (2026-12-22): las ofertas marcadas aplicada (o ya en proceso) en el
//                   mapa de ofertas con su CARGO, y las empresas de Web local con su MÉTODO (correo enviado por GARY,
//                   enviado por ti desde Borradores, o borrador aún por enviar). Sale de data/offers-master.md (read_offers).
// Datos vía src/metrics.ts (comandos Rust read_metrics / read_hunt_runs / list_reports / read_report). Candidate- y
// model-agnostic; cifras en JetBrains Mono vía tokens. Sin HTML inyectado: el markdown del informe se pinta como nodos.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Offer } from "./OffersView";
import {
  type Hunt, type MetricsData, type HuntRunsData, type HuntDay, type HuntStep, type ReportInfo,
  loadMetrics, splitHunts, totalQueries, totalFound, totalReal, totalTokens, activeSources, realBySource, sourcesOf,
  sourceSum, huntIsConsistent, loadHuntRuns, huntDays, listReports, readReport, TARGET_MINUTES,
} from "../metrics";
import { EmptyState, ErrorState, SkeletonRows } from "../components/states";
import { SegmentedControl, StatusBox } from "../components/ui";
import { useReloadOnFocus, useLivePoll, keepIfSame } from "../hooks";
import { visibleOffers } from "../offerVisibility";
import { useT } from "../i18n";
import "../styles/metrics.css";

type Tab = "offers" | "applied" | "perf" | "reports";
const TABS: Tab[] = ["offers", "applied", "perf", "reports"];
const TAB_KEY = "gary-metrics-tab";
const readTab = (): Tab => { try { const v = localStorage.getItem(TAB_KEY) as Tab | null; return v && TABS.includes(v) ? v : "offers"; } catch { return "offers"; } };

// `focusHunt` = fecha (clave `date` de data/metrics.md) de UNA búsqueda a mostrar sola — la abre la sidebar
// ("Búsquedas recientes") o una fila del histórico; `onFocusHunt(null)` vuelve a la vista general.
export function MetricsView({ onStartSearch, focusHunt, onFocusHunt }: {
  onStartSearch?: () => void; focusHunt?: string | null; onFocusHunt?: (date: string | null) => void;
}) {
  const t = useT();
  const [tab, setTabState] = useState<Tab>(readTab);
  const setTab = (v: Tab) => { setTabState(v); try { localStorage.setItem(TAB_KEY, v); } catch { /* sin storage: solo esta sesión */ } };
  useEffect(() => { if (focusHunt) setTabState("offers"); }, [focusHunt]);

  const [data, setData] = useState<MetricsData | null>(null);
  const [runs, setRuns] = useState<{ data?: HuntRunsData; error?: string } | null>(null);
  const [reports, setReports] = useState<{ data?: ReportInfo[]; error?: string } | null>(null);
  const [offers, setOffers] = useState<{ data?: Offer[]; error?: string } | null>(null);

  // Recarga al entrar y al recuperar foco: el agente pudo APPENDear un hunt, el runner terminar un paso o
  // hunt-report.mjs escribir el informe de la semana.
  const reload = useCallback(() => {
    loadMetrics().then((d) => setData(keepIfSame(d)));
    loadHuntRuns().then((r) => setRuns(keepIfSame(r.ok ? { data: r.data } : { error: r.error })));
    listReports().then((r) => setReports(keepIfSame(r.ok ? { data: r.data } : { error: r.error })));
    invoke<Offer[]>("read_offers").then((d) => setOffers(keepIfSame({ data: visibleOffers(d) })), (e) => setOffers({ error: String(e) }));
  }, []);
  useReloadOnFocus(reload);
  useLivePoll(reload);   // la fila de la búsqueda en curso y los tiempos de los carriles se actualizan solos

  const labels: Record<Tab, string> = { offers: t("me.tab.offers"), applied: t("me.tab.applied"), perf: t("me.tab.perf"), reports: t("me.tab.reports") };

  return (
    <div className="view">
      <header className="viewhead">
        <h1 className="viewhead__title">{t("nav.metrics")}</h1>
      </header>

      <div className="metrics">
        <Tabs value={tab} onChange={setTab} labels={labels} ariaLabel={t("me.tabs.label")} />
        <p className="metrics__tabdesc">{t(`me.tab.${tab}.desc`)}</p>

        <div role="tabpanel" id={`mtab-panel-${tab}`} aria-labelledby={`mtab-${tab}`} className="metrics__panel" tabIndex={0}>
          {tab === "offers" && (data === null
            ? <SkeletonRows rows={5} label={t("me.loading")} />
            : <OffersPanel data={data} onStartSearch={onStartSearch} focus={focusHunt ?? null} onFocus={(d) => onFocusHunt?.(d)} />)}
          {tab === "applied" && (offers === null
            ? <SkeletonRows rows={5} label={t("me.loading")} />
            : offers.error ? <ErrorState title={t("me.applied.error")} detail={offers.error} onRetry={reload} />
            : <AppliedPanel offers={offers.data!} onStartSearch={onStartSearch} />)}
          {tab === "perf" && (runs === null
            ? <SkeletonRows rows={5} label={t("me.loading")} />
            : runs.error ? <ErrorState title={t("me.perf.error")} detail={runs.error} onRetry={reload} />
            : <PerfPanel data={runs.data!} />)}
          {tab === "reports" && (reports === null
            ? <SkeletonRows rows={4} label={t("me.loading")} />
            : reports.error ? <ErrorState title={t("me.reports.listerror")} detail={reports.error} onRetry={reload} />
            : <ReportsPanel list={reports.data!} />)}
        </div>
      </div>
    </div>
  );
}

// ---------- Tabs: tablist accesible (flechas / Inicio / Fin, roving tabindex) ----------
function Tabs({ value, onChange, labels, ariaLabel }: { value: Tab; onChange: (v: Tab) => void; labels: Record<Tab, string>; ariaLabel: string }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.indexOf(value);
    const next = e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length]
      : e.key === "ArrowLeft" ? TABS[(i - 1 + TABS.length) % TABS.length]
      : e.key === "Home" ? TABS[0] : e.key === "End" ? TABS[TABS.length - 1] : null;
    if (!next) return;
    e.preventDefault();
    onChange(next);
    refs.current[next]?.focus();
  };
  return (
    <div className="mtabs" role="tablist" aria-label={ariaLabel} onKeyDown={onKey}>
      {TABS.map((k) => (
        <button
          key={k} id={`mtab-${k}`} ref={(el) => { refs.current[k] = el; }}
          role="tab" type="button" aria-selected={value === k} aria-controls={value === k ? `mtab-panel-${k}` : undefined} tabIndex={value === k ? 0 : -1}
          className={`mtabs__tab${value === k ? " mtabs__tab--active" : ""}`}
          onClick={() => onChange(k)}
        >
          {labels[k]}
        </button>
      ))}
    </div>
  );
}

// ---------- Ofertas (contenido previo: Actual / Anteriores) ----------
function OffersPanel({ data, onStartSearch, focus, onFocus }: {
  data: MetricsData; onStartSearch?: () => void; focus: string | null; onFocus: (date: string | null) => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<"current" | "previous">("current");

  // Actual = última fila; Anteriores = el resto. Los agregados se calculan SOLO sobre la pestaña visible.
  const { current, previous } = useMemo(() => splitHunts(data), [data]);
  // Una búsqueda concreta (desde la sidebar o el histórico): sus cifras SOLAS, con salida a la vista general.
  const focused = useMemo(() => (focus ? data.hunts.find((h) => h.date === focus) ?? null : null), [data, focus]);
  const view = focused ? { hunts: [focused] } : tab === "current" ? current : previous;
  // Canales = los fijos + los extra vistos en TODO el log (misma lista de barras en ambas pestañas).
  const sources = useMemo(() => sourcesOf(data), [data]);
  const stats = useMemo(() => ({
    queries: totalQueries(view),
    found: totalFound(view),
    real: totalReal(view),
    tokens: totalTokens(view),
    active: activeSources(view),
    bySource: realBySource(view, sources),
  }), [view, sources]);

  // Escala del chart: el máximo por canal (evita dividir por 0 cuando no hay datos).
  const maxSource = Math.max(1, ...sources.map((s) => stats.bySource[s] ?? 0));

  // Consultas anteriores, la más reciente primero (el log guarda las más nuevas al final).
  const recent = useMemo(() => [...previous.hunts].reverse(), [previous.hunts]);
  const latest = current.hunts[0];

  if (!latest) {
    return <EmptyState title={t("me.empty.title")} body={t("me.empty.body")}
                       action={onStartSearch && { label: t("ch.quick.search"), onClick: onStartSearch }} />;
  }

  return (
    <div className="metrics__stack">
      {focused ? (
        <div className="metrics__focus">
          <button type="button" className="metrics__back" onClick={() => onFocus(null)}>← {t("me.focus.back")}</button>
          <p className="metrics__caption">
            {t("me.focus.caption").replace("{date}", formatTime(focused.date)).replace("{model}", focused.model)}
            <MismatchWarn h={focused} />
          </p>
        </div>
      ) : (
      <SegmentedControl
        ariaLabel={t("me.tab.offers")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "current", label: t("me.tab.current") },
          { value: "previous", label: `${t("me.tab.previous")} (${previous.hunts.length})` },
        ]}
      />
      )}

      {!focused && tab === "previous" && previous.hunts.length === 0 ? (
        <p className="metrics__sectionhint">{t("me.previous.empty")}</p>
      ) : (
      <>
      {!focused && tab === "current" && (
        <p className="metrics__caption">
          {t("me.current.caption").replace("{date}", formatTime(latest.date)).replace("{model}", latest.model)}
          <MismatchWarn h={latest} />
        </p>
      )}

      {/* Overview */}
      <section className="metrics__section" aria-label={t("me.stat.real")}>
        <div className="metrics__overview">
          {!focused && tab === "previous" && <Stat label={t("me.stat.queries")} value={String(stats.queries)} hint="" />}
          <Stat label={t("me.stat.found")} value={String(stats.found)} hint="" />
          <Stat label={t("me.stat.real")} value={String(stats.real)} hint="" accent />
          <Stat label={t("me.stat.tokens")} value={fmtTokens(stats.tokens)} hint="" />
          <Stat label={t("me.stat.sources")} value={String(stats.active)} hint={`/ ${sources.length}`} />
        </div>
      </section>

      {/* JobsBySourceChart — jobs reales por canal (fijos + conexiones nuevas) */}
      <section className="metrics__section" aria-label={t("me.chart.title")}>
        <div>
          <h2 className="metrics__sectiontitle">{t("me.chart.title")}</h2>
          <p className="metrics__sectionhint">
            {t(focused || tab === "current" ? "me.chart.hint.current" : "me.chart.hint.previous")} {t("me.chart.extra")}
          </p>
        </div>
        <div className="chart" role="list">
          {sources.map((s) => {
            const v = stats.bySource[s] ?? 0;
            const pct = Math.round((v / maxSource) * 100);
            return (
              <div key={s} className={`chart__row${v === 0 ? " chart__row--empty" : ""}`} role="listitem" aria-label={`${s}: ${v}`}>
                <span className="chart__name" title={s}>{s}</span>
                <span className="chart__track" aria-hidden="true">
                  <span className="chart__bar" style={{ width: `${Math.max(pct, v > 0 ? 4 : 0)}%` }} />
                </span>
                <span className="chart__val" aria-hidden="true">{v}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* QueryHistoryPanel — consultas anteriores */}
      {!focused && tab === "previous" && (
      <section className="metrics__section" aria-label={t("me.history.title")}>
        <div>
          <h2 className="metrics__sectiontitle">{t("me.history.title")}</h2>
          <p className="metrics__sectionhint">{t("me.history.hint")}</p>
        </div>
        <div className="qhistory">
          {recent.map((h, i) => (
            <button type="button" className="qhistory__row" key={`${h.date}-${i}`} onClick={() => onFocus(h.date)}
                    title={t("me.focus.open")}>
              <span className="qhistory__time">{formatTime(h.date)}</span>
              <span className="qhistory__model" title={h.model}>{h.model}</span>
              <span className="qhistory__tokens">{fmtTokens(h.tokens)} tok</span>
              <span className="qhistory__counts">
                <span className="qhistory__real">{h.real}</span>
                <span className="qhistory__sep">/</span>
                <span className="qhistory__total">{h.total}</span>
                <MismatchWarn h={h} />
              </span>
            </button>
          ))}
        </div>
      </section>
      )}
      </>
      )}
    </div>
  );
}

// Invariants of data/metrics.md over EVERY column (fixed + extra): per-source sum == real, real <= total.
function MismatchWarn({ h }: { h: Hunt }) {
  const t = useT();
  if (huntIsConsistent(h)) return null;
  const msg = t("me.history.mismatch").replace("{sum}", String(sourceSum(h)));
  return <span className="qhistory__warn" title={msg} role="img" aria-label={msg}>⚠</span>;
}

// ---------- Rendimiento (hunt-runner) ----------
const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "muted"> = {
  ok: "success", blocked: "danger", error: "danger", overload: "danger", "login-needed": "warning", paused: "warning",
  budget: "warning", "advisor-skip": "muted", "goal-skip": "muted", "nothing-to-do": "muted", running: "info", waiting: "info",
};
const VERDICT_TONE: Record<string, "success" | "warning" | "danger" | "info" | "muted"> = { run: "success", "local-only": "info", rotate: "warning", skip: "muted" };

function PerfPanel({ data }: { data: HuntRunsData }) {
  const t = useT();
  const days = useMemo(() => huntDays(data), [data]);
  const [picked, setPicked] = useState<string | null>(null);
  const [lo, hi] = TARGET_MINUTES;
  const target = (s: string) => s.replace("{min}", fmtMin(lo)).replace("{max}", fmtMin(hi));

  if (!days.length) return <EmptyState title={t("me.perf.empty.title")} body={t("me.perf.empty.body")} />;

  const day = days.find((d) => d.date === picked) ?? days[0];
  const trend = days.slice(0, 12);
  const scale = Math.max(hi * 1.15, ...trend.map((d) => d.duration));

  return (
    <div className="metrics__stack">
      <section className="metrics__section" aria-labelledby="perf-trend-title">
        <div>
          <h2 className="metrics__sectiontitle" id="perf-trend-title">{t("me.perf.trend.title")}</h2>
          <p className="metrics__sectionhint">{target(t("me.perf.trend.hint"))}</p>
        </div>
        <div className="perf-trend">
          {trend.map((d) => {
            const over = d.duration > hi;
            return (
              <button
                key={d.date} type="button" aria-pressed={d.date === day.date}
                className={`perf-trend__row${d.date === day.date ? " perf-trend__row--active" : ""}`}
                onClick={() => setPicked(d.date)}
                aria-label={`${d.date}: ${fmtMin(d.duration)} — ${over ? t("me.perf.over").replace("{n}", fmtMin(d.duration - hi)) : t("me.perf.within")}`}
              >
                <span className="perf-trend__date">{d.date}</span>
                <span className="perf-trend__track" aria-hidden="true">
                  <span className="perf-trend__band" style={{ left: `${(lo / scale) * 100}%`, width: `${((hi - lo) / scale) * 100}%` }} />
                  <span className={`perf-trend__bar${over ? " perf-trend__bar--over" : ""}`} style={{ width: `${Math.max(2, (d.duration / scale) * 100)}%` }} />
                </span>
                <span className="perf-trend__val" aria-hidden="true">{fmtMin(d.duration)}</span>
              </button>
            );
          })}
        </div>
      </section>

      <DayDetail day={day} days={days} onPick={setPicked} />
    </div>
  );
}

function DayDetail({ day, days, onPick }: { day: HuntDay; days: HuntDay[]; onPick: (d: string) => void }) {
  const t = useT();
  const [, hi] = TARGET_MINUTES;
  const over = day.duration > hi;
  const maxStep = Math.max(1, ...day.lanes.flatMap((l) => l.steps.map((s) => s.minutes || 0)));
  return (
    <section className="metrics__section" aria-labelledby="perf-day-title">
      <div className="perf-dayhead">
        <h2 className="metrics__sectiontitle" id="perf-day-title">{t("me.perf.engines.title")}</h2>
        <select className="input perf-dayhead__pick" value={day.date} onChange={(e) => onPick(e.target.value)} aria-label={t("me.perf.day")}>
          {days.map((d) => <option key={d.date} value={d.date}>{d.date}</option>)}
        </select>
        <span className={`pchip pchip--${over ? "warning" : "success"}`}>
          {fmtMin(day.duration)} · {over ? t("me.perf.over").replace("{n}", fmtMin(day.duration - hi)) : t("me.perf.within")}
        </span>
      </div>
      <p className="metrics__sectionhint">{t("me.perf.engines.hint")}</p>

      <div className="perf-lanes">
        {day.lanes.map((l) => (
          <div className="perf-lane" key={l.lane}>
            <div className="perf-lane__head">
              <span className="perf-lane__name">{t("me.perf.lane").replace("{lane}", l.lane)}</span>
              <span className="perf-lane__total">{t("me.perf.lane.total").replace("{wall}", fmtMin(l.wall)).replace("{busy}", fmtMin(l.busy))}</span>
            </div>
            <div role="list">
              {l.steps.map((s) => <StepRow key={s.id} s={s} max={maxStep} />)}
            </div>
          </div>
        ))}
      </div>

      <AdviceBlock day={day} />
    </section>
  );
}

function StepRow({ s, max }: { s: HuntStep; max: number }) {
  const t = useT();
  const tone = STATUS_TONE[s.status] ?? "muted";
  const label = statusLabel(t, s.status);
  return (
    <div className="perf-step" role="listitem" aria-label={`${s.id} (${s.channel}): ${fmtMin(s.minutes)} — ${label}`}>
      <span className="perf-step__name" title={s.why || undefined}>
        {s.id}<span className="perf-step__channel">{s.channel}</span>
      </span>
      <span className="perf-step__track" aria-hidden="true">
        <span className={`perf-step__bar perf-step__bar--${tone}`} style={{ width: `${s.minutes ? Math.max(3, (s.minutes / max) * 100) : 0}%` }} />
      </span>
      <span className="perf-step__val" aria-hidden="true">{s.minutes ? fmtMin(s.minutes) : "—"}</span>
      <span className={`pchip pchip--${tone}`} aria-hidden="true">{label}{s.exit != null && s.status !== "ok" ? ` · ${s.exit}` : ""}</span>
    </div>
  );
}

function AdviceBlock({ day }: { day: HuntDay }) {
  const t = useT();
  const a = day.advice;
  return (
    <div className="perf-advice">
      <div className="perf-lane__head">
        <span className="perf-lane__name">{t("me.perf.advice.title")}</span>
        {a && <span className={`pchip pchip--${a.confirmed ? "success" : "warning"}`}>{t(a.confirmed ? "me.perf.advice.confirmed" : "me.perf.advice.unconfirmed")}</span>}
      </div>
      {!a ? <p className="metrics__sectionhint">{t("me.perf.advice.none")}</p> : (
        <ul className="perf-advice__list">
          {Object.entries(a.channels).map(([c, v]) => (
            <li key={c} className="perf-advice__item" title={v.why}>
              <span className="perf-advice__channel">{c}</span>
              <span className={`pchip pchip--${VERDICT_TONE[v.verdict] ?? "muted"}`}>
                {verdictLabel(t, v.verdict)}{v.every ? ` · ${v.every} d` : ""}
              </span>
              <span className="perf-advice__why">{v.why}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const statusLabel = (t: (k: string) => string, s: string) => { const k = `me.status.${s}`; const v = t(k); return v === k ? s : v; };
const verdictLabel = (t: (k: string) => string, s: string) => { const k = `me.verdict.${s}`; const v = t(k); return v === k ? s : v; };

// ---------- Informes semanales ----------
// ---------- Postulaciones: empresas a las que te postulaste ----------
// Mapa de ofertas: aplicada [x] y lo que vino después (activa [>], contratado [+], rechazado [-]) → empresa + cargo.
// Web local: el método sale de las notas que escribe merge-offers ("enviado …" = lo envió GARY; "borrador …" + [x] =
// lo enviaste tú desde Borradores; "borrador …" + [ ] = sigue en Borradores).
const APPLIED: Offer["status"][] = ["aplicada", "activa", "contratado", "rechazado"];
type LocalMethod = "gary" | "you" | "draft";
function localMethod(o: Offer): LocalMethod | null {
  const notes = (o.meta ?? "").toLowerCase();
  if (o.status === "pendiente") return /borrador/.test(notes) ? "draft" : null;
  if (!APPLIED.includes(o.status)) return null;
  return /\benviado\b/.test(notes) ? "gary" : "you";
}
const dateIn = (o: Offer) => (o.meta?.match(/(?:enviado|borrador)\s+(\d{4}-\d{2}-\d{2})/i) ?? [])[1] ?? "";

function AppliedPanel({ offers, onStartSearch }: { offers: Offer[]; onStartSearch?: () => void }) {
  const t = useT();
  const map = offers.filter((o) => o.channel !== "Web local" && APPLIED.includes(o.status));
  const local = offers.filter((o) => o.channel === "Web local").map((o) => ({ o, m: localMethod(o) })).filter((x) => x.m)
    .sort((a, b) => dateIn(b.o).localeCompare(dateIn(a.o)));
  const sent = local.filter((x) => x.m !== "draft");
  const drafts = local.filter((x) => x.m === "draft");

  if (!map.length && !local.length) {
    return (
      <div className="metrics__stack">
        <EmptyState title={t("me.applied.empty.title")} body={t("me.applied.empty.body")}
                    action={onStartSearch && { label: t("ch.quick.search"), onClick: onStartSearch }} />
      </div>
    );
  }
  return (
    <div className="metrics__stack">
      <section className="metrics__section" aria-label={t("me.tab.applied")}>
        <div className="metrics__overview">
          <Stat label={t("me.applied.stat.total")} value={String(map.length + sent.length)} hint="" accent />
          <Stat label={t("me.applied.stat.map")} value={String(map.length)} hint="" />
          <Stat label={t("me.applied.stat.local")} value={String(sent.length)} hint="" />
          <Stat label={t("me.applied.stat.drafts")} value={String(drafts.length)} hint="" />
        </div>
      </section>

      <section className="metrics__section" aria-labelledby="applied-map">
        <div>
          <h2 className="metrics__sectiontitle" id="applied-map">{t("me.applied.map.title")}</h2>
          <p className="metrics__sectionhint">{t("me.applied.map.hint")}</p>
        </div>
        {map.length === 0 ? <p className="metrics__sectionhint">{t("me.applied.none")}</p> : (
          <table className="applied">
            <thead><tr><th scope="col">{t("me.applied.col.company")}</th><th scope="col">{t("me.applied.col.role")}</th><th scope="col">{t("me.applied.col.channel")}</th><th scope="col">{t("me.applied.col.status")}</th></tr></thead>
            <tbody>
              {map.map((o) => (
                <tr key={o.id}>
                  <td className="applied__company">{o.company}</td>
                  <td>{o.role}</td>
                  <td className="applied__mono">{o.channel || "—"}</td>
                  <td><StatusBox status={o.status} label={t(`of.status.${o.status}`)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="metrics__section" aria-labelledby="applied-local">
        <div>
          <h2 className="metrics__sectiontitle" id="applied-local">{t("me.applied.local.title")}</h2>
          <p className="metrics__sectionhint">{t("me.applied.local.hint")}</p>
        </div>
        {local.length === 0 ? <p className="metrics__sectionhint">{t("me.applied.none")}</p> : (
          <table className="applied">
            <thead><tr><th scope="col">{t("me.applied.col.company")}</th><th scope="col">{t("me.applied.col.method")}</th><th scope="col">{t("me.applied.col.date")}</th></tr></thead>
            <tbody>
              {[...sent, ...drafts].map(({ o, m }) => (
                <tr key={o.id} className={m === "draft" ? "applied__row--pending" : undefined}>
                  <td className="applied__company">{o.company}</td>
                  <td>{t(`me.applied.method.${m}`)}</td>
                  <td className="applied__mono">{dateIn(o) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function ReportsPanel({ list }: { list: ReportInfo[] }) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const [doc, setDoc] = useState<{ name: string; text?: string; error?: string } | null>(null);

  const openReport = useCallback((name: string) => {
    setOpen(name);
    setDoc(null);
    readReport(name).then((r) => setDoc(r.ok ? { name, text: r.data } : { name, error: r.error }));
  }, []);

  const hint = (
    <p className="metrics__sectionhint reports__hint">
      {t("me.reports.hint")} <code className="reports__cmd">node engines/hunt-report.mjs</code>
    </p>
  );

  if (!list.length) {
    return (
      <div className="metrics__stack">
        <EmptyState title={t("me.reports.empty.title")} body={t("me.reports.empty.body")} />
      </div>
    );
  }

  return (
    <div className="metrics__stack">
      <p className="metrics__intro">{t("me.reports.intro")}</p>
      {hint}
      <div className="reports">
        <nav className="reports__list" aria-label={t("me.reports.list")}>
          {list.map((r) => (
            <button
              key={r.name} type="button" aria-current={open === r.name ? "true" : undefined}
              className={`reports__item${open === r.name ? " reports__item--active" : ""}`}
              onClick={() => openReport(r.name)}
            >
              <span className="reports__week">{r.week}</span>
              {r.modified > 0 && <span className="reports__date">{new Date(r.modified).toISOString().slice(0, 10)}</span>}
            </button>
          ))}
        </nav>
        <div className="reports__reader" aria-live="polite">
          {!open ? <p className="metrics__sectionhint">{t("me.reports.select")}</p>
            : !doc ? <SkeletonRows rows={6} label={t("me.loading")} />
            : doc.error ? <ErrorState title={t("me.reports.error")} detail={doc.error} onRetry={() => openReport(doc.name)} />
            : <article className="report">{renderMarkdownLite(doc.text ?? "")}</article>}
        </div>
      </div>
    </div>
  );
}

// Markdown "lite" → nodos React (nunca innerHTML): títulos, listas, citas, tablas como bloque preformateado,
// **negrita** y `código`. Los comentarios HTML (la pista para el LM) se omiten.
function renderMarkdownLite(src: string): ReactNode[] {
  const lines = src.replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const out: ReactNode[] = [];
  let list: { sub: boolean; text: string }[] = [];
  let table: string[] = [];
  const flushList = () => {
    if (!list.length) return;
    out.push(<ul key={`ul${out.length}`} className="report__list">{list.map((li, i) => <li key={i} className={li.sub ? "report__li--sub" : undefined}>{inline(li.text)}</li>)}</ul>);
    list = [];
  };
  const flushTable = () => {
    if (!table.length) return;
    out.push(<pre key={`pre${out.length}`} className="report__table" tabIndex={0}>{table.join("\n")}</pre>);
    table = [];
  };
  const flush = () => { flushList(); flushTable(); };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const li = /^(\s*)[-*] (.*)$/.exec(line);
    if (/^\s*\|/.test(line)) { flushList(); table.push(line.trim()); continue; }
    if (li) { flushTable(); list.push({ sub: li[1].length >= 2, text: li[2] }); continue; }
    flush();
    if (!line.trim()) continue;
    const h = /^(#{1,4}) (.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      out.push(level === 1 ? <h3 key={out.length} className="report__h1">{inline(h[2])}</h3>
        : level === 2 ? <h4 key={out.length} className="report__h2">{inline(h[2])}</h4>
        : <h5 key={out.length} className="report__h3">{inline(h[2])}</h5>);
    } else if (line.startsWith("> ")) out.push(<p key={out.length} className="report__quote">{inline(line.slice(2))}</p>);
    else out.push(<p key={out.length} className="report__p">{inline(line)}</p>);
  }
  flush();
  return out;
}
function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong>
    : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code>
    : part.replace(/^_\((.*)\)_$/, "($1)"));
}

// ---------- utilidades ----------
// Tarjeta de resumen (cifra en mono).
function Stat({ label, value, hint, accent }: { label: string; value: string; hint: string; accent?: boolean }) {
  return (
    <div className={`statcard${accent ? " statcard--accent" : ""}`}>
      <span className="statcard__label">{label}</span>
      <span className="statcard__value">
        {value}{hint && <span className="statcard__hint">{hint}</span>}
      </span>
    </div>
  );
}

// 12345 → "12.3k" · 1200000 → "1.2M" (cifras de tokens compactas).
function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

// 85 → "1 h 25 min" · 9.4 → "9 min" (duraciones estables, sin locale).
function fmtMin(m: number): string {
  const n = Math.round(m || 0);
  return n >= 60 ? `${Math.floor(n / 60)} h ${String(n % 60).padStart(2, "0")} min` : `${n} min`;
}

// "2026-07-02T11:05" → "2026-07-02 · 11:05" (formato estable, sin locale).
function formatTime(iso: string): string {
  const [d, t] = iso.split("T");
  return t ? `${d} · ${t}` : d;
}
