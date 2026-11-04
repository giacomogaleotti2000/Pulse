// Methods → Fundamentals: a long-form, plain-language guide to how Pulse works.
// Every number in it is read from the engine (estimates, model_params, predictions, trainings), so the
// explanation always describes the model as it actually ran on this athlete's data.

import { call } from "./api";
import { getLang } from "./i18n";

type Row = Record<string, any>;

const it = () => getLang() === "it";
const L = (en: string, itx: string) => (it() ? itx : en);

const pace = (mps?: number | null) => {
  if (!mps || mps <= 0 || !isFinite(mps)) return "–";
  const s = Math.round(1000 / mps);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const hms = (s?: number | null) => {
  if (!s || !isFinite(s)) return "–";
  const r = Math.round(s);
  const h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60), x = r % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
};
const n0 = (v?: number | null) => (v == null || !isFinite(v) ? "–" : String(Math.round(v)));
const n1 = (v?: number | null) => (v == null || !isFinite(v) ? "–" : v.toFixed(1).replace(".", it() ? "," : "."));
const pct = (v?: number | null, d = 0) => (v == null || !isFinite(v) ? "–" : `${(v * 100).toFixed(d).replace(".", it() ? "," : ".")}%`);
const parse = (s: any) => {
  try {
    return typeof s === "string" ? JSON.parse(s) : s ?? {};
  } catch {
    return {};
  }
};
const v = (x: any) => `<b class="gv">${x}</b>`;
const dec = (x?: number | null) => (x == null ? "–" : String(x).replace(".", it() ? "," : "."));
const CONF_NAMES: Record<string, [string, string]> = {
  cs: ["critical speed", "velocità critica"], lt2_hr: ["LT2 HR", "FC a LT2"], lt1: ["LT1", "LT1"], hrvt: ["DFA-α1 thresholds", "soglie DFA-α1"],
  predictions: ["predictions", "previsioni"], durability: ["durability", "durabilità"], zones: ["zones", "zone"], recovery: ["recovery", "recupero"],
};

const SRC: Record<string, [string, string]> = {
  fit: ["fitted on your maximal efforts", "calcolata sui tuoi sforzi massimali"],
  "fit capped by races": ["fitted on your efforts, then capped by what your races support", "calcolata sui tuoi sforzi, poi limitata da quanto dicono le gare"],
  "raised by training effort": ["fitted on your maximal efforts, then raised to contain a faster training effort", "calcolata sui tuoi sforzi massimali, poi alzata per contenere un allenamento più veloce"],
  races: ["taken from your best recent race (no plausible fit)", "presa dalla tua gara recente migliore (nessun calcolo plausibile)"],
};

export async function fundamentals(): Promise<string> {
  const [ov, pr, tr, ld, ac] = await Promise.all([
    call<Row>("overview"), call<Row>("predictions").catch((): Row => ({})), call<Row>("trainings").catch((): Row => ({})),
    call<Row>("load").catch((): Row => ({})), call<Row>("accuracy").catch((): Row => ({})),
  ]);
  const E: Record<string, Row> = Object.fromEntries((ov.latest_estimates ?? []).map((r: Row) => [r.metric, r]));
  const val = (m: string) => E[m]?.value as number | undefined;
  const P = parse(E.model_params?.detail);
  if (!P.cs_durations_s) return `<div class="card"><p>${L("Run a sync first: the guide reads its numbers from the engine.", "Fai prima una sincronizzazione: la guida legge i suoi numeri dal motore.")}</p></div>`;

  const cs = val("cs_mps");
  const csd = parse(E.cs_mps?.detail);
  const env: Row[] = csd.envelope ?? [];
  const sessions = new Set(env.map((e) => e.date));
  const fl = csd.floor;
  const dp = val("dprime_m");
  const mx = val("max_hr");
  const gmx = val("garmin_max_hr");
  const lt2 = val("lt2_hr"), lt2f = val("lt2_hr_fit"), glthr = val("garmin_lthr");
  const lt1 = E.lt1_hr, h1 = val("hrvt1_hr"), h2 = val("hrvt2_hr");
  const heat = E.heat_bpm_per_c;
  const eh = val("endurance_e_half"), em = val("endurance_e_marathon");
  const slope = val("hr_speed_slope");
  const lt2set = [lt2, lt2f, glthr, h2].filter((x): x is number => x != null && isFinite(x));
  const spread = lt2set.length > 1 ? Math.max(...lt2set) - Math.min(...lt2set) : null;
  const lt1lb = String(lt1?.method ?? "").includes("lower bound");
  const conf: Record<string, Row> = Object.fromEntries((tr.confidence ?? []).map((c: Row) => [c.metric, c]));
  const wk: Row[] = (tr.workouts ?? []).slice().sort((a: Row, b: Row) => b.rank_accuracy - a.rank_accuracy);
  const wname = (w: Row) => { const d = parse(w.data); return d.name ? (it() ? d.name.it : d.name.en) : w.id; };
  const day: Row = (ld.daily ?? []).at(-1) ?? {};
  const pdm = parse((pr.pred_detail ?? []).find((r: Row) => r.metric === "pred_marathon_s")?.detail);
  const ests: Row[] = (pdm.estimators ?? []).filter((e: Row) => !e.excluded);
  const bt: Row[] = (ac.backtest ?? []).filter((b: Row) => b.err_pct != null);
  const mae = bt.length ? bt.reduce((s, b) => s + Math.abs(b.err_pct), 0) / bt.length : null;
  const inside = bt.filter((b) => b.inside).length;
  const gate = P.cs_hr_gate as number[];
  const z = (P.zones as Row[]) ?? [];

  const S: [string, string, string][] = []; // id, title, html
  const add = (id: string, en: string, itx: string, html: string) => S.push([id, L(en, itx), html]);

  add("pipeline", "1. How Pulse works, in one page", "1. Come funziona Pulse, in una pagina", L(
    `<p>Pulse never copies a number from Garmin to show it as its own. It downloads your raw data (every run's FIT file, sampled once per second, plus daily HRV, sleep and resting HR) and rebuilds everything from there, with published physiology.</p>
     <ol>
      <li><b>Features</b>: each run is cleaned, resampled to 1 s and converted to grade-adjusted speed. From it Pulse extracts your best continuous efforts for every duration, steady stretches (to relate heart rate to pace), cardiac drift and efficiency.</li>
      <li><b>Models</b>: from the features of a rolling window it estimates your thresholds (critical speed, LT2 and LT1 heart rate), the heart-rate/pace relation, heat sensitivity, durability and race times.</li>
      <li><b>Timeline</b>: the models are re-run as of every week of your history, using only the data available on that date. This is what lets Pulse test itself honestly on your past races (the track record).</li>
      <li><b>Everything else</b>: zones, training load, form, workouts and their expected heart rates all read the <i>same</i> estimates. When critical speed changes, all of them move together: no page has its own private version of your physiology.</li>
     </ol>
     <p>Nothing here is tuned to a specific athlete: the same code and constants run for everyone, and the athlete only enters through their data. The constants and their sources are listed in the last section.</p>`,
    `<p>Pulse non copia mai un numero da Garmin per mostrarlo come suo. Scarica i dati grezzi (il file FIT di ogni corsa, un campione al secondo, più HRV notturna, sonno e FC a riposo) e ricostruisce tutto da lì, con la fisiologia pubblicata.</p>
     <ol>
      <li><b>Caratteristiche</b>: ogni corsa viene pulita, ricampionata a 1 s e convertita in velocità corretta per la pendenza. Da qui Pulse ricava i tuoi migliori sforzi continui per ogni durata, i tratti a ritmo costante (per legare FC e passo), la deriva cardiaca e l'efficienza.</li>
      <li><b>Modelli</b>: dalle caratteristiche di una finestra mobile stima le soglie (velocità critica, FC a LT2 e LT1), la relazione FC-passo, la sensibilità al caldo, la durabilità e i tempi di gara.</li>
      <li><b>Linea del tempo</b>: i modelli vengono ricalcolati per ogni settimana della tua storia usando solo i dati disponibili in quella data. È questo che permette a Pulse di mettersi alla prova onestamente sulle tue gare passate (lo storico di accuratezza).</li>
      <li><b>Tutto il resto</b>: zone, carico, forma, allenamenti e le FC attese leggono le <i>stesse</i> stime. Quando cambia la velocità critica si muovono tutti insieme: nessuna pagina ha una sua versione privata della tua fisiologia.</li>
     </ol>
     <p>Niente è tarato su un atleta specifico: lo stesso codice e le stesse costanti valgono per tutti, l'atleta entra solo attraverso i suoi dati. Costanti e fonti sono elencate nell'ultima sezione.</p>`));

  add("inputs", "2. The raw material: pace, hills and heart rate", "2. La materia prima: passo, salite e frequenza cardiaca", L(
    `<p><b>Grade-adjusted speed (GAP).</b> Running uphill costs more energy than the pace shows. Every second, speed is multiplied by the energy cost of running at that grade relative to flat ground (Minetti et al. 2002). All Pulse models use GAP, so a hilly run and a flat run at the same effort look the same.</p>
     <p><b>Max heart rate: ${v(n0(mx) + " bpm")}.</b> It is the value set on your Garmin (${n0(gmx)} bpm), because it is what you train with and because age formulas miss individuals by about 10 bpm (Tanaka et al. 2001). Max HR is a trait that changes by less than 1 bpm a year, while the watch's auto-detected value can wander, so the latest one applies to your whole history. It is capped at the highest HR ever recorded + 5 bpm, in case auto-detection overshoots. Max HR is used to recognise maximal efforts and races, and in the heart-rate race model and the load of activities without pace.</p>
     <p><b>Heart rate lags pace.</b> When you speed up, HR needs 1–3 minutes to catch up (longer above threshold). So a stretch is used to relate HR to pace only after ${v(n0(P.pre_s / 60) + " min")} already spent at that pace, and HR is read in the second half of the stretch.</p>
     <p><b>Heart rate drifts in long runs.</b> At constant pace HR keeps rising slowly (cardiac drift, Coyle & González-Alonso 2001: dehydration, heat, fatigue). The "fresh" HR/pace relation therefore uses only stretches within the first ${v(n0(P.fresh_s / 60) + " min")} of a run; drift is measured separately and added back where it matters (half and marathon).</p>
     <p><b>Heat.</b> Pulse measures how much your HR rises with temperature on your own runs: ${heat ? v(n1(heat.value) + " bpm/°C") + " " + (heat.method ?? "") : L("not enough data yet", "")}. HR-based estimates use HR corrected to cool conditions.</p>`,
    `<p><b>Velocità corretta per la pendenza (GAP).</b> Correre in salita costa più energia di quanto dica il passo. Ogni secondo la velocità viene moltiplicata per il costo energetico della corsa a quella pendenza rispetto al piano (Minetti et al. 2002). Tutti i modelli di Pulse usano la GAP, così una corsa collinare e una piatta allo stesso sforzo risultano uguali.</p>
     <p><b>FC massima: ${v(n0(mx) + " bpm")}.</b> È il valore impostato sul tuo Garmin (${n0(gmx)} bpm), perché è quello con cui ti alleni e perché le formule basate sull'età sbagliano di circa 10 bpm sul singolo (Tanaka et al. 2001). La FC max è una caratteristica che cambia meno di 1 bpm l'anno, mentre il valore rilevato automaticamente dall'orologio può oscillare, quindi l'ultimo vale per tutta la tua storia. Non può superare la FC più alta mai registrata + 5 bpm, nel caso il rilevamento automatico esageri. Serve a riconoscere sforzi massimali e gare, nel modello FC delle previsioni e nel carico delle attività senza passo.</p>
     <p><b>La FC è in ritardo sul passo.</b> Quando acceleri, la FC impiega 1–3 minuti ad adeguarsi (di più sopra soglia). Per questo un tratto serve a legare FC e passo solo dopo ${v(n0(P.pre_s / 60) + " min")} già passati a quel ritmo, e la FC si legge nella seconda metà del tratto.</p>
     <p><b>Nei lunghi la FC deriva.</b> A passo costante la FC continua a salire lentamente (deriva cardiaca, Coyle & González-Alonso 2001: disidratazione, caldo, fatica). La relazione FC-passo "a fresco" usa quindi solo i tratti nei primi ${v(n0(P.fresh_s / 60) + " min")} di corsa; la deriva viene misurata a parte e riaggiunta dove conta (mezza e maratona).</p>
     <p><b>Caldo.</b> Pulse misura sulle tue corse quanto sale la FC con la temperatura: ${heat ? v(n1(heat.value) + " bpm/°C") : "dati non ancora sufficienti"}. Le stime basate sulla FC usano la FC riportata a condizioni fresche.</p>`));

  add("cs", "3. Critical speed: the anchor of everything", "3. Velocità critica: l'àncora di tutto", L(
    `<p><b>What it is.</b> Critical speed (CS) is the boundary between efforts your body can stabilise (lactate and oxygen uptake level off) and efforts it cannot (they rise until you stop). It is the best field measure of the maximal metabolic steady state, close to LT2 (Jones et al. 2019). Above CS you spend a finite reserve, D′ (a distance); below it you don't. Together they describe your whole pace-duration curve: <span class="formula-inline">distance = CS × time + D′</span>.</p>
     <p><b>Yours now: ${v(pace(cs) + " /km")}</b> (band ${pace(E.cs_mps?.hi)}–${pace(E.cs_mps?.lo)}), D′ ${v(n0(dp) + " m")}, ${L(...(SRC[csd.source] ?? SRC.fit))}. ${env.length ? `It rests on ${env.length} durations from ${sessions.size} sessions in the last ${csd.window_days} days.` : ""} ${fl ? `The floor comes from ${fl.date}: ${pace(fl.value)} /km held for ${n0(fl.duration_s / 60)} min.` : ""}</p>
     <p><b>How it is found.</b></p>
     <ol>
      <li>For every run, the best <i>continuous</i> average pace for ${(P.cs_durations_s as number[]).map((d) => d / 60).join(", ")} minutes. Continuous means no 30-second stretch inside the window slower than ${pct(P.cont_min)} of its average: the best 12 minutes of an interval session are one repetition, never two halves joined by a recovery jog. The CS model describes constant-speed efforts (Hill 1993; Jones & Vanhatalo 2017), so mixing in recoveries would make it wrong.</li>
      <li>An effort counts as <i>maximal</i> when its average HR reaches ${pct(gate[1])} of max HR (${pct(gate[0])} for 5 minutes or less, because HR lags) or when it is a recognised race or test. The best maximal effort per duration forms the envelope, and a straight line through (time, distance) gives CS (slope) and D′ (intercept).</li>
      <li>The fit must be plausible: at least two sessions, at least one effort of ${n0(P.min_longest_s / 60)} minutes or more, and D′ between ${P.dprime_range_s[0]} and ${P.dprime_range_s[1]} seconds' worth of running at CS. Otherwise the window widens (${(P.cs_windows_d as number[]).join(" → ")} days).</li>
      <li><b>Every training effort is a constraint.</b> Any continuous effort you actually ran, maximal or not, must sit under the curve CS + D′/t. If one sits above it, the data contradict the fit, so CS is raised to the lowest value that contains it. A session that was not all-out gives only a lower bound: the true CS can be higher, and Trainings will then suggest the test that measures it.</li>
      <li>Cross-check with races: a fitted CS may exceed what your best race of the last year implies by at most ${pct(P.race_margin - 1)} plus ${pct(P.race_margin_per_month, 1)} per month since that race (fitness changes). A training-effort floor overrides that cap, because it is an observation.</li>
     </ol>
     <p><b>What depends on it.</b> Zones, LT2 heart rate, the load of every run, the paces of every workout, two of the five race-prediction methods and the heat model. If CS is off by 2%, all of them shift by about 2% in the same direction, which is why its confidence is shown on Overview and why the first workout suggested to refine the estimates is often a CS test.</p>`,
    `<p><b>Cos'è.</b> La velocità critica (CS) è il confine tra gli sforzi che il corpo riesce a stabilizzare (lattato e consumo di ossigeno si assestano) e quelli in cui non ci riesce (salgono finché ti fermi). È la migliore misura da campo del massimo stato stazionario metabolico, vicina alla LT2 (Jones et al. 2019). Sopra la CS consumi una riserva finita, D′ (una distanza); sotto no. Insieme descrivono tutta la tua curva passo-durata: <span class="formula-inline">distanza = CS × tempo + D′</span>.</p>
     <p><b>La tua ora: ${v(pace(cs) + " /km")}</b> (banda ${pace(E.cs_mps?.hi)}–${pace(E.cs_mps?.lo)}), D′ ${v(n0(dp) + " m")}, ${L(...(SRC[csd.source] ?? SRC.fit))}. ${env.length ? `Si basa su ${env.length} durate da ${sessions.size} sedute negli ultimi ${csd.window_days} giorni.` : ""} ${fl ? `Il minimo viene dal ${fl.date}: ${pace(fl.value)} /km tenuti per ${n0(fl.duration_s / 60)} minuti.` : ""}</p>
     <p><b>Come si trova.</b></p>
     <ol>
      <li>Per ogni corsa, il miglior passo medio <i>continuo</i> su ${(P.cs_durations_s as number[]).map((d) => d / 60).join(", ")} minuti. Continuo significa che nessun tratto di 30 secondi dentro la finestra scende sotto la soglia di ${pct(P.cont_min)} della sua media: i migliori 12 minuti di una seduta di ripetute sono una ripetuta, mai due metà unite da un recupero. Il modello CS descrive sforzi a velocità costante (Hill 1993; Jones & Vanhatalo 2017), quindi mescolarci i recuperi lo renderebbe sbagliato.</li>
      <li>Uno sforzo conta come <i>massimale</i> quando la FC media raggiunge la soglia di ${pct(gate[1])} della FC max (${pct(gate[0])} fino a 5 minuti, perché la FC è in ritardo) oppure quando è una gara o un test riconosciuti. Il miglior sforzo massimale per ogni durata forma l'inviluppo, e una retta sui punti (tempo, distanza) dà la CS (pendenza) e D′ (intercetta).</li>
      <li>Il calcolo deve essere plausibile: almeno due sedute, almeno uno sforzo di ${n0(P.min_longest_s / 60)} minuti o più, e un D′ tra ${P.dprime_range_s[0]} e ${P.dprime_range_s[1]} secondi di corsa alla CS. Altrimenti la finestra si allarga (${(P.cs_windows_d as number[]).join(" → ")} giorni).</li>
      <li><b>Ogni allenamento è un vincolo.</b> Qualsiasi sforzo continuo che hai corso davvero, massimale o no, deve stare sotto la curva CS + D′/t. Se uno sta sopra, i dati contraddicono il calcolo, quindi la CS viene alzata al valore minimo che lo contiene. Una seduta non a tutta dà solo un minimo: la CS vera può essere più alta, e Allenamenti suggerisce il test che la misura.</li>
      <li>Verifica con le gare: una CS calcolata può superare quella implicita nella tua gara migliore dell'ultimo anno al massimo di ${pct(P.race_margin - 1)} più ${pct(P.race_margin_per_month, 1)} al mese da quella gara (la forma cambia). Un minimo da allenamento prevale su questo limite, perché è un'osservazione.</li>
     </ol>
     <p><b>Cosa ne dipende.</b> Zone, FC a LT2, il carico di ogni corsa, i ritmi di ogni allenamento, due dei cinque metodi di previsione e il modello del caldo. Se la CS sbaglia del 2%, tutti si spostano di circa il 2% nella stessa direzione: per questo la sua affidabilità è in Panoramica, e il primo allenamento suggerito per affinare le stime è spesso un test della CS.</p>`));

  add("hr", "4. Heart-rate thresholds: LT2, LT1 and DFA-α1", "4. Soglie in frequenza cardiaca: LT2, LT1 e DFA-α1", L(
    `<p><b>HR–pace relation.</b> On flat steady stretches (≥ ${n0(P.seg_min_s / 60)} min, pace varying less than ${pct(P.seg_cv_max)}, after a ${n0(P.warmup_s / 60)}-min warm-up, fresh and with HR caught up as described above) Pulse fits a straight line HR = a + b × pace. Your slope now: ${v(n1(slope) + " bpm per m/s")}. It converts any pace into an expected HR and back: that is how zones get HR bounds and workouts get expected HRs.</p>
     <p><b>LT2 heart rate: ${v(n0(lt2) + " bpm")}</b>, the median HR of stretches run at 95–103% of CS. Cross-check from the line extrapolated to CS: ${n0(lt2f)} bpm. Garmin's own LTHR: ${n0(glthr)} bpm; DFA-α1 HRVT2: ${n0(h2)} bpm. ${spread == null ? "" : spread <= 6 ? `They agree within ${n0(spread)} bpm, a sign that CS and the HR relation are consistent.` : `They span ${n0(spread)} bpm: at least one of them rests on thin data (see its confidence), and the spread is the honest uncertainty on your threshold HR.`}</p>
     <p><b>LT1 / aerobic threshold.</b> On steady long runs (45 min or more), efficiency in the second half is compared with the first (Pa:HR decoupling). Below LT1 the body holds steady; above it decoupling grows. LT1 is the HR where decoupling crosses 5% (Friel; Uphill Athlete). Now: ${lt1 ? (lt1lb ? "≥ " : "") + v(n0(lt1.value) + " bpm") + (lt1lb ? " (lower bound)" : "") : "–"}. If no long run crossed 5%, only a lower bound is honest, and it is flagged when it lands above 90% of CS (then it measures durability, not LT1).</p>
     <p><b>DFA-α1</b> (with a chest strap and "Log HRV" on): the beat-to-beat pattern changes at the thresholds, α1 = 0.75 near LT1 and 0.50 near LT2 (Gronwald et al. 2020; Rogers et al. 2021). Now: HRVT1 ${n0(h1)} bpm, HRVT2 ${n0(h2)} bpm. α1 also falls with fatigue and heat, so it is shown next to, not instead of, the other methods.</p>`,
    `<p><b>Relazione FC-passo.</b> Sui tratti piani e costanti (≥ ${n0(P.seg_min_s / 60)} min, passo che varia meno del ${pct(P.seg_cv_max)}, dopo ${n0(P.warmup_s / 60)} minuti di riscaldamento, a fresco e con la FC già adeguata come sopra) Pulse adatta una retta FC = a + b × passo. La tua pendenza ora: ${v(n1(slope) + " bpm per m/s")}. Converte qualsiasi passo in una FC attesa e viceversa: così le zone ricevono i limiti in FC e gli allenamenti le FC attese.</p>
     <p><b>FC a LT2: ${v(n0(lt2) + " bpm")}</b>, la mediana della FC nei tratti corsi al 95–103% della CS. Verifica dalla retta estesa fino alla CS: ${n0(lt2f)} bpm. La LTHR di Garmin: ${n0(glthr)} bpm; HRVT2 dal DFA-α1: ${n0(h2)} bpm. ${spread == null ? "" : spread <= 6 ? `Concordano entro ${n0(spread)} bpm, segno che CS e relazione FC sono coerenti.` : `Coprono ${n0(spread)} bpm: almeno uno si basa su pochi dati (vedi la sua affidabilità), e questa dispersione è l'incertezza onesta sulla tua FC di soglia.`}</p>
     <p><b>LT1 / soglia aerobica.</b> Nei lunghi costanti (45 minuti o più) l'efficienza della seconda metà viene confrontata con la prima (disaccoppiamento Pa:HR). Sotto la LT1 il corpo tiene; sopra il disaccoppiamento cresce. La LT1 è la FC in cui il disaccoppiamento supera il 5% (Friel; Uphill Athlete). Ora: ${lt1 ? (lt1lb ? "≥ " : "") + v(n0(lt1.value) + " bpm") + (lt1lb ? " (limite inferiore)" : "") : "–"}. Se nessun lungo ha superato il 5%, l'unica cosa onesta è un limite inferiore, segnalato quando cade sopra il 90% della CS (allora misura la durabilità, non la LT1).</p>
     <p><b>DFA-α1</b> (con fascia cardio e "Registra HRV" attivo): lo schema battito-battito cambia alle soglie, α1 = 0,75 vicino alla LT1 e 0,50 vicino alla LT2 (Gronwald et al. 2020; Rogers et al. 2021). Ora: HRVT1 ${n0(h1)} bpm, HRVT2 ${n0(h2)} bpm. α1 scende anche con fatica e caldo, quindi è mostrato accanto agli altri metodi, non al loro posto.</p>`));

  add("runs", "5. Intervals, easy runs, long runs and races: what each one teaches", "5. Ripetute, lenti, lunghi e gare: cosa insegna ciascuno", `
    <div class="table-wrap"><table><thead><tr><th>${L("Run type", "Tipo di corsa")}</th><th>${L("What Pulse reads from it", "Cosa ne ricava Pulse")}</th><th>${L("What it does not use it for", "Per cosa non la usa")}</th></tr></thead><tbody>
      <tr><td><b>${L("Intervals", "Ripetute")}</b></td><td>${L("Each repetition as a continuous effort: a point of the best-effort curve, maximal if HR says so, and in any case a floor under CS. Steady stretches inside long reps feed the HR–pace relation.", "Ogni ripetuta come sforzo continuo: un punto della curva dei migliori sforzi, massimale se la FC lo dice, e in ogni caso un minimo sotto la CS. I tratti costanti dentro le ripetute lunghe alimentano la relazione FC-passo.")}</td><td>${L("Windows that include recoveries; the start of each rep, when HR has not caught up.", "Finestre che includono i recuperi; l'inizio di ogni ripetuta, quando la FC non si è ancora adeguata.")}</td></tr>
      <tr><td><b>${L("Easy runs", "Lenti")}</b></td><td>${L("The low end of the HR–pace line, aerobic efficiency (pace at your reference HR), resting signals for load and recovery.", "La parte bassa della retta FC-passo, l'efficienza aerobica (passo alla tua FC di riferimento), il carico e il recupero.")}</td><td>${L("Critical speed: an easy run never limits it.", "La velocità critica: un lento non la limita mai.")}</td></tr>
      <tr><td><b>${L("Long runs", "Lunghi")}</b></td><td>${L("Durability (where efficiency starts to drop), decoupling (LT1), cardiac drift (added to half and marathon HR predictions), and the long-run marathon method.", "Durabilità (dove l'efficienza inizia a calare), disaccoppiamento (LT1), deriva cardiaca (aggiunta alle previsioni FC di mezza e maratona), e il metodo dei lunghi per la maratona.")}</td><td>${L(`The fresh HR–pace relation after minute ${n0(P.fresh_s / 60)}, which would carry drift.`, `La relazione FC-passo a fresco dopo il minuto ${n0(P.fresh_s / 60)}, che conterrebbe la deriva.`)}</td></tr>
      <tr><td><b>${L("Races and tests", "Gare e test")}</b></td><td>${L("Maximal efforts by definition: they anchor CS, calibrate your own race HR, your fade over long distances and the error of every prediction method.", "Sforzi massimali per definizione: ancorano la CS, calibrano la tua FC di gara, il tuo calo sulle lunghe distanze e l'errore di ogni metodo di previsione.")}</td><td>${L("A race you did not run all-out: mark it as 'Not a race' on its page, otherwise it makes the models look too optimistic.", "Una gara non corsa a tutta: segnala 'Non è una gara' nella sua pagina, altrimenti fa sembrare i modelli troppo ottimisti.")}</td></tr>
    </tbody></table></div>
    <p>${L(`<b>How races are recognised.</b> A standard distance (±2.5%), run continuously at an even pace, with an average HR typical of racing (${Object.entries(P.race_hr_min).map(([k, x]) => `${k} ≥ ${pct(x as number)}`).join(", ")} of max), and a performance check: if within ${P.dominance_days} days you ran a longer continuous effort ${pct(P.dominance_margin - 1)} faster, it was not maximal. Garmin's race tag, race-like names and your own overrides also count.`, `<b>Come si riconoscono le gare.</b> Una distanza standard (±2,5%), corsa senza soste a ritmo regolare, con una FC media tipica di gara (${Object.entries(P.race_hr_min).map(([k, x]) => `${k} ≥ ${pct(x as number)}`).join(", ")} della max), e un controllo sulla prestazione: se entro ${P.dominance_days} giorni hai corso uno sforzo continuo più lungo e più veloce di almeno ${pct(P.dominance_margin - 1)}, non era massimale. Contano anche il tag gara di Garmin, i nomi tipo "gara" e le tue correzioni manuali.`)}</p>`);

  add("zones", "6. Zones", "6. Zone", `
    <p>${L("Zones are fractions of critical speed, so they sit in the same physiological domain for every athlete; their HR bounds come from your HR–pace line. When LT1 is measured with confidence (75–90% of CS), it becomes the Z2/Z3 boundary.", "Le zone sono frazioni della velocità critica, quindi cadono nello stesso dominio fisiologico per ogni atleta; i limiti in FC vengono dalla tua retta FC-passo. Quando la LT1 è misurata con sicurezza (75–90% della CS), diventa il confine Z2/Z3.")}</p>
    <div class="table-wrap"><table><thead><tr><th>${L("Zone", "Zona")}</th><th class="num">% CS</th><th class="num">${L("Pace now", "Passo ora")}</th></tr></thead><tbody>
      ${z.map((r) => `<tr><td>${r.zone}</td><td class="num">${pct(r.lo)}–${r.hi ? pct(r.hi) : "…"}</td><td class="num">${!r.hi ? `< ${pace(cs! * r.lo)}` : !r.lo ? `> ${pace(cs! * r.hi)}` : `${pace(cs! * r.hi)}–${pace(cs! * r.lo)}`}</td></tr>`).join("")}
    </tbody></table></div>`);

  add("load", "7. Training load, fitness, fatigue and form", "7. Carico, fitness, fatica e forma", L(
    `<p>Each run's load is how hard it was relative to <i>your</i> threshold: every second counts (GAP / CS)², so one hour at CS = 100 points (the rTSS logic of Coggan's TSS). Activities without pace (gym, swim) use Banister's TRIMP from heart-rate reserve, converted to the same scale with a factor fitted on your runs that have both.</p>
     <p>Fitness (CTL) is the ${P.ctl_days}-day weighted average of daily load, fatigue (ATL) the ${P.atl_days}-day one, form (TSB) yesterday's fitness minus fatigue (Banister 1991). ACWR = fatigue / fitness flags spikes (Gabbett 2016); monotony and strain (Foster 1998) flag heavy weeks that are too uniform. Now: fitness ${v(n0(day.ctl))}, fatigue ${v(n0(day.atl))}, form ${v(n0(day.tsb))}, ACWR ${v(n1(day.acwr))}.</p>
     <p>Because load uses CS, an underestimated CS makes every run look harder. That is one more reason the engine raises CS when your training proves it is faster.</p>`,
    `<p>Il carico di ogni corsa misura quanto è stata dura rispetto alla <i>tua</i> soglia: ogni secondo vale (GAP / CS)², quindi un'ora alla CS = 100 punti (la logica rTSS del TSS di Coggan). Le attività senza passo (palestra, nuoto) usano il TRIMP di Banister dalla riserva di FC, convertito sulla stessa scala con un fattore stimato sulle tue corse che hanno entrambi.</p>
     <p>La fitness (CTL) è la media pesata del carico giornaliero su ${P.ctl_days} giorni, la fatica (ATL) su ${P.atl_days}, la forma (TSB) è la fitness di ieri meno la fatica (Banister 1991). L'ACWR = fatica / fitness segnala i picchi (Gabbett 2016); monotonia e strain (Foster 1998) segnalano settimane pesanti e troppo uniformi. Ora: fitness ${v(n0(day.ctl))}, fatica ${v(n0(day.atl))}, forma ${v(n0(day.tsb))}, ACWR ${v(n1(day.acwr))}.</p>
     <p>Poiché il carico usa la CS, una CS sottostimata fa sembrare più dura ogni corsa. È un motivo in più per cui il motore alza la CS quando gli allenamenti dimostrano che è più veloce.</p>`));

  add("recovery", "8. Overnight recovery", "8. Recupero notturno", L(
    `<p>Each morning, last night's HRV (log-transformed), resting HR and sleep are compared with your own 60-day baseline (Plews et al. 2013; Kiviniemi et al. 2007), not with population norms. The score is 60 + ${P.readiness_w[0]}·z(HRV) ${P.readiness_w[1]}·z(RHR) + ${P.readiness_w[2]}·z(sleep); the weights are re-fitted to how your runs actually went when there is enough data. It describes autonomic recovery, not muscle fatigue, so form and yesterday's load are shown next to it rather than mixed in.</p>`,
    `<p>Ogni mattina l'HRV della notte (in logaritmo), la FC a riposo e il sonno vengono confrontati con la tua base degli ultimi 60 giorni (Plews et al. 2013; Kiviniemi et al. 2007), non con valori di popolazione. Il punteggio è 60 + ${P.readiness_w[0]}·z(HRV) ${P.readiness_w[1]}·z(FC riposo) + ${P.readiness_w[2]}·z(sonno); i pesi vengono ristimati su come sono andate davvero le tue corse quando i dati bastano. Descrive il recupero del sistema nervoso, non la fatica muscolare, quindi forma e carico di ieri sono mostrati accanto, non mescolati.</p>`));

  add("predictions", "9. Race predictions", "9. Previsioni di gara", L(
    `<p>Five independent methods each give a time and an uncertainty, then they are combined. None is trusted blindly: each one's uncertainty starts from its published error and is then corrected by how wrong it actually was on your past races, each predicted using only the data available before it.</p>
     <ul>
      <li><b>Recent races</b>: Riegel's formula, exponent ${P.k_prior.short} up to the half and ${P.k_prior.marathon} for the marathon (Riegel 1981; Vickers & Vertosick 2016), moving towards your own fade.</li>
      <li><b>Critical speed</b>: CS + D′/t up to 30 minutes, then a fade calibrated on your own half and marathon races (now E = ${n1(eh! * 100)}% / ${n1(em! * 100)}% per log-unit of time). For the marathon, the share of CS you can hold depends on the finish time (Smyth & Muniz-Pumares 2020).</li>
      <li><b>Heart rate</b>: the fraction of max HR runners hold in a race (literature, then your own races), turned into pace by your HR–pace line plus your drift.</li>
      <li><b>Training volume and pace</b> (marathon): Tanda 2011, from weekly km and average training pace of the last 8 weeks.</li>
      <li><b>Long runs</b> (marathon): your HR–pace line re-anchored on your recent long runs, read at marathon race HR. No validated study: its weight has to be earned by its track record.</li>
     </ul>
     <p><b>Combination.</b> A weighted average on log-time in which methods that share data (races and CS; HR and long runs) are not counted twice (correlations ${P.rho_in} within, ${P.rho_out} between families, a Pulse assumption). Physiological ceilings exclude anything faster than ${pct(P.cap_frac.marathon)} of CS for the marathon and ${pct(P.cap_frac.half)} for the half. When the methods have not yet proven they are not optimistic for you, the shown time moves towards the slow end of the band.</p>
     ${ests.length ? `<p><b>Your marathon now: ${v(hms(pdm.t))}</b> (central ${hms(pdm.central_s)}). Weights: ${ests.map((e) => `${e.label} ${pct(e.weight)} (${hms(e.t)})`).join(", ")}.</p>` : ""}
     <p><b>Track record</b>: ${bt.length ? `average error ${v(n1(mae) + "%")} on ${bt.length} past races, with ${inside} of ${bt.length} inside the band.` : "no races yet."} A race you did not run all-out counts as a large "error": mark it as not a race and the track record measures the models, not the day.</p>`,
    `<p>Cinque metodi indipendenti danno ciascuno un tempo e un'incertezza, poi vengono combinati. Nessuno è creduto alla cieca: l'incertezza di ognuno parte dal suo errore pubblicato e viene poi corretta da quanto ha sbagliato davvero sulle tue gare passate, ciascuna prevista solo con i dati disponibili prima.</p>
     <ul>
      <li><b>Gare recenti</b>: formula di Riegel, esponente ${dec(P.k_prior.short)} fino alla mezza e ${dec(P.k_prior.marathon)} per la maratona (Riegel 1981; Vickers & Vertosick 2016), che si sposta verso il tuo calo reale.</li>
      <li><b>Velocità critica</b>: CS + D′/t fino a 30 minuti, poi un calo calibrato sulle tue mezze e maratone (ora E = ${n1(eh! * 100)}% / ${n1(em! * 100)}% per unità logaritmica di tempo). Per la maratona, la quota di CS sostenibile dipende dal tempo finale (Smyth & Muniz-Pumares 2020).</li>
      <li><b>Frequenza cardiaca</b>: la frazione di FC max che i runner tengono in gara (letteratura, poi le tue gare), trasformata in passo dalla tua retta FC-passo più la tua deriva.</li>
      <li><b>Volume e ritmo di allenamento</b> (maratona): Tanda 2011, da km settimanali e passo medio delle ultime 8 settimane.</li>
      <li><b>Lunghi</b> (maratona): la tua retta FC-passo riancorata sui lunghi recenti, letta alla FC di gara in maratona. Nessuno studio validato: il suo peso deve guadagnarselo con lo storico.</li>
     </ul>
     <p><b>Combinazione.</b> Una media pesata sul logaritmo del tempo in cui i metodi che condividono dati (gare e CS; FC e lunghi) non vengono contati due volte (correlazioni ${dec(P.rho_in)} nella stessa famiglia, ${dec(P.rho_out)} tra famiglie, un'ipotesi di Pulse). Limiti fisiologici escludono tutto ciò che supera ${pct(P.cap_frac.marathon)} della CS in maratona e ${pct(P.cap_frac.half)} in mezza. Finché i metodi non hanno dimostrato di non essere ottimisti per te, il tempo mostrato si sposta verso il lato lento della banda.</p>
     ${ests.length ? `<p><b>La tua maratona ora: ${v(hms(pdm.t))}</b> (centrale ${hms(pdm.central_s)}). Pesi: ${ests.map((e) => `${e.label} ${pct(e.weight)} (${hms(e.t)})`).join(", ")}.</p>` : ""}
     <p><b>Storico</b>: ${bt.length ? `errore medio ${v(n1(mae) + "%")} su ${bt.length} gare passate, ${inside} su ${bt.length} dentro la banda.` : "ancora nessuna gara."} Una gara non corsa a tutta conta come un grosso "errore": segnalala come non gara e lo storico misurerà i modelli, non la giornata.</p>`));

  const top = wk.slice(0, 3);
  add("trainings", "10. Suggested workouts", "10. Allenamenti consigliati", L(
    `<p>Each estimate gets a confidence score from its data: how recent, how many sessions, how wide the band, whether it rests on an assumption. Now: ${Object.values(conf).map((c) => `${L(...(CONF_NAMES[c.metric] ?? [c.metric, c.metric]))} ${n0(c.score)}/100`).join(", ")}.</p>
     <p>Each missing piece (a "gap") names the sessions that would fill it, for example a 20-minute time trial when CS is extrapolated from short efforts or held up by a training floor. Workouts are then ranked for four goals (refine the estimates, build, maintain, recover) using how much confidence they would add, your current form, recovery and ACWR. Paces come from CS and expected HRs from your HR–pace line, so a workout is always consistent with the numbers on every other page.${top.length ? ` Top picks to refine the estimates now: ${top.map(wname).join(", ")}.` : ""}</p>`,
    `<p>Ogni stima riceve un punteggio di affidabilità dai suoi dati: quanto sono recenti, quante sedute, quanto è larga la banda, se si basa su un'ipotesi. Ora: ${Object.values(conf).map((c) => `${L(...(CONF_NAMES[c.metric] ?? [c.metric, c.metric]))} ${n0(c.score)}/100`).join(", ")}.</p>
     <p>Ogni pezzo mancante (una "lacuna") indica le sedute che lo colmano, per esempio una prova da 20 minuti quando la CS è estrapolata da sforzi brevi o sostenuta da un minimo da allenamento. Gli allenamenti vengono poi ordinati per quattro obiettivi (affinare le stime, costruire, mantenere, recuperare) in base a quanta affidabilità aggiungono, alla forma, al recupero e all'ACWR. I passi vengono dalla CS e le FC attese dalla tua retta FC-passo, quindi un allenamento è sempre coerente con i numeri delle altre pagine.${top.length ? ` Le prime scelte per affinare le stime adesso: ${top.map(wname).join(", ")}.` : ""}</p>`));

  const A: [string, string, string, string][] = [
    [L("Max HR", "FC max"), `${n0(mx)} bpm`, L("Garmin setting, capped at highest recorded + 5 bpm", "impostazione Garmin, non oltre la massima registrata + 5 bpm"), L("Race recognition, maximal-effort gate, HR predictions shift", "Riconoscimento gare, soglia di sforzo massimale, previsioni FC si spostano")],
    [L("Maximal-effort HR gate", "Soglia FC sforzo massimale"), `${pct(gate[0])} / ${pct(gate[1])}`, L("HR kinetics: mean HR of a 3–20 min all-out effort", "Cinetica della FC: FC media di uno sforzo a tutta di 3–20 min"), L("Too low: submaximal efforts tilt CS; too high: few points", "Troppo bassa: sforzi non massimali falsano la CS; troppo alta: pochi punti")],
    [L("Continuity", "Continuità"), pct(P.cont_min), L("CS model assumes constant-speed efforts (Jones & Vanhatalo 2017)", "Il modello CS presuppone sforzi a velocità costante (Jones & Vanhatalo 2017)"), L("Recoveries would leak into efforts", "I recuperi entrerebbero negli sforzi")],
    [L("D′ plausible range", "Intervallo plausibile di D′"), `${P.dprime_range_s[0]}–${P.dprime_range_s[1]} s ${L("at CS", "alla CS")}`, L("Typical 100–300 m in trained runners", "Tipico 100–300 m nei runner allenati"), L("Rejects tempo-only envelopes", "Scarta inviluppi fatti solo di corse a ritmo")],
    [L("Fresh HR window", "Finestra FC a fresco"), `${n0(P.fresh_s / 60)} min`, "Coyle & González-Alonso 2001", L("Drift would make you look less fit", "La deriva ti farebbe sembrare meno in forma")],
    [L("HR lag allowance", "Tempo di adeguamento FC"), `${n0(P.pre_s / 60)} min`, L("HR kinetics", "Cinetica della FC"), L("Early-rep HR would be too low for the pace", "La FC a inizio ripetuta sarebbe troppo bassa per il passo")],
    [L("Race HR fractions", "Frazioni FC di gara"), Object.entries(P.race_hr_frac).map(([k, x]) => `${k} ${pct((x as number[])[0])}`).join(", "), L("Race-HR literature, then your own races", "Letteratura sulla FC di gara, poi le tue gare"), L("HR race prediction", "Previsione FC")],
    [L("Marathon ceiling", "Limite maratona"), `${pct(P.cap_frac.marathon)} CS`, L("Smyth & Muniz-Pumares 2020 (Pulse assumption as a hard cap)", "Smyth & Muniz-Pumares 2020 (come limite rigido è un'ipotesi di Pulse)"), L("Excludes implausibly fast predictions", "Esclude previsioni troppo veloci")],
    [L("Carry-over of fitness to races", "Trasferimento della forma alla gara"), pct(P.gamma), L("Buchheit 2014 (strength is a Pulse assumption)", "Buchheit 2014 (l'intensità è un'ipotesi di Pulse)"), L("How much older races are updated", "Quanto vengono aggiornate le gare vecchie")],
    [L("Method correlations", "Correlazioni tra metodi"), `${dec(P.rho_in)} / ${dec(P.rho_out)}`, L("Pulse assumption", "Ipotesi di Pulse"), L("How much agreement between methods narrows the band", "Quanto l'accordo tra metodi stringe la banda")],
    [L("Race dominance check", "Controllo di dominanza gare"), `${P.dominance_days} d, ${pct(P.dominance_margin - 1)}`, L("Fitness rarely changes more in two months", "La forma raramente cambia di più in due mesi"), L("Which runs count as races", "Quali corse contano come gare")],
    [L("Load time constants", "Costanti di tempo del carico"), `${P.ctl_days} / ${P.atl_days} d`, "Banister 1991; Coggan", L("Fitness, fatigue, form", "Fitness, fatica, forma")],
  ];
  add("assumptions", "11. Assumptions, sources and limits", "11. Ipotesi, fonti e limiti", `
    <p>${L("Every constant the engine uses, its current value, where it comes from and what moves if it is wrong. Values marked 'Pulse assumption' have no direct study behind them: they are checked only by the track record on real races.", "Ogni costante del motore, il suo valore attuale, da dove viene e cosa si sposta se è sbagliata. I valori indicati come 'ipotesi di Pulse' non hanno uno studio diretto alle spalle: sono verificati solo dallo storico sulle gare reali.")}</p>
    <div class="table-wrap"><table><thead><tr><th>${L("Assumption", "Ipotesi")}</th><th class="num">${L("Value", "Valore")}</th><th>${L("Source", "Fonte")}</th><th>${L("If wrong, it affects", "Se è sbagliata, influisce su")}</th></tr></thead>
      <tbody>${A.map((r) => `<tr><td>${r[0]}</td><td class="num">${r[1]}</td><td>${r[2]}</td><td style="color:var(--text-2)">${r[3]}</td></tr>`).join("")}</tbody></table></div>
    <p>${L("<b>Limits.</b> Garmin's optical HR can be noisy (a chest strap is better for HR models and required for DFA-α1); GPS pace is noisy on tracks and under trees; weather comes from the nearest station at the start of the run. Estimates are only as fresh as your hardest recent efforts: without a maximal effort in the last months, CS can only be bounded from below.", "<b>Limiti.</b> La FC ottica di Garmin può essere rumorosa (la fascia è migliore per i modelli FC e necessaria per DFA-α1); il passo GPS è rumoroso in pista e sotto gli alberi; il meteo viene dalla stazione più vicina all'inizio della corsa. Le stime sono aggiornate quanto i tuoi sforzi duri più recenti: senza uno sforzo massimale negli ultimi mesi, la CS si può solo limitare dal basso.")}</p>`);

  return `<div class="card guide"><h3>${L("Fundamentals: how Pulse works", "Fondamenti: come funziona Pulse")}</h3>
    <p class="muted">${L("A guided tour of the engine. Numbers in bold are your current values, read live from the models.", "Una visita guidata al motore. I numeri in grassetto sono i tuoi valori attuali, letti in tempo reale dai modelli.")}</p>
    <div class="guide-toc">${S.map(([id, title]) => `<a href="#g-${id}" data-gtoc="${id}">${title}</a>`).join("")}</div>
    ${S.map(([id, title, html], i) => `<details class="guide-sec" id="g-${id}" ${i === 0 ? "open" : ""}><summary>${title}</summary><div class="guide-body">${html}</div></details>`).join("")}
  </div>
  <h3 class="sub" style="margin:22px 0 10px">${L("Every metric in detail", "Ogni metrica nel dettaglio")}</h3>`;
}
