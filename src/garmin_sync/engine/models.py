"""Personal threshold models, computed from our own features (not Garmin's numbers).

Every estimate is stored in the `estimates` table with a 95% band, the number of
data points used and the method, so it can be audited and compared with Garmin.

Methods
- Critical speed (CS) and D' : 2-parameter linear model distance = CS*t + D' fitted to
  the mean-max GAP envelope (3-20 min) over a rolling window. CS ~ maximal metabolic
  steady state, i.e. the upper (LT2) threshold. Same model on power gives CP and W'.
- HR-speed relation: robust linear fit of HR vs GAP speed on steady segments.
  LT2 HR = HR predicted at CS. Pace at a fixed HR = efficiency trend.
- Aerobic threshold (LT1/AeT): Friel/Uphill-Athlete drift test applied to every steady
  long run: the HR at which Pa:HR decoupling crosses 5%, from a fit of decoupling vs HR.
- Zones: anchored to LT1 and CS, HR boundaries mapped through the personal HR-speed fit.
"""

from __future__ import annotations

import json
from datetime import date, timedelta

import numpy as np
import pandas as pd

CS_DURATIONS = [180, 240, 300, 420, 600, 720, 900, 1200]
RNG = np.random.default_rng(7)


def _linfit(x: np.ndarray, y: np.ndarray):
    """OLS y = a + b x with standard errors."""
    X = np.column_stack([np.ones_like(x), x])
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    resid = y - X @ beta
    dof = max(1, len(x) - 2)
    s2 = resid @ resid / dof
    cov = s2 * np.linalg.inv(X.T @ X)
    ss_tot = ((y - y.mean()) ** 2).sum()
    r2 = 1 - (resid @ resid) / ss_tot if ss_tot > 0 else float("nan")
    return beta, np.sqrt(np.diag(cov)), r2


def _robust_linfit(x: np.ndarray, y: np.ndarray, iters: int = 3):
    """OLS with two passes of 2.5-sigma outlier trimming."""
    keep = np.ones(len(x), bool)
    for _ in range(iters):
        beta, se, r2 = _linfit(x[keep], y[keep])
        resid = y - (beta[0] + beta[1] * x)
        sd = resid[keep].std()
        new = np.abs(resid) < 2.5 * sd
        if (new == keep).all():
            break
        keep = new
    return beta, se, r2, keep


# ---------------------------------------------------------------- critical speed

def critical_speed(mm: pd.DataFrame, as_of: date, max_hr: float | None = None, col: str = "gap_mps", race_ids: set | None = None,
                   windows: tuple[int, ...] = (90, 120, 180)) -> dict | None:
    """CS from the envelope of *maximal* efforts only.

    An effort counts as maximal when its mean HR reaches 88% of max HR (lag-tolerant for
    3-5 min efforts: 85%). Submaximal training efforts bias CS low, so the window widens
    (90 -> 120 -> 180 days) until at least 4 durations have a valid maximal effort.
    """
    for window_days in windows:
        w = mm[(mm["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (mm["date"] <= as_of.isoformat())]
        w = w[w["duration_s"].isin(CS_DURATIONS)].dropna(subset=[col])
        if max_hr:
            need = np.where(w["duration_s"] <= 300, 0.85, 0.88) * max_hr
            # recognised races are maximal by definition, whatever their HR fraction
            w = w[(w["hr"] >= need) | w["activity_id"].isin(race_ids or set())]
        if w.empty:
            continue
        env = w.loc[w.groupby("duration_s")[col].idxmax()]
        if len(env) >= 4:
            break
    else:
        return None
    t = env["duration_s"].to_numpy(float)
    d = (env[col] * env["duration_s"]).to_numpy(float)  # metres (or joules/kg-free for power: W*s)
    beta, se, r2 = _linfit(t, d)
    cs, dprime = beta[1], beta[0]
    if cs <= 0 or dprime < 0:
        return None
    return {
        "cs": cs, "cs_lo": cs - 1.96 * se[1], "cs_hi": cs + 1.96 * se[1],
        "dprime": dprime, "r2": r2, "n": len(env), "window_days": window_days,
        "envelope": [{"duration_s": int(r.duration_s), "value": float(getattr(r, col)), "activity_id": int(r.activity_id), "date": r.date}
                     for r in env.itertuples()],
    }


# ---------------------------------------------------------------- HR vs speed

def hr_speed(seg: pd.DataFrame, as_of: date, window_days: int = 60) -> dict | None:
    w = seg[(seg["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (seg["date"] <= as_of.isoformat())]
    w = w[(w["grade"].abs() < 0.04) & w["hr"].between(90, 210)]
    if len(w) < 12 or w["gap_mps"].std() < 0.15:
        return None
    x, y = w["gap_mps"].to_numpy(), w["hr"].to_numpy()
    beta, se, r2, keep = _robust_linfit(x, y)
    # bootstrap for prediction bands
    boots = []
    idx = np.flatnonzero(keep)
    for _ in range(200):
        b = RNG.choice(idx, len(idx))
        bb, _, _ = _linfit(x[b], y[b])
        boots.append(bb)
    return {"a": beta[0], "b": beta[1], "r2": r2, "n": int(keep.sum()), "boots": np.array(boots),
            "x_range": (float(x.min()), float(x.max()))}


def hr_at(fit: dict, speed: float) -> tuple[float, float, float]:
    vals = fit["boots"][:, 0] + fit["boots"][:, 1] * speed
    return fit["a"] + fit["b"] * speed, float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))


def speed_at(fit: dict, hr: float) -> tuple[float, float, float]:
    vals = (hr - fit["boots"][:, 0]) / fit["boots"][:, 1]
    return (hr - fit["a"]) / fit["b"], float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))


def lt2_hr_direct(seg: pd.DataFrame, cs: float, as_of: date, window_days: int = 120) -> dict | None:
    """Median HR (second half of each window) of steady segments run at 95-103% of CS."""
    w = seg[(seg["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (seg["date"] <= as_of.isoformat())]
    w = w[w["gap_mps"].between(0.95 * cs, 1.03 * cs) & (w["grade"].abs() < 0.04)]
    if len(w) < 3:
        return None
    hr = w["hr"].to_numpy()
    boots = [np.median(RNG.choice(hr, len(hr))) for _ in range(200)]
    return {"hr": float(np.median(hr)), "lo": float(np.percentile(boots, 2.5)), "hi": float(np.percentile(boots, 97.5)), "n": len(w)}


# ---------------------------------------------------------------- aerobic threshold

def aerobic_threshold(runs: pd.DataFrame, as_of: date, window_days: int = 120, limit_pct: float = 5.0) -> dict | None:
    """HR where decoupling reaches `limit_pct` on steady long runs."""
    w = runs[(runs["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (runs["date"] <= as_of.isoformat())]
    w = w.dropna(subset=["decoupling_pct", "dec_hr"])
    w = w[(w["dec_dur_s"] >= 2700) & (w["gap_cv"] < 0.10) & w["decoupling_pct"].between(-10, 25)]
    if len(w) < 6 or w["dec_hr"].std() < 3:
        return None
    x, y = w["dec_hr"].to_numpy(), w["decoupling_pct"].to_numpy()
    beta, se, r2, keep = _robust_linfit(x, y)
    if beta[1] <= 0:
        # decoupling does not rise with HR in this window: report the highest clean HR instead
        clean = w[w["decoupling_pct"] < limit_pct]
        if clean.empty:
            return None
        return {"hr": float(clean["dec_hr"].max()), "lo": None, "hi": None, "n": len(w), "method": "max HR with <5% decoupling"}
    boots = []
    idx = np.flatnonzero(keep)
    for _ in range(200):
        b = RNG.choice(idx, len(idx))
        bb, _, _ = _linfit(x[b], y[b])
        if bb[1] > 0:
            boots.append((limit_pct - bb[0]) / bb[1])
    hr = (limit_pct - beta[0]) / beta[1]
    observed_max = float(w["dec_hr"].max())
    if hr > observed_max + 3:
        # The crossing lies beyond any long run we have: only a lower bound is honest.
        clean = w[w["decoupling_pct"] < limit_pct]
        return {"hr": float(clean["dec_hr"].max()), "lo": float(clean["dec_hr"].max()), "hi": None, "n": len(w), "lower_bound": True,
                "method": f"lower bound: no steady long run up to this HR exceeded {limit_pct}% decoupling"}
    lo, hi = (np.percentile(boots, [2.5, 97.5]) if boots else (None, None))
    return {"hr": float(hr), "lo": float(lo), "hi": float(hi), "n": int(keep.sum()), "slope": float(beta[1]),
            "method": f"decoupling vs HR fit, {limit_pct}% crossing"}


# ---------------------------------------------------------------- zones

ZONES = [  # name, low and high as fraction of CS speed
    ("Z1 Recovery", 0.0, 0.75),
    ("Z2 Endurance", 0.75, 0.85),
    ("Z3 Steady / marathon", 0.85, 0.93),
    ("Z4 Threshold", 0.93, 1.02),
    ("Z5 VO2 / severe", 1.02, 9.0),
]


def zones(cs: float, hrfit: dict | None, aet_hr: float | None) -> list[dict]:
    out = []
    for name, lo, hi in ZONES:
        z = {"zone": name, "speed_lo": cs * lo, "speed_hi": cs * hi if hi < 9 else None}
        if hrfit:
            z["hr_lo"] = hr_at(hrfit, cs * lo)[0] if lo > 0 else None
            z["hr_hi"] = hr_at(hrfit, cs * hi)[0] if hi < 9 else None
        out.append(z)
    if aet_hr and hrfit:
        # Place LT1 explicitly, but only when it is physiologically plausible (75-90% of CS);
        # otherwise the drift test is measuring durability, not LT1, and zones stay CS-based.
        aet_speed = speed_at(hrfit, aet_hr)[0]
        if 0.75 * cs <= aet_speed <= 0.90 * cs:
            out[1]["speed_hi"], out[1]["hr_hi"] = aet_speed, aet_hr
            out[2]["speed_lo"], out[2]["hr_lo"] = aet_speed, aet_hr
    return out


def pace_str(mps: float | None) -> str:
    if not mps or mps <= 0 or np.isnan(mps):
        return ""
    s = 1000 / mps
    return f"{int(s // 60)}:{int(round(s % 60)):02d}"


def detail(d: dict) -> str:
    return json.dumps({k: v for k, v in d.items() if k not in ("boots",)}, default=float)


# ---------------------------------------------------------------- race predictions

RACES = {"5k": 5000.0, "10k": 10000.0, "half": 21097.5, "marathon": 42195.0}
T_CS = 1800.0  # beyond ~30 min, pace falls below CS (CS is sustainable ~30-40 min)


def endurance_coeff(rf: pd.DataFrame, as_of: date, base: float | None = None) -> tuple[float, float, float, int]:
    """Endurance (fatigue) coefficient E, personalised by durability.

    Base E = 0.055 per ln-unit of time beyond 30 min, which puts the marathon at
    ~90% of CS, the middle of the 85-93% range reported for trained runners. Low
    decoupling on recent long runs (>= 90 min) lowers E (better durability); high
    decoupling raises it. Returns (E, E_low, E_high, n_runs).
    """
    w = rf[(rf["date"] > (as_of - timedelta(days=90)).isoformat()) & (rf["date"] <= as_of.isoformat())]
    w = w.dropna(subset=["decoupling_pct"])
    w = w[(w["dec_dur_s"] >= 5400) & (w["gap_cv"] < 0.12)]
    e = base or 0.055
    if len(w) >= 2:
        dec = float(w["decoupling_pct"].clip(-2, 12).median())
        # durability shifts E around its base (from your races when available): +/-0.003 per % decoupling vs 3.3%
        e = float(np.clip((base or 0.055) + 0.003 * (dec - 3.3), 0.030, 0.090))
    return e, max(0.035, e - 0.012), e + 0.012, len(w)


def speed_for_duration(t: float, cs: float, dprime: float, e: float) -> float:
    if t <= T_CS:
        return cs + dprime / t
    # severe-domain part has faded; speed decays log-linearly below CS
    return cs * (1 - e * np.log(t / T_CS)) + dprime / t


def race_time(dist: float, cs: float, dprime: float, e: float) -> float:
    """Solve dist = v(t) * t for t by fixed-point iteration."""
    t = dist / cs
    for _ in range(60):
        t = dist / speed_for_duration(t, cs, dprime, e)
    return float(t)


def race_predictions(cs: dict, rf: pd.DataFrame, as_of: date, e_base: float | None = None) -> dict:
    e, e_lo, e_hi, n = endurance_coeff(rf, as_of, e_base)
    out = {}
    for name, dist in RACES.items():
        mid = race_time(dist, cs["cs"], cs["dprime"], e)
        fast = race_time(dist, cs["cs_hi"], cs["dprime"], e_lo)
        slow = race_time(dist, cs["cs_lo"], cs["dprime"], e_hi)
        out[name] = {"t": mid, "lo": fast, "hi": slow}
    out["_e"] = {"e": e, "n": n}
    return out


# Average race HR as a fraction of max HR for trained runners (race-HR literature;
# e.g. 5K ~95-97%, 10K ~92-94%, half ~88-91%, marathon ~84-88%).
RACE_HR_FRAC = {"5k": (0.955, 0.94, 0.97), "10k": (0.925, 0.91, 0.94), "half": (0.895, 0.88, 0.91), "marathon": (0.855, 0.84, 0.875)}


def race_predictions_hr(hrfit: dict, max_hr: float, rf: pd.DataFrame, as_of: date) -> dict:
    """Physiological model: race-specific HR fraction of max HR, mapped to pace via the
    personal HR-speed relation. For the half and marathon, the HR-speed relation (fresh
    segments) is corrected for cardiac drift: at even pace, average race HR sits about half
    of your typical long-run drift above the fresh value."""
    w = rf[(rf["date"] > (as_of - timedelta(days=90)).isoformat()) & (rf["date"] <= as_of.isoformat()) & (rf["dec_dur_s"] >= 5400)]
    drift = float(w["hr_drift_pct"].clip(0, 15).median()) if len(w) >= 2 else 5.0
    out = {}
    for name, dist in RACES.items():
        frac, flo, fhi = RACE_HR_FRAC[name]
        corr = 1 + (drift / 100) / 2 if name in ("half", "marathon") else 1.0
        t = {k: dist / speed_at(hrfit, f * max_hr / corr)[0] for k, f in (("t", frac), ("lo", fhi), ("hi", flo))}
        out[name] = t
    out["_drift"] = drift
    return out


# ---------------------------------------------------------------- heat

def heat_model(seg: pd.DataFrame, cs_hist: pd.DataFrame, t0_grid=(6, 8, 10, 12, 14, 16)) -> dict | None:
    """Personal heat effect on HR: extra bpm per degree above a threshold temperature.

    Each steady segment's intensity is expressed relative to the critical speed valid on its
    date (GAP / CS), which removes fitness changes across seasons. HR is fitted on relative
    intensity over the whole history; the residuals are regressed on max(0, T - T0) for air
    temperature and dew point at the start of the run. The best T0/variable is kept.
    """
    if cs_hist.empty:
        return None
    s = seg.dropna(subset=["hr", "gap_mps"]).copy()
    s = s[s["grade"].abs() < 0.04].sort_values("date")
    s["d"] = pd.to_datetime(s["date"])
    c = cs_hist.assign(d=pd.to_datetime(cs_hist["date"]))[["d", "value"]].sort_values("d")
    s = pd.merge_asof(s, c, on="d").rename(columns={"value": "cs"}).dropna(subset=["cs"])
    if len(s) < 150:
        return None
    s["rel"] = s["gap_mps"] / s["cs"]
    beta, _, _, _ = _robust_linfit(s["rel"].to_numpy(), s["hr"].to_numpy())
    s["resid"] = s["hr"] - (beta[0] + beta[1] * s["rel"])
    s = s[s["resid"].abs() < 25]
    best = None
    for var in ("temp_c", "dew_c"):
        rv = s.dropna(subset=[var])
        if len(rv) < 100:
            continue
        for t0 in t0_grid:
            x = (rv[var] - t0).clip(lower=0).to_numpy()
            if x.std() < 1:
                continue
            bb, se, r2, _ = _robust_linfit(x, rv["resid"].to_numpy())
            if best is None or r2 > best["r2"]:
                best = {"var": var, "t0": float(t0), "k": float(bb[1]), "k_se": float(se[1]), "r2": float(r2), "n": len(rv)}
    if not best or best["k"] <= 0:
        return None
    best["lo"], best["hi"] = best["k"] - 1.96 * best["k_se"], best["k"] + 1.96 * best["k_se"]
    by = s.dropna(subset=["temp_c"]).groupby(pd.cut(s["temp_c"], [-20, 5, 10, 15, 20, 25, 30, 45]), observed=True)["resid"].agg(["mean", "count"])
    best["by_temp"] = [{"bin": str(i), "mean": float(r["mean"]), "n": int(r["count"])} for i, r in by.iterrows()]
    return best


def heat_offset(hm: dict | None, temp_c, dew_c) -> float:
    if not hm:
        return 0.0
    v = temp_c if hm["var"] == "temp_c" else dew_c
    if v is None or pd.isna(v):
        return 0.0
    return hm["k"] * max(0.0, float(v) - hm["t0"])
