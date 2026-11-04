"""Trainings: how reliable each estimate is, and personalised workouts that refine or move it.

1. Confidence. Each key estimate gets a 0-100 score, a level (high >= 75, medium >= 50, low)
   and the reasons, derived from the data behind it (band width, effort durations, sample counts,
   model disagreement, data age).
2. Workouts. A library of sessions whose paces and heart rates come from the athlete's own models
   (critical speed, HR-speed fit, drift, predictions). For each one Pulse computes the expected
   duration, distance, load (rTSS), HR per step (with cardiac drift), the form change tomorrow,
   which estimates it refines and how, and how to read the result.
3. Recommendation. Each workout is scored for four goals (accuracy, build, maintain, reduce)
   against today's state (overnight recovery, form, ACWR) and the low-confidence estimates.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import date, timedelta

import numpy as np
import pandas as pd

SCHEMA = """
CREATE TABLE IF NOT EXISTS confidence (
  metric TEXT PRIMARY KEY, score REAL, level TEXT, reasons TEXT, improve TEXT
);
CREATE TABLE IF NOT EXISTS workouts (
  id TEXT PRIMARY KEY, category TEXT, rank_accuracy REAL, rank_build REAL, rank_maintain REAL, rank_reduce REAL, data TEXT
);
CREATE TABLE IF NOT EXISTS training_state (
  key TEXT PRIMARY KEY, value REAL, detail TEXT
);
"""


def B(en: str, it: str) -> dict:
    return {"en": en, "it": it}


def _level(score: float) -> str:
    return "high" if score >= 75 else "medium" if score >= 50 else "low"


def _pace(mps: float | None) -> str:
    if not mps or mps <= 0:
        return "–"
    s = int(round(1000 / mps))
    return f"{s // 60}:{s % 60:02d}"


class Ctx:
    """Everything the workouts need, read from the DB."""

    def __init__(self, con: sqlite3.Connection):
        est = pd.read_sql("SELECT * FROM estimates WHERE date = (SELECT max(date) FROM estimates)", con)
        self.e = {r.metric: r for r in est.itertuples()}
        self.cs = self.v("cs_mps")
        self.dprime = self.v("dprime_m") or 150.0
        fit = self.detail("hr_speed_slope")
        self.a, self.b = (fit.get("a"), fit.get("b")) if fit else (None, None)
        from .run import athlete_max_hr  # same definition as the models (Garmin setting, capped by data)

        self.max_hr = athlete_max_hr(con) or 190.0
        rf = pd.read_sql("SELECT * FROM run_features WHERE date > date('now','-90 day')", con)
        lr = rf[rf["dec_dur_s"] >= 5400]
        dur_h = (lr["dec_dur_s"] / 3600).replace(0, np.nan)
        self.drift_per_h = float((lr["hr_drift_pct"].clip(0, 15) / dur_h).median()) if len(lr) >= 2 else 2.5
        self.long_runs_60 = int((pd.to_datetime(rf["date"]) > pd.Timestamp.today() - pd.Timedelta(days=60)).where(rf["dur_s"] >= 4500, False).sum())
        try:
            self.body = pd.read_sql("SELECT * FROM body_daily ORDER BY date DESC LIMIT 1", con).iloc[0].to_dict()
        except Exception:
            self.body = {}
        try:
            self.load = pd.read_sql("SELECT * FROM load_daily ORDER BY date DESC LIMIT 1", con).iloc[0].to_dict()
        except Exception:
            self.load = {}
        self.nights_60 = int(pd.read_sql("SELECT count(*) n FROM daily WHERE date > date('now','-60 day') AND hrv_last_night IS NOT NULL", con)["n"][0])
        self.has_rr = bool(pd.read_sql("SELECT count(*) n FROM dfa_windows WHERE date > date('now','-30 day')", con)["n"][0]) if \
            con.execute("SELECT name FROM sqlite_master WHERE name='dfa_windows'").fetchone() else False
        self.today = date.today()
        try:
            self.backtest = pd.read_sql("SELECT * FROM backtest ORDER BY date", con)
        except Exception:
            self.backtest = pd.DataFrame(columns=["date", "dist_key", "err_pct"])
        try:
            self.events = pd.read_sql("SELECT * FROM events ORDER BY date", con)
        except Exception:
            self.events = pd.DataFrame(columns=["date", "kind", "dist_key"])

    def v(self, m: str) -> float | None:
        r = self.e.get(m)
        return None if r is None or pd.isna(r.value) else float(r.value)

    def lohi(self, m: str):
        r = self.e.get(m)
        return (None, None) if r is None else (None if pd.isna(r.lo) else float(r.lo), None if pd.isna(r.hi) else float(r.hi))

    def detail(self, m: str) -> dict:
        r = self.e.get(m)
        try:
            return json.loads(r.detail) if r is not None and r.detail else {}
        except Exception:
            return {}

    def hr_at(self, v: float) -> float | None:
        return None if self.a is None else self.a + self.b * v

    def v_at_hr(self, hr: float) -> float | None:
        return None if self.a is None or not self.b else (hr - self.a) / self.b


# ---------------------------------------------------------------- confidence

def confidence(c: Ctx) -> dict[str, dict]:
    out: dict[str, dict] = {}
    # critical speed
    csd = c.detail("cs_mps")
    env = csd.get("envelope", [])
    longest = max((e["duration_s"] for e in env), default=0)
    lo, hi = c.lohi("cs_mps")
    half_s = abs(1000 / lo - 1000 / hi) / 2 if lo and hi else 10
    src = csd.get("source", "fit")
    newest = max((e["date"] for e in env), default=None) or (csd.get("race") or {}).get("date") or c.today.isoformat()
    age = (c.today - date.fromisoformat(newest)).days
    s, why = 100.0, []
    if longest < 900 and src != "races":
        s -= 25 if longest >= 600 else 40
        why.append(B(f"longest all-out effort is {longest // 60} min (ideal: 15–20 min)", f"lo sforzo a tutta più lungo è di {longest // 60} min (ideale: 15–20 min)"))
    if half_s > 2:
        s -= min(30, (half_s - 2) * 6)
        why.append(B(f"95% band ±{half_s:.0f} s/km", f"banda al 95% ±{half_s:.0f} s/km"))
    if age > 45:
        s -= 15
        why.append(B(f"newest maximal effort is {age} days old", f"lo sforzo massimale più recente ha {age} giorni"))
    if src == "races":
        s = min(s, 35)
        why.insert(0, B("no plausible maximal-effort fit: CS comes from your best recent race (conservative)",
                        "nessun calcolo plausibile dagli sforzi massimali: la CS viene dalla tua gara recente migliore (prudente)"))
    elif src == "fit capped by races":
        s -= 20
        why.insert(0, B("training efforts suggest a higher CS than your races support: capped", "gli allenamenti suggeriscono una CS più alta di quanto dicano le gare: limitata"))
    elif src == "raised by training effort":
        s -= 15
        why.insert(0, B("a recent training effort is faster than the maximal-effort fit allows: CS raised to contain it (a floor: the true value may be higher)",
                        "un allenamento recente è più veloce di quanto consenta il calcolo dagli sforzi massimali: CS alzata per contenerlo (è un minimo: il valore vero può essere più alto)"))
    if len(env) < 5 and src != "races":
        s -= 10
        why.append(B(f"only {len(env)} durations with a maximal effort", f"solo {len(env)} durate con uno sforzo massimale"))
    out["cs"] = {"score": max(5, s), "reasons": why or [B("recent maximal efforts across 3–20 min, narrow band", "sforzi massimali recenti tra 3 e 20 min, banda stretta")], "improve": ["cs_test", "tt20", "race10k"]}

    # LT2 HR
    n = int(c.e["lt2_hr"].n) if "lt2_hr" in c.e and not pd.isna(c.e["lt2_hr"].n) else 0
    lo, hi = c.lohi("lt2_hr")
    w = (hi - lo) if lo and hi else 10
    s = min(out["cs"]["score"] + 10, 100 - max(0, w - 4) * 6 - max(0, 15 - n) * 2)
    out["lt2_hr"] = {"score": max(5, s), "reasons": [B(f"{n} steady segments near CS", f"{n} segmenti costanti vicino alla CS"), B(f"band {w:.0f} bpm", f"banda {w:.0f} bpm"), B("inherits critical-speed confidence", "eredita l'affidabilità della velocità critica")],
                     "improve": ["tt20", "cruise", "cs_test"]}

    # LT1
    lt1 = c.e.get("lt1_hr")
    method = str(lt1.method) if lt1 is not None else ""
    if c.v("hrvt1_hr"):
        s, why = 85, [B("measured with DFA-α1 from beat-to-beat data", "misurata con DFA-α1 dai dati battito-battito")]
    elif lt1 is None:
        s, why = 10, [B("not identified", "non identificata")]
    elif "lower bound" in method or "low confidence" in method:
        s, why = 25, [B("the drift test gives only a bound: no steady long run decoupled more than 5% near the threshold",
                        "il test di deriva dà solo un limite: nessun lungo costante ha superato il 5% di decoupling vicino alla soglia"),
                      B("no beat-to-beat HRV data (Log HRV off)", "nessun dato HRV battito-battito (Registra HRV spento)")]
    else:
        s, why = 65, [B("from decoupling of steady long runs", "dal decoupling dei lunghi costanti")]
    out["lt1"] = {"score": s, "reasons": why, "improve": ["dfa_ramp", "aet_drift"]}

    # HRV thresholds
    out["hrvt"] = ({"score": 80, "reasons": [B("DFA-α1 windows in the last 30 days", "finestre DFA-α1 negli ultimi 30 giorni")], "improve": ["dfa_ramp"]} if c.has_rr else
                   {"score": 0, "reasons": [B("no beat-to-beat data: enable Log HRV on the watch with the chest strap", "nessun dato battito-battito: attiva Registra HRV sull'orologio con la fascia")], "improve": ["dfa_ramp"]})

    # predictions: real error on past races (honest backtest), else agreement between the models
    bt = c.backtest.dropna(subset=["err_pct"]) if len(c.backtest) else c.backtest
    pdet = c.detail("pred_marathon_s")
    if len(bt) >= 2:
        mae = float(bt["err_pct"].abs().median())
        s = 100 - max(0, mae - 2) * 8 - max(0, 3 - len(bt)) * 10
        why = [B(f"median error {mae:.1f}% on {len(bt)} past races", f"errore mediano {mae:.1f}% su {len(bt)} gare passate")]
    else:
        gaps_ = []
        for k in ("half", "marathon"):
            a, b = c.v(f"pred_cs_{k}_s"), c.v(f"pred_hr_{k}_s")
            if a and b:
                gaps_.append(abs(a - b) / ((a + b) / 2) * 100)
        gap = max(gaps_) if gaps_ else 15
        s = min(60, 100 - max(0, gap - 2) * 6)
        why = [B(f"no past races to check against; models differ by {gap:.0f}%", f"nessuna gara passata per verificarle; i modelli differiscono del {gap:.0f}%")]
    if pdet.get("conservative"):
        why.append(B(f"marathon shifted {pdet['conservative'] * 100:.0f}% towards the slow end until more evidence arrives",
                     f"maratona spostata del {pdet['conservative'] * 100:.0f}% verso il lato lento finché non arrivano più dati"))
    if any(e.get("excluded") for e in pdet.get("estimators", [])):
        s -= 10
        why.append(B("one model gave a physiologically impossible time and was left out", "un modello dava un tempo fisiologicamente impossibile ed è stato escluso"))
    s = min(s, out["cs"]["score"] + 15)
    out["predictions"] = {"score": max(5, s), "reasons": why, "improve": ["race10k", "tt20", "mp_long"]}

    # durability
    n = c.long_runs_60
    out["durability"] = {"score": 85 if n >= 4 else 60 if n >= 2 else 25, "reasons": [B(f"{n} steady long runs (≥ 75 min) in the last 60 days", f"{n} lunghi costanti (≥ 75 min) negli ultimi 60 giorni")],
                         "improve": ["durability_run", "mp_long"]}

    # zones
    out["zones"] = {"score": min(out["cs"]["score"], 90), "reasons": [B("anchored to critical speed", "ancorate alla velocità critica"), B("LT1 boundary from CS fractions", "confine LT1 da frazioni della CS")
                    if out["lt1"]["score"] < 50 else B("LT1 boundary measured", "confine LT1 misurato")], "improve": ["cs_test", "dfa_ramp"]}

    # recovery baselines
    nn = c.nights_60
    out["recovery"] = {"score": 85 if nn >= 45 else 60 if nn >= 21 else 25, "reasons": [B(f"{nn} nights with HRV in the last 60 days", f"{nn} notti con HRV negli ultimi 60 giorni")], "improve": []}
    for v in out.values():
        v["score"] = float(round(v["score"]))
        v["level"] = _level(v["score"])
    return out


# ---------------------------------------------------------------- workouts

def _step(label, kind: str, dur_s: float, v_lo: float | None, v_hi: float | None, note="", hr_cap: float | None = None, all_out=False):
    return {"label": label, "kind": kind, "dur_s": dur_s, "v_lo": v_lo, "v_hi": v_hi, "note": note, "hr_cap": hr_cap, "all_out": all_out}


def _rep(n: int, work, rec):
    out = []
    for i in range(n):
        lab = work["label"]
        w = dict(work, label={k: f"{v} {i + 1}/{n}" for k, v in lab.items()} if isinstance(lab, dict) else f"{lab} {i + 1}/{n}")
        out.append(w)
        if i < n - 1 and rec:
            out.append(dict(rec))
    return out


def _evaluate(c: Ctx, steps: list[dict]) -> dict:
    """Expected distance, time, load and HR per step (with cardiac drift over elapsed time)."""
    t = dist = load = 0.0
    prof = []
    for s in steps:
        v = (s["v_lo"] + s["v_hi"]) / 2 if s["v_lo"] and s["v_hi"] else (s["v_lo"] or s["v_hi"] or 2.8)
        hr0 = c.hr_at(v)
        drift = 1 + c.drift_per_h / 100 * (t + s["dur_s"] / 2) / 3600
        if s["all_out"]:
            frac = 0.97 if s["dur_s"] <= 300 else 0.95 if s["dur_s"] <= 900 else 0.93
            hr = c.max_hr * frac
        else:
            hr = hr0 * drift if hr0 else None
        if s["dur_s"] < 60 and not s["all_out"]:
            hr = None  # strides: too short for HR to respond
        if s.get("hr_cap") and hr:
            hr = min(hr, s["hr_cap"])
        d = v * s["dur_s"]
        if c.cs:
            load += (v / c.cs) ** 2 * s["dur_s"] / 3600 * 100
        prof.append({**s, "v": v, "pace_lo": _pace(s["v_lo"]), "pace_hi": _pace(s["v_hi"]), "hr": hr, "t0": t, "dist_m": d})
        t += s["dur_s"]
        dist += d
    ctl, atl = c.load.get("ctl") or 0, c.load.get("atl") or 0
    tsb_tomorrow = (ctl + (load - ctl) / 42) - (atl + (load - atl) / 7)
    return {"steps": prof, "dur_s": t, "dist_m": dist, "load": load, "tsb_tomorrow": tsb_tomorrow}


def library(c: Ctx, conf: dict) -> list[dict]:
    cs = c.cs or 3.6
    d = c.dprime
    W = lambda m: _step(B("Warm-up", "Riscaldamento"), "warmup", m * 60, cs * 0.70, cs * 0.76)
    CD = lambda m: _step(B("Cool-down", "Defaticamento"), "cooldown", m * 60, cs * 0.66, cs * 0.74)
    jog = lambda sec: _step(B("Jog", "Corsa lenta"), "recovery", sec, cs * 0.62, cs * 0.70)
    v12 = cs + d / 720
    v3 = cs + d / 180
    v_phys_12 = c.v_at_hr(0.95 * c.max_hr) or v12
    v_phys_20 = c.v_at_hr(0.93 * c.max_hr) or (cs + d / 1200)
    lt1_hr = c.v("hrvt1_hr") or c.v("lt1_hr")
    lt2 = c.v("lt2_hr") or 0.88 * c.max_hr
    mp = 42195 / c.v("pred_marathon_s") if c.v("pred_marathon_s") else cs * 0.88
    p10 = c.v("pred_10k_s") or 2400
    p10lo, p10hi = c.lohi("pred_10k_s")
    hms = lambda x: f"{int(x // 60)}:{int(x % 60):02d}"
    ctl, atl = c.load.get("ctl") or 0, c.load.get("atl") or 0
    rest_gain = max(0, atl / 7 - ctl / 42)
    out = []

    def add(id_, category, name, purpose, steps, targets, expect, read, cautions, intensity):
        ev = _evaluate(c, steps)
        out.append({"id": id_, "category": category, "name": name, "purpose": purpose, "targets": targets, "expect": expect,
                    "read": read, "cautions": cautions, "intensity": intensity, **ev})

    lo12, hi12 = min(v12, v_phys_12), max(v12, v_phys_12)
    add("cs_test", "calibrate", B("Critical speed test: 3 + 12 min all-out", "Test della velocità critica: 3 + 12 min a tutta"),
        B("The reference field test for critical speed and D′: two maximal efforts of different length.",
          "Il test da campo di riferimento per velocità critica e D′: due sforzi massimali di durata diversa."),
        [W(15), _step(B("Strides", "Allunghi"), "work", 60, cs * 1.05, cs * 1.12, B("4 × 15 s fast, relaxed", "4 × 15 s veloci, sciolti")), jog(180),
         _step(B("3 min all-out", "3 min a tutta"), "work", 180, v3 * 0.98, v3 * 1.04, B("even pace, finish empty", "passo regolare, finisci vuoto"), all_out=True), jog(1800),
         _step(B("12 min all-out", "12 min a tutta"), "work", 720, lo12 * 0.99, hi12 * 1.01, B("start controlled, empty at the end", "parti controllato, vuoto alla fine"), all_out=True), CD(10)],
        ["cs", "lt2_hr", "zones", "predictions"],
        [B(f"12-min pace expected between {_pace(hi12 * 1.01)} and {_pace(lo12 * 0.99)} /km (CS model {_pace(v12)}, HR model {_pace(v_phys_12)}): the result tells which model is right",
           f"Passo dei 12 min atteso tra {_pace(hi12 * 1.01)} e {_pace(lo12 * 0.99)} /km (modello CS {_pace(v12)}, modello FC {_pace(v_phys_12)}): il risultato dice quale modello ha ragione"),
         B("Critical speed confidence → high, band about ±1–2 s/km", "Affidabilità della velocità critica → alta, banda circa ±1–2 s/km"),
         B("Race predictions: the two models should converge within ~3%", "Previsioni gara: i due modelli dovrebbero convergere entro ~3%")],
        [B("Pulse fits CS and D′ directly from the two efforts.", "Pulse calcola CS e D′ direttamente dai due sforzi."),
         B("A 12-min pace faster than the CS model expects means CS was underestimated.", "Un passo dei 12 min più veloce di quanto atteso dal modello CS significa che la CS era sottostimata.")],
        [B("Flat course or track, fresh legs (form above −10, good overnight recovery).", "Percorso piatto o pista, gambe fresche (condizione sopra −10, buon recupero notturno)."),
         B("Not in the last 10 days before a race.", "Non negli ultimi 10 giorni prima di una gara.")], "max")

    add("tt20", "calibrate", B("20-minute time trial", "Prova a tempo di 20 minuti"),
        B("One sustained maximal effort at the duration that anchors critical speed best, plus a direct LT2 heart rate.",
          "Un unico sforzo massimale sostenuto, alla durata che meglio ancora la velocità critica, più una FC a LT2 misurata direttamente."),
        [W(15), _step(B("Strides", "Allunghi"), "work", 60, cs * 1.05, cs * 1.12, B("4 × 15 s", "4 × 15 s")), jog(180),
         _step(B("20 min all-out", "20 min a tutta"), "work", 1200, min(cs + d / 1200, v_phys_20) * 0.99, max(cs + d / 1200, v_phys_20) * 1.01, B("even effort", "sforzo regolare"), all_out=True), CD(12)],
        ["cs", "lt2_hr", "predictions"],
        [B(f"Pace expected around {_pace(cs + d / 1200)} /km (CS model) to {_pace(v_phys_20)} /km (HR model)",
           f"Passo atteso tra {_pace(cs + d / 1200)} /km (modello CS) e {_pace(v_phys_20)} /km (modello FC)"),
         B(f"Average HR of the last 15 min ≈ your LT2 HR (now {lt2:.0f} bpm)", f"FC media degli ultimi 15 min ≈ la tua FC a LT2 (ora {lt2:.0f} bpm)")],
        [B("Extends the CS envelope to 20 min.", "Estende l'inviluppo della CS a 20 minuti."),
         B("LT2 HR = average HR of the last 15 minutes.", "FC a LT2 = FC media degli ultimi 15 minuti.")],
        [B("Fresh legs; flat course.", "Gambe fresche; percorso piatto.")], "max")

    add("race10k", "calibrate", B("10K race or solo time trial", "Gara di 10 km o prova da solo"),
        B("A real race is the best single data point: it anchors CS and tests the 10K prediction directly.",
          "Una gara vera è il dato singolo migliore: ancora la CS e verifica direttamente la previsione sui 10 km."),
        [W(20), _step(B("10 km race", "10 km gara"), "work", p10, 10000 / (p10hi or p10 * 1.03), 10000 / (p10lo or p10 * 0.97),
                      B("even or slightly negative split", "passo regolare o leggermente in progressione"), all_out=True), CD(10)],
        ["cs", "predictions", "lt2_hr"],
        [B(f"Pulse expects {hms(p10)} (band {hms(p10lo or p10)}–{hms(p10hi or p10)})", f"Pulse si aspetta {hms(p10)} (banda {hms(p10lo or p10)}–{hms(p10hi or p10)})")],
        [B("Compare the result with the band; the CS fit uses the effort automatically.", "Confronta il risultato con la banda; il calcolo della CS usa lo sforzo in automatico.")],
        [B("A hard session: 3–4 easy days after.", "Seduta dura: 3–4 giorni facili dopo.")], "max")

    aet_hr = round(min(lt1_hr or 0.82 * c.max_hr, 0.95 * lt2) / 5) * 5
    add("aet_drift", "calibrate", B(f"Aerobic threshold drift test at {aet_hr:.0f} bpm", f"Test di deriva alla soglia aerobica a {aet_hr:.0f} bpm"),
        B("60 minutes at constant heart rate just above your current LT1 estimate. If efficiency holds (decoupling < 5%), LT1 is higher still.",
          "60 minuti a frequenza costante appena sopra la stima attuale di LT1. Se l'efficienza tiene (decoupling < 5%), la LT1 è ancora più alta."),
        [W(15), _step(B(f"60 min at {aet_hr:.0f} bpm", f"60 min a {aet_hr:.0f} bpm"), "work", 3600, c.v_at_hr(aet_hr - 2), c.v_at_hr(aet_hr + 2),
                      B("hold the HR, let the pace drift", "tieni la FC, lascia scendere il passo"), hr_cap=aet_hr + 2), CD(5)],
        ["lt1", "durability"],
        [B(f"Starting pace ≈ {_pace(c.v_at_hr(aet_hr))} /km; at LT1 it slows by about {c.drift_per_h * 0.6:.0f}% over the hour",
           f"Passo iniziale ≈ {_pace(c.v_at_hr(aet_hr))} /km; se sei alla LT1 rallenta di circa il {c.drift_per_h * 0.6:.0f}% nell'ora"),
         B("Decoupling < 5% → LT1 is above this HR; 5–10% → LT1 is close to it", "Decoupling < 5% → LT1 sopra questa FC; 5–10% → LT1 vicina")],
        [B("Pulse computes the decoupling and updates the LT1 estimate.", "Pulse calcola il decoupling e aggiorna la stima di LT1.")],
        [B("Flat route, no stops, not after a hard day.", "Percorso piatto, senza soste, non dopo una giornata dura.")], "moderate")

    add("dfa_ramp", "calibrate", B("HRV ramp: LT1 and LT2 from DFA-α1", "Rampa HRV: LT1 e LT2 dal DFA-α1"),
        B("A gentle step test, 5 × 6-minute steps from easy to threshold. With beat-to-beat data Pulse finds both thresholds without an all-out effort.",
          "Un test a gradini dolce, 5 × 6 minuti da facile a soglia. Con i dati battito-battito Pulse trova entrambe le soglie senza uno sforzo a tutta."),
        [W(10)] + [_step(B(f"Step {i + 1}", f"Gradino {i + 1}"), "work", 360, cs * f, cs * (f + 0.03)) for i, f in enumerate((0.72, 0.78, 0.84, 0.90, 0.96))] + [CD(10)],
        ["lt1", "hrvt", "zones"],
        [B(f"α1 should cross 0.75 around {_pace(cs * 0.90)}–{_pace(cs * 0.84)} /km and approach 0.5 near {_pace(cs * 0.96)} /km",
           f"α1 dovrebbe scendere sotto 0,75 tra {_pace(cs * 0.90)} e {_pace(cs * 0.84)} /km e avvicinarsi a 0,5 verso {_pace(cs * 0.96)} /km"),
         B("LT1 confidence: low → high" if c.has_rr else "Requires 'Log HRV' ON with the chest strap, otherwise no HRV is recorded",
           "Affidabilità LT1: bassa → alta" if c.has_rr else "Serve 'Registra HRV' attivo con la fascia, altrimenti l'HRV non viene registrata")],
        [B("Pulse computes α1 every 5 s and reads HR and pace where α1 = 0.75 and 0.50.", "Pulse calcola α1 ogni 5 s e legge FC e passo dove α1 = 0,75 e 0,50.")],
        [B("Chest strap required; wet the electrodes; no stops.", "Serve la fascia; bagna gli elettrodi; niente soste.")] +
        ([] if c.has_rr else [B("Prerequisite: turn on 'Log HRV' on the watch first.", "Prerequisito: attiva prima 'Registra HRV' sull'orologio.")]), "moderate")

    add("durability_run", "calibrate", B("Durability long run", "Lungo di durabilità"),
        B("A long steady run in Z2 to locate your drift point: the km where efficiency starts to fall.",
          "Un lungo costante in Z2 per trovare il tuo punto di deriva: il km in cui l'efficienza inizia a calare."),
        [W(10), _step(B("Steady Z2", "Z2 costante"), "work", 6300, cs * 0.78, cs * 0.83, B("even effort, fuel every 30–35 min", "sforzo regolare, rifornimento ogni 30–35 min")), CD(5)],
        ["durability", "predictions"],
        [B(f"Drift point now ~{c.v('dur_onset_km') or 0:.0f} km; holding efficiency past it means better marathon durability",
           f"Punto di deriva attuale ~{c.v('dur_onset_km') or 0:.0f} km; tenere l'efficienza oltre significa più durabilità in maratona")],
        [B("Pulse marks the drift point and adds it to the durability trend.", "Pulse segna il punto di deriva e lo aggiunge all'andamento della durabilità.")],
        [B("Fuel and hydrate as in a race.", "Rifornisciti e idratati come in gara.")], "moderate")

    hr_mp = c.hr_at(mp) or 0
    add("mp_long", "build", B("Marathon-pace long run 2 × 10 km", "Lungo a ritmo maratona 2 × 10 km"),
        B("The most specific marathon session: validates race pace and durability.", "La seduta più specifica per la maratona: valida ritmo gara e durabilità."),
        [W(30), _step(B("10 km at marathon pace", "10 km a ritmo maratona"), "work", 10000 / mp, mp * 0.99, mp * 1.01),
         _step(B("2 km float", "2 km di recupero attivo"), "recovery", 2000 / (mp * 0.9), mp * 0.88, mp * 0.92),
         _step(B("10 km at marathon pace", "10 km a ritmo maratona"), "work", 10000 / mp, mp * 0.99, mp * 1.01), CD(15)],
        ["predictions", "durability"],
        [B(f"HR in the 2nd block ≈ {hr_mp:.0f} → {hr_mp * (1 + c.drift_per_h / 100 * 2.2):.0f} bpm", f"FC nel 2° blocco ≈ {hr_mp:.0f} → {hr_mp * (1 + c.drift_per_h / 100 * 2.2):.0f} bpm"),
         B("2nd block HR within 5–6 bpm of the 1st confirms the pace", "FC del 2° blocco entro 5–6 bpm dal 1° conferma il ritmo")],
        [B("Race-pace laps appear on the Predictions page.", "I giri a ritmo gara compaiono nella pagina Previsioni.")],
        [B("Big session: 2–3 easy days after.", "Seduta impegnativa: 2–3 giorni facili dopo.")], "hard")

    add("cruise", "build", B("Threshold cruise intervals 4 × 8 min", "Intervalli a soglia 4 × 8 min"),
        B("Time at 95–100% of CS: the most direct stimulus to raise critical speed.", "Tempo al 95–100% della CS: lo stimolo più diretto per alzare la velocità critica."),
        [W(15)] + _rep(4, _step(B("8 min threshold", "8 min a soglia"), "work", 480, cs * 0.95, cs * 1.0), jog(90)) + [CD(10)],
        ["lt2_hr", "cs"],
        [B(f"Pace {_pace(cs)}–{_pace(cs * 0.95)} /km; HR settles at {c.hr_at(cs * 0.95) or 0:.0f}–{c.hr_at(cs) or 0:.0f} bpm",
           f"Passo {_pace(cs)}–{_pace(cs * 0.95)} /km; FC si assesta a {c.hr_at(cs * 0.95) or 0:.0f}–{c.hr_at(cs) or 0:.0f} bpm")],
        [B("Steady segments at 95–103% of CS feed the LT2 HR estimate.", "I segmenti costanti al 95–103% della CS alimentano la stima della FC a LT2.")],
        [B("Stay below CS: comfortably hard, not racing.", "Resta sotto la CS: impegnativo ma controllato, non una gara.")], "hard")

    add("vo2", "build", B("VO2max intervals 5 × 3 min", "Intervalli VO2max 5 × 3 min"),
        B("Short severe-domain efforts to raise the top end (vVO2max, D′).", "Sforzi brevi nel dominio severo per alzare il motore di punta (vVO2max, D′)."),
        [W(15)] + _rep(5, _step(B("3 min hard", "3 min forte"), "work", 180, cs * 1.06, cs * 1.10), jog(150)) + [CD(10)],
        ["cs"],
        [B(f"Pace {_pace(cs * 1.10)}–{_pace(cs * 1.06)} /km; HR reaches ~{0.94 * c.max_hr:.0f} bpm by the last reps",
           f"Passo {_pace(cs * 1.10)}–{_pace(cs * 1.06)} /km; la FC arriva a ~{0.94 * c.max_hr:.0f} bpm nelle ultime ripetute")],
        [B("Adds 3-minute points to the best-effort curve.", "Aggiunge punti da 3 minuti alla curva dei migliori sforzi.")],
        [B("Only when recovered.", "Solo quando sei recuperato.")], "hard")

    add("progression", "build", B("Progression run 50 min", "Progressivo di 50 min"),
        B("From easy to just under threshold: builds fitness with a small recovery cost.", "Da facile a poco sotto soglia: costruisce forma con un costo di recupero contenuto."),
        [_step(B("Easy", "Facile"), "work", 1200, cs * 0.74, cs * 0.80), _step(B("Steady", "Medio"), "work", 1200, cs * 0.84, cs * 0.88),
         _step(B("Strong", "Sostenuto"), "work", 600, cs * 0.92, cs * 0.95)],
        ["durability"], [B(f"Ends at {_pace(cs * 0.95)} /km, HR ~{c.hr_at(cs * 0.94) or 0:.0f} bpm", f"Finisce a {_pace(cs * 0.95)} /km, FC ~{c.hr_at(cs * 0.94) or 0:.0f} bpm")], [], [], "moderate")

    add("easy", "maintain", B("Easy aerobic run 60 min", "Corsa facile aerobica 60 min"),
        B("Z2 volume that maintains fitness and feeds the efficiency trend.", "Volume in Z2 che mantiene la forma e alimenta l'andamento dell'efficienza."),
        [_step(B("Easy Z2", "Z2 facile"), "work", 3600, cs * 0.76, cs * 0.82, B("conversational", "a ritmo di conversazione"))],
        ["recovery"], [B(f"Pace {_pace(cs * 0.82)}–{_pace(cs * 0.76)} /km at ~{c.hr_at(cs * 0.79) or 0:.0f} bpm", f"Passo {_pace(cs * 0.82)}–{_pace(cs * 0.76)} /km a ~{c.hr_at(cs * 0.79) or 0:.0f} bpm")],
        [B("Steady runs > 30 min update the efficiency trend.", "Le corse costanti > 30 min aggiornano l'andamento dell'efficienza.")], [], "easy")

    add("strides", "maintain", B("Easy 40 min + 6 strides", "Facile 40 min + 6 allunghi"),
        B("Keeps legs sharp with almost no fatigue.", "Tiene le gambe reattive quasi senza fatica."),
        [_step(B("Easy", "Facile"), "work", 2400, cs * 0.74, cs * 0.80)] + _rep(6, _step(B("Stride 20 s", "Allungo 20 s"), "work", 20, cs * 1.15, cs * 1.25), jog(60)),
        [], [], [], [], "easy")

    add("recovery", "reduce", B("Recovery jog 30–40 min", "Corsa di recupero 30–40 min"),
        B("Blood flow without load: lets form rise when fatigue is high or recovery is poor.", "Circolazione senza carico: fa salire la condizione quando la fatica è alta o il recupero scarso."),
        [_step(B("Very easy", "Molto facile"), "work", 2100, cs * 0.62, cs * 0.70, B(f"HR below {c.hr_at(cs * 0.72) or 130:.0f} bpm", f"FC sotto {c.hr_at(cs * 0.72) or 130:.0f} bpm"))],
        ["recovery"], [B("Form rises tomorrow while fitness is preserved", "La condizione sale domani mantenendo la forma")], [], [], "easy")

    add("rest", "reduce", B("Rest day", "Giorno di riposo"),
        B("No training: the fastest way to let form rise and recovery markers rebound.", "Nessun allenamento: il modo più rapido per far salire la condizione e recuperare."),
        [], ["recovery"], [B(f"Form +{rest_gain:.0f} tomorrow", f"Condizione +{rest_gain:.0f} domani")], [], [], "rest")
    return out


# ---------------------------------------------------------------- data gaps

SEV = {"high": 3, "medium": 2, "low": 1}


def gaps(c: Ctx, conf: dict) -> list[dict]:
    """What is missing for reliable estimates, why it matters, and the session that fills the gap.

    Every rule reads the athlete's own data (no athlete-specific constants). Each gap names the
    workouts that close it and how to verify the result afterwards."""
    out = []

    def add(id_, sev, title, why, actions, verify, metrics):
        out.append({"id": id_, "severity": sev, "title": title, "why": why, "actions": actions, "verify": verify, "metrics": metrics})

    csd = c.detail("cs_mps")
    env = csd.get("envelope", [])
    src = csd.get("source", "fit")
    longest = max((e["duration_s"] for e in env), default=0)
    if not c.cs:
        add("no_cs", "high", B("No critical speed yet", "Nessuna velocità critica"),
            B("Without maximal efforts or races Pulse cannot anchor paces, zones and predictions.",
              "Senza sforzi massimali o gare Pulse non può ancorare ritmi, zone e previsioni."),
            ["cs_test", "tt20", "race10k"], B("After the test, critical speed appears on Overview.", "Dopo il test la velocità critica compare in Panoramica."), ["cs", "predictions", "zones"])
    elif src == "races":
        rej = (csd.get("rejected") or [{}])[0]
        add("cs_no_fit", "high", B("Critical speed rests on races only", "La velocità critica si basa solo sulle gare"),
            B("Your recent hard sessions do not form a credible set of all-out efforts" + (f" ({', '.join(rej.get('why', []))})" if rej else "") +
              ", so Pulse uses the CS implied by your best recent race: a safe but probably low value.",
              "I tuoi lavori intensi recenti non formano un insieme credibile di sforzi a tutta" + (f" ({', '.join(rej.get('why', []))})" if rej else "") +
              ", quindi Pulse usa la CS implicita nella tua gara recente migliore: un valore prudente ma probabilmente basso."),
            ["cs_test", "tt20"], B("Verification: the new fit has a plausible D′ and uses at least two sessions.",
                                   "Verifica: il nuovo calcolo ha un D′ plausibile e usa almeno due sedute."), ["cs", "predictions", "zones"])
    elif src == "fit capped by races":
        add("cs_capped", "medium", B("Training says faster than your races", "Gli allenamenti dicono più veloce delle gare"),
            B("Your efforts in training imply a CS more than 4% above what your recent races support. Pulse keeps the lower value until a race or test confirms it.",
              "I tuoi sforzi in allenamento implicano una CS oltre il 4% sopra quanto dicono le gare recenti. Pulse tiene il valore più basso finché una gara o un test non lo conferma."),
            ["race10k", "tt20"], B("Verification: if the test confirms the faster pace, the cap is lifted automatically.",
                                   "Verifica: se il test conferma il ritmo più veloce, il limite si toglie da solo."), ["cs", "predictions"])
    elif src == "raised by training effort":
        fl = csd.get("floor") or {}
        add("cs_floor", "medium", B("Training runs faster than your all-out efforts say", "Gli allenamenti vanno più forte di quanto dicano i tuoi sforzi a tutta"),
            B(f"On {fl.get('date', '?')} you held {_pace(fl.get('value'))} /km for {int(fl.get('duration_s', 0)) // 60} min, faster than the curve fitted to your maximal efforts allows. "
              "Pulse raises CS just enough to contain it; only an all-out effort shows how much higher it really is.",
              f"Il {fl.get('date', '?')} hai tenuto {_pace(fl.get('value'))} /km per {int(fl.get('duration_s', 0)) // 60} min, più veloce di quanto consenta la curva degli sforzi massimali. "
              "Pulse alza la CS quanto basta per contenerlo; solo uno sforzo a tutta mostra quanto sia davvero più alta."),
            ["tt20", "cs_test", "race10k"], B("Verification: after the test the fit itself contains your training efforts and the floor is no longer needed.",
                                              "Verifica: dopo il test il calcolo contiene da solo i tuoi allenamenti e il minimo non serve più."), ["cs", "lt2_hr", "predictions", "zones"])
    if c.cs and src != "races" and longest < 900:
        add("cs_short", "medium", B(f"Longest all-out effort is only {longest // 60} min", f"Lo sforzo a tutta più lungo è di soli {longest // 60} min"),
            B("Critical speed is extrapolated from short efforts, which tends to overestimate it. A 15-20 min effort pins it down.",
              "La velocità critica è estrapolata da sforzi brevi, che tendono a sovrastimarla. Uno sforzo di 15-20 min la fissa."),
            ["tt20", "race10k"], B("Verification: the CS band narrows and the 20-min point sits on the curve.",
                                   "Verifica: la banda della CS si restringe e il punto dei 20 min cade sulla curva."), ["cs", "predictions"])
    ev = c.events
    recent = ev[(ev["kind"].isin(["race", "test"])) & (ev["date"] > (c.today - timedelta(days=120)).isoformat())] if len(ev) else ev
    if c.cs and len(recent) == 0:
        add("no_recent_race", "medium", B("No race or test in the last 4 months", "Nessuna gara o test negli ultimi 4 mesi"),
            B("Predictions are checked against real races. Without a recent one, Pulse cannot tell whether your fitness moved.",
              "Le previsioni si verificano sulle gare vere. Senza una gara recente Pulse non sa se la tua forma è cambiata."),
            ["race10k", "tt20"], B("Verification: compare your time with the band shown in the workout before you run it.",
                                   "Verifica: confronta il tuo tempo con la banda mostrata nell'allenamento prima di correrlo."), ["predictions", "cs"])
    pm = c.detail("pred_marathon_s")
    if c.a is None:
        add("no_hr_model", "medium", B("No usable heart-rate / pace relation", "Nessuna relazione frequenza cardiaca / passo utilizzabile"),
            B("Without steady runs with heart rate (chest strap or wrist) the physiological model is off and predictions rely on one model only.",
              "Senza corse costanti con frequenza cardiaca (fascia o polso) il modello fisiologico è spento e le previsioni si basano su un solo modello."),
            ["easy", "progression"], B("Verification: 'HR vs pace' appears on the Thresholds page.", "Verifica: 'FC vs passo' compare nella pagina Soglie."), ["predictions", "lt2_hr"])
    if any(e.get("excluded") for e in pm.get("estimators", [])):
        add("model_conflict", "medium", B("A prediction method disagrees with your physiology", "Un metodo di previsione è in contrasto con la tua fisiologia"),
            B("One model gives a marathon time faster than your critical speed allows, so it is left out. With the heart-rate model this usually means your HR at a given pace in training understates race-day drift.",
              "Un modello dà una maratona più veloce di quanto la tua velocità critica consenta, quindi viene escluso. Se è il modello a frequenza cardiaca, di solito la tua FC a un dato ritmo in allenamento sottostima la deriva del giorno di gara."),
            ["mp_long", "tt20"], B("Verification: HR in the second marathon-pace block shows the real drift; the models move closer.",
                                   "Verifica: la FC nel secondo blocco a ritmo maratona mostra la deriva reale; i modelli si avvicinano."), ["predictions"])
    e_m = c.v("endurance_e_marathon")
    if e_m is None:
        add("no_marathon_e", "medium", B("No marathon in your history", "Nessuna maratona nel tuo storico"),
            B("How much you slow down over 42 km is estimated from population data and your halves. Marathon-pace long runs give a personal check.",
              "Quanto rallenti sui 42 km è stimato da dati di popolazione e dalle tue mezze. I lunghi a ritmo maratona danno una verifica personale."),
            ["mp_long", "durability_run"], B("Verification: steady HR across both 10 km blocks supports the predicted pace.",
                                               "Verifica: FC stabile nei due blocchi da 10 km conferma il ritmo previsto."), ["predictions", "durability"])
    bt = c.backtest
    if len(bt) < 3:
        add("few_races", "medium" if len(bt) == 0 else "low", B(f"Only {len(bt)} past race(s) to calibrate on", f"Solo {len(bt)} gare passate su cui calibrare"),
            B("Each model's bias is learned from your races. Until there are a few, predictions lean to the slow side on purpose.",
              "La distorsione di ogni modello si impara dalle tue gare. Finché sono poche, le previsioni restano apposta sul lato lento."),
            ["race10k"], B("Verification: after the race, the Predictions page shows its error and the bias is updated.",
                          "Verifica: dopo la gara la pagina Previsioni mostra l'errore e la correzione si aggiorna."), ["predictions"])
    if c.long_runs_60 < 2:
        add("few_long_runs", "medium", B(f"{c.long_runs_60} long runs (75 min or more) in the last 60 days", f"{c.long_runs_60} lunghi (75 min o più) negli ultimi 60 giorni"),
            B("Durability and cardiac drift come from long steady runs; with fewer than two, half and marathon estimates use defaults.",
              "Durabilità e deriva cardiaca vengono dai lunghi costanti; con meno di due, le stime per mezza e maratona usano valori standard."),
            ["durability_run"], B("Verification: the drift point (km) appears on the Predictions page.", "Verifica: il punto di deriva (km) compare nella pagina Previsioni."), ["durability"])
    lt1, hv = c.v("lt1_hr"), c.v("hrvt1_hr")
    if conf.get("lt1", {}).get("score", 100) < 50 or (lt1 and hv and abs(lt1 - hv) > 8):
        add("lt1_unclear", "medium", B("Aerobic threshold (LT1) is uncertain", "La soglia aerobica (LT1) è incerta"),
            B("The methods disagree" + (f" ({hv:.0f} vs {lt1:.0f} bpm)" if lt1 and hv else "") + ": zone 2 boundary and easy-run targets may be off.",
              "I metodi non concordano" + (f" ({hv:.0f} contro {lt1:.0f} bpm)" if lt1 and hv else "") + ": il confine della zona 2 e i target dei lenti potrebbero essere sbagliati."),
            ["dfa_ramp", "aet_drift"], B("Verification: HRV ramp and drift test land within ~5 bpm of each other.",
                                         "Verifica: rampa HRV e test di deriva cadono entro ~5 bpm l'uno dall'altro."), ["lt1", "zones"])
    if not c.has_rr:
        add("no_rr", "low", B("No beat-to-beat HRV recorded during runs", "Nessuna HRV battito-battito registrata in corsa"),
            B("With 'Log HRV' on and a chest strap, Pulse measures both thresholds without all-out efforts.",
              "Con 'Registra HRV' attivo e la fascia, Pulse misura entrambe le soglie senza sforzi a tutta."),
            ["dfa_ramp"], B("Verification: the Thresholds page shows HRVT1/HRVT2.", "Verifica: la pagina Soglie mostra HRVT1/HRVT2."), ["hrvt", "lt1"])
    if c.nights_60 < 21:
        add("few_nights", "low", B(f"Only {c.nights_60} nights with HRV in the last 60 days", f"Solo {c.nights_60} notti con HRV negli ultimi 60 giorni"),
            B("Recovery baselines need about three weeks of nights with the watch on.", "Le baseline di recupero richiedono circa tre settimane di notti con l'orologio."),
            [], B("Verification: the recovery score appears in Body.", "Verifica: il punteggio di recupero compare in Corpo."), ["recovery"])
    out.sort(key=lambda g: -SEV[g["severity"]])
    return out


def rank(c: Ctx, conf: dict, w: dict, gp: list | None = None) -> dict[str, float]:
    rec = c.body.get("readiness") or 60
    tsb = c.load.get("tsb") or 0
    acwr = c.load.get("acwr") or 1
    legs = (c.body.get("load_prev") or 0) > 1.5 * (c.load.get("ctl") or 1e9)
    fatigued = rec < 45 or tsb < -25 or acwr > 1.4 or legs
    ready_hard = rec >= 60 and tsb > -20 and acwr < 1.3
    gain = sum(100 - conf[m]["score"] for m in w["targets"] if m in conf) / max(1, len(w["targets"]))
    inten = w["intensity"]
    hard = inten in ("max", "hard")
    state = (-60 if hard and fatigued else 15 if hard and ready_hard else 0) + (20 if inten in ("easy", "rest") and fatigued else 0) - (20 if inten == "moderate" and fatigued else 0)
    base = {"calibrate": 0, "build": 0, "maintain": 0, "reduce": 0}
    accuracy = gain * 1.0 + (25 if w["category"] == "calibrate" else 0) + state
    if w["id"] == "dfa_ramp" and not c.has_rr:
        accuracy -= 30  # useless until HRV logging is on
    # sessions that close a data gap rank first when refining the estimates (the first-listed action counts most)
    for g in gp or []:
        if w["id"] in g["actions"]:
            accuracy += 12 * SEV[g["severity"]] / (1 + g["actions"].index(w["id"]))
    build = (40 if w["category"] == "build" else 15 if w["id"] in ("cs_test", "tt20", "race10k") else 0) + w["load"] * 0.15 + state
    maintain = (40 if w["category"] == "maintain" else 15 if w["id"] in ("progression", "durability_run") else 0) - max(0, w["load"] - 80) * 0.3 + state * 0.5
    reduce = (50 if w["category"] == "reduce" else 0) - w["load"] * 0.4 + (20 if fatigued and inten in ("easy", "rest") else 0)
    del base
    return {"accuracy": accuracy, "build": build, "maintain": maintain, "reduce": reduce}


def compute(con: sqlite3.Connection) -> int:
    con.executescript(SCHEMA)
    if not con.execute("SELECT 1 FROM estimates LIMIT 1").fetchone():
        return 0
    c = Ctx(con)
    if not c.cs:
        return 0
    conf = confidence(c)
    con.execute("DELETE FROM confidence")
    con.executemany("INSERT INTO confidence VALUES (?,?,?,?,?)",
                    [(m, v["score"], v["level"], json.dumps(v["reasons"]), json.dumps(v["improve"])) for m, v in conf.items()])
    lib = library(c, conf)
    gp = gaps(c, conf)
    con.execute("DELETE FROM workouts")
    for w in lib:
        w["fills"] = [g["id"] for g in gp if w["id"] in g["actions"]]
        r = rank(c, conf, w, gp)
        con.execute("INSERT INTO workouts VALUES (?,?,?,?,?,?,?)", (w["id"], w["category"], r["accuracy"], r["build"], r["maintain"], r["reduce"],
                                                                    json.dumps(w, default=float)))
    con.execute("DELETE FROM training_state")
    for k, v in (("recovery", c.body.get("readiness")), ("load_prev", c.body.get("load_prev")), ("tsb", c.load.get("tsb")), ("acwr", c.load.get("acwr")), ("ctl", c.load.get("ctl")),
                 ("atl", c.load.get("atl")), ("drift_per_h", c.drift_per_h), ("max_hr", c.max_hr)):
        con.execute("INSERT INTO training_state VALUES (?,?,?)", (k, None if v is None or pd.isna(v) else float(v), None))
    con.execute("INSERT INTO training_state VALUES (?,?,?)", ("gaps", float(len(gp)), json.dumps(gp)))
    con.commit()
    return len(lib)
