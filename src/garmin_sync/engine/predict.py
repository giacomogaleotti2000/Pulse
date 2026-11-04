"""Evidence-weighted race predictions.

Every race time comes from several independent estimators. Each one rests on a published
relation (or, where none exists, says so) and carries its own uncertainty:

  sigma_i^2 = sigma_literature^2 + sigma_specificity^2 + sigma_age^2      (prior)
  then calibrated on the athlete's own past races, out of sample:
  sigma_i^2 <- (N0 * prior^2 + sum(residual^2)) / (N0 + n)

The estimators are combined on log-time by inverse variance. Because they share inputs
(same athlete, same fitness), the combined sigma is never allowed below 75% of the best single
sigma. The shown prediction is the central value moved towards the slow side in proportion to
the remaining uncertainty: with sigma <= 2.5% nothing moves, with sigma >= 6% it is the 90th
percentile. Thin or old data therefore give slower numbers, which then relax as evidence arrives.

References (kept in REFS, shown in the app next to each estimator):
- Riegel 1981 (Am Sci 69:285): T2 = T1 (D2/D1)^1.06.
- Vickers & Vertosick 2016 (BMC Sports Sci Med Rehabil 8:39): Riegel is too fast for the
  marathon of recreational runners (median ~10 min); a larger exponent fits them better.
- Smyth & Muniz-Pumares 2020 (Med Sci Sports Exerc 52:2341): CS from training data; marathon run at
  ~93% of CS for ~2.5 h finishers, ~79% for >5 h, error ~7.7%. Starting above ~94% CS is linked to late
  slowdown; Pulse uses 94% as a ceiling (an assumption, not a measured limit).
- Tanda 2011 (J Hum Sport Exerc 6:511): marathon pace (s/km) = 17.1 + 140 exp(-0.0053 K) + 0.55 P,
  K = mean weekly km, P = mean training pace (s/km), both over the last 8 weeks. SEE ~4 min.
- Jones & Vanhatalo 2017 (Sports Med 47:65): the CS/D' model holds for severe-intensity efforts of ~2-15 min;
  CS itself can be held ~20-40 min, so the 10k is at the edge (larger sigma).
- Buchheit 2014 (Front Physiol 5:73): submaximal HR at a fixed speed tracks changes in fitness (typical
  error ~3%); used to carry an older race forward. How much of it reaches race speed (GAMMA) is an assumption.
- Ely et al. 2007 (Med Sci Sports Exerc 39:487): marathon times slow progressively with heat (WBGT);
  Pulse uses air temperature as a proxy.
Every other constant below marked "assumption" is a Pulse choice, checked only by the backtest.
"""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd

from . import models as M

RACES = M.RACES
N0 = 2.0             # pseudo-races of the literature prior when calibrating sigma on the athlete
# Assumption (no study gives these): error correlation between estimators, within / between families.
RHO_IN, RHO_OUT = 0.6, 0.3
FAMILY = {"race_eq": "performance", "cs": "performance", "hr": "heart", "long_run": "heart", "tanda": "training"}
N0_FAST = 4.0         # a correction that speeds a model up needs twice the evidence of one that slows it
Z90 = 1.2816
SIG_NO_SHIFT, SIG_FULL_SHIFT = 0.025, 0.06

REFS = {
    "race_eq": "Riegel 1981 (exponent 1.06, from elite records); Vickers & Vertosick 2016 (non-elite marathoners fade more); carry-over via HR at fixed pace (Buchheit 2014; its strength is a Pulse assumption)",
    "cs": "Critical speed/D′ (Jones & Vanhatalo 2017); marathon %CS from Smyth & Muniz-Pumares 2020 (93% at 2.5 h, 79% beyond 5 h; linear in between is a Pulse interpolation)",
    "hr": "Personal HR-speed relation + race HR as % of max (own races, else literature)",
    "tanda": "Tanda 2011: weekly km and mean training pace, last 8 weeks (22 runners, 2:47-3:36 finishers)",
    "long_run": "Pulse method (no validated study): HR-speed in your recent long runs at marathon race HR",
}
LABELS = {"race_eq": "Recent races", "cs": "Critical speed", "hr": "Heart rate", "tanda": "Training volume & pace",
          "long_run": "Long runs"}

# Riegel exponent priors: 1.06 up to the half (Riegel); the marathon of non-elite runners fades more
# (Vickers & Vertosick 2016), ~1.08. Learned per athlete from their own race pairs.
K_PRIOR = {"short": 1.06, "marathon": 1.08}
K_PRIOR_SD = 0.02
GAMMA = 0.6           # assumption: share of a change in speed-at-fixed-HR that is assumed to show up in race speed
K_MIN = 1.04          # below this no runner fades (elite marathoners ~1.05-1.06)
HOT_C = 20.0          # assumption: races at or above this air temperature are not used to learn Riegel / %CS
HEAT_SIG_PER_C, HEAT_FROM_C = 0.003, 12.0  # assumption: graded extra uncertainty per °C (Ely 2007: slowdown grows with heat)


def _f_lit(t_min: float) -> float:
    """Marathon speed as a fraction of CS for a given finish time (Smyth & Muniz-Pumares 2020):
    ~0.93 at 150 min, ~0.79 at 300 min, linear in between, clamped."""
    return float(np.clip(0.93 - (t_min - 150) * (0.14 / 150), 0.75, 0.94))


def marathon_from_cs(cs: float, offset: float = 0.0) -> float:
    t = RACES["marathon"] / (0.85 * cs)
    for _ in range(30):  # fixed point: the sustainable fraction depends on the finish time itself
        f = min(M.CAP_FRAC["marathon"], _f_lit(t / 60) + offset)
        t = RACES["marathon"] / (f * cs)
    return t


def riegel_exponents(races: pd.DataFrame, as_of: str, eff: dict | None = None, temps: dict | None = None) -> dict:
    """Personal Riegel exponent from pairs of the athlete's own maximal efforts (both before `as_of`,
    within 120 days of each other, longer one >= 1.8x the shorter, neither run in the heat). The shorter
    effort is first carried to the fitness of the longer one (speed at fixed HR), so the pair measures
    fade with distance, not a change in form. Robust median, shrunk to the prior (worth 3 pairs)."""
    r = races[(races["date"] < as_of) & races["time_s"].gt(0) & races["distance_m"].gt(2500)].sort_values("date")
    pairs = {"short": [], "marathon": []}
    rows = [x for x in r.itertuples() if not _hot(temps, x.activity_id)]
    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            gap = (date.fromisoformat(b.date) - date.fromisoformat(a.date)).days
            if gap > 120:
                continue
            lo, hi = (a, b) if a.distance_m < b.distance_m else (b, a)
            if hi.distance_m / lo.distance_m < 1.8:
                continue
            t_lo = lo.time_s
            e_lo, e_hi = (_eff_at(eff, lo.date), _eff_at(eff, hi.date)) if eff else (None, None)
            if e_lo and e_hi:
                t_lo /= float(np.clip(e_hi / e_lo, 0.85, 1.15)) ** GAMMA
            k = np.log(hi.time_s / t_lo) / np.log(hi.distance_m / lo.distance_m)
            if 0.98 <= k <= 1.25:  # outside: one of the two was not a true maximal effort
                pairs["marathon" if hi.distance_m > 30000 else "short"].append(float(k))
    out = {}
    n0 = 3.0
    for key, ks in pairs.items():
        k = (n0 * K_PRIOR[key] + len(ks) * float(np.median(ks))) / (n0 + len(ks)) if ks else K_PRIOR[key]
        out[key] = (float(np.clip(k, K_MIN, 1.15)), len(ks))
    return out


def _hot(temps: dict | None, aid) -> bool:
    tc = (temps or {}).get(aid)
    return tc is not None and not pd.isna(tc) and tc >= HOT_C


def _eff_at(eff: dict, ds: str, max_age_days: int = 21) -> float | None:
    """Speed at the reference HR on or before `ds`, only if measured within `max_age_days`:
    an old reading says nothing about form on that date."""
    lo = (date.fromisoformat(ds) - timedelta(days=max_age_days)).isoformat()
    keys = [k for k in eff if lo <= k <= ds]
    return eff[max(keys)] if keys else None


def est_race_eq(name: str, d: date, races: pd.DataFrame, eff: dict, temps: dict, ks: dict | None = None) -> dict | None:
    """Every race/test of the last 12 months converted to `name` with the personal Riegel exponent,
    carried to today by the change in speed at fixed HR, each with its own sigma. The estimator is the
    inverse-variance mean; its sigma is the best single one (the races are not independent evidence)."""
    ds = d.isoformat()
    w = races[(races["date"] < ds) & (races["date"] >= (d - timedelta(days=365)).isoformat())]
    w = w[w["time_s"].gt(0) & w["distance_m"].gt(2500)]
    if w.empty:
        return None
    ks = riegel_exponents(races, ds, eff, temps) if ks is None else ks
    dist = RACES[name]
    key = "marathon" if name == "marathon" else "short"
    k, n_pairs = ks[key]
    e_now = _eff_at(eff, ds)
    items = []
    for r in w.itertuples():
        ratio = dist / r.distance_m
        kk, n_kk = ks["marathon" if max(dist, r.distance_m) > 30000 else "short"]
        t = r.time_s * ratio ** kk
        lr = abs(np.log(ratio))
        k_sd = K_PRIOR_SD * (3 / (3 + n_kk)) ** 0.5
        s_spec = 0.012 + k_sd * lr + (0.015 if name == "marathon" and r.distance_m < 30000 else 0.0)
        age = (d - date.fromisoformat(r.date)).days
        e_then = _eff_at(eff, r.date)
        adj = None
        if e_now and e_then:
            adj = float(np.clip(e_now / e_then, 0.85, 1.15))
            t /= adj ** GAMMA
            s_age = 0.004 * age / 30 * 0.5 + 0.5 * abs(np.log(adj)) * GAMMA
        else:
            s_age = 0.004 * age / 30  # ~5%/year without a way to carry the race forward
        tc = (temps or {}).get(r.activity_id)
        s_heat = HEAT_SIG_PER_C * max(0.0, float(tc) - HEAT_FROM_C) if tc is not None and not pd.isna(tc) else 0.0
        sig = float(np.sqrt(s_spec ** 2 + s_age ** 2 + s_heat ** 2))
        items.append({"date": r.date, "dist_m": round(float(r.distance_m)), "time_s": round(float(r.time_s)), "t": float(t),
                      "sigma": sig, "k": round(kk, 3), "fitness_adj_pct": None if adj is None else round((adj ** GAMMA - 1) * 100, 1),
                      "hot": _hot(temps, r.activity_id)})
    wts = np.array([1 / it["sigma"] ** 2 for it in items])
    lt = np.array([np.log(it["t"]) for it in items])
    t = float(np.exp((wts * lt).sum() / wts.sum()))
    best = min(items, key=lambda it: it["sigma"])
    for it, wt in zip(items, wts):
        it["share"] = round(float(wt / wts.sum()), 2)
        it["t"] = round(it["t"])
        it["sigma"] = round(it["sigma"], 4)
    items.sort(key=lambda it: -it["share"])
    return {"t": t, "sigma": best["sigma"], "inputs": {"k": round(k, 3), "k_pairs": n_pairs, "races": items[:5]}}


def est_cs(name: str, cs: dict | None, pa: dict | None, past_mar: list) -> dict | None:
    if not cs:
        return None
    src_pen = 0.0 if cs["source"] in ("fit", "raised by training effort") else 0.02
    if name == "marathon":
        # personal offset from the athlete's own marathons (speed / CS before them), shrunk with 1 pseudo-race
        offs = [f - _f_lit(tm / 60) for f, tm, hot in past_mar if not hot]
        off = float(np.mean(offs)) * len(offs) / (len(offs) + 1) if offs else 0.0
        t = marathon_from_cs(cs["cs"], off)
        sig = (0.05 if offs else 0.08)
        return {"t": t, "sigma": float(np.hypot(sig, src_pen)),
                "inputs": {"cs_mps": round(cs["cs"], 3), "pct_cs": round(RACES["marathon"] / t / cs["cs"] * 100, 1),
                           "own_marathons": len(offs), "personal_offset_pct": round(off * 100, 1), "cs_source": cs["source"]}}
    if not pa or name not in pa or not np.isfinite(pa[name]["t"]):
        return None
    sig = {"5k": 0.03, "10k": 0.05, "half": 0.06}[name]  # assumption; the 10k (~40+ min) is past the CS model's range
    return {"t": float(pa[name]["t"]), "sigma": float(np.hypot(sig, src_pen)),
            "inputs": {"cs_mps": round(cs["cs"], 3), "dprime_m": round(cs["dprime"]), "cs_source": cs["source"]}}


def est_hr(name: str, pb: dict | None, fracs: dict | None, max_hr: float | None) -> dict | None:
    if not pb or name not in pb or not np.isfinite(pb[name]["t"]) or pb[name]["t"] <= 0:
        return None
    n_own = fracs[name][3] if fracs else 0
    sig = 0.05 if n_own else 0.07
    return {"t": float(pb[name]["t"]), "sigma": sig,
            "inputs": {"race_hr": round(fracs[name][0] * max_hr) if fracs and max_hr else None, "own_races": n_own}}


def est_tanda(d: date, acts: pd.DataFrame) -> dict | None:
    """Tanda 2011, marathon only: needs 8 weeks of logged running."""
    if acts.empty or acts["date"].min() > (d - timedelta(days=56)).isoformat():
        return None  # the log does not cover the 8 weeks yet: weekly km would be underestimated
    w = acts[(acts["date"] > (d - timedelta(days=56)).isoformat()) & (acts["date"] <= d.isoformat())]
    if len(w) < 12:
        return None
    km = w["distance_m"].sum() / 1000
    secs = w["duration_s"].sum()  # Tanda: total time over total distance
    if km < 40:
        return None
    k_wk, p = km / 8, secs / km
    pace = 17.1 + 140 * np.exp(-0.0053 * k_wk) + 0.55 * p
    t = pace * RACES["marathon"] / 1000
    # SEE in Tanda's sample is ~2% but n=22 and in-sample: 5% out of sample until the athlete's races confirm it
    sig = 0.05 + (0.02 if not 167 * 60 <= t <= 216 * 60 else 0.0)  # outside the times of Tanda's sample
    return {"t": float(t), "sigma": sig, "inputs": {"km_week": round(k_wk, 1), "mean_pace_s_km": round(p)}}


def est_long_run(d: date, seg: pd.DataFrame, rf: pd.DataFrame, hrfit: dict | None, fracs: dict | None,
                 max_hr: float | None) -> dict | None:
    """Marathon only. The personal HR-speed slope, re-anchored on the segments of recent long runs
    (>= 24 km, last 8 weeks): what speed those runs imply at your marathon race HR. Specific because
    it includes the drift of 2-3 hours of running. No validated study: weight comes from sigma and
    from its own track record."""
    if not hrfit or not fracs or not max_hr:
        return None
    lr = rf[(rf["date"] > (d - timedelta(days=56)).isoformat()) & (rf["date"] <= d.isoformat()) & rf["distance_km"].ge(24)]
    if lr.empty:
        return None
    s = seg[seg["activity_id"].isin(lr["activity_id"]) & (seg["grade"].abs() < 0.04) & seg["hr"].between(90, 210)]
    if len(s) < 10:
        return None
    a = float(np.median(s["hr"] - hrfit["b"] * s["gap_mps"]))
    v = (fracs["marathon"][0] * max_hr - a) / hrfit["b"]
    if not np.isfinite(v) or v <= 1.5:
        return None
    longest = float(lr["distance_km"].max())
    v_long = float(s["gap_mps"].median())
    sig = 0.04 + 0.03 * np.log(42.2 / min(longest, 42.2)) / np.log(42.2 / 24) + 0.3 * abs(np.log(v_long / v))
    return {"t": RACES["marathon"] / v, "sigma": float(sig),
            "inputs": {"long_runs": len(lr), "longest_km": round(longest, 1), "long_run_pace_mps": round(v_long, 3),
                       "race_hr": round(fracs["marathon"][0] * max_hr)}}


OTHER_DIST_W = 0.5    # assumption: a race at another distance counts half as evidence about this one (partial pooling)


def calibrate(sig0: float, resid: list) -> tuple[float, float, float, float]:
    """(bias, sigma, sigma_fast, n_eff) from out-of-sample log residuals (pred/actual), given as
    (residual, weight) pairs: weight 1 for races at this distance, OTHER_DIST_W for other distances.
    The bias is corrected both ways, shrunk towards zero; a correction that makes a model faster is shrunk
    twice as hard (N0_FAST), so faster numbers need more evidence than slower ones. sigma (both sides) sets the
    weight; sigma_fast counts only the misses on the optimistic side and sets how far the shown number
    is moved towards the slow end: a track record of never being too fast earns less caution."""
    if not resid:
        return 0.0, sig0, sig0, 0.0
    x = np.array([r for r, _ in resid])
    wt = np.array([w for _, w in resid])
    n = float(wt.sum())
    m = float((wt * x).sum() / n)
    b = m * n / (n + (N0 if m < 0 else N0_FAST))
    r = x - b
    sig = float(np.sqrt((N0 * sig0 ** 2 + (wt * r ** 2).sum()) / (N0 + n)))
    fast = float(np.sqrt((N0 * sig0 ** 2 + 2 * (wt * np.minimum(r, 0) ** 2).sum()) / (N0 + n)))
    return b, sig, min(sig, fast), n


def combine(name: str, ests: dict, resid: dict, cs: dict | None) -> dict | None:
    """ests: {id: {t, sigma, inputs}}; resid: {id: [log residuals of past races]}."""
    # ceiling from the upper end of the CS interval: a CS that is merely uncertain must not veto a model
    t_min = RACES[name] / M.speed_cap(name, cs["cs_hi"], cs["dprime"]) if cs else 0.0
    rows = []
    for k, e in ests.items():
        if not e or not np.isfinite(e["t"]) or e["t"] <= 0 or not np.isfinite(e["sigma"]) or e["sigma"] <= 0:
            continue
        b, sig, sig_f, n_eff = calibrate(e["sigma"], resid.get(k, []))
        t = e["t"] * float(np.exp(-b))
        row = {"id": k, "label": LABELS[k], "ref": REFS[k], "raw_s": round(e["t"]), "t": t, "sigma_prior": round(e["sigma"], 4),
               "sigma": sig, "sigma_fast": sig_f, "bias_pct": round(-b * 100, 1), "n_cal": len(resid.get(k, [])), "n_eff": round(n_eff, 1), "inputs": e.get("inputs", {})}
        if t < t_min * 0.97:
            row.update(excluded="faster than physiologically credible for your critical speed", t=round(t), sigma=round(sig, 4), weight=0.0)
            rows.append(row)
            continue
        if t < t_min:
            row.update(capped=True)
            t, sig, sig_f = t_min, sig * 1.5, sig_f * 1.5
        row.update(t=t, sigma=sig, sigma_fast=sig_f)
        rows.append(row)
    use = [r for r in rows if not r.get("excluded")]
    if not use:
        if not t_min:
            return None
        use = [{"id": "ceiling", "t": t_min, "sigma": 0.06, "sigma_fast": 0.06}]
    # GLS: the estimators share the athlete and some inputs, so their errors are correlated. Prior
    # correlation RHO_IN within a family (races & CS use the same races; HR & long runs the same HR-speed
    # slope), RHO_OUT between families. Weights w = S^-1 1 / 1'S^-1 1 (negative ones dropped), var = w'Sw.
    lt = np.array([np.log(r["t"]) for r in use])
    sd = np.array([r["sigma"] for r in use])
    fam = [FAMILY.get(r["id"], r["id"]) for r in use]
    R_ = np.array([[1.0 if i == j else (RHO_IN if fam[i] == fam[j] else RHO_OUT) for j in range(len(use))] for i in range(len(use))])
    S = np.outer(sd, sd) * R_
    w = np.clip(np.linalg.solve(S, np.ones(len(use))), 0, None)
    if w.sum() <= 0:
        w = 1 / sd ** 2
    w = w / w.sum()
    mu = float((w * lt).sum())
    sig = float(np.sqrt(w @ S @ w))
    sdf = np.array([r["sigma_fast"] for r in use])
    sig_f = float(np.sqrt(w @ (np.outer(sdf, sdf) * R_) @ w))
    z = Z90 * float(np.clip((sig_f - SIG_NO_SHIFT) / (SIG_FULL_SHIFT - SIG_NO_SHIFT), 0, 1))
    mid = float(np.exp(mu))
    final = max(mid * float(np.exp(z * sig)), t_min)
    for r, wi in zip(use, w):
        r["weight"] = round(float(wi), 3)
    for r in rows:
        r["t"] = round(r["t"])
        r["sigma"] = round(r["sigma"], 4)
        r["sigma_fast"] = round(r.get("sigma_fast", r["sigma"]), 4)
    return {"t": final, "lo": max(mid * float(np.exp(-Z90 * sig)), t_min), "hi": max(mid * float(np.exp(Z90 * sig)), final),
            "central_s": round(mid), "sigma": round(sig, 4), "sigma_fast": round(sig_f, 4), "shift_z": round(z, 2),
            "conservative": round(z / Z90, 2), "ceiling_s": round(t_min) if t_min else None,
            "estimators": sorted(rows, key=lambda r: -r.get("weight", 0)), "n_cal": max([r["n_cal"] for r in rows] or [0])}
