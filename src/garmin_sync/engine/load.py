"""Phase 2: our own training-load model, durability and form projection.

Load per activity (TSS-like points, 100 = one hour at critical speed):
- Runs with FIT streams: rTSS = sum(GAP^2 dt) / CS^2 / 36, i.e. hours x IF^2 x 100 with
  IF = GAP / CS each second, using the CS valid on that date.
- Everything else (strength, swim, runs without streams): Banister TRIMP from duration and
  heart-rate reserve, converted to rTSS units with a factor fitted on your runs that have both.

Daily load -> fitness (CTL, 42-day EWMA), fatigue (ATL, 7-day EWMA), form (TSB = CTL - ATL of
the previous day), ACWR (ATL / CTL), Foster monotony (7-day mean / SD) and strain (weekly load x
monotony). Form is projected 28 days ahead under three scenarios.
"""

from __future__ import annotations

import sqlite3
from datetime import date, timedelta

import numpy as np
import pandas as pd

CTL_DAYS, ATL_DAYS = 42, 7

SCHEMA = """
CREATE TABLE IF NOT EXISTS activity_load (
  activity_id INTEGER PRIMARY KEY, date TEXT, type TEXT, load REAL, method TEXT, intensity REAL
);
CREATE TABLE IF NOT EXISTS load_daily (
  date TEXT PRIMARY KEY, load REAL, ctl REAL, atl REAL, tsb REAL, acwr REAL, monotony REAL, strain REAL, garmin_load REAL
);
CREATE TABLE IF NOT EXISTS load_projection (
  date TEXT, scenario TEXT, load REAL, ctl REAL, atl REAL, tsb REAL, PRIMARY KEY (date, scenario)
);
"""


def _trimp(dur_s: float, avg_hr: float, rest: float, mx: float) -> float | None:
    if not dur_s or not avg_hr or mx <= rest:
        return None
    hrr = np.clip((avg_hr - rest) / (mx - rest), 0, 1)
    return dur_s / 60 * hrr * 0.64 * np.exp(1.92 * hrr)


def compute(con: sqlite3.Connection) -> int:
    con.executescript(SCHEMA)
    acts = pd.read_sql("SELECT activity_id, date, type, moving_s, duration_s, avg_hr, training_load FROM activities", con)
    if acts.empty:
        return 0
    rf = pd.read_sql("SELECT activity_id, gap_sq_sum FROM run_features", con)
    cs = pd.read_sql("SELECT date, value FROM estimates WHERE metric='cs_mps' ORDER BY date", con)
    daily = pd.read_sql("SELECT date, resting_hr FROM daily", con)
    from .run import athlete_max_hr  # same max HR as every other model

    mx = athlete_max_hr(con) or 190.0
    rest = float(daily["resting_hr"].median()) if daily["resting_hr"].notna().any() else 50.0

    acts = acts.merge(rf, on="activity_id", how="left")
    cs_dates = cs["date"].to_numpy()

    def cs_on(d: str) -> float | None:
        if not len(cs):
            return None
        i = np.searchsorted(cs_dates, d, side="right") - 1
        return float(cs["value"].iloc[max(i, 0)])

    rows = []
    for a in acts.itertuples():
        dur = a.moving_s or a.duration_s
        tr = _trimp(dur, a.avg_hr, rest, mx)
        c = cs_on(a.date)
        if pd.notna(a.gap_sq_sum) and a.gap_sq_sum > 0 and c:
            rows.append((a.activity_id, a.date, a.type, a.gap_sq_sum / c**2 / 36, "rTSS", tr))
        else:
            rows.append((a.activity_id, a.date, a.type, None, "TRIMP", tr))
    df = pd.DataFrame(rows, columns=["activity_id", "date", "type", "load", "method", "trimp"])

    # TRIMP -> rTSS units, fitted on runs that have both
    both = df[(df["method"] == "rTSS") & df["trimp"].notna() & (df["trimp"] > 0)]
    k = float((both["load"] / both["trimp"]).median()) if len(both) >= 10 else 1.0
    m = df["method"] == "TRIMP"
    df.loc[m, "load"] = df.loc[m, "trimp"] * k
    df["load"] = df["load"].fillna(0.0)

    con.execute("DELETE FROM activity_load")
    con.executemany("INSERT INTO activity_load VALUES (?,?,?,?,?,?)",
                    [(int(r.activity_id), r.date, r.type, float(r.load), r.method, None if pd.isna(r.trimp) else float(r.trimp)) for r in df.itertuples()])

    start = date.fromisoformat(df["date"].min())
    idx = pd.date_range(start, date.today(), freq="D")
    day_load = df.groupby("date")["load"].sum()
    day_load.index = pd.to_datetime(day_load.index)
    L = day_load.reindex(idx, fill_value=0.0)
    g = acts.groupby("date")["training_load"].sum()
    g.index = pd.to_datetime(g.index)
    G = g.reindex(idx, fill_value=0.0)

    ctl = L.ewm(alpha=1 / CTL_DAYS, adjust=False).mean()
    atl = L.ewm(alpha=1 / ATL_DAYS, adjust=False).mean()
    tsb = (ctl - atl).shift(1)
    roll = L.rolling(7, min_periods=7)
    monotony = roll.mean() / roll.std().replace(0, np.nan)
    strain = roll.sum() * monotony
    out = pd.DataFrame({"load": L, "ctl": ctl, "atl": atl, "tsb": tsb, "acwr": atl / ctl.replace(0, np.nan),
                        "monotony": monotony, "strain": strain, "garmin_load": G})
    con.execute("DELETE FROM load_daily")
    con.executemany("INSERT INTO load_daily VALUES (?,?,?,?,?,?,?,?,?)",
                    [(d.date().isoformat(), *[None if pd.isna(v) else float(v) for v in r]) for d, r in out.iterrows()])

    # Projection: what form does over the next 28 days under three load scenarios
    recent = float(L.iloc[-28:].mean())
    scen = {"rest": 0.0, "taper": 0.5 * recent, "maintain": recent}
    con.execute("DELETE FROM load_projection")
    for name, per_day in scen.items():
        c, a = float(ctl.iloc[-1]), float(atl.iloc[-1])
        for i in range(1, 29):
            prev_tsb = c - a
            c += (per_day - c) / CTL_DAYS
            a += (per_day - a) / ATL_DAYS
            d = (date.today() + timedelta(days=i)).isoformat()
            con.execute("INSERT INTO load_projection VALUES (?,?,?,?,?,?)", (d, name, per_day, c, a, prev_tsb))
    con.commit()
    return len(out)


def durability_estimates(rf: pd.DataFrame, as_of: date) -> dict | None:
    """Median drift onset (km) and decoupling of long steady runs in the last 60 days."""
    w = rf[(rf["date"] > (as_of - timedelta(days=60)).isoformat()) & (rf["date"] <= as_of.isoformat())]
    w = w[(w["dur_s"] >= 4500) & (w["gap_cv"] < 0.12)]
    if len(w) < 2:
        return None
    onset = w["drift_onset_km"]
    held = onset.isna().sum()  # runs that never drifted > 5%
    return {
        "decoupling": float(w["decoupling_pct"].median()),
        "onset_km": float(onset.median()) if onset.notna().any() else None,
        "held_frac": float(held / len(w)),
        "longest_held_km": float(w.loc[onset.isna(), "distance_km"].max()) if held else None,
        "n": len(w),
    }
