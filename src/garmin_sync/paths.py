import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("GARMIN_SYNC_DATA", ROOT / "data"))
RAW = DATA / "raw"
DB_PATH = DATA / "garmin.db"
ANALYSIS = Path(os.environ.get("GARMIN_SYNC_ANALYSIS", ROOT / "analysis"))
