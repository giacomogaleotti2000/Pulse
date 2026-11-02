# garmin-sync

Pulls everything Garmin Connect exposes (activities with per-second FIT streams, laps, HR zones,
sleep, HRV, resting HR, body battery, stress, training readiness/status/load, VO2max, race
predictions, endurance/hill score, lactate threshold, weight) into local storage, with a
dashboard and analysis-ready exports.

Uses the unofficial [`garminconnect`](https://github.com/cyberjunky/python-garminconnect) library
(Garmin has no official personal API).

## Setup

```bash
uv sync
uv run garmin-sync login      # you type email/password/MFA; only OAuth tokens are kept, in macOS Keychain
uv run garmin-sync sync       # first run downloads full history (resumable; rerun if rate-limited)
uv run garmin-sync dashboard  # http://localhost:8501
```

## Commands

| command | what it does |
|---|---|
| `login` / `logout` | store / remove OAuth tokens in Keychain (`garmin-sync` / `oauth-tokens`) |
| `status` | token presence + expiry (never prints the token) |
| `sync [--since YYYY-MM-DD] [--days N] [--limit-activities N]` | fetch new data → raw → SQLite → `analysis/` |
| `build [--samples]` | rebuild SQLite + exports from `data/raw` offline |
| `export` | rewrite `analysis/` |
| `dashboard` | Streamlit dashboard |

## Layout

```
data/raw/activities/<id>/   list_item, activity, details, splits, hr_zones, weather... (.json) + activity.fit
data/raw/daily/<date>/      summary, sleep, hrv, training_readiness, training_status, body_battery, stress...
data/raw/ranges/<metric>/   race_predictions, endurance_score, hill_score, lactate_threshold, weigh_ins...
data/raw/profile/           user profile, HR zones, PRs, devices, gear, upcoming race, scheduled workouts
data/garmin.db              SQLite: activities, laps, samples (per-second), daily, metrics
analysis/                   CSV + summary.md for analysis (see analysis/README.md)
```

`data/` and `analysis/` are gitignored. No secrets are ever written to disk.
