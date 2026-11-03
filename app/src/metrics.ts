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
      "In the last 90 days (widened to 120 then 180 if fewer than 4 valid durations or the fit is implausible, see below), the best valid effort per duration forms the envelope.",
      "A straight line is fitted through (time, distance) of the envelope: the slope is CS, the intercept is D′.",
      "Plausibility checks: the envelope must come from at least two sessions, reach at least 10 minutes, and give D′ worth 15 to 105 seconds at CS (about 60–400 m for a 4:20/km runner). A tiny D′ means the 'envelope' is one sustained, not all-out run (a tempo run held at constant pace), which inflates CS; the window then widens.",
      "Cross-check with races: CS may not exceed what your best race or test of the last year implies by more than 4%, plus 0.5% per month since that race (up to 10%). Without any plausible fit, CS is the value implied by your best recent race (conservative), and Trainings suggests the test that fixes it.",
    ],
    formula: "distance = CS × t + D′",
    confidence:
      "95% band from the slope's standard error, widened because envelope points from the same run are not independent. Most reliable when the envelope includes a hard effort near 15 to 20 minutes (a race or time trial).",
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
    confidence: "Often low confidence: if none of your steady long runs decoupled more than 5%, only a lower bound can be given. The DFA-α1 method (chest strap + HRV logging) gives a direct estimate.",
  },
  hrvt: {
    id: "hrvt",
    name: "HRV thresholds (DFA-α1)",
    short: "Your thresholds read from the pattern of your heartbeats while you run.",
    represents:
      "Your heart doesn't beat like a metronome: the time between beats changes slightly all the time. At low intensity those changes are organised: each interval is correlated with the previous ones, like a rhythm with structure. α1 is about 1. As intensity rises, the nervous system takes tighter control and the variations become random: α1 falls towards 0.5 (pure noise) and below. That transition happens at the same points as your physiological thresholds. α1 = 0.75 sits at the first threshold (LT1 / VT1, top of easy running). α1 = 0.50 sits at the second (LT2 / VT2, around critical speed). How to read a run: above 0.75 you're easy, between 0.75 and 0.5 you're in the moderate-to-hard band, below 0.5 you're above threshold.",
    computed: [
      "R-R intervals (time between beats) from the chest strap, recorded with 'Log HRV' on the watch. Beats more than 20% off the local median are corrected; windows with more than 5% artifacts are discarded.",
      "Every 5 s, α1 is computed on the last 2 minutes: the R-R series is integrated, detrended in boxes of 4 to 16 beats, and α1 is the slope of the fluctuation size vs box size (log-log). The first 10 minutes are treated as warm-up.",
      "Thresholds: across the last 30 days of HRV-recorded runs, α1 is regressed on heart rate and on GAP speed. HRVT1 is where α1 = 0.75, HRVT2 where α1 = 0.50. They are published only if your runs span both sides of each threshold, otherwise the fit would just extrapolate.",
    ],
    formula: "α1 = slope of log F(n) vs log n,  n = 4…16 beats\nHRVT1: α1 = 0.75   HRVT2: α1 = 0.50",
    confidence: "Needs a chest strap and runs covering easy and hard efforts (an incremental run is ideal). α1 also drops with fatigue, heat and poor sleep, so a low α1 on an easy day can be a recovery signal rather than a threshold.",
    refs: ["Gronwald et al. 2020, Front Physiol", "Rogers et al. 2021, Front Physiol", "Rogers et al. 2021 (α1 and fatigue/durability)", "Peng et al. 1995"],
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
    garmin: "Garmin zones are usually % of max HR, set on the watch.",
  },
  pace145: {
    id: "pace145",
    name: "Pace at your reference heart rate",
    short: "Aerobic efficiency trend at a fixed, personal heart rate.",
    represents:
      "How fast you run (grade-adjusted) at the same heart rate over time. If it gets faster, aerobic fitness is improving, independently of any Garmin VO2max estimate. The reference heart rate is personal: your typical steady-run effort.",
    computed: [
      "Reference HR = the median average HR of all your steady runs longer than 30 minutes, rounded to 5 bpm. It stays the same across your history, so weeks are comparable, but it differs between athletes.",
      "Each week, the pace at that HR is solved from the robust linear HR-vs-GAP fit on steady segments of the previous 60 days.",
    ],
    formula: "speed = (HR_ref − a) / b,  from HR = a + b × GAP",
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
      "Two independent models are combined, and both are checked against your own races.",
      "Performance model (CS/D′). Up to ~30 min, v = CS + D′/t. Beyond that, speed falls below CS log-linearly: v = CS × (1 − E × ln(t / 30 min)) + D′/t. E, the endurance coefficient, is calibrated separately for the half and the marathon from your past races (only races before the prediction date). A missing distance uses the population ratio (marathon E = 1.25 × half E), and the two are kept coherent (marathon E between 1 and 1.6 × half E, always correcting towards the slower); with no races at all, a population prior adjusted by the decoupling of your long runs.",
      "Physiological model (HR). The average fraction of max HR you hold in a race starts from population values (5K ~95.5%, 10K ~92.5%, half ~89.5%, marathon ~85.5%) and moves towards the fractions you actually held in your own races (heat-corrected), shrunk towards the prior when you have few. That HR is converted to pace through your HR-speed relation, corrected for cardiac drift on the half and marathon.",
      "Physiological ceilings: a prediction faster than 94% of CS for the marathon, 99% for the half, or CS + D′/t (with a 15% margin) for 5K/10K is impossible: a model up to 3% beyond it is held at the ceiling and trusted less; further beyond, it is left out.",
      "Each model is corrected by its own median error on your past races (one-sided: a model that was too optimistic is slowed down; one that looked too slow is not sped up). Models are weighted by their past error.",
      "Conservative by design: with few races to check against, without a plausible critical-speed fit, or without a marathon in your history, the shown time moves towards the slow end of the band. As evidence accumulates it moves back to the centre.",
    ],
    formula: "Performance: t ≤ 30′: v = CS + D′/t;  t > 30′: v = CS·(1 − E·ln(t/1800)) + D′/t\nPhysiological: v = (f·HRmax / (1 + drift/2) − a) / b,  from HR = a + b·GAP",
    confidence:
      "The two models disagree most when CS lacks a recent all-out 15–20 min effort. A 10K tune-up race or a hard 20-minute effort reconciles them and narrows the band. The HR guide shows the heart rate expected at the predicted pace, fresh and late in the race.",
    garmin: "Shown next to Garmin's race predictor when available.",
    refs: ["Jones & Vanhatalo 2017, Sports Med", "Smyth & Muniz 2016, MSSE", "Péronnet & Thibault 1989, J Appl Physiol"],
  },
  load: {
    id: "load",
    name: "Training load",
    short: "Weekly training stress.",
    represents: "How much training stress you accumulate each week. The Load page shows Pulse's own model; Garmin's EPOC-based load is kept for comparison.",
    computed: ["See the Load model explanation: rTSS from critical speed for runs, TRIMP calibrated to the same scale for everything else."],
    confidence: "Transparent and reproducible from your data.",
  },
  load_model: {
    id: "load_model",
    name: "Load model: fitness, fatigue, form",
    short: "Pulse's own training-stress model, anchored to your critical speed.",
    represents:
      "Fitness (CTL) is your long-term load, fatigue (ATL) the short-term load, and form (TSB) the difference: negative while you build, positive when you're fresh. ACWR compares this week with the last six; monotony and strain flag weeks that are both heavy and too uniform.",
    computed: [
      "Runs with FIT streams: rTSS = Σ(GAP²·dt) / CS² / 36, i.e. hours × IF² × 100 with IF = GAP / CS every second, using the critical speed valid on that date. One hour at CS = 100 points.",
      "Other activities (strength, swims, runs without streams): Banister TRIMP from duration and heart-rate reserve, converted to rTSS units with a factor fitted on your own runs that have both.",
      "Fitness = 42-day exponentially weighted average of daily load. Fatigue = 7-day. Form = yesterday's fitness − fatigue.",
      "ACWR = fatigue / fitness. Monotony = 7-day mean / SD of daily load (Foster). Strain = weekly load × monotony.",
      "Projection: the same equations run 28 days ahead with no training (rest), half your recent daily load (taper), or the same load (maintain).",
    ],
    formula: "CTLₜ = CTLₜ₋₁ + (loadₜ − CTLₜ₋₁)/42\nATLₜ = ATLₜ₋₁ + (loadₜ − ATLₜ₋₁)/7\nTSBₜ = CTLₜ₋₁ − ATLₜ₋₁",
    confidence: "As good as critical speed: if CS is underestimated, run loads are slightly overestimated. Use trends and relative values.",
    garmin: "Garmin's acute/chronic load uses EPOC from the watch; Pulse's is computed from pace relative to your threshold, so values differ in scale but should move together.",
    refs: ["Banister 1991", "Coggan (TSS/PMC)", "Foster 1998, MSSE", "Gabbett 2016, BJSM"],
  },
  durability: {
    id: "durability",
    name: "Durability",
    short: "How long you keep your efficiency before fatigue sets in.",
    represents:
      "The ability to hold your physiological profile late in long efforts. Two runners with the same threshold can race a marathon very differently if one starts drifting at km 20 and the other at km 35.",
    computed: [
      "On every steady run of 75+ minutes, efficiency (GAP ÷ HR) is averaged over minutes 10–30 as a baseline.",
      "A 10-minute rolling efficiency is then followed; the drift point is the first km where it stays more than 5% below baseline for 5 minutes.",
      "Over the last 60 days: median drift point, share of long runs that never drifted, the longest run without drift, and median Pa:HR decoupling.",
    ],
    confidence: "Needs a few steady long runs. Heat, hills and fuelling affect it; compare similar runs.",
    refs: ["Maunder et al. 2021, Sports Med (durability)"],
  },
  heat: {
    id: "heat",
    name: "Heat correction",
    short: "How much your heart rate rises in the heat, measured on your own runs.",
    represents:
      "Heat raises heart rate at the same effort (more blood to the skin, higher core temperature). Without a correction, summer runs look less efficient and HR-based estimates drift with the seasons.",
    computed: [
      "Weather at the start of each run comes from Garmin (nearest station): temperature, dew point, humidity, wind.",
      "Each steady segment's intensity is expressed relative to the critical speed valid on that date (GAP / CS), which removes fitness changes across the year.",
      "HR is fitted on relative intensity across your whole history; the residuals are regressed on max(0, T − T0) for air temperature and dew point. The best threshold and variable are kept.",
      "HR-based estimates then use HR corrected to cool conditions: HR − k × max(0, T − T0).",
    ],
    formula: "HR_cool = HR − k · max(0, T − T₀)",
    confidence: "Station data at the start of the run, not on your skin or over the whole run. The effect is clearest above 20°C.",
    refs: ["González-Alonso et al. 1999, J Appl Physiol", "Ely et al. 2007, MSSE"],
  },
  backtest: {
    id: "backtest",
    name: "Track record",
    short: "How close Pulse's predictions were to your real races.",
    represents: "The honest test of a model: what it would have predicted before each race, compared with what you ran.",
    computed: [
      "Races are recognised automatically: standard distance (±2.5%), run continuously at an even pace with race-level HR; Garmin's race tag and race-like names also count. You can override any activity.",
      "For each race, the prediction Pulse had computed in the week before is scaled to the exact distance run (Riegel, exponent 1.06) and compared with the result.",
      "No look-ahead: max HR, endurance coefficient, race HR fractions and model bias at each date use only races and runs before it. (The heat correction is still fitted on your whole history.)",
      "Recognised races also count as maximal efforts for critical speed, and your half and marathon races calibrate the endurance coefficient for later predictions.",
    ],
    formula: "error % = (predicted − actual) / actual × 100",
    confidence: "A handful of races; one race not run all-out can skew the picture, so mark it as 'Not a race'.",
  },
  readiness: {
    id: "readiness",
    name: "Overnight recovery",
    short: "How well your body recovered overnight, judged against your own baselines.",
    represents:
      "A 0–100 score of your autonomic and sleep recovery: last night's HRV, resting heart rate and sleep compared with your normal. It is not training readiness. Muscular fatigue from a hard session doesn't show up in HRV or sleep the next morning, so yesterday's load and your form are shown separately, and the advice line combines both.",
    computed: [
      "HRV: ln(overnight HRV). Last night and the 7-day mean are compared with your 60-day mean and SD. The normal band is the 60-day mean ± 0.5 SD.",
      "Resting HR: 3-day mean versus your 60-day mean and SD.",
      "Sleep: last night versus your 60-day average; sleep need = your 60-day median (at least 7 h); debt = 7-night sum of shortfalls.",
      "Score = 60 + w₁·z(HRV) + w₂·z(RHR) + w₃·z(sleep), clipped to 0–100. Default weights 12 / −10 / 8.",
      "Calibration: the weights are fitted to how your steady runs actually went (efficiency vs your 28-day median, heat-corrected) given that morning's markers. They are used only if the fit is meaningful (≥ 40 runs, r ≥ 0.15).",
      "Advice: if the score is good but yesterday's load was more than 1.5× your daily average (fitness) or form is below −15, the load is still in your legs, so keep the day easy.",
      "Flags: HRV below band for 3+ days; HRV low and RHR high together (possible illness or overreaching); sleep debt over 5 h; ACWR over 1.5.",
    ],
    formula: "recovery = 60 + 12·z_HRV − 10·z_RHR + 8·z_sleep",
    confidence: "Needs about 3 weeks of nightly data to build baselines.",
    refs: ["Plews et al. 2013, Sports Med", "Kiviniemi et al. 2007, Eur J Appl Physiol"],
  },
};
