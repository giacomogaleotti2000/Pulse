"""Garmin authentication backed by the macOS Keychain.

Only the OAuth token JSON is stored (Keychain service ``garmin-sync``,
account ``oauth-tokens``). The password is used once during ``login`` and
never persisted. Nothing in this module prints or logs token contents.
"""

from __future__ import annotations

import getpass
import json
import time

import keyring
from garminconnect import Garmin

SERVICE = "garmin-sync"
ACCOUNT = "oauth-tokens"


def _save_tokens(client: Garmin) -> None:
    keyring.set_password(SERVICE, ACCOUNT, client.client.dumps())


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
    print(f"Logged in as {client.get_full_name()}. Tokens saved to Keychain ({SERVICE}/{ACCOUNT}).")


def get_client() -> Garmin:
    """Return a logged-in client using the Keychain tokens."""
    tokens = keyring.get_password(SERVICE, ACCOUNT)
    if not tokens:
        raise SystemExit("No Garmin tokens in Keychain. Run `uv run garmin-sync login` in your terminal first.")
    client = Garmin()
    client.login(tokenstore=tokens)
    # Tokens may have been refreshed during login; persist the latest.
    _save_tokens(client)
    return client


def persist(client: Garmin) -> None:
    """Write back possibly-refreshed tokens after a sync."""
    _save_tokens(client)


def token_status() -> str:
    """Describe token presence and expiry without revealing any token."""
    tokens = keyring.get_password(SERVICE, ACCOUNT)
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
    try:
        keyring.delete_password(SERVICE, ACCOUNT)
    except keyring.errors.PasswordDeleteError:
        pass
    print("Removed Garmin tokens from Keychain.")
