from __future__ import annotations

import argparse
import logging
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

import os


def cmd_sync(args) -> None:
    from . import auth, build, export, sync

    g = auth.get_client()
    end = date.today()
    try:
        print("Profile, zones, records, devices...")
        sync.sync_profile(g)
        if not args.skip_activities:
            print("Activities (first run downloads everything; resumable)...")
            n = sync.sync_activities(g, limit=args.limit_activities)
            print(f"  {n} new activities fetched")
        if args.since:
            start = date.fromisoformat(args.since)
        else:
            first = sync.earliest_activity_date()
            start = max(first, end - timedelta(days=args.days)) if first else end - timedelta(days=args.days)
        print(f"Daily wellness {start} → {end}...")
        sync.sync_daily(g, start, end)
        print("Range metrics (race predictions, endurance/hill score, LT, weight)...")
        sync.sync_ranges(g, start, end)
    except sync.RateLimited:
        print("Garmin rate-limited us (429). Progress is saved; run sync again later.", file=sys.stderr)
    finally:
        auth.persist(g)
    print("Building database...", build.build())
    print("Running models...", engine_run())
    print("Writing analysis/ ...", export.export())


def cmd_build(args) -> None:
    from . import build, export

    print(build.build(rebuild_samples=args.samples))
    print(engine_run(force=args.samples))
    print(export.export())


def engine_run(force: bool = False) -> dict:
    from .engine.run import run

    return run(force_features=force)


def cmd_models(args) -> None:
    print(engine_run(force=args.force))


def cmd_export(args) -> None:
    from . import export

    print(export.export())


def cmd_profiles(args) -> None:
    from . import paths

    reg = paths.load_registry()
    for p in reg["profiles"]:
        print(("* " if p["slug"] == paths.SLUG else "  ") + f"{p['slug']:<20} {p['name']}")


def cmd_use(args) -> None:
    from . import paths

    reg = paths.load_registry()
    if not any(p["slug"] == args.slug for p in reg["profiles"]):
        raise SystemExit(f"No profile '{args.slug}'.")
    reg["active"] = args.slug
    paths.save_registry(reg)
    print(f"Active profile: {args.slug}")


def cmd_add_profile(args) -> None:
    from datetime import datetime

    from . import paths

    reg = paths.load_registry()
    slug = paths.slugify(args.name)
    if any(p["slug"] == slug for p in reg["profiles"]):
        raise SystemExit(f"Profile '{slug}' already exists.")
    reg["profiles"].append({"slug": slug, "name": args.name, "created": datetime.now().isoformat(timespec="seconds")})
    paths.save_registry(reg)
    (paths.PROFILES / slug).mkdir(parents=True, exist_ok=True)
    print(f"Added profile '{slug}'. Next: garmin-sync --profile {slug} set-key")


def cmd_check(args) -> None:
    """Verify the profile's Personal API key works (token exchange + one call). Prints no secret."""
    from . import auth

    g = auth.get_client()
    if g.personal is not None:
        s = g.personal.get_userprofile_settings() or {}
        print(f"OK: Personal API key works (units: {s.get('measurementSystem', '?')}).")
    else:
        print("OK: unofficial login works (no Personal API key).")


def cmd_dashboard(args) -> None:
    app = Path(__file__).with_name("dashboard.py")
    subprocess.run([sys.executable, "-m", "streamlit", "run", str(app), "--server.headless", "true", "--server.port", str(args.port)])


def _auth():
    from . import auth

    return auth


def main() -> None:
    p = argparse.ArgumentParser(prog="garmin-sync")
    p.add_argument("-v", "--verbose", action="store_true")
    p.add_argument("--profile", help="athlete profile slug (default: the active one)")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("profiles", help="list profiles").set_defaults(func=cmd_profiles)
    u = sub.add_parser("use", help="set the active profile")
    u.add_argument("slug")
    u.set_defaults(func=cmd_use)
    ap = sub.add_parser("add-profile", help="create a new athlete profile")
    ap.add_argument("name")
    ap.set_defaults(func=cmd_add_profile)
    sub.add_parser("check", help="verify the profile's credentials work").set_defaults(func=cmd_check)

    sk = sub.add_parser("set-key", help="store your Garmin Personal API key in the OS credential store (official API)")
    sk.add_argument("--stdin", action="store_true", help="read the key from standard input instead of a hidden prompt")
    sk.set_defaults(func=lambda a: _auth().set_api_key(from_stdin=a.stdin))
    sub.add_parser("login", help="optional: unofficial login for metrics the Personal API lacks").set_defaults(func=lambda a: _auth().interactive_login())
    sub.add_parser("logout", help="remove this profile's API key and tokens from the credential store").set_defaults(func=lambda a: _auth().logout())
    sub.add_parser("status", help="show which credentials are stored (never prints them)").set_defaults(func=lambda a: print(_auth().token_status()))

    s = sub.add_parser("sync", help="fetch new data from Garmin, rebuild DB and exports")
    s.add_argument("--since", help="start date for daily/range data (YYYY-MM-DD)")
    s.add_argument("--days", type=int, default=730, help="daily history window if --since not given (default 730)")
    s.add_argument("--limit-activities", type=int, help="fetch at most N new activities this run")
    s.add_argument("--skip-activities", action="store_true")
    s.set_defaults(func=cmd_sync)

    b = sub.add_parser("build", help="rebuild SQLite + exports from data/raw (offline)")
    b.add_argument("--samples", action="store_true", help="re-parse all FIT files")
    b.set_defaults(func=cmd_build)

    m = sub.add_parser("models", help="recompute features and our estimates (offline)")
    m.add_argument("--force", action="store_true", help="recompute features for all runs")
    m.set_defaults(func=cmd_models)

    sub.add_parser("export", help="rewrite analysis/ from the DB").set_defaults(func=cmd_export)

    d = sub.add_parser("dashboard", help="open the local dashboard")
    d.add_argument("--port", type=int, default=8501)
    d.set_defaults(func=cmd_dashboard)

    args = p.parse_args()
    if args.profile:
        # must be set before garmin_sync.paths is first imported
        os.environ["GARMIN_SYNC_PROFILE"] = args.profile
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(message)s")
    # Never debug-log the HTTP/auth layers, so no token can reach the terminal.
    for noisy in ("garminconnect", "urllib3", "requests"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    args.func(args)


if __name__ == "__main__":
    main()
