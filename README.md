# garmin-sync

Pulls everything Garmin Connect exposes (activities with per-second FIT streams, laps, HR zones,
sleep, HRV, resting HR, body battery, stress, training readiness/status/load, VO2max, race
predictions, endurance/hill score, lactate threshold, weight) into local storage, with a
dashboard and analysis-ready exports.

Two backends, used together:
- **Garmin Connect Personal API** (official, self-generated key; preferred): activities, FIT files,
  sleep, HRV, daily summaries, body battery, stress, SpO2, weight, HR zones, fitness age.
- **Unofficial login** via [`garminconnect`](https://github.com/cyberjunky/python-garminconnect) (optional):
  adds what the Personal API lacks: training status/readiness, acute/chronic load, VO2max trend,
  race predictions, endurance/hill score, lactate threshold, splits, weather.

## Setup

```bash
uv sync
uv run garmin-sync set-key    # paste your Personal API key (hidden prompt) -> OS credential store
uv run garmin-sync login      # optional: email/password/MFA; only OAuth tokens are kept, in the credential store
uv run garmin-sync sync       # first run downloads full history (resumable; rerun if rate-limited)
uv run garmin-sync dashboard  # http://localhost:8501
```

## Credentials

Secrets live only in the operating system's credential store, through `keyring`
(`src/garmin_sync/credstore.py`): macOS Keychain, Windows Credential Manager (long OAuth tokens
are split into chunks to fit its size limit) or Linux Secret Service. Never on disk.

## Installers (macOS and Windows)

The GitHub Action `.github/workflows/installers.yml` builds an Apple Silicon `.dmg` and a Windows
x64 `.exe` (NSIS). Run it from Actions → Installers → Run workflow, or push a tag such as `v0.2.0`
to also attach them to a draft release. The installer bundles the Python sync code and `uv`; on
first sync, uv downloads Python and the dependencies. The installed app keeps its venv and data in
its own app-data folder (`~/Library/Application Support/dev.giacomo.pulse` or
`%APPDATA%\dev.giacomo.pulse`). Builds are unsigned: on macOS right-click → Open the first time; on
Windows SmartScreen → More info → Run anyway. A local `npm run tauri build` still runs against
this checkout and its `data/`, as before.

## Commands

| command | what it does |
|---|---|
| `set-key` | store Personal API key in the OS credential store (`garmin-sync` / `<slug>:personal-api-key`); `--stdin` reads it from standard input |
| `login` / `logout` | store unofficial OAuth tokens / remove all credentials |
| `status` | token presence + expiry (never prints the token) |
| `sync [--since YYYY-MM-DD] [--days N] [--limit-activities N]` | fetch new data → raw → SQLite → `analysis/` |
| `build [--samples]` | rebuild SQLite + exports from `data/raw` offline |
| `export` | rewrite `analysis/` |
| `dashboard` | Streamlit dashboard |

## Profiles (multiple athletes)

`garmin-sync profiles` lists them, `garmin-sync use <slug>` switches, `garmin-sync add-profile "Name"` creates one,
`--profile <slug>` targets one for any command. In the Pulse app: the athlete menu at the top of the sidebar →
**Add athlete** (name + their own Garmin Personal API key, stored in the OS credential store) → first sync runs automatically.

## Layout (per profile, under data/profiles/<slug>/)

```
data/raw/activities/<id>/   list_item, activity, details, splits, hr_zones, weather... (.json) + activity.fit
data/raw/daily/<date>/      summary, sleep, hrv, training_readiness, training_status, body_battery, stress...
data/raw/ranges/<metric>/   race_predictions, endurance_score, hill_score, lactate_threshold, weigh_ins...
data/raw/profile/           user profile, HR zones, PRs, devices, gear, upcoming race, scheduled workouts
data/garmin.db              SQLite: activities, laps, samples (per-second), daily, metrics
analysis/                   CSV + summary.md for analysis (see analysis/README.md)
```

`data/` and `analysis/` are gitignored. No secrets are ever written to disk.

## Pulse desktop app (Rust / Tauri)

`app/` is a native macOS app: Rust core (`app/src-tauri/src/lib.rs`) reads `data/garmin.db` read-only and runs
`garmin-sync sync` from the **Update data** button with live progress; the UI (`app/src/`) shows our model estimates
with an ⓘ panel on every metric explaining what it represents and how it is computed (`app/src/metrics.ts`).

```bash
cd app && npm install
npx tauri dev                      # develop
npx tauri build                    # -> app/src-tauri/target/release/bundle/macos/Pulse.app
./src-tauri/target/debug/pulse --serve 1421 & npx vite   # browser mode at http://localhost:1420 (no sync button)
```
