"""DFA-alpha1 from beat-to-beat (R-R) intervals, and HRV-based thresholds.

Method (Gronwald, Rogers et al. 2019-2021):
- 2-minute rolling windows every 5 s, artifact-corrected R-R series.
- Short-term scaling exponent alpha1 over box sizes 4-16 beats.
- HRVT1 (~LT1/VT1) where alpha1 = 0.75, HRVT2 (~LT2/VT2) where alpha1 = 0.50,
  found by regressing alpha1 on HR (and on GAP speed) across recent windows.
Requires "Log HRV" enabled on the watch with a chest strap; wrist data is not usable.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

WINDOW_S = 120
STEP_S = 5
BOXES = np.arange(4, 17)


def clean_rr(rr_ms: np.ndarray, tol: float = 0.2) -> tuple[np.ndarray, float]:
    """Replace beats deviating > tol from the local median (11 beats) by that median.

    Returns cleaned series and the artifact fraction. Windows above ~5% artifacts
    should be discarded: alpha1 is very sensitive to them.
    """
    rr = rr_ms.astype(float)
    med = pd.Series(rr).rolling(11, center=True, min_periods=3).median().to_numpy()
    bad = (np.abs(rr - med) > tol * med) | (rr < 250) | (rr > 2000)
    out = np.where(bad, med, rr)
    return out, float(bad.mean()) if len(rr) else 1.0


def alpha1(rr: np.ndarray) -> float | None:
    if len(rr) < 4 * BOXES[-1]:
        return None
    y = np.cumsum(rr - rr.mean())
    F = []
    for n in BOXES:
        k = len(y) // n
        seg = y[: k * n].reshape(k, n)
        x = np.arange(n)
        # least-squares linear detrend of every box at once
        xm = x.mean()
        slope = ((seg - seg.mean(1, keepdims=True)) * (x - xm)).sum(1) / ((x - xm) ** 2).sum()
        fit = seg.mean(1, keepdims=True) + slope[:, None] * (x - xm)
        F.append(np.sqrt(((seg - fit) ** 2).mean()))
    F = np.array(F)
    if (F <= 0).any():
        return None
    return float(np.polyfit(np.log(BOXES), np.log(F), 1)[0])


def windows(rr_ms: np.ndarray, samples: pd.DataFrame | None = None) -> list[dict]:
    """alpha1 per 2-min window; joins mean HR / GAP speed from 1 Hz samples when given.

    R-R times are reconstructed by cumulative sum from the start of the recording.
    """
    rr, _ = clean_rr(rr_ms)
    t = np.cumsum(rr) / 1000.0
    raw_bad = np.abs(rr_ms - rr) > 1e-6
    out = []
    start = 0.0
    while start + WINDOW_S <= t[-1]:
        m = (t > start) & (t <= start + WINDOW_S)
        art = float(raw_bad[m].mean()) if m.any() else 1.0
        if m.sum() > 100 and art <= 0.05:
            a = alpha1(rr[m])
            if a is not None:
                row = {"t_mid_s": start + WINDOW_S / 2, "alpha1": a, "artifacts": art, "hr_rr": 60000 / rr[m].mean()}
                if samples is not None:
                    s = samples[(samples["t_s"] > start) & (samples["t_s"] <= start + WINDOW_S)]
                    row["hr"] = float(s["hr"].mean()) if len(s) and s["hr"].notna().any() else row["hr_rr"]
                    row["gap_mps"] = float(s["gap_mps"].mean()) if len(s) and s["gap_mps"].notna().any() else None
                out.append(row)
        start += STEP_S
    return out


def thresholds(w: pd.DataFrame, x: str = "hr") -> dict | None:
    """Fit alpha1 ~ x over windows in the informative range and solve for 0.75 / 0.50."""
    d = w.dropna(subset=[x, "alpha1"])
    d = d[d["alpha1"].between(0.3, 1.3)]
    if len(d) < 60 or d[x].std() == 0:
        return None
    # A threshold is only identifiable when the data span it: runs must cover easy AND hard
    # intensities (alpha1 well above 0.75 and near/below 0.5), otherwise the fit just extrapolates.
    if (d["alpha1"] > 0.9).mean() < 0.08 or (d["alpha1"] < 0.6).mean() < 0.08 or (d[x].quantile(0.95) - d[x].quantile(0.05)) < (20 if x == "hr" else 0.6):
        return None
    b, a = np.polyfit(d[x], d["alpha1"], 1)
    if b >= 0:
        return None
    res = {"n": len(d), "slope": float(b), "t1": float((0.75 - a) / b), "t2": float((0.50 - a) / b)}
    lo_x, hi_x = d[x].min(), d[x].max()
    res["t1_in_range"] = bool(lo_x <= res["t1"] <= hi_x)
    res["t2_in_range"] = bool(lo_x <= res["t2"] <= hi_x)
    return res
