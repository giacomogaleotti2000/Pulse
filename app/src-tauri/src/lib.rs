//! Pulse: Rust core of the desktop app.
//!
//! Serves data from the local SQLite database (built by the Python `garmin-sync`
//! pipeline) to the UI, and runs the sync as a child process with live progress.
//! Read-only on the database; secrets are never read here: they live in the OS
//! credential store (macOS Keychain, Windows Credential Manager, Linux Secret
//! Service) and are handled only by the Python side (`garmin_sync.credstore`).

use rusqlite::{types::ValueRef, Connection, OpenFlags, ToSql};
use serde_json::{json, Map, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};

// ---------------------------------------------------------------- locations
// Two layouts:
// - dev: the app runs next to its source checkout (local builds). Python code, venv and
//   data/ all live in the repo, exactly as before.
// - installed: the Python code ships as a bundle resource and is copied to the app data
//   folder on launch; the venv and data/ live there too, and a bundled `uv` is preferred.

struct Locations {
    code: PathBuf,
    data: PathBuf,
    venv: Option<PathBuf>,
    uv: Option<PathBuf>,
}

static LOC: OnceLock<Locations> = OnceLock::new();

fn dev_root() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("PULSE_ROOT") {
        return Some(PathBuf::from(p));
    }
    // app/src-tauri -> repo root, only if that checkout exists on this machine
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().ok()?;
    p.join("pyproject.toml").exists().then_some(p)
}

fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let to = dst.join(e.file_name());
        if e.file_type()?.is_dir() { copy_dir(&e.path(), &to)? } else { std::fs::copy(e.path(), to)?; }
    }
    Ok(())
}

fn init_locations(app: Option<&AppHandle>) {
    let loc = match dev_root() {
        Some(root) => Locations { data: root.join("data"), code: root, venv: None, uv: None },
        None => {
            let app = app.expect("Pulse needs its source folder (set PULSE_ROOT) in browser mode");
            let res = app.path().resource_dir().unwrap_or_default();
            let home = app.path().app_data_dir().expect("no app data folder");
            let code = home.join("python");
            // Refresh the Python code from the bundle on every launch (it is small).
            let _ = std::fs::remove_dir_all(&code);
            let _ = copy_dir(&res.join("python"), &code);
            let uv = [res.join("uv"), res.join("uv.exe")].into_iter().find(|p| p.exists());
            let data = home.join("data");
            let _ = std::fs::create_dir_all(&data);
            Locations { code, data, venv: Some(home.join("venv")), uv }
        }
    };
    let _ = LOC.set(loc);
}

fn loc() -> &'static Locations {
    LOC.get_or_init(|| {
        let root = dev_root().unwrap_or_default();
        Locations { data: root.join("data"), code: root, venv: None, uv: None }
    })
}

fn data_root() -> PathBuf {
    loc().data.clone()
}

/// `uv run garmin-sync --profile <slug> <args...>` with the right project, venv and data folder.
fn garmin_sync(slug: &str, args: &[&str]) -> Command {
    let l = loc();
    let mut c = Command::new(l.uv.clone().unwrap_or_else(uv_binary));
    c.args(["run", "--project"]).arg(&l.code);
    if l.venv.is_some() {
        c.arg("--frozen");
    }
    c.args(["garmin-sync", "--profile", slug]).args(args)
        .current_dir(&l.code)
        .env("PULSE_DATA_DIR", &l.data)
        .env("PYTHONUTF8", "1")
        .env("PYTHONUNBUFFERED", "1");
    if let Some(v) = &l.venv {
        c.env("UV_PROJECT_ENVIRONMENT", v);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashing up
    }
    c
}

// ---------------------------------------------------------------- profiles
// Registry shared with the Python sync: data/profiles.json {active, profiles:[{slug,name,created}]}.

fn registry_path() -> PathBuf {
    data_root().join("profiles.json")
}

fn registry() -> Value {
    std::fs::read_to_string(registry_path()).ok().and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({"active": null, "profiles": []}))
}

fn save_registry(v: &Value) -> Result<(), String> {
    let tmp = registry_path().with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(v).unwrap()).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, registry_path()).map_err(|e| e.to_string())
}

fn active_slug() -> String {
    registry().get("active").and_then(|v| v.as_str()).unwrap_or("giacomo").to_string()
}

fn profile_dir() -> PathBuf {
    data_root().join("profiles").join(active_slug())
}

fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() { out.push(c) } else if !out.ends_with('-') { out.push('-') }
    }
    let s = out.trim_matches('-').chars().take(40).collect::<String>();
    if s.is_empty() { "athlete".into() } else { s }
}

#[tauri::command]
fn profiles() -> Result<Value, String> {
    let mut reg = registry();
    if let Some(list) = reg.get_mut("profiles").and_then(|v| v.as_array_mut()) {
        for p in list.iter_mut() {
            let slug = p.get("slug").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let has_data = data_root().join("profiles").join(&slug).join("garmin.db").exists();
            p["has_data"] = json!(has_data);
        }
    }
    Ok(reg)
}

#[tauri::command]
fn set_profile(slug: String) -> Result<(), String> {
    let mut reg = registry();
    let exists = reg["profiles"].as_array().map(|a| a.iter().any(|p| p["slug"] == slug.as_str())).unwrap_or(false);
    if !exists {
        return Err(format!("no profile {slug}"));
    }
    reg["active"] = json!(slug);
    save_registry(&reg)
}

/// Create a profile and store its Garmin Personal API key in the OS credential store
/// (service garmin-sync, account <slug>:personal-api-key). The key is handed to the Python
/// side over stdin, so there is one credential implementation; it never touches disk.
#[tauri::command]
async fn add_profile(name: String, api_key: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || add_profile_blocking(name, api_key)).await.map_err(|e| e.to_string())?
}

fn add_profile_blocking(name: String, api_key: String) -> Result<String, String> {
    let name = name.trim().to_string();
    let key = api_key.trim().to_string();
    if name.is_empty() || key.len() < 10 {
        return Err("name and API key are required".into());
    }
    let slug = slugify(&name);
    let mut reg = registry();
    if reg["profiles"].as_array().map(|a| a.iter().any(|p| p["slug"] == slug.as_str())).unwrap_or(false) {
        return Err(format!("a profile called '{slug}' already exists"));
    }
    let mut child = garmin_sync(&slug, &["set-key", "--stdin"])
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped())
        .spawn().map_err(|e| format!("could not start garmin-sync (is uv installed?): {e}"))?;
    child.stdin.take().ok_or("no stdin")?.write_all(format!("{key}\n").as_bytes()).map_err(|e| e.to_string())?;
    drop(key);
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("unknown error");
        return Err(format!("could not save the key in the credential store: {last}"));
    }
    std::fs::create_dir_all(data_root().join("profiles").join(&slug)).map_err(|e| e.to_string())?;
    let created = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if !reg["profiles"].is_array() {
        reg["profiles"] = json!([]);
    }
    reg["profiles"].as_array_mut().ok_or("bad registry")?.push(json!({"slug": slug, "name": name, "created": created}));
    reg["active"] = json!(slug);
    save_registry(&reg)?;
    Ok(slug)
}

fn db() -> Result<Connection, String> {
    let path = profile_dir().join("garmin.db");
    Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("cannot open {}: {e}", path.display()))
}

/// Run a query and return rows as JSON objects (column name -> value).
fn rows(sql: &str, params: &[&dyn ToSql]) -> Result<Value, String> {
    let con = match db() {
        Ok(c) => c,
        Err(_) if !profile_dir().join("garmin.db").exists() => return Ok(json!([])),
        Err(e) => return Err(e),
    };
    let mut stmt = match con.prepare(sql) {
        Ok(s) => s,
        // A table may not exist yet (e.g. models not run): return empty, not an error.
        Err(e) if e.to_string().contains("no such table") => return Ok(json!([])),
        Err(e) => return Err(e.to_string()),
    };
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut out = Vec::new();
    let mut q = stmt.query(params).map_err(|e| e.to_string())?;
    while let Some(row) = q.next().map_err(|e| e.to_string())? {
        let mut obj = Map::with_capacity(names.len());
        for (i, n) in names.iter().enumerate() {
            let v = match row.get_ref(i).map_err(|e| e.to_string())? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(x) => json!(x),
                ValueRef::Real(x) => json!(x),
                ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
                ValueRef::Blob(_) => Value::Null,
            };
            obj.insert(n.clone(), v);
        }
        out.push(Value::Object(obj));
    }
    Ok(Value::Array(out))
}

fn has_table(name: &str) -> bool {
    db().ok()
        .and_then(|c| c.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1", [name], |r| r.get::<_, i64>(0)).ok())
        .map(|n| n > 0)
        .unwrap_or(false)
}

/// Workout-type columns, or NULLs before the models have created the table.
fn wt_join(cols: &str) -> (String, &'static str) {
    if has_table("workout_types") {
        (cols.to_string(), "LEFT JOIN workout_types w USING(activity_id)")
    } else {
        (cols.split(',').map(|c| format!("NULL AS {}", c.split_whitespace().last().unwrap_or(""))).collect::<Vec<_>>().join(", "), "")
    }
}

const RUN_TYPES: &str = "('running','trail_running','treadmill_running','track_running','street_running','indoor_running','virtual_run')";

#[tauri::command]
fn overview() -> Result<Value, String> {
    let last_sync = std::fs::metadata(profile_dir().join("garmin.db"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs());
    Ok(json!({
        "last_sync_epoch": last_sync,
        "latest_estimates": rows("SELECT * FROM estimates WHERE date = (SELECT max(date) FROM estimates)", &[])?,
        "weekly": rows(&format!(
            "SELECT date(date, 'weekday 0', '-6 days') AS week, sum(distance_m)/1000.0 AS km, count(*) AS runs,
                    max(distance_m)/1000.0 AS long_km, sum(training_load) AS load, sum(moving_s)/3600.0 AS hours,
                    sum(hr_z1_s) z1, sum(hr_z2_s) z2, sum(hr_z3_s) z3, sum(hr_z4_s) z4, sum(hr_z5_s) z5
             FROM activities WHERE type IN {RUN_TYPES} AND date > date('now', '-371 day')
             GROUP BY week ORDER BY week"), &[])?,
        "recent_runs": rows(&format!(
            "SELECT a.activity_id, a.date, a.name, a.distance_m, a.moving_s, a.avg_pace_s_per_km, a.avg_hr,
                    a.training_load, a.aerobic_te, a.anaerobic_te, f.ef, f.decoupling_pct, f.gap_mps
             FROM activities a LEFT JOIN run_features f USING(activity_id)
             WHERE a.type IN {RUN_TYPES} ORDER BY a.start_local DESC LIMIT 12"), &[])?,
        "daily_recent": rows("SELECT * FROM daily ORDER BY date DESC LIMIT 60", &[])?,
        "garmin_preds": rows("SELECT metric, value, date FROM metrics WHERE metric LIKE 'race_pred_%'
                              AND date = (SELECT max(date) FROM metrics WHERE metric LIKE 'race_pred_%')", &[])?,
    }))
}

#[tauri::command]
fn estimates() -> Result<Value, String> {
    rows("SELECT date, metric, value, lo, hi, n, method FROM estimates ORDER BY date", &[])
}

#[tauri::command]
fn zones() -> Result<Value, String> {
    rows("SELECT * FROM zones_current", &[])
}

#[tauri::command]
fn mean_max() -> Result<Value, String> {
    rows(
        "SELECT duration_s,
                max(CASE WHEN date > date('now','-90 day') THEN gap_mps END) AS recent,
                max(CASE WHEN date <= date('now','-90 day') AND date > date('now','-365 day') THEN gap_mps END) AS prior,
                max(gap_mps) AS alltime
         FROM run_mean_max GROUP BY duration_s ORDER BY duration_s",
        &[],
    )
}

#[tauri::command]
fn segments(days: i64) -> Result<Value, String> {
    let since = format!("-{days} day");
    rows("SELECT date, gap_mps, hr, grade FROM run_segments WHERE date > date('now', ?1) AND abs(grade) < 0.04", &[&since])
}

#[tauri::command]
fn run_features() -> Result<Value, String> {
    rows("SELECT f.*, a.name FROM run_features f JOIN activities a USING(activity_id) ORDER BY f.date", &[])
}

#[tauri::command]
fn dfa(days: i64) -> Result<Value, String> {
    let since = format!("-{days} day");
    rows("SELECT date, alpha1, hr, gap_mps FROM dfa_windows WHERE date > date('now', ?1)", &[&since])
}

#[tauri::command]
fn activities() -> Result<Value, String> {
    let (wc, wj) = wt_join("w.type AS wtype, w.confidence AS wconf, w.summary_en AS wsum_en, w.summary_it AS wsum_it");
    rows(&format!(
        "SELECT a.activity_id, a.date, a.start_local, a.name, a.type, a.distance_m, a.moving_s, a.avg_pace_s_per_km,
                a.avg_hr, a.max_hr, a.elev_gain_m, a.training_load, a.aerobic_te, a.anaerobic_te, a.avg_power_w,
                a.avg_cadence_spm, a.has_fit, f.ef, f.decoupling_pct, f.gap_mps, m.rpe, m.feel, e.kind AS event, a.temp_c, {wc}
         FROM activities a LEFT JOIN run_features f USING(activity_id) LEFT JOIN fit_meta m USING(activity_id) LEFT JOIN events e USING(activity_id)
         {wj}
         ORDER BY a.start_local DESC"),
        &[],
    )
}

#[tauri::command]
fn activity(id: i64) -> Result<Value, String> {
    Ok(json!({
        "summary": rows("SELECT * FROM activities WHERE activity_id = ?1", &[&id])?,
        "event": rows("SELECT * FROM events WHERE activity_id = ?1", &[&id])?,
        // 1 Hz is too dense for the UI: one sample every 3 s keeps shape and stays fast
        "samples": rows("SELECT t_s, lat, lon, distance_m, speed_mps, hr, cadence_spm, altitude_m, power_w, gct_ms, vert_osc_mm
                         FROM samples WHERE activity_id = ?1 AND CAST(t_s AS INTEGER) % 3 = 0 ORDER BY t_s", &[&id])?,
        "laps": rows("SELECT * FROM laps WHERE activity_id = ?1 ORDER BY lap_index", &[&id])?,
        "features": rows("SELECT * FROM run_features WHERE activity_id = ?1", &[&id])?,
        "dfa": rows("SELECT t_mid_s, alpha1, hr, gap_mps FROM dfa_windows WHERE activity_id = ?1 ORDER BY t_mid_s", &[&id])?,
        "wtype": rows("SELECT * FROM workout_types WHERE activity_id = ?1", &[&id])?,
    }))
}

/// Calendar: every activity between two dates with its recognised workout type, plus daily fitness/fatigue.
#[tauri::command]
fn calendar(from: String, to: String) -> Result<Value, String> {
    let (wc, wj) = wt_join("w.type AS wtype, w.confidence AS wconf, w.source AS wsource, w.summary_en AS summary_en, w.summary_it AS summary_it, w.detail AS wdetail");
    let acts = rows(&format!(
                "SELECT a.activity_id, a.date, a.start_local, a.name, a.type, a.distance_m, a.moving_s, a.duration_s, a.elapsed_s,
                        a.avg_pace_s_per_km, a.avg_hr, a.max_hr, a.calories, a.training_load, a.elev_gain_m, {wc}
                 FROM activities a {wj}
                 WHERE a.date >= ?1 AND a.date <= ?2 ORDER BY a.start_local"), &[&from, &to])?;
    Ok(json!({
        "activities": acts,
        "load": rows("SELECT date, load, ctl, atl, tsb FROM load_daily WHERE date >= ?1 AND date <= ?2 ORDER BY date", &[&from, &to])?,
        "first": rows("SELECT min(date) AS first FROM activities", &[])?,
    }))
}

/// Set a workout type by hand ("auto" clears the override); applied by the next model run.
#[tauri::command]
fn set_workout_type(activity_id: i64, kind: String) -> Result<(), String> {
    const TYPES: [&str; 18] = ["auto", "race", "test", "recovery", "easy", "easy_strides", "long", "long_progressive", "long_pace", "progression",
        "steady", "tempo", "threshold_intervals", "vo2_intervals", "short_intervals", "hills", "fartlek", "unknown"];
    if !TYPES.contains(&kind.as_str()) {
        return Err("bad workout type".into());
    }
    let path = profile_dir().join("overrides.json");
    let mut v: Value = std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(|| json!({}));
    if !v.get("workouts").map(|e| e.is_object()).unwrap_or(false) {
        v["workouts"] = json!({});
    }
    let w = v["workouts"].as_object_mut().unwrap();
    if kind == "auto" { w.remove(&activity_id.to_string()); } else { w.insert(activity_id.to_string(), json!(kind)); }
    std::fs::write(&path, serde_json::to_string_pretty(&v).unwrap()).map_err(|e| e.to_string())
}

#[tauri::command]
fn daily(days: i64) -> Result<Value, String> {
    let since = format!("-{days} day");
    rows("SELECT * FROM daily WHERE date > date('now', ?1) ORDER BY date", &[&since])
}

fn raw_day(date: &str, name: &str) -> Value {
    let path = profile_dir().join("raw/daily").join(date).join(format!("{name}.json"));
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null)
}

/// [{value, startGMT(ms)}] -> [[ms, value]]
fn pairs(v: &Value, t: &str, val: &str) -> Value {
    Value::Array(
        v.as_array().map(|a| a.iter().filter_map(|x| {
            let ts = x.get(t)?;
            let ms = ts.as_i64().or_else(|| ts.as_str().and_then(gmt_ms))?;
            Some(json!([ms, x.get(val)?.clone()]))
        }).collect()).unwrap_or_default(),
    )
}

/// "2026-11-01T02:01:32.0" (GMT) -> epoch ms
fn gmt_ms(s: &str) -> Option<i64> {
    let (d, t) = s.split_once('T')?;
    let mut dp = d.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, dd) = (dp.next()??, dp.next()??, dp.next()??);
    let t = t.split('.').next()?;
    let mut tp = t.split(':').map(|x| x.parse::<i64>().ok());
    let (h, mi, se) = (tp.next()??, tp.next()??, tp.next()??);
    // days from civil (Howard Hinnant)
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + dd - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(((days * 24 + h) * 60 + mi) * 60_000 + se * 1000)
}

/// Everything for the "day" view: the night that ended on `date` and the 24 h of `date`.
#[tauri::command]
fn day(date: String) -> Result<Value, String> {
    if date.len() != 10 || !date.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err("bad date".into());
    }
    let sl = raw_day(&date, "sleep_detail");
    let hr = raw_day(&date, "heart_rates");
    let st = raw_day(&date, "stress");
    let resp = raw_day(&date, "respiration");
    let dto = sl.get("dailySleepDTO").cloned().unwrap_or(Value::Null);
    let levels: Vec<Value> = sl.get("sleepLevels").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| {
        Some(json!([gmt_ms(x.get("startGMT")?.as_str()?)?, gmt_ms(x.get("endGMT")?.as_str()?)?, x.get("activityLevel")?.as_f64()?]))
    }).collect()).unwrap_or_default();
    let spo2: Vec<Value> = sl.get("wellnessEpochSPO2DataDTOList").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| {
        Some(json!([gmt_ms(x.get("epochTimestamp")?.as_str()?)?, x.get("spo2Reading")?.clone()]))
    }).collect()).unwrap_or_default();
    let bb: Vec<Value> = st.get("bodyBatteryValuesArray").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| {
        Some(json!([x.get(0)?.clone(), x.get(2)?.clone()]))
    }).collect()).unwrap_or_default();
    Ok(json!({
        "date": date,
        "summary": rows("SELECT * FROM daily WHERE date = ?1", &[&date])?,
        "sleep": {
            "dto": dto,
            "levels": levels,
            "hr": pairs(sl.get("sleepHeartRate").unwrap_or(&Value::Null), "startGMT", "value"),
            "hrv": pairs(sl.get("hrvData").unwrap_or(&Value::Null), "startGMT", "value"),
            "stress": pairs(sl.get("sleepStress").unwrap_or(&Value::Null), "startGMT", "value"),
            "bb": pairs(sl.get("sleepBodyBattery").unwrap_or(&Value::Null), "startGMT", "value"),
            "resp": pairs(sl.get("wellnessEpochRespirationDataDTOList").unwrap_or(&Value::Null), "startTimeGMT", "respirationValue"),
            "restless": pairs(sl.get("sleepRestlessMoments").unwrap_or(&Value::Null), "startGMT", "value"),
            "spo2": spo2,
            "resting_hr": sl.get("restingHeartRate").cloned().unwrap_or(Value::Null),
            "avg_hrv": sl.get("avgOvernightHrv").cloned().unwrap_or(Value::Null),
            "hrv_status": sl.get("hrvStatus").cloned().unwrap_or(Value::Null),
            "bb_change": sl.get("bodyBatteryChange").cloned().unwrap_or(Value::Null),
        },
        "day": {
            "hr": hr.get("heartRateValues").cloned().unwrap_or(Value::Null),
            "stress": st.get("stressValuesArray").cloned().unwrap_or(Value::Null),
            "bb": bb,
            "resp": resp.get("respirationValuesArray").cloned().unwrap_or(Value::Null),
        },
        "activities": rows("SELECT activity_id, name, type, start_gmt, start_local, duration_s, distance_m, avg_hr, training_load
                            FROM activities WHERE date = ?1 ORDER BY start_local", &[&date])?,
        "baseline": rows("SELECT avg(resting_hr) rhr, avg(hrv_last_night) hrv, avg(sleep_s) sleep_s, avg(sleep_score) score,
                                 avg(sleep_min_hr) min_hr, avg(sleep_avg_hr) sleep_hr, avg(bb_overnight_gain) bb_gain, avg(sleep_resp_avg) resp
                          FROM daily WHERE date < ?1 AND date >= date(?1, '-30 day')", &[&date])?,
    }))
}

#[tauri::command]
fn load() -> Result<Value, String> {
    Ok(json!({
        "daily": rows("SELECT * FROM load_daily WHERE date > date('now','-400 day') ORDER BY date", &[])?,
        "projection": rows("SELECT * FROM load_projection ORDER BY date", &[])?,
        "recent": rows("SELECT l.*, a.name, a.moving_s, a.distance_m FROM activity_load l JOIN activities a USING(activity_id)
                        ORDER BY a.start_local DESC LIMIT 20", &[])?,
        "durability": rows("SELECT f.date, f.drift_onset_km, f.distance_km, f.decoupling_pct, a.name FROM run_features f JOIN activities a USING(activity_id)
                            WHERE f.dur_s >= 4500 AND f.gap_cv < 0.12 ORDER BY f.date", &[])?,
    }))
}

#[tauri::command]
fn body() -> Result<Value, String> {
    Ok(json!({
        "daily": rows("SELECT * FROM body_daily WHERE date > date('now','-180 day') ORDER BY date", &[])?,
        "stats": rows("SELECT * FROM body_stats", &[])?,
    }))
}

#[tauri::command]
fn predictions() -> Result<Value, String> {
    Ok(json!({
        "garmin": rows("SELECT date, metric, value FROM metrics WHERE metric LIKE 'race_pred_%' ORDER BY date", &[])?,
        "cs_detail": rows("SELECT detail FROM estimates WHERE metric = 'cs_mps' ORDER BY date DESC LIMIT 1", &[])?,
        "hr_fit": rows("SELECT detail FROM estimates WHERE metric = 'hr_speed_slope' ORDER BY date DESC LIMIT 1", &[])?,
        "pred_detail": rows("SELECT metric, detail FROM estimates WHERE metric IN ('pred_5k_s','pred_10k_s','pred_half_s','pred_marathon_s')
                             AND date = (SELECT max(date) FROM estimates WHERE metric = 'pred_marathon_s' OR metric = 'pred_half_s')", &[])?,
        "laps": rows(&format!(
            "SELECT a.activity_id, a.date, a.name, l.lap_index, l.distance_m, l.duration_s, l.avg_speed_mps, l.avg_hr,
                    SUM(l.distance_m) OVER (PARTITION BY l.activity_id ORDER BY l.lap_index) - l.distance_m AS start_m
             FROM laps l JOIN activities a USING(activity_id)
             WHERE a.type IN {RUN_TYPES} AND a.date > date('now','-120 day') ORDER BY a.date, l.lap_index"), &[])?,
    }))
}

#[tauri::command]
fn zones_detail() -> Result<Value, String> {
    Ok(json!({
        "zone_time": rows("SELECT * FROM zone_time ORDER BY week", &[])?,
        "garmin": rows("SELECT m.hr_zone_bounds, m.garmin_max_hr, m.garmin_lthr, m.hr_calc_type, a.date FROM fit_meta m JOIN activities a USING(activity_id)
                        WHERE m.hr_zone_bounds IS NOT NULL ORDER BY a.date DESC LIMIT 1", &[])?,
        "hr_fit": rows("SELECT detail FROM estimates WHERE metric = 'hr_speed_slope' ORDER BY date DESC LIMIT 1", &[])?,
    }))
}

/// Full history of one column from a whitelisted table (for the click-to-history panel).
#[tauri::command]
fn history(table: String, col: String) -> Result<Value, String> {
    let t = match table.as_str() {
        "daily" | "body_daily" | "load_daily" => table.clone(),
        _ => return Err("table not allowed".into()),
    };
    let con = db()?;
    let ok = con.prepare(&format!("PRAGMA table_info({t})")).and_then(|mut st| {
        let names: Vec<String> = st.query_map([], |r| r.get::<_, String>(1))?.filter_map(Result::ok).collect();
        Ok(names.contains(&col))
    }).map_err(|e| e.to_string())?;
    if !ok {
        return Err("unknown column".into());
    }
    rows(&format!("SELECT date, {col} AS value FROM {t} WHERE {col} IS NOT NULL ORDER BY date"), &[])
}

/// Custom charts: every activity (with Pulse features, load and workout type) and every day of
/// wellness / load / body data, so the UI can filter, group and plot any metric client-side.
#[tauri::command]
fn chart_data() -> Result<Value, String> {
    let (wc, wj) = wt_join("w.type AS wtype");
    let (lc, lj) = if has_table("activity_load") { ("l.load AS pulse_load, l.intensity AS pulse_intensity", "LEFT JOIN activity_load l USING(activity_id)") }
                   else { ("NULL AS pulse_load, NULL AS pulse_intensity", "") };
    Ok(json!({
        "activities": rows(&format!(
            "SELECT a.activity_id, a.date, a.name, a.type, a.distance_m, a.duration_s, a.moving_s, a.elev_gain_m, a.avg_speed_mps,
                    a.avg_gap_speed_mps, a.avg_hr, a.max_hr, a.avg_cadence_spm, a.avg_power_w, a.norm_power_w, a.avg_stride_m,
                    a.avg_gct_ms, a.avg_vert_osc_cm, a.avg_vert_ratio, a.calories, a.training_load, a.aerobic_te, a.anaerobic_te,
                    a.vo2max, a.hr_z1_s, a.hr_z2_s, a.hr_z3_s, a.hr_z4_s, a.hr_z5_s, a.temp_c, a.humidity, a.avg_resp_rate,
                    a.fastest_1k_s, a.fastest_5k_s, a.fastest_10k_s,
                    f.ef, f.decoupling_pct, f.gap_mps, f.drift_onset_km, f.hr_drift_pct, m.rpe, m.feel, {lc}, {wc}
             FROM activities a LEFT JOIN run_features f USING(activity_id) LEFT JOIN fit_meta m USING(activity_id) {lj} {wj}
             ORDER BY a.start_local"), &[])?,
        "daily": rows("SELECT * FROM daily ORDER BY date", &[])?,
        "load": rows("SELECT * FROM load_daily ORDER BY date", &[])?,
        "body": rows("SELECT date, hrv_z, rhr_z, sleep_debt_h, readiness FROM body_daily ORDER BY date", &[])?,
    }))
}

/// Saved custom-chart dashboards of the active profile (data/profiles/<slug>/charts.json).
#[tauri::command]
fn charts_get() -> Result<Value, String> {
    Ok(std::fs::read_to_string(profile_dir().join("charts.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null))
}

#[tauri::command]
fn charts_save(data: String) -> Result<(), String> {
    let v: Value = serde_json::from_str(&data).map_err(|e| format!("bad charts json: {e}"))?;
    let path = profile_dir().join("charts.json");
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(&v).unwrap()).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
fn trainings() -> Result<Value, String> {
    Ok(json!({
        "confidence": rows("SELECT * FROM confidence", &[])?,
        "workouts": rows("SELECT * FROM workouts", &[])?,
        "state": rows("SELECT * FROM training_state", &[])?,
    }))
}

#[tauri::command]
fn accuracy() -> Result<Value, String> {
    Ok(json!({
        "events": rows("SELECT * FROM events ORDER BY date DESC", &[])?,
        "backtest": rows("SELECT * FROM backtest ORDER BY date", &[])?,
        "heat": rows("SELECT value, lo, hi, n, method, detail FROM estimates WHERE metric = 'heat_bpm_per_c' ORDER BY date DESC LIMIT 1", &[])?,
        "calibration": rows("SELECT value, detail FROM body_stats WHERE key = 'recovery_calibration'", &[])?,
    }))
}

/// Mark an activity as race / test / none, or clear the override ("auto").
#[tauri::command]
fn set_event(activity_id: i64, kind: String) -> Result<(), String> {
    if !["race", "test", "none", "auto"].contains(&kind.as_str()) {
        return Err("bad kind".into());
    }
    let path = profile_dir().join("overrides.json");
    let mut v: Value = std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(|| json!({}));
    if !v.get("events").map(|e| e.is_object()).unwrap_or(false) {
        v["events"] = json!({});
    }
    let ev = v["events"].as_object_mut().unwrap();
    if kind == "auto" { ev.remove(&activity_id.to_string()); } else { ev.insert(activity_id.to_string(), json!(kind)); }
    std::fs::write(&path, serde_json::to_string_pretty(&v).unwrap()).map_err(|e| e.to_string())
}

/// Recompute models offline (after an override), streaming output like run_sync.
#[tauri::command]
async fn run_models(app: AppHandle) -> Result<i32, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let out = garmin_sync(&active_slug(), &["models"])
            .output()
            .map_err(|e| format!("could not start: {e}"))?;
        let _ = app.emit("sync-log", String::from_utf8_lossy(&out.stdout).to_string());
        Ok(out.status.code().unwrap_or(-1))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn days_with_detail() -> Result<Value, String> {
    let dir = profile_dir().join("raw/daily");
    let Ok(rd) = std::fs::read_dir(dir) else { return Ok(json!([])) };
    let mut out: Vec<String> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.path().join("sleep_detail.json").metadata().map(|m| m.len() > 2000).unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    out.sort();
    Ok(json!(out))
}

fn uv_binary() -> PathBuf {
    // GUI apps do not inherit the shell PATH, so look in the usual install places.
    let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_default();
    let cands = if cfg!(windows) {
        vec![format!("{home}\\.local\\bin\\uv.exe"), format!("{home}\\.cargo\\bin\\uv.exe")]
    } else {
        vec![format!("{home}/.local/bin/uv"), format!("{home}/.cargo/bin/uv"), "/opt/homebrew/bin/uv".into(), "/usr/local/bin/uv".into()]
    };
    for p in cands {
        if Path::new(&p).exists() {
            return PathBuf::from(p);
        }
    }
    PathBuf::from("uv")
}

/// Run `garmin-sync sync`, streaming each output line to the UI as a `sync-log` event.
#[tauri::command]
async fn run_sync(app: AppHandle) -> Result<i32, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = garmin_sync(&active_slug(), &["sync"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("could not start sync: {e}"))?;
        let stderr = child.stderr.take();
        let app2 = app.clone();
        let err_thread = std::thread::spawn(move || {
            if let Some(s) = stderr {
                for line in BufReader::new(s).lines().map_while(Result::ok) {
                    let _ = app2.emit("sync-log", line);
                }
            }
        });
        if let Some(out) = child.stdout.take() {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                let _ = app.emit("sync-log", line);
            }
        }
        let _ = err_thread.join();
        let code = child.wait().map_err(|e| e.to_string())?.code().unwrap_or(-1);
        let _ = app.emit("sync-done", code);
        Ok(code)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            init_locations(Some(app.handle()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            overview, estimates, zones, mean_max, segments, run_features, dfa, activities, activity, daily, day, days_with_detail, run_sync, profiles, set_profile, add_profile, load, body, predictions, zones_detail, history, trainings, accuracy, set_event, run_models, calendar, set_workout_type, chart_data, charts_get, charts_save
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pulse");
}

/// Browser mode: `pulse --serve 1421` exposes the read-only commands over HTTP
/// so the UI can be opened in any browser (no sync button there).
pub fn serve(port: u16) {
    init_locations(None);
    let server = tiny_http::Server::http(("127.0.0.1", port)).expect("cannot bind");
    println!("Pulse data server on http://127.0.0.1:{port}");
    for req in server.incoming_requests() {
        let url = req.url().to_string();
        let (path, query) = url.split_once('?').unwrap_or((&url, ""));
        let arg = |k: &str| -> i64 {
            query.split('&').filter_map(|kv| kv.split_once('=')).find(|(a, _)| *a == k).and_then(|(_, v)| v.parse().ok()).unwrap_or(0)
        };
        let res = match path.trim_start_matches('/') {
            "overview" => overview(),
            "estimates" => estimates(),
            "zones" => zones(),
            "mean_max" => mean_max(),
            "segments" => segments(arg("days")),
            "run_features" => run_features(),
            "dfa" => dfa(arg("days")),
            "activities" => activities(),
            "activity" => activity(arg("id")),
            "daily" => daily(arg("days")),
            "day" => day(query.split('&').filter_map(|kv| kv.split_once('=')).find(|(a, _)| *a == "date").map(|(_, v)| v.to_string()).unwrap_or_default()),
            "days_with_detail" => days_with_detail(),
            "profiles" => profiles(),
            "load" => load(),
            "body" => body(),
            "predictions" => predictions(),
            "zones_detail" => zones_detail(),
            "trainings" => trainings(),
            "accuracy" => accuracy(),
            "chart_data" => chart_data(),
            "charts_get" => charts_get(),
            "calendar" => {
                let get = |k: &str| query.split('&').filter_map(|kv| kv.split_once('=')).find(|(a, _)| *a == k).map(|(_, v)| v.to_string()).unwrap_or_default();
                calendar(get("from"), get("to"))
            }
            "history" => {
                let get = |k: &str| query.split('&').filter_map(|kv| kv.split_once('=')).find(|(a, _)| *a == k).map(|(_, v)| v.to_string()).unwrap_or_default();
                history(get("table"), get("col"))
            }
            other => Err(format!("unknown command {other}")),
        };
        let cors = tiny_http::Header::from_bytes("Access-Control-Allow-Origin", "*").unwrap();
        let ctype = tiny_http::Header::from_bytes("Content-Type", "application/json").unwrap();
        let resp = match res {
            Ok(v) => tiny_http::Response::from_string(v.to_string()).with_header(ctype),
            Err(e) => tiny_http::Response::from_string(e).with_status_code(500),
        };
        let _ = req.respond(resp.with_header(cors));
    }
}
