"""Per-run features from 1 Hz FIT streams.

- Grade-adjusted speed (GAP) via the Minetti et al. (2002) energy-cost polynomial.
- Mean-max (best rolling average) GAP speed, power and the HR over that window, from *continuous*
  efforts only: a window that contains a recovery (interval session) is not a constant-speed effort,
  which is what the critical-speed model assumes (Hill 1993; Jones & Vanhatalo 2017).
- Steady segments: stretches of near-constant GAP speed, used for HR-speed models.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

RUN_TYPES = ("running", "trail_running", "treadmill_running", "track_running", "street_running", "indoor_running", "virtual_run")
CONT_MIN = 0.80     # a mean-max window is continuous when no 30-s stretch inside it drops below 80% of its mean speed
PRE_S = 120         # a steady segment needs 2 min at a similar pace before it, so HR has caught up (HR kinetics)
MM_DURATIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 720, 900, 1200, 1500, 1800, 2400, 3000, 3600, 4500, 5400, 7200, 9000, 10800]


def minetti_cost(grade: np.ndarray) -> np.ndarray:
    """Energy cost of running, J/kg/m, at a given grade (rise/run)."""
    i = np.clip(grade, -0.30, 0.30)
    return 155.4 * i**5 - 30.4 * i**4 - 43.3 * i**3 + 46.3 * i**2 + 19.5 * i + 3.6


def prepare(s: pd.DataFrame) -> pd.DataFrame:
    """Resample one run to a regular 1 s grid and add GAP speed."""
    s = s.drop(columns=["timestamp", "activity_id"], errors="ignore").astype(float)
    s = s.sort_values("t_s").drop_duplicates("t_s")
    t = np.arange(0, int(s["t_s"].max()) + 1)
    s = s.set_index("t_s").reindex(t)
    # Short gaps (auto-pause aside) are interpolated; long gaps stay NaN.
    s = s.interpolate(limit=5, limit_area="inside")
    s.index.name = "t_s"
    s = s.reset_index()

    spd = s["speed_mps"].where(s["speed_mps"] < 9)  # drop GPS spikes
    s["speed_mps"] = spd
    if s["altitude_m"].notna().sum() > 60 and s["distance_m"].notna().sum() > 60:
        alt = s["altitude_m"].rolling(15, center=True, min_periods=1).mean()
        dist = s["distance_m"]
        # grade over ~30 s windows, robust to barometric noise
        dz = alt.shift(-15) - alt.shift(15)
        dx = dist.shift(-15) - dist.shift(15)
        grade = (dz / dx).where(dx > 20).fillna(0.0)
        s["grade"] = grade.rolling(15, center=True, min_periods=1).mean()
    else:
        s["grade"] = 0.0
    s["gap_mps"] = s["speed_mps"] * minetti_cost(s["grade"].to_numpy()) / 3.6
    return s


def mean_max(s: pd.DataFrame) -> list[dict]:
    """Best rolling mean of GAP speed (and power) per duration, with the HR in that window.

    GAP windows must be continuous (no 30-s stretch below CONT_MIN of the window mean): the best
    12 min of a 3 x 3000 m session is one repetition, never two halves joined by a recovery jog."""
    out = []
    gap = s["gap_mps"]
    r30 = gap.rolling(30, min_periods=20).mean()
    pw = s["power_w"] if "power_w" in s and s["power_w"].notna().any() else None
    n = len(s)
    for d in MM_DURATIONS:
        if d > n:
            break
        r = gap.rolling(d, min_periods=int(d * 0.9)).mean()
        if d > 30:
            low = r30.rolling(d - 29, min_periods=1).min()  # slowest 30 s fully inside the window ending here
            r = r.where(low >= CONT_MIN * r)
        if r.notna().any():
            end = int(r.idxmax())
            win = s.iloc[max(0, end - d + 1): end + 1]
            row = {"duration_s": d, "gap_mps": float(r.max()), "hr": float(win["hr"].mean()) if win["hr"].notna().any() else None,
                   "speed_mps": float(win["speed_mps"].mean())}
        else:
            continue
        if pw is not None:
            rp = pw.rolling(d, min_periods=int(d * 0.9)).mean()
            row["power_w"] = float(rp.max()) if rp.notna().any() else None
        out.append(row)
    return out


def steady_segments(s: pd.DataFrame, min_len: int = 240, cv_max: float = 0.04, warmup: int = 600) -> list[dict]:
    """Non-overlapping windows (>= min_len s) with stable GAP speed.

    The first `warmup` seconds are skipped so HR has reached steady state.
    HR is taken from the second half of each window to limit lag effects.
    """
    out = []
    g = s["gap_mps"].rolling(min_len, min_periods=int(min_len * 0.95))
    mean, std = g.mean(), g.std()
    # HR lags speed by 1-3 min (and longer above threshold): the PRE_S seconds before the window must
    # already be at >= 90% of its pace, otherwise the start of an interval would pair a fast pace with a low HR
    pre = s["gap_mps"].rolling(PRE_S, min_periods=int(PRE_S * 0.9)).mean().shift(min_len)
    ok = (std / mean < cv_max) & (mean > 1.8) & (pre >= 0.9 * mean)
    t = warmup + min_len
    n = len(s)
    while t < n:
        if ok.iloc[t]:
            win = s.iloc[t - min_len + 1: t + 1]
            half = win.iloc[min_len // 2:]
            if half["hr"].notna().mean() > 0.9:
                out.append({
                    "t_end_s": t, "len_s": min_len,
                    "gap_mps": float(win["gap_mps"].mean()),
                    "speed_mps": float(win["speed_mps"].mean()),
                    "hr": float(half["hr"].mean()),
                    "power_w": float(win["power_w"].mean()) if win["power_w"].notna().any() else None,
                    "grade": float(win["grade"].mean()),
                    "elapsed_frac": t / n,
                })
            t += min_len
        else:
            t += 10
    return out


def decoupling(s: pd.DataFrame, warmup: int = 600) -> dict | None:
    """Pa:HR decoupling (Friel): efficiency first half vs second half, after warm-up."""
    body = s.iloc[warmup:].dropna(subset=["gap_mps", "hr"])
    body = body[body["gap_mps"] > 1.8]
    if len(body) < 1800:
        return None
    h = len(body) // 2
    a, b = body.iloc[:h], body.iloc[h:]
    ef1 = a["gap_mps"].mean() / a["hr"].mean()
    ef2 = b["gap_mps"].mean() / b["hr"].mean()
    return {
        "ef1": ef1, "ef2": ef2,
        "decoupling_pct": (ef1 - ef2) / ef1 * 100,
        "hr_drift_pct": (b["hr"].mean() - a["hr"].mean()) / a["hr"].mean() * 100,
        "gap_mps": body["gap_mps"].mean(), "hr": body["hr"].mean(), "dur_s": len(body),
    }


def drift_onset_km(s: pd.DataFrame, warmup: int = 600, base_end: int = 1800, drop: float = 0.05) -> float | None:
    """Durability point: first km where 10-min rolling efficiency (GAP/HR) stays > `drop`
    below its early-run baseline (minutes 10-30) for 5 minutes. None if it never happens."""
    if len(s) < 4500:
        return None
    ef = (s["gap_mps"] / s["hr"]).where((s["gap_mps"] > 1.8) & s["hr"].between(80, 220))
    roll = ef.rolling(600, min_periods=450).mean()
    base = ef.iloc[warmup:base_end].mean()
    if not np.isfinite(base):
        return None
    below = (roll < base * (1 - drop)).iloc[base_end:]
    sustained = below.rolling(300, min_periods=300).sum() >= 300
    if not sustained.any():
        return None
    t = int(sustained.idxmax()) - 300
    d = s["distance_m"].iloc[t] if t < len(s) else None
    return float(d) / 1000 if d is not None and np.isfinite(d) else None
