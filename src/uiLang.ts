// GARY 🐾 — tell the terminal LMs which language GARY's interface is in (owner request 2026-12-23): whatever CLI the user
// starts (Claude, Gemini, OpenCode…), in one terminal or in the parallel ones, it answers in that language. At boot and on
// every change (Ajustes / Onboarding) we run engines/ui-lang.mjs → output/gary-ui.json + output/gary-lang.md, which
// CLAUDE.md / AGENTS.md import. A cheap local check (no re-render): only when the language actually changed.
import { invoke } from "@tauri-apps/api/core";
import { getLang } from "./i18n";

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
let last = "";
export function syncUiLang(): void {
  const lang = getLang();
  if (!inTauri() || lang === last) return;
  last = lang;
  invoke("run_engine", { name: "ui-lang", args: ["--set", lang] }).catch(() => { last = ""; });
}

if (typeof window !== "undefined") {
  syncUiLang();                              // boot (this module is loaded with Ajustes, which App loads at start)
  window.setInterval(syncUiLang, 2000);      // a language change anywhere (Ajustes or Onboarding)
}
