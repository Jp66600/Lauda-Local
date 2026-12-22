"""A total deadline per inference stage, including multipart summaries."""

from __future__ import annotations

import contextvars
import functools
import http.client
import json
import socket
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import Any

state: contextvars.ContextVar[dict | None] = contextvars.ContextVar("inference", default=None)
last: contextvars.ContextVar[dict | None] = contextvars.ContextVar("last_inference", default=None)


def stage(kind: str) -> Callable:
    def decorate(fn: Callable) -> Callable:
        @functools.wraps(fn)
        def run(text, options, *args, **kwargs):
            budget = (
                options.ollama_title_timeout
                if kind == "title"
                else options.ollama_timeout or (3600 if options.ollama_think != "off" else 600)
            )
            evidence: dict[str, Any] = {
                "stage": kind,
                "requested_model": options.ollama_model,
                "settings": {
                    "fallback_model": options.ollama_fallback_model,
                    "allow_fallback": options.ollama_allow_fallback,
                    "context_tokens": options.ollama_num_ctx,
                    "think": options.ollama_think if kind == "summary" else "off",
                    "retries": options.ollama_retries,
                    "requested_device": options.effective_ollama_device,
                    "threads": options.effective_cpu_threads,
                },
                "calls": [],
                "budget_seconds": budget,
            }
            token = state.set(
                {"deadline": time.monotonic() + budget, "evidence": evidence, "cancel": kwargs.get("cancel")}
            )
            started = time.monotonic()
            try:
                result = fn(text, options)
                if hasattr(result, "runtime"):
                    result.runtime = evidence
                    if evidence["calls"]:
                        result.model = evidence["calls"][-1].get("model", result.model)
                return result
            finally:
                evidence["elapsed_seconds"] = round(time.monotonic() - started, 3)
                last.set(evidence)
                state.reset(token)

        return run

    return decorate


def remaining(fallback: float) -> float:
    current = state.get()
    value = min(fallback, current["deadline"] - time.monotonic()) if current else fallback
    if value <= 0:
        raise TimeoutError(
            "Prazo total da etapa Ollama esgotado; parada no servidor não confirmada."
        )
    return value


def bounded_call(operation: Callable[[], Any], timeout: float) -> Any:
    """Optional local diagnostics must also respect the stage deadline."""
    completed = threading.Event()
    result: list[Any] = []

    def run() -> None:
        try:
            result.append(operation())
        except Exception as exc:
            result.append(exc)
        finally:
            completed.set()

    threading.Thread(target=run, daemon=True).start()
    if not completed.wait(timeout):
        raise TimeoutError("Diagnóstico opcional excedeu o prazo da etapa")
    if isinstance(result[0], Exception):
        raise result[0]
    return result[0]


def bounded_json(
    request: urllib.request.Request, timeout: float, *, cancel: threading.Event | None = None,
) -> dict:
    """Socket timeout alone is insufficient when a server trickles bytes."""
    completed = threading.Event()
    value: list[Any] = []
    responses: list[Any] = []

    def read() -> None:
        try:
            try:
                response = urllib.request.urlopen(request, timeout=timeout)  # noqa: S310 -- caller validates URL
            except urllib.error.HTTPError as exc:
                response = exc
            with response:
                responses.append(response)
                limit = 8 * 1024 * 1024
                raw = response.read(limit + 1)
                if len(raw) > limit:
                    raise ValueError("Resposta Ollama excede o limite de 8 MiB")
                headers = getattr(response, "headers", None)
                expected = headers.get("Content-Length") if headers else None
                if expected is not None and expected.isdigit() and int(expected) <= limit and len(raw) < int(expected):
                    raise http.client.IncompleteRead(raw, int(expected) - len(raw))
                if isinstance(response, urllib.error.HTTPError):
                    try:
                        detail = json.loads(raw).get("error", str(response))
                    except (ValueError, AttributeError):
                        detail = raw[:4096].decode("utf-8", errors="replace")
                    raise ValueError(
                        f"HTTP {response.code}: {str(detail)[:4096]}. Confira modelo, memória e "
                        "contexto no servidor; reduza o contexto ou escolha uma reserva instalada."
                    )
                value.append(json.loads(raw.decode("utf-8")))
        except Exception as exc:
            value.append(exc)
        finally:
            completed.set()

    def abort_socket() -> None:
        for response in responses:
            try:
                response.fp.raw._sock.shutdown(socket.SHUT_RDWR)
            except (OSError, AttributeError):
                pass

    if cancel is not None and cancel.is_set():
        raise InterruptedError("Consulta cancelada; parada no servidor não confirmada.")
    thread = threading.Thread(target=read, daemon=True)
    thread.start()
    deadline = time.monotonic() + timeout
    while True:
        if cancel is not None and cancel.is_set():
            abort_socket()
            raise InterruptedError("Consulta cancelada; parada no servidor não confirmada.")
        left = deadline - time.monotonic()
        if left <= 0:
            abort_socket()
            raise TimeoutError("Prazo total Ollama esgotado; parada no servidor não confirmada.")
        if completed.wait(min(left, 0.05)):
            break
    if not value:
        raise ValueError("Ollama não retornou conteúdo")
    if isinstance(value[0], Exception):
        error = value[0]
        if isinstance(error, TimeoutError) or (
            isinstance(error, urllib.error.URLError) and isinstance(error.reason, TimeoutError)
        ):
            raise TimeoutError("Prazo Ollama esgotado; parada no servidor não confirmada.") from error
        raise value[0]
    if not isinstance(value[0], dict) or value[0].get("error"):
        raise ValueError("Resposta Ollama inválida: " + str(value[0]))
    return value[0]
