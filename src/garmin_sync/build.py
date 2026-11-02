"""Build data/garmin.db from data/raw (no network).

Parsing is defensive: Garmin payloads vary by device and over time, so every
field is optional. Anything not mapped to a column is still in data/raw.
"""

from __future__ import annotations

import json
import logging
import sqlite3
from pathlib import Path
from typing import Any

import fitdecode

from .paths import DB_PATH, RAW

log = logging.getLogger("garmin_sync")

SCHEMA = """
CREATE TABLE IF NOT EXISTS activities (
  activity_id INTEGER PRIMARY KEY,
  name TEXT, type TEXT, parent_type TEXT,
  start_local TEXT, start_gmt TEXT, date TEXT,
  distance_m REAL, duration_s REAL, moving_s REAL, elapsed_s REAL,
  elev_gain_m REAL, elev_loss_m REAL,
  avg_speed_mps REAL, max_speed_mps REAL, avg_gap_speed_mps REAL,
  avg_pace_s_per_km REAL,
  avg_hr REAL, max_hr REAL,
  avg_cadence_spm REAL, max_cadence_spm REAL,
  avg_power_w REAL, norm_power_w REAL,
  avg_stride_m REAL, avg_gct_ms REAL, avg_vert_osc_cm REAL, avg_vert_ratio REAL,
  calories REAL, training_load REAL,
  aerobic_te REAL, anaerobic_te REAL, te_label TEXT,
  vo2max REAL, body_battery_delta REAL,
  hr_z1_s REAL, hr_z2_s REAL, hr_z3_s REAL, hr_z4_s REAL, hr_z5_s REAL,
  min_temp_c REAL, max_temp_c REAL,
  location TEXT, description TEXT, workout_id INTEGER, lap_count INTEGER,
  avg_resp_rate REAL, steps REAL,
  temp_c REAL, dew_c REAL, humidity REAL, wind_kph REAL, feels_c REAL, event_type TEXT,
  fastest_1k_s REAL, fastest_mile_s REAL, fastest_5k_s REAL, fastest_10k_s REAL, fastest_half_s REAL,
  pw_z1_s REAL, pw_z2_s REAL, pw_z3_s REAL, pw_z4_s REAL, pw_z5_s REAL,
  has_fit INTEGER
);
CREATE TABLE IF NOT EXISTS laps (
  activity_id INTEGER, lap_index INTEGER,
  start_time TEXT, distance_m REAL, duration_s REAL, moving_s REAL,
  avg_speed_mps REAL, max_speed_mps REAL, avg_hr REAL, max_hr REAL,
  avg_cadence_spm REAL, avg_power_w REAL, elev_gain_m REAL, elev_loss_m REAL,
  intensity TEXT, trigger TEXT,
  PRIMARY KEY (activity_id, lap_index)
);
CREATE TABLE IF NOT EXISTS samples (
  activity_id INTEGER, t_s REAL, timestamp TEXT,
  lat REAL, lon REAL, distance_m REAL, speed_mps REAL, hr REAL,
  cadence_spm REAL, altitude_m REAL, power_w REAL, temperature_c REAL,
  vert_osc_mm REAL, gct_ms REAL, step_length_mm REAL, vert_ratio REAL,
  PRIMARY KEY (activity_id, t_s)
);
CREATE TABLE IF NOT EXISTS fit_meta (
  activity_id INTEGER PRIMARY KEY,
  garmin_lthr REAL, garmin_max_hr REAL, garmin_rest_hr REAL, garmin_ftp_w REAL,
  hr_zone_bounds TEXT, power_zone_bounds TEXT, hr_calc_type TEXT,
  rpe REAL, feel REAL, total_work_j REAL, avg_resp_rate REAL, weight_kg REAL
);
CREATE TABLE IF NOT EXISTS rr (
  activity_id INTEGER, idx INTEGER, rr_ms REAL,
  PRIMARY KEY (activity_id, idx)
);
CREATE TABLE IF NOT EXISTS daily (
  date TEXT PRIMARY KEY,
  resting_hr REAL, min_hr REAL, max_hr REAL,
  steps REAL, total_kcal REAL, active_kcal REAL,
  stress_avg REAL, stress_max REAL,
  bb_high REAL, bb_low REAL, bb_charged REAL, bb_drained REAL,
  intensity_min_moderate REAL, intensity_min_vigorous REAL,
  respiration_waking_avg REAL, spo2_avg REAL,
  sleep_s REAL, sleep_deep_s REAL, sleep_light_s REAL, sleep_rem_s REAL, sleep_awake_s REAL,
  sleep_score REAL, sleep_start TEXT, sleep_end TEXT, sleep_stress REAL,
  sleep_avg_hr REAL, sleep_min_hr REAL, sleep_resp_avg REAL, sleep_spo2_avg REAL, bb_overnight_gain REAL, restless_moments REAL,
  hrv_last_night REAL, hrv_weekly_avg REAL, hrv_5min_high REAL, hrv_status TEXT,
  hrv_baseline_low REAL, hrv_baseline_high REAL,
  readiness_score REAL, readiness_level TEXT, recovery_time_h REAL,
  training_status TEXT, acute_load REAL, chronic_load REAL, acwr REAL, acwr_status TEXT,
  load_aerobic_low REAL, load_aerobic_high REAL, load_anaerobic REAL, load_balance TEXT,
  vo2max_run REAL, weight_kg REAL
);
CREATE TABLE IF NOT EXISTS metrics (
  date TEXT, metric TEXT, value REAL, detail TEXT,
  PRIMARY KEY (date, metric)
);
"""


def _load(path: Path) -> Any:
    try:
        return json.loads(path.read_text())
    except Exception:
        return None


def _get(d: Any, *keys: str, default=None):
    for k in keys:
        if isinstance(d, list):
            d = d[0] if d else None
        if not isinstance(d, dict):
            return default
        d = d.get(k)
    return default if d is None else d


def _first(d: Any) -> Any:
    if isinstance(d, list):
        return d[0] if d else None
    return d


def _num(v) -> float | None:
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


def _upsert(con: sqlite3.Connection, table: str, row: dict) -> None:
    cols = ",".join(row)
    q = ",".join("?" * len(row))
    con.execute(f"INSERT OR REPLACE INTO {table} ({cols}) VALUES ({q})", list(row.values()))


def _device_map_value(d: Any) -> dict:
    """Training status payloads are keyed by device id; take the primary one."""
    if not isinstance(d, dict) or not d:
        return {}
    vals = [v for v in d.values() if isinstance(v, dict)]
    prim = [v for v in vals if v.get("primaryTrainingDevice")]
    return (prim or vals or [{}])[0]


# ---------------------------------------------------------------- activities

def _f2c(f) -> float | None:
    v = _num(f)
    return None if v is None else (v - 32) * 5 / 9


def _activity_row(item: dict, full: dict | None, weather: dict | None = None) -> dict:
    s = (full or {}).get("summaryDTO") or {}
    at = item.get("activityType") or {}
    speed = _num(item.get("averageSpeed"))
    row = {
        "activity_id": item.get("activityId"),
        "name": item.get("activityName"),
        "type": at.get("typeKey"),
        "parent_type": {1: "running", 2: "cycling", 26: "swimming"}.get(at.get("parentTypeId"), None),
        "start_local": item.get("startTimeLocal"),
        "start_gmt": item.get("startTimeGMT"),
        "date": (item.get("startTimeLocal") or "")[:10] or None,
        "distance_m": _num(item.get("distance")),
        "duration_s": _num(item.get("duration")),
        "moving_s": _num(item.get("movingDuration")),
        "elapsed_s": _num(item.get("elapsedDuration")),
        "elev_gain_m": _num(item.get("elevationGain")),
        "elev_loss_m": _num(item.get("elevationLoss")),
        "avg_speed_mps": speed,
        "max_speed_mps": _num(item.get("maxSpeed")),
        "avg_gap_speed_mps": _num(item.get("avgGradeAdjustedSpeed") or s.get("avgGradeAdjustedSpeed")),
        "avg_pace_s_per_km": 1000 / speed if speed else None,
        "avg_hr": _num(item.get("averageHR")),
        "max_hr": _num(item.get("maxHR")),
        "avg_cadence_spm": _num(item.get("averageRunningCadenceInStepsPerMinute")),
        "max_cadence_spm": _num(item.get("maxRunningCadenceInStepsPerMinute")),
        "avg_power_w": _num(item.get("avgPower")),
        "norm_power_w": _num(item.get("normPower")),
        "avg_stride_m": (_num(item.get("avgStrideLength")) or 0) / 100 or None,
        "avg_gct_ms": _num(item.get("avgGroundContactTime")),
        "avg_vert_osc_cm": _num(item.get("avgVerticalOscillation")),
        "avg_vert_ratio": _num(item.get("avgVerticalRatio")),
        "calories": _num(item.get("calories")),
        "training_load": _num(item.get("activityTrainingLoad")),
        "aerobic_te": _num(item.get("aerobicTrainingEffect")),
        "anaerobic_te": _num(item.get("anaerobicTrainingEffect")),
        "te_label": item.get("trainingEffectLabel"),
        "vo2max": _num(item.get("vO2MaxValue")),
        "body_battery_delta": _num(item.get("differenceBodyBattery")),
        "min_temp_c": _num(item.get("minTemperature")),
        "max_temp_c": _num(item.get("maxTemperature")),
        "location": item.get("locationName"),
        "description": item.get("description") or (full or {}).get("description"),
        "workout_id": item.get("workoutId"),
        "lap_count": item.get("lapCount"),
        "avg_resp_rate": _num(item.get("avgRespirationRate")),
        "steps": _num(item.get("steps")),
        "fastest_1k_s": _num(item.get("fastestSplit_1000")),
        "fastest_mile_s": _num(item.get("fastestSplit_1609")),
        "fastest_5k_s": _num(item.get("fastestSplit_5000")),
        "fastest_10k_s": _num(item.get("fastestSplit_10000")),
        "fastest_half_s": _num(item.get("fastestSplit_21098")),
        # Garmin weather (nearest station at start time) is in Fahrenheit / mph
        "temp_c": _f2c((weather or {}).get("temp")),
        "dew_c": _f2c((weather or {}).get("dewPoint")),
        "humidity": _num((weather or {}).get("relativeHumidity")),
        "wind_kph": (_num((weather or {}).get("windSpeed")) or 0) * 1.609 if (weather or {}).get("windSpeed") is not None else None,
        "feels_c": _f2c((weather or {}).get("apparentTemp")),
        "event_type": (item.get("eventType") or {}).get("typeKey"),
    }
    if row["vo2max"] is None:
        row["vo2max"] = _num(s.get("vO2MaxValue") or (full or {}).get("vO2MaxValue"))
    for z in range(1, 6):
        row[f"hr_z{z}_s"] = _num(item.get(f"hrTimeInZone_{z}"))
        row[f"pw_z{z}_s"] = _num(item.get(f"powerTimeInZone_{z}"))
    return row


SEMI = 180 / 2**31


def _fit_records(path: Path):
    """Yield (kind, fields) for FIT record and lap messages."""
    with fitdecode.FitReader(str(path), check_crc=fitdecode.CrcCheck.DISABLED) as fr:
        for frame in fr:
            if frame.frame_type == fitdecode.FIT_FRAME_DATA and frame.name in ("record", "lap", "session", "time_in_zone", "user_profile", "hrv"):
                f = {}
                for fld in frame.fields:
                    if fld.value is not None:
                        f[fld.name] = fld.value
                yield frame.name, f


def _build_fit(con: sqlite3.Connection, aid: int, path: Path) -> bool:
    samples, laps, rr = [], [], []
    meta: dict = {}
    t0 = None
    try:
        for kind, f in _fit_records(path):
            if kind == "lap":
                laps.append(f)
                continue
            if kind == "session":
                meta.update(rpe=_num(f.get("workout_rpe")), feel=_num(f.get("workout_feel")), total_work_j=_num(f.get("total_work")),
                            avg_resp_rate=_num(f.get("enhanced_avg_respiration_rate")))
                continue
            if kind == "hrv":
                # beat-to-beat R-R intervals in seconds (requires "Log HRV" + chest strap)
                rr.extend(v * 1000 for v in (f.get("time") or ()) if v is not None and v < 60)
                continue
            if kind == "user_profile":
                meta["weight_kg"] = _num(f.get("weight"))
                continue
            if kind == "time_in_zone":
                if f.get("reference_mesg") == "session":
                    meta.update(garmin_lthr=_num(f.get("threshold_heart_rate")), garmin_max_hr=_num(f.get("max_heart_rate")),
                                garmin_rest_hr=_num(f.get("resting_heart_rate")), garmin_ftp_w=_num(f.get("functional_threshold_power")),
                                hr_zone_bounds=json.dumps(f.get("hr_zone_high_boundary")), power_zone_bounds=json.dumps(f.get("power_zone_high_boundary")),
                                hr_calc_type=str(f.get("hr_calc_type")) if f.get("hr_calc_type") is not None else None)
                continue
            ts = f.get("timestamp")
            if ts is None:
                continue
            t0 = t0 or ts
            cad = f.get("cadence")
            if cad is not None:
                cad = (cad + (f.get("fractional_cadence") or 0)) * 2  # FIT running cadence is per leg
            lat, lon = f.get("position_lat"), f.get("position_long")
            samples.append((
                aid, (ts - t0).total_seconds(), ts.isoformat(),
                lat * SEMI if isinstance(lat, int) else None,
                lon * SEMI if isinstance(lon, int) else None,
                _num(f.get("distance")),
                _num(f.get("enhanced_speed", f.get("speed"))),
                _num(f.get("heart_rate")),
                cad,
                _num(f.get("enhanced_altitude", f.get("altitude"))),
                _num(f.get("power")),
                _num(f.get("temperature")),
                _num(f.get("vertical_oscillation")),
                _num(f.get("stance_time")),
                _num(f.get("step_length")),
                _num(f.get("vertical_ratio")),
            ))
    except Exception as e:
        log.warning("FIT parse failed for %s: %s", aid, e)
        return False
    if meta:
        _upsert(con, "fit_meta", {"activity_id": aid, **meta})
    if rr:
        con.execute("DELETE FROM rr WHERE activity_id=?", (aid,))
        con.executemany("INSERT INTO rr VALUES (?,?,?)", [(aid, i, v) for i, v in enumerate(rr)])
    con.execute("DELETE FROM samples WHERE activity_id=?", (aid,))
    con.executemany("INSERT OR REPLACE INTO samples VALUES (" + ",".join("?" * 16) + ")", samples)
    if laps:
        con.execute("DELETE FROM laps WHERE activity_id=?", (aid,))
        for i, f in enumerate(laps):
            cad = f.get("avg_running_cadence") or f.get("avg_cadence")
            _upsert(con, "laps", {
                "activity_id": aid, "lap_index": i,
                "start_time": str(f.get("start_time")),
                "distance_m": _num(f.get("total_distance")),
                "duration_s": _num(f.get("total_timer_time")),
                "moving_s": _num(f.get("total_moving_time")),
                "avg_speed_mps": _num(f.get("enhanced_avg_speed", f.get("avg_speed"))),
                "max_speed_mps": _num(f.get("enhanced_max_speed", f.get("max_speed"))),
                "avg_hr": _num(f.get("avg_heart_rate")),
                "max_hr": _num(f.get("max_heart_rate")),
                "avg_cadence_spm": (cad + (f.get("avg_fractional_cadence") or 0)) * 2 if cad else None,
                "avg_power_w": _num(f.get("avg_power")),
                "elev_gain_m": _num(f.get("total_ascent")),
                "elev_loss_m": _num(f.get("total_descent")),
                "intensity": str(f.get("intensity")) if f.get("intensity") is not None else None,
                "trigger": str(f.get("lap_trigger")) if f.get("lap_trigger") is not None else None,
            })
    return True


def _build_laps_from_splits(con: sqlite3.Connection, aid: int, splits: Any) -> None:
    for i, lap in enumerate((splits or {}).get("lapDTOs") or []):
        _upsert(con, "laps", {
            "activity_id": aid, "lap_index": i,
            "start_time": lap.get("startTimeGMT"),
            "distance_m": _num(lap.get("distance")),
            "duration_s": _num(lap.get("duration")),
            "moving_s": _num(lap.get("movingDuration")),
            "avg_speed_mps": _num(lap.get("averageSpeed")),
            "max_speed_mps": _num(lap.get("maxSpeed")),
            "avg_hr": _num(lap.get("averageHR")),
            "max_hr": _num(lap.get("maxHR")),
            "avg_cadence_spm": _num(lap.get("averageRunCadence")),
            "avg_power_w": _num(lap.get("averagePower")),
            "elev_gain_m": _num(lap.get("elevationGain")),
            "elev_loss_m": _num(lap.get("elevationLoss")),
            "intensity": lap.get("intensityType"),
            "trigger": None,
        })


def build_activities(con: sqlite3.Connection, rebuild_samples: bool = False) -> int:
    root = RAW / "activities"
    if not root.exists():
        return 0
    have_samples = {r[0] for r in con.execute("SELECT DISTINCT activity_id FROM samples")}
    n = 0
    for d in sorted(p for p in root.iterdir() if p.is_dir()):
        item = _load(d / "list_item.json")
        if not item:
            continue
        aid = int(item["activityId"])
        row = _activity_row(item, _load(d / "activity.json"), _load(d / "weather.json"))
        fit = d / "activity.fit"
        row["has_fit"] = int(fit.exists())
        _upsert(con, "activities", row)
        if fit.exists() and (rebuild_samples or aid not in have_samples):
            if not _build_fit(con, aid, fit):
                _build_laps_from_splits(con, aid, _load(d / "splits.json"))
        elif not fit.exists():
            _build_laps_from_splits(con, aid, _load(d / "splits.json"))
        n += 1
    return n


# ---------------------------------------------------------------- daily

def _daily_row(day: str, d: Path) -> dict:
    s = _load(d / "summary.json") or {}
    detail = _load(d / "sleep_detail.json") or {}
    sl = _load(d / "sleep.json") or {}
    # sleep_detail (unofficial) is the richest; Personal API sleep.json is unwrapped
    sd = detail.get("dailySleepDTO") or sl.get("dailySleepDTO") or (sl if "sleepTimeSeconds" in sl else {})
    hrv = (_load(d / "hrv.json") or {}).get("hrvSummary") or {}
    if not hrv.get("lastNightAvg") and detail.get("avgOvernightHrv"):
        hrv = {**hrv, "lastNightAvg": detail.get("avgOvernightHrv"), "status": hrv.get("status") or detail.get("hrvStatus")}
    tr = _first(_load(d / "training_readiness.json")) or {}
    ts = _load(d / "training_status.json") or {}
    mm = _first(_load(d / "max_metrics.json")) or {}
    bc = _load(d / "body_composition.json") or {}

    status = _device_map_value(_get(ts, "mostRecentTrainingStatus", "latestTrainingStatusData"))
    acute = status.get("acuteTrainingLoadDTO") or {}
    balance = _device_map_value(_get(ts, "mostRecentTrainingLoadBalance", "metricsTrainingLoadBalanceDTOMap"))
    vo2 = _get(ts, "mostRecentVO2Max", "generic", "vo2MaxPreciseValue") or _get(mm, "generic", "vo2MaxPreciseValue")
    weight_g = _get(bc, "totalAverage", "weight")

    return {
        "date": day,
        "resting_hr": _num(s.get("restingHeartRate")),
        "min_hr": _num(s.get("minHeartRate")),
        "max_hr": _num(s.get("maxHeartRate")),
        "steps": _num(s.get("totalSteps")),
        "total_kcal": _num(s.get("totalKilocalories")),
        "active_kcal": _num(s.get("activeKilocalories")),
        "stress_avg": _num(s.get("averageStressLevel")),
        "stress_max": _num(s.get("maxStressLevel")),
        "bb_high": _num(s.get("bodyBatteryHighestValue")),
        "bb_low": _num(s.get("bodyBatteryLowestValue")),
        "bb_charged": _num(s.get("bodyBatteryChargedValue")),
        "bb_drained": _num(s.get("bodyBatteryDrainedValue")),
        "intensity_min_moderate": _num(s.get("moderateIntensityMinutes")),
        "intensity_min_vigorous": _num(s.get("vigorousIntensityMinutes")),
        "respiration_waking_avg": _num(s.get("avgWakingRespirationValue")),
        "spo2_avg": _num(s.get("averageSpo2")),
        "sleep_s": _num(sd.get("sleepTimeSeconds")),
        "sleep_deep_s": _num(sd.get("deepSleepSeconds")),
        "sleep_light_s": _num(sd.get("lightSleepSeconds")),
        "sleep_rem_s": _num(sd.get("remSleepSeconds")),
        "sleep_awake_s": _num(sd.get("awakeSleepSeconds")),
        "sleep_score": _num(_get(sd, "sleepScores", "overall", "value")),
        "sleep_start": sd.get("sleepStartTimestampLocal"),
        "sleep_end": sd.get("sleepEndTimestampLocal"),
        "sleep_stress": _num(sd.get("avgSleepStress")),
        "sleep_avg_hr": _num(sd.get("avgHeartRate")),
        "sleep_min_hr": min((x["value"] for x in detail.get("sleepHeartRate") or [] if x.get("value")), default=None),
        "sleep_resp_avg": _num(sd.get("averageRespirationValue")),
        "sleep_spo2_avg": _num(sd.get("averageSpO2Value")),
        "bb_overnight_gain": _num(detail.get("bodyBatteryChange")),
        "restless_moments": _num(detail.get("restlessMomentsCount")),
        "hrv_last_night": _num(hrv.get("lastNightAvg")),
        "hrv_weekly_avg": _num(hrv.get("weeklyAvg")),
        "hrv_5min_high": _num(hrv.get("lastNight5MinHigh")),
        "hrv_status": hrv.get("status"),
        "hrv_baseline_low": _num(_get(hrv, "baseline", "balancedLow")),
        "hrv_baseline_high": _num(_get(hrv, "baseline", "balancedUpper")),
        "readiness_score": _num(tr.get("score")),
        "readiness_level": tr.get("level"),
        "recovery_time_h": (_num(tr.get("recoveryTime")) or 0) / 60 or None,
        "training_status": status.get("trainingStatusFeedbackPhrase") or (str(status["trainingStatus"]) if status.get("trainingStatus") is not None else None),
        "acute_load": _num(acute.get("dailyTrainingLoadAcute")),
        "chronic_load": _num(acute.get("dailyTrainingLoadChronic")),
        "acwr": _num(acute.get("dailyAcuteChronicWorkloadRatio")),
        "acwr_status": acute.get("acwrStatus"),
        "load_aerobic_low": _num(balance.get("monthlyLoadAerobicLow")),
        "load_aerobic_high": _num(balance.get("monthlyLoadAerobicHigh")),
        "load_anaerobic": _num(balance.get("monthlyLoadAnaerobic")),
        "load_balance": balance.get("trainingBalanceFeedbackPhrase"),
        "vo2max_run": _num(vo2),
        "weight_kg": _num(weight_g) / 1000 if _num(weight_g) else None,
    }


def build_daily(con: sqlite3.Connection) -> int:
    root = RAW / "daily"
    if not root.exists():
        return 0
    n = 0
    for d in sorted(p for p in root.iterdir() if p.is_dir()):
        _upsert(con, "daily", _daily_row(d.name, d))
        n += 1
    return n


# ---------------------------------------------------------------- metrics

def _walk_dicts(obj: Any):
    if isinstance(obj, dict):
        yield obj
        for v in obj.values():
            yield from _walk_dicts(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _walk_dicts(v)


RACE_KEYS = {"time5K": "race_pred_5k_s", "time10K": "race_pred_10k_s",
             "timeHalfMarathon": "race_pred_half_s", "timeMarathon": "race_pred_marathon_s"}


def build_metrics(con: sqlite3.Connection) -> int:
    """Best-effort extraction of dated metrics from range payloads."""
    rows: list[tuple] = []
    root = RAW / "ranges"
    for f in sorted((root / "race_predictions").glob("*.json")) if root.exists() else []:
        if f.name.endswith(".error.json"):
            continue
        for d in _walk_dicts(_load(f)):
            day = (d.get("calendarDate") or "")[:10]
            if day:
                for k, m in RACE_KEYS.items():
                    if d.get(k):
                        rows.append((day, m, _num(d[k]), None))
    latest = _load(RAW / "profile" / "race_predictions_latest.json")
    if isinstance(latest, dict) and latest.get("calendarDate"):
        for k, m in RACE_KEYS.items():
            if latest.get(k):
                rows.append((latest["calendarDate"][:10], m, _num(latest[k]), None))
    for f in sorted((root / "endurance_score").glob("*.json")) if root.exists() else []:
        if f.name.endswith(".error.json"):
            continue
        for d in _walk_dicts(_load(f)):
            day = (d.get("calendarDate") or "")[:10]
            if day and d.get("overallScore") is not None:
                rows.append((day, "endurance_score", _num(d["overallScore"]), d.get("classification") and str(d["classification"])))
    for f in sorted((root / "hill_score").glob("*.json")) if root.exists() else []:
        if f.name.endswith(".error.json"):
            continue
        for d in _walk_dicts(_load(f)):
            day = (d.get("calendarDate") or "")[:10]
            if day and d.get("overallScore") is not None:
                rows.append((day, "hill_score", _num(d["overallScore"]), None))
                for k in ("strengthScore", "enduranceScore"):
                    if d.get(k) is not None:
                        rows.append((day, f"hill_{k}", _num(d[k]), None))
    for f in sorted((root / "lactate_threshold").glob("*.json")) if root.exists() else []:
        if f.name.endswith(".error.json"):
            continue
        payload = _load(f)
        for key, metric in (("speed", "lt_speed_mps"), ("heartRate", "lt_hr")):
            for d in _walk_dicts(_get(payload, key) if isinstance(payload, dict) and key in payload else []):
                day = (d.get("from") or d.get("calendarDate") or "")[:10]
                if day and d.get("value") is not None:
                    v = _num(d["value"])
                    # Garmin reports LT speed in m/s divided by 10 on some endpoints.
                    rows.append((day, metric, v * 10 if metric == "lt_speed_mps" and v and v < 1 else v, None))
    con.executemany("INSERT OR REPLACE INTO metrics VALUES (?,?,?,?)", rows)
    return len(rows)


# ---------------------------------------------------------------- entry

def connect(fresh: bool = False) -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    if fresh:
        # Summary tables are cheap to rebuild from data/raw and may gain columns;
        # samples/laps (slow FIT parsing) are kept unless rebuild_samples is set.
        con.executescript("DROP TABLE IF EXISTS activities; DROP TABLE IF EXISTS daily; DROP TABLE IF EXISTS metrics;")
    con.executescript(SCHEMA)
    return con


def build(rebuild_samples: bool = False) -> dict:
    con = connect(fresh=True)
    if rebuild_samples:
        con.executescript("DROP TABLE IF EXISTS samples; DROP TABLE IF EXISTS laps; DROP TABLE IF EXISTS fit_meta; DROP TABLE IF EXISTS rr;")
        con.executescript(SCHEMA)
    with con:
        out = {
            "activities": build_activities(con, rebuild_samples),
            "daily": build_daily(con),
            "metrics": build_metrics(con),
        }
    con.close()
    return out
