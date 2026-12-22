// GARY 🐾 — terminales huérfanas. Al CARGAR la página (arranque o recarga del webview) las sesiones PTY de la carga
// anterior siguen vivas en el core y contarían contra el tope de chats (MAX_SESSIONS en src-tauri/src/main.rs). Este
// módulo se evalúa UNA vez por carga (main.tsx lo importa primero; no se re-evalúa al editar ChatView en dev), cierra
// esas huérfanas y ChatView espera la promesa antes de abrir su terminal.
import { invoke } from "@tauri-apps/api/core";

export const orphansClosed: Promise<unknown> = invoke("close_all_terminals").catch(() => undefined);
