"""Phase 3: body monitor against personal baselines.

- HRV: ln(overnight HRV). 7-day rolling mean compared with the 60-day mean and SD (Plews /
  Kiviniemi approach); the normal band is the 60-day mean +/- 0.5 SD. z = (ln7 - mean60) / sd60.
- Resting HR: same baseline method; z > 0 means higher than usual.
- Sleep: personal need = 60-day median nightly sleep (floor 7 h); debt = 7-night sum of shortfalls.
- Overnight recovery (0-100): 60 + 12 z_hrv(last night vs 60 d) - 10 z_rhr + 8 z_sleep(last night),
  clipped to 0-100. It describes how the body recovered overnight (autonomic state and sleep),
  not muscular fatigue: training load is reported next to it (form and yesterday's load), not mixed in.
- Flags: HRV below band for 3+ days; HRV low AND RHR high together (possible illness or
  overreach); sleep debt > 5 h; ACWR > 1.5 (load spike).
- Load -> recovery lag: correlation of daily load with the HRV z-score 1-3 days later.
"""

from __future__ import annotations

import json
import sqlite3

import numpy as np
import pandas as pd

SCHEMA = """
CREATE TABLE IF NOT EXISTS body_daily (
  date TEXT PRIMARY KEY,
  hrv REAL, hrv_ln7 REAL, hrv_base REAL, hrv_band_lo REAL, hrv_band_hi REAL, hrv_z REAL, hrv_night_z REAL,
  rhr REAL, rhr_base REAL, rhr_z REAL,
  sleep_h REAL, sleep_need_h REAL, sleep_debt_h REAL, sleep_z REAL,
  tsb REAL, readiness REAL, r_hrv REAL, r_rhr REAL, r_sleep REAL, r_load REAL,
  flags TEXT, load_prev REAL, ctl REAL
);
CREATE TABLE IF NOT EXISTS body_stats (
  key TEXT PRIMARY KEY, value REAL, detail TEXT
);
"""


def _z(x: pd.Series, mean: pd.Series, sd: pd.Series) -> pd.Series:
    return (x - mean) / sd.where(sd > 1e-6)


DEFAULT_W = (12.0, -10.0, 8.0)


def calibrate(con: sqlite3.Connection, idx: pd.DatetimeIndex, z_hrv: pd.Series, z_rhr: pd.Series, z_sleep: pd.Series):
    """Fit the score weights to how your runs actually went.

    Outcome: efficiency (GAP / heat-corrected HR) of each steady run > 30 min, as % above or below
    your 28-day median, so fitness trends cancel out. Predictors: that morning's HRV, RHR and
    sleep z-scores. If the fit is meaningful (n >= 40, r >= 0.15), weights are rescaled so a 1-SD
    change in predicted performance moves the score by ~15 points; otherwise defaults are kept.
    """
    try:
        rf = pd.read_sql("SELECT f.date, f.gap_mps, f.avg_hr, f.gap_cv, f.dur_s, a.temp_c FROM run_features f JOIN activities a USING(activity_id)", con)
        heat = con.execute("SELECT detail FROM estimates WHERE metric='heat_bpm_per_c' ORDER BY date DESC LIMIT 1").fetchone()
    except Exception:
        return (*DEFAULT_W, None)
    hk = json.loads(heat[0]) if heat and heat[0] else None
    rf = rf[(rf["gap_cv"] < 0.10) & (rf["dur_s"] > 1800)].copy()
    off = rf["temp_c"].apply(lambda t: hk["k"] * max(0.0, t - hk["t0"]) if hk and hk.get("var") == "temp_c" and pd.notna(t) else 0.0)
    rf["ef"] = rf["gap_mps"] / (rf["avg_hr"] - off)
    rf = rf.groupby("date")["ef"].mean()
    rf.index = pd.to_datetime(rf.index)
    base = rf.rolling("28D", min_periods=4).median().shift(1)
    y = ((rf - base) / base * 100).rename("y")
    X = pd.DataFrame({"hrv": z_hrv, "rhr": z_rhr, "sleep": z_sleep}).reindex(y.index)
    m = pd.concat([X, y], axis=1).dropna()
    if len(m) < 40:
        return (*DEFAULT_W, {"n": len(m), "used": False, "reason": "fewer than 40 runs with baselines"})
    A = np.column_stack([np.ones(len(m)), m[["hrv", "rhr", "sleep"]].to_numpy()])
    beta, *_ = np.linalg.lstsq(A, m["y"].to_numpy(), rcond=None)
    pred = A @ beta
    r = float(np.corrcoef(pred, m["y"])[0, 1]) if pred.std() > 0 else 0.0
    info = {"n": len(m), "r": r, "coef_pct_per_sd": {"hrv": float(beta[1]), "rhr": float(beta[2]), "sleep": float(beta[3])}}
    if r < 0.15:
        return (*DEFAULT_W, {**info, "used": False, "reason": "morning markers do not predict your run efficiency strongly enough (r < 0.15)"})
    scale = 15.0 / pred.std()
    w = [float(np.clip(b * scale, -20, 20)) for b in beta[1:]]
    return (w[0], w[1], w[2], {**info, "used": True, "weights": {"hrv": w[0], "rhr": w[1], "sleep": w[2]}})


def compute(con: sqlite3.Connection) -> int:
    con.executescript(SCHEMA)
    d = pd.read_sql("SELECT date, hrv_last_night, resting_hr, sleep_s FROM daily ORDER BY date", con)
    if d.empty:
        return 0
    try:
        ld = pd.read_sql("SELECT date, load, tsb, acwr, ctl FROM load_daily", con)
    except Exception:
        ld = pd.DataFrame(columns=["date", "load", "tsb", "acwr", "ctl"])
    d = d.merge(ld, on="date", how="left").set_index(pd.to_datetime(d["date"]))
    d = d.asfreq("D")
    d["date"] = d.index.strftime("%Y-%m-%d")

    lnh = np.log(d["hrv_last_night"].where(d["hrv_last_night"] > 0))
    ln7 = lnh.rolling(7, min_periods=4).mean()
    base = lnh.rolling(60, min_periods=21).mean().shift(1)
    sd = lnh.rolling(60, min_periods=21).std().shift(1)
    hrv_z = _z(ln7, base, sd)
    hrv_night_z = _z(lnh, base, sd)

    rhr = d["resting_hr"]
    rbase = rhr.rolling(60, min_periods=21).mean().shift(1)
    rsd = rhr.rolling(60, min_periods=21).std().shift(1)
    rhr_z = _z(rhr.rolling(3, min_periods=2).mean(), rbase, rsd)

    sh = d["sleep_s"] / 3600
    need = sh.rolling(60, min_periods=14).median().shift(1).clip(lower=7.0)
    debt = (need - sh).clip(lower=0).rolling(7, min_periods=3).sum()
    s_z = _z(sh, sh.rolling(60, min_periods=21).mean().shift(1), sh.rolling(60, min_periods=21).std().shift(1))

    tsb = d["tsb"]
    w_hrv, w_rhr, w_sleep, calib = calibrate(con, d.index, hrv_night_z, rhr_z, s_z)
    r_hrv = w_hrv * hrv_night_z.clip(-2.5, 2.5)
    r_rhr = w_rhr * rhr_z.clip(-2.5, 2.5)
    r_sleep = w_sleep * s_z.clip(-2.5, 2.5)
    r_load = -(((-15 - tsb).clip(lower=0)) * 0.6).clip(upper=20)
    readiness = (60 + r_hrv.fillna(0) + r_rhr.fillna(0) + r_sleep.fillna(0)).clip(0, 100)
    load_prev = d["load"].shift(1)
    readiness = readiness.where(hrv_night_z.notna() | rhr_z.notna())

    band_lo = np.exp(base - 0.5 * sd)
    band_hi = np.exp(base + 0.5 * sd)
    below = (hrv_z < -0.5).astype(int)
    below3 = below.rolling(3).sum() >= 3

    rows = []
    for i, dt in enumerate(d.index):
        f = []
        if below3.iloc[i]:
            f.append("hrv_suppressed")
        if (hrv_z.iloc[i] or 0) < -1 and (rhr_z.iloc[i] or 0) > 1:
            f.append("illness_or_overreach")
        if (debt.iloc[i] or 0) > 5:
            f.append("sleep_debt")
        if (d["acwr"].iloc[i] or 0) > 1.5:
            f.append("load_spike")
        vals = [d["hrv_last_night"].iloc[i], np.exp(ln7.iloc[i]), np.exp(base.iloc[i]), band_lo.iloc[i], band_hi.iloc[i],
                hrv_z.iloc[i], hrv_night_z.iloc[i], rhr.iloc[i], rbase.iloc[i], rhr_z.iloc[i], sh.iloc[i], need.iloc[i],
                debt.iloc[i], s_z.iloc[i], tsb.iloc[i], readiness.iloc[i], r_hrv.iloc[i], r_rhr.iloc[i], r_sleep.iloc[i], r_load.iloc[i]]
        tail = [load_prev.iloc[i], d["ctl"].iloc[i]]
        rows.append((d["date"].iloc[i], *[None if v is None or pd.isna(v) else float(v) for v in vals], json.dumps(f),
                     *[None if v is None or pd.isna(v) else float(v) for v in tail]))
    con.execute("DROP TABLE IF EXISTS body_daily")
    con.executescript(SCHEMA)
    con.executemany("INSERT INTO body_daily VALUES (" + ",".join("?" * 24) + ")", rows)

    # Load -> recovery: how strongly a day's load predicts lower HRV 1-3 days later
    con.execute("DELETE FROM body_stats")
    con.execute("INSERT OR REPLACE INTO body_stats VALUES (?,?,?)", ("recovery_calibration", calib.get("r") if calib else None, json.dumps(calib or {})))
    L = d["load"].fillna(0)
    best = None
    for lag in (1, 2, 3):
        pair = pd.concat([L, hrv_night_z.shift(-lag)], axis=1).dropna()
        pair = pair[pair.iloc[:, 0] > 0]
        if len(pair) >= 30:
            r = float(pair.corr().iloc[0, 1])
            slope = float(np.polyfit(pair.iloc[:, 0], pair.iloc[:, 1], 1)[0]) * 100
            con.execute("INSERT INTO body_stats VALUES (?,?,?)", (f"load_hrv_corr_lag{lag}", r, json.dumps({"n": len(pair), "z_per_100": slope})))
            if best is None or r < best[1]:
                best = (lag, r, slope, len(pair))
    if best:
        con.execute("INSERT INTO body_stats VALUES (?,?,?)", ("recovery_lag_days", best[0],
                    json.dumps({"corr": best[1], "z_per_100_load": best[2], "n": best[3]})))
    con.commit()
    return len(rows)
