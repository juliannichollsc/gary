// GARY — PTY bridge core.
// The chat IS the terminal: we spawn the user's chosen AI coding CLI (gemini/claude/opencode…)
// inside a pseudo-terminal, stream its output to the webview (xterm.js), and pipe user input
// back to its stdin. The CLI loads GARY's .claude/skills + agents + docs/operating-rules.md,
// so 100% of the agent brain is reused — GARY only provides the chat shell.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod data;
mod engines;
mod hunt;
mod ingest;
mod proc;
mod settings;
mod workspace;

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, PtySize, MasterPty};
use tauri::{Emitter, Manager, State};
use engines::{EngineState, resolve_cwd, run_engine, stop_engine, stop_all_engines};
use settings::{
    BrowserState, get_settings, set_settings, save_api_key, has_api_key, source_keys_status, save_source_key, delete_source_key,
    browser_status, start_browser, stop_browser,
    list_browsers, open_in_browser, check_login, open_path,
};
use data::{read_metrics, read_offers, set_offer_status, read_role_map, get_onboarding, set_onboarding};
use hunt::{read_hunt_runs, list_reports, read_report};
use ingest::{save_cv, start_ingest, notebooklm_status, connect_notebooklm, save_context, add_context_source};

// One chat = one PTY session (2026-12-22: "+ Nueva búsqueda" opens another terminal). Each session keeps its
// writer, master (resize) and a killer so closing a chat really ends its shell + the agent inside it.
struct PtySession {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}
#[derive(Default)]
struct PtyState {
    sessions: Mutex<HashMap<u32, PtySession>>,
    next_id: AtomicU32,
}
// Machine budget: every chat can run a full agent CLI (hundreds of MB each) — cap the open terminals.
const MAX_SESSIONS: usize = 3;

#[derive(Clone, serde::Serialize)]
struct PtyData { session: u32, data: String }
#[derive(Clone, serde::Serialize)]
struct PtyExit { session: u32 }

// Project-root / cwd resolution is shared with the engine orchestrator — see `engines::resolve_cwd`
// (the spawned CLI *and* the bots must run with CWD = project root so `.claude/` + engine assets load).

// Shared PTY wiring: spawn `cmd` in a fresh pseudo-terminal rooted at `cwd`, register it as a new session and
// stream the child's output to the frontend as "pty://data" {session, data} events ("pty://exit" {session} at
// the end). Both `open_terminal` (the system shell — the default boot path) and `spawn_cli` funnel through here.
fn spawn_in_pty(app: tauri::AppHandle, state: &State<PtyState>, mut cmd: CommandBuilder, cwd: &str) -> Result<u32, String> {
    if state.sessions.lock().unwrap().len() >= MAX_SESSIONS {
        return Err(format!("máximo {MAX_SESSIONS} terminales abiertas — cierra una"));
    }
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize { rows: 40, cols: 120, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;

    cmd.cwd(resolve_cwd(cwd));
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave); // only the child holds the slave → EOF on the reader when it exits

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    state.sessions.lock().unwrap().insert(id, PtySession { writer, master: pair.master, killer: child.clone_killer() });

    // Stream PTY output → frontend; on EOF reap the child and forget the session.
    std::thread::spawn(move || {
        let mut child = child;
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => { let _ = app.emit("pty://data", PtyData { session: id, data: String::from_utf8_lossy(&buf[..n]).to_string() }); }
            }
        }
        let _ = child.wait();
        app.state::<PtyState>().sessions.lock().unwrap().remove(&id);
        let _ = app.emit("pty://exit", PtyExit { session: id });
    });
    Ok(id)
}

// Pick the system shell for the current OS. Windows: $ComSpec (usually cmd.exe) → powershell.exe.
// Unix: $SHELL → /bin/bash. This is what the chat terminal boots — NO LLM is preloaded; the user
// (or a launch chip) types `claude` / `gemini` / `opencode` to start their agent.
fn system_shell() -> String {
    if cfg!(windows) {
        std::env::var("ComSpec").unwrap_or_else(|_| "powershell.exe".to_string())
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string())
    }
}

// Open the system shell in a PTY rooted at the project root ("." → resolve_cwd → project root),
// so any CLI the user launches from it loads GARY's `.claude/` skills + agents. This is the boot path.
// Returns the new session id (one per chat).
#[tauri::command]
fn open_terminal(app: tauri::AppHandle, state: State<PtyState>) -> Result<u32, String> {
    let mut cmd = CommandBuilder::new(system_shell());
    // Linux/macOS: a GUI launched from the app menu has no TERM → TUIs (claude/gemini) render broken.
    // xterm.js speaks xterm-256color + truecolor.
    if cfg!(unix) {
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
    }
    spawn_in_pty(app, &state, cmd, ".")
}

// Linux/macOS: an app launched from the desktop menu (.desktop / AppImage) inherits the session's
// minimal PATH, NOT the one from ~/.bashrc / ~/.profile — so `node` (nvm), `npx`, `claude`
// (~/.local/bin), `gemini` (npm global) are not found by the engines, the NotebookLM ingest, or the
// chat shell. Ask the user's login+interactive shell for its PATH once at startup and adopt it.
// Windows reads PATH from the registry for GUI apps, so it's a no-op there.
#[cfg(unix)]
fn import_login_shell_path() {
    const MARK: &str = "__GARY_PATH__=";
    let Ok(out) = std::process::Command::new(system_shell())
        .args(["-ilc", &format!("printf '{MARK}%s' \"$PATH\"")])
        .stdin(std::process::Stdio::null())
        .output()
    else { return };
    let stdout = String::from_utf8_lossy(&out.stdout);
    if let Some(path) = stdout.rsplit_once(MARK).map(|(_, p)| p.trim()) {
        if path.contains('/') {
            std::env::set_var("PATH", path);
        }
    }
}

// Linux: a terminal inside the VS Code *snap* leaks the snap's GTK/GIO env (GSETTINGS_SCHEMA_DIR,
// GTK_PATH, XDG_DATA_DIRS, …) into child processes. WebKitGTK then loads the snap's stale GSettings
// schemas and aborts at startup ("Settings schema 'org.gnome.settings-daemon.plugins.xsettings' does
// not contain a key named 'antialiasing'"). The snap saves every original value as `<VAR>_VSCODE_SNAP_ORIG`
// (empty = was unset), so restore those before GTK initializes. No-op outside that terminal.
#[cfg(target_os = "linux")]
fn restore_vscode_snap_env() {
    const SUFFIX: &str = "_VSCODE_SNAP_ORIG";
    let saved: Vec<(String, String)> = std::env::vars()
        .filter_map(|(k, v)| k.strip_suffix(SUFFIX).map(|base| (base.to_string(), v)))
        .collect();
    for (var, orig) in saved {
        if orig.is_empty() { std::env::remove_var(&var); } else { std::env::set_var(&var, orig); }
    }
}

// Spawn a concrete CLI (e.g. "gemini", "claude", "opencode") in a PTY rooted at `cwd`. Kept for
// explicit launches; the boot path uses `open_terminal` instead so no LLM is preloaded.
// SECURITY (audit 2026-12-09): only the supported terminal LMs, by bare name (resolved on PATH), and only inside
// the project root — the webview must never be able to launch an arbitrary program or path.
const ALLOWED_CLIS: [&str; 6] = ["claude", "gemini", "opencode", "codex", "qwen", "crush"];
#[tauri::command]
fn spawn_cli(app: tauri::AppHandle, state: State<PtyState>, program: String, args: Vec<String>, cwd: String) -> Result<u32, String> {
    if !ALLOWED_CLIS.contains(&program.as_str()) {
        return Err(format!("CLI no soportada: {program:?} (permitidas: {})", ALLOWED_CLIS.join(", ")));
    }
    let root = engines::project_root();
    let dir = engines::resolve_cwd(&cwd);
    if !dir.starts_with(&root) || cwd.contains("..") { return Err("cwd fuera del proyecto".into()); }
    let mut cmd = CommandBuilder::new(program);
    cmd.args(args);
    spawn_in_pty(app, &state, cmd, &cwd)
}

// User keystrokes / input from the chat box → that chat's CLI stdin. An unknown/closed session is a no-op.
#[tauri::command]
fn write_stdin(state: State<PtyState>, session: u32, data: String) -> Result<(), String> {
    if let Some(s) = state.sessions.lock().unwrap().get_mut(&session) {
        s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        s.writer.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn resize_pty(state: State<PtyState>, session: u32, rows: u16, cols: u16) -> Result<(), String> {
    if let Some(s) = state.sessions.lock().unwrap().get(&session) {
        s.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Webview (re)load: the chats of the previous page instance are gone, but their PTYs would still count against
// MAX_SESSIONS — the frontend calls this ONCE at boot, before opening its first terminal.
#[tauri::command]
fn close_all_terminals(state: State<PtyState>) -> Result<(), String> {
    for (_, mut s) in state.sessions.lock().unwrap().drain() {
        let _ = s.killer.kill();
    }
    Ok(())
}

// Close a chat: kill its shell (and the agent CLI inside it). The reader thread then emits "pty://exit".
#[tauri::command]
fn close_terminal(state: State<PtyState>, session: u32) -> Result<(), String> {
    if let Some(mut s) = state.sessions.lock().unwrap().remove(&session) {
        let _ = s.killer.kill();
    }
    Ok(())
}

fn main() {
    #[cfg(target_os = "linux")]
    restore_vscode_snap_env();
    #[cfg(unix)]
    import_login_shell_path();

    tauri::Builder::default()
        .manage(PtyState::default())
        .manage(BrowserState::default())
        .manage(EngineState::default())
        .setup(|app| {
            // Installed app: materialize GARY's context into a writable workspace (no-op in dev).
            workspace::bootstrap(app);
            // Engines read the Rendimiento level from the workspace (machine budget) — export it at launch.
            if let Ok(s) = get_settings(app.handle().clone()) { settings::export_runtime(&s); }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_terminal, close_terminal, close_all_terminals, spawn_cli, write_stdin, resize_pty,
            get_settings, set_settings, save_api_key, has_api_key, source_keys_status, save_source_key, delete_source_key,
            browser_status, start_browser, stop_browser,
            list_browsers, open_in_browser, check_login, open_path,
            read_metrics, read_offers, set_offer_status, read_role_map, get_onboarding, set_onboarding,
            read_hunt_runs, list_reports, read_report,
            save_cv, start_ingest, notebooklm_status, connect_notebooklm,
            save_context, add_context_source,
            run_engine, stop_engine, stop_all_engines
        ])
        .run(tauri::generate_context!())
        .expect("error while running GARY");
}
