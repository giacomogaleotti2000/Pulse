"""Fetch Garmin data into data/raw as JSON (and FIT files).

The raw folder is the source of truth: `build` turns it into SQLite without
touching the network. Fetches are resumable; a file that already exists is
skipped, except for the most recent days, which Garmin keeps updating.
"""

from __future__ import annotations

import io
import json
import logging
import time
import zipfile
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Callable

from garminconnect import Garmin, GarminConnectTooManyRequestsError

from .paths import RAW
from .personal import NotSupported

log = logging.getLogger("garmin_sync")

THROTTLE_S = 0.25  # per call, per worker
WORKERS = 3  # parallel calls; modest to stay clear of Garmin's rate limit
REFRESH_RECENT_DAYS = 1  # today and yesterday are still being updated by Garmin


class RateLimited(Exception):
    pass


def _write(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=1, default=str))
    tmp.replace(path)


def fetch(path: Path, fn: Callable[[], Any], force: bool = False) -> Any:
    """Call fn and store its JSON at path, unless already stored."""
    if path.exists() and not force:
        return None
    try:
        data = fn()
    except GarminConnectTooManyRequestsError as e:
        raise RateLimited(str(e)) from e
    except NotSupported:
        return None
    except Exception as e:  # endpoint not supported for this user/device, etc.
        log.debug("fetch failed %s: %s", path, e)
        _write(path.with_suffix(".error.json"), {"error": str(e)[:500]})
        return None
    _write(path, data)
    time.sleep(THROTTLE_S)
    return data


def fresh_today(path: Path) -> bool:
    """True if the file was already written today (no need to refresh slow-changing data)."""
    try:
        return date.fromtimestamp(path.stat().st_mtime) == date.today()
    except OSError:
        return False


def run_parallel(tasks: list[tuple[Path, Callable[[], Any], bool]]) -> int:
    """Run (path, fn, force) fetches with a small thread pool. Returns how many were fetched."""
    from concurrent.futures import ThreadPoolExecutor

    todo = [t for t in tasks if t[2] or not t[0].exists()]
    if not todo:
        return 0
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        results = list(ex.map(lambda t: fetch(*t), todo))
    return sum(r is not None for r in results)


def _daterange(start: date, end: date):
    d = start
    while d <= end:
        yield d
        d += timedelta(days=1)


# ---------------------------------------------------------------- profile

def sync_profile(g: Garmin) -> None:
    out = RAW / "profile"
    today = date.today().isoformat()
    calls = {
        "user_profile": g.get_user_profile,
        "userprofile_settings": g.get_userprofile_settings,
        "heart_rate_zones": g.get_heart_rate_zones,
        "personal_records": lambda: g.get_personal_record(),
        "devices": g.get_devices,
        "primary_training_device": g.get_primary_training_device,
        "lifetime_totals": g.get_lifetime_totals,
        "primary_event": g.get_primary_event,
        "upcoming_events": lambda: g.get_upcoming_events(),
        "active_training_plans": lambda: g.get_active_training_plans(),
        "scheduled_workouts": lambda: g.get_scheduled_workouts_by_period(today, (date.today() + timedelta(days=60)).isoformat()),
        "race_predictions_latest": lambda: g.get_race_predictions(),
        "lactate_threshold_latest": lambda: g.get_lactate_threshold(latest=True),
        "stamina_curve": lambda: g.get_stamina_curve(),
        "running_economy": lambda: g.get_running_economy(),
    }
    # Profile data changes rarely: refresh at most once a day.
    run_parallel([(out / f"{name}.json", fn, not fresh_today(out / f"{name}.json")) for name, fn in calls.items()])
    if fresh_today(out / "gear.json"):
        return
    try:
        prof = g.get_user_profile_base() or {}
        upn = prof.get("userProfileNumber") or prof.get("profileId")
        if upn:
            fetch(out / "gear.json", lambda: g.get_gear(str(upn)), force=True)
    except Exception as e:
        log.debug("gear lookup failed: %s", e)


# ---------------------------------------------------------------- daily

def _unofficial(g):
    """Some payloads are far richer from the unofficial API (sleep: hypnogram, sleep HR,
    5-min HRV, SpO2, respiration, stress, body battery). Use it explicitly when logged in."""
    u = getattr(g, "unofficial", g)
    if u is None:
        raise NotSupported("unofficial login not available")
    return u


# Refreshed for today and yesterday on every sync (Garmin is still updating them).
DAILY_CALLS: dict[str, Callable[[Garmin, str], Any]] = {
    "sleep_detail": lambda g, d: _unofficial(g).get_sleep_data(d),  # hypnogram, sleep HR, HRV, SpO2, breathing
    "summary": lambda g, d: g.get_user_summary(d),
    "hrv": lambda g, d: g.get_hrv_data(d),
    "training_readiness": lambda g, d: g.get_training_readiness(d),
    "training_status": lambda g, d: g.get_training_status(d),
    "heart_rates": lambda g, d: g.get_heart_rates(d),
    "stress": lambda g, d: g.get_stress_data(d),  # also carries the body battery timeline
}
# Fetched once per day when missing, never refreshed (slow-changing or fallbacks).
DAILY_ONCE: dict[str, Callable[[Garmin, str], Any]] = {
    "body_composition": lambda g, d: g.get_body_composition(d),
}


def sync_daily(g: Garmin, start: date, end: date) -> int:
    recent = end - timedelta(days=REFRESH_RECENT_DAYS)
    calls = dict(DAILY_CALLS)
    if getattr(g, "unofficial", g) is None:
        calls["sleep"] = lambda g_, d: g_.get_sleep_data(d)  # Personal API sleep, when there's no detailed sleep
    tasks = []
    for d in _daterange(start, end):
        ds = d.isoformat()
        base = RAW / "daily" / ds
        for name, fn in calls.items():
            tasks.append((base / f"{name}.json", (lambda f=fn, x=ds: f(g, x)), d >= recent))
        for name, fn in DAILY_ONCE.items():
            tasks.append((base / f"{name}.json", (lambda f=fn, x=ds: f(g, x)), False))
    return run_parallel(tasks)


# ---------------------------------------------------------------- ranges

def _chunks(start: date, end: date, days: int):
    s = start
    while s <= end:
        e = min(end, s + timedelta(days=days - 1))
        yield s, e
        s = e + timedelta(days=1)


RANGE_CALLS: dict[str, tuple[int, Callable[[Garmin, str, str], Any]]] = {
    "race_predictions": (28, lambda g, s, e: g.get_race_predictions(s, e, "daily")),
    "endurance_score": (28, lambda g, s, e: g.get_endurance_score(s, e, "daily")),
    "hill_score": (28, lambda g, s, e: g.get_hill_score(s, e)),
    "running_tolerance": (28, lambda g, s, e: g.get_running_tolerance(s, e, "daily")),
    "lactate_threshold": (180, lambda g, s, e: g.get_lactate_threshold(latest=False, start_date=s, end_date=e)),
    "max_metrics": (28, lambda g, s, e: g.get_max_metrics_range(s, e)),
    "weigh_ins": (90, lambda g, s, e: g.get_weigh_ins(s, e)),
}


def sync_ranges(g: Garmin, start: date, end: date) -> None:
    """Trend metrics in fixed chunks; the open (latest) chunk is refreshed at most once a day."""
    tasks = []
    for name, (size, fn) in RANGE_CALLS.items():
        for s, e in _chunks(start, end, size):
            ss, es = s.isoformat(), e.isoformat()
            path = RAW / "ranges" / name / f"{ss}_{es}.json"
            open_chunk = e >= end - timedelta(days=REFRESH_RECENT_DAYS)
            tasks.append((path, (lambda f=fn, a=ss, b=es: f(g, a, b)), open_chunk and not fresh_today(path)))
    run_parallel(tasks)


# ---------------------------------------------------------------- activities

def sync_activity_list(g: Garmin) -> list[dict]:
    """Activity list, newest first. Incremental: stops at the first page whose activities are all
    already downloaded; a full re-list (to catch renamed or deleted activities) runs weekly."""
    idx = RAW / "activities" / "_index.json"
    known = json.loads(idx.read_text()) if idx.exists() else []
    full = not known or (date.today() - date.fromtimestamp(idx.stat().st_mtime)).days >= 7
    known_ids = {a["activityId"] for a in known}
    out: list[dict] = []
    start, page = 0, 100 if full else 20
    while True:
        batch = g.get_activities(start, page)
        if not batch:
            break
        out.extend(batch)
        start += len(batch)
        if not full and all(a["activityId"] in known_ids for a in batch):
            break
    if not full:
        new_ids = {a["activityId"] for a in out}
        out = out + [a for a in known if a["activityId"] not in new_ids]
    _write(idx, out)
    return out


def sync_activity(g: Garmin, act: dict) -> bool:
    aid = str(act["activityId"])
    base = RAW / "activities" / aid
    if (base / "_complete").exists():
        return False
    _write(base / "list_item.json", act)
    fetch(base / "activity.json", lambda: g.get_activity(aid))
    fetch(base / "details.json", lambda: g.get_activity_details(aid, maxchart=100000, maxpoly=100000))
    fetch(base / "splits.json", lambda: g.get_activity_splits(aid))
    fetch(base / "typed_splits.json", lambda: g.get_activity_typed_splits(aid))
    fetch(base / "split_summaries.json", lambda: g.get_activity_split_summaries(aid))
    fetch(base / "hr_zones.json", lambda: g.get_activity_hr_in_timezones(aid))
    fetch(base / "power_zones.json", lambda: g.get_activity_power_in_timezones(aid))
    fetch(base / "weather.json", lambda: g.get_activity_weather(aid))
    fetch(base / "gear.json", lambda: g.get_activity_gear(aid))

    fit_path = base / "activity.fit"
    if not fit_path.exists():
        try:
            blob = g.download_activity(aid, dl_fmt=Garmin.ActivityDownloadFormat.ORIGINAL)
            if isinstance(blob, str):
                blob = blob.encode("latin-1")
            time.sleep(THROTTLE_S)
            if blob[:2] == b"PK":
                with zipfile.ZipFile(io.BytesIO(blob)) as z:
                    fits = [n for n in z.namelist() if n.lower().endswith(".fit")]
                    if fits:
                        fit_path.write_bytes(z.read(fits[0]))
            elif blob[8:12] == b".FIT":
                fit_path.write_bytes(blob)
        except GarminConnectTooManyRequestsError as e:
            raise RateLimited(str(e)) from e
        except NotSupported:
            pass
        except Exception as e:
            log.debug("FIT download failed %s: %s", aid, e)
    (base / "_complete").touch()
    return True


def sync_activities(g: Garmin, limit: int | None = None) -> int:
    acts = sync_activity_list(g)
    log.info("activities: %d in Garmin Connect", len(acts))
    n = 0
    for i, act in enumerate(acts):
        if limit is not None and n >= limit:
            break
        if sync_activity(g, act):
            n += 1
            if n % 10 == 0:
                log.info("activities: fetched %d new (%d/%d)", n, i + 1, len(acts))
    return n


def earliest_activity_date() -> date | None:
    idx = RAW / "activities" / "_index.json"
    if not idx.exists():
        return None
    acts = json.loads(idx.read_text())
    dates = [a.get("startTimeLocal", "")[:10] for a in acts if a.get("startTimeLocal")]
    return date.fromisoformat(min(dates)) if dates else None
