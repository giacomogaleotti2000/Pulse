"""Write analysis/ : compact CSV + Markdown views of the database for Claude."""

from __future__ import annotations

import sqlite3
from datetime import date, datetime

import pandas as pd

from .paths import ANALYSIS, DB_PATH

RACE_DATE = date(2026, 11, 27)
RUN_TYPES = ("running", "trail_running", "treadmill_running", "track_running", "street_running", "indoor_running", "virtual_run")


def _pace(s_per_km: float | None) -> str:
    if s_per_km is None or pd.isna(s_per_km) or s_per_km <= 0:
        return ""
    m, s = divmod(int(round(s_per_km)), 60)
    return f"{m}:{s:02d}"


def _hms(sec: float | None) -> str:
    if sec is None or pd.isna(sec):
        return ""
    h, r = divmod(int(round(sec)), 3600)
    m, s = divmod(r, 60)
    return f"{h}:{m:02d}:{s:02d}"


def load(con: sqlite3.Connection):
    acts = pd.read_sql("SELECT * FROM activities ORDER BY start_local", con)
    daily = pd.read_sql("SELECT * FROM daily ORDER BY date", con)
    metrics = pd.read_sql("SELECT * FROM metrics ORDER BY date", con)
    return acts, daily, metrics


def runs_of(acts: pd.DataFrame) -> pd.DataFrame:
    return acts[acts["type"].isin(RUN_TYPES) | (acts["parent_type"] == "running")].copy()


def weekly(acts: pd.DataFrame, daily: pd.DataFrame) -> pd.DataFrame:
    runs = runs_of(acts)
    if runs.empty:
        return pd.DataFrame()
    runs["week"] = pd.to_datetime(runs["date"]).dt.to_period("W-SUN").dt.start_time.dt.date
    g = runs.groupby("week")
    w = pd.DataFrame({
        "run_km": g["distance_m"].sum() / 1000,
        "runs": g.size(),
        "run_time_h": g["moving_s"].sum() / 3600,
        "long_run_km": g["distance_m"].max() / 1000,
        "elev_gain_m": g["elev_gain_m"].sum(),
        "run_load": g["training_load"].sum(),
        "avg_hr": g["avg_hr"].mean(),
    })
    for z in range(1, 6):
        w[f"z{z}_pct"] = g[f"hr_z{z}_s"].sum()
    zt = w[[f"z{z}_pct" for z in range(1, 6)]].sum(axis=1).replace(0, pd.NA)
    for z in range(1, 6):
        w[f"z{z}_pct"] = (w[f"z{z}_pct"] / zt * 100).astype("Float64").round(1)
    all_load = acts.assign(week=pd.to_datetime(acts["date"]).dt.to_period("W-SUN").dt.start_time.dt.date).groupby("week")["training_load"].sum()
    w["total_load_all_sports"] = all_load
    if not daily.empty:
        d = daily.assign(week=pd.to_datetime(daily["date"]).dt.to_period("W-SUN").dt.start_time.dt.date).groupby("week")
        w["rhr_avg"] = d["resting_hr"].mean()
        w["hrv_avg"] = d["hrv_last_night"].mean()
        w["sleep_h_avg"] = d["sleep_s"].mean() / 3600
        w["sleep_score_avg"] = d["sleep_score"].mean()
    w = w.reset_index().rename(columns={"index": "week"})
    return w.round(2)


def _summary_md(acts, daily, metrics, wk) -> str:
    today = date.today()
    runs = runs_of(acts)
    lines = [f"# Training snapshot ({today.isoformat()})", ""]
    lines.append(f"Marathon: {RACE_DATE.isoformat()}, **{(RACE_DATE - today).days} days** away.")
    if not acts.empty:
        lines.append(f"Data: {len(acts)} activities ({len(runs)} runs) from {acts['date'].min()} to {acts['date'].max()}; "
                     f"daily wellness {daily['date'].min() if not daily.empty else 'n/a'} to {daily['date'].max() if not daily.empty else 'n/a'}.")
    lines.append("")

    if not wk.empty:
        lines += ["## Last 12 weeks (runs)", "", "| week | km | runs | long km | load | z1-2 % | z4-5 % | RHR | HRV | sleep h |", "|---|---|---|---|---|---|---|---|---|---|"]
        for _, r in wk.tail(12).iterrows():
            def f(v, fmt="{:.0f}"):
                return "" if pd.isna(v) else fmt.format(v)
            lines.append(f"| {r['week']} | {f(r['run_km'], '{:.1f}')} | {r['runs']} | {f(r['long_run_km'], '{:.1f}')} | {f(r['run_load'])} | "
                         f"{f((r['z1_pct'] or 0) + (r['z2_pct'] or 0) if not pd.isna(r['z1_pct']) else None)} | "
                         f"{f((r['z4_pct'] or 0) + (r['z5_pct'] or 0) if not pd.isna(r['z4_pct']) else None)} | "
                         f"{f(r.get('rhr_avg'))} | {f(r.get('hrv_avg'))} | {f(r.get('sleep_h_avg'), '{:.1f}')} |")
        lines.append("")

    if not runs.empty:
        lines += ["## Last 14 runs", "", "| date | name | km | time | pace | HR | load | TE aer/ana |", "|---|---|---|---|---|---|---|---|"]
        for _, r in runs.tail(14).iterrows():
            lines.append(f"| {r['date']} | {r['name'] or ''} | {r['distance_m']/1000:.1f} | {_hms(r['moving_s'])} | {_pace(r['avg_pace_s_per_km'])} | "
                         f"{'' if pd.isna(r['avg_hr']) else int(r['avg_hr'])} | {'' if pd.isna(r['training_load']) else int(r['training_load'])} | "
                         f"{'' if pd.isna(r['aerobic_te']) else r['aerobic_te']}/{'' if pd.isna(r['anaerobic_te']) else r['anaerobic_te']} |")
        lines.append("")

    if not daily.empty:
        last = daily.dropna(subset=["resting_hr"]).tail(1)
        latest = {c: daily[c].dropna().iloc[-1] if daily[c].notna().any() else None for c in
                  ("vo2max_run", "training_status", "acute_load", "chronic_load", "acwr", "hrv_weekly_avg", "hrv_status", "readiness_score", "load_balance")}
        lines += ["## Latest physiology", ""]
        for k, v in latest.items():
            if v is not None:
                lines.append(f"- {k}: {v}")
        if not last.empty:
            lines.append(f"- resting_hr ({last['date'].iloc[0]}): {last['resting_hr'].iloc[0]:.0f}")
        lines.append("")

    if not metrics.empty:
        lines += ["## Latest Garmin metrics", ""]
        for m, g in metrics.groupby("metric"):
            r = g.iloc[-1]
            v = _hms(r["value"]) if m.startswith("race_pred") else (_pace(1000 / r["value"]) + " /km" if m == "lt_speed_mps" and r["value"] else r["value"])
            lines.append(f"- {m} ({r['date']}): {v}")
        lines.append("")
    return "\n".join(lines)


def _estimates_md(est: pd.DataFrame, zones: pd.DataFrame) -> str:
    if est.empty:
        return ""
    last = est[est["date"] == est["date"].max()].set_index("metric")
    lines = [f"## Our estimates ({est['date'].max()}), not Garmin's", "", "| metric | value | 95% band | n | method |", "|---|---|---|---|---|"]
    fmt = {"cs_mps": lambda v: f"{_pace(1000 / v)} /km", "lt1_mps": lambda v: f"{_pace(1000 / v)} /km", "speed_at_145": lambda v: f"{_pace(1000 / v)} /km",
           "ef_28d": lambda v: f"{v * 60:.2f} m/min per bpm"}
    for m, r in last.iterrows():
        f = fmt.get(m, lambda v: f"{v:.1f}")
        band = "" if pd.isna(r["lo"]) or pd.isna(r["hi"]) else f"{f(r['lo'])} to {f(r['hi'])}"
        lines.append(f"| {m} | {f(r['value'])} | {band} | {'' if pd.isna(r['n']) else int(r['n'])} | {r['method']} |")
    if not zones.empty:
        lines += ["", "### Personal zones (CS-anchored)", "", "| zone | pace | HR |", "|---|---|---|"]
        for _, z in zones.iterrows():
            hr = f"{'' if pd.isna(z['hr_lo']) else int(z['hr_lo'])}-{'' if pd.isna(z['hr_hi']) else int(z['hr_hi'])}"
            lines.append(f"| {z['zone']} | {z['pace_slow'] or '...'} to {z['pace_fast'] or '...'} | {hr} |")
    return "\n".join(lines) + "\n"


README = """# analysis/

Generated by `garmin-sync export` (also runs after every `sync`). Do not edit by hand.

- `summary.md`: start here. Race countdown, last 12 weeks, last 14 runs, latest physiology.
- `weekly.csv`: one row per ISO week (Mon start): run km/time/count, long run, load, HR zone %, RHR/HRV/sleep averages.
- `runs.csv`: every run with distance, pace (s/km), HR, cadence, running dynamics, load, training effect.
- `activities.csv`: all activities, all sports (same columns).
- `daily.csv`: one row per day: RHR, HRV, sleep stages/score, body battery, stress, readiness, acute/chronic load, ACWR, VO2max.
- `metrics.csv`: dated Garmin metrics in long format (race predictions in seconds, endurance/hill score, lactate threshold).
- `laps_recent.csv`: laps of runs in the last 120 days.
- `estimates.csv`: OUR model estimates over time (weekly): cs_mps (critical speed), dprime_m, cp_w, lt2_hr,
  lt1_hr, speed_at_145 (efficiency), ef_28d, plus garmin_* values for comparison. Each row has a 95% band,
  n (data points) and the method. See src/garmin_sync/engine/models.py for the maths.
- `zones.csv`: current personal zones (pace + HR) anchored to critical speed.
- `run_features.csv`: per run: GAP speed, efficiency factor, Pa:HR decoupling, HR drift.

Units: metres, seconds, m/s, bpm, steps/min. Pace columns are seconds per km.
Per-second streams (HR, pace, cadence, power, GPS) are in SQLite: `data/garmin.db`, table `samples`.
Raw Garmin JSON for anything not here: `data/raw/`.
"""


def export() -> dict:
    con = sqlite3.connect(DB_PATH)
    acts, daily, metrics = load(con)
    ANALYSIS.mkdir(parents=True, exist_ok=True)
    runs = runs_of(acts)
    wk = weekly(acts, daily)
    acts.to_csv(ANALYSIS / "activities.csv", index=False)
    runs.to_csv(ANALYSIS / "runs.csv", index=False)
    daily.to_csv(ANALYSIS / "daily.csv", index=False)
    metrics.to_csv(ANALYSIS / "metrics.csv", index=False)
    wk.to_csv(ANALYSIS / "weekly.csv", index=False)
    cutoff = (pd.Timestamp.today() - pd.Timedelta(days=120)).date().isoformat()
    laps = pd.read_sql(
        "SELECT a.date, a.name, l.* FROM laps l JOIN activities a USING(activity_id) WHERE a.date >= ? AND a.activity_id IN (%s) ORDER BY a.start_local, l.lap_index"
        % (",".join(str(i) for i in runs["activity_id"]) or "NULL"), con, params=(cutoff,))
    laps["pace_s_per_km"] = (1000 / laps["avg_speed_mps"]).where(laps["avg_speed_mps"] > 0)
    laps.to_csv(ANALYSIS / "laps_recent.csv", index=False)
    est_md = ""
    if con.execute("SELECT name FROM sqlite_master WHERE name='estimates'").fetchone():
        est = pd.read_sql("SELECT * FROM estimates ORDER BY date, metric", con)
        est.drop(columns=["detail"]).to_csv(ANALYSIS / "estimates.csv", index=False)
        zones = pd.read_sql("SELECT * FROM zones_current", con)
        zones.to_csv(ANALYSIS / "zones.csv", index=False)
        pd.read_sql("SELECT f.*, a.name FROM run_features f JOIN activities a USING(activity_id) ORDER BY f.date", con).to_csv(ANALYSIS / "run_features.csv", index=False)
        est_md = _estimates_md(est, zones)
    (ANALYSIS / "summary.md").write_text(_summary_md(acts, daily, metrics, wk) + est_md + f"\n_Generated {datetime.now():%Y-%m-%d %H:%M}_\n")
    (ANALYSIS / "README.md").write_text(README)
    con.close()
    return {"activities": len(acts), "runs": len(runs), "days": len(daily), "weeks": len(wk)}
