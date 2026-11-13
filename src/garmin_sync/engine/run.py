"""Compute features (cached per activity) and the estimates timeline into the DB."""

from __future__ import annotations

import json
import logging
import sqlite3
from datetime import date, timedelta

import numpy as np
import pandas as pd

from ..paths import DB_PATH
from . import dfa as D
from . import events
from . import features as F
from . import models as M
from . import predict as P

log = logging.getLogger("garmin_sync")

FEATURE_VERSION = 4
def reference_hr(rf: pd.DataFrame) -> float | None:
    """Personal reference HR for the efficiency trend: the median average HR of the athlete's
    steady runs (> 30 min) over their whole history, rounded to 5 bpm. Fixed across the history
    so the trend compares like with like, but different for every athlete."""
    w = rf[(rf["gap_cv"] < 0.10) & (rf["dur_s"] > 1800)]["avg_hr"].dropna()
    return float(5 * round(w.median() / 5)) if len(w) >= 5 else None

SCHEMA = """
CREATE TABLE IF NOT EXISTS run_features (
  activity_id INTEGER PRIMARY KEY, date TEXT, version INTEGER,
  dur_s REAL, gap_mps REAL, gap_cv REAL, ef REAL, avg_hr REAL, grade_abs REAL,
  decoupling_pct REAL, hr_drift_pct REAL, dec_hr REAL, dec_gap REAL, dec_dur_s REAL,
  gap_sq_sum REAL, drift_onset_km REAL, distance_km REAL
);
CREATE TABLE IF NOT EXISTS run_mean_max (
  activity_id INTEGER, date TEXT, duration_s INTEGER, gap_mps REAL, speed_mps REAL, hr REAL, power_w REAL,
  PRIMARY KEY (activity_id, duration_s)
);
CREATE TABLE IF NOT EXISTS run_segments (
  activity_id INTEGER, date TEXT, t_end_s INTEGER, len_s INTEGER, gap_mps REAL, speed_mps REAL,
  hr REAL, power_w REAL, grade REAL, elapsed_frac REAL,
  PRIMARY KEY (activity_id, t_end_s)
);
CREATE TABLE IF NOT EXISTS estimates (
  date TEXT, metric TEXT, value REAL, lo REAL, hi REAL, n INTEGER, method TEXT, detail TEXT,
  PRIMARY KEY (date, metric)
);
CREATE TABLE IF NOT EXISTS rr (
  activity_id INTEGER, idx INTEGER, rr_ms REAL,
  PRIMARY KEY (activity_id, idx)
);
CREATE TABLE IF NOT EXISTS dfa_windows (
  activity_id INTEGER, date TEXT, t_mid_s REAL, alpha1 REAL, artifacts REAL, hr REAL, gap_mps REAL,
  PRIMARY KEY (activity_id, t_mid_s)
);
CREATE TABLE IF NOT EXISTS run_hist (
  activity_id INTEGER, date TEXT, kind TEXT, bin INTEGER, seconds REAL,
  PRIMARY KEY (activity_id, kind, bin)
);
CREATE TABLE IF NOT EXISTS zone_time (
  week TEXT, zone TEXT, by_pace_s REAL, by_hr_s REAL, PRIMARY KEY (week, zone)
);
CREATE TABLE IF NOT EXISTS zones_current (
  zone TEXT PRIMARY KEY, speed_lo REAL, speed_hi REAL, pace_slow TEXT, pace_fast TEXT, hr_lo REAL, hr_hi REAL
);
"""


def compute_features(con: sqlite3.Connection, force: bool = False) -> int:
    runs = pd.read_sql(
        f"SELECT activity_id, date FROM activities WHERE has_fit=1 AND type IN ({','.join('?' * len(F.RUN_TYPES))})",
        con, params=F.RUN_TYPES)
    done = set() if force else {r[0] for r in con.execute(
        "SELECT activity_id FROM run_features WHERE version=? AND (activity_id NOT IN (SELECT DISTINCT activity_id FROM rr)"
        " OR activity_id IN (SELECT DISTINCT activity_id FROM dfa_windows))", (FEATURE_VERSION,))}
    todo = runs[~runs["activity_id"].isin(done)]
    for i, r in enumerate(todo.itertuples()):
        s = pd.read_sql("SELECT * FROM samples WHERE activity_id=?", con, params=(r.activity_id,))
        if len(s) < 300 or s["speed_mps"].notna().sum() < 300:
            continue
        s = F.prepare(s)
        moving = s[s["gap_mps"] > 1.5]
        dec = F.decoupling(s) or {}
        # time histograms: GAP in 0.05 m/s bins, HR in 1 bpm bins (any zone model can be applied later)
        con.execute("DELETE FROM run_hist WHERE activity_id=?", (r.activity_id,))
        gh = (moving["gap_mps"].clip(upper=9) / 0.05).astype(int).value_counts()
        hh = moving["hr"].dropna().round().astype(int).value_counts()
        con.executemany("INSERT INTO run_hist VALUES (?,?,?,?,?)",
                        [(r.activity_id, r.date, "gap", int(b), float(n)) for b, n in gh.items()] +
                        [(r.activity_id, r.date, "hr", int(b), float(n)) for b, n in hh.items()])
        con.execute("DELETE FROM run_mean_max WHERE activity_id=?", (r.activity_id,))
        con.execute("DELETE FROM run_segments WHERE activity_id=?", (r.activity_id,))
        con.execute("INSERT OR REPLACE INTO run_features VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            r.activity_id, r.date, FEATURE_VERSION, float(len(moving)),
            float(moving["gap_mps"].mean()), float(moving["gap_mps"].std() / moving["gap_mps"].mean()) if len(moving) else None,
            float(moving["gap_mps"].mean() / moving["hr"].mean()) if moving["hr"].notna().any() else None,
            float(moving["hr"].mean()) if moving["hr"].notna().any() else None,
            float(moving["grade"].abs().mean()),
            dec.get("decoupling_pct"), dec.get("hr_drift_pct"), dec.get("hr"), dec.get("gap_mps"), dec.get("dur_s"),
            float((moving["gap_mps"].clip(upper=8) ** 2).sum()),  # for rTSS: sum(GAP^2 * 1 s)
            F.drift_onset_km(s) if len(moving) >= 4500 and float(moving["gap_mps"].std() / moving["gap_mps"].mean()) < 0.12 else None,
            float(s["distance_m"].max() / 1000) if s["distance_m"].notna().any() else None,
        ))
        con.executemany("INSERT INTO run_mean_max VALUES (?,?,?,?,?,?,?)",
                        [(r.activity_id, r.date, m["duration_s"], m["gap_mps"], m["speed_mps"], m["hr"], m.get("power_w")) for m in F.mean_max(s)])
        rr = pd.read_sql("SELECT rr_ms FROM rr WHERE activity_id=? ORDER BY idx", con, params=(r.activity_id,))["rr_ms"].to_numpy()
        con.execute("DELETE FROM dfa_windows WHERE activity_id=?", (r.activity_id,))
        if len(rr) > 500:
            con.executemany("INSERT OR REPLACE INTO dfa_windows VALUES (?,?,?,?,?,?,?)",
                            [(r.activity_id, r.date, w["t_mid_s"], w["alpha1"], w["artifacts"], w.get("hr"), w.get("gap_mps"))
                             for w in D.windows(rr, s)])
        con.executemany("INSERT INTO run_segments VALUES (?,?,?,?,?,?,?,?,?,?)",
                        [(r.activity_id, r.date, g["t_end_s"], g["len_s"], g["gap_mps"], g["speed_mps"], g["hr"], g["power_w"], g["grade"], g["elapsed_frac"])
                         for g in F.steady_segments(s)])
        if (i + 1) % 25 == 0:
            con.commit()
            log.info("features: %d/%d runs", i + 1, len(todo))
    con.commit()
    return len(todo)


def _put(rows: list, d: str, metric: str, value, lo=None, hi=None, n=None, method="", det=""):
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return
    rows.append((d, metric, float(value), None if lo is None else float(lo), None if hi is None else float(hi), n, method, det))


def resolve_cs(mm: pd.DataFrame, d: date, max_hr: float | None, race_ids: set | None, ev: pd.DataFrame | None,
               e_half: float | None = None) -> dict | None:
    """Critical speed for date d: the plausible mean-max fit when there is one, checked against (and
    capped by) what recent races imply; otherwise the race-anchored value. Conservative by design:
    without convincing maximal efforts, CS comes from real performances, not from training sessions."""
    fit = M.critical_speed(mm, d, max_hr, race_ids=race_ids)
    rejected = (fit or {}).get("rejected", [])
    if fit is not None and fit.get("cs") is None:
        fit = None
    prior_dp = fit["dprime"] if fit else None
    rc = M.cs_from_races(ev, d, dprime=prior_dp, e=e_half or M.E_PRIOR)
    if fit:
        fit["source"] = "fit"
        # Cap by the last year of races; the allowed margin grows with the age of the race.
        best_cap = None
        anchor = M.cs_from_races(ev, d, dprime=prior_dp, e=e_half or M.E_PRIOR, window_days=365)
        fit["anchored"] = bool(anchor)
        if anchor:
            months = (d - date.fromisoformat(anchor["date"])).days / 30.4
            margin = min(M.CS_RACE_MARGIN_MAX, M.CS_RACE_MARGIN + M.CS_RACE_MARGIN_PER_MONTH * months)
            best_cap = anchor["cs"] * margin
        if best_cap and fit["cs"] > best_cap:
            rc = anchor
            k = best_cap / fit["cs"]
            fit.update(cs=fit["cs"] * k, cs_lo=fit["cs_lo"] * k, cs_hi=min(fit["cs_hi"] * k, fit["cs"] * k * 1.02), source="fit capped by races",
                       race=rc)
        return _apply_floor(fit, mm, d)
    if rc:
        return _apply_floor({"cs": rc["cs"], "cs_lo": rc["cs"] * 0.97, "cs_hi": rc["cs"] * 1.02, "dprime": M.DPRIME_PRIOR_S * rc["cs"], "r2": None, "n": rc["n"],
                             "sessions": rc["n"], "window_days": 180, "envelope": [], "rejected": rejected, "source": "races", "race": rc}, mm, d)
    return None


def _apply_floor(cs: dict, mm: pd.DataFrame, d: date) -> dict:
    """Raise CS to the training-effort floor when a recent continuous effort lies above the model
    curve. The floor is an observation (the athlete ran it), so it overrides the race cap."""
    fl = M.cs_floor(mm, d, cs["dprime"])
    if fl and fl["cs"] > cs["cs"]:
        k = fl["cs"] / cs["cs"]
        cs.update(cs=fl["cs"], cs_lo=max(cs["cs_lo"] * k, fl["cs"]), cs_hi=cs["cs_hi"] * k, source="raised by training effort", floor=fl)
    return cs


def model_params() -> dict:
    """The constants behind every number, exported so the Methods page explains the engine as it runs."""
    from . import body, load

    return {
        "cs_durations_s": M.CS_DURATIONS, "cs_windows_d": list(M.CS_WINDOWS), "cs_hr_gate": list(M.HR_GATE),
        "dprime_range_s": list(M.DPRIME_RANGE), "dprime_prior_s": M.DPRIME_PRIOR_S, "min_longest_s": M.MIN_LONGEST_S,
        "race_margin": M.CS_RACE_MARGIN, "race_margin_per_month": M.CS_RACE_MARGIN_PER_MONTH, "race_margin_max": M.CS_RACE_MARGIN_MAX,
        "cont_min": F.CONT_MIN, "pre_s": F.PRE_S, "fresh_s": M.FRESH_S, "seg_min_s": 240, "seg_cv_max": 0.04, "warmup_s": 600,
        "zones": [{"zone": z, "lo": lo, "hi": hi if hi < 9 else None} for z, lo, hi in M.ZONES],
        "t_cs_s": M.T_CS, "e_prior": M.E_PRIOR, "e_marathon_factor": M.E_MARATHON_FACTOR, "cap_frac": M.CAP_FRAC, "race_hr_frac": M.RACE_HR_FRAC,
        "race_hr_min": events.HR_MIN, "dominance_days": events.DOMINANCE_DAYS, "dominance_margin": events.DOMINANCE_MARGIN,
        "k_prior": P.K_PRIOR, "gamma": P.GAMMA, "hot_c": P.HOT_C, "rho_in": P.RHO_IN, "rho_out": P.RHO_OUT, "n0": P.N0, "n0_fast": P.N0_FAST,
        "other_dist_w": P.OTHER_DIST_W, "shift_sigma": [P.SIG_NO_SHIFT, P.SIG_FULL_SHIFT],
        "ctl_days": load.CTL_DAYS, "atl_days": load.ATL_DAYS, "readiness_w": list(body.DEFAULT_W),
    }


def _scale(dist_m: float, key: str) -> float:
    return (dist_m / M.RACES[key]) ** 1.06


def compute_estimates(con: sqlite3.Connection, step_days: int = 7, heat: dict | None = None, race_ids: set | None = None,
                      er: pd.DataFrame | None = None, ev: pd.DataFrame | None = None) -> int:
    mm = pd.read_sql("SELECT * FROM run_mean_max", con)
    seg = pd.read_sql("SELECT s.*, a.temp_c, a.dew_c FROM run_segments s LEFT JOIN activities a USING(activity_id)", con)
    rf = pd.read_sql("SELECT f.*, a.temp_c, a.dew_c FROM run_features f LEFT JOIN activities a USING(activity_id)", con)
    if heat:
        # express HR as if run in cool conditions (below the personal heat threshold)
        off = np.array([M.heat_offset(heat, t, dw) for t, dw in zip(seg["temp_c"], seg["dew_c"])])
        seg["hr"] = seg["hr"] - off
        roff = np.array([M.heat_offset(heat, t, dw) for t, dw in zip(rf["temp_c"], rf["dew_c"])])
        rf["avg_hr"] = rf["avg_hr"] - roff
        rf["ef"] = rf["gap_mps"] / rf["avg_hr"]
    dw = pd.read_sql("SELECT * FROM dfa_windows", con)
    meta = pd.read_sql("SELECT a.date, m.* FROM fit_meta m JOIN activities a USING(activity_id) ORDER BY a.date", con)
    if mm.empty:
        return 0
    _MAXHR_CACHE.clear()
    max_hr_today = athlete_max_hr(con)
    ref_hr = reference_hr(rf)
    if ev is None:
        try:
            ev = pd.read_sql("SELECT * FROM events", con)
        except Exception:
            ev = pd.DataFrame(columns=["activity_id", "date", "kind", "dist_key", "distance_m", "time_s", "avg_hr"])
    temps = pd.read_sql("SELECT activity_id, temp_c, dew_c FROM activities", con)
    races = ev[(ev["kind"] == "race") & ev["dist_key"].notna()].merge(temps, on="activity_id", how="left") if len(ev) else ev
    if heat and len(races):
        races = races.assign(avg_hr=races["avg_hr"] - [M.heat_offset(heat, t, dw) for t, dw in zip(races["temp_c"], races["dew_c"])])
    raw_preds: dict[str, dict] = {}  # date -> {"cs": {name: t}, "hr": {name: t}} (uncorrected, for honest bias learning)
    first = date.fromisoformat(mm["date"].min()) + timedelta(days=42)
    today = date.today()
    days = []
    d = today
    while d >= first:
        days.append(d)
        d -= timedelta(days=step_days)
    rows: list = []
    perf = ev[ev["kind"].isin(["race", "test"])] if len(ev) else ev  # every maximal performance, any distance
    acts = pd.read_sql("SELECT date, distance_m, moving_s, COALESCE(elapsed_s, duration_s, moving_s) AS duration_s FROM activities WHERE type LIKE '%run%' AND distance_m > 0 AND moving_s > 0", con)
    temps_by_id = dict(zip(temps["activity_id"], temps["temp_c"]))
    eff: dict = {}         # date -> speed at the personal reference HR (fitness marker, heat-corrected)
    cs_by_date: dict = {}  # date -> CS used on that date
    est_hist: dict = {}    # date -> {race: {estimator: raw time}} for out-of-sample calibration
    for d in sorted(days):
        ds = d.isoformat()
        max_hr = athlete_max_hr(con, d)  # Garmin setting; without one, as observed up to d (None before 5 runs)
        e_r = events.e_races_as_of(er, ds)
        cs = resolve_cs(mm, d, max_hr, race_ids, ev, e_r.get("half"))
        hrfit = M.hr_speed(seg, d)
        aet = M.aerobic_threshold(rf, d)
        if cs:
            src = {"fit": f"CS 2-param, maximal efforts 3-20 min, {cs['window_days']}d",
                   "fit capped by races": "CS 2-param fit, capped at what your recent races support",
                   "raised by training effort": "CS raised so that the curve contains a recent continuous training effort",
                   "races": "CS implied by your best recent race/test (no plausible maximal-effort fit)"}[cs["source"]]
            _put(rows, ds, "cs_mps", cs["cs"], cs["cs_lo"], cs["cs_hi"], cs["n"], src, M.detail(cs))
            _put(rows, ds, "dprime_m", cs["dprime"], n=cs["n"], method="D' from same fit" if cs["source"] != "races" else "D' prior (no plausible fit)")
        pa = M.race_predictions(cs, rf, d, e_r) if cs else None
        prior_races = races[races["date"] < ds] if len(races) else races
        fracs = M.personal_hr_fractions(prior_races, max_hr) if max_hr else None
        pb = M.race_predictions_hr(hrfit, max_hr, rf, d, fracs) if hrfit and max_hr else None
        meta_e = pa.pop("_e") if pa else None
        drift = pb.pop("_drift") if pb else None
        frac_used = pb.pop("_frac") if pb else None
        raw_preds[ds] = {"cs": {k: v["t"] for k, v in (pa or {}).items()}, "hr": {k: v["t"] for k, v in (pb or {}).items()}}
        # ---- evidence-weighted predictions (engine/predict.py)
        e_ref = M.speed_at(hrfit, ref_hr)[0] if hrfit and ref_hr else None
        if e_ref and hrfit["x_range"][0] * 0.9 <= e_ref <= hrfit["x_range"][1] * 1.1:
            eff[ds] = float(e_ref)
        if cs:
            cs_by_date[ds] = cs["cs"]
        past_mar = []
        for r in (prior_races[prior_races["dist_key"] == "marathon"].itertuples() if len(prior_races) else []):
            ks_ = [k for k in cs_by_date if k < r.date]
            if ks_ and r.time_s and r.time_s > 0:
                tc = temps_by_id.get(r.activity_id)
                past_mar.append((r.distance_m / r.time_s / cs_by_date[max(ks_)], r.time_s * 42195 / r.distance_m,
                                 tc is not None and not pd.isna(tc) and tc >= P.HOT_C))
        est_now: dict = {}
        k_riegel = P.riegel_exponents(perf, ds, eff, temps_by_id) if len(perf) else None
        for name in M.RACES:
            est_now[name] = {
                "race_eq": P.est_race_eq(name, d, perf, eff, temps_by_id, k_riegel),
                "cs": P.est_cs(name, cs, pa, past_mar),
                "hr": P.est_hr(name, pb, fracs, max_hr),
                "tanda": P.est_tanda(d, acts) if name == "marathon" else None,
                "long_run": P.est_long_run(d, seg, rf, hrfit, fracs, max_hr) if name == "marathon" else None,
            }
        est_hist[ds] = {n: {k: e["t"] for k, e in v.items() if e} for n, v in est_now.items()}
        # out-of-sample residuals: each past race against the estimate made before it, as (residual, weight).
        # Partial pooling: a race at this distance counts fully, one at another distance OTHER_DIST_W
        # (cs/hr differ per distance); race_eq is one model at every distance, so it is fully pooled.
        resid: dict = {n: {} for n in M.RACES}
        for r in (prior_races.itertuples() if len(prior_races) else []):
            before = [k for k in est_hist if k < r.date and k >= (date.fromisoformat(r.date) - timedelta(days=step_days * 2)).isoformat()]
            if not before or pd.isna(r.time_s) or r.time_s <= 0 or pd.isna(r.distance_m):
                continue
            for k, t in est_hist[max(before)].get(r.dist_key, {}).items():
                if t and np.isfinite(t) and t > 0:
                    x = float(np.log(t * _scale(r.distance_m, r.dist_key) / r.time_s))
                    for n_ in M.RACES:
                        if wt_ := (1.0 if (n_ == r.dist_key or k == "race_eq") else P.OTHER_DIST_W):
                            resid[n_].setdefault(k, []).append((x, wt_))
        tags = {"race_eq": "eq", "cs": "cs", "hr": "hr", "tanda": "tanda", "long_run": "lr"}
        for name in M.RACES:
            for k, e in est_now[name].items():
                if e:
                    _put(rows, ds, f"pred_{tags[k]}_{name}_s", e["t"], e["t"] * np.exp(-P.Z90 * e["sigma"]), e["t"] * np.exp(P.Z90 * e["sigma"]),
                         None, f"{P.LABELS[k]}: {P.REFS[k]}", M.detail(e.get("inputs", {})))
            res = P.combine(name, est_now[name], resid[name], cs)
            if not res:
                continue
            used = [e for e in res["estimators"] if e.get("weight")]
            label = " + ".join(f"{e['weight']:.0%} {e['label'].lower()}" for e in used) or "physiological ceiling"
            _put(rows, ds, f"pred_{name}_s", res["t"], res["lo"], res["hi"], res["n_cal"],
                 f"Pulse: {label}; uncertainty ±{res['sigma'] * 100:.1f}%" + (f", shown {res['conservative']:.0%} towards the slow end" if res["conservative"] > 0 else ""),
                 M.detail({k: v for k, v in res.items() if k not in ("t", "lo", "hi")}))
        from .load import durability_estimates

        du = durability_estimates(rf, d)
        if du:
            _put(rows, ds, "dur_decoupling_pct", du["decoupling"], n=du["n"], method="median Pa:HR decoupling, steady runs >= 75 min, 60d")
            _put(rows, ds, "dur_held_frac", du["held_frac"], n=du["n"], method="share of long runs with no sustained >5% efficiency drop")
            if du["onset_km"] is not None:
                _put(rows, ds, "dur_onset_km", du["onset_km"], n=du["n"], method="median km where 10-min efficiency falls >5% below its early value")
            if du["longest_held_km"] is not None:
                _put(rows, ds, "dur_longest_held_km", du["longest_held_km"], n=du["n"], method="longest steady run without efficiency drop, 60d")
        if hrfit and (pa or pb):
            # Pacing guide: expected HR at the predicted race pace, fresh and late (with drift)
            w90 = rf[(rf["date"] > (d - timedelta(days=90)).isoformat()) & (rf["date"] <= ds) & (rf["dec_dur_s"] >= 5400)]
            drift = float(w90["hr_drift_pct"].clip(0, 15).median()) if len(w90) >= 2 else 5.0
            for name, dist in M.RACES.items():
                r = [x for x in rows if x[1] == f"pred_{name}_s" and x[0] == ds]
                if r:
                    v = dist / r[-1][2]
                    hr0 = M.hr_at(hrfit, v)[0]
                    late = hr0 * (1 + drift / 100) if name in ("half", "marathon") else hr0 * 1.03
                    _put(rows, ds, f"pace_{name}_hr_start", hr0, n=hrfit["n"], method="HR expected at predicted race pace (fresh), from HR-speed fit")
                    _put(rows, ds, f"pace_{name}_hr_late", late, n=hrfit["n"], method=f"HR expected late in the race with your typical drift ({drift:.1f}%)")
        cp = M.critical_speed(mm, d, max_hr, col="power_w", race_ids=race_ids, check=False)
        if cp and cp.get("cs"):
            _put(rows, ds, "cp_w", cp["cs"], cp["cs_lo"], cp["cs_hi"], cp["n"], "CP 2-param, 90d mean-max power 3-20 min")
            _put(rows, ds, "wprime_j", cp["dprime"], n=cp["n"], method="W' from same fit")
        if hrfit:
            _put(rows, ds, "hr_speed_slope", hrfit["b"], n=hrfit["n"], method="bpm per m/s, steady segments 60d",
                 det=M.detail({"a": hrfit["a"], "b": hrfit["b"], "r2": hrfit["r2"]}))
            v, lo, hi = M.speed_at(hrfit, ref_hr) if ref_hr else (None, None, None)
            if v and hrfit["x_range"][0] * 0.9 <= v <= hrfit["x_range"][1] * 1.1:
                _put(rows, ds, "speed_at_ref_hr", v, lo, hi, hrfit["n"], f"GAP speed at your reference HR ({ref_hr:.0f} bpm) from HR-speed fit")
                _put(rows, ds, "ref_hr", ref_hr, method="median HR of your steady runs > 30 min, rounded to 5 bpm")
            if cs:
                v, lo, hi = M.hr_at(hrfit, cs["cs"])
                _put(rows, ds, "lt2_hr_fit", v, lo, hi, hrfit["n"], "HR at CS extrapolated from HR-speed fit")
        if cs:
            direct = M.lt2_hr_direct(seg, cs["cs"], d)
            if direct:
                _put(rows, ds, "lt2_hr", direct["hr"], direct["lo"], direct["hi"], direct["n"], "median HR of steady segments at 95-103% CS, 120d")
        if aet:
            plausible = True
            if hrfit and cs:
                v, lo, hi = M.speed_at(hrfit, aet["hr"])
                plausible = 0.75 * cs["cs"] <= v <= 0.90 * cs["cs"]
            # The drift test only measures LT1 when it lands at 75-90% of CS; otherwise it reflects durability.
            tag = "" if plausible else " [low confidence: implies LT1 > 90% of CS, likely durability not LT1]"
            _put(rows, ds, "lt1_hr", aet["hr"], aet.get("lo"), aet.get("hi"), aet["n"], aet["method"] + tag,
                 M.detail({"lower_bound": aet.get("lower_bound", False), "plausible": plausible}))
            if hrfit:
                v, lo, hi = M.speed_at(hrfit, aet["hr"])
                _put(rows, ds, "lt1_mps", v, lo, hi, hrfit["n"], "GAP speed at LT1 HR" + tag)
        if not dw.empty:
            win = dw[(dw["date"] > (d - timedelta(days=30)).isoformat()) & (dw["date"] <= ds)]
            hr_ok = D.thresholds(win, "hr") is not None  # pace thresholds only when the HR data span the thresholds too
            for x, unit in (("hr", "hr"), ("gap_mps", "mps")):
                th = D.thresholds(win, x) if hr_ok else None
                if th:
                    note = "DFA-a1 vs " + x + ", 30d; " 
                    _put(rows, ds, f"hrvt1_{unit}", th["t1"], n=th["n"], method=note + ("a1=0.75" if th["t1_in_range"] else "a1=0.75, extrapolated"))
                    _put(rows, ds, f"hrvt2_{unit}", th["t2"], n=th["n"], method=note + ("a1=0.50" if th["t2_in_range"] else "a1=0.50, extrapolated"))
        w = rf[(rf["date"] > (d - timedelta(days=28)).isoformat()) & (rf["date"] <= ds) & (rf["gap_cv"] < 0.10) & (rf["dur_s"] > 1800)]
        if len(w) >= 3:
            _put(rows, ds, "ef_28d", w["ef"].median(), w["ef"].quantile(0.25), w["ef"].quantile(0.75), len(w), "median GAP/HR of steady runs >30 min, 28d")
        g = meta[meta["date"] <= ds].dropna(subset=["garmin_lthr"])
        if not g.empty:
            last = g.iloc[-1]
            _put(rows, ds, "garmin_lthr", last["garmin_lthr"], method="Garmin LTHR from latest FIT")
            _put(rows, ds, "garmin_max_hr", last["garmin_max_hr"], method="Garmin max HR setting")
            _put(rows, ds, "garmin_ftp_w", last["garmin_ftp_w"], method="Garmin running FTP from latest FIT")
    if heat:
        _put(rows, date.today().isoformat(), "heat_bpm_per_c", heat["k"], heat["lo"], heat["hi"], heat["n"],
             f"extra bpm per °C of {'air temperature' if heat['var'] == 'temp_c' else 'dew point'} above {heat['t0']:.0f}°C, vs your HR at the same intensity relative to CS",
             M.detail(heat))
    e_now = events.e_races_as_of(er, (date.today() + timedelta(days=1)).isoformat())
    for k in ("half", "marathon"):
        if e_now.get(k) is not None:
            _put(rows, date.today().isoformat(), f"endurance_e_{k}", float(np.clip(e_now[k], *M.E_BOUNDS)), n=e_now.get("n"),
                 method=f"endurance coefficient that reproduces your past {k} races")
    _put(rows, date.today().isoformat(), "max_hr", max_hr_today, method="Garmin max HR setting, capped at highest recorded HR + 5 bpm")
    _put(rows, date.today().isoformat(), "model_params", 1, method="engine constants shown on the Methods page", det=json.dumps(model_params()))
    con.execute("DELETE FROM estimates")
    con.executemany("INSERT OR REPLACE INTO estimates VALUES (?,?,?,?,?,?,?,?)", rows)

    # current zones
    cs = resolve_cs(mm, today, max_hr_today, race_ids, ev, e_now.get("half"))
    hrfit = M.hr_speed(seg, today)
    aet = M.aerobic_threshold(rf, today)
    con.execute("DELETE FROM zones_current")
    if cs:
        for z in M.zones(cs["cs"], hrfit, aet["hr"] if aet else None):
            con.execute("INSERT INTO zones_current VALUES (?,?,?,?,?,?,?)", (
                z["zone"], z["speed_lo"], z["speed_hi"], M.pace_str(z["speed_lo"]) if z["speed_lo"] else "",
                M.pace_str(z["speed_hi"]) if z["speed_hi"] else "", z.get("hr_lo"), z.get("hr_hi")))
    zone_time(con)
    con.commit()
    return len(rows)


def zone_time(con: sqlite3.Connection, weeks: int = 26) -> None:
    """Seconds per Pulse zone per week (Mon-start), by GAP pace and by HR, using current zones."""
    z = pd.read_sql("SELECT * FROM zones_current", con)
    con.execute("DELETE FROM zone_time")
    if z.empty:
        return
    h = pd.read_sql("SELECT date, kind, bin, seconds FROM run_hist WHERE date > date('now', ?)", con, params=(f"-{weeks * 7} day",))
    if h.empty:
        return
    h["week"] = (pd.to_datetime(h["date"]) - pd.to_timedelta(pd.to_datetime(h["date"]).dt.weekday, unit="D")).dt.strftime("%Y-%m-%d")
    out = {}
    for kind, col_lo, col_hi, scale in (("gap", "speed_lo", "speed_hi", 0.05), ("hr", "hr_lo", "hr_hi", 1.0)):
        sub = h[h["kind"] == kind]
        val = sub["bin"] * scale + (scale / 2 if kind == "gap" else 0)
        for zr in z.itertuples():
            lo = getattr(zr, col_lo)
            hi = getattr(zr, col_hi)
            m = (val >= (lo if lo is not None and not pd.isna(lo) else -1e9)) & (val < (hi if hi is not None and not pd.isna(hi) else 1e9))
            for wk, sec in sub[m].groupby("week")["seconds"].sum().items():
                out.setdefault((wk, zr.zone), [0.0, 0.0])[0 if kind == "gap" else 1] += float(sec)
    con.executemany("INSERT INTO zone_time VALUES (?,?,?,?)", [(k[0], k[1], v[0], v[1]) for k, v in out.items()])


_MAXHR_CACHE: dict = {}


def athlete_max_hr(con: sqlite3.Connection, as_of: date | None = None) -> float | None:
    """Max HR of the athlete.

    The watch's own value comes first: Garmin's max HR setting (set by the user or auto-detected by
    the watch) from the latest FIT file. Age formulas miss individuals by ~10 bpm (Tanaka et al.
    2001), and the watch value is what the athlete trains with. Max HR is a trait that changes by
    under 1 bpm a year, while the watch's past values drift with its auto-detection, so the latest
    value applies to every date; it is capped at the highest HR ever recorded + 5 bpm (auto-detection
    can overshoot). Without a Garmin value: 99.5th percentile of per-run max HR over the 2 years
    before `as_of` (spike-robust, no look-ahead)."""
    key = id(con)
    if key not in _MAXHR_CACHE:
        _MAXHR_CACHE.clear()
        g = con.execute("""SELECT m.garmin_max_hr FROM fit_meta m JOIN activities a USING(activity_id)
                           WHERE m.garmin_max_hr BETWEEN 120 AND 230 ORDER BY a.start_gmt DESC LIMIT 1""").fetchone()
        _MAXHR_CACHE[key] = (float(g[0]) if g else None,
                             pd.read_sql("SELECT date, max_hr FROM activities WHERE max_hr IS NOT NULL AND type LIKE '%run%'", con))
    garmin, a = _MAXHR_CACHE[key]
    if garmin:
        return min(garmin, float(a["max_hr"].max()) + 5) if len(a) else garmin
    end = (as_of or date.today()).isoformat()
    start = ((as_of or date.today()) - timedelta(days=730)).isoformat()
    v = a[(a["date"] > start) & (a["date"] <= end)]["max_hr"]
    return float(v.quantile(0.995)) if len(v) >= 5 else None


def _migrate(con: sqlite3.Connection) -> None:
    cols = {r[1] for r in con.execute("PRAGMA table_info(run_features)")}
    for c in ("gap_sq_sum", "drift_onset_km", "distance_km"):
        if cols and c not in cols:
            con.execute(f"ALTER TABLE run_features ADD COLUMN {c} REAL")


def run(force_features: bool = False) -> dict:
    from . import body, load, sessions, trainings

    con = sqlite3.connect(DB_PATH)
    con.executescript(SCHEMA)
    _migrate(con)
    n = compute_features(con, force=force_features)
    max_hr = athlete_max_hr(con) or 190.0
    ev = events.detect(con, max_hr)
    race_ids = set(ev.loc[ev["kind"].isin(["race", "test"]), "activity_id"]) if len(ev) else set()
    compute_estimates(con, race_ids=race_ids, ev=ev)  # pass 1: raw HR, gives CS history
    cs_hist = pd.read_sql("SELECT date, value FROM estimates WHERE metric='cs_mps' ORDER BY date", con)
    dp_hist = pd.read_sql("SELECT date, value FROM estimates WHERE metric='dprime_m' ORDER BY date", con)
    seg = pd.read_sql("SELECT s.*, a.temp_c, a.dew_c FROM run_segments s LEFT JOIN activities a USING(activity_id)", con)
    heat = M.heat_model(seg, cs_hist)
    er = events.endurance_by_race(ev, cs_hist, dp_hist) if len(ev) else None
    e = compute_estimates(con, heat=heat, race_ids=race_ids, er=er, ev=ev)  # pass 2: heat-corrected, race-calibrated (as of each date)
    bt = events.backtest(con)
    l = load.compute(con)
    b = body.compute(con)
    w = trainings.compute(con)
    ws = sessions.compute(con, ev)  # workout types: needs CS / HR-speed history from the estimates
    con.close()
    return {"features_computed": n, "estimates": e, "races": int((ev["kind"] == "race").sum()) if len(ev) else 0, "backtests": bt,
            "load_days": l, "body_days": b, "workouts": w, "workout_types": ws}
