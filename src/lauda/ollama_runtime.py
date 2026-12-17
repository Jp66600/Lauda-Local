"""Ollama evidence. Loaded GPU bytes do not identify a GPU vendor or backend."""

from __future__ import annotations

import http.client
import ipaddress
import json
import os
import platform
import sys
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .config import JobOptions


def endpoint(host: str) -> dict[str, Any]:
    parsed = urlparse(host)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(
            "Endpoint Ollama precisa ser HTTP/HTTPS, sem credenciais, query ou fragmento."
        )
    # Accessing port rejects invalid/non-numeric ports before any request.
    _ = parsed.port
    try:
        local = ipaddress.ip_address(parsed.hostname).is_loopback
    except ValueError:
        local = parsed.hostname.lower() == "localhost"
    return {
        "host": host.rstrip("/"),
        "local": local,
        "scope": "loopback" if local else "externo",
        "notice": "Resumo e título enviam texto ao endpoint configurado. Loopback não comprova modelo offline.",
    }


def request(options: JobOptions, route: str, body: dict | None = None, timeout: float = 5) -> dict:
    url = endpoint(options.ollama_host)["host"] + route
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(  # noqa: S310 -- endpoint validates HTTP/HTTPS
        url,
        data=data,
        headers={"Content-Type": "application/json"},
    )
    from .inference import bounded_json, remaining

    try:
        return bounded_json(req, remaining(timeout))
    except http.client.HTTPException as exc:
        raise OSError(f"Resposta HTTP incompleta do Ollama: {exc}") from exc


def model_entries(payload: dict) -> list[dict]:
    """Validate metadata before using it as allocation evidence."""
    models = payload.get("models")
    if not isinstance(models, list) or any(
        not isinstance(model, dict)
        or not isinstance(model.get("name"), str)
        or not model["name"].strip()
        or ("details" in model and not isinstance(model["details"], dict))
        for model in models
    ):
        raise ValueError("Lista de modelos ausente ou inválida.")
    return models


def placement(model: dict) -> dict:
    size, vram = model.get("size"), model.get("size_vram")
    device = "desconhecido"
    if type(size) is int and type(vram) is int and size > 0 and 0 <= vram <= size:
        device = "cpu" if vram == 0 else "gpu" if vram == size else "misto"
    return {
        "model": model.get("name") or model.get("model"),
        "device": device,
        "allocation_state": "observada" if device != "desconhecido" else "não verificável",
        "size_bytes": size,
        "vram_bytes": vram,
        "details": model.get("details", {}),
        "context_length": model.get("context_length"),
        "digest": model.get("digest"),
        "backend": "não verificável pela API /api/ps",
        "vendor": "não verificável pela API /api/ps",
        "evidence": "alocação do modelo em /api/ps; não é medição de utilização",
    }


def execution(options: JobOptions, model: str, response: dict | None = None) -> dict:
    evidence: dict[str, Any] = {
        "requested_model": options.ollama_model,
        "model": model,
        "requested_device": options.effective_ollama_device,
        "device": "desconhecido",
        "endpoint": endpoint(options.ollama_host),
        "state": "não verificável",
        "allocation_state": "não verificável",
        "inference_state": "não confirmada",
        "backend": "não verificável pela API /api/ps",
        "vendor": "não verificável pela API /api/ps",
        "observed_at": datetime.now(UTC).isoformat(),
        "observation_notice": "Consulta após a resposta; não mede utilização nem exclui mudança de carga por outro cliente. Backend e fabricante exigem correlação com logs do servidor.",
    }
    try:
        models = model_entries(request(options, "/api/ps"))
        loaded = next(
            (m for m in models if m.get("name") == model or m.get("model") == model), None
        )
        if loaded is not None:
            evidence.update(placement(loaded))
            evidence["state"] = "carregado"
        else:
            evidence["reason"] = "Modelo da resposta não encontrado em /api/ps; dispositivo desconhecido."
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        evidence["reason"] = str(exc)
    if options.effective_ollama_device == "cpu":
        device = evidence["device"]
        evidence["cpu_policy"] = (
            "confirmada" if device == "cpu"
            else "não atendida" if device in ("gpu", "misto")
            else "não verificável"
        )
        if evidence["cpu_policy"] != "confirmada":
            evidence.setdefault("reason", "O servidor não confirmou alocação somente em CPU; confira a configuração e os logs do Ollama.")
    if response:
        evidence["response_model"] = response.get("model")
        evidence["generation_completed"] = response.get("done") is True
        evidence["metrics"] = {
            k: response[k]
            for k in (
                "total_duration",
                "load_duration",
                "eval_count",
                "eval_duration",
                "prompt_eval_count",
            )
            if k in response
        }
        if evidence["generation_completed"]:
            evidence["state"] = "inferência concluída"
            evidence["inference_state"] = "concluída"
    return evidence


def local_capacity() -> dict:
    """Client capacity is only a comparison for a loopback endpoint, never server telemetry."""
    from .hardware import detect_hardware

    hardware = detect_hardware()
    capacity = {
        "ram_total_bytes": int(hardware.ram_gb * 1024**3) if hardware.ram_gb else None,
        "ram_available_bytes": None,
        "vram_total_bytes": int(max((g.vram_gb or 0 for g in hardware.gpus), default=0) * 1024**3) or None,
    }
    try:
        if sys.platform == "win32":
            import ctypes

            class MemoryStatus(ctypes.Structure):
                _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
                    (name, ctypes.c_ulonglong) for name in (
                        "total", "available", "page_total", "page_available", "virtual_total", "virtual_available", "extended",
                    )
                ]

            status = MemoryStatus()
            status.length = ctypes.sizeof(status)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
                capacity["ram_available_bytes"] = int(status.available)
        elif sys.platform.startswith("linux"):
            for line in Path("/proc/meminfo").read_text().splitlines():
                if line.startswith("MemAvailable:"):
                    capacity["ram_available_bytes"] = int(line.split()[1]) * 1024
                    break
        elif hasattr(os, "sysconf"):
            capacity["ram_available_bytes"] = int(os.sysconf("SC_AVPHYS_PAGES") * os.sysconf("SC_PAGE_SIZE"))
    except (OSError, ValueError, AttributeError):
        pass
    return capacity


def assess_model(options: JobOptions, model: str, *, installed: dict | None = None, running: dict | None = None) -> dict:
    """Compare weights and context metadata without claiming a successful load or changing policy."""
    from .inference import state

    current = state.get()
    cache = current.setdefault("assessments", {}) if current else {}
    if model in cache:
        return cache[model]
    info: dict[str, Any] = {
        "model": model, "weights_bytes": None, "context_max_tokens": None,
        "context_requested": options.ollama_num_ctx, "capacity": {}, "loaded": None,
        "fit": "não verificável", "errors": {},
        "notice": "Pesos em disco são uma estimativa mínima; contexto, cache e runtime exigem memória adicional. Capacidade do cliente não comprova capacidade do servidor, mesmo em loopback. VRAM total não é VRAM livre. Nenhuma troca de modelo ou redução de contexto é feita por esta estimativa.",
    }
    try:
        tags = installed if installed is not None else request(options, "/api/tags")
        entry: dict[str, Any] = next((m for m in tags.get("models", []) if m.get("name") == model), {})
        size = entry.get("size")
        if type(size) is int and size > 0:
            info["weights_bytes"] = size
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        info["errors"]["tags"] = str(exc)
    try:
        shown = request(options, "/api/show", {"model": model})
        info["details"] = shown.get("details", {})
        metadata = shown.get("model_info", {})
        contexts = [v for k, v in metadata.items() if k.endswith(".context_length") and type(v) is int and v > 0]
        info["context_max_tokens"] = max(contexts) if contexts else None
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        info["errors"]["show"] = str(exc)
    try:
        ps = running if running is not None else request(options, "/api/ps")
        loaded = next((m for m in ps.get("models", []) if m.get("name") == model or m.get("model") == model), None)
        if loaded:
            info["loaded"] = placement(loaded)
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        info["errors"]["ps"] = str(exc)
    if endpoint(options.ollama_host)["local"]:
        from .inference import bounded_call, remaining

        try:
            info["capacity"] = bounded_call(local_capacity, remaining(5))
        except (OSError, ValueError) as exc:
            info["errors"]["capacity"] = str(exc)
        capacity = info["capacity"]
        ram = capacity.get("ram_available_bytes")
        vram = capacity.get("vram_total_bytes")
        weights = info["weights_bytes"]
        if type(weights) is int and type(ram) is int:
            ceiling = ram if options.effective_ollama_device == "cpu" else ram + (vram or 0)
            info["fit"] = "risco de memória" if weights >= ceiling else "carga precisa ser verificada"
    info["context_warning"] = (
        "Contexto solicitado excede o máximo informado pelo modelo; confira o contexto efetivo após a carga."
        if info["context_max_tokens"] and options.ollama_num_ctx > info["context_max_tokens"] else ""
    )
    cache[model] = info
    return info


def diagnose(options: JobOptions) -> dict:
    info: dict[str, Any] = {
        "endpoint": endpoint(options.ollama_host),
        "available": False,
        "models": [],
        "loaded": [],
        "errors": {},
        "state": "não verificável",
        "server_gpu": "não verificável",
        "server_driver": "não verificável",
        "support_source": "https://docs.ollama.com/gpu",
        "support_checked": "2026-12-17",
        "observed_at": datetime.now(UTC).isoformat(),
        "inference_state": "não testada",
        "gpu_readiness": "não verificável pela API; modelo instalado ou carregado não comprova inferência AMD",
        "support_notice": "Compatibilidade depende de SO, GPU, driver e versão do servidor. Consulte a fonte; a API não certifica essa combinação.",
    }
    for route, key in (
        ("/api/version", "server"),
        ("/api/tags", "installed"),
        ("/api/ps", "running"),
    ):
        try:
            payload = request(options, route)
            if route == "/api/version":
                if not isinstance(payload.get("version"), str) or not payload["version"].strip():
                    raise ValueError("Versão do servidor ausente ou inválida.")
            else:
                model_entries(payload)
            info[key] = payload
        except (OSError, ValueError, TypeError) as exc:
            info["errors"][route] = str(exc)
    info["available"] = "installed" in info
    info["models"] = [
        m["name"]
        for m in info.get("installed", {}).get("models", [])
        if isinstance(m, dict) and isinstance(m.get("name"), str)
    ]
    info["loaded"] = [
        placement(m) for m in info.get("running", {}).get("models", []) if isinstance(m, dict)
    ]
    info["state"] = (
        "carregado" if info["loaded"] else "detectado" if info["available"] else "não verificável"
    )
    # Diagnose only installed preferred/reserve models; never trigger a download or load.
    from .summarize import _resolve_model

    configured = [("preferido", options.ollama_model)]
    if options.ollama_allow_fallback and options.ollama_fallback_model:
        configured.append(("reserva", options.ollama_fallback_model))
    selected = []
    info["selected_models"] = []
    for role, requested in configured:
        resolved = _resolve_model(requested, info["models"])
        selected.append(resolved)
        allocation = next((item for item in info["loaded"] if item["model"] == resolved), None)
        info["selected_models"].append({
            "role": role, "requested": requested, "resolved": resolved,
            "state": "carregado" if allocation else "detectado" if resolved else "não instalado" if info["available"] else "não verificável",
            "allocation": allocation, "inference_state": "não testada",
            "readiness": "Carga observada; aptidão para inferência ainda não testada." if allocation else "Aptidão para carga/inferência não verificada.",
        })
    info["assessments"] = [
        assess_model(options, model, installed=info.get("installed", {}), running=info.get("running", {}))
        for model in dict.fromkeys(selected) if model
    ]
    # Client hardware is explicitly separate, including for external servers.
    info["client"] = {"python": sys.version.split()[0], "os": platform.platform()}
    return info


def unload(options: JobOptions, model: str) -> tuple[bool, str]:
    try:
        request(options, "/api/generate", {"model": model, "keep_alive": 0}, timeout=5)
        return True, "descarregamento solicitado; confirmar em /api/ps"
    except (OSError, ValueError) as exc:
        return False, str(exc)
