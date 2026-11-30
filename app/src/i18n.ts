// English / Italian. English strings are the keys; missing keys fall back to English.

export type Lang = "en" | "it";

let lang: Lang = (() => {
  try {
    return (localStorage.getItem("pulse.lang") as Lang) || (navigator.language.startsWith("it") ? "it" : "en");
  } catch {
    return "en";
  }
})();

export const getLang = () => lang;
export function setLang(l: Lang) {
  lang = l;
  try {
    localStorage.setItem("pulse.lang", l);
  } catch {}
}

export function t(s: string): string {
  return lang === "it" ? IT[s] ?? s : s;
}

/** Translate static text nodes in a freshly rendered subtree (exact matches, trimmed). */
export function translateDom(root: HTMLElement) {
  if (lang === "en") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walker.nextNode())) {
    const raw = n.nodeValue ?? "";
    const key = raw.trim();
    if (key && IT[key]) n.nodeValue = raw.replace(key, IT[key]);
  }
}

const IT: Record<string, string> = {
  // navigation
  Calendar: "Calendario", Overview: "Panoramica", Thresholds: "Soglie", Zones: "Zone", Activities: "Attività", Body: "Corpo", Lab: "Laboratorio", Methods: "Metodi",
  Marathon: "Maratona", days: "giorni", "Update data": "Aggiorna dati", "Syncing…": "Sincronizzazione…", "Loading…": "Caricamento…", Close: "Chiudi",
  data: "dati", "← Activities": "← Attività",
  // sections and cards
  "Race predictions": "Previsioni gara", Training: "Allenamento", "Recent runs": "Corse recenti", Evidence: "Evidenze",
  "Weekly running volume": "Volume settimanale di corsa", "Intensity distribution, last 8 weeks": "Distribuzione dell'intensità, ultime 8 settimane",
  "Critical speed over time": "Velocità critica nel tempo", "LT2 heart rate vs Garmin LTHR": "FC a LT2 vs LTHR Garmin",
  "Critical power vs Garmin FTP": "Potenza critica vs FTP Garmin", "Pace at": "Passo a",
  "HR vs GAP pace · steady segments, 60 days": "FC vs passo GAP · segmenti costanti, 60 giorni",
  "Long runs · decoupling vs HR": "Lunghi · decoupling vs FC", "DFA-α1 vs HR · last 30 days": "DFA-α1 vs FC · ultimi 30 giorni",
  "Personal zones": "Zone personali", "How these differ from Garmin's": "Differenze rispetto a Garmin", "Marathon pacing context": "Contesto per il passo maratona",
  "Pace · heart rate · elevation": "Passo · frequenza cardiaca · altimetria", Route: "Percorso", "Efficiency (EF) · GAP / HR": "Efficienza (EF) · GAP / FC", "1st half": "1ª metà", "2nd half": "2ª metà", decoupling: "decoupling", "your 28-day median": "la tua mediana a 28 giorni", "28-day median": "mediana 28 gg", "Not enough moving data with heart rate.": "Dati in movimento con FC insufficienti.", "EF in m/min per bpm, from 2-minute averages of GAP and heart rate. Higher means more speed per heartbeat. The gap between the two halves is the decoupling.": "EF in m/min per bpm, da medie di 2 minuti di GAP e frequenza cardiaca. Più alto significa più velocità per battito. La distanza tra le due metà è il decoupling.", "In intervals EF swings with heart-rate lag: HR stays high while you jog the recoveries and lags behind at the start of each rep. Compare reps with reps, not the two halves.": "Nelle ripetute l'EF oscilla per il ritardo della FC: resta alta mentre corri piano nei recuperi e resta indietro all'inizio di ogni ripetuta. Confronta ripetuta con ripetuta, non le due metà.", "Cadence · power": "Cadenza · potenza",
  "DFA-α1 during the run": "DFA-α1 durante la corsa", Laps: "Giri", "Overnight HRV": "HRV notturna", "Resting heart rate": "Frequenza cardiaca a riposo",
  "Sleep stages": "Fasi del sonno", "Sleep score · body battery peak": "Punteggio sonno · picco Body Battery", "Stress (daily average)": "Stress (media giornaliera)",
  "Training readiness (Garmin)": "Prontezza all'allenamento (Garmin)", "Best-effort curve with the CS model": "Curva dei migliori sforzi con il modello CS",
  "Efficiency factor per steady run": "Fattore di efficienza per corsa costante", "Decoupling of long runs over time": "Decoupling dei lunghi nel tempo",
  // KPI labels
  "Critical speed": "Velocità critica", "Critical speed · LT2": "Velocità critica · LT2", "LT2 heart rate": "FC a LT2", "LT1 heart rate": "FC a LT1",
  "Critical power": "Potenza critica", "Pace @": "Passo a", "D′ reserve": "Riserva D′", "HRV last night": "HRV stanotte",
  "Resting HR": "FC a riposo", "VO2max (Garmin)": "VO2max (Garmin)", "Efficiency (28d)": "Efficienza (28 g)", "HRV thresholds": "Soglie HRV",
  Distance: "Distanza", Calories: "Calorie", "Heart rate over time": "Frequenza cardiaca nel tempo", "No heart rate data in this file.": "Nessun dato di frequenza cardiaca in questo file.", "Moving time": "Tempo in movimento", "Pace / GAP": "Passo / GAP", "Heart rate": "Frequenza cardiaca", Decoupling: "Decoupling",
  "5K": "5 km", "10K": "10 km", "Half marathon": "Mezza maratona", performance: "prestazione", physiological: "fisiologico",
  "aerobic efficiency": "efficienza aerobica", "distance above CS": "distanza sopra CS", "median of steady runs": "mediana delle corse costanti",
  "no data yet": "nessun dato", "low confidence": "bassa affidabilità", "enable Log HRV on the watch": "attiva Registra HRV sull'orologio",
  "not identified": "non identificata", "HRVT1 / HRVT2 (DFA-α1)": "HRVT1 / HRVT2 (DFA-α1)",
  // table headers
  Date: "Data", Run: "Corsa", Name: "Nome", Type: "Tipo", Time: "Tempo", Pace: "Passo", HR: "FC", Load: "Carico", Gain: "Dislivello",
  "Max HR": "FC max", Cadence: "Cadenza", Power: "Potenza",
  // empty states
  "Daily wellness data is still syncing.": "I dati giornalieri sul benessere sono ancora in sincronizzazione.",
  "No beat-to-beat data in this file.": "Nessun dato battito-battito in questo file.",
  "Zones appear after the models run.": "Le zone compaiono dopo l'esecuzione dei modelli.",
  "No beat-to-beat data yet. On the watch: Sensors & Accessories → your HRM → Log HRV → On. Thresholds appear after a few runs.":
    "Ancora nessun dato battito-battito. Sull'orologio: Sensori e accessori → la tua fascia cardio → Registra HRV → On. Le soglie compaiono dopo qualche corsa.",
  // subtitles
  "Our estimates of your physiological boundaries, with 95% bands, next to Garmin's": "Le nostre stime dei tuoi confini fisiologici, con bande al 95%, accanto a quelle Garmin",
  "Anchored to your critical speed and mapped to your own HR-pace relation, not % of max HR": "Ancorate alla tua velocità critica e convertite con la tua relazione FC-passo, non in % della FC max",
  "Recovery signals judged against your own baseline · Phase 3 adds Pulse readiness and warning flags": "Segnali di recupero valutati rispetto al tuo baseline · la Fase 3 aggiunge la prontezza Pulse e gli avvisi",
  "Pace-duration profile, the critical speed model and efficiency trends": "Profilo passo-durata, modello della velocità critica e andamento dell'efficienza",
  "What every number represents and exactly how Pulse computes it": "Cosa rappresenta ogni numero e come Pulse lo calcola esattamente",
  "Everything below is computed by Pulse unless marked Garmin": "Tutto ciò che segue è calcolato da Pulse, salvo dove indicato Garmin",
  "activities · click a row for streams, laps and model features": "attività · clicca una riga per tracce, giri e indicatori del modello",
  // zone descriptions
  "Recovery jogs, warm-ups. Restores without adding fatigue.": "Corsa di recupero, riscaldamento. Rigenera senza aggiungere fatica.",
  "The bulk of your volume. Builds mitochondria and fat oxidation.": "La maggior parte del volume. Sviluppa mitocondri e ossidazione dei grassi.",
  "Steady to marathon effort. Specific endurance, but costly in volume.": "Ritmo medio fino a maratona. Resistenza specifica, ma costosa in volume.",
  "Threshold: tempo, cruise intervals. Raises CS directly.": "Soglia: tempo run, intervalli a soglia. Alza direttamente la CS.",
  "Above CS: VO2max intervals and race surges. Spends D′.": "Sopra CS: intervalli al VO2max e cambi di ritmo. Consuma D′.",
  "Z1 Recovery": "Z1 Recupero", "Z2 Endurance": "Z2 Fondo", "Z3 Steady / marathon": "Z3 Medio / maratona", "Z4 Threshold": "Z4 Soglia", "Z5 VO2 / severe": "Z5 VO2 / severo",
  "Garmin watches usually set zones as % of max HR. Pulse anchors zones to critical speed, the physiological boundary measured from your own maximal efforts, then converts pace to HR with your personal HR-pace relation. For threshold work, that difference can put a session in the wrong domain.":
    "Gli orologi Garmin di solito impostano le zone in % della FC max. Pulse ancora le zone alla velocità critica, il confine fisiologico misurato dai tuoi sforzi massimali, poi converte il passo in FC con la tua relazione FC-passo personale. Per il lavoro a soglia questa differenza può collocare una seduta nel dominio sbagliato.",
  "As a rule of thumb, 5K is raced above CS (Z5), 10K close to CS (Z4), the half marathon around 93–96% of CS and the marathon around 85–93% (Z3), lower with less durability. Your race predictions on Overview turn this into times.":
    "Indicativamente, i 5 km si corrono sopra la CS (Z5), i 10 km vicino alla CS (Z4), la mezza intorno al 93–96% della CS e la maratona intorno all'85–93% (Z3), meno con minore durabilità. Le previsioni gara nella Panoramica traducono tutto questo in tempi.",
  // chart series
  Pulse: "Pulse", "Last night": "Stanotte", "7-day": "7 giorni", Deep: "Profondo", Light: "Leggero", REM: "REM", Awake: "Sveglio",
  "Sleep score": "Punteggio sonno", "Body battery peak": "Picco Body Battery", Readiness: "Prontezza", Stress: "Stress",
  "Last 90 days": "Ultimi 90 giorni", "Previous 9 months": "9 mesi precedenti", "CS model: v = CS + D′/t": "Modello CS: v = CS + D′/t",
  Elevation: "Altimetria",
  // body / day view
  "Your night and your day, judged against your own 30-day baseline": "La tua notte e la tua giornata, confrontate con la tua media degli ultimi 30 giorni",
  Night: "Notte", Day: "Giornata", Trends: "Tendenze", "vs 30-day avg": "vs media 30 g", "in bed": "a letto", status: "stato",
  average: "media", resting: "a riposo", lowest: "minima", morning: "mattino", charged: "ricaricata", drained: "consumata", active: "attive",
  Sleep: "Sonno", "Lowest sleep HR": "FC minima nel sonno", "Body battery recharged": "Body Battery ricaricata", "Breathing · SpO2": "Respiro · SpO2",
  "Body battery": "Body Battery", Steps: "Passi", "Night timeline": "La notte minuto per minuto", "Sleep architecture vs optimal range": "Fasi del sonno vs intervallo ottimale",
  "Sleep score factors": "Fattori del punteggio", "Garmin feedback": "Feedback Garmin", "24-hour timeline": "Le 24 ore",
  "No minute-level sleep data for this night.": "Nessun dato minuto per minuto per questa notte.", "No intraday data for this day.": "Nessun dato giornaliero dettagliato per questo giorno.",
  "Sleeping heart rate": "Frequenza cardiaca nel sonno", Breath: "Respiro",
  Duration: "Durata", Awakenings: "Risvegli", Restlessness: "Irrequietezza", "Deep sleep": "Sonno profondo", "REM sleep": "Sonno REM", "Light sleep": "Sonno leggero",
  Excellent: "Eccellente", Good: "Buono", Fair: "Discreto", Poor: "Scarso", Balanced: "Bilanciato", Unbalanced: "Sbilanciato", Low: "Basso",
  // profiles
  "Add athlete": "Aggiungi atleta", "e.g. Marta": "es. Marta", Cancel: "Annulla", "Save and download data": "Salva e scarica i dati",
  "Garmin Personal API key": "Chiave Garmin Personal API",
  "Each athlete needs their own Garmin Personal API key, created from their Garmin Connect account. The key is stored only in your system credential store (macOS Keychain or Windows Credential Manager), never on disk.":
    "Ogni atleta ha bisogno della propria chiave Garmin Personal API, creata dal proprio account Garmin Connect. La chiave viene salvata solo nell'archivio credenziali di sistema (Portachiavi di macOS o Gestione credenziali di Windows), mai su disco.",
  "Sign in to Garmin Connect (web) with the athlete's account": "Accedi a Garmin Connect (web) con l'account dell'atleta",
  "Open the Personal API Key page, choose Create Key, accept the terms and an expiry (1 year is easiest)": "Apri la pagina Personal API Key, scegli Create Key, accetta i termini e una scadenza (1 anno è la più comoda)",
  "Copy the key (it is shown once) and paste it below": "Copia la chiave (viene mostrata una sola volta) e incollala qui sotto",
  // load page
  "Training stress from Pulse's own model: 100 points = one hour at critical speed": "Stress di allenamento dal modello di Pulse: 100 punti = un'ora alla velocità critica",
  "Load appears after the models run.": "Il carico compare dopo l'esecuzione dei modelli.",
  "Fitness (CTL)": "Forma (CTL)", "Fatigue (ATL)": "Fatica (ATL)", "Form (TSB)": "Condizione (TSB)", Monotony: "Monotonia", strain: "strain",
  "42-day average load": "carico medio a 42 giorni", "7-day average load": "carico medio a 7 giorni", "load spike": "picco di carico",
  "detraining range": "zona di disallenamento", "0.8–1.3 is the sweet spot": "0,8–1,3 è la zona ideale",
  Fresh: "Fresco", "Ready to race": "Pronto per gareggiare", Neutral: "Neutro", "Productive fatigue": "Fatica produttiva", "High fatigue": "Fatica elevata",
  "Fitness, fatigue and daily load": "Forma, fatica e carico giornaliero", "Daily load": "Carico giornaliero", "Form projection, next 28 days": "Proiezione della condizione, prossimi 28 giorni",
  "Rest = no training · Taper = half of your last 4 weeks' daily load · Maintain = same load. Race-day form between +5 and +20 is the usual target.":
    "Riposo = nessun allenamento · Scarico = metà del carico giornaliero delle ultime 4 settimane · Mantenimento = stesso carico. Per la gara l'obiettivo tipico è una condizione tra +5 e +20.",
  Rest: "Riposo", Taper: "Scarico", Maintain: "Mantenimento", Durability: "Durabilità", "drift point": "punto di deriva",
  "long runs without drift": "lunghi senza deriva", "longest without drift": "più lungo senza deriva", "median decoupling": "decoupling mediano",
  "drift from km": "deriva dal km", "no drift over": "nessuna deriva su", "Recent activities": "Attività recenti", "Pulse load": "Carico Pulse", method: "metodo",
  "HR guide": "guida FC",
  // readiness
  "Overnight recovery": "Recupero notturno", recovery: "recupero", "yesterday's load": "carico di ieri", "your daily average": "la tua media giornaliera",
  "Overnight recovery is below your norm: prefer an easy day or rest.": "Il recupero notturno è sotto la tua norma: meglio una giornata facile o riposo.",
  "Your body recovered well overnight, but recent load is still in your legs: keep today easy.": "Di notte hai recuperato bene, ma il carico recente è ancora nelle gambe: oggi tieni facile.",
  "Recovered and not carrying excess load: train as planned.": "Recuperato e senza carico in eccesso: allenati come previsto.", normal: "normale", "sleep debt": "debito di sonno", "sleep need": "fabbisogno di sonno",
  "No warning signs": "Nessun segnale d'allarme",
  "HRV below your normal band for 3+ days": "HRV sotto la tua banda normale da 3+ giorni",
  "HRV low and resting HR high together: possible illness or overreaching": "HRV bassa e FC a riposo alta insieme: possibile malattia o sovraccarico",
  "Sleep debt above 5 hours this week": "Debito di sonno oltre 5 ore questa settimana",
  "Acute load spike (ACWR > 1.5)": "Picco di carico acuto (ACWR > 1,5)",
  // predictions
  Predictions: "Previsioni", "Race-time estimates from Pulse's two models, and the evidence behind them": "Stime dei tempi gara dai due modelli di Pulse, e le evidenze che le supportano",
  "Race-time estimates from several published methods, weighted by how recent and specific their data are and by how well they predicted your races": "Stime dei tempi gara da più metodi pubblicati, pesati per quanto sono recenti e specifici i loro dati e per quanto hanno indovinato le tue gare",
  "Riegel exponent": "Esponente di Riegel", "own race pairs": "coppie di tue gare", "main race": "gara principale", in: "in", "fitness since then": "forma da allora", "hot day": "giornata calda",
  "race at": "gara al", "own marathons": "tue maratone", "race HR": "FC gara", "own races at this distance": "tue gare su questa distanza", week: "settimana", "mean pace": "passo medio",
  "8 weeks": "8 settimane", "long runs ≥24 km": "lunghi ≥24 km", longest: "il più lungo", Uncertainty: "Incertezza", "about 1 race in 3 lands outside this": "circa 1 gara su 3 cade fuori",
  Shown: "Mostrata al", "of the way to the slow end of the band, because the methods have not yet proven they are not optimistic for you": "verso il lato lento della banda, perché i metodi non hanno ancora dimostrato di non essere ottimisti per te",
  "central value": "valore centrale", "No shift towards the slow end: the methods have a good track record on your races.": "Nessuno spostamento verso il lato lento: i metodi hanno un buon storico sulle tue gare.",
  "Methods behind the estimate": "I metodi dietro la stima", Method: "Metodo", Estimate: "Stima", Weight: "Peso", "Data used": "Dati usati", "Scientific basis": "Base scientifica",
  raw: "grezza", slowed: "rallentata del", "after optimistic misses": "dopo errori ottimisti", "checked on": "verificata su", "literature prior": "valore da letteratura", excluded: "esclusa",
  "faster than physiologically credible for your critical speed": "più veloce di quanto sia fisiologicamente credibile per la tua velocità critica", "held at the physiological ceiling": "fermata al limite fisiologico",
  "Each method gives a time and an uncertainty. The uncertainty starts from the published error of the method, grows when the data are old or far from the race (distance, pace), and is then corrected by the method's real error on your past races, predicted without looking ahead. Weights are inverse to the uncertainty, so the most recent and most specific evidence counts most.": "Ogni metodo dà un tempo e un'incertezza. L'incertezza parte dall'errore pubblicato del metodo, cresce quando i dati sono vecchi o lontani dalla gara (distanza, passo) e poi viene corretta con l'errore reale del metodo sulle tue gare passate, previste senza guardare avanti. I pesi sono inversi all'incertezza: contano di più le evidenze più recenti e più specifiche.",
  "Recent races": "Gare recenti", "Training volume & pace": "Volume e passo di allenamento", "Long runs": "Lunghi",
  "How the estimate is built": "Come nasce la stima", "Models compared": "Modelli a confronto", "Pulse blend": "Media Pulse",
  "Performance (CS/D′)": "Prestazione (CS/D′)", "Physiological (HR)": "Fisiologico (FC)",
  "The performance model gets less weight because your longest recent all-out effort is under 15 minutes.": "Il modello di prestazione pesa meno perché il tuo sforzo massimale recente più lungo è sotto i 15 minuti.",
  "Both models weigh equally because you have a recent all-out effort of 15+ minutes.": "I due modelli pesano uguale perché hai uno sforzo massimale recente di almeno 15 minuti.",
  "Race plan at this estimate": "Piano gara con questa stima", "Target pace": "Passo obiettivo", "Finish time": "Tempo finale",
  "HR at the start": "FC alla partenza", "HR late in the race": "FC nel finale", "Your LT2 HR": "La tua FC a LT2", "Pace vs critical speed": "Passo vs velocità critica",
  "Estimate over time": "La stima nel tempo", "Evidence: performance model": "Evidenze: modello di prestazione", "Evidence: physiological model": "Evidenze: modello fisiologico",
  "Maximal efforts used for critical speed": "Sforzi massimali usati per la velocità critica", "longest maximal effort": "sforzo massimale più lungo",
  "Your HR–pace relation and the race point": "La tua relazione FC–passo e il punto gara",
  "Steady segments from the last 60 days. The line is your personal HR–pace fit; the marker is the predicted race pace with the HR expected at the start and late in the race.":
    "Segmenti costanti degli ultimi 60 giorni. La linea è la tua relazione FC–passo; il rombo è il passo gara previsto con la FC attesa alla partenza e nel finale.",
  "Race-pace work in training": "Lavoro a ritmo gara in allenamento", "Laps within ±10 s/km of": "Giri entro ±10 s/km da", "last 120 days": "ultimi 120 giorni",
  "km at pace": "km a ritmo", "from km": "dal km", "Avg HR": "FC media", "HR first → last lap": "FC primo → ultimo giro", "No laps at this pace recently.": "Nessun giro a questo ritmo di recente.",
  "How these differ": "Differenze",
  "The curve shows all your best efforts; the dots are only those run at near-maximal heart rate, which the model accepts as all-out.": "La curva mostra tutti i tuoi migliori sforzi; i punti sono solo quelli corsi a frequenza quasi massimale, che il modello considera a tutta.",
  // zones page
  Rationale: "Razionale", "Anchor: critical speed": "Ancora: velocità critica", "Zones as fractions of CS": "Zone come frazioni della CS", "From pace to heart rate": "Dal passo alla frequenza cardiaca",
  "Your critical speed is measured from your own all-out efforts (3–20 min). It is the boundary between the heavy and severe domains, the most reproducible physiological landmark you can get from training data.":
    "La tua velocità critica è misurata dai tuoi sforzi a tutta (3–20 min). È il confine tra il dominio pesante e quello severo, il riferimento fisiologico più riproducibile che si possa ricavare dai dati di allenamento.",
  "Exercise physiology has three intensity domains: moderate (below LT1), heavy (between LT1 and CS) and severe (above CS). The five zones split them: Z1–Z2 moderate, Z3–Z4 heavy, Z5 severe. Fractions of CS place LT1 around 80–88% of CS, as typical for trained runners.":
    "La fisiologia dell'esercizio distingue tre domini di intensità: moderato (sotto LT1), pesante (tra LT1 e CS) e severo (sopra CS). Le cinque zone li suddividono: Z1–Z2 moderato, Z3–Z4 pesante, Z5 severo. Le frazioni della CS collocano la LT1 intorno all'80–88% della CS, come tipico nei runner allenati.",
  "Each pace boundary is converted to HR with your personal HR–pace relation, fitted on steady segments of the last 60 days (excluding the first 10 minutes and hills). So HR zones follow your physiology, not a % of max HR.":
    "Ogni limite di passo viene convertito in FC con la tua relazione FC–passo personale, calcolata sui segmenti costanti degli ultimi 60 giorni (esclusi i primi 10 minuti e le salite). Così le zone di FC seguono la tua fisiologia, non una % della FC max.",
  segments: "segmenti", slope: "pendenza", "Zone map: your HR–pace relation": "Mappa delle zone: la tua relazione FC–passo",
  "Each dot is a steady segment. Coloured bands are the pace zones; dashed lines are the HR bounds derived from the fit.": "Ogni punto è un segmento costante. Le bande colorate sono le zone di passo; le linee tratteggiate sono i limiti di FC ricavati dalla relazione.",
  "Pulse vs Garmin HR zones": "Zone FC: Pulse vs Garmin", "Garmin zones from your watch": "Zone Garmin dal tuo orologio", "Where your race paces sit": "Dove cadono i tuoi passi gara",
  Half: "Mezza", "Your training in these zones": "Il tuo allenamento in queste zone", "Time in zone per week (by pace)": "Tempo per zona a settimana (per passo)",
  "Intensity distribution, last 4 weeks": "Distribuzione dell'intensità, ultime 4 settimane", "by pace": "per passo", "by HR": "per FC", "By pace": "Per passo",
  easy: "facile", heavy: "pesante", severe: "severo", "A typical endurance distribution is ~75–80% easy.": "Una distribuzione tipica per la resistenza è ~75–80% facile.",
  "Zone boundaries over time": "Limiti delle zone nel tempo", "Zones move with your critical speed: as CS improves, every zone gets faster.": "Le zone si muovono con la tua velocità critica: quando la CS migliora, ogni zona diventa più veloce.",
  // trainings
  Trainings: "Allenamenti", "Workouts personalised from your models: to refine the estimates, or to move load and performance where you want":
    "Allenamenti personalizzati dai tuoi modelli: per affinare le stime, o per portare carico e prestazione dove vuoi",
  Today: "Oggi", "Refine the estimates": "Affinare le stime", "Build performance": "Aumentare la prestazione", "Reduce load": "Ridurre il carico",
  For: "Per", "Workouts that refine this estimate": "Allenamenti che affinano questa stima", "Recommended, in order": "Consigliati, in ordine",
  "What is missing for reliable estimates": "Cosa manca per stime affidabili",
  "Until these gaps are filled, predictions lean to the slow side on purpose.": "Finché questi vuoti non sono colmati, le previsioni restano apposta sul lato prudente.",
  "Nothing important is missing: your estimates rest on enough data.": "Non manca niente di importante: le tue stime poggiano su dati sufficienti.",
  "Fill it with": "Colmalo con", "How to verify": "Come verificare", important: "importante", useful: "utile", optional: "facoltativo", fills: "colma",
  "How reliable are your estimates": "Quanto sono affidabili le tue stime", calibrate: "calibrazione", build: "costruzione", maintain: "mantenimento", reduce: "scarico",
  maximal: "massimale", hard: "duro", moderate: "moderato", "fits today": "adatto oggi", "better when recovered": "meglio quando recuperato",
  load: "carico", "form tomorrow": "condizione domani", accurate: "accurata", "medium confidence": "affidabilità media",
  "Open trainings that improve this estimate": "Apri gli allenamenti che migliorano questa stima", "Prediction confidence": "Affidabilità delle previsioni",
  "Body or legs still carrying load: hard and calibration sessions are ranked down today. Pick an easy option, then come back for the tests.":
    "Corpo o gambe ancora carichi: oggi le sedute dure e i test sono in fondo alla lista. Scegli qualcosa di facile e torna ai test quando sei fresco.",
  "Recovered: a good day for a calibration test or a quality session.": "Recuperato: buona giornata per un test di calibrazione o una seduta di qualità.",
  "Recovery baselines": "Riferimenti di recupero",
  "Expected load": "Carico atteso", "Form tomorrow": "Condizione domani", "Planned profile: pace and expected heart rate": "Profilo previsto: passo e frequenza cardiaca attesa",
  Step: "Fase", "Expected HR": "FC attesa", Note: "Nota", "What to expect": "Cosa aspettarsi", Refines: "Affina", "How Pulse reads it": "Come lo legge Pulse", "Before you go": "Prima di partire",
  time: "tempo",
  // accuracy
  race: "gara", test: "test", "Recognised as race": "Riconosciuta come gara", "Recognised as test": "Riconosciuta come test", "set by you": "impostato da te",
  "Garmin tag": "etichetta Garmin", automatic: "automatico", "Not a race or test": "Non è una gara né un test", Automatic: "Automatico", Race: "Gara", Test: "Test",
  "Not a race": "Non gara", "Recomputing models…": "Ricalcolo dei modelli…", "dew point": "punto di rugiada", "air temperature": "temperatura dell'aria",
  "Track record: past predictions vs your races": "Storico: previsioni passate vs le tue gare", races: "gare", "inside the band": "dentro la banda", "median error": "errore mediano",
  bias: "scostamento medio", Actual: "Reale", error: "errore",
  "Negative error = the prediction was faster than the race. The prediction shown is the one Pulse would have displayed the week before. A race that wasn't all-out (e.g. run for fun or right after another race) can be marked 'Not a race' on its activity page.":
    "Errore negativo = la previsione era più veloce della gara. La previsione mostrata è quella che Pulse avrebbe mostrato la settimana prima. Una gara non corsa a tutta (per divertimento o subito dopo un'altra gara) si può segnare come 'Non gara' nella sua pagina.",
  "No recognised races yet. Mark one on its activity page.": "Nessuna gara riconosciuta. Puoi segnarne una dalla pagina dell'attività.",
  "Heat effect on your heart rate": "Effetto del caldo sulla tua FC", "Your heat model": "Il tuo modello del caldo", above: "sopra", "95% band": "banda al 95%",
  "At 25°C your HR is about": "A 25°C la tua FC è circa", "higher than at the same effort in cool weather; at 30°C about": "più alta che allo stesso sforzo col fresco; a 30°C circa",
  "HR-based estimates (efficiency, LT2 HR, zones, physiological predictions) now use HR corrected to cool conditions, so summer runs no longer look worse than they were.":
    "Le stime basate sulla FC (efficienza, FC a LT2, zone, previsioni fisiologiche) ora usano la FC corretta per condizioni fresche, così le corse estive non sembrano più peggiori di quanto erano.",
  "Not enough runs with weather data yet.": "Non ci sono ancora abbastanza corse con dati meteo.",
  "Weights calibrated on": "Pesi calibrati su", "of your runs": "tue corse", "resting HR weighs most, then sleep, then HRV.": "la FC a riposo pesa di più, poi il sonno, poi l'HRV.",
  "Default weights": "Pesi predefiniti",
  // smoothing
  Raw: "Grezzo", "7-day avg": "Media 7 g", "30-day avg": "Media 30 g", "Variability ±1 SD (30 d)": "Variabilità ±1 DS (30 g)", "7 d": "7 g", "30 d": "30 g",
  "variability (CV)": "variabilità (CV)", "Coefficient of variation: standard deviation / mean": "Coefficiente di variazione: deviazione standard / media",
  // dfa
  "below LT1 · easy": "sotto LT1 · facile", "between LT1 and LT2": "tra LT1 e LT2", "above LT2 · hard": "sopra LT2 · duro", "mean α1": "α1 medio", at: "a",
  "below LT1": "sotto LT1", between: "tra le soglie", "above LT2": "sopra LT2",
  "α1 stayed below 0.75 on an easy run. Typical causes: fatigue from recent hard sessions (α1 drops when you're tired), heat, poor sleep, or a very high vagal tone. One run is not enough to set thresholds: Pulse waits for runs that also include harder efforts.":
    "α1 è rimasto sotto 0,75 in una corsa facile. Cause tipiche: fatica da sedute dure recenti (α1 cala quando sei stanco), caldo, sonno scarso o un tono vagale molto alto. Una sola corsa non basta per fissare le soglie: Pulse aspetta corse che includano anche sforzi più duri.",
  "HRV recorded: needs runs covering easy and hard intensities": "HRV registrata: servono corse con intensità sia facili sia dure",
  "The thresholds appear when your HRV-recorded runs together span easy and hard intensities (α1 both above 0.9 and below 0.6, over at least 20 bpm). The quickest way: the 'HRV ramp' session in Trainings.":
    "Le soglie compaiono quando le tue corse con HRV, insieme, coprono intensità facili e dure (α1 sia sopra 0,9 sia sotto 0,6, su almeno 20 bpm). Il modo più rapido: la seduta 'Rampa HRV' in Allenamenti.",
  // history panel
  min: "min", max: "max", "change in period": "variazione nel periodo", "How it is computed": "Come si calcola", "Open page": "Apri pagina", All: "Tutto",
  "Pace at your reference heart rate": "Passo alla tua FC di riferimento",
  // drawer
  "Your current value": "Il tuo valore attuale", "What it represents": "Cosa rappresenta", "How Pulse computes it": "Come lo calcola Pulse",
  Formula: "Formula", Confidence: "Affidabilità", "Versus Garmin": "Rispetto a Garmin", References: "Bibliografia",
  "What is this and how is it computed?": "Cos'è e come viene calcolato?",
  // custom charts
  "(all)": "(tutti)", "7 days": "7 giorni", "14 days": "14 giorni", "28 days": "28 giorni",
  "42 days": "42 giorni", "90 days": "90 giorni", "ACWR (Pulse)": "ACWR (Pulse)", "Activity filters": "Filtri attività",
  "Acute load (Garmin)": "Carico acuto (Garmin)", "Add at least one metric.": "Aggiungi almeno una metrica.", "Add condition": "Aggiungi condizione", "Add metric": "Aggiungi metrica",
  "Aerobic TE": "TE aerobico", "All activities": "Tutte le attività", "All history": "Tutto lo storico", "Anaerobic TE": "TE anaerobico",
  "Average": "Media", "Average HR": "FC media", "Bars": "Barre", "Body battery overnight gain": "Ricarica notturna Body Battery",
  "Breathing rate": "Frequenza respiratoria", "Build your own chart: pick one or more metrics (per activity or daily wellness), filter the activities (e.g. runs of 15 km or more), choose scatter, line or bars, group by week or month, add a moving average or a trend line, and compare years or months on top of each other.": "Costruisci il tuo grafico: scegli una o più metriche (per attività o benessere giornaliero), filtra le attività (es. corse da 15 km in su), scegli dispersione, linea o barre, raggruppa per settimana o mese, aggiungi una media mobile o una linea di tendenza e confronta anni o mesi sovrapposti.", "Build your own charts from any metric, filter and period": "Crea i tuoi grafici con qualsiasi metrica, filtro e periodo", "By month": "Per mese",
  "By week": "Per settimana", "By year": "Per anno", "Chart": "Grafico", "Chart type": "Tipo di grafico",
  "Chronic load (Garmin)": "Carico cronico (Garmin)", "Click again to delete": "Clicca di nuovo per eliminare", "Compare": "Confronto", "Conditions": "Condizioni",
  "Count": "Conteggio", "Create another tab first.": "Crea prima un'altra scheda.", "Cumulative": "Cumulativo", "Custom charts": "Grafici personalizzati",
  "Daily": "Giornaliero", "Daily load (Pulse)": "Carico giornaliero (Pulse)", "Dashboard": "Dashboard", "Delete": "Elimina",
  "Delete tab": "Elimina scheda", "Delete?": "Eliminare?", "Drift onset": "Inizio deriva", "Duplicate": "Duplica",
  "Each activity / day": "Ogni attività / giorno", "Edit": "Modifica", "Efficiency factor": "Fattore di efficienza", "Elevation gain": "Dislivello positivo",
  "Fastest 1 km": "1 km più veloce", "Fastest 10 km": "10 km più veloci", "Fastest 5 km": "5 km più veloci", "Feel": "Sensazioni",
  "Full width": "Larghezza piena", "GAP pace": "Passo GAP", "Ground contact time": "Tempo di contatto", "Group": "Raggruppa",
  "HR drift": "Deriva FC", "HRV (overnight)": "HRV (notturna)", "HRV 7-day average": "HRV media 7 giorni", "HRV z-score (Pulse)": "HRV z-score (Pulse)",
  "Heart-rate zones": "Zone di frequenza cardiaca", "Humidity": "Umidità", "Last 2 years": "Ultimi 2 anni", "Last 3 years": "Ultimi 3 anni",
  "Last 30 days": "Ultimi 30 giorni", "Last 6 months": "Ultimi 6 mesi", "Last year": "Ultimo anno", "Left axis": "Asse sinistro",
  "Line": "Linea", "Load (Pulse)": "Carico (Pulse)", "Max": "Massimo", "Metrics": "Metriche",
  "Min": "Minimo", "Month vs month": "Mese su mese", "Move left": "Sposta a sinistra", "Move right": "Sposta a destra",
  "Move to tab": "Sposta in un'altra scheda", "Moving average": "Media mobile", "New chart": "Nuovo grafico", "New tab": "Nuova scheda",
  "No charts in this tab yet": "Nessun grafico in questa scheda", "No comparison": "Nessun confronto", "No data for these filters": "Nessun dato con questi filtri", "Normalized power": "Potenza normalizzata",
  "Off": "No", "Pace & heart rate": "Passo e frequenza cardiaca", "Per activity": "Per attività", "Period": "Periodo",
  "RPE": "RPE", "Readiness (Pulse)": "Prontezza (Pulse)", "Recovery time (Garmin)": "Tempo di recupero (Garmin)", "Rename tab": "Rinomina scheda",
  "Right axis": "Asse destro", "Running dynamics": "Dinamiche di corsa", "Runs": "Corse", "Save chart": "Salva grafico",
  "Scatter": "Dispersione", "Sleep average HR": "FC media nel sonno", "Sleep breathing rate": "Respirazione nel sonno", "Sleep debt (Pulse)": "Debito di sonno (Pulse)",
  "SpO2": "SpO2", "Sport": "Sport", "Strain": "Strain", "Stride length": "Lunghezza del passo",
  "Tab": "Scheda", "Temperature": "Temperatura", "Time in HR zone 1": "Tempo in zona FC 1", "Time in HR zone 2": "Tempo in zona FC 2",
  "Time in HR zone 3": "Tempo in zona FC 3", "Time in HR zone 4": "Tempo in zona FC 4", "Time in HR zone 5": "Tempo in zona FC 5", "Title": "Titolo",
  "Total": "Totale", "Training load (Garmin)": "Carico di allenamento (Garmin)", "Trend line": "Linea di tendenza", "VO2max (activity)": "VO2max (attività)",
  "Vertical oscillation": "Oscillazione verticale", "Vertical ratio": "Rapporto verticale", "Volume": "Volume", "Wellness": "Benessere",
  "Workout type": "Tipo di allenamento", "X axis": "Asse X", "Year vs year": "Anno su anno", "activities": "attività",
  "moving avg": "media mobile", "cumulative": "cumulativo", "day": "giorno", "day of month": "giorno del mese",
  "month": "mese", "month vs month": "mese su mese", "trend": "tendenza", "week of": "settimana del",
  "year vs year": "anno su anno",
};
