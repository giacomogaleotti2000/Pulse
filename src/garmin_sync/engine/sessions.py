"""Workout type recognition: what kind of session a run was, from its own data.

Every run is described by its *structure* (work bouts and recoveries) and its *intensity relative
to the athlete* (critical speed and LT1 as of that date), then matched to a session type that
coaches and the literature use. Nothing is tuned to one athlete: a 4:00/km rep is "VO2" for one
runner and "threshold" for another, depending on their own CS.

1. Structure (cached per activity, absolute units, see `structure`):
   - Garmin structured workouts: laps marked warm-up / active / recovery / rest. Consecutive
     active laps are one repetition (auto-lap splits a 3000 m rep into three 1 km laps).
   - Otherwise from the 1 Hz grade-adjusted speed (GAP, Minetti 2002): 15-s smoothing, then Otsu's
     threshold (Otsu 1979) splits moving time into a fast and a slow level, *per run*. The run is
     structured only when the two levels differ by >= 10% (LEVEL_RATIO): an easy run's natural
     fluctuation (a few %) never makes "intervals". Bouts are contiguous fast stretches (hysteresis,
     >= 20 s, dips under 8 s merged).
   - Strides: 8-45 s surges at >= 1.2x the run's median speed.
2. Intensity: each bout's GAP as a fraction of CS, with the domain boundaries of Pulse zones
   (ZONES in models.py: 0.75 / LT1 or 0.85 / 0.93 / 1.02 CS). CS is the heavy/severe boundary
   (Poole et al. 2016; Jones et al. 2019), so reps above it are VO2max work, reps around it
   threshold work (Seiler 2010; Esteve-Lanao 2007 three-zone model).
3. Type (first match wins): race / test (events.py), manual override, continuous quality block,
   repetition set, short reps, strides, progression, long run, recovery, steady, easy.

Long run: >= 1.5x the athlete's median run of the previous 6 weeks, at least 60 min (always long from
2.5 h; 90 min until 4 runs are known). A Pulse assumption: the long run is relative to the athlete's own volume.

Overrides: data/profiles/<slug>/overrides.json {"workouts": {"<activity_id>": "<type>"}}.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import date, timedelta

import numpy as np
import pandas as pd

from ..paths import DATA
from . import features as F

STRUCT_VERSION = 2
LEVEL_RATIO = 1.10      # fast level / slow level needed to call a run structured
MIN_BOUT_S = 20
MERGE_S = 8
JOIN_S = 40           # blocks >= 2 min separated by < 40 s are one block
WORK_MIN = 0.82         # a bout slower than 82% of CS is just faster easy running, not work
LONG_DEFAULT_S = 90 * 60   # until 4 runs in the previous 6 weeks are known
LONG_REL = 1.5             # long = 1.5x the athlete's median run of the previous 6 weeks...
LONG_FLOOR_S = 60 * 60     # ...but never under an hour
LONG_ALWAYS_S = 150 * 60   # and 2.5 h is long for anyone
RECOVERY_MAX_S = 55 * 60

TYPES = ["race", "test", "recovery", "easy", "easy_strides", "long", "long_progressive", "long_pace", "progression", "steady",
         "tempo", "threshold_intervals", "vo2_intervals", "short_intervals", "hills", "fartlek", "unknown"]
QUALITY = {"long_pace", "steady", "tempo", "threshold_intervals", "vo2_intervals", "short_intervals", "hills", "fartlek", "race", "test", "progression", "long_progressive"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS run_structure (activity_id INTEGER PRIMARY KEY, date TEXT, version INTEGER, data TEXT);
CREATE TABLE IF NOT EXISTS workout_types (
  activity_id INTEGER PRIMARY KEY, date TEXT, type TEXT, confidence REAL, source TEXT, summary_en TEXT, summary_it TEXT, detail TEXT
);
"""


def overrides() -> dict:
    try:
        return json.loads((DATA / "overrides.json").read_text()).get("workouts", {})
    except Exception:
        return {}


# ---------------------------------------------------------------- structure (CS-free, cached)

def otsu(x: np.ndarray, bins: int = 80) -> float:
    """Threshold that maximises the between-class variance of x (Otsu 1979)."""
    h, e = np.histogram(x, bins=bins)
    c = (e[:-1] + e[1:]) / 2
    w0 = np.cumsum(h)
    w1 = w0[-1] - w0
    m0 = np.cumsum(h * c) / np.maximum(w0, 1)
    m1 = (np.sum(h * c) - np.cumsum(h * c)) / np.maximum(w1, 1)
    var = w0 * w1 * (m0 - m1) ** 2
    return float(c[int(np.argmax(var))])


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """[start, end) index pairs of True stretches."""
    d = np.diff(np.concatenate([[0], mask.astype(int), [0]]))
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))


def _bout(s: pd.DataFrame, a: int, b: int, src: str) -> dict:
    w = s.iloc[a:b]
    g = w["gap_mps"].where(w["speed_mps"] > 0.5)
    hr = w["hr"].iloc[(b - a) // 2:]
    dist = w["distance_m"].dropna()
    return {"t0": int(a), "dur": int(b - a), "gap": float(g.mean()) if g.notna().any() else None,
            "speed": float(w["speed_mps"].mean()) if w["speed_mps"].notna().any() else None,
            "dist": float(dist.iloc[-1] - dist.iloc[0]) if len(dist) > 1 else None,
            "hr": float(hr.mean()) if hr.notna().any() else None, "hr_max": float(w["hr"].max()) if w["hr"].notna().any() else None,
            "grade": float(w["grade"].mean()), "src": src}


def _lap_bouts(s: pd.DataFrame, laps: pd.DataFrame, t0: pd.Timestamp | None) -> list[dict] | None:
    """Repetitions from a Garmin structured workout (laps with intensity active/recovery)."""
    if laps is None or laps.empty or t0 is None or "intensity" not in laps:
        return None
    it = laps["intensity"].fillna("")
    if not it.isin(["recovery", "rest"]).any() or not it.isin(["active", "interval"]).any():
        return None
    st0 = pd.to_datetime(laps.iloc[0]["start_time"], utc=True, errors="coerce")
    if pd.isna(st0) or abs((st0 - t0).total_seconds()) > 60:
        return None  # laps and samples not on the same clock: do not trust the alignment
    groups, cur = [], None
    for l in laps.itertuples():
        st = pd.to_datetime(l.start_time, utc=True, errors="coerce")
        if pd.isna(st):
            return None
        a = int((st - t0).total_seconds())
        b = a + (0 if pd.isna(l.duration_s) else int(l.duration_s))
        if l.intensity in ("active", "interval"):
            cur = [cur[0], b] if cur else [a, b]
        else:
            if cur:
                groups.append(cur)
            cur = None
    if cur and not (laps.iloc[-1]["intensity"] in ("active", "interval") and len(groups) == 0):
        groups.append(cur)
    out = [_bout(s, max(0, a), min(len(s), b), "laps") for a, b in groups if b - a >= MIN_BOUT_S and a < len(s)]
    return out if len(out) >= 1 else None


def structure(s: pd.DataFrame, laps: pd.DataFrame | None = None, t0: pd.Timestamp | None = None) -> dict | None:
    """Work bouts, strides, pacing shape and an intensity profile of one prepared run (absolute units)."""
    spd = s["speed_mps"]
    gap = s["gap_mps"].where(spd > 0.5)
    moving = (gap > 1.0).to_numpy()
    if moving.sum() < 300:
        return None
    g0 = gap.where(moving, 0.0).fillna(0.0)
    # smoothing over moving samples only: a traffic-light stop must not look like a recovery jog
    smm = gap.where(moving).rolling(15, center=True, min_periods=5).mean()
    sm = smm.fillna(0.0).to_numpy()
    v = smm[moving].dropna().to_numpy()
    th = otsu(v)
    hi, lo = float(v[v >= th].mean()), float(v[v < th].mean()) if (v < th).any() else float(v.mean())
    ratio = hi / lo if lo > 0 else 1.0
    bouts: list[dict] = []
    src = "stream"
    lb = _lap_bouts(s, laps, t0)
    if lb:
        bouts, src = lb, "laps"
    elif ratio >= LEVEL_RATIO:
        exit_th = th - 0.25 * (th - lo)
        state, work = False, np.zeros(len(sm), bool)
        for i, x in enumerate(sm):
            state = x >= th if not state else x >= exit_th
            work[i] = state
        segs = _runs(work)
        merged: list[list[int]] = []
        for a, b in segs:
            if merged and a - merged[-1][1] < MERGE_S:
                merged[-1][1] = b
            else:
                merged.append([a, b])
        merged = [m for m in merged if m[1] - m[0] >= MIN_BOUT_S]
        # a long block broken by a short stop or a turn is still one block
        joined: list[list[int]] = []
        for a, b in merged:
            if joined and a - joined[-1][1] < JOIN_S and b - a >= 120 and joined[-1][1] - joined[-1][0] >= 120:
                joined[-1][1] = b
            else:
                joined.append([a, b])
        bouts = [_bout(s, a, b, "stream") for a, b in joined]
    # recoveries after each bout (until the next one)
    for i, b in enumerate(bouts):
        if i + 1 < len(bouts):
            a, e = b["t0"] + b["dur"], bouts[i + 1]["t0"]
            w = g0.iloc[a:e]
            b["rec_dur"], b["rec_gap"] = int(max(0, e - a)), float(w.mean()) if len(w) else None
    # strides: short surges well above the run's typical speed
    med = float(np.median(gap[moving]))
    sm5 = g0.rolling(5, center=True, min_periods=1).mean().to_numpy()
    strides = [float(np.mean(sm5[a:b])) for a, b in _runs(sm5 >= 1.2 * med) if 8 <= b - a <= 45]
    # pacing shape over moving time (after a 10-min warm-up)
    mv = gap[moving].to_numpy()
    body = mv[600:] if len(mv) > 1800 else mv
    q = len(body) // 4
    shape = {"first_half": float(np.mean(body[: 2 * q])) if q else None, "last_quarter": float(np.mean(body[3 * q:])) if q else None}
    # intensity profile for the calendar: mean GAP per time bucket (stops count as 0)
    n = len(g0)
    step = max(15, int(np.ceil(n / 90)))
    prof = [round(float(g0.iloc[i:i + step].mean()), 2) for i in range(0, n, step)]
    return {"moving_s": int(moving.sum()), "gap": float(mv.mean()), "median_gap": med, "otsu": th, "hi": hi, "lo": lo, "ratio": ratio,
            "src": src, "bouts": bouts, "strides": strides, "shape": shape, "profile": prof, "profile_step": step,
            "grade_abs": float(s["grade"].abs().mean())}


def compute_structures(con: sqlite3.Connection, force: bool = False) -> int:
    con.executescript(SCHEMA)
    runs = pd.read_sql(f"SELECT activity_id, date FROM activities WHERE has_fit=1 AND type IN ({','.join('?' * len(F.RUN_TYPES))})",
                       con, params=F.RUN_TYPES)
    # cached per version; a run whose laps arrived after its structure was computed is redone
    done = set() if force else {r[0] for r in con.execute(
        """SELECT activity_id FROM run_structure s WHERE version=? AND (json_extract(data, '$.n_laps') IS NULL
           OR json_extract(data, '$.n_laps') = (SELECT count(*) FROM laps l WHERE l.activity_id = s.activity_id))""", (STRUCT_VERSION,))}
    todo = runs[~runs["activity_id"].isin(done)]
    for r in todo.itertuples():
        raw = pd.read_sql("SELECT * FROM samples WHERE activity_id=?", con, params=(r.activity_id,))
        data = None
        if len(raw) >= 300 and raw["speed_mps"].notna().sum() >= 300:
            ts = pd.to_datetime(raw["timestamp"], utc=True, errors="coerce")
            t0 = (ts - pd.to_timedelta(raw["t_s"], unit="s")).dropna()
            laps = pd.read_sql("SELECT * FROM laps WHERE activity_id=? ORDER BY lap_index", con, params=(r.activity_id,))
            data = structure(F.prepare(raw), laps, t0.iloc[0] if len(t0) else None)
            if data:
                data["n_laps"] = len(laps)
        con.execute("INSERT OR REPLACE INTO run_structure VALUES (?,?,?,?)", (r.activity_id, r.date, STRUCT_VERSION, json.dumps(_clean(data), allow_nan=False)))
    con.commit()
    return len(todo)


# ---------------------------------------------------------------- classification (cheap, per date)

def _as_of(hist: pd.DataFrame, d: str) -> float | None:
    """Latest value on or before d; before the first estimate, the first one (labels need a scale)."""
    hist = hist.dropna(subset=["value"])
    if hist.empty:
        return None
    b = hist[hist["date"] <= d]
    return float((b if len(b) else hist).iloc[-1 if len(b) else 0]["value"])


def _fit_as_of(hist: pd.DataFrame, d: str) -> dict | None:
    if hist.empty:
        return None
    b = hist[hist["date"] <= d]
    try:
        return json.loads((b if len(b) else hist).iloc[-1 if len(b) else 0]["detail"])
    except Exception:
        return None


def _pace(mps: float | None) -> str:
    if not mps or mps <= 0:
        return "–"
    s = int(round(1000 / mps))
    return f"{s // 60}:{s % 60:02d}"


def _dur(s: float) -> str:
    s = int(round(s))
    return f"{s // 3600}:{(s % 3600) // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def _reps_label(reps: list[dict]) -> str:
    """'5 × 1000 m' when the reps share a distance, '6 × 4:00' when they share a duration, else a range."""
    n = len(reps)
    d = np.array([r["dist"] or 0 for r in reps], float)
    t = np.array([r["dur"] for r in reps], float)
    if d.min() > 0 and d.std() / d.mean() < 0.06:
        m = d.mean()
        r100 = round(m / 100) * 100
        unit = f"{r100:.0f} m" if r100 <= 3000 else f"{m / 1000:.1f} km".replace(".0 km", " km")
        return f"{n} × {unit}"
    if t.std() / t.mean() < 0.12:
        return f"{n} × {_dur(round(t.mean() / 15) * 15)}"
    return f"{n} × {_dur(t.min())}–{_dur(t.max())}"


def _bounds(cs: float, lt1: float | None) -> list[float]:
    """Zone boundaries as fractions of CS (same as models.zones: LT1 replaces 0.85 when plausible)."""
    z2 = lt1 / cs if lt1 and 0.75 <= lt1 / cs <= 0.90 else 0.85
    return [0.75, z2, 0.93, 1.02]


def _conf(x: float, edges: list[float], scale: float = 0.03) -> float:
    """0.55-0.95: how far an intensity lies from the nearest boundary that would change the type."""
    m = min([abs(x - e) for e in edges] or [scale])
    return round(0.55 + 0.4 * min(1.0, m / scale), 2)


def classify(st: dict | None, a: dict, cs: float | None, lt1: float | None, long_s: float, event: str | None,
             hr_fit: dict | None = None) -> dict:
    """Session type for one run. `a`: activity summary (moving_s, distance_m, avg_hr)."""
    a = {k: (None if isinstance(v, float) and np.isnan(v) else v) for k, v in a.items()}
    T = float((st or {}).get("moving_s") or a.get("moving_s") or 0)
    dist = a.get("distance_m") or 0
    out = {"type": "unknown", "confidence": 0.3, "en": "", "it": "", "facts": {}}
    is_long = T >= long_s
    if event in ("race", "test"):
        out.update(type=event, confidence=0.95, en=f"{dist / 1000:.1f} km in {_dur(a.get('elapsed_s') or T)}",
                   it=f"{dist / 1000:.1f} km in {_dur(a.get('elapsed_s') or T)}")
        return out
    if not st or not cs:
        # no stream or no CS yet: only duration is known
        out.update(type="long" if is_long else "unknown", confidence=0.4 if is_long else 0.2)
        return out
    I = lambda v: (v or 0) / cs
    bnd = _bounds(cs, lt1)
    avg_i = I(st["gap"])
    work_min = min(WORK_MIN, bnd[1])
    bouts = [dict(b) for b in st["bouts"] if b.get("gap") and I(b["gap"]) >= work_min]
    # HR expected at the bottom of the steady domain, from the athlete's own HR-speed fit as of this date:
    # a second opinion for moderate efforts, where wind, GPS or hilly ground can inflate GAP
    hr_z3 = hr_fit["a"] + hr_fit["b"] * bnd[1] * cs if hr_fit and hr_fit.get("a") is not None else None

    def hr_agrees(hr):
        return hr_z3 is None or hr is None or hr >= hr_z3 - 2
    work = sum(b["dur"] for b in bouts)
    out["facts"] = {"avg_i": round(avg_i, 3), "work_s": work, "n_bouts": len(bouts), "ratio": round(st["ratio"], 3), "src": st["src"],
                    "long_s": long_s, "bounds": bnd}
    km = dist / 1000

    def mean_i(bs):
        return sum(I(b["gap"]) * b["dur"] for b in bs) / max(1, sum(b["dur"] for b in bs))

    def set_(typ, conf, en, it):
        out.update(type=typ, confidence=conf, en=en, it=it)
        return out

    def shown(b):  # pace shown to the athlete: real pace (what the watch said); intensity uses GAP
        return b.get("speed") or b["gap"]

    def avg_pace(bs):
        return _pace(sum(shown(b) * b["dur"] for b in bs) / max(1, sum(b["dur"] for b in bs)))

    def blocks_text(bs):
        d = sum(b["dist"] or 0 for b in bs)
        n = len(bs)
        en = f"{km:.1f} km · {d / 1000:.1f} km @ {avg_pace(bs)}" + (f" in {n} blocks" if n > 1 else "")
        it = f"{km:.1f} km · {d / 1000:.1f} km @ {avg_pace(bs)}" + (f" in {n} blocchi" if n > 1 else "")
        return en, it

    # 0. long run with work at steady/marathon pace or faster (blocks of >= 3 min)
    blocks = [b for b in bouts if b["dur"] >= 180 and I(b["gap"]) >= bnd[1]]
    bw = sum(b["dur"] for b in blocks)
    if is_long and bw >= max(15 * 60, 0.15 * T):
        en, it = blocks_text(blocks)
        return set_("long_pace", _conf(mean_i(blocks), [bnd[1]]), en, it)
    # 1. one dominant continuous block (tempo, steady)
    dom = max(bouts, key=lambda b: b["dur"]) if bouts else None
    others = [b for b in bouts if b is not dom and b["dur"] >= 180]
    if dom and not is_long and (dom["dur"] >= 0.5 * T or dom["dur"] >= 20 * 60) and len(others) <= 1:
        di = I(dom["gap"])
        blk = f"{(dom['dist'] or 0) / 1000:.1f} km @ {_pace(shown(dom))}" if dom["dist"] else f"{_dur(dom['dur'])} @ {_pace(shown(dom))}"
        if dom["src"] == "stream" and not hr_agrees(dom.get("hr")):
            dom = None  # pace says quality, heart rate says easy (wind, GPS, terrain)
    if dom and not is_long and (dom["dur"] >= 0.5 * T or dom["dur"] >= 20 * 60) and len(others) <= 1:
        di = I(dom["gap"])
        if di >= bnd[2] and dom["dur"] >= 12 * 60:
            return set_("tempo", _conf(di, [bnd[2]]), blk, blk)
        if di >= bnd[1] and dom["dur"] >= 15 * 60:
            return set_("steady", _conf(di, [bnd[1], bnd[2]]), blk, blk)
    # 2. repetition sets: fast reps clearly separated by slower recoveries
    reps = [b for b in bouts if b["dur"] >= 45 and I(b["gap"]) >= bnd[1]]
    prof, step = st.get("profile") or [], st.get("profile_step") or 1
    for i, r in enumerate(reps):  # recovery = everything between this rep and the next one (not the next raw bout)
        if i + 1 < len(reps):
            a0, e0 = r["t0"] + r["dur"], reps[i + 1]["t0"]
            r["rec_dur"] = int(max(0, e0 - a0))
            seg = prof[a0 // step: max(a0 // step + 1, e0 // step)]
            r["rec_gap"] = float(np.mean(seg)) if seg else None
        else:
            r.pop("rec_dur", None), r.pop("rec_gap", None)
    recg = [b["rec_gap"] for b in reps if b.get("rec_gap") is not None]
    contrast = (np.median(recg) / np.mean([r["gap"] for r in reps])) if recg and reps else 1.0
    if not is_long and (contrast <= 0.92 or st["src"] == "laps") and (len(reps) >= 3 or (len(reps) == 2 and min(r["dur"] for r in reps) >= 6 * 60)):
        mi = mean_i(reps)
        durs = np.array([r["dur"] for r in reps], float)
        cv = float(durs.std() / durs.mean())
        rec = [r["rec_dur"] for r in reps if r.get("rec_dur")]
        lab = _reps_label(reps)
        tail = f" @ {avg_pace(reps)}" + (f" · rec {_dur(np.median(rec))}" if rec else "")
        structured = st["src"] == "laps"
        bonus = 0.05 if structured else 0.0
        out["facts"].update(rep_i=round(mi, 3), rep_cv=round(cv, 2), contrast=round(float(contrast), 3))
        rep_hr = [r["hr"] for r in reps if r.get("hr")]
        if not structured and not hr_agrees(float(np.mean(rep_hr)) if rep_hr else None):
            reps = []  # pace says quality, heart rate says easy: terrain or GPS, not a workout
        elif np.mean([r["grade"] for r in reps]) >= 0.04 and len(reps) >= 3:
            return set_("hills", 0.8, f"{lab} uphill{tail}", f"{lab} in salita{tail}")
    if reps and not is_long and (contrast <= 0.92 or st["src"] == "laps") and (len(reps) >= 3 or (len(reps) == 2 and min(r["dur"] for r in reps) >= 6 * 60)):
        if cv > 0.5 and len(reps) >= 4 and not structured:
            return set_("fartlek", 0.65, f"{len(reps)} surges, {_dur(durs.sum())} fast @ {avg_pace(reps)}",
                        f"{len(reps)} variazioni, {_dur(durs.sum())} veloci @ {avg_pace(reps)}")
        if mi >= bnd[3] + 0.01:
            typ = "short_intervals" if np.median(durs) <= 100 else "vo2_intervals"
            return set_(typ, min(0.95, _conf(mi, [bnd[3] + 0.01]) + bonus), lab + tail, lab + tail)
        if mi >= bnd[2]:
            return set_("threshold_intervals", min(0.95, _conf(mi, [bnd[2], bnd[3] + 0.01]) + bonus), lab + tail, lab + tail)
        if np.median(durs) >= 180 or structured:
            return set_("steady", min(0.95, _conf(mi, [bnd[1], bnd[2]]) + bonus), lab + tail, lab + tail)
    # 3. many short reps (30/30, 200 m) above CS
    short = [b for b in bouts if 20 <= b["dur"] < 45 and I(b["gap"]) >= bnd[3]]
    if len(short) >= 6:
        lab = f"{_reps_label(short)} @ {avg_pace(short)}"
        return set_("short_intervals", 0.75, lab, lab)
    strides = [x for x in st["strides"] if I(x) >= 0.98]
    # 4. progression
    sh = st["shape"]
    prog = sh.get("first_half") and sh.get("last_quarter") and sh["last_quarter"] >= 1.06 * sh["first_half"] and I(sh["last_quarter"]) >= bnd[1]
    if prog:
        txt = f"{km:.1f} km, {_pace(sh['first_half'])} → {_pace(sh['last_quarter'])}"
        return set_("long_progressive" if is_long else "progression", 0.75, txt, txt)
    # 5. long run
    base = f"{km:.1f} km @ {_pace(st['gap'])}"
    if is_long:
        return set_("long", _conf(T, [long_s], scale=600), base, base)
    # 6. strides on an easy run
    if len(strides) >= 3 and avg_i < bnd[1]:
        return set_("easy_strides", 0.8, f"{base} + {len(strides)} strides", f"{base} + {len(strides)} allunghi")
    # 7. intensity of the whole run
    if avg_i < bnd[0] and T <= RECOVERY_MAX_S:
        return set_("recovery", _conf(avg_i, [bnd[0]]), base, base)
    # whole run in the steady domain by pace; heart rate must agree (above the athlete's LT1 HR), since
    # wind, a GPS error or a downhill route can raise GAP without raising the effort
    hr_ok = hr_agrees(a.get("avg_hr"))
    if avg_i >= bnd[1] and T >= 20 * 60 and hr_ok:
        return set_("steady", _conf(avg_i, [bnd[1], bnd[2]]), base, base)
    return set_("easy", _conf(avg_i, [bnd[0], bnd[1]] if T <= RECOVERY_MAX_S else [bnd[1]]), base, base)


def _clean(x):
    """JSON-safe copy: NaN/inf -> None, numpy scalars -> Python."""
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_clean(v) for v in x]
    if isinstance(x, (np.floating, float)):
        return float(x) if np.isfinite(x) else None
    if isinstance(x, np.integer):
        return int(x)
    return x


def zone_seconds(con: sqlite3.Connection) -> dict:
    """GAP histogram per activity (run_hist, 0.05 m/s bins) -> {activity_id: (bins, seconds)}."""
    h = pd.read_sql("SELECT activity_id, bin, seconds FROM run_hist WHERE kind='gap'", con)
    return {k: (g["bin"].to_numpy() * 0.05 + 0.025, g["seconds"].to_numpy()) for k, g in h.groupby("activity_id")}


def compute(con: sqlite3.Connection, ev: pd.DataFrame | None = None) -> int:
    """Classify every run (structures cached; types recomputed each run as CS/LT1 evolve)."""
    compute_structures(con)
    acts = pd.read_sql(f"""SELECT activity_id, date, moving_s, elapsed_s, distance_m, avg_hr FROM activities
                           WHERE type IN ({','.join('?' * len(F.RUN_TYPES))}) ORDER BY date""", con, params=F.RUN_TYPES)
    st = {r[0]: json.loads(r[1]) if r[1] else None for r in con.execute("SELECT activity_id, data FROM run_structure")}
    est = pd.read_sql("SELECT date, metric, value, detail FROM estimates WHERE metric IN ('cs_mps','lt1_mps','hr_speed_slope') ORDER BY date", con)
    cs_h, lt1_h, fit_h = (est[est["metric"] == m] for m in ("cs_mps", "lt1_mps", "hr_speed_slope"))
    if ev is None:
        try:
            ev = pd.read_sql("SELECT activity_id, kind FROM events", con)
        except Exception:
            ev = pd.DataFrame(columns=["activity_id", "kind"])
    kinds = dict(zip(ev["activity_id"], ev["kind"])) if len(ev) else {}
    ov = overrides()
    zs = zone_seconds(con)
    acts["d"] = pd.to_datetime(acts["date"])
    rows = []
    for a in acts.itertuples():
        prev = acts[(acts["d"] < a.d) & (acts["d"] >= a.d - pd.Timedelta(days=42))]["moving_s"].dropna()
        long_s = min(LONG_ALWAYS_S, max(LONG_FLOOR_S, LONG_REL * float(prev.median()))) if len(prev) >= 4 else LONG_DEFAULT_S
        cs, lt1 = _as_of(cs_h, a.date), _as_of(lt1_h, a.date)
        s = st.get(a.activity_id)
        r = classify(s, a._asdict(), cs, lt1, long_s, kinds.get(a.activity_id), _fit_as_of(fit_h, a.date))
        src = "auto"
        o = ov.get(str(a.activity_id))
        if o in TYPES:
            r["type"], r["confidence"], src = o, 1.0, "manual"
        det = {"facts": r["facts"], "cs": cs, "lt1": lt1}
        if cs:
            bnd = _bounds(cs, lt1)
            det["bounds"] = bnd
            if a.activity_id in zs:
                v, sec = zs[a.activity_id]
                edges = [0] + [b * cs for b in bnd] + [99]
                det["zones_s"] = [float(sec[(v >= edges[i]) & (v < edges[i + 1])].sum()) for i in range(5)]
            if s:
                det["profile"] = [round(p / cs, 3) for p in s["profile"]]
                det["profile_step"] = s["profile_step"]
                det["bouts"] = [{"t0": b["t0"], "dur": b["dur"], "i": round(b["gap"] / cs, 3) if b.get("gap") else None,
                                 "pace": _pace(b.get("speed") or b.get("gap")), "dist": b.get("dist"), "hr": b.get("hr")} for b in s["bouts"]][:60]
                det["strides"] = len(s["strides"])
        rows.append((a.activity_id, a.date, r["type"], r["confidence"], src, r["en"], r["it"], json.dumps(_clean(det), allow_nan=False)))
    con.execute("DELETE FROM workout_types")
    con.executemany("INSERT INTO workout_types VALUES (?,?,?,?,?,?,?,?)", rows)
    con.commit()
    return len(rows)
