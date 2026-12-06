"""The one way Studio reads and writes a saved sign-in (Playwright storageState) on disk (SG-27).

Each file is locked with Windows' own per-user protection (DPAPI, the store behind Credential Manager
and Electron's safeStorage): only this Windows account on this machine can open it, and there is no
key for Conxa to keep. The file keeps its name and stays JSON: ``{"conxa_sealed_session": 1, "dpapi": "<base64>"}``.

On a Mac the file is locked with AES-256-GCM under a random key kept in the user's Keychain (the same
design as the runtime's saved sign-ins): ``{"conxa_sealed_session": 1, "keychain": "<base64>"}``.

A plain storageState file (written before this existed, or where the lock is unavailable) still reads.
``seal_plain_sessions`` converts those at startup, and removes a plain copy only once the locked copy
has been read back to identical content.

A locked file that cannot be opened here (made on another machine or Windows account, or damaged)
raises ``SavedSessionUnreadable``, a ValueError, so every reader that already treats a corrupt file
as "signed out" asks the person to sign in again.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import sys
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

_KEYCHAIN_SERVICE = "Conxa Studio"
_KEYCHAIN_ACCOUNT = "saved-session-key"

MARK = "conxa_sealed_session"
UNREADABLE = "This saved sign-in can't be opened on this computer. Sign in again."
_ENTROPY = b"conxa-studio-saved-session-v1"


class SavedSessionUnreadable(ValueError):
    pass


def _can_lock() -> bool:
    """True where Studio has a lock: Windows (DPAPI) and macOS (Keychain). Elsewhere files stay plain."""
    return sys.platform in ("win32", "darwin")


def _keychain_key() -> bytes:
    """The per-user 32-byte key from the Keychain, made on first use. OSError if the Keychain can't be used."""
    try:
        import keyring

        stored = keyring.get_password(_KEYCHAIN_SERVICE, _KEYCHAIN_ACCOUNT)
        if stored:
            return base64.b64decode(stored)
        key = os.urandom(32)
        keyring.set_password(_KEYCHAIN_SERVICE, _KEYCHAIN_ACCOUNT, base64.b64encode(key).decode("ascii"))
        return key
    except Exception as exc:  # keyring raises its own error types; callers only handle OSError
        raise OSError(f"the Keychain is not available: {exc}") from exc


def _keychain(protect: bool, data: bytes) -> bytes:
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    aes = AESGCM(_keychain_key())
    if protect:
        nonce = os.urandom(12)
        return nonce + aes.encrypt(nonce, data, _ENTROPY)
    try:
        return aes.decrypt(data[:12], data[12:], _ENTROPY)
    except InvalidTag as exc:  # made with another Keychain key (another Mac or account), or damaged
        raise OSError("the locked copy was made on another computer or is damaged") from exc


def _dpapi(protect: bool, data: bytes) -> bytes:
    if sys.platform == "darwin":
        return _keychain(protect, data)
    if sys.platform != "win32":
        raise OSError("No protection is available on this system")
    import ctypes
    from ctypes import wintypes

    class _Blob(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    def blob(b: bytes, keep: list) -> _Blob:
        buf = ctypes.create_string_buffer(b, len(b))
        keep.append(buf)
        return _Blob(len(b), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))

    keep: list = []
    inp, ent, out = blob(data, keep), blob(_ENTROPY, keep), _Blob()
    fn = ctypes.windll.crypt32.CryptProtectData if protect else ctypes.windll.crypt32.CryptUnprotectData
    # 0x1 = CRYPTPROTECT_UI_FORBIDDEN: never show a prompt from a background backend.
    if not fn(ctypes.byref(inp), None, ctypes.byref(ent), None, None, 0x1, ctypes.byref(out)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(out.pbData, ctypes.c_void_p))


def _seal(raw: bytes) -> str:
    """The locked file body for `raw`, proven to open back to exactly `raw`. OSError when it cannot be."""
    blob = _dpapi(True, raw)
    if _dpapi(False, blob) != raw:
        raise OSError("the locked copy did not open back to the same sign-in")
    field = "keychain" if sys.platform == "darwin" else "dpapi"
    return json.dumps({MARK: 1, field: base64.b64encode(blob).decode("ascii")})


def _open(data: Any) -> Any:
    if not (isinstance(data, dict) and MARK in data):
        return data  # a plain storageState
    try:
        return json.loads(_dpapi(False, base64.b64decode(data.get("dpapi") or data["keychain"])))
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise SavedSessionUnreadable(UNREADABLE) from exc


def read_state(path: str | Path) -> dict[str, Any]:
    """The storageState saved at `path`. OSError if missing; ValueError (SavedSessionUnreadable for a
    locked file that cannot be opened here) if it cannot be read."""
    return _open(json.loads(Path(path).read_text(encoding="utf-8")))


def write_state(path: str | Path, state: dict[str, Any]) -> None:
    """Save `state` at `path`, locked. Where the lock fails it is saved plain and a warning is logged,
    as the runtime does (SG-11): losing a sign-in the person just made would be worse."""
    path = Path(path)
    raw = json.dumps(state).encode("utf-8")
    try:
        body = _seal(raw)
    except OSError as exc:
        if _can_lock():
            log.warning("A saved sign-in could not be locked, so it was saved unlocked on this computer (%s): %s", exc, path)
        body = raw.decode("utf-8")
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(body, encoding="utf-8")
    os.replace(tmp, path)


def _session_files(data_dir: str | Path) -> list[Path]:
    root = Path(data_dir)
    return [p for p in (*root.glob("groups/*/auth/*"), root / "auth" / "builder.json", *root.glob("workflows/*/merged_group_state.json"))
            if p.is_file() and not p.name.endswith(".tmp")]  # a .tmp is a write that never finished


def unsealed_sessions(data_dir: str | Path) -> list[Path]:
    """Saved sign-ins sitting unlocked on disk right now, whether the lock failed at start or when one was saved, so
    Studio can say so on screen (BUILD-116 (11)). [] where nothing is locked (not Windows or macOS)."""
    if not _can_lock():
        return []
    plain = []
    for path in _session_files(data_dir):
        try:
            data = json.loads(path.read_bytes())
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and MARK not in data and ("cookies" in data or "origins" in data):
            plain.append(path)
    return plain


def seal_plain_sessions(data_dir: str | Path) -> list[Path]:
    """Lock every plain saved sign-in under `data_dir` in place. The plain file is replaced only after
    the locked copy on disk reads back identical; on any failure the plain file is kept as it was and a
    warning says so. Returns the files left plain. Run before any command is served (no writer races)."""
    if not _can_lock():
        return []
    kept: list[Path] = []
    for path in _session_files(data_dir):
        try:
            raw = path.read_bytes()
            data = json.loads(raw)
        except (OSError, ValueError):
            continue  # not a file we understand: leave it exactly as it is
        if not isinstance(data, dict) or MARK in data:
            continue
        tmp = path.with_name(path.name + ".tmp")
        try:
            tmp.write_text(_seal(raw), encoding="utf-8")
            if read_state(tmp) != data:
                raise OSError("the locked copy did not read back the same")
            os.replace(tmp, path)
        except (OSError, ValueError) as exc:
            tmp.unlink(missing_ok=True)
            kept.append(path)
            log.warning("A saved sign-in could not be locked and was left unlocked, unchanged (%s): %s", exc, path)
    return kept
