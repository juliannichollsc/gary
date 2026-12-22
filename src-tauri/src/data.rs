// GARY — deterministic data bridge (spec 07). Parses the LOCAL data files (offers + metrics) into the
// shapes the React views expect, and persists onboarding context. NO LLM, ~0 tokens. Offers/metrics live
// LOCAL; the user's candidate context (CV + Q&A) lives in NotebookLM (handled by the terminal agent).
use serde_json::{json, Value};
use tauri::Manager;

use crate::settings::project_root;

const SOURCES: [&str; 14] = ["LinkedIn", "Gmail", "Indeed", "GetOnBoard", "Himalayas", "Computrabajo", "Dice", "Hireline", "Glassdoor", "Dover", "ATS", "Bolsas", "Web", "Web local"];

// Parse `data/metrics.md` "## Hunts" rows → { hunts: Hunt[] } (matches src/metrics.ts). Empty if no rows.
// Row: `- {date} — {model} — tokens={T} — total={N} — real={M} — LinkedIn:a, Gmail:b, …`
#[tauri::command]
pub fn read_metrics() -> Value {
    let text = std::fs::read_to_string(project_root().join("data").join("metrics.md")).unwrap_or_default();
    let mut hunts: Vec<Value> = vec![];
    let mut in_hunts = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("## ") { in_hunts = t.eq_ignore_ascii_case("## hunts"); continue; }
        if !in_hunts || !t.starts_with("- ") { continue; }
        let parts: Vec<&str> = t.trim_start_matches("- ").split(" — ").map(|s| s.trim()).collect();
        if parts.len() < 6 { continue; }
        // Tolerant: "32,819" / "32.819" / "60k" / "~60000" all parse (an LM-written row must never silently read 0).
        let int = |s: &str| -> i64 {
            let t = s.trim().trim_start_matches('~').to_lowercase();
            let (body, mul) = if let Some(b) = t.strip_suffix('k') { (b, 1000.0) } else if let Some(b) = t.strip_suffix('m') { (b, 1_000_000.0) } else { (t.as_str(), 1.0) };
            if mul > 1.0 { return (body.replace(',', ".").parse::<f64>().unwrap_or(0.0) * mul) as i64; }
            body.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse::<i64>().unwrap_or(0)
        };
        let num = |p: &str, pre: &str| p.strip_prefix(pre).map(int).unwrap_or(0);
        let mut by = serde_json::Map::new();
        for s in SOURCES { by.insert(s.to_string(), json!(0)); }
        for kv in parts[5].split(',') {
            if let Some((k, v)) = kv.trim().split_once(':') {
                if v.trim().chars().any(|c| c.is_ascii_digit()) { by.insert(k.trim().to_string(), json!(int(v))); }
            }
        }
        hunts.push(json!({
            "date": parts[0], "model": parts[1],
            "tokens": num(parts[2], "tokens="), "total": num(parts[3], "total="), "real": num(parts[4], "real="),
            "bySource": Value::Object(by),
        }));
    }
    json!({ "hunts": hunts })
}

// Map any text (a URL host or a section header) to one of the UI channels. Order matters so a
// "LinkedIn via Gmail alerts" header/URL resolves to LinkedIn (checked before Gmail). Returns None if
// nothing matches so the caller can fall back to the section header.
fn channel_of(s: &str) -> Option<&'static str> {
    let l = s.to_lowercase();
    // Web = in-session LM web search on company career pages (`## CANAL Web` header only — never by URL,
    // a company page can live on any host, incl. an ATS host).
    // Web local (2026-12-21) = spontaneous e-mail applications to local employers (`## CANAL Web local`) — before "canal web".
    if l.contains("canal web local") { Some("Web local") }
    else if l.contains("canal web") { Some("Web") }
    else if l.contains("computrabajo") { Some("Computrabajo") }
    else if l.contains("himalayas") { Some("Himalayas") }
    else if l.contains("getonbrd") || l.contains("getonboard") { Some("GetOnBoard") }
    else if l.contains("glassdoor") { Some("Glassdoor") }
    // Dover = the jobs.dover.com board (`?jobId=` URLs) or its `## CANAL Dover` header — never the bare word
    // "dover" (a company called Dover can show up in any channel's row).
    else if l.contains("jobs.dover.com") || l.contains("canal dover") { Some("Dover") }
    else if l.contains("hireline") { Some("Hireline") }
    else if l.contains("dice.com") || l.contains("canal dice") { Some("Dice") }
    else if l.contains("indeed") { Some("Indeed") }
    else if l.contains("linkedin") { Some("LinkedIn") }
    else if l.contains("gmail") { Some("Gmail") }
    // "Más conexiones" (2026-12-17, beta session boards, map only): URL host or `## CANAL <name>` header → its Conexiones name.
    else if l.contains("torre.ai") || l.contains("canal torre") { Some("Torre") }
    else if l.contains("wellfound.com") || l.contains("canal wellfound") { Some("Wellfound") }
    else if l.contains("welcometothejungle.com") || l.contains("canal welcome to the jungle") { Some("Welcome to the Jungle") }
    else if l.contains("tecla.io") || l.contains("canal tecla") { Some("Tecla") }
    else if l.contains("vanhack.com") || l.contains("canal vanhack") { Some("VanHack") }
    else if l.contains("occ.com.mx") || l.contains("canal occ") { Some("OCC Mundial") }
    else if l.contains("bumeran.com") || l.contains("canal bumeran") { Some("Bumeran") }
    else if l.contains("laborum.cl") || l.contains("canal laborum") { Some("Laborum") }
    else if l.contains("catho.com.br") || l.contains("canal catho") { Some("Catho") }
    else if l.contains("magneto365.com") || l.contains("canal magneto") { Some("Magneto") }
    // 2026-12-18: top LATAM + Central America boards (Similarweb Nov 2026). Brasil before InfoJobs: its header contains "canal infojobs".
    else if l.contains("zonajobs.com.ar") || l.contains("canal zonajobs") { Some("ZonaJobs") }
    else if l.contains("multitrabajos.com") || l.contains("canal multitrabajos") { Some("Multitrabajos") }
    else if l.contains("chiletrabajos.cl") || l.contains("canal chiletrabajos") { Some("Chiletrabajos") }
    else if l.contains("trabajando.cl") || l.contains("canal trabajando") { Some("Trabajando") }
    else if l.contains("infojobs.com.br") || l.contains("canal infojobs brasil") { Some("InfoJobs Brasil") }
    else if l.contains("konzerta.com") || l.contains("canal konzerta") { Some("Konzerta") }
    else if l.contains("tecoloco.") || l.contains("estascontratado.com") || l.contains("canal tecoloco") { Some("Tecoloco") }
    else if l.contains("ziprecruiter.com") || l.contains("canal ziprecruiter") { Some("ZipRecruiter") }
    else if l.contains("infojobs.net") || l.contains("canal infojobs") { Some("InfoJobs") }
    else if l.contains("stepstone.de") || l.contains("canal stepstone") { Some("StepStone") }
    else if l.contains("seek.com.au") || l.contains("canal seek") { Some("SEEK") }
    else if l.contains("naukri.com") || l.contains("canal naukri") { Some("Naukri") }
    // Bolsas = JOB BOARDS read by the zero-token scanner (engines/scan.mjs keyword/feed providers) — separated from the
    // real ATS boards on 2026-12-17 (owner: "separar el empleo de los ats"). Checked before ATS (URL host or header).
    else if l.contains("simplyhired.") || l.contains("jooble.org") || l.contains("elempleo.com") || l.contains("workingnomads.com")
         || l.contains("jobspresso.co") || l.contains("remotive.com") || l.contains("remoteok.com") || l.contains("weworkremotely.com")
         || l.contains("jobicy.com") || l.contains("themuse.com") || l.contains("solid.jobs") || l.contains("realworkfromanywhere.com")
         || l.contains("arbeitnow.com") || l.contains("news.ycombinator.com") || l.contains("reed.co.uk")
         || l.contains("canal bolsas") { Some("Bolsas") }
    // ATS = employer boards on an ATS (Greenhouse/Ashby/Lever/…) found by the same scanner, or the `## CANAL ATS` header.
    else if l.contains("greenhouse.io") || l.contains("ashbyhq.com") || l.contains("lever.co")
         || l.contains("workable.com") || l.contains("smartrecruiters.com") || l.contains("recruitee.com")
         || l.contains("myworkdayjobs.com") || l.contains("workday") || l.contains("canal ats") { Some("ATS") }
    else { None }
}

// Parse `data/offers-master.md` → Offer[] (matches src/views/OffersView.tsx). Empty if skeleton.
//
// The file is SECTION-ORGANIZED (## CANAL X — LinkedIn/Computrabajo/Himalayas…), and rows do NOT carry a
// channel column. Real row shape (fields ` — `-separated, score sometimes absent, notes may contain ` — `):
//   - [ ] **{Company}** — {Role} — [{score 0–5}] — {url} — {notes…}
// Status box: [ ] pendiente · [x] aplicada · [~] flag · [>] activa (in process: replied / interviews) ·
//             [+] contratado · [-] rechazado. Notes may carry `kit: output/applications/<slug>/` (engines/apply-kit.mjs).
// So we resolve the channel from the row's URL host first (most reliable), falling back to the nearest
// `##`/`###` section header; score = the first numeric field before the URL (else 0); notes = everything
// after the URL. This tolerates the score-less Himalayas shortlist rows and em-dashes inside notes.
#[tauri::command]
pub fn read_offers() -> Value {
    let text = std::fs::read_to_string(project_root().join("data").join("offers-master.md")).unwrap_or_default();
    let mut offers: Vec<Value> = vec![];
    let mut section_channel: Option<&'static str> = None;
    for line in text.lines() {
        let t = line.trim();
        // Track the current channel from headers; a channel-less subheader (### B · APPLY) keeps the parent.
        if t.starts_with('#') { if let Some(c) = channel_of(t) { section_channel = Some(c); } continue; }
        if !t.starts_with("- [") { continue; }
        let status = match status_of(t) { Some(s) => s, None => "pendiente" };
        let close = match t.find(']') { Some(i) => i + 1, None => continue };
        let parts: Vec<&str> = t[close..].split(" — ").map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
        if parts.len() < 3 { continue; } // need at least company, role, url
        let company = parts[0].trim_matches('*').trim();
        if company.is_empty() { continue; }
        // Locate the URL; score = first numeric field before it; notes = everything after it.
        let url_idx = parts.iter().position(|p| p.starts_with("http")).unwrap_or(parts.len());
        let score = parts.get(2..url_idx).unwrap_or(&[]).iter()
            .find_map(|p| p.parse::<f64>().ok()).unwrap_or(0.0);
        let url = parts.get(url_idx).copied().unwrap_or("");
        let notes = parts.get(url_idx + 1..).map(|s| s.join(" — ")).unwrap_or_default();
        let kit = kit_files(&notes);
        let notes = strip_kit(&notes);
        // Under `## CANAL Web` the section wins: those rows point at company pages that often live on an ATS
        // host (greenhouse/lever/…), which would otherwise resolve to the ATS channel.
        let channel = if let Some(c @ ("Web" | "Web local")) = section_channel { c } else { channel_of(url).or(section_channel).unwrap_or("") };
        offers.push(json!({
            "id": format!("o{}", offers.len() + 1),
            "company": company,
            "role": parts.get(1).copied().unwrap_or(""),
            "score": score,
            "url": url,
            "channel": channel,
            "status": status,
            "meta": if notes.is_empty() { Value::Null } else { json!(notes) },
            "cvFile": kit.get("cvFile").cloned().unwrap_or(Value::Null),
            "cvPath": kit.get("cvPath").cloned().unwrap_or(Value::Null),
            "coverPath": kit.get("coverPath").cloned().unwrap_or(Value::Null),
            "kitReady": kit.get("ready").cloned().unwrap_or(Value::Null),
        }));
    }
    json!(offers)
}

// `- [x] …` → the UI status. Unknown glyph → None (the caller treats it as pendiente).
fn status_of(line: &str) -> Option<&'static str> {
    let g = line.get(2..5)?;
    match g { "[ ]" => Some("pendiente"), "[x]" | "[X]" => Some("aplicada"), "[~]" => Some("flag"),
              "[>]" => Some("activa"), "[+]" => Some("contratado"), "[-]" => Some("rechazado"), _ => None }
}
fn glyph_of(status: &str) -> Option<&'static str> {
    match status { "pendiente" => Some("[ ]"), "aplicada" => Some("[x]"), "flag" => Some("[~]"),
                   "activa" => Some("[>]"), "contratado" => Some("[+]"), "rechazado" => Some("[-]"), _ => None }
}

// `kit: output/applications/<slug>/` in a row's notes → the files apply-kit.mjs wrote (report.json). Only paths
// INSIDE output/applications/ are followed (the notes are LM-written text, never trusted as an arbitrary path).
fn kit_dir(notes: &str) -> Option<std::path::PathBuf> {
    let i = notes.find("kit: ")?;
    let rel = notes[i + 5..].split(|c: char| c.is_whitespace() || c == '·' || c == '—').next()?.trim_end_matches(',');
    if rel.is_empty() || rel.contains("..") || !rel.starts_with("output/applications/") { return None; }
    Some(project_root().join(rel))
}
fn kit_files(notes: &str) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    let Some(dir) = kit_dir(notes) else { return out };
    let Ok(text) = std::fs::read_to_string(dir.join("report.json")) else { return out };
    let Ok(r) = serde_json::from_str::<Value>(&text) else { return out };
    let abs = |rel: &str| project_root().join(rel).to_string_lossy().to_string();
    if let Some(cv) = r.pointer("/files/cv").and_then(|v| v.as_str()) {
        // The PDFs are throwaway (deleted after the application is sent, operating-rules §6) → only list what exists.
        if cv.starts_with("output/applications/") && !cv.contains("..") && project_root().join(cv).is_file() {
            out.insert("cvFile".into(), json!(cv.rsplit('/').next().unwrap_or(cv)));
            out.insert("cvPath".into(), json!(abs(cv)));
        }
    }
    if let Some(c) = r.pointer("/files/cover").and_then(|v| v.as_str()) {
        if c.starts_with("output/applications/") && !c.contains("..") && project_root().join(c).is_file() { out.insert("coverPath".into(), json!(abs(c))); }
    }
    if let Some(ready) = r.get("ready").and_then(|v| v.as_bool()) { out.insert("ready".into(), json!(ready)); }
    out
}
// Drop the `kit: …` token from the notes shown in the UI (the drawer shows the files instead).
fn strip_kit(notes: &str) -> String {
    let Some(i) = notes.find("kit: ") else { return notes.to_string() };
    let rest = &notes[i + 5..];
    let end = rest.find(|c: char| c.is_whitespace() || c == '·' || c == '—').unwrap_or(rest.len());
    let joined = format!("{}{}", &notes[..i], &rest[end..]);
    joined.split('·').map(|s| s.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ")
}

// Change ONE row's status box in data/offers-master.md (the user sets "activa / contratado / rechazado…" from the
// offers map). The row is found by company + url (the same fields read_offers returns), only its 3-char box is
// rewritten — the rest of the line and the file stay byte-identical. Errors if the row is gone (the LM may have
// rewritten the map meanwhile → the UI reloads).
#[tauri::command]
pub fn set_offer_status(company: String, url: String, status: String) -> Result<(), String> {
    let glyph = glyph_of(&status).ok_or_else(|| format!("unknown status {status}"))?;
    let path = project_root().join("data").join("offers-master.md");
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut done = false;
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let t = line.trim_start();
        if !done && status_of(t).is_some() {
            let parts: Vec<&str> = t[5..].split(" — ").map(|s| s.trim()).collect();
            let co = parts.first().map(|c| c.trim_matches('*').trim()).unwrap_or("");
            let u = parts.iter().find(|p| p.starts_with("http")).copied().unwrap_or("");
            if co == company && u == url {
                let indent = &line[..line.len() - t.len()];
                out.push_str(indent); out.push_str("- "); out.push_str(glyph); out.push_str(&t[5..]);
                done = true; continue;
            }
        }
        out.push_str(line);
    }
    if !done { return Err("offer not found in data/offers-master.md (the map changed — reload)".into()); }
    std::fs::write(&path, out).map_err(|e| e.to_string())
}

// Parse the role/skill map the LM AGENT writes into `data/cv/base/gary-context.md` (buildContextMd in
// src/onboarding.ts is the template; the agent fills the `> _Pendiente…_` TODO blockquotes on the first
// chat run). The onboarding "Mapa de roles" reads this so it reflects what the agent mapped — candidate
// data stays in gary-context.md (the allowed local input area, ingested into NotebookLM), not in code.
// Returns { roles: [{id,label,stack[]}], softSkills: string[] }; empty arrays while still `Pendiente`.
// Acepta DOS formatos para la sección de roles (el agente LM tiende a escribir tablas ricas):
//   TABLA:   | Familia | Fit | Stack núcleo | Evidencia |   →  label = col "Familia", stack = col "Stack"
//   VIÑETA:  - **Frontend**: React, TypeScript, CSS         (compat con buildContextMd)
//   "## Skills blandas" → `- **Liderazgo técnico:** …` → chip "Liderazgo técnico" (sólo la etiqueta).
#[tauri::command]
pub fn read_role_map() -> Value {
    let text = std::fs::read_to_string(
        project_root().join("data").join("cv").join("base").join("gary-context.md"),
    ).unwrap_or_default();
    let mut roles: Vec<Value> = vec![];
    let mut soft: Vec<String> = vec![];
    let mut section = ""; // "roles" | "soft" | ""
    let mut stack_col: usize = 2; // índice de la columna "Stack" en la tabla de roles (default)
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("## ") {
            section = if t.contains("Familias de roles") { "roles" }
                      else if t.contains("blandas") { "soft" }
                      else { "" };
            continue;
        }
        // --- Formato TABLA markdown (lo que el agente LM escribe de forma natural) ---
        if section == "roles" && t.starts_with('|') {
            let cells: Vec<&str> = t.trim_matches('|').split('|').map(|c| c.trim()).collect();
            // Fila separadora `|---|---|` → saltar.
            if cells.iter().all(|c| !c.is_empty() && c.chars().all(|ch| ch == '-' || ch == ':')) {
                continue;
            }
            // Fila de encabezado → localizar la columna de "Stack" y saltar.
            if cells.iter().any(|c| c.to_lowercase().contains("familia")) {
                if let Some(i) = cells.iter().position(|c| c.to_lowercase().contains("stack")) {
                    stack_col = i;
                }
                continue;
            }
            // Fila de datos: label = primera celda, stack = celda "Stack".
            let label = cells.get(0).map(|c| c.trim_matches('*').trim()).unwrap_or("");
            if label.is_empty() { continue; }
            let stack: Vec<Value> = cells.get(stack_col).copied().unwrap_or("")
                .split(|c| c == ',' || c == ';' || c == '+')
                .map(|s| s.trim()).filter(|s| !s.is_empty() && *s != "—")
                .map(|s| json!(s)).collect();
            roles.push(json!({ "id": label.to_lowercase(), "label": label, "stack": stack }));
            continue;
        }
        if t.starts_with('>') || !t.starts_with("- ") { continue; } // TODO blockquote or non-item → skip
        let item = t.trim_start_matches("- ").trim();
        match section {
            "roles" => {
                // Formato VIÑETA (compat): `- **Label**: a, b, c`  (stack optional)
                if let Some((label, stack)) = item.split_once(':') {
                    let label = label.trim().trim_matches('*').trim();
                    if label.is_empty() { continue; }
                    let stack: Vec<Value> = stack.split(',')
                        .map(|s| s.trim()).filter(|s| !s.is_empty() && *s != "—")
                        .map(|s| json!(s)).collect();
                    roles.push(json!({ "id": label.to_lowercase(), "label": label, "stack": stack }));
                }
            }
            "soft" => {
                // Extrae SÓLO la etiqueta para el chip (descarta la descripción tras los dos puntos).
                let label = clean_soft_label(item);
                if !label.is_empty() && label != "—" { soft.push(label); }
            }
            _ => {}
        }
    }
    json!({ "roles": roles, "softSkills": soft })
}

// De una viñeta de soft-skill (`**Liderazgo técnico:** …` o `Comunicación: …`) extrae sólo la etiqueta
// corta para el chip, descartando la descripción que va tras los dos puntos.
fn clean_soft_label(item: &str) -> String {
    let s = item.trim();
    // `**Label:**` o `**Label**:` → contenido en negrita.
    if let Some(rest) = s.strip_prefix("**") {
        if let Some(end) = rest.find("**") {
            return rest[..end].trim().trim_end_matches(':').trim().to_string();
        }
    }
    // `Label: descripción` → lo previo a los dos puntos.
    if let Some((label, _)) = s.split_once(':') {
        return label.trim().trim_matches('*').trim().to_string();
    }
    s.trim_matches('*').trim().to_string()
}

// Onboarding context store (JSON in the app config dir). The React onboarding writes here; the terminal
// agent (notebooklm-ai-plugin) ingests it into NotebookLM and can report the created notebook id back.
fn onboarding_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("onboarding.json"))
}

#[tauri::command]
pub fn get_onboarding(app: tauri::AppHandle) -> Option<Value> {
    let path = onboarding_path(&app).ok()?;
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

#[tauri::command]
pub fn set_onboarding(app: tauri::AppHandle, onboarding: Value) -> Result<(), String> {
    let path = onboarding_path(&app)?;
    let json = serde_json::to_string_pretty(&onboarding).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{channel_of, status_of, strip_kit};

    #[test]
    fn web_resolves_only_from_its_section_header() {
        assert_eq!(channel_of("## CANAL Web — páginas de empresa"), Some("Web"));
        assert_eq!(channel_of("## CANAL Web local — empresas locales (correo)"), Some("Web local"));
        // a company page on any host never resolves to Web by URL (read_offers keeps the section instead)
        assert_eq!(channel_of("https://webflow.com/careers/123"), None);
        assert_eq!(channel_of("https://boards.greenhouse.io/acme/jobs/1"), Some("ATS"));
        assert_eq!(channel_of("https://www.simplyhired.com/job/KEY1"), Some("Bolsas"));
        assert_eq!(channel_of("https://www.elempleo.com/co/ofertas-trabajo/x-1"), Some("Bolsas"));
        assert_eq!(channel_of("https://www.workingnomads.com/job/go/1/"), Some("Bolsas"));
        assert_eq!(channel_of("## CANAL Bolsas — bolsas de empleo (API)"), Some("Bolsas"));
        assert_eq!(channel_of("https://news.ycombinator.com/item?id=1"), Some("Bolsas"));
        assert_eq!(channel_of("## CANAL ATS"), Some("ATS"));
        // "Más conexiones" (2026-12-17): host or section header → the Conexiones name
        assert_eq!(channel_of("https://torre.ai/post/AbC123xy-dev"), Some("Torre"));
        assert_eq!(channel_of("https://www.occ.com.mx/empleo/oferta/19876543-dev/"), Some("OCC Mundial"));
        assert_eq!(channel_of("https://www.stepstone.de/stellenangebote--Dev--12345678-inline.html"), Some("StepStone"));
        assert_eq!(channel_of("## CANAL Welcome to the Jungle — beta"), Some("Welcome to the Jungle"));
        assert_eq!(channel_of("https://www.magneto365.com/co/empleos/desarrollador-full-stack-ia-1142392"), Some("Magneto"));
        assert_eq!(channel_of("https://www.tecoloco.co.cr/1135761/arquitecto-de-software.aspx"), Some("Tecoloco"));
        assert_eq!(channel_of("https://www.chiletrabajos.cl/trabajo/analista-desarrollador-3944689"), Some("Chiletrabajos"));
        assert_eq!(channel_of("## CANAL InfoJobs Brasil"), Some("InfoJobs Brasil"));
        assert_eq!(channel_of("## CANAL InfoJobs"), Some("InfoJobs"));
        assert_eq!(channel_of("https://www.linkedin.com/jobs/view/1/"), Some("LinkedIn"));
    }

    #[test]
    fn status_boxes() {
        assert_eq!(status_of("- [ ] **A** — r — https://x"), Some("pendiente"));
        assert_eq!(status_of("- [x] **A**"), Some("aplicada"));
        assert_eq!(status_of("- [>] **A**"), Some("activa"));
        assert_eq!(status_of("- [+] **A**"), Some("contratado"));
        assert_eq!(status_of("- [-] **A**"), Some("rechazado"));
        assert_eq!(status_of("- [?] **A**"), None);
    }

    #[test]
    fn kit_token_hidden_from_notes() {
        assert_eq!(strip_kit("remote · kit: output/applications/acme-dev/ · cubre 4/5"), "remote · cubre 4/5");
        assert_eq!(strip_kit("remote LATAM"), "remote LATAM");
    }
}
