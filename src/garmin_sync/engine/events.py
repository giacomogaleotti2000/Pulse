"""Races and tests: recognition, manual overrides, and backtesting of predictions.

A run is recognised as a race when it has the signature of a maximal effort at a standard
distance: 5 / 10 / 21.1 / 42.2 km (+/- 2.5%), run continuously (elapsed / moving < 1.06), at an
even pace (GAP variation < 9%), with an average HR of at least 84-90% of max depending on the
distance. Garmin's "race" event type and race-like names also count. Non-standard maximal
efforts (>= 12 min at >= 88% of max HR, even pace) are labelled tests.

HR alone is not proof of a maximal effort (heat, illness or a watch that underestimates max HR all
raise it), so signature detection also needs a performance check: an effort is not maximal when,
within DOMINANCE_DAYS, another continuous effort at least as long was run DOMINANCE_MARGIN faster.

Overrides live in data/profiles/<slug>/overrides.json: {"events": {"<activity_id>": "race" | "test" | "none"}}.
"""

from __future__ import annotations

import json
import re
import sqlite3

import numpy as np
import pandas as pd

from ..paths import DATA

STD = {"5k": 5000.0, "10k": 10000.0, "half": 21097.5, "marathon": 42195.0}
HR_MIN = {"5k": 0.90, "10k": 0.88, "half": 0.84, "marathon": 0.80}
DOMINANCE_DAYS = 60     # fitness rarely moves more than a few % in two months
DOMINANCE_MARGIN = 1.03
NAME_RE = re.compile(r"\b(gara|race|maratona|marathon|mezza|half|10k|5k|parkrun|tt|time trial|test)\b", re.I)

SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
  activity_id INTEGER PRIMARY KEY, date TEXT, name TEXT, kind TEXT, dist_key TEXT, distance_m REAL,
  time_s REAL, avg_hr REAL, source TEXT, confidence REAL
);
CREATE TABLE IF NOT EXISTS backtest (
  activity_id INTEGER PRIMARY KEY, date TEXT, dist_key TEXT, actual_s REAL,
  pred_s REAL, pred_lo REAL, pred_hi REAL, pred_date TEXT, err_pct REAL, inside INTEGER,
  pred_cs_s REAL, pred_hr_s REAL, garmin_s REAL
);
"""


def overrides() -> dict:
    try:
        return json.loads((DATA / "overrides.json").read_text()).get("events", {})
    except Exception:
        return {}


def detect(con: sqlite3.Connection, max_hr: float) -> pd.DataFrame:
    con.executescript(SCHEMA)
    a = pd.read_sql(
        """SELECT a.activity_id, a.date, a.name, a.type, a.distance_m, a.moving_s, a.elapsed_s, a.avg_hr, a.event_type,
                  f.gap_cv, f.dur_s
           FROM activities a LEFT JOIN run_features f USING(activity_id)
           WHERE a.type LIKE '%run%'""", con)
    mm = pd.read_sql("SELECT activity_id, date, duration_s, gap_mps FROM run_mean_max", con)
    mm["d"] = pd.to_datetime(mm["date"])
    ov = overrides()
    rows = []

    def dominated(r) -> bool:
        """Another run, within DOMINANCE_DAYS, held a faster pace for at least as long."""
        dur = (r.moving_s or 0)
        if not dur or not r.distance_m:
            return False
        v = r.distance_m / dur
        d0 = pd.Timestamp(r.date)
        w = mm[(mm["activity_id"] != r.activity_id) & ((mm["d"] - d0).abs() <= pd.Timedelta(days=DOMINANCE_DAYS)) & (mm["duration_s"] >= dur)]
        return bool((w["gap_mps"] >= DOMINANCE_MARGIN * v).any())

    for r in a.itertuples():
        kind, key, src, conf = None, None, None, 0.0
        for k, d in STD.items():
            if r.distance_m and abs(r.distance_m - d) / d <= 0.025:
                key = k
        hrf = (r.avg_hr or 0) / max_hr
        cont = (r.elapsed_s or 0) / (r.moving_s or 1) < 1.06
        even = r.gap_cv is not None and not pd.isna(r.gap_cv) and r.gap_cv < 0.09
        if key and cont and even and hrf >= HR_MIN[key] and not dominated(r):
            kind, src, conf = "race", "signature", min(1.0, 0.6 + (hrf - HR_MIN[key]) * 5)
        elif not key and even and (r.dur_s or 0) >= 720 and hrf >= 0.88 and not dominated(r):
            kind, src, conf = "test", "signature", 0.6
        if r.event_type == "race":
            kind, src, conf = "race", "garmin", 1.0
        if kind is None and key and NAME_RE.search(r.name or ""):
            kind, src, conf = "race", "name", 0.7
        o = ov.get(str(r.activity_id))
        if o:
            kind, src, conf = (None if o == "none" else o), "manual", 1.0
        if kind:
            # official race time includes short stops (aid stations): use elapsed time unless the watch was paused long
            el = 0.0 if pd.isna(r.elapsed_s) else float(r.elapsed_s or 0)
            mv = 0.0 if pd.isna(r.moving_s) else float(r.moving_s or 0)
            t = el if kind == "race" and mv and el and el / mv < 1.10 else (mv or el)
            rows.append((r.activity_id, r.date, r.name, kind, key, r.distance_m, t, r.avg_hr, src, conf))
    con.execute("DELETE FROM events")
    con.executemany("INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?)", rows)
    con.commit()
    return pd.DataFrame(rows, columns=["activity_id", "date", "name", "kind", "dist_key", "distance_m", "time_s", "avg_hr", "source", "confidence"])


def backtest(con: sqlite3.Connection) -> int:
    """For every recognised race: the prediction Pulse would have shown the week before."""
    ev = pd.read_sql("SELECT * FROM events WHERE kind='race' AND dist_key IS NOT NULL", con)
    est = pd.read_sql("SELECT date, metric, value, lo, hi FROM estimates WHERE metric LIKE 'pred_%'", con)
    gm = pd.read_sql("SELECT date, metric, value FROM metrics WHERE metric LIKE 'race_pred_%'", con)
    rows = []
    for e in ev.itertuples():
        before = est[est["date"] < e.date]
        p = before[before["metric"] == f"pred_{e.dist_key}_s"]
        if p.empty:
            continue
        last = p.iloc[-1]
        # scale to the exact distance run (Riegel, exponent 1.06) to compare like with like
        scale = (e.distance_m / STD[e.dist_key]) ** 1.06
        pred, lo, hi = last["value"] * scale, last["lo"] * scale, last["hi"] * scale
        get = lambda m: (lambda q: float(q.iloc[-1]["value"]) * scale if not q.empty else None)(before[before["metric"] == m])
        g = gm[(gm["date"] < e.date) & (gm["metric"] == f"race_pred_{e.dist_key}_s")]
        rows.append((e.activity_id, e.date, e.dist_key, e.time_s, pred, lo, hi, last["date"], (pred - e.time_s) / e.time_s * 100,
                     int(lo <= e.time_s <= hi), get(f"pred_cs_{e.dist_key}_s"), get(f"pred_hr_{e.dist_key}_s"),
                     float(g.iloc[-1]["value"]) * scale if not g.empty else None))
    con.execute("DELETE FROM backtest")
    con.executemany("INSERT INTO backtest VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    con.commit()
    return len(rows)


def endurance_by_race(ev: pd.DataFrame, cs_hist: pd.DataFrame, dprime_hist: pd.DataFrame) -> pd.DataFrame:
    """For every half/marathon race: the endurance coefficient E that reproduces it exactly, given the
    critical speed estimated *before* that race. Returned per race, so callers can use only races
    that precede the date they predict for (no look-ahead in backtests)."""
    from .models import race_time

    out = []
    races = ev[(ev["kind"] == "race") & ev["dist_key"].isin(["half", "marathon"])]
    for r in races.itertuples():
        if not r.time_s or pd.isna(r.time_s) or r.time_s <= 0 or not r.distance_m:
            continue
        c = cs_hist[cs_hist["date"] < r.date]
        dp = dprime_hist[dprime_hist["date"] < r.date]
        if c.empty:
            continue
        cs, d = float(c.iloc[-1]["value"]), (float(dp.iloc[-1]["value"]) if not dp.empty else 200.0)
        lo, hi = 0.0, 0.20
        for _ in range(40):  # bisection: larger E -> slower time
            mid = (lo + hi) / 2
            if race_time(r.distance_m, cs, d, mid) < r.time_s:
                lo = mid
            else:
                hi = mid
        e = (lo + hi) / 2
        if e > 0.002:  # at the lower bound the pre-race CS was too low (not a durability signal); a blow-up is kept
            out.append((r.date, r.dist_key, e))
    return pd.DataFrame(out, columns=["date", "dist_key", "e"])


def e_races_as_of(er: pd.DataFrame | None, as_of: str, months: int = 24) -> dict:
    """Median E per distance from races strictly before `as_of` (last `months` months)."""
    if er is None or er.empty:
        return {}
    from datetime import date, timedelta

    start = (date.fromisoformat(as_of) - timedelta(days=30 * months)).isoformat()
    w = er[(er["date"] < as_of) & (er["date"] >= start)]
    out = {k: float(g["e"].median()) for k, g in w.groupby("dist_key")}
    if out:
        out["n"] = len(w)
    return out
