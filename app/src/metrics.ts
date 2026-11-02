// Knowledge base: what every metric represents and how Pulse computes it.
// Shown in the ⓘ drawer next to each number and on the Methods page.

export interface MetricDoc {
  id: string;
  name: string;
  short: string;
  represents: string;
  computed: string[];
  formula?: string;
  confidence: string;
  garmin?: string;
  refs?: string[];
}

export const DOCS: Record<string, MetricDoc> = {
  cs: {
    id: "cs",
    name: "Critical speed (CS)",
    short: "Your upper threshold (≈ LT2 / MLSS) as a pace.",
    represents:
      "The boundary between the heavy and severe intensity domains. Below CS, oxygen uptake and blood lactate settle into a steady state; above it they keep rising until you stop. It is the best field proxy for maximal lactate steady state. Trained runners can hold it for roughly 30 to 50 minutes all-out.",
    computed: [
      "Every run's 1 Hz FIT stream is converted to grade-adjusted speed (GAP) with the Minetti energy-cost model, so hills don't distort the effort.",
      "For each run, the best rolling average GAP is found for 3, 4, 5, 7, 10, 12, 15 and 20 minutes (the mean-max curve).",
      "Only maximal efforts count: average HR ≥ 88% of your max (85% for 3 to 5 min). Controlled reps would bias CS low.",
      "In the last 90 days (widened to 120 then 180 if fewer than 4 valid durations), the best valid effort per duration forms the envelope.",
      "A straight line is fitted through (time, distance) of the envelope: the slope is CS, the intercept is D′.",
    ],
    formula: "distance = CS × t + D′",
    confidence:
      "95% band from the slope's standard error. Most reliable when the envelope includes a hard effort near 15 to 20 minutes (a race or time trial).",
    garmin: "Garmin does not report CS. Its 'lactate threshold pace' targets the same physiology.",
    refs: ["Monod & Scherrer 1965", "Jones et al. 2010, Med Sci Sports Exerc", "Poole et al. 2016, MSSE"],
  },
  dprime: {
    id: "dprime",
    name: "D′ (D-prime)",
    short: "Distance you can cover above CS before exhaustion.",
    represents:
      "A finite reserve, like a battery, available only above critical speed. Short races spend it; a well-paced marathon barely touches it. Repeated surges above CS drain it and it recharges slowly below CS.",
    computed: ["Intercept of the same distance-time fit used for CS."],
    formula: "D′ = distance − CS × t",
    confidence: "Sensitive to the shortest efforts in the envelope (3 to 5 min). Typical values for trained runners are 100 to 300 m.",
  },
  cp: {
    id: "cp",
    name: "Critical power (CP) and W′",
    short: "The CS model on running power instead of pace.",
    represents:
      "The same heavy/severe boundary expressed in watts, independent of terrain and wind as measured by the watch's power algorithm. W′ is the work reserve above CP, in joules.",
    computed: ["Mean-max power for 3 to 20 min, maximal efforts only, fitted with work = CP × t + W′."],
    formula: "work = CP × t + W′",
    confidence: "Depends on the consistency of Garmin's running power estimate.",
    garmin: "Compared with Garmin's running FTP, read from your FIT files.",
  },
  lt2_hr: {
    id: "lt2_hr",
    name: "LT2 heart rate",
    short: "Heart rate at your upper threshold.",
    represents:
      "The HR you see when running at critical speed. Useful to steer threshold sessions when pace is unreliable (hills, wind, fatigue).",
    computed: [
      "Steady segments are detected in every run: windows of 4+ min where GAP varies by less than 4%, ignoring the first 10 minutes, with HR taken from the second half of each window to limit lag.",
      "LT2 HR is the median HR of steady segments run at 95 to 103% of current CS on flat ground (|grade| < 4%) in the last 120 days.",
      "A second estimate (lt2_hr_fit) extrapolates a robust linear HR-vs-GAP fit to CS, as a cross-check.",
    ],
    confidence: "Bootstrap 95% band over segments. Heat, dehydration and fatigue raise HR at a given pace, so expect ±3 to 5 bpm day to day.",
    garmin: "Compared with the LTHR stored in your watch (FIT time_in_zone).",
  },
  lt1: {
    id: "lt1",
    name: "LT1 / aerobic threshold",
    short: "Where lactate first rises above baseline.",
    represents:
      "The first gear change. Below LT1 you are almost purely aerobic, fat oxidation is high and recovery is fast. Marathon pace usually sits just above it, and most easy volume should be below it.",
    computed: [
      "Drift method (Friel / Uphill Athlete): for each steady long run (≥ 45 min, GAP variation < 10%), Pa:HR decoupling is computed (efficiency first half vs second half).",
      "Decoupling is regressed on average HR across runs in the last 120 days. LT1 is the HR where decoupling reaches 5%.",
      "If the crossing lies beyond any run you've done, only a lower bound is reported. If it lands above 90% of CS, it's flagged as measuring durability rather than LT1.",
      "When beat-to-beat data is available, the DFA-α1 method (HRVT1) supersedes this.",
    ],
    confidence: "Currently low confidence for you: no steady long run up to ~150 bpm decoupled more than 5%, so LT1 ≥ ~150 bpm.",
  },
  hrvt: {
    id: "hrvt",
    name: "HRV thresholds (DFA-α1)",
    short: "LT1 and LT2 from heart-rate variability during the run.",
    represents:
      "The fractal correlation of beat-to-beat intervals (DFA-α1) falls as intensity rises. α1 ≈ 0.75 matches the first ventilatory/lactate threshold, α1 ≈ 0.50 the second. Validated against lab gas exchange and lactate tests.",
    computed: [
      "R-R intervals from the chest strap (needs 'Log HRV' on the watch) are artifact-corrected (beats > 20% off the local median are replaced; windows with > 5% artifacts are dropped).",
      "α1 is computed in 2-minute windows every 5 s: integrate the series, detrend it in boxes of 4 to 16 beats, and take the slope of log F(n) vs log n.",
      "Across the last 30 days, α1 is regressed on HR and on GAP speed. HRVT1 is where α1 = 0.75, HRVT2 where α1 = 0.50.",
    ],
    formula: "α1 = slope of log F(n) vs log n,  n = 4…16 beats",
    confidence: "Needs a chest strap (wrist HRV is not usable) and a few runs that cover a range of intensities.",
    refs: ["Gronwald et al. 2020, Front Physiol", "Rogers et al. 2021, Front Physiol", "Peng et al. 1995"],
  },
  zones: {
    id: "zones",
    name: "Personal zones",
    short: "Training zones anchored to your thresholds, not to % of max HR.",
    represents:
      "Five intensity zones defined by fractions of critical speed, mapped to HR through your own HR-pace relation. Physiology-anchored zones put every session in the right domain, whereas %max-HR zones can be off by a full zone.",
    computed: [
      "Z1 < 75% CS · Z2 75 to 85% · Z3 85 to 93% (steady / marathon) · Z4 93 to 102% (threshold) · Z5 > 102% (VO2 / severe).",
      "HR bounds come from the robust HR-vs-GAP fit on steady segments (last 60 days).",
      "When LT1 is identified with confidence (75 to 90% of CS), it replaces the Z2/Z3 boundary.",
    ],
    confidence: "Inherits CS and HR-fit uncertainty. Recomputed after every sync.",
    garmin: "Garmin uses % of max HR (your watch: 93/111/130/148/167 bpm upper bounds).",
  },
  pace145: {
    id: "pace145",
    name: "Pace at 145 bpm",
    short: "Aerobic efficiency trend at a fixed heart rate.",
    represents:
      "How fast you run (grade-adjusted) at a fixed HR. If it gets faster, aerobic fitness is improving independently of any Garmin VO2max estimate.",
    computed: ["Solved from the robust linear HR-vs-GAP fit on steady segments of the last 60 days, recomputed weekly."],
    formula: "speed = (145 − a) / b,  from HR = a + b × GAP",
    confidence: "Bootstrap 95% band. Heat and fatigue shift HR, so read the trend, not a single week.",
  },
  ef: {
    id: "ef",
    name: "Efficiency factor (EF)",
    short: "Grade-adjusted speed per heartbeat.",
    represents: "Metres per minute you get per bpm in a steady run. Rising EF at the same effort means better aerobic economy.",
    computed: ["Per run: mean GAP of moving time ÷ mean HR. The 28-day trend uses the median of steady runs > 30 min."],
    formula: "EF = GAP (m/min) / HR",
    confidence: "Only meaningful for steady runs. Intervals are excluded by a GAP-variation filter.",
  },
  decoupling: {
    id: "decoupling",
    name: "Aerobic decoupling (Pa:HR)",
    short: "How much efficiency drops from the first to the second half.",
    represents:
      "Durability. Under 5% on a long steady run means the effort was aerobic and well absorbed. Higher values mean cardiac drift, fatigue, heat or under-fuelling. It's a key marathon-readiness signal.",
    computed: ["After a 10-min warm-up, EF of the first half vs the second half of the run."],
    formula: "decoupling % = (EF₁ − EF₂) / EF₁ × 100",
    confidence: "Valid for steady runs; progressive runs show low decoupling because pace rises.",
  },
  gap: {
    id: "gap",
    name: "Grade-adjusted pace (GAP)",
    short: "Pace corrected to its flat-ground equivalent.",
    represents: "What your pace would have been on flat ground for the same metabolic cost.",
    computed: [
      "Altitude is smoothed (15 s) and grade is computed over ±15 s of distance.",
      "Speed is scaled by the Minetti energy cost at that grade relative to flat running (3.6 J/kg/m).",
    ],
    formula: "C(i) = 155.4i⁵ − 30.4i⁴ − 43.3i³ + 46.3i² + 19.5i + 3.6;  GAP = v × C(i) / 3.6",
    confidence: "Barometric altitude noise is smoothed; grades are clipped to ±30%.",
    refs: ["Minetti et al. 2002, J Appl Physiol"],
  },
  meanmax: {
    id: "meanmax",
    name: "Best-effort curve",
    short: "Your best grade-adjusted pace for every duration.",
    represents:
      "The pace-duration profile. Its shape shows your strengths: a flat curve means endurance, a steep one means speed. The CS model is fitted on the 3 to 20 min part.",
    computed: ["Best rolling-average GAP for durations from 5 s to 3 h in every run, then the maximum per duration over a period."],
    confidence: "Reflects only what you've actually run hard. Gaps in the curve mean no maximal effort at that duration.",
  },
  hrv_night: {
    id: "hrv_night",
    name: "Overnight HRV",
    short: "Recovery status of your autonomic nervous system.",
    represents:
      "Average overnight RMSSD. Judged against your own rolling baseline, not population norms. A sustained drop below your normal band is an early sign of accumulated fatigue, illness or stress.",
    computed: ["Garmin overnight HRV, last night and 7-day average, with your baseline band. Phase 3 adds our own 60-day log-baseline and z-scores."],
    confidence: "Single nights are noisy; the 7-day trend matters.",
    refs: ["Plews et al. 2013, Sports Med"],
  },
  rhr: {
    id: "rhr",
    name: "Resting heart rate",
    short: "Lowest stable daily HR.",
    represents: "A rise of 5+ bpm over several days, against your baseline, often signals fatigue, illness, heat or poor sleep.",
    computed: ["Garmin's daily resting HR. Phase 3 adds baseline deviation flags."],
    confidence: "Good day-to-day reliability when the watch is worn every night.",
  },
  race: {
    id: "race",
    name: "Race predictions",
    short: "Your 5K, 10K, half and marathon times from Pulse's own model.",
    represents:
      "The finish time your current physiology supports on a flat course in good conditions, if you pace evenly and fuel well. It's a fitness readout, not a promise: training state, taper, weather and pacing decide the day.",
    computed: [
      "Two independent models are combined.",
      "Performance model (CS/D′). Up to ~30 min, v = CS + D′/t. Beyond that, speed falls below CS log-linearly: v = CS × (1 − E × ln(t / 30 min)) + D′/t. E, the endurance coefficient, is personalised from the median decoupling of your long runs (≥ 90 min, last 90 days): 0% gives E ≈ 0.045, 5% gives ≈ 0.060. Each distance is solved by iteration, t = distance / v(t).",
      "Physiological model (HR). Trained runners race at a typical average fraction of max HR: 5K ~95.5%, 10K ~92.5%, half ~89.5%, marathon ~85.5%. That HR is converted to pace through your own HR-speed relation from steady segments. For the half and marathon, it's corrected for cardiac drift, using half of your typical long-run HR drift.",
      "Pulse blend: the performance model only knows the maximal efforts you've actually run. When the longest valid all-out effort is under 15 min, it weighs 25% (otherwise 50%) and the physiological model the rest.",
      "The band spans both models' bands (CS 95% band with E ± 0.012; race HR fractions ± ~1.5% of max).",
    ],
    formula: "Performance: t ≤ 30′: v = CS + D′/t;  t > 30′: v = CS·(1 − E·ln(t/1800)) + D′/t\nPhysiological: v = (f·HRmax / (1 + drift/2) − a) / b,  from HR = a + b·GAP",
    confidence:
      "The two models disagree most when CS lacks a recent all-out 15–20 min effort, which is the case for you now: performance says 3:21, physiology says 3:03 for the marathon. A 10K tune-up race would reconcile them and narrow the band.",
    garmin: "Shown next to Garmin's race predictor when available.",
    refs: ["Jones & Vanhatalo 2017, Sports Med", "Smyth & Muniz 2016, MSSE", "Péronnet & Thibault 1989, J Appl Physiol"],
  },
  load: {
    id: "load",
    name: "Training load",
    short: "Weekly training stress.",
    represents: "Garmin's EPOC-based load per activity, summed per week. Phase 2 adds our own pace-based load (rTSS from CS) and fitness/fatigue/form.",
    computed: ["Sum of per-activity training load from Garmin."],
    confidence: "Garmin's load is a black box; ours will be transparent.",
  },
};
