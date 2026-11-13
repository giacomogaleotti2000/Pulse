# Running data project

Giacomo is an experienced runner preparing for a marathon on **2026-11-27**.
This repo syncs Garmin data locally (see README.md). It is multi-athlete: each profile lives in
`data/profiles/<slug>/` (raw/, garmin.db, analysis/); `data/profiles.json` lists profiles and the active one.
Giacomo's profile slug is `giacomo`. Below, `P` = `data/profiles/giacomo`.

## Secrets: hard rules
- Garmin credentials live only in macOS Keychain, service `garmin-sync`: accounts
  `<slug>:personal-api-key` and `<slug>:oauth-tokens` (Giacomo's may still be the legacy un-prefixed ones).
- Never read them: no `security find-generic-password`, `keyring get`, or code that prints
  `keyring.get_password`. Never run `garmin-sync set-key` or `login` (Giacomo runs them himself).
- `garmin-sync status` is safe (prints only expiry). `garmin-sync sync` is safe to run.

## Training analysis: where to look
1. `P/analysis/summary.md`: snapshot (last 12 weeks, last 14 runs, latest physiology).
2. `P/analysis/weekly.csv`, `runs.csv`, `daily.csv`, `metrics.csv`, `laps_recent.csv` (see `P/analysis/README.md`).
3. Our own model estimates (CS, LT1/LT2, zones, efficiency, decoupling): `P/analysis/estimates.csv`, `zones.csv`,
   `run_features.csv`; maths in `src/garmin_sync/engine/models.py`. Recompute offline: `uv run garmin-sync models`.
4. Trainings engine (`src/garmin_sync/engine/trainings.py`): tables `confidence` (how reliable each estimate is) and `workouts`
   (personalised sessions with expected HR/load). Use them when suggesting sessions.
5. Workout types (easy, long, threshold/VO2 intervals, tempo, long with pace blocks…): table `workout_types` (type, confidence, summary, detail JSON with bouts/zones), structure cache `run_structure`; logic in `src/garmin_sync/engine/sessions.py`, manual overrides in `overrides.json` → `workouts`. Shown on the Pulse Calendar page.
6. Per-second streams: `sqlite3 P/garmin.db` table `samples`; load model in `load_daily`/`activity_load`, body monitor in `body_daily` (activity_id, t_s, hr, speed_mps, cadence_spm, altitude_m, power_w, lat/lon...).
7. Anything else: raw Garmin JSON under `P/raw/`.

Refresh with `uv run garmin-sync [--profile slug] sync` (network) or `build` (offline).
