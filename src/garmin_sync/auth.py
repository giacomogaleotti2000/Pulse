"""Garmin authentication backed by the OS credential store (see credstore.py).

macOS Keychain, Windows Credential Manager or Linux Secret Service. Per profile, service ``garmin-sync`` holds ``<slug>:personal-api-key`` (official
Personal API key) and ``<slug>:oauth-tokens`` (optional unofficial login tokens). The first
profile also falls back to the pre-profile accounts ``personal-api-key`` / ``oauth-tokens``.
Passwords are used once during ``login`` and never persisted. Nothing here prints secrets.
"""

from __future__ import annotations

import getpass
import json
import sys
import time

from garminconnect import Garmin

from . import credstore

SERVICE = "garmin-sync"
ACCOUNT = "oauth-tokens"
KEY_ACCOUNT = "personal-api-key"


def _slug() -> str:
    from .paths import SLUG

    return SLUG


def _get(kind: str) -> str | None:
    from .paths import LEGACY_SLUG

    v = credstore.get(SERVICE, f"{_slug()}:{kind}")
    if v is None and _slug() == LEGACY_SLUG:
        v = credstore.get(SERVICE, kind)
    return v


def _set(kind: str, value: str) -> None:
    credstore.set(SERVICE, f"{_slug()}:{kind}", value)


def _save_tokens(client: Garmin) -> None:
    _set(ACCOUNT, client.client.dumps())


def interactive_login() -> None:
    """Prompt for credentials in the user's terminal and store tokens."""
    email = input("Garmin email: ").strip()
    password = getpass.getpass("Garmin password (hidden): ")
    client = Garmin(
        email=email,
        password=password,
        prompt_mfa=lambda: input("MFA code (if Garmin sent one): ").strip(),
    )
    client.login()
    _save_tokens(client)
    del password
    print(f"Logged in as {client.get_full_name()}. Tokens saved to {credstore.store_name()} ({SERVICE}/{_slug()}:{ACCOUNT}).")


def set_api_key(from_stdin: bool = False) -> None:
    """Prompt (hidden) for the Garmin Connect Personal API key and store it.

    With ``from_stdin`` the key is read from standard input (used by the Pulse app)."""
    key = (sys.stdin.readline() if from_stdin else getpass.getpass("Garmin Personal API key (hidden): ")).strip()
    if not key:
        raise SystemExit("No key entered.")
    _set(KEY_ACCOUNT, key)
    del key
    print(f"Personal API key saved to {credstore.store_name()} ({SERVICE}/{_slug()}:{KEY_ACCOUNT}).")


def get_unofficial() -> Garmin | None:
    tokens = _get(ACCOUNT)
    if not tokens:
        return None
    client = Garmin()
    client.login(tokenstore=tokens)
    # Tokens may have been refreshed during login; persist the latest.
    _save_tokens(client)
    return client


def get_client():
    """Return a Hybrid client: official Personal API first, unofficial login as fallback."""
    from .personal import Hybrid, PersonalClient

    key = _get(KEY_ACCOUNT)
    personal = PersonalClient(key) if key else None
    del key
    unofficial = None
    try:
        unofficial = get_unofficial()
    except Exception as e:
        print(f"Unofficial login unavailable ({type(e).__name__}); continuing with Personal API only.")
    return Hybrid(personal, unofficial)


def persist(client) -> None:
    """Write back possibly-refreshed unofficial tokens after a sync."""
    g = getattr(client, "unofficial", client)
    if isinstance(g, Garmin):
        _save_tokens(g)


def token_status() -> str:
    """Describe credential presence and expiry without revealing any secret."""
    has_key = _get(KEY_ACCOUNT) is not None
    key_line = "Personal API key: " + ("stored (expiry is shown on Garmin Connect web)" if has_key else "not set") + "\n"
    return key_line + "Unofficial login: " + _oauth_status()


def _oauth_status() -> str:
    tokens = _get(ACCOUNT)
    if not tokens:
        return "No tokens stored."
    try:
        import base64

        data = json.loads(tokens)
        refresh = data.get("di_refresh_token") or ""
        access = data.get("di_token") or ""
        parts = []
        for name, tok in (("access", access), ("refresh", refresh)):
            seg = tok.split(".")[1] if tok.count(".") >= 2 else ""
            if not seg:
                parts.append(f"{name}: present" if tok else f"{name}: missing")
                continue
            payload = json.loads(base64.urlsafe_b64decode(seg + "=" * (-len(seg) % 4)))
            exp = payload.get("exp")
            if exp:
                days = (exp - time.time()) / 86400
                parts.append(f"{name}: expires in {days:.1f} days")
            else:
                parts.append(f"{name}: present")
        return "Tokens stored. " + "; ".join(parts)
    except Exception:
        return "Tokens stored (expiry unknown)."


def logout() -> None:
    for account in (f"{_slug()}:{ACCOUNT}", f"{_slug()}:{KEY_ACCOUNT}"):
        credstore.delete(SERVICE, account)
    print(f"Removed Garmin API key and tokens of profile '{_slug()}' from {credstore.store_name()}.")
