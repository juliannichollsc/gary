// GARY 🐾 — Entrevistas: the offers whose process is ACTIVE ([>] in data/offers-master.md — the company replied /
// interviews are running). Each card hands off to the CHAT/supervisor with a ready prompt (skill `interview-prep`):
// a prep pack for THIS offer built from the user's NotebookLM RAG + the kit that was sent, or a mock interview.
// Same contract as "Preparar aplicación": the prompt is PREFILLED in the composer, the user reviews and sends.
// Candidate-agnostic: the view only reads the offers map (company, role, url, files) — no candidate data here.
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, ScoreMeter, StatusBox } from "../components/ui";
import { EmptyState, ErrorState, SkeletonRows } from "../components/states";
import { File, ExternalLink } from "../icons";
import { referralLinks, setOfferStatus, type Offer } from "./OffersView";
import { useReloadOnFocus } from "../hooks";
import { useToast } from "../toast";
import { useT } from "../i18n";

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function InterviewsView({ onPrepare, onMock, onOpenOffers }: {
  onPrepare: (o: Offer) => void;
  onMock: (o: Offer) => void;
  onOpenOffers: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (!inTauri()) { setLoading(false); return; }
    invoke<Offer[]>("read_offers")
      .then((o) => { setOffers(o ?? []); setError(null); })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);
  useReloadOnFocus(reload);
  useEffect(() => {
    if (!loading) return;
    const id = window.setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(id);
  }, [loading]);

  const active = useMemo(() => offers.filter((o) => o.status === "activa").sort((a, b) => b.score - a.score), [offers]);
  const closed = useMemo(() => ({
    hired: offers.filter((o) => o.status === "contratado").length,
    rejected: offers.filter((o) => o.status === "rechazado").length,
  }), [offers]);

  const open = (path: string) => invoke("open_path", { path }).catch((e) => toast.show({ type: "danger", message: `${t("toast.open.failed")}: ${e}` }));
  const close = (o: Offer, status: "contratado" | "rechazado") => {
    setOfferStatus(o, status)
      .then(() => { setOffers((l) => l.map((x) => (x.id === o.id ? { ...x, status } : x))); toast.show({ type: "success", message: `${o.company}: ${t(`of.status.${status}`)}` }); })
      .catch((e) => { toast.show({ type: "danger", message: `${t("of.status.failed")}: ${e}` }); reload(); });
  };

  let content;
  if (error) content = <ErrorState title={t("of.error.title")} detail={error} onRetry={() => { setLoading(true); reload(); }} />;
  else if (loading) content = slow ? <SkeletonRows label={t("common.loading")} /> : null;
  else if (active.length === 0) content = <EmptyState title={t("iv.empty.title")} body={t("iv.empty.body")} action={{ label: t("iv.empty.action"), onClick: onOpenOffers }} />;
  else content = (
    <ul className="interviews__list">
      {active.map((o) => (
        <li key={o.id} className="ivcard">
          <div className="ivcard__head">
            <div className="ivcard__title">
              <h2 className="ivcard__company">{o.company}</h2>
              <p className="ivcard__role">{o.role}</p>
            </div>
            <ScoreMeter score={o.score} />
          </div>
          <div className="ivcard__facts">
            <StatusBox status={o.status} label={t(`of.status.${o.status}`)} />
            <span className="offerdrawer__channel">{o.channel}</span>
            {o.meta && <span className="ivcard__meta">{o.meta}</span>}
          </div>
          <div className="ivcard__files">
            <span className="ivcard__label">{t("iv.sent")}</span>
            {o.cvPath || o.coverPath ? (
              <>
                {o.cvPath && <button className="offerdrawer__link" onClick={() => open(o.cvPath!)}><File width={13} height={13} aria-hidden /> {t("iv.sent.cv")}</button>}
                {o.coverPath && <button className="offerdrawer__link" onClick={() => open(o.coverPath!)}><File width={13} height={13} aria-hidden /> {t("iv.sent.cover")}</button>}
              </>
            ) : <span className="ivcard__muted">{t("iv.sent.none")}</span>}
            <button className="offerdrawer__link" onClick={() => open(o.url)}>{t("of.detail.viewoffer")} <ExternalLink width={13} height={13} aria-hidden /></button>
            <button className="offerdrawer__link" onClick={() => open(referralLinks(o).team)}>{t("of.detail.referral.team")} <ExternalLink width={13} height={13} aria-hidden /></button>
          </div>
          <div className="ivcard__actions">
            <Button variant="primary" size="sm" onClick={() => onPrepare(o)}>{t("iv.prepare")}</Button>
            <Button variant="secondary" size="sm" onClick={() => onMock(o)}>{t("iv.mock")}</Button>
            <span className="ivcard__spacer" />
            <Button variant="ghost" size="sm" onClick={() => close(o, "contratado")}>{t("iv.hired")}</Button>
            <Button variant="ghost" size="sm" onClick={() => close(o, "rechazado")}>{t("iv.rejected")}</Button>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="view interviews">
      <header className="viewhead">
        <h1 className="viewhead__title">{t("nav.interviews")}</h1>
      </header>
      <div className="interviews__body">
        <p className="interviews__intro">{t("iv.intro")}</p>
        {!loading && !error && (
          <p className="interviews__summary" aria-live="polite">
            <strong>{active.length}</strong> {t("iv.count.active")} · <strong>{closed.hired}</strong> {t("iv.count.hired")} · <strong>{closed.rejected}</strong> {t("iv.count.rejected")}
          </p>
        )}
        {content}
      </div>
    </div>
  );
}
