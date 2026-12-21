// GARY — settings store, OS keychain, and automation-browser control (spec 02).
// Non-secret prefs live in a JSON file under the app config dir; the API key lives ONLY in the OS
// keychain (never on disk). The browser is the dedicated debug Chrome for CDP sourcing/applying.
use std::path::{Path, PathBuf};
use std::process::{Child, Command};

use crate::proc::hide_console;
use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    // GARY NO guarda modelo/CLI ni API key (el chat es terminal libre). Solo: navegador + puerto + rendimiento.
    #[serde(default = "default_browser")]
    pub browser: String,          // navegador de automatización elegido (chrome/edge/brave/chromium)
    #[serde(default = "default_port")]
    pub browser_port: u16,
    #[serde(default = "default_perf")]
    pub performance: String,      // fuentes distintas en paralelo (very_low..very_high)
}
fn default_browser() -> String { "chrome".into() }
fn default_port() -> u16 { 9333 }
fn default_perf() -> String { "medium".into() }
impl Default for Settings {
    fn default() -> Self {
        Settings { browser: default_browser(), browser_port: default_port(), performance: default_perf() }
    }
}

#[derive(Default)]
pub struct BrowserState { pub child: Mutex<Option<Child>> }

fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

#[tauri::command]
pub fn get_settings(app: tauri::AppHandle) -> Result<Settings, String> {
    let path = settings_path(&app)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => serde_json::from_str(&s).map_err(|e| e.to_string()),
        Err(_) => Ok(Settings::default()), // first run
    }
}

#[tauri::command]
pub fn set_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), String> {
    let path = settings_path(&app)?;
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())?;
    export_runtime(&settings);
    Ok(())
}

// Mirror the machine-facing prefs into the workspace so the engines (engines/_machine-guard.mjs) obey the
// Rendimiento level: output/gary-settings.json = { performance, browserPort }. Best-effort.
pub fn export_runtime(s: &Settings) {
    let dir = project_root().join("output");
    let _ = std::fs::create_dir_all(&dir);
    let json = serde_json::json!({ "performance": s.performance, "browserPort": s.browser_port });
    let _ = std::fs::write(dir.join("gary-settings.json"), json.to_string());
}

// --- API key in the OS keychain (service "gary", account "api-key-<cli>") ---
fn key_entry(cli: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("gary", &format!("api-key-{cli}")).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_api_key(cli: String, key: String) -> Result<bool, String> {
    key_entry(&cli)?.set_password(&key).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn has_api_key(cli: String) -> Result<bool, String> {
    match key_entry(&cli)?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

// --- Optional job-source API keys (docs/api-keys.md) — owner decision 2026-12-15: a USER-ONLY FILE, not the keychain.
// They are free, rate-capped, revocable keys; the keychain made Linux prompt (locked "login" keyring) and froze the
// UI. File = <config dir>/gary/source-keys.json (Unix 0600), outside the project (never committed), read directly by
// engines/providers/_source-keys.mjs (never exported to the chat terminal's env) and denied to the runtime CLI in
// .claude/settings.json. The LLM CLI key stays in the keychain.
// Jooble keys are per country site (2026-12-17): `jooble` = jooble.org, `jooble_<cc>` = <cc>.jooble.org (same list as
// engines/providers/_source-keys.mjs JOOBLE_COUNTRIES). Reed = UK, the user's own free key.
const SOURCE_KEY_IDS: &[&str] = &["jooble", "jooble_co", "jooble_mx", "jooble_ar", "jooble_cl", "jooble_pe", "jooble_ec", "jooble_ve",
    "jooble_uy", "jooble_pa", "jooble_cr", "jooble_br", "jooble_es", "jooble_uk", "jooble_ca", "jooble_de", "jooble_fr", "jooble_nl",
    "jooble_it", "jooble_ie", "jooble_pt", "jooble_au", "jooble_in", "reed"];

pub fn source_keys_path() -> PathBuf {
    if let Ok(p) = std::env::var("GARY_SOURCE_KEYS_FILE") { return PathBuf::from(p); }
    let base = if cfg!(windows) {
        std::env::var("APPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir())
    } else {
        std::env::var("XDG_CONFIG_HOME").map(PathBuf::from).ok()
            .or_else(|| std::env::var("HOME").ok().map(|h| PathBuf::from(h).join(".config")))
            .unwrap_or_else(std::env::temp_dir)
    };
    base.join("gary").join("source-keys.json")
}

fn read_source_keys() -> serde_json::Map<String, serde_json::Value> {
    std::fs::read_to_string(source_keys_path()).ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn write_source_keys(map: &serde_json::Map<String, serde_json::Value>) -> Result<(), String> {
    // Keys of sources GARY no longer uses (e.g. Adzuna, dropped 2026-12-15) are not written back.
    let map: serde_json::Map<String, serde_json::Value> = map.iter()
        .filter(|(k, _)| SOURCE_KEY_IDS.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect();
    let path = source_keys_path();
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    let body = serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    { use std::os::unix::fs::OpenOptionsExt; opts.mode(0o600); }
    let mut f = opts.open(&path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    { use std::os::unix::fs::PermissionsExt; let _ = f.set_permissions(std::fs::Permissions::from_mode(0o600)); }
    use std::io::Write;
    f.write_all(body.as_bytes()).map_err(|e| e.to_string())
}

fn known_source(id: &str) -> Result<(), String> {
    if SOURCE_KEY_IDS.contains(&id) { Ok(()) } else { Err(format!("unknown source key: {id}")) }
}

// Which keys are saved (never returns the values).
#[tauri::command]
pub fn source_keys_status() -> serde_json::Value {
    let map = read_source_keys();
    serde_json::Value::Object(SOURCE_KEY_IDS.iter()
        .map(|id| (id.to_string(), serde_json::Value::Bool(map.get(*id).and_then(|v| v.as_str()).map_or(false, |v| !v.is_empty()))))
        .collect())
}

#[tauri::command]
pub fn save_source_key(id: String, key: String) -> Result<bool, String> {
    known_source(&id)?;
    let key = key.trim();
    if key.is_empty() || key.len() > 128 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("invalid key format".into());
    }
    let mut map = read_source_keys();
    map.insert(id, serde_json::Value::String(key.to_string()));
    write_source_keys(&map)?;
    Ok(true)
}

#[tauri::command]
pub fn delete_source_key(id: String) -> Result<bool, String> {
    known_source(&id)?;
    let mut map = read_source_keys();
    if map.remove(&id).is_some() { write_source_keys(&map)?; }
    Ok(true)
}

// --- Automation browser (dedicated debug Chrome, isolated profile) ---
#[derive(Serialize)]
pub struct BrowserStatus { pub running: bool, pub port: u16 }

// Project root: the writable workspace in an installed build ($GARY_ROOT, set by workspace::bootstrap),
// else the parent of src-tauri in dev — engines/data/.claude live here.
pub fn project_root() -> PathBuf {
    if let Ok(r) = std::env::var("GARY_ROOT") {
        return PathBuf::from(r);
    }
    let cur = std::env::current_dir().unwrap_or_else(|_| ".".into());
    if cur.file_name().map(|n| n == "src-tauri").unwrap_or(false) {
        cur.parent().map(PathBuf::from).unwrap_or(cur)
    } else { cur }
}
fn engine_script() -> PathBuf { project_root().join("engines").join("start-chrome-debug.cmd") }

// Perfil dedicado y PERSISTENTE (las sesiones de login se conservan entre reinicios/días). Chrome usa
// el MISMO dir que career-ops (`%USERPROFILE%\chrome-automation-profile`) para reutilizar los logins ya
// establecidos; los demás navegadores usan su propio dir hermano (perfiles no compatibles entre sí).
fn browser_profile_dir(browser: &str) -> PathBuf {
    let base = std::env::var("USERPROFILE").ok().map(PathBuf::from)
        .or_else(|| std::env::var("HOME").ok().map(PathBuf::from))
        .unwrap_or_else(std::env::temp_dir);
    base.join(format!("{browser}-automation-profile"))
}

// Busca el primer comando de `names` que exista en el PATH (Linux: los paquetes .deb/snap/flatpak-export
// instalan con nombres distintos según la distro, p. ej. `google-chrome` vs `google-chrome-stable`).
fn which_first(names: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    names.iter().find_map(|n| {
        std::env::split_paths(&path).map(|d| d.join(n)).find(|p| p.is_file())
    })
}

// Resuelve el ejecutable del navegador elegido. Windows: rutas de instalación conocidas (solo devuelve
// las que existen). Otros SO: el primer nombre de comando conocido que exista en el PATH.
fn resolve_browser_exe(browser: &str) -> Option<PathBuf> {
    if cfg!(windows) {
        let pf = std::env::var("ProgramFiles").ok();
        let pf86 = std::env::var("ProgramFiles(x86)").ok();
        let lad = std::env::var("LOCALAPPDATA").ok();
        let j = |base: &Option<String>, rest: &str| base.as_ref().map(|p| Path::new(p).join(rest));
        let cands: Vec<Option<PathBuf>> = match browser {
            "chrome" => vec![
                j(&pf, r"Google\Chrome\Application\chrome.exe"),
                j(&pf86, r"Google\Chrome\Application\chrome.exe"),
                j(&lad, r"Google\Chrome\Application\chrome.exe"),
            ],
            "edge" => vec![
                j(&pf86, r"Microsoft\Edge\Application\msedge.exe"),
                j(&pf, r"Microsoft\Edge\Application\msedge.exe"),
            ],
            "brave" => vec![
                j(&pf, r"BraveSoftware\Brave-Browser\Application\brave.exe"),
                j(&pf86, r"BraveSoftware\Brave-Browser\Application\brave.exe"),
                j(&lad, r"BraveSoftware\Brave-Browser\Application\brave.exe"),
            ],
            "chromium" => vec![
                j(&lad, r"Chromium\Application\chrome.exe"),
                j(&pf, r"Chromium\Application\chrome.exe"),
            ],
            _ => vec![],
        };
        cands.into_iter().flatten().find(|p| p.exists())
    } else if cfg!(target_os = "macos") {
        // macOS: los navegadores son bundles .app (no están en el PATH) — /Applications o ~/Applications.
        let rel = match browser {
            "chrome" => "Google Chrome.app/Contents/MacOS/Google Chrome",
            "edge" => "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "brave" => "Brave Browser.app/Contents/MacOS/Brave Browser",
            "chromium" => "Chromium.app/Contents/MacOS/Chromium",
            _ => return None,
        };
        let home = std::env::var("HOME").ok().map(|h| Path::new(&h).join("Applications"));
        [Some(PathBuf::from("/Applications")), home].into_iter().flatten()
            .map(|d| d.join(rel)).find(|p| p.is_file())
    } else {
        let names: &[&str] = match browser {
            "chrome" => &["google-chrome", "google-chrome-stable"],
            "edge" => &["microsoft-edge", "microsoft-edge-stable"],
            "brave" => &["brave-browser", "brave"],
            "chromium" => &["chromium", "chromium-browser"],
            _ => return None,
        };
        which_first(names)
    }
}

// Lanza el navegador elegido con el puerto de depuración (CDP) y perfil aislado. Si `url` viene, abre esa
// URL: como comparte user-data-dir, abre una pestaña en la instancia ya corriendo (single-instance).
fn launch_browser(browser: &str, port: u16, url: Option<&str>) -> Result<Child, String> {
    let exe = resolve_browser_exe(browser)
        .ok_or_else(|| format!("no encontré el navegador '{browser}' instalado"))?;
    let profile = browser_profile_dir(browser);
    let _ = std::fs::create_dir_all(&profile);
    // Mismos flags que career-ops: CDP estable (remote-allow-origins), perfil persistente, sin throttling
    // en segundo plano (websocket estable), sin first-run. NO hacemos taskkill del navegador personal.
    let mut cmd = Command::new(exe);
    // SECURITY (audit 2026-12-09): was `--remote-allow-origins=*`, which lets ANY web origin open the CDP socket of
    // the profile that holds the user's sessions. Local clients (Playwright, agent-browser) send no Origin header and
    // are unaffected. Escape hatch for a client that gets "Rejected an incoming WebSocket connection":
    // GARY_CDP_ALLOW_ORIGINS='*'.
    let allow = std::env::var("GARY_CDP_ALLOW_ORIGINS")
        .unwrap_or_else(|_| format!("http://127.0.0.1:{port},http://localhost:{port}"));
    cmd.arg(format!("--remote-debugging-port={port}"))
        .arg(format!("--remote-allow-origins={allow}"))
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg("--disable-background-timer-throttling")
        .arg("--disable-backgrounding-occluded-windows")
        .arg("--disable-renderer-backgrounding")
        .arg("--no-first-run")
        .arg("--no-default-browser-check");
    if let Some(u) = url { cmd.arg(u); }
    cmd.spawn().map_err(|e| e.to_string())
}

// ¿El navegador de automatización está escuchando en el puerto CDP? Es la fuente de verdad de "corriendo":
// si el usuario cierra la ventana (o el proceso hace hand-off a otra instancia), el puerto se cierra.
fn cdp_up(port: u16) -> bool {
    use std::net::{TcpStream, SocketAddr, Ipv4Addr, IpAddr};
    use std::time::Duration;
    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

#[tauri::command]
pub fn browser_status(state: State<BrowserState>, app: tauri::AppHandle) -> BrowserStatus {
    let port = get_settings(app).map(|s| s.browser_port).unwrap_or(9333);
    // Cosecha el hijo si ya salió, pero el estado real lo da el puerto CDP (maneja el cierre manual).
    {
        let mut guard = state.child.lock().unwrap();
        if let Some(c) = guard.as_mut() {
            if matches!(c.try_wait(), Ok(Some(_))) { *guard = None; }
        }
    }
    BrowserStatus { running: cdp_up(port), port }
}

#[tauri::command]
pub fn start_browser(state: State<BrowserState>, app: tauri::AppHandle, browser: Option<String>, port: u16) -> Result<BrowserStatus, String> {
    let mut guard = state.child.lock().unwrap();
    if guard.as_mut().map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(false) {
        return Ok(BrowserStatus { running: true, port }); // already running
    }
    // Navegador elegido (del arg o de settings); fallback "chrome".
    let browser = browser
        .or_else(|| get_settings(app).ok().map(|s| s.browser))
        .unwrap_or_else(|| "chrome".into());
    let child = match launch_browser(&browser, port, None) {
        Ok(c) => c,
        Err(e) => {
            // Fallback solo para chrome en Windows: el .cmd legacy si el exe no se resolvió.
            let script = engine_script();
            if cfg!(windows) && browser == "chrome" && script.exists() {
                hide_console(&mut Command::new("cmd")).arg("/C").arg(&script)
                    .env("GARY_BROWSER_PORT", port.to_string())
                    .spawn().map_err(|e| e.to_string())?
            } else {
                return Err(e);
            }
        }
    };
    *guard = Some(child);
    Ok(BrowserStatus { running: true, port })
}

// Navegadores instalados (para el selector de Ajustes).
#[tauri::command]
pub fn list_browsers() -> Vec<String> {
    ["chrome", "edge", "brave", "chromium"].iter()
        .filter(|b| resolve_browser_exe(b).is_some())
        .map(|s| s.to_string())
        .collect()
}

// Abre una URL en el navegador de automatización (para login manual del sitio). Comparte el perfil, así
// abre pestaña en la instancia ya corriendo.
#[tauri::command]
pub fn open_in_browser(app: tauri::AppHandle, url: String) -> Result<bool, String> {
    // The URL is passed to the browser as an argv item: validate it so it can never be a `--flag`.
    let url = safe_url(&url)?.to_string();
    let s = get_settings(app).unwrap_or_default();
    launch_browser(&s.browser, s.browser_port, Some(&url)).map(|_| true)
}

// Verifica si la sesión del sitio está iniciada, vía el bot determinista (0 tokens) sobre CDP.
// `inspect-session-site.mjs <url>` abre la URL en el navegador debug e imprime "logged in: likely YES"
// cuando NO ve un muro de login. **async + spawn_blocking**: la espera de node/Playwright (20–60s) corre
// FUERA del hilo principal → la UI NO se congela (verificación silenciosa). Best-effort: sin engine → false.
#[tauri::command]
pub async fn check_login(url: String) -> Result<bool, String> {
    let root = project_root();
    // Prefer the lightweight check (attaches to the open tab, one DOM read). Fallback to the heavier
    // inspect-session-site.mjs if the light engine isn't present.
    let light = root.join("engines").join("check-login.mjs");
    let script = if light.exists() { light } else { root.join("engines").join("inspect-session-site.mjs") };
    if !script.exists() { return Ok(false); }
    let out = tauri::async_runtime::spawn_blocking(move || {
        hide_console(&mut Command::new("node")).arg(&script).arg(&url).current_dir(&root).output()
    }).await.map_err(|e| e.to_string())?;
    Ok(matches!(out, Ok(o) if String::from_utf8_lossy(&o.stdout).contains("logged in: likely YES")))
}

// Abre un archivo/ruta local (Ver PDF / Ver CV) o una URL (Ver oferta) con la app por defecto del SO.
// SEGURIDAD (auditoría 2026-12-09): la URL viene de data/offers-master.md (texto escrito por el LM a partir de
// páginas web) → es NO confiable. Antes iba por `cmd /C start "" <url>` en Windows: cmd interpreta `&`, `|`, `^`
// → una URL maliciosa podía ejecutar comandos (y las URLs normales con `&` se cortaban). Ahora:
//   · sin shell: el crate `open` usa ShellExecuteW (Windows) / `open` (macOS) / xdg-open (Linux) con la ruta como
//     UN argumento;
//   · URL = sólo http(s) bien formada, sin espacios/controles/comillas;
//   · archivo local = sólo dentro de la raíz del proyecto, bajo `output/` o `data/cv/base/`, con extensión de
//     documento (pdf/html/md/txt/docx/doc) — nunca un ejecutable ni una ruta fuera del workspace.
pub fn safe_url(url: &str) -> Result<&str, String> {
    let u = url.trim();
    let ok_scheme = u.starts_with("https://") || u.starts_with("http://");
    let bad = u.len() > 4096 || u.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"' || c == '\\' || c == '`' || c == '<' || c == '>');
    let host = u.splitn(4, '/').nth(2).unwrap_or("");
    if !ok_scheme || bad || host.is_empty() || host.starts_with('-') { return Err("URL no permitida".into()); }
    Ok(u)
}
fn safe_local_file(path: &str) -> Result<std::path::PathBuf, String> {
    let root = project_root();
    let p = Path::new(path);
    let full = if p.is_absolute() { p.to_path_buf() } else { root.join(p) };
    let canon = full.canonicalize().map_err(|_| "el archivo no existe".to_string())?;
    let root_c = root.canonicalize().map_err(|e| e.to_string())?;
    let inside = [root_c.join("output"), root_c.join("data").join("cv").join("base")].iter().any(|d| canon.starts_with(d));
    let ext = canon.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !inside || !["pdf", "html", "md", "txt", "docx", "doc"].contains(&ext.as_str()) {
        return Err("sólo se abren documentos de output/ o data/cv/base/".into());
    }
    Ok(canon)
}
#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    if path.starts_with("http://") || path.starts_with("https://") {
        open::that_detached(safe_url(&path)?).map_err(|e| e.to_string())
    } else {
        open::that_detached(safe_local_file(&path)?).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn stop_browser(state: State<BrowserState>, app: tauri::AppHandle) -> Result<BrowserStatus, String> {
    let port = get_settings(app).map(|s| s.browser_port).unwrap_or(9333);
    if let Some(mut c) = state.child.lock().unwrap().take() {
        let _ = c.kill();
        let _ = c.wait();
    }
    Ok(BrowserStatus { running: false, port })
}

#[cfg(test)]
mod open_tests {
    use super::safe_url;

    #[test]
    fn offer_urls_with_ampersands_are_fine() {
        assert!(safe_url("https://www.linkedin.com/search/results/people/?keywords=acme%20recruiter&origin=GLOBAL_SEARCH_HEADER").is_ok());
        assert!(safe_url("https://co.indeed.com/viewjob?jk=abc&from=serp").is_ok());
    }

    #[test]
    fn hostile_or_odd_urls_are_refused() {
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "https://a.com/x\"&calc", "https://a.com/x y",
                    "https://", "--remote-debugging-address=0.0.0.0", "https://a.com/\nx", "https://-flag/x"] {
            assert!(safe_url(bad).is_err(), "{bad} should be refused");
        }
    }
}

#[cfg(test)]
mod source_key_tests {
    use super::*;

    #[test]
    fn source_keys_file_roundtrip_user_only() {
        let path = std::env::temp_dir().join(format!("gary-source-keys-{}.json", std::process::id()));
        std::env::set_var("GARY_SOURCE_KEYS_FILE", &path);
        assert!(save_source_key("jooble".into(), "abc-123-def".into()).unwrap());
        assert!(save_source_key("evil".into(), "x".into()).is_err(), "unknown ids refused");
        assert!(save_source_key("jooble".into(), "bad key; rm".into()).is_err(), "odd characters refused");
        assert_eq!(source_keys_status()["jooble"], serde_json::Value::Bool(true));
        assert!(source_keys_status().get("adzuna_app_key").is_none(), "dropped sources not reported");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(delete_source_key("jooble".into()).unwrap());
        assert_eq!(source_keys_status()["jooble"], serde_json::Value::Bool(false));
        let _ = std::fs::remove_file(&path);
        std::env::remove_var("GARY_SOURCE_KEYS_FILE");
    }
}
