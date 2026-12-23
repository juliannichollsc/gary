// GARY 🐾 — Intro / splash (spec 00, components.md §E2). The app entry: the desktop-app boot moment.
// One of 20 boot loops of the husky plays while the wordmark rises — 4 styles (original 16-bit · chibi · pixel isotipo ·
// flat geometric) × 5 scenes, picked AT RANDOM per launch and never the same as last time (owner request 2026-12-23;
// public/intro/*, src/intro-gifs.json, built by scripts/make-intro-gifs.py) — then we route forward (Onboarding if the
// user is new, else Chat). GSAP boot wrapped in matchMedia so it honors prefers-reduced-motion (design-system §5).
import { useRef, useState } from "react";
import INTROS from "../intro-gifs.json";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { ISOTIPO_SRC } from "../components/ui";
import { useT } from "../i18n";

gsap.registerPlugin(useGSAP);

type Intro = { style: string; scene: string; src: string; ms: number; smooth: boolean };
const LS_LAST = "gary-intro-last";
// Random loop, never the previous one (storage may be unavailable → just random).
function pickIntro(): Intro {
  const all = INTROS as Intro[];
  let last = "";
  try { last = localStorage.getItem(LS_LAST) ?? ""; } catch { /* no storage */ }
  const pool = all.length > 1 ? all.filter((x) => x.src !== last) : all;
  const pick = pool[Math.floor(Math.random() * pool.length)] ?? { style: "original", scene: "pelota", src: "/gary-loading.gif", ms: 3360, smooth: false };
  try { localStorage.setItem(LS_LAST, pick.src); } catch { /* no storage */ }
  return pick;
}

export function IntroView({ onEnter }: { onEnter: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const t = useT();
  const [intro] = useState(pickIntro);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();

      // Full motion: the loading GIF pops in, wordmark + copy rise, and we hold for one full loop
      // (~3.4 s, the GIF's length) before entering.
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({ defaults: { ease: "power2.out" }, onComplete: onEnter });
        tl.from(".intro__loader", { opacity: 0, scale: 0.92, duration: 0.4 })
          .from(".intro__word", { opacity: 0, y: 10, duration: 0.42 }, "-=0.14")
          .from(".intro__tag", { opacity: 0, y: 8, duration: 0.36 }, "-=0.22")
          .from(".intro__sub", { opacity: 0, duration: 0.3 }, "-=0.18")
          .to({}, { duration: Math.max(1.6, intro.ms / 1000 - 1.0) }); // let the chosen loop finish before routing forward
      });

      // Reduced motion: no movement, just show and route after a short, calm delay.
      mm.add("(prefers-reduced-motion: reduce)", () => {
        const call = gsap.delayedCall(0.7, onEnter);
        return () => call.kill();
      });

      return () => mm.revert();
    },
    { scope: root }
  );

  return (
    <div className="intro" ref={root}>
      <div className="intro__center">
        <img className={`intro__loader ${intro.smooth ? "intro__loader--smooth" : ""}`} src={intro.src} alt={t("intro.loading")}
             draggable={false} data-style={intro.style} data-scene={intro.scene} />
        {/* Reduced motion: the static isotipo replaces the animated loop (swapped in CSS). */}
        <span className="intro__mark">
          <img src={ISOTIPO_SRC} alt="" draggable={false} />
        </span>
        <h1 className="intro__word">GARY</h1>
        <p className="intro__tag">{t("brand.tagline")}</p>
        <p className="intro__sub">{t("intro.sub")}</p>
      </div>
      <button className="intro__skip" onClick={onEnter}>{t("intro.enter")}</button>
    </div>
  );
}
