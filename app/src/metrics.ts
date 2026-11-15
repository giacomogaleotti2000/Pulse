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
      "For each run, the best continuous average GAP is found for 3, 4, 5, 7, 10, 12, 15 and 20 minutes (the mean-max curve). Continuous: no 30-s stretch inside the window below 80% of its average, so an interval session contributes single repetitions, never reps joined by recoveries.",
      "Only maximal efforts form the curve that is fitted: average HR ≥ 88% of max HR (85% for 3 to 5 min, because HR lags), or a recognised race/test. Max HR is your Garmin setting.",
      "In the last 90 days (widened to 120 then 180 if fewer than 4 valid durations or the fit is implausible, see below), the best valid effort per duration forms the envelope.",
      "A straight line is fitted through (time, distance) of the envelope: the slope is CS, the intercept is D′.",
      "Plausibility checks: the envelope must come from at least two sessions, reach at least 10 minutes, and give D′ worth 15 to 105 seconds at CS (about 60–400 m for a 4:20/km runner). A tiny D′ means the 'envelope' is one sustained, not all-out run (a tempo run held at constant pace), which inflates CS; the window then widens.",
      "Cross-check with races: CS may not exceed what your best race or test of the last year implies by more than 4%, plus 0.5% per month since that race (up to 10%). Without any plausible fit, CS is the value implied by your best recent race (conservative), and Trainings suggests the test that fixes it.",
      "Training-effort floor: every continuous effort of the window, maximal or not, must lie under the curve CS + D′/t (you actually ran it). If one lies above, CS is raised to the lowest value that contains it, even above the race cap. It is a lower bound: Trainings then suggests the all-out test that measures the real value.",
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
      "Steady segments are detected in every run: windows of 4+ min where GAP varies by less than 4%, ignoring the first 10 minutes and preceded by 2 min at a similar pace, with HR taken from the second half of each window (HR lags pace by 1–3 min).",
      "Only segments ending within the first 45 minutes are used, before cardiac drift raises HR at the same pace (Coyle & González-Alonso 2001). Drift is measured separately on long runs.",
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
    computed: [
      "Per run: mean GAP of moving time ÷ mean HR. The 28-day trend uses the median of steady runs > 30 min.",
      "Along a run (activity page): 2-minute rolling GAP ÷ 2-minute rolling HR on moving samples, plotted by km. Two solid lines mark the EF of the first and second half after the 10-min warm-up (their gap is the decoupling); the dashed line is your 28-day median.",
      "Reading it: a slow downward slope at steady pace is cardiac drift (heat, fatigue, fuel); a step down after a climb or a pause is HR lag, not fatigue. In intervals EF swings with HR lag in every recovery, so compare reps with reps.",
    ],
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
    computed: ["Best continuous rolling-average GAP for durations from 5 s to 3 h in every run (no 30-s stretch inside the window below 80% of its average, so recoveries never join two efforts), then the maximum per duration over a period."],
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
    short: "Your 5K, 10K, half and marathon times, from several published methods weighted by the quality of their evidence.",
    represents:
      "The finish time your current physiology supports on a flat course in good conditions, if you pace evenly and fuel well. It's a fitness readout, not a promise: training state, taper, weather and pacing decide the day.",
    computed: [
      "Up to five independent methods each give a time and an uncertainty (σ). Each rests on a published relation; where none exists, the app says so.",
      "Recent races: every race or all-out test of the last 12 months converted with Riegel's formula T₂ = T₁·(D₂/D₁)^k. k starts at 1.06 up to the half (Riegel, derived from elite records) and 1.08 for the marathon (Vickers & Vertosick 2016: non-elite marathoners fade more than 1.06–1.07 predicts), then moves towards your own fade, measured on pairs of your races. Older races are carried to today through the change in your speed at a fixed heart rate (Buchheit 2014); how much of that change reaches race speed (60%) is a Pulse assumption.",
      "Critical speed: CS/D′ with a fade beyond 30 min for 5K–half (Jones & Vanhatalo 2017). For the marathon, the share of CS you can hold comes from Smyth & Muniz-Pumares 2020 (about 93% for 2.5-hour finishers, 79% beyond 5 hours; Pulse interpolates linearly in between), adjusted by the share you actually held in your own marathons.",
      "Heart rate: the average fraction of max HR you hold in a race (your own races, else literature values), converted to pace through your HR–speed relation with cardiac drift.",
      "Training volume and pace (marathon only): Tanda 2011, pace (s/km) = 17.1 + 140·e^(−0.0053·km per week) + 0.55·mean training pace, over the last 8 weeks.",
      "Long runs (marathon only, no validated study): your HR–speed relation re-anchored on your long runs of 24 km or more from the last 8 weeks, read at your marathon race HR.",
      "Uncertainty of each method: its published error, plus more when the data are old, far from the race distance or run in the heat. It is then recalibrated on your own past races, each predicted only with the data available before it. Races at other distances count half. A method that proved too optimistic is slowed; one that proved too slow is sped up, but with twice the evidence required.",
      "Combination: a weighted average that accounts for the methods sharing data (races and CS rely on the same races; HR and long runs on the same HR–speed relation), so agreement between related methods is not counted twice. The correlations are a Pulse assumption.",
      "Physiological ceilings: faster than 94% of CS for the marathon, 99% for the half, or CS + D′/t for 5K/10K is treated as not credible (94% is a Pulse assumption: Smyth 2020 links starting above it to late slowdown). A method up to 3% beyond is held at the ceiling, further beyond it is excluded.",
      "Conservative when evidence is thin: the shown time moves from the central value towards the slow end of the 80% band, in proportion to the uncertainty on the optimistic side (no shift at ±2.5%, the 90th percentile at ±6%). As races confirm the methods, the shift shrinks.",
    ],
    formula: "Riegel: T₂ = T₁·(D₂/D₁)^k\nCS: t ≤ 30′: v = CS + D′/t;  marathon: v = f(T)·CS, f from Smyth & Muniz-Pumares 2020\nTanda: pace = 17.1 + 140·e^(−0.0053·K) + 0.55·P\nBlend: GLS on log-time, shown = central·e^(z·σ)",
    confidence:
      "Each method's weight, uncertainty and data are listed in the table on the Predictions page. The band narrows with recent races or tests close to the target distance, steady HR data and, for the marathon, 8 weeks of consistent logging.",
    garmin: "Shown next to Garmin's race predictor when available.",
    refs: ["Riegel 1981, Am Sci", "Vickers & Vertosick 2016, BMC Sports Sci Med Rehabil", "Smyth & Muniz-Pumares 2020, MSSE", "Tanda 2011, J Hum Sport Exerc", "Jones & Vanhatalo 2017, Sports Med", "Buchheit 2014, Front Physiol", "Ely et al. 2007, MSSE"],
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
      "Races are recognised automatically: standard distance (±2.5%), run continuously at an even pace with race-level HR, and not dominated by another effort (no longer continuous effort ≥ 3% faster within 60 days); Garmin's race tag and race-like names also count. You can override any activity.",
      "For each race, the prediction Pulse had computed in the week before is scaled to the exact distance run (Riegel, exponent 1.06) and compared with the result.",
      "No look-ahead: endurance coefficient, race HR fractions, critical speed and model bias at each date use only races and runs before it. Two exceptions: max HR is your current Garmin setting for every date (a trait that changes under 1 bpm a year), and the heat correction is fitted on your whole history.",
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
  workout_type: {
    id: "workout_type",
    name: "Workout type recognition",
    short: "What kind of session each run was (easy, long, threshold, VO2…), read from its structure and your own zones.",
    represents:
      "The training purpose a coach would see in the file: how much of the run was work, in which intensity domain, and in what pattern (one block, repetitions, surges, a progression). The same 4:00/km reps are VO2max work for one runner and threshold work for another: every boundary is a fraction of your critical speed (and LT1) as estimated on the date of the run, so the labels follow your fitness over time.",
    computed: [
      "Structure, from Garmin structured workouts first: laps marked active / recovery / rest are the repetitions (consecutive active laps are one rep, so auto-lap does not split a 3000 m rep).",
      "Otherwise from the 1 Hz grade-adjusted speed: 15-s smoothing over moving time (stops are ignored, a traffic light is not a recovery), then Otsu's threshold splits the run into a fast and a slow level. The run is structured only if the fast level is at least 10% faster than the slow one, so an easy run's natural variation never becomes 'intervals'. Bouts are the fast stretches (≥ 20 s; blocks of ≥ 2 min broken by < 40 s are joined). Strides: 8–45 s surges at ≥ 1.2× the run's median speed and ≥ 98% of CS.",
      "Intensity of each bout = its GAP / CS, with the Pulse zone boundaries: 0.75 (recovery), LT1 or 0.85 (steady), 0.93 (threshold), 1.02 CS (severe). Above CS is the severe domain, where VO2 climbs to its maximum: reps there are VO2max work; reps between 0.93 and 1.03 CS are threshold work.",
      "Heart rate as a second opinion for moderate efforts: when pace says 'steady' but the HR is below what your own HR-speed curve gives at the bottom of the steady zone, wind, GPS or hilly ground inflated the pace and the run stays easy.",
      "Long run: ≥ 90 min, or ≥ 70 min and ≥ 1.5× your median run of the previous 6 weeks (assumption: the long run is relative to your own volume).",
      "Type, first match wins: race / test (race recognition) → long run with ≥ 15 min (and ≥ 15% of it) in blocks at steady pace or faster → one dominant block (≥ 50% of the run or ≥ 20 min): tempo if ≥ 0.93 CS for ≥ 12 min, steady if ≥ LT1 for ≥ 15 min → repetition sets (≥ 3 reps of ≥ 45 s, or 2 of ≥ 6 min, recoveries ≥ 8% slower): hills if uphill ≥ 4%, fartlek if rep durations vary a lot (CV > 0.5), VO2 if ≥ 1.03 CS (short reps if ≤ 100 s), threshold if ≥ 0.93 CS, else steady → ≥ 6 reps of 20–45 s above CS (short reps) → progression (last quarter ≥ 6% faster than the first half and in the steady zone) → long run → easy + strides → recovery (< 0.75 CS, ≤ 55 min) → steady → easy.",
      "Each label carries a confidence from how far the deciding intensity is from the boundary that would change it (55–95%); guesses below 60% are shown with a dashed border and '?'. You can set the type by hand on the activity page; it is kept across updates.",
    ],
    confidence:
      "Most reliable for structured workouts and for runs on flat ground with a good GPS. Hilly routes (GAP), treadmill runs with an uncalibrated footpod, and very short bouts (HR lag) are the usual sources of error. Before your first critical-speed estimate, the earliest one is used as the scale.",
    garmin: "Garmin's 'training effect' label (Base, Tempo, Threshold, VO2max…) comes from the effect on its own load model; Pulse labels the session's structure instead.",
    refs: ["Seiler 2010, Int J Sports Physiol Perform", "Esteve-Lanao et al. 2007, J Strength Cond Res", "Poole et al. 2016, Med Sci Sports Exerc", "Jones et al. 2019, J Appl Physiol", "Billat 2001, Sports Med", "Otsu 1979, IEEE Trans SMC", "Minetti et al. 2002, J Appl Physiol"],
  },
};
