"""Cross-platform secret storage, via the OS credential store that `keyring` picks.

- macOS: Keychain (unchanged from earlier versions: same service/account names).
- Windows: Credential Manager. A generic credential holds at most 2560 bytes (UTF-16), and
  Garmin OAuth tokens can be larger, so long values are split into chunks stored under
  ``<account>#1..n`` with ``<account>`` holding a ``__chunks__:<n>`` marker.
- Linux: Secret Service (GNOME Keyring / KWallet).

Values never touch disk or the terminal.
"""

from __future__ import annotations

import sys

import keyring
import keyring.errors

CHUNK_MARK = "__chunks__:"
CHUNK = 1000  # characters; 2000 bytes in UTF-16, under Windows' 2560-byte limit
MAX_PLAIN = 1200 if sys.platform == "win32" else None


def store_name() -> str:
    """Human name of the backing store, for messages."""
    if sys.platform == "darwin":
        return "macOS Keychain"
    if sys.platform == "win32":
        return "Windows Credential Manager"
    return "system keyring"


def _raw_get(service: str, account: str) -> str | None:
    return keyring.get_password(service, account)


def _raw_delete(service: str, account: str) -> None:
    try:
        keyring.delete_password(service, account)
    except keyring.errors.PasswordDeleteError:
        pass


def _chunk_count(head: str | None) -> int:
    if head and head.startswith(CHUNK_MARK):
        try:
            return int(head[len(CHUNK_MARK):])
        except ValueError:
            return 0
    return 0


def get(service: str, account: str) -> str | None:
    head = _raw_get(service, account)
    n = _chunk_count(head)
    if not n:
        return head
    parts = [_raw_get(service, f"{account}#{i}") for i in range(1, n + 1)]
    if any(p is None for p in parts):
        return None
    return "".join(parts)  # type: ignore[arg-type]


def delete(service: str, account: str) -> None:
    n = _chunk_count(_raw_get(service, account))
    for i in range(1, n + 1):
        _raw_delete(service, f"{account}#{i}")
    _raw_delete(service, account)


def set(service: str, account: str, value: str) -> None:  # noqa: A001 - mirrors keyring's API
    old_n = _chunk_count(_raw_get(service, account))
    if MAX_PLAIN is None or len(value) <= MAX_PLAIN:
        keyring.set_password(service, account, value)
        new_n = 0
    else:
        parts = [value[i:i + CHUNK] for i in range(0, len(value), CHUNK)]
        for i, p in enumerate(parts, 1):
            keyring.set_password(service, f"{account}#{i}", p)
        keyring.set_password(service, account, f"{CHUNK_MARK}{len(parts)}")
        new_n = len(parts)
    for i in range(new_n + 1, old_n + 1):
        _raw_delete(service, f"{account}#{i}")
