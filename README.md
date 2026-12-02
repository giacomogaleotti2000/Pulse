<div align="center">

# Pulse

**Your Garmin running data, on your own computer, analysed with published sports science.**

Pulse downloads your full Garmin history through Garmin's official Personal API, keeps it in a local
database, and turns it into your own estimates of critical speed, thresholds, zones, training load and
race times. Every number has an ⓘ panel that says what it means, how it is computed and which study it
comes from.

[**Download for macOS**](https://github.com/giacomogaleotti2000/Pulse/releases/latest) ·
[**Download for Windows**](https://github.com/giacomogaleotti2000/Pulse/releases/latest) ·
[Features](#features) · [Install](#install) · [Build from source](#build-from-source) ·
[Italiano](#italiano)

![Pulse overview](docs/screenshots/overview.png)

</div>

## Why Pulse

- **Your data stays with you.** Activities, per-second streams, sleep, HRV and daily metrics are stored in
  a SQLite database on your disk. There is no Pulse server and no account to create.
- **Official access.** Pulse uses the Garmin Connect *Personal API key* you create yourself. The key is
  kept in your operating system's credential store (macOS Keychain, Windows Credential Manager), never in
  a file.
- **Estimates from your own data.** Instead of showing Garmin's numbers back to you, Pulse fits its own
  models to your runs and shows Garmin's values next to them for comparison.
- **Explained, not magic.** Each method cites its source (Riegel 1981, Tanda 2011, Smyth &
  Muniz-Pumares 2020, Banister 1991, Seiler 2010, Rogers et al. 2021 and others). When data are thin,
  Pulse says so, stays conservative and suggests the session or test that would fill the gap.
- **Several athletes.** Add a coach's athletes, a partner or a friend, each with their own key.
- **English and Italian** interface.

## Features

### Race predictions
5 km to marathon, from an ensemble of five methods: Riegel with your personal fatigue exponent, critical
speed (with the marathon fraction from Smyth & Muniz-Pumares 2020), heart-rate/speed relation, Tanda
2011 (weekly volume and training pace) and long-run evidence. Each method is weighted by how reliable it
has been on your own past races, and the result comes with an uncertainty band and a backtest.

![Predictions](docs/screenshots/predictions.png)

### Thresholds and zones
Critical speed and D′, LT1 and LT2 heart rate, HRV-based thresholds (DFA α1), critical power if you run
with power, and pace at a reference heart rate. Zones are derived from these estimates, not from a
generic % of max HR.

![Thresholds](docs/screenshots/thresholds.png)

### Calendar and workout recognition
A week-by-week calendar with weekly totals and fitness, fatigue and form (CTL / ATL / TSB). Each run is
classified automatically (easy, long, tempo, threshold or VO2 intervals, long run with blocks…) from its
laps or, without laps, from the pace profile, with a summary like "3 × 3000 m @ 4:06".

![Calendar](docs/screenshots/calendar.png)

### Activity detail
Per-second pace, grade-adjusted pace, heart rate, cadence and elevation, laps, aerobic decoupling and
efficiency over the run, heat correction.

![Activity](docs/screenshots/activity.png)

### Trainings
Personalised sessions with the expected heart rate and load for each, plus what data is missing to make
the estimates more reliable and which workout or test would provide it.

![Trainings](docs/screenshots/trainings.png)

### Load, body and recovery
Training load (CTL, ATL, TSB, ACWR, monotony), overnight HRV, resting HR, sleep, body battery, stress and
an overnight recovery score whose weights are calibrated on your own data.

### Custom charts
Plot any metric against any other or over time, for runs or days, and save your charts.

![Custom charts](docs/screenshots/custom.png)

### Methods
A built-in guide explains every model, its formula, its assumptions and its references.

![Methods](docs/screenshots/methods.png)

## Install

### 1. Download

Get the latest installer from the [**Releases page**](https://github.com/giacomogaleotti2000/Pulse/releases/latest):

| System | File |
|---|---|
| macOS (Apple Silicon, M1 or newer) | `Pulse_x.y.z_aarch64.dmg` |
| Windows 10/11 (64-bit) | `Pulse_x.y.z_x64-setup.exe` |

The installers are not yet signed, so the system warns the first time you open Pulse:

- **macOS**: open the `.dmg` and drag Pulse to Applications. The first time, right-click Pulse →
  **Open** → **Open**. If macOS says the app "is damaged", run
  `xattr -dr com.apple.quarantine /Applications/Pulse.app` in Terminal and open it again.
- **Windows**: on the SmartScreen window click **More info** → **Run anyway**. The Windows build is new
  and less tested than the Mac one; please [open an issue](https://github.com/giacomogaleotti2000/Pulse/issues)
  if something does not work.

An internet connection is needed on the first sync: Pulse downloads its own Python runtime (through
[uv](https://github.com/astral-sh/uv)) the first time, then your Garmin history.

### 2. Create your Garmin Personal API key

1. Sign in to [Garmin Connect](https://connect.garmin.com) on the web.
2. Open the **Personal API Key** page, choose **Create Key**, accept the terms and pick an expiry
   (1 year is easiest).
3. Copy the key. It is shown only once.

### 3. Add yourself as an athlete

Open Pulse, click the athlete menu at the top of the sidebar → **Add athlete**, enter your name and paste
the key, then **Save and download data**. The first sync downloads your whole history and can take a
while; it is resumable, so if Garmin rate-limits you just press **Update data** later. After that, each
update only fetches what is new.

Your data live in the app-data folder:
`~/Library/Application Support/dev.giacomo.pulse` (macOS) or `%APPDATA%\dev.giacomo.pulse` (Windows).

### Optional: extra Garmin metrics

The Personal API covers activities, FIT files, sleep, HRV, daily summaries, body battery, stress, SpO2,
weight and HR zones. Garmin's training status, readiness, VO2max trend, race predictions and lactate
threshold are only available through the unofficial login of
[`garminconnect`](https://github.com/cyberjunky/python-garminconnect). It is optional and only needed if
you want Garmin's values side by side with Pulse's; see [Command line](#command-line).

## Build from source

Requirements: [uv](https://github.com/astral-sh/uv), Node.js 22, Rust (stable).

```bash
git clone https://github.com/giacomogaleotti2000/Pulse.git
cd Pulse
uv sync

# store your Personal API key in the OS credential store (hidden prompt)
uv run garmin-sync set-key
# or, from a password manager / script:
#   printf '%s' "$KEY" | uv run garmin-sync set-key --stdin

uv run garmin-sync sync          # first run downloads the full history (resumable)

cd app && npm install
npx tauri dev                    # run the desktop app against this checkout's data/
npx tauri build                  # build Pulse.app / the installer for your system
```

Browser mode, without the sync button:

```bash
cd app
./src-tauri/target/debug/pulse --serve 1421 &   # read-only data server
npx vite                                         # http://localhost:1420
```

The installers are built by the [Installers](.github/workflows/installers.yml) GitHub Action: run it from
**Actions → Installers → Run workflow**, or push a tag such as `v0.2.0` to attach the `.dmg` and `.exe`
to a draft release.

### Command line

| command | what it does |
|---|---|
| `set-key [--stdin]` | store the Personal API key in the OS credential store |
| `login` / `logout` | store the optional unofficial OAuth tokens / remove all credentials |
| `status` | which credentials are present and when they expire (never prints them) |
| `check` | verify that the stored credentials work |
| `sync [--since YYYY-MM-DD] [--days N]` | fetch new data → raw JSON → SQLite → `analysis/` |
| `build [--samples]` | rebuild SQLite and exports offline from `data/raw` |
| `models` | recompute Pulse's estimates offline |
| `export` | rewrite the CSV exports in `analysis/` |
| `dashboard` | lightweight Streamlit dashboard at http://localhost:8501 |
| `profiles` / `use <slug>` / `add-profile "Name"` | manage athletes; `--profile <slug>` targets one for any command |

### Data layout

Each athlete has a folder `data/profiles/<slug>/`:

```
raw/activities/<id>/   activity, details, splits, HR zones, weather (.json) + activity.fit
raw/daily/<date>/      summary, sleep, HRV, body battery, stress, readiness…
raw/ranges/<metric>/   race predictions, endurance/hill score, lactate threshold, weigh-ins…
garmin.db              SQLite: activities, laps, per-second samples, daily metrics, model estimates
analysis/              CSV exports and a summary.md, handy for your own analysis
```

`data/` and `analysis/` are git-ignored, and no secret is ever written to disk.

### Project structure

```
src/garmin_sync/          Python: Garmin sync, SQLite build, exports
src/garmin_sync/engine/   models (CS, thresholds, zones), predictions, load, body, workout recognition
app/src-tauri/            Rust core of the desktop app (reads garmin.db, runs the sync)
app/src/                  TypeScript UI (ECharts), metric explanations in English and Italian
```

## Privacy

Pulse talks only to Garmin (and, on first launch, downloads Python through uv). It has no analytics and
no server of its own. Credentials live in the OS credential store; everything else is in plain files you
can inspect, back up or delete.

## Disclaimer

Pulse is an independent project, not affiliated with or endorsed by Garmin. Garmin and Garmin Connect
are trademarks of Garmin Ltd. Estimates are for training guidance only and are not medical advice.

## License

No open-source license has been chosen yet, so all rights are reserved by the author. You are welcome to
download and use the app; please ask before redistributing or reusing the code.

---

## Italiano

**Pulse** scarica tutta la tua storia Garmin tramite la *Personal API* ufficiale, la salva in un database
sul tuo computer e calcola le tue stime di velocità critica, soglie (LT1/LT2), zone, carico di allenamento
e tempi gara, con un ensemble di cinque metodi tratti dalla letteratura scientifica (Riegel, Tanda 2011,
Smyth & Muniz-Pumares 2020, frequenza cardiaca, lunghi). Ogni numero ha un pannello ⓘ che spiega cosa
rappresenta, come è calcolato e da quale studio viene. Include calendario con riconoscimento automatico
degli allenamenti, dettaglio attività, sezione Allenamenti con sedute personalizzate, grafici
personalizzati e più atleti. L'interfaccia è in italiano e inglese (selettore in basso a sinistra).

![Pulse in italiano](docs/screenshots/overview-it.png)

### Installazione

1. Scarica l'installer dalla [pagina Releases](https://github.com/giacomogaleotti2000/Pulse/releases/latest):
   `.dmg` per Mac (Apple Silicon), `.exe` per Windows 10/11.
2. Gli installer non sono ancora firmati.
   **Mac**: trascina Pulse in Applicazioni, poi la prima volta tasto destro → **Apri** → **Apri**
   (se dice che l'app "è danneggiata": `xattr -dr com.apple.quarantine /Applications/Pulse.app` nel Terminale).
   **Windows**: nella finestra SmartScreen **Ulteriori informazioni** → **Esegui comunque**.
   La versione Windows è nuova e meno collaudata: segnala eventuali problemi nelle
   [Issues](https://github.com/giacomogaleotti2000/Pulse/issues).
3. Crea la chiave: accedi a [Garmin Connect](https://connect.garmin.com) dal web, apri la pagina
   **Personal API Key**, **Create Key**, accetta i termini e scegli la scadenza (1 anno è la più comoda),
   poi copia la chiave (viene mostrata una sola volta).
4. Apri Pulse → menu atleta in cima alla barra laterale → **Aggiungi atleta**, inserisci nome e chiave,
   poi **Salva e scarica i dati**. La chiave resta solo nel portachiavi del sistema (Portachiavi di macOS
   o Gestione credenziali di Windows), mai su file.

Il primo aggiornamento scarica tutta la storia e può richiedere tempo; se Garmin limita le richieste,
premi di nuovo **Aggiorna dati** più tardi: riprende da dove si era fermato. Per compilare dal codice
sorgente vedi [Build from source](#build-from-source).
