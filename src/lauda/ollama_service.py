"""Explicit local Ollama startup; a confirmed service outlives the bridge worker."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable
from urllib.parse import urlparse

from .config import JobOptions
from .ollama_runtime import diagnose, request


def start_local(
    options: JobOptions, *, cancel: threading.Event | None = None,
    progress: Callable[[str], None] | None = None, wait: float = 12,
) -> dict:
    cancel = cancel or threading.Event()
    # Windows may take a few seconds to report WSAECONNREFUSED; a shorter probe
    # would misclassify a stopped service as a timeout and hide the start action.
    diagnosis = diagnose(options)
    if not diagnosis["endpoint"]["local"]:
        return {"ok": False, "diagnosis": diagnosis, "error": "Só é possível iniciar Ollama neste computador. Confira o destino salvo."}
    if cancel.is_set():
        return {"ok": False, "cancelled": True, "message": "Inicialização cancelada."}
    if diagnosis["available"]:
        return {"ok": True, "diagnosis": diagnosis, "message": "Ollama já está disponível; serviço existente preservado."}
    if not diagnosis["can_start_local"]:
        return {"ok": False, "diagnosis": diagnosis, "error": diagnosis["user_message"]}

    parsed = urlparse(options.ollama_host)
    hostname = parsed.hostname
    bind_host = f"[{hostname}]" if hostname and ":" in hostname else hostname
    environment = {**os.environ, "OLLAMA_HOST": f"http://{bind_host}:{parsed.port or 80}"}
    # This daemon is intentionally independent of Lauda workers and their kill-on-close jobs.
    flags = 0
    if sys.platform == "win32":
        flags = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_BREAKAWAY_FROM_JOB
    if progress:
        progress("Iniciando Ollama local e aguardando resposta do servidor…")
    with tempfile.TemporaryFile() as stderr:
        process = None
        confirmed = False
        try:
            process = subprocess.Popen(
                [diagnosis["binary_path"], "serve"], env=environment,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=stderr,
                creationflags=flags, start_new_session=sys.platform != "win32",
            )
            deadline = time.monotonic() + min(15, max(0, wait))
            while not cancel.is_set() and time.monotonic() < deadline:
                try:
                    version = request(options, "/api/version", timeout=min(0.5, max(0.01, deadline - time.monotonic())))
                    if isinstance(version.get("version"), str) and version["version"].strip():
                        diagnosis = diagnose(options, timeout=0.5)
                        if diagnosis["available"]:
                            confirmed = True
                            return {"ok": True, "diagnosis": diagnosis, "message": "Ollama disponível. Você já pode baixar modelos."}
                except (OSError, ValueError, TypeError, AttributeError):
                    pass
                if process.poll() is not None:
                    break
                cancel.wait(min(0.2, max(0, deadline - time.monotonic())))
        except OSError as exc:
            diagnosis["technical_detail"] = str(exc)[:8192]
        finally:
            if process is not None and not confirmed:
                if process.poll() is None:
                    from .runner import _kill

                    _kill(process)
                process.wait(timeout=3)
            if not confirmed:
                stderr.seek(0, os.SEEK_END)
                size = stderr.tell()
                stderr.seek(max(0, size - 8192))
                detail = stderr.read().decode("utf-8", errors="replace").strip()
                if detail:
                    diagnosis["technical_detail"] = detail
    if cancel.is_set():
        return {"ok": False, "cancelled": True, "diagnosis": diagnosis, "message": "Inicialização cancelada."}
    diagnosis["user_message"] = "Não foi possível iniciar o Ollama. Confira se a porta está ocupada, as permissões e o detalhe técnico; depois verifique novamente."
    return {"ok": False, "diagnosis": diagnosis, "error": diagnosis["user_message"]}
