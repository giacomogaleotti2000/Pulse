"""Personal threshold models, computed from our own features (not Garmin's numbers).

Every estimate is stored in the `estimates` table with a 95% band, the number of
data points used and the method, so it can be audited and compared with Garmin.

Methods
- Critical speed (CS) and D' : 2-parameter linear model distance = CS*t + D' fitted to
  the mean-max GAP envelope (3-20 min) over a rolling window. CS ~ maximal metabolic
  steady state, i.e. the upper (LT2) threshold. Same model on power gives CP and W'.
- Training-effort floor: CS + D'/t must lie above every continuous effort of the window, all-out or
  not (an effort the athlete actually ran cannot be faster than the model allows). When a recent
  effort sits above the fitted curve, CS is raised to the lowest value that contains it.
- HR-speed relation: robust linear fit of HR vs GAP speed on steady segments run within the first
  45 min (before cardiac drift, Coyle & Gonzalez-Alonso 2001). LT2 HR = HR predicted at CS. Pace at a fixed HR = efficiency trend.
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

DPRIME_RANGE = (15.0, 105.0)  # seconds at CS (D'/CS): ~60-400 m for a 4:20/km runner, scales with the athlete
MIN_LONGEST_S = 600            # the envelope must reach at least 10 min to pin down CS
DPRIME_PRIOR_S = 50.0          # D' prior in seconds at CS (~200 m at 4:10/km), used only without a plausible fit
CS_RACE_MARGIN = 1.04          # a fitted CS may exceed what recent races imply by at most 4% ...
CS_RACE_MARGIN_PER_MONTH = 0.005  # ... plus 0.5% per month since that race (fitness can improve), up to
CS_RACE_MARGIN_MAX = 1.10
CS_WINDOWS = (90, 120, 180)    # days: the window widens until the fit is plausible
HR_GATE = (0.85, 0.88)         # mean HR / max HR for a maximal effort: up to 5 min (HR lags) / longer


def critical_speed(mm: pd.DataFrame, as_of: date, max_hr: float | None = None, col: str = "gap_mps", race_ids: set | None = None,
                   windows: tuple[int, ...] = CS_WINDOWS, check: bool = True,
                   dprime_range: tuple[float, float] | None = DPRIME_RANGE) -> dict | None:
    """CS from the envelope of *maximal* efforts only.

    An effort counts as maximal when its mean HR reaches 88% of max HR (lag-tolerant for
    3-5 min efforts: 85%), or when it belongs to a recognised race/test. The window widens
    (90 -> 120 -> 180 days) until the fit is *plausible*:
    - at least 4 durations, from at least 2 different sessions, reaching >= 10 min;
    - D' inside a physiological range (60-400 m). A near-zero D' means the "envelope" is
      one sustained submaximal run (e.g. a tempo run held at constant pace): the short
      durations are not all-out, which tilts the line and inflates CS.
    Envelope points are nested (the best 3 min sits inside the best 5 min of the same run),
    so the OLS standard error is inflated by sqrt(points / sessions).
    """
    rejected = []
    for window_days in windows:
        w = mm[(mm["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (mm["date"] <= as_of.isoformat())]
        w = w[w["duration_s"].isin(CS_DURATIONS)].dropna(subset=[col])
        if max_hr:
            need = np.where(w["duration_s"] <= 300, *HR_GATE) * max_hr
            # recognised races are maximal by definition, whatever their HR fraction
            w = w[(w["hr"] >= need) | w["activity_id"].isin(race_ids or set())]
        if w.empty:
            continue
        env = w.loc[w.groupby("duration_s")[col].idxmax()]
        if len(env) < 4:
            continue
        t = env["duration_s"].to_numpy(float)
        d = (env[col] * env["duration_s"]).to_numpy(float)
        beta, se, r2 = _linfit(t, d)
        cs, dprime = beta[1], beta[0]
        sessions = env["activity_id"].nunique()
        if cs <= 0 or dprime < 0:
            rejected.append({"window_days": window_days, "cs": float(cs), "dprime": float(dprime), "why": ["negative D' (efforts not all-out)"]})
            continue
        if check:
            why = []
            if sessions < 2:
                why.append("one session only")
            if t.max() < MIN_LONGEST_S:
                why.append(f"longest effort {int(t.max())} s")
            if dprime_range and not dprime_range[0] * cs <= dprime <= dprime_range[1] * cs:
                why.append(f"D' {dprime:.0f} m outside {dprime_range[0] * cs:.0f}-{dprime_range[1] * cs:.0f} m")
            if why:
                rejected.append({"window_days": window_days, "cs": float(cs), "dprime": float(dprime), "why": why})
                continue
        se_cs = se[1] * np.sqrt(len(env) / max(1, sessions))
        return {
            "cs": cs, "cs_lo": max(cs - 1.96 * se_cs, 0.85 * cs), "cs_hi": cs + 1.96 * se_cs,
            "dprime": dprime, "r2": r2, "n": len(env), "sessions": int(sessions), "window_days": window_days, "rejected": rejected,
            "envelope": [{"duration_s": int(r.duration_s), "value": float(getattr(r, col)), "activity_id": int(r.activity_id), "date": r.date}
                         for r in env.itertuples()],
        }
    return {"cs": None, "rejected": rejected} if rejected else None


def cs_floor(mm: pd.DataFrame, as_of: date, dprime: float, col: str = "gap_mps", window_days: int = 90) -> dict | None:
    """Lowest CS for which no continuous effort of the last `window_days` lies above the curve
    CS + D'/t (3-20 min). Efforts need not be maximal: a submaximal one only gives a lower floor."""
    w = mm[(mm["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (mm["date"] <= as_of.isoformat())]
    w = w[w["duration_s"].isin(CS_DURATIONS)].dropna(subset=[col])
    if w.empty or not dprime or dprime <= 0:
        return None
    need = w[col] - dprime / w["duration_s"]
    r = w.loc[need.idxmax()]
    return {"cs": float(need.max()), "activity_id": int(r["activity_id"]), "date": r["date"], "duration_s": int(r["duration_s"]),
            "value": float(r[col]), "hr": None if pd.isna(r["hr"]) else float(r["hr"])}


def implied_cs(dist: float, time_s: float, dprime: float, e: float) -> float:
    """The critical speed that makes the performance model reproduce a race exactly (bisection)."""
    lo, hi = 1.0, 8.0
    for _ in range(50):
        mid = (lo + hi) / 2
        if race_time(dist, mid, dprime, e) > time_s:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def cs_from_races(ev: pd.DataFrame, as_of: date, dprime: float | None = None,
                  e: float = 0.055, window_days: int = 180) -> dict | None:
    """Race-anchored CS: the best CS implied by recent races and tests (a real performance,
    hence a conservative floor). Efforts from 10 min up to a half marathon count; longer ones
    depend more on endurance than on CS. Without a known D', D' = DPRIME_PRIOR_S seconds at race pace."""
    if ev is None or ev.empty:
        return None
    w = ev[(ev["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (ev["date"] <= as_of.isoformat())]
    # from 2.5 km (and >= 10 min) up to a half marathon, whatever the athlete's level
    w = w[w["kind"].isin(["race", "test"]) & (w["time_s"] >= 600) & w["distance_m"].between(2500, 22000)]
    if w.empty:
        return None
    best = None
    for r in w.itertuples():
        c = implied_cs(float(r.distance_m), float(r.time_s), dprime or DPRIME_PRIOR_S * float(r.distance_m) / float(r.time_s), e)
        if best is None or c > best["cs"]:
            best = {"cs": c, "activity_id": int(r.activity_id), "date": r.date, "distance_m": float(r.distance_m), "time_s": float(r.time_s)}
    best["n"] = len(w)
    return best


# ---------------------------------------------------------------- HR vs speed

FRESH_S = 2700  # segments ending later than this carry cardiac drift (Coyle & Gonzalez-Alonso 2001)


def hr_speed(seg: pd.DataFrame, as_of: date, window_days: int = 60) -> dict | None:
    w = seg[(seg["date"] > (as_of - timedelta(days=window_days)).isoformat()) & (seg["date"] <= as_of.isoformat())]
    w = w[(w["grade"].abs() < 0.04) & w["hr"].between(90, 210) & (w["t_end_s"] <= FRESH_S)]
    if len(w) < 12 or w["gap_mps"].std() < 0.15:
        return None
    x, y = w["gap_mps"].to_numpy(), w["hr"].to_numpy()
    beta, se, r2, keep = _robust_linfit(x, y)
    if beta[1] <= 0 or beta[1] - 1.96 * se[1] <= 0:
        return None  # HR does not rise with speed in this window: no usable relation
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
    w = w[w["gap_mps"].between(0.95 * cs, 1.03 * cs) & (w["grade"].abs() < 0.04) & (w["t_end_s"] <= FRESH_S)].dropna(subset=["hr"])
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
    s = int(round(1000 / mps))
    return f"{s // 60}:{s % 60:02d}"


def detail(d: dict) -> str:
    return json.dumps({k: v for k, v in d.items() if k not in ("boots",)}, default=float)


# ---------------------------------------------------------------- race predictions

RACES = {"5k": 5000.0, "10k": 10000.0, "half": 21097.5, "marathon": 42195.0}
T_CS = 1800.0  # beyond ~30 min, pace falls below CS (CS is sustainable ~30-40 min)

# Population priors, used only until the athlete's own races say otherwise.
E_PRIOR = 0.055            # fade per ln-unit of time beyond 30 min (marathon ~ 90% of CS)
E_MARATHON_FACTOR = 1.25   # the marathon fades faster than the half (glycogen): prior ratio of their E
E_BOUNDS = (0.03, 0.12)
E_RATIO_MAX = 1.6    # physiological range of E (half at ~96-99% of CS .. very poor durability)
# Hard physiological ceilings as a fraction of CS (no runner races a marathon above ~93% of CS).
CAP_FRAC = {"half": 0.99, "marathon": 0.94}


def speed_cap(name: str, cs: float, dprime: float) -> float:
    """Fastest physiologically credible average speed for a race distance."""
    if name in CAP_FRAC:
        return CAP_FRAC[name] * cs
    t = RACES[name] / cs
    return cs + max(dprime, 0.0) / t * 1.15  # 5k/10k: CS + D'/t with a margin for a large D'


def endurance_coeff(rf: pd.DataFrame, as_of: date, e_races: dict | None = None) -> dict:
    """Endurance (fade) coefficient E per long distance.

    From the athlete's own half/marathon races when available (computed only from races
    *before* `as_of`, so backtests stay honest). A missing distance is derived from the other
    with the population ratio. With no races at all, the population prior is shifted by
    durability (decoupling of recent long runs), and only towards the slow side when data are thin.
    Returns {"half": E, "marathon": E, "source": str, "n": int}.
    """
    e_races = e_races or {}
    h, m = e_races.get("half"), e_races.get("marathon")
    if h is not None or m is not None:
        h = h if h is not None else m / E_MARATHON_FACTOR
        m = m if m is not None else h * E_MARATHON_FACTOR
        h, m = (float(np.clip(x, *E_BOUNDS)) for x in (h, m))
        # keep the two coherent (marathon fades 1.0-1.6x the half), always fixing the faster one
        if m > E_RATIO_MAX * h:
            h = m / E_RATIO_MAX
        if m < h:
            m = h
        return {"half": h, "marathon": m, "source": "races", "n": int(e_races.get("n", 0))}
    w = rf[(rf["date"] > (as_of - timedelta(days=90)).isoformat()) & (rf["date"] <= as_of.isoformat())]
    w = w.dropna(subset=["decoupling_pct"])
    w = w[(w["dec_dur_s"] >= 5400) & (w["gap_cv"] < 0.12)]
    e = E_PRIOR
    if len(w) >= 3:
        dec = float(w["decoupling_pct"].clip(-2, 12).median())
        e = float(np.clip(E_PRIOR + 0.003 * (dec - 3.3), 0.040, 0.090))
    else:
        e = E_PRIOR + 0.005  # thin data: lean conservative
    return {"half": e, "marathon": e * E_MARATHON_FACTOR, "source": "prior+durability" if len(w) >= 3 else "prior", "n": len(w)}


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


def _e_for(name: str, ec: dict) -> float:
    return ec["marathon"] if name == "marathon" else ec["half"]


def race_predictions(cs: dict, rf: pd.DataFrame, as_of: date, e_races: dict | None = None) -> dict:
    ec = endurance_coeff(rf, as_of, e_races)
    out = {}
    for name, dist in RACES.items():
        e = _e_for(name, ec)
        mid = race_time(dist, cs["cs"], cs["dprime"], e)
        fast = race_time(dist, cs["cs_hi"], cs["dprime"], max(0.02, e - 0.012))
        slow = race_time(dist, cs["cs_lo"], cs["dprime"], e + 0.012)
        out[name] = {"t": mid, "lo": fast, "hi": slow}
    out["_e"] = ec
    return out


# Average race HR as a fraction of max HR for trained runners (race-HR literature;
# e.g. 5K ~95-97%, 10K ~92-94%, half ~88-91%, marathon ~84-88%). Population prior only.
RACE_HR_FRAC = {"5k": (0.955, 0.94, 0.97), "10k": (0.925, 0.91, 0.94), "half": (0.895, 0.88, 0.91), "marathon": (0.855, 0.84, 0.875)}


def personal_hr_fractions(races: pd.DataFrame, max_hr: float, prior_n: float = 2.0) -> dict:
    """Race HR fractions adapted to the athlete.

    `races` holds the athlete's past races (dist_key, avg_hr already heat-corrected). Their average
    offset from the population prior shifts every distance (shrunk towards 0 with `prior_n` pseudo-races);
    distances the athlete has raced are pulled further towards their own value. Returns
    {name: (frac, frac_low, frac_high, n_own)}."""
    out = {}
    own = {}
    if races is not None and len(races) and max_hr:
        for r in races.itertuples():
            if r.dist_key in RACE_HR_FRAC and r.avg_hr and not pd.isna(r.avg_hr):
                own.setdefault(r.dist_key, []).append(float(r.avg_hr) / max_hr)
    diffs = [v - RACE_HR_FRAC[k][0] for k, vs in own.items() for v in vs]
    n_all = len(diffs)
    offset = float(np.mean(diffs)) * n_all / (n_all + prior_n) if n_all else 0.0
    for name, (f, flo, fhi) in RACE_HR_FRAC.items():
        base = f + offset
        vs = own.get(name, [])
        frac = (sum(vs) + prior_n * base) / (len(vs) + prior_n) if vs else base
        half_w = (fhi - flo) / 2
        out[name] = (frac, frac - half_w, frac + half_w, len(vs))
    return out


def race_predictions_hr(hrfit: dict, max_hr: float, rf: pd.DataFrame, as_of: date, fractions: dict | None = None) -> dict:
    """Physiological model: race-specific HR fraction of max HR, mapped to pace via the
    personal HR-speed relation. For the half and marathon, the HR-speed relation (fresh
    segments) is corrected for cardiac drift: at even pace, average race HR sits about half
    of your typical long-run drift above the fresh value. Fractions come from
    `personal_hr_fractions` when given (adapted to the athlete), else the population prior."""
    w = rf[(rf["date"] > (as_of - timedelta(days=90)).isoformat()) & (rf["date"] <= as_of.isoformat()) & (rf["dec_dur_s"] >= 5400)]
    drift = float(w["hr_drift_pct"].clip(0, 15).median()) if len(w) >= 2 else 5.0
    fr = fractions or {k: (*v, 0) for k, v in RACE_HR_FRAC.items()}
    out = {}
    for name, dist in RACES.items():
        frac, flo, fhi, _n = fr[name]
        corr = 1 + (drift / 100) / 2 if name in ("half", "marathon") else 1.0
        t = {}
        for k, f in (("t", frac), ("lo", fhi), ("hi", flo)):
            v = speed_at(hrfit, f * max_hr / corr)[0]
            t[k] = dist / v if v and np.isfinite(v) and v > 0.5 else float("nan")  # nonsense fit -> no prediction
        out[name] = t
    out["_drift"] = drift
    out["_frac"] = {k: v[0] for k, v in fr.items()}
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
