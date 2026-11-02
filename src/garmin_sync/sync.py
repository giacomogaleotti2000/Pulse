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

THROTTLE_S = 0.6
REFRESH_RECENT_DAYS = 3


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
    for name, fn in calls.items():
        fetch(out / f"{name}.json", fn, force=True)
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


DAILY_CALLS: dict[str, Callable[[Garmin, str], Any]] = {
    "sleep_detail": lambda g, d: _unofficial(g).get_sleep_data(d),
    "summary": lambda g, d: g.get_user_summary(d),
    "sleep": lambda g, d: g.get_sleep_data(d),
    "hrv": lambda g, d: g.get_hrv_data(d),
    "training_readiness": lambda g, d: g.get_training_readiness(d),
    "training_status": lambda g, d: g.get_training_status(d),
    "max_metrics": lambda g, d: g.get_max_metrics(d),
    "heart_rates": lambda g, d: g.get_heart_rates(d),
    "body_battery": lambda g, d: g.get_body_battery(d),
    "stress": lambda g, d: g.get_stress_data(d),
    "respiration": lambda g, d: g.get_respiration_data(d),
    "spo2": lambda g, d: g.get_spo2_data(d),
    "body_composition": lambda g, d: g.get_body_composition(d),
    "fitness_age": lambda g, d: g.get_fitnessage_data(d),
}


def sync_daily(g: Garmin, start: date, end: date) -> int:
    n = 0
    recent = end - timedelta(days=REFRESH_RECENT_DAYS)
    for d in _daterange(start, end):
        ds = d.isoformat()
        force = d >= recent
        for name, fn in DAILY_CALLS.items():
            if fetch(RAW / "daily" / ds / f"{name}.json", lambda: fn(g, ds), force=force) is not None:
                n += 1
        if n and d.day == 1:
            log.info("daily: reached %s", ds)
    return n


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
    "hrv_range": (28, lambda g, s, e: g.get_hrv_data_range(s, e)),
    "training_readiness_range": (28, lambda g, s, e: g.get_training_readiness_range(s, e)),
    "daily_summaries": (28, lambda g, s, e: g.get_daily_summaries(s, e)),
    "wellness_activity_summaries": (28, lambda g, s, e: g.get_wellness_activity_summaries(s, e)),
}


def sync_ranges(g: Garmin, start: date, end: date) -> None:
    recent = end - timedelta(days=REFRESH_RECENT_DAYS)
    for name, (size, fn) in RANGE_CALLS.items():
        for s, e in _chunks(start, end, size):
            ss, es = s.isoformat(), e.isoformat()
            fetch(RAW / "ranges" / name / f"{ss}_{es}.json", lambda: fn(g, ss, es), force=e >= recent)


# ---------------------------------------------------------------- activities

def sync_activity_list(g: Garmin) -> list[dict]:
    """Page through the full activity list (newest first)."""
    out: list[dict] = []
    start, page = 0, 100
    while True:
        batch = g.get_activities(start, page)
        time.sleep(THROTTLE_S)
        if not batch:
            break
        out.extend(batch)
        start += len(batch)
    _write(RAW / "activities" / "_index.json", out)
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
