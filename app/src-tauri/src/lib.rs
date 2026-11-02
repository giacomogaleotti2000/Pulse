//! Pulse: Rust core of the desktop app.
//!
//! Serves data from the local SQLite database (built by the Python `garmin-sync`
//! pipeline) to the UI, and runs the sync as a child process with live progress.
//! Read-only on the database; secrets are never touched here (they stay in the
//! macOS Keychain and are read only by the Python sync).

use rusqlite::{types::ValueRef, Connection, OpenFlags, ToSql};
use serde_json::{json, Map, Value};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use tauri::{AppHandle, Emitter};

fn project_root() -> PathBuf {
    if let Ok(p) = std::env::var("PULSE_ROOT") {
        return PathBuf::from(p);
    }
    // app/src-tauri -> repo root
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().unwrap_or_default()
}

fn db() -> Result<Connection, String> {
    let path = project_root().join("data/garmin.db");
    Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("cannot open {}: {e}", path.display()))
}

/// Run a query and return rows as JSON objects (column name -> value).
fn rows(sql: &str, params: &[&dyn ToSql]) -> Result<Value, String> {
    let con = db()?;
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

const RUN_TYPES: &str = "('running','trail_running','treadmill_running','track_running','street_running','indoor_running','virtual_run')";

#[tauri::command]
fn overview() -> Result<Value, String> {
    let last_sync = std::fs::metadata(project_root().join("data/garmin.db"))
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
    rows(
        "SELECT a.activity_id, a.date, a.start_local, a.name, a.type, a.distance_m, a.moving_s, a.avg_pace_s_per_km,
                a.avg_hr, a.max_hr, a.elev_gain_m, a.training_load, a.aerobic_te, a.anaerobic_te, a.avg_power_w,
                a.avg_cadence_spm, a.has_fit, f.ef, f.decoupling_pct, f.gap_mps, m.rpe, m.feel
         FROM activities a LEFT JOIN run_features f USING(activity_id) LEFT JOIN fit_meta m USING(activity_id)
         ORDER BY a.start_local DESC",
        &[],
    )
}

#[tauri::command]
fn activity(id: i64) -> Result<Value, String> {
    Ok(json!({
        "summary": rows("SELECT * FROM activities WHERE activity_id = ?1", &[&id])?,
        // 1 Hz is too dense for the UI: one sample every 3 s keeps shape and stays fast
        "samples": rows("SELECT t_s, lat, lon, distance_m, speed_mps, hr, cadence_spm, altitude_m, power_w, gct_ms, vert_osc_mm
                         FROM samples WHERE activity_id = ?1 AND CAST(t_s AS INTEGER) % 3 = 0 ORDER BY t_s", &[&id])?,
        "laps": rows("SELECT * FROM laps WHERE activity_id = ?1 ORDER BY lap_index", &[&id])?,
        "features": rows("SELECT * FROM run_features WHERE activity_id = ?1", &[&id])?,
        "dfa": rows("SELECT t_mid_s, alpha1 FROM dfa_windows WHERE activity_id = ?1 ORDER BY t_mid_s", &[&id])?,
    }))
}

#[tauri::command]
fn daily(days: i64) -> Result<Value, String> {
    let since = format!("-{days} day");
    rows("SELECT * FROM daily WHERE date > date('now', ?1) ORDER BY date", &[&since])
}

fn uv_binary() -> PathBuf {
    // GUI apps do not inherit the shell PATH, so look in the usual install places.
    let home = std::env::var("HOME").unwrap_or_default();
    for p in [format!("{home}/.local/bin/uv"), "/opt/homebrew/bin/uv".into(), "/usr/local/bin/uv".into()] {
        if std::path::Path::new(&p).exists() {
            return PathBuf::from(p);
        }
    }
    PathBuf::from("uv")
}

/// Run `garmin-sync sync`, streaming each output line to the UI as a `sync-log` event.
#[tauri::command]
async fn run_sync(app: AppHandle) -> Result<i32, String> {
    let root = project_root();
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = Command::new(uv_binary())
            .args(["run", "garmin-sync", "sync"])
            .current_dir(&root)
            .env("PYTHONUNBUFFERED", "1")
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
        .invoke_handler(tauri::generate_handler![
            overview, estimates, zones, mean_max, segments, run_features, dfa, activities, activity, daily, run_sync
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pulse");
}

/// Browser mode: `pulse --serve 1421` exposes the read-only commands over HTTP
/// so the UI can be opened in any browser (no sync button there).
pub fn serve(port: u16) {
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
