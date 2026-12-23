// GARY 🐾 — "Husky en los avisos" (owner choice 2026-12-23): OPTIONAL personalization. Off (default) = the event cards of
// the chat keep their plain icons; on = the animated husky (public/sprites/*, scripts/make-action-sprites.py) replaces
// each icon. Pure CSS (`:root[data-ev-sprites]` in app.css) — the chat itself does not change. Remembered per device.
import type { Lang } from "./i18n";

const LS = "gary-ev-sprites";
export function readEvSprites(): boolean {
  try { return localStorage.getItem(LS) === "on"; } catch { return false; }
}
export function applyEvSprites(on: boolean): void {
  const root = document.documentElement;
  if (on) root.setAttribute("data-ev-sprites", ""); else root.removeAttribute("data-ev-sprites");
  try { localStorage.setItem(LS, on ? "on" : "off"); } catch { /* sin storage: sólo esta sesión */ }
}

export const EV_SPRITES_TEXT: Record<Lang, { title: string; desc: string; label: string; states: [string, string, string, string]; sample: string; sampleSub: string }> = {
  es: { title: "Husky en los avisos", desc: "Muestra al husky animado en vez de los íconos en las tarjetas de avisos del chat (buscando, listo, necesita tu respuesta, en pausa). Desactivado: íconos simples.", label: "Mostrar al husky en los avisos", states: ["Buscando", "Listo", "Necesita tu respuesta", "En pausa"], sample: "LinkedIn: 9 ofertas listas", sampleSub: "Así se verá el aviso en el chat" },
  en: { title: "Husky in notices", desc: "Shows the animated husky instead of the icons on the chat's notice cards (searching, done, needs your answer, paused). Off: plain icons.", label: "Show the husky in notices", states: ["Searching", "Done", "Needs your answer", "Paused"], sample: "LinkedIn: 9 offers ready", sampleSub: "How the notice will look in the chat" },
  pt: { title: "Husky nos avisos", desc: "Mostra o husky animado no lugar dos ícones nos cartões de aviso do chat (buscando, pronto, precisa da sua resposta, em pausa). Desativado: ícones simples.", label: "Mostrar o husky nos avisos", states: ["Buscando", "Pronto", "Precisa da sua resposta", "Em pausa"], sample: "LinkedIn: 9 vagas prontas", sampleSub: "Assim o aviso aparecerá no chat" },
  de: { title: "Husky in Hinweisen", desc: "Zeigt den animierten Husky statt der Symbole auf den Hinweiskarten des Chats (sucht, fertig, braucht deine Antwort, pausiert). Aus: einfache Symbole.", label: "Husky in Hinweisen zeigen", states: ["Sucht", "Fertig", "Braucht deine Antwort", "Pausiert"], sample: "LinkedIn: 9 Angebote bereit", sampleSub: "So sieht der Hinweis im Chat aus" },
  zh: { title: "提示中的哈士奇", desc: "在聊天提示卡片上用动画哈士奇代替图标（搜索中、完成、需要你的回答、暂停）。关闭：简单图标。", label: "在提示中显示哈士奇", states: ["搜索中", "完成", "需要你的回答", "已暂停"], sample: "LinkedIn：9 个职位已就绪", sampleSub: "提示在聊天中的样子" },
};

// Al cargar el módulo (lo importa Ajustes, que App carga al arrancar): la preferencia recordada, antes del primer render.
if (typeof document !== "undefined") applyEvSprites(readEvSprites());
