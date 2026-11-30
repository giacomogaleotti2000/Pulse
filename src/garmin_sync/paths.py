"""Where a profile's data lives.

Each athlete is a profile with its own folder: data/profiles/<slug>/{raw, garmin.db, analysis}.
data/profiles.json is the registry (shared with the Pulse app) and records the active profile.
The profile is chosen by GARMIN_SYNC_PROFILE (set by `garmin-sync --profile`), else the active one.
"""

import json
import os
import re
import shutil
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# The installed Pulse app keeps data in its own app-data folder and passes it here.
DATA_ROOT = Path(os.environ["PULSE_DATA_DIR"]) if os.environ.get("PULSE_DATA_DIR") else ROOT / "data"
PROFILES = DATA_ROOT / "profiles"
REGISTRY = DATA_ROOT / "profiles.json"
LEGACY_SLUG = "giacomo"  # first profile; its Keychain entries predate profiles


def slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return s[:40] or "athlete"


def load_registry() -> dict:
    try:
        return json.loads(REGISTRY.read_text())
    except Exception:
        return {"active": None, "profiles": []}


def save_registry(reg: dict) -> None:
    REGISTRY.parent.mkdir(parents=True, exist_ok=True)
    tmp = REGISTRY.with_suffix(".tmp")
    tmp.write_text(json.dumps(reg, indent=2))
    tmp.replace(REGISTRY)


def _migrate_legacy() -> None:
    """Move pre-profile data (data/raw, data/garmin.db, analysis/) into profiles/<LEGACY_SLUG>."""
    old_raw, old_db = DATA_ROOT / "raw", DATA_ROOT / "garmin.db"
    if not (old_raw.exists() or old_db.exists()) or (PROFILES / LEGACY_SLUG).exists():
        return
    dest = PROFILES / LEGACY_SLUG
    dest.mkdir(parents=True)
    for p in (old_raw, old_db):
        if p.exists():
            shutil.move(str(p), str(dest / p.name))
    if (ROOT / "analysis").exists():
        shutil.move(str(ROOT / "analysis"), str(dest / "analysis"))
    reg = load_registry()
    if not any(p["slug"] == LEGACY_SLUG for p in reg["profiles"]):
        reg["profiles"].append({"slug": LEGACY_SLUG, "name": "Giacomo", "created": datetime.now().isoformat(timespec="seconds")})
    reg["active"] = reg.get("active") or LEGACY_SLUG
    save_registry(reg)


_migrate_legacy()


def active_slug() -> str:
    return os.environ.get("GARMIN_SYNC_PROFILE") or load_registry().get("active") or LEGACY_SLUG


SLUG = active_slug()
DATA = Path(os.environ.get("GARMIN_SYNC_DATA", PROFILES / SLUG))
RAW = DATA / "raw"
DB_PATH = DATA / "garmin.db"
ANALYSIS = Path(os.environ.get("GARMIN_SYNC_ANALYSIS", DATA / "analysis"))
