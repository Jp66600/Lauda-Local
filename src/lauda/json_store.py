"""Atomic profile storage; lock protocol shared with the Electron process."""

from __future__ import annotations

import json
import logging
import os
import shutil
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import uuid4

log = logging.getLogger(__name__)


@contextmanager
def locked(path: Path) -> Iterator[None]:
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = Path(str(path) + ".lock")
    deadline = time.monotonic() + 5
    permission_deadline: float | None = None
    while True:
        try:
            lock.mkdir()
            break
        except FileExistsError:
            if time.monotonic() >= deadline:
                raise OSError(
                    f"Perfil ocupado: {lock}. Verifique escritores ativos antes de remover o lock."
                ) from None
            time.sleep(0.025)
        except PermissionError:
            # NTFS can report ACCESS_DENIED while another writer's removed
            # directory is still pending deletion. Bound this separately so
            # a genuine ACL denial still fails promptly instead of timing out.
            if os.name != "nt":
                raise
            if permission_deadline is None:
                permission_deadline = time.monotonic() + 0.25
            if time.monotonic() >= permission_deadline:
                raise
            time.sleep(0.025)
    try:
        yield
    finally:
        lock.rmdir()


def read(path: Path, default: Any) -> Any:
    # Recovery is also a write: serialize it with every profile writer.
    with locked(path):
        return _read(path, default)


def _read(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (json.JSONDecodeError, UnicodeError):
        # Preserve the broken original even when there is no usable backup.
        shutil.copy2(path, path.with_name(f"{path.name}.corrupt-{time.time_ns()}"))
        try:
            recovered = json.loads(Path(str(path) + ".bak").read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise OSError(f"JSON corrompido sem backup válido: {path}") from exc
        _atomic(path, recovered)
        log.warning("Recuperado do backup: %s; original corrompido preservado.", path)
        return recovered


def _atomic(path: Path, value: Any) -> None:
    # tempfile.mkstemp retries EACCES on Windows as if it were a name collision
    # when os.access reports writable despite an ACL. A unique exclusive open
    # propagates that error immediately, keeping UI/worker controls responsive.
    name = path.with_name(f"{path.name}.{uuid4()}.tmp")
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def atomic_write_text(path: Path, text: str, *, newline: str = "\n") -> Path:
    """Grava texto UTF-8 de forma atômica usando arquivo temporário exclusivo + fsync."""
    path.parent.mkdir(parents=True, exist_ok=True)
    name = path.with_name(f"{path.name}.{uuid4()}.tmp")
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline=newline) as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)
    return path


def atomic_write_bytes(path: Path, data: bytes) -> Path:
    """Grava bytes de forma atômica (temporário exclusivo + fsync + replace)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    name = path.with_name(f"{path.name}.{uuid4()}.tmp")
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)
    return path


def update(path: Path, default: Any, change: Callable[[Any], Any]) -> Any:
    with locked(path):
        previous = _read(path, default)
        value = change(previous)
        if path.exists():
            _atomic(Path(str(path) + ".bak"), previous)
        _atomic(path, value)
        return value


def write(path: Path, value: Any) -> None:
    update(path, None, lambda _: value)
