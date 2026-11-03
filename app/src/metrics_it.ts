// Italian translations of the metric explanations (same ids and structure as metrics.ts).
import type { MetricDoc } from "./metrics";

export const DOCS_IT: Record<string, Partial<MetricDoc>> = {
  cs: {
    name: "Velocità critica (CS)",
    short: "La tua soglia superiore (≈ LT2 / MLSS) espressa come passo.",
    represents:
      "Il confine tra il dominio di intensità pesante e quello severo. Sotto la CS il consumo di ossigeno e il lattato raggiungono uno stato stazionario; sopra continuano a salire fino all'esaurimento. È il miglior indicatore da campo del massimo stato stazionario del lattato. Un runner allenato la sostiene per circa 30–50 minuti a tutta.",
    computed: [
      "Il flusso FIT a 1 Hz di ogni corsa viene convertito in velocità corretta per la pendenza (GAP) con il modello di costo energetico di Minetti, così le salite non falsano lo sforzo.",
      "Per ogni corsa si trova la miglior media mobile della GAP su 3, 4, 5, 7, 10, 12, 15 e 20 minuti (la curva dei migliori sforzi).",
      "Contano solo gli sforzi massimali: FC media ≥ 88% della tua FC max (85% per 3–5 min). Ripetute controllate porterebbero la CS verso il basso.",
      "Negli ultimi 90 giorni (estesi a 120 e poi 180 se ci sono meno di 4 durate valide o il calcolo non è plausibile, vedi sotto), il miglior sforzo valido per ogni durata forma l'inviluppo.",
      "Si adatta una retta sui punti (tempo, distanza) dell'inviluppo: la pendenza è la CS, l'intercetta è D′.",
      "Controlli di plausibilità: l'inviluppo deve venire da almeno due sedute, arrivare ad almeno 10 minuti e dare un D′ pari a 15–105 secondi alla CS (circa 60–400 m per chi corre a 4:20/km). Un D′ minuscolo significa che l'inviluppo è una sola corsa sostenuta ma non a tutta (una tempo run a passo costante), che gonfia la CS; allora la finestra si allarga.",
      "Verifica con le gare: la CS non può superare quella implicita nella tua gara o test migliore dell'ultimo anno di oltre il 4%, più lo 0,5% per ogni mese trascorso da quella gara (fino al 10%). Senza alcun calcolo plausibile, la CS è quella implicita nella tua gara recente migliore (prudente), e Allenamenti suggerisce il test che la sistema.",
    ],
    formula: "distanza = CS × t + D′",
    confidence: "Banda al 95% dall'errore standard della pendenza, allargata perché i punti dello stesso allenamento non sono indipendenti. Più affidabile quando l'inviluppo include uno sforzo duro di 15–20 minuti (una gara o un test).",
    garmin: "Garmin non riporta la CS. Il suo 'passo alla soglia del lattato' riguarda la stessa fisiologia.",
  },
  dprime: {
    name: "D′ (D-primo)",
    short: "La distanza che puoi percorrere sopra la CS prima dell'esaurimento.",
    represents:
      "Una riserva finita, come una batteria, disponibile solo sopra la velocità critica. Le gare brevi la consumano; una maratona ben gestita la tocca appena. Cambi di ritmo ripetuti sopra la CS la svuotano e si ricarica lentamente sotto la CS.",
    computed: ["Intercetta della stessa retta distanza-tempo usata per la CS."],
    confidence: "Sensibile agli sforzi più brevi dell'inviluppo (3–5 min). Valori tipici per runner allenati: 100–300 m.",
  },
  cp: {
    name: "Potenza critica (CP) e W′",
    short: "Il modello CS applicato alla potenza di corsa anziché al passo.",
    represents:
      "Lo stesso confine pesante/severo espresso in watt, indipendente da terreno e vento secondo l'algoritmo di potenza dell'orologio. W′ è la riserva di lavoro sopra la CP, in joule.",
    computed: ["Potenza media massima su 3–20 min, solo sforzi massimali, adattata con lavoro = CP × t + W′."],
    formula: "lavoro = CP × t + W′",
    confidence: "Dipende dalla coerenza della stima di potenza di corsa di Garmin.",
    garmin: "Confrontata con la FTP di corsa Garmin, letta dai tuoi file FIT.",
  },
  lt2_hr: {
    name: "FC alla LT2",
    short: "La frequenza cardiaca alla tua soglia superiore.",
    represents: "La FC che vedi correndo alla velocità critica. Utile per guidare le sedute a soglia quando il passo non è affidabile (salite, vento, fatica).",
    computed: [
      "In ogni corsa si individuano segmenti costanti: finestre di almeno 4 minuti in cui la GAP varia meno del 4%, esclusi i primi 10 minuti, con la FC presa dalla seconda metà di ogni finestra per limitare il ritardo.",
      "La FC alla LT2 è la mediana della FC nei segmenti costanti corsi al 95–103% della CS attuale, in piano (|pendenza| < 4%), negli ultimi 120 giorni.",
      "Una seconda stima (lt2_hr_fit) estrapola alla CS una regressione lineare robusta FC-GAP, come verifica incrociata.",
    ],
    confidence: "Banda bootstrap al 95% sui segmenti. Caldo, disidratazione e fatica alzano la FC a parità di passo: aspettati ±3–5 bpm da un giorno all'altro.",
    garmin: "Confrontata con la LTHR memorizzata nell'orologio (FIT time_in_zone).",
  },
  lt1: {
    name: "LT1 / soglia aerobica",
    short: "Il punto in cui il lattato inizia a salire sopra i valori basali.",
    represents:
      "Il primo cambio di marcia. Sotto la LT1 sei quasi puramente aerobico, l'ossidazione dei grassi è alta e il recupero rapido. Il passo maratona di solito sta poco sopra, e la maggior parte del volume facile dovrebbe stare sotto.",
    computed: [
      "Metodo della deriva (Friel / Uphill Athlete): per ogni lungo costante (≥ 45 min, variazione GAP < 10%) si calcola il decoupling Pa:HR (efficienza prima metà vs seconda metà).",
      "Il decoupling viene regredito sulla FC media delle corse degli ultimi 120 giorni. La LT1 è la FC alla quale il decoupling raggiunge il 5%.",
      "Se l'incrocio cade oltre qualsiasi corsa fatta, si riporta solo un limite inferiore. Se cade sopra il 90% della CS, viene segnalato come misura di durabilità più che di LT1.",
      "Quando sono disponibili i dati battito-battito, il metodo DFA-α1 (HRVT1) lo sostituisce.",
    ],
    confidence: "Spesso bassa affidabilità: se nessun lungo costante ha superato il 5% di decoupling, si può dare solo un limite inferiore. Il metodo DFA-α1 (fascia cardio + registrazione HRV) dà una stima diretta.",
  },
  hrvt: {
    name: "Soglie HRV (DFA-α1)",
    short: "Le tue soglie lette dal ritmo dei battiti mentre corri.",
    represents:
      "Il cuore non batte come un metronomo: il tempo tra un battito e l'altro cambia di continuo, di pochi millisecondi. A bassa intensità queste variazioni sono organizzate: ogni intervallo è legato ai precedenti, come un ritmo con una struttura. α1 vale circa 1. Salendo di intensità il sistema nervoso prende un controllo più stretto e le variazioni diventano casuali: α1 scende verso 0,5 (puro rumore) e sotto. Questo passaggio avviene negli stessi punti delle tue soglie fisiologiche. α1 = 0,75 corrisponde alla prima soglia (LT1 / VT1, fine della corsa facile). α1 = 0,50 alla seconda (LT2 / VT2, intorno alla velocità critica). Come leggere una corsa: sopra 0,75 sei in zona facile, tra 0,75 e 0,5 sei nella fascia media-dura, sotto 0,5 sei sopra soglia.",
    computed: [
      "Intervalli R-R (tempo tra un battito e l'altro) dalla fascia cardio, registrati con 'Registra HRV' attivo sull'orologio. I battiti che si discostano più del 20% dalla mediana locale vengono corretti; le finestre con più del 5% di artefatti vengono scartate.",
      "Ogni 5 s si calcola α1 sugli ultimi 2 minuti: la serie R-R viene integrata, detrendizzata in blocchi da 4 a 16 battiti, e α1 è la pendenza tra ampiezza delle fluttuazioni e dimensione del blocco (in scala log-log). I primi 10 minuti sono considerati riscaldamento.",
      "Soglie: sulle corse con HRV degli ultimi 30 giorni si mette in relazione α1 con la frequenza cardiaca e con la velocità GAP. HRVT1 è dove α1 = 0,75, HRVT2 dove α1 = 0,50. Vengono pubblicate solo se le tue corse coprono entrambi i lati di ogni soglia, altrimenti il calcolo estrapolerebbe.",
    ],
    formula: "α1 = pendenza di log F(n) vs log n,  n = 4…16 battiti\nHRVT1: α1 = 0,75   HRVT2: α1 = 0,50",
    confidence: "Servono la fascia e corse che coprano sforzi facili e duri (ideale una corsa a intensità crescente). α1 cala anche con fatica, caldo e sonno scarso: un α1 basso in una giornata facile può essere un segnale di recupero più che una soglia.",
  },
  zones: {
    name: "Zone personali",
    short: "Zone di allenamento ancorate alle tue soglie, non alla % della FC max.",
    represents:
      "Cinque zone di intensità definite come frazioni della velocità critica e convertite in FC con la tua relazione FC-passo. Le zone ancorate alla fisiologia mettono ogni seduta nel dominio giusto; quelle in % della FC max possono sbagliare di un'intera zona.",
    computed: [
      "Z1 < 75% CS · Z2 75–85% · Z3 85–93% (medio / maratona) · Z4 93–102% (soglia) · Z5 > 102% (VO2 / severo).",
      "I limiti di FC derivano dalla regressione robusta FC-GAP sui segmenti costanti (ultimi 60 giorni).",
      "Quando la LT1 è identificata con affidabilità (75–90% della CS), sostituisce il confine Z2/Z3.",
    ],
    confidence: "Eredita l'incertezza della CS e della regressione FC. Ricalcolate dopo ogni sincronizzazione.",
    garmin: "Le zone Garmin sono di solito in % della FC max, impostate sull'orologio.",
  },
  pace145: {
    name: "Passo alla tua FC di riferimento",
    short: "Andamento dell'efficienza aerobica a una frequenza cardiaca fissa e personale.",
    represents:
      "Quanto corri veloce (corretto per la pendenza) alla stessa frequenza cardiaca nel tempo. Se migliora, la forma aerobica sta crescendo, indipendentemente dalla stima VO2max di Garmin. La FC di riferimento è personale: il tuo sforzo tipico nelle corse costanti.",
    computed: [
      "FC di riferimento = la mediana della FC media di tutte le tue corse costanti oltre i 30 minuti, arrotondata a 5 bpm. Resta la stessa su tutta la tua storia, così le settimane sono confrontabili, ma cambia da atleta ad atleta.",
      "Ogni settimana il passo a quella FC si ricava dalla regressione lineare robusta FC-GAP sui segmenti costanti dei 60 giorni precedenti.",
    ],
    formula: "velocità = (FC_rif − a) / b,  da FC = a + b × GAP",
    confidence: "Banda bootstrap al 95%. Caldo e fatica spostano la FC: guarda la tendenza, non la singola settimana.",
  },
  ef: {
    name: "Fattore di efficienza (EF)",
    short: "Velocità corretta per la pendenza per battito cardiaco.",
    represents: "Metri al minuto che ottieni per ogni bpm in una corsa costante. Un EF in crescita allo stesso sforzo indica una migliore economia aerobica.",
    computed: ["Per corsa: GAP media del tempo in movimento ÷ FC media. La tendenza a 28 giorni usa la mediana delle corse costanti > 30 min."],
    formula: "EF = GAP (m/min) / FC",
    confidence: "Significativo solo per corse costanti. Le ripetute sono escluse da un filtro sulla variazione della GAP.",
  },
  decoupling: {
    name: "Decoupling aerobico (Pa:HR)",
    short: "Quanto cala l'efficienza dalla prima alla seconda metà.",
    represents:
      "La durabilità. Sotto il 5% in un lungo costante significa che lo sforzo è stato aerobico e ben assorbito. Valori più alti indicano deriva cardiaca, fatica, caldo o rifornimento insufficiente. È un segnale chiave di prontezza per la maratona.",
    computed: ["Dopo 10 minuti di riscaldamento, EF della prima metà vs seconda metà della corsa."],
    formula: "decoupling % = (EF₁ − EF₂) / EF₁ × 100",
    confidence: "Valido per corse costanti; le progressioni mostrano decoupling basso perché il passo cresce.",
  },
  gap: {
    name: "Passo corretto per la pendenza (GAP)",
    short: "Il passo convertito nel suo equivalente in piano.",
    represents: "Il passo che avresti tenuto in piano con lo stesso costo metabolico.",
    computed: [
      "L'altitudine viene smussata (15 s) e la pendenza calcolata su ±15 s di distanza.",
      "La velocità viene scalata per il costo energetico di Minetti a quella pendenza rispetto al piano (3,6 J/kg/m).",
    ],
    confidence: "Il rumore dell'altimetro barometrico viene smussato; le pendenze sono limitate a ±30%.",
  },
  meanmax: {
    name: "Curva dei migliori sforzi",
    short: "Il tuo miglior passo corretto per la pendenza per ogni durata.",
    represents:
      "Il profilo passo-durata. La forma mostra i tuoi punti di forza: una curva piatta indica resistenza, una ripida velocità. Il modello CS si adatta sulla parte tra 3 e 20 minuti.",
    computed: ["Miglior media mobile della GAP per durate da 5 s a 3 h in ogni corsa, poi il massimo per durata nel periodo."],
    confidence: "Riflette solo ciò che hai davvero corso forte. I buchi nella curva indicano assenza di sforzi massimali a quella durata.",
  },
  hrv_night: {
    name: "HRV notturna",
    short: "Lo stato di recupero del sistema nervoso autonomo.",
    represents:
      "RMSSD medio notturno, valutato rispetto al tuo baseline personale e non a norme di popolazione. Un calo prolungato sotto la tua banda normale è un segnale precoce di fatica accumulata, malattia o stress.",
    computed: ["HRV notturna Garmin, ultima notte e media a 7 giorni, con la banda del tuo baseline. La Fase 3 aggiunge il nostro baseline logaritmico a 60 giorni e gli z-score."],
    confidence: "La singola notte è rumorosa; conta la tendenza a 7 giorni.",
  },
  rhr: {
    name: "Frequenza cardiaca a riposo",
    short: "La FC giornaliera stabile più bassa.",
    represents: "Un aumento di 5+ bpm per diversi giorni rispetto al baseline segnala spesso fatica, malattia, caldo o sonno scarso.",
    computed: ["FC a riposo giornaliera di Garmin. La Fase 3 aggiunge gli avvisi di scostamento dal baseline."],
    confidence: "Buona affidabilità giorno per giorno se l'orologio viene indossato ogni notte.",
  },
  race: {
    name: "Previsioni gara",
    short: "I tuoi tempi su 5 km, 10 km, mezza e maratona dal modello di Pulse.",
    represents:
      "Il tempo che la tua fisiologia attuale permette su un percorso piatto in buone condizioni, con passo regolare e buon rifornimento. È una lettura della forma, non una promessa: stato di allenamento, scarico, meteo e gestione della gara decidono il giorno.",
    computed: [
      "Si combinano due modelli indipendenti, ed entrambi vengono verificati sulle tue gare.",
      "Modello di prestazione (CS/D′). Fino a ~30 min, v = CS + D′/t. Oltre, la velocità scende sotto la CS in modo log-lineare: v = CS × (1 − E × ln(t / 30 min)) + D′/t. E, il coefficiente di resistenza, si calibra separatamente per mezza e maratona dalle tue gare passate (solo quelle prima della data della previsione). Una distanza mancante usa il rapporto di popolazione (E maratona = 1,25 × E mezza), e le due restano coerenti (E maratona tra 1 e 1,6 × E mezza, correggendo sempre verso il più lento); senza gare, un valore di popolazione corretto dal decoupling dei tuoi lunghi.",
      "Modello fisiologico (FC). La frazione media della FC max tenuta in gara parte dai valori di popolazione (5 km ~95,5%, 10 km ~92,5%, mezza ~89,5%, maratona ~85,5%) e si sposta verso quelle che hai davvero tenuto nelle tue gare (corrette per il caldo), con più peso al valore di popolazione quando le gare sono poche. Quella FC diventa passo con la tua relazione FC-velocità, corretta per la deriva cardiaca su mezza e maratona.",
      "Limiti fisiologici: una previsione più veloce del 94% della CS in maratona, del 99% in mezza o di CS + D′/t (con un margine del 15%) su 5 e 10 km è impossibile: un modello che la supera fino al 3% viene fermato al limite e pesa meno; oltre, viene escluso.",
      "Ogni modello si corregge con il proprio errore mediano sulle tue gare passate (solo in un verso: un modello troppo ottimista viene rallentato; uno che sembra troppo lento non viene accelerato). I modelli pesano in base al loro errore passato.",
      "Prudente per scelta: con poche gare per verificare, senza un calcolo plausibile della velocità critica o senza una maratona nello storico, il tempo mostrato si sposta verso il lato lento della banda. Man mano che arrivano dati torna verso il centro.",
    ],
    confidence:
      "I due modelli divergono di più quando alla CS manca un recente sforzo a tutta di 15–20 min. Una gara di 10 km o uno sforzo duro di 20 minuti li riconcilia e restringe la banda. La guida FC mostra la frequenza attesa al passo previsto, a inizio e a fine gara.",
    garmin: "Mostrate accanto alle previsioni gara Garmin quando disponibili.",
  },
  load: {
    name: "Carico di allenamento",
    short: "Lo stress di allenamento settimanale.",
    represents: "Quanto stress di allenamento accumuli ogni settimana. La pagina Carico mostra il modello di Pulse; il carico Garmin basato su EPOC resta come confronto.",
    computed: ["Vedi la spiegazione del modello di carico: rTSS dalla velocità critica per le corse, TRIMP calibrato sulla stessa scala per tutto il resto."],
    confidence: "Trasparente e riproducibile dai tuoi dati.",
  },
  load_model: {
    name: "Modello di carico: forma, fatica, condizione",
    short: "Il modello di stress di allenamento di Pulse, ancorato alla tua velocità critica.",
    represents:
      "La forma (CTL) è il carico a lungo termine, la fatica (ATL) quello a breve termine e la condizione (TSB) la differenza: negativa mentre costruisci, positiva quando sei fresco. L'ACWR confronta questa settimana con le ultime sei; monotonia e strain segnalano settimane pesanti e troppo uniformi.",
    computed: [
      "Corse con flusso FIT: rTSS = Σ(GAP²·dt) / CS² / 36, cioè ore × IF² × 100 con IF = GAP / CS ogni secondo, usando la velocità critica valida in quella data. Un'ora alla CS = 100 punti.",
      "Altre attività (forza, nuoto, corse senza flusso): TRIMP di Banister da durata e riserva di frequenza cardiaca, convertito in unità rTSS con un fattore calibrato sulle tue corse che hanno entrambi.",
      "Forma = media esponenziale a 42 giorni del carico giornaliero. Fatica = a 7 giorni. Condizione = forma − fatica del giorno precedente.",
      "ACWR = fatica / forma. Monotonia = media / deviazione standard del carico a 7 giorni (Foster). Strain = carico settimanale × monotonia.",
      "Proiezione: le stesse equazioni per i prossimi 28 giorni senza allenamento (riposo), con metà del carico recente (scarico) o con lo stesso carico (mantenimento).",
    ],
    confidence: "Buona quanto la velocità critica: se la CS è sottostimata, i carichi delle corse sono leggermente sovrastimati. Guarda tendenze e valori relativi.",
    garmin: "Il carico acuto/cronico Garmin usa l'EPOC dell'orologio; quello di Pulse si calcola dal passo rispetto alla tua soglia, quindi la scala è diversa ma l'andamento dovrebbe essere simile.",
  },
  durability: {
    name: "Durabilità",
    short: "Quanto a lungo mantieni l'efficienza prima che arrivi la fatica.",
    represents:
      "La capacità di mantenere il tuo profilo fisiologico nella parte finale degli sforzi lunghi. Due runner con la stessa soglia possono correre una maratona in modo molto diverso se uno inizia a derivare al km 20 e l'altro al km 35.",
    computed: [
      "In ogni corsa costante di almeno 75 minuti si calcola l'efficienza media (GAP ÷ FC) tra il 10° e il 30° minuto come riferimento.",
      "Si segue poi l'efficienza su una finestra mobile di 10 minuti; il punto di deriva è il primo km in cui resta più del 5% sotto il riferimento per 5 minuti.",
      "Sugli ultimi 60 giorni: punto di deriva mediano, quota di lunghi senza deriva, il lungo più lungo senza deriva e decoupling Pa:HR mediano.",
    ],
    confidence: "Servono alcuni lunghi costanti. Caldo, salite e rifornimento la influenzano; confronta corse simili.",
  },
  heat: {
    name: "Correzione per il caldo",
    short: "Quanto sale la tua frequenza cardiaca col caldo, misurato sulle tue corse.",
    represents:
      "Il caldo alza la FC a parità di sforzo (più sangue verso la pelle, temperatura corporea più alta). Senza correzione le corse estive sembrano meno efficienti e le stime basate sulla FC cambiano con le stagioni.",
    computed: [
      "Il meteo all'inizio di ogni corsa arriva da Garmin (stazione più vicina): temperatura, punto di rugiada, umidità, vento.",
      "L'intensità di ogni segmento costante è espressa rispetto alla velocità critica valida in quella data (GAP / CS), così i cambiamenti di forma durante l'anno si annullano.",
      "La FC viene messa in relazione con l'intensità relativa su tutta la tua storia; i residui si regrediscono su max(0, T − T0) per temperatura dell'aria e punto di rugiada. Si tengono la soglia e la variabile migliori.",
      "Le stime basate sulla FC usano poi la FC corretta per condizioni fresche: FC − k × max(0, T − T0).",
    ],
    formula: "FC_fresco = FC − k · max(0, T − T₀)",
    confidence: "Dati della stazione meteo all'inizio della corsa, non sulla pelle né per tutta la corsa. L'effetto è più chiaro sopra i 20°C.",
  },
  backtest: {
    name: "Storico delle previsioni",
    short: "Quanto le previsioni di Pulse sono andate vicine alle tue gare reali.",
    represents: "Il test onesto di un modello: cosa avrebbe previsto prima di ogni gara, confrontato con quello che hai corso.",
    computed: [
      "Le gare vengono riconosciute in automatico: distanza standard (±2,5%), corsa continua a passo regolare con FC da gara; contano anche l'etichetta gara di Garmin e i nomi tipici. Puoi correggere qualsiasi attività.",
      "Per ogni gara, la previsione calcolata da Pulse nella settimana precedente viene riportata alla distanza esatta corsa (Riegel, esponente 1,06) e confrontata col risultato.",
      "Nessuno sguardo al futuro: FC max, coefficiente di resistenza, frazioni di FC gara e correzione di ogni modello a una data usano solo gare e corse precedenti. (La correzione per il caldo è ancora stimata su tutto lo storico.)",
      "Le gare riconosciute contano anche come sforzi massimali per la velocità critica, e le tue mezze e maratone calibrano il coefficiente di resistenza per le previsioni successive.",
    ],
    formula: "errore % = (previsto − reale) / reale × 100",
    confidence: "Poche gare; una gara non corsa a tutta può falsare il quadro, quindi segnala come 'Non gara'.",
  },
  readiness: {
    name: "Recupero notturno",
    short: "Quanto bene il corpo ha recuperato durante la notte, rispetto ai tuoi valori normali.",
    represents:
      "Un punteggio 0–100 del recupero autonomico e del sonno: HRV, FC a riposo e sonno dell'ultima notte confrontati con la tua norma. Non è la prontezza all'allenamento. La fatica muscolare di una seduta dura non si vede nell'HRV o nel sonno del mattino dopo, quindi il carico di ieri e la condizione sono mostrati a parte, e il consiglio li combina.",
    computed: [
      "HRV: ln(HRV notturna). L'ultima notte e la media a 7 giorni si confrontano con media e deviazione standard a 60 giorni. La banda normale è la media a 60 giorni ± 0,5 deviazioni standard.",
      "FC a riposo: media a 3 giorni rispetto a media e deviazione standard a 60 giorni.",
      "Sonno: ultima notte rispetto alla tua media a 60 giorni; fabbisogno = mediana a 60 giorni (almeno 7 h); debito = somma delle carenze delle ultime 7 notti.",
      "Punteggio = 60 + w₁·z(HRV) + w₂·z(FC riposo) + w₃·z(sonno), limitato tra 0 e 100. Pesi predefiniti 12 / −10 / 8.",
      "Calibrazione: i pesi vengono stimati su come sono andate davvero le tue corse costanti (efficienza rispetto alla mediana a 28 giorni, corretta per il caldo) in base ai valori di quella mattina. Si usano solo se la relazione è significativa (≥ 40 corse, r ≥ 0,15).",
      "Consiglio: se il punteggio è buono ma il carico di ieri era oltre 1,5× la tua media giornaliera (forma) o la condizione è sotto −15, il carico è ancora nelle gambe: tieni la giornata facile.",
      "Avvisi: HRV sotto la banda per 3+ giorni; HRV bassa e FC a riposo alta insieme (possibile malattia o sovraccarico); debito di sonno oltre 5 h; ACWR oltre 1,5.",
    ],
    formula: "recupero = 60 + 12·z_HRV − 10·z_FC + 8·z_sonno",
    confidence: "Servono circa 3 settimane di dati notturni per costruire i riferimenti.",
  },
};
