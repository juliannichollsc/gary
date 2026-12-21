// GARY — hunt PERFORMANCE + weekly reports bridge (0 tokens, read-only). Feeds the Métricas view's "Rendimiento" and
// "Informes" tabs from LOCAL files the deterministic engines already write:
//   output/hunt/state-<date>-<lane>.json  (engines/hunt-runner.mjs: status/minutes per engine step)
//   output/hunt/advice-<date>.json        (engines/channel-advisor.mjs: per-channel verdicts, confirmed or not)
//   reports/hunt-<YYYY>-W<ww>.md          (engines/hunt-report.mjs: weekly audit report — gitignored)
// Nothing here writes; names are validated so the webview can never read outside these folders.
use serde_json::{json, Map, Value};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::settings::project_root;

const DAYS_BACK: i64 = 60;
const MAX_REPORT_BYTES: u64 = 2 * 1024 * 1024;

// Runner step id → metrics column (same vocabulary as hunt-runner DEFAULT / hunt-report.mjs). Unknown ids keep the
// step's own `channel` field, else their id prefix capitalised (a new connection gets its own name).
fn step_channel(id: &str, step: &Value) -> String {
    if let Some(c) = step.get("channel").and_then(Value::as_str) { if !c.trim().is_empty() { return c.trim().to_string(); } }
    let known = match id {
        "linkedin" | "linkedin-cards" | "linkedin-urls" => Some("LinkedIn"),
        "gmail" | "gmail-reader" => Some("Gmail"),
        "indeed" | "indeed-gmail" => Some("Indeed"),
        "getonbrd" => Some("GetOnBoard"),
        "himalayas" => Some("Himalayas"),
        "computrabajo" => Some("Computrabajo"),
        "dice" => Some("Dice"),
        "hireline" => Some("Hireline"),
        "glassdoor" => Some("Glassdoor"),
        "dover" => Some("Dover"),
        "ats" => Some("ATS"),
        _ => None,
    };
    if let Some(k) = known { return k.to_string(); }
    let base = id.split('-').next().unwrap_or(id);
    let mut c = base.chars();
    match c.next() { Some(f) => f.to_uppercase().collect::<String>() + c.as_str(), None => id.to_string() }
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

// `state-YYYY-MM-DD-<lane>.json` → (date, lane). Lane = lowercase letters/digits (a, b today).
fn parse_state_name(name: &str) -> Option<(String, String)> {
    let rest = name.strip_prefix("state-")?.strip_suffix(".json")?;
    if rest.len() < 12 { return None; }
    let (date, lane) = (&rest[..10], &rest[10..]);
    let lane = lane.strip_prefix('-')?;
    if !is_date(date) || lane.is_empty() || lane.len() > 8 || !lane.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) { return None; }
    Some((date.to_string(), lane.to_string()))
}

fn parse_advice_name(name: &str) -> Option<String> {
    let date = name.strip_prefix("advice-")?.strip_suffix(".json")?;
    if is_date(date) { Some(date.to_string()) } else { None }
}

// Weekly report names only: `hunt-YYYY-Www.md` (never a path, never `..`).
pub fn valid_report_name(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("hunt-").and_then(|r| r.strip_suffix(".md")) else { return false };
    let b = rest.as_bytes();
    b.len() == 8 && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b'-' && b[5] == b'W' && b[6..].iter().all(u8::is_ascii_digit)
}

// One lane of one hunt day: steps sorted by start time (the JSON object order is not kept by serde_json).
fn parse_state(date: &str, lane: &str, text: &str) -> Option<Value> {
    let doc: Value = serde_json::from_str(text).ok()?;
    let mut steps: Vec<Value> = doc.get("steps").and_then(Value::as_object).map(|m| {
        m.iter().map(|(id, s)| json!({
            "id": id,
            "channel": step_channel(id, s),
            "status": s.get("status").and_then(Value::as_str).unwrap_or("?"),
            "minutes": s.get("minutes").and_then(Value::as_f64).unwrap_or(0.0),
            "startedAt": s.get("startedAt").and_then(Value::as_str).unwrap_or(""),
            "endedAt": s.get("endedAt").and_then(Value::as_str).unwrap_or(""),
            "exit": s.get("exit").cloned().unwrap_or(Value::Null),
            "why": s.get("why").and_then(Value::as_str).unwrap_or(""),
        })).collect()
    }).unwrap_or_default();
    let key = |v: &Value| { let s = v["startedAt"].as_str().unwrap_or(""); (s.is_empty(), s.to_string(), v["id"].as_str().unwrap_or("").to_string()) };
    steps.sort_by_key(key);
    Some(json!({ "date": date, "lane": lane, "steps": steps }))
}

// Advice: only the verdict fields the view shows (stats stay in the file).
fn parse_advice(date: &str, text: &str) -> Option<Value> {
    let doc: Value = serde_json::from_str(text).ok()?;
    let mut channels = Map::new();
    if let Some(m) = doc.get("channels").and_then(Value::as_object) {
        for (c, a) in m {
            channels.insert(c.clone(), json!({
                "verdict": a.get("verdict").and_then(Value::as_str).unwrap_or("?"),
                "why": a.get("why").and_then(Value::as_str).unwrap_or(""),
                "every": a.get("every").cloned().unwrap_or(Value::Null),
                "due": a.get("due").and_then(Value::as_bool).unwrap_or(true),
            }));
        }
    }
    Some(json!({ "date": date, "confirmed": doc.get("confirmed").and_then(Value::as_bool).unwrap_or(false), "channels": channels }))
}

// Civil date from days since 1970-01-01 (H. Hinnant) — avoids a date crate for one cutoff string.
fn ymd_from_days(z: i64) -> String {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}
fn cutoff_date() -> String {
    let days = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64 / 86_400).unwrap_or(0);
    ymd_from_days(days - DAYS_BACK)
}

// → { runs: [{date, lane, steps:[{id, channel, status, minutes, startedAt, endedAt, exit, why}]}], advice: [{date, confirmed, channels}] }
#[tauri::command]
pub fn read_hunt_runs() -> Value {
    let dir = project_root().join("output").join("hunt");
    let cutoff = cutoff_date();
    let mut runs = vec![];
    let mut advice = vec![];
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if let Some((date, lane)) = parse_state_name(&name) {
                if date < cutoff { continue; }
                if let Some(v) = std::fs::read_to_string(e.path()).ok().and_then(|t| parse_state(&date, &lane, &t)) { runs.push(v); }
            } else if let Some(date) = parse_advice_name(&name) {
                if date < cutoff { continue; }
                if let Some(v) = std::fs::read_to_string(e.path()).ok().and_then(|t| parse_advice(&date, &t)) { advice.push(v); }
            }
        }
    }
    let k = |v: &Value| format!("{}{}", v["date"].as_str().unwrap_or(""), v["lane"].as_str().unwrap_or(""));
    runs.sort_by_key(k);
    advice.sort_by_key(|v| v["date"].as_str().unwrap_or("").to_string());
    json!({ "runs": runs, "advice": advice })
}

// → [{ name, week, modified (ms since epoch) }], newest week first.
#[tauri::command]
pub fn list_reports() -> Value {
    let mut out: Vec<Value> = vec![];
    if let Ok(entries) = std::fs::read_dir(project_root().join("reports")) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if !valid_report_name(&name) || !e.path().is_file() { continue; }
            let modified = e.metadata().ok().and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            out.push(json!({ "name": name, "week": &name[5..13], "modified": modified }));
        }
    }
    out.sort_by(|a, b| b["week"].as_str().cmp(&a["week"].as_str()));
    Value::Array(out)
}

#[tauri::command]
pub fn read_report(name: String) -> Result<String, String> {
    if !valid_report_name(&name) { return Err("nombre de informe no válido".into()); }
    let path = project_root().join("reports").join(&name);
    let meta = std::fs::metadata(&path).map_err(|_| "informe no encontrado".to_string())?;
    if !meta.is_file() || meta.len() > MAX_REPORT_BYTES { return Err("informe no válido".into()); }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn report_name_validator() {
        assert!(valid_report_name("hunt-2026-W51.md"));
        assert!(valid_report_name("hunt-2027-W01.md"));
        for bad in ["hunt-2026-W5.md", "hunt-2026-51.md", "../hunt-2026-W51.md", "hunt-2026-W51.md/..", "reports/hunt-2026-W51.md",
                    "hunt-2026-W51.txt", "hunt-2026-W51.md.bak", "hunt-20x6-W51.md", "", "hunt-.md", "hunt-2026-w51.md"] {
            assert!(!valid_report_name(bad), "{bad}");
        }
    }

    #[test]
    fn state_and_advice_names() {
        assert_eq!(parse_state_name("state-2026-12-17-a.json"), Some(("2026-12-17".into(), "a".into())));
        assert_eq!(parse_state_name("state-2026-12-17-b.json"), Some(("2026-12-17".into(), "b".into())));
        assert_eq!(parse_state_name("state-2026-12-17.json"), None);
        assert_eq!(parse_state_name("state-2026-12-17-../x.json"), None);
        assert_eq!(parse_advice_name("advice-2026-12-17.json"), Some("2026-12-17".into()));
        assert_eq!(parse_advice_name("advice-latest.json"), None);
    }

    #[test]
    fn parses_state_steps_in_start_order() {
        let text = r#"{ "lane": "b", "date": "2026-12-17", "steps": {
            "himalayas": { "status": "ok", "exit": 0, "minutes": 12.5, "startedAt": "2026-12-17T10:20:00Z", "endedAt": "2026-12-17T10:32:30Z", "log": "x", "summary": "s" },
            "gmail": { "status": "ok", "exit": 0, "minutes": 9, "startedAt": "2026-12-17T10:00:00Z", "endedAt": "2026-12-17T10:09:00Z" },
            "dover": { "status": "advisor-skip", "why": "0 real", "at": "2026-12-17T10:33:00Z" },
            "torre-api": { "status": "login-needed", "exit": 6, "minutes": 0.4, "startedAt": "2026-12-17T10:40:00Z", "endedAt": "2026-12-17T10:40:24Z" } } }"#;
        let v = parse_state("2026-12-17", "b", text).unwrap();
        let ids: Vec<&str> = v["steps"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["gmail", "himalayas", "torre-api", "dover"]);
        assert_eq!(v["steps"][0]["channel"], "Gmail");
        assert_eq!(v["steps"][1]["minutes"], 12.5);
        assert_eq!(v["steps"][2]["channel"], "Torre");
        assert_eq!(v["steps"][2]["exit"], 6);
        assert_eq!(v["steps"][3]["status"], "advisor-skip");
        assert_eq!(v["steps"][3]["why"], "0 real");
        assert!(parse_state("2026-12-17", "a", "not json").is_none());
    }

    #[test]
    fn parses_advice() {
        let text = r#"{ "date": "2026-12-17", "confirmed": true, "channels": { "Dice": { "verdict": "rotate", "every": 7, "due": false, "why": "4 hunts in a row with 0", "stats": {} } } }"#;
        let v = parse_advice("2026-12-17", text).unwrap();
        assert_eq!(v["confirmed"], true);
        assert_eq!(v["channels"]["Dice"]["verdict"], "rotate");
        assert_eq!(v["channels"]["Dice"]["every"], 7);
        assert_eq!(v["channels"]["Dice"]["due"], false);
        assert!(v["channels"]["Dice"].get("stats").is_none());
    }

    #[test]
    fn civil_dates() {
        assert_eq!(ymd_from_days(0), "1970-01-01");
        assert_eq!(ymd_from_days(20_439), "2025-12-17");
        assert_eq!(ymd_from_days(11_016), "2000-02-29");
    }
}
