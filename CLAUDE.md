# Running data project

Giacomo is an experienced runner preparing for a marathon on **2026-11-27**.
This repo syncs his Garmin data locally (see README.md).

## Secrets: hard rules
- Garmin credentials live only in macOS Keychain, service `garmin-sync`: accounts
  `personal-api-key` (official Personal API key) and `oauth-tokens` (optional unofficial login).
- Never read them: no `security find-generic-password`, `keyring get`, or code that prints
  `keyring.get_password`. Never run `garmin-sync set-key` or `login` (Giacomo runs them himself).
- `garmin-sync status` is safe (prints only expiry). `garmin-sync sync` is safe to run.

## Training analysis: where to look
1. `analysis/summary.md`: snapshot (countdown, last 12 weeks, last 14 runs, latest physiology).
2. `analysis/weekly.csv`, `runs.csv`, `daily.csv`, `metrics.csv`, `laps_recent.csv` (see `analysis/README.md`).
3. Our own model estimates (CS, LT1/LT2, zones, efficiency, decoupling): `analysis/estimates.csv`, `zones.csv`,
   `run_features.csv`; maths in `src/garmin_sync/engine/models.py`. Recompute offline: `uv run garmin-sync models`.
4. Per-second streams: `sqlite3 data/garmin.db` table `samples` (activity_id, t_s, hr, speed_mps, cadence_spm, altitude_m, power_w, lat/lon...).
5. Anything else: raw Garmin JSON under `data/raw/`.

Refresh with `uv run garmin-sync sync` (network) or `uv run garmin-sync build` (offline).
