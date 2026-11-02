"""Client for Garmin's official Connect Personal API (self-generated API key).

Docs: https://developer.garmin.com/gc-developer-program/personal/swagger-docs/
The key is exchanged for a 24h access token on each run; neither is printed.

Method names mirror the `garminconnect.Garmin` methods that sync.py calls, so
the two backends are interchangeable. Methods the Personal API does not cover
raise NotSupported.
"""

from __future__ import annotations

import time
from typing import Any

import requests

BASE = "https://personal.connectapi.garmin.com"
TOKEN_URL = f"{BASE}/personalapitoken-service/personal-api/personal-api-key/token"


class NotSupported(Exception):
    pass


class PersonalApiError(Exception):
    pass


class PersonalClient:
    def __init__(self, api_key: str):
        self._s = requests.Session()
        r = requests.post(TOKEN_URL, headers={"Authorization": f"ApiKey {api_key}"}, timeout=30)
        if r.status_code != 200:
            # Do not include the response body: it could echo credentials.
            raise PersonalApiError(f"Personal API token request failed: HTTP {r.status_code}")
        body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
        token = body.get("access_token") or body.get("accessToken") or body.get("token") if isinstance(body, dict) else None
        if not token:
            token = r.text.strip().strip('"')
        self._s.headers["Authorization"] = f"Bearer {token}"
        self._s.headers["Accept"] = "application/json"

    def _get(self, path: str, params: dict | None = None, raw: bool = False) -> Any:
        for attempt in range(4):
            headers = {"Accept": "*/*"} if raw else None
            r = self._s.get(BASE + path, params=params, headers=headers, timeout=60)
            if r.status_code == 429:
                from garminconnect import GarminConnectTooManyRequestsError

                raise GarminConnectTooManyRequestsError("Personal API rate limit (429)")
            if r.status_code >= 500 and attempt < 3:
                time.sleep(2**attempt)
                continue
            if r.status_code == 204:
                return None
            if r.status_code != 200:
                raise PersonalApiError(f"GET {path}: HTTP {r.status_code} {r.text[:200]}")
            return r.content if raw else r.json()

    # ---- activities
    def get_activities(self, start: int = 0, limit: int = 20):
        return self._get("/activitylist-service/activities/search/activities", {"start": start, "limit": limit})

    def get_activity(self, aid: str):
        return self._get(f"/activity-service/activity/{aid}")

    def get_activity_workouts(self, aid: str):
        return self._get(f"/activity-service/activity/{aid}/workouts")

    def download_activity(self, aid: str, dl_fmt: Any = None) -> bytes:
        return self._get(f"/download-service/files/activity/{aid}", raw=True)

    # ---- profile
    def get_userprofile_settings(self):
        return self._get("/userprofile-service/userprofile/settings")

    def get_heart_rate_zones(self):
        return self._get("/biometric-service/heartRateZones/v2")

    # ---- daily
    def get_user_summary(self, d: str):
        return self._get("/usersummary-service/usersummary/daily", {"calendarDate": d})

    def get_sleep_data(self, d: str):
        return self._get("/sleep-service/sleep/dailySleep", {"date": d})

    def get_hrv_data(self, d: str):
        return self._get(f"/hrv-service/hrv/{d}")

    def get_heart_rates(self, d: str):
        return self._get("/wellness-service/wellness/dailyHeartRate", {"date": d})

    def get_body_battery(self, s: str, e: str | None = None):
        return self._get("/wellness-service/wellness/bodyBattery/reports/daily", {"startDate": s, "endDate": e or s})

    def get_spo2_data(self, d: str):
        return self._get(f"/wellness-service/wellness/daily/spo2acclimation/{d}")

    def get_fitnessage_data(self, d: str):
        return self._get(f"/fitnessage-service/fitnessage/v2/{d}")

    # ---- ranges
    def get_daily_summaries(self, s: str, e: str):
        return self._get("/usersummary-service/v2/dailysummaries", {"startDate": s, "endDate": e})

    def get_sleep_range(self, s: str, e: str):
        return self._get("/sleep-service/sleep/dailySleepSummariesByDate", {"startDate": s, "endDate": e})

    def get_hrv_data_range(self, s: str, e: str):
        return self._get(f"/hrv-service/hrv/daily/{s}/{e}")

    def get_daily_stress(self, s: str, e: str):
        return self._get(f"/usersummary-service/stats/stress/daily/{s}/{e}")

    def get_daily_steps(self, s: str, e: str):
        return self._get(f"/usersummary-service/stats/steps/daily/{s}/{e}")

    def get_weigh_ins(self, s: str, e: str):
        return self._get(f"/weight-service/weight/range/{s}/{e}", {"includeAll": "true"})

    def get_wellness_activity_summaries(self, s: str, e: str):
        return self._get(f"/wellnessactivity-service/activity/summary/range/{s}/{e}")


class Hybrid:
    """Prefer the official Personal API; fall back to the unofficial client
    (if logged in) for metrics the Personal API does not expose."""

    def __init__(self, personal: PersonalClient | None, unofficial: Any | None):
        if not personal and not unofficial:
            raise SystemExit("No Garmin credentials. Run `uv run garmin-sync set-key` (recommended) and/or `uv run garmin-sync login`.")
        self.personal, self.unofficial = personal, unofficial
        self.personal_limited = False

    def __getattr__(self, name: str):
        backends = [getattr(b, name) for b in (self.personal, self.unofficial) if b is not None and hasattr(b, name)]
        if not backends:
            def missing(*a, **k):
                raise NotSupported(name)
            return missing

        def call(*a, **k):
            from garminconnect import GarminConnectTooManyRequestsError

            for i, fn in enumerate(backends):
                if i == 0 and self.personal is not None and self.personal_limited and len(backends) > 1:
                    continue
                try:
                    return fn(*a, **k)
                except GarminConnectTooManyRequestsError:
                    # Personal API rate-limited: keep going on the unofficial backend for this run.
                    if i == 0 and self.personal is not None and len(backends) > 1:
                        self.personal_limited = True
                        continue
                    raise
                except Exception:
                    if i == len(backends) - 1:
                        raise
        return call
