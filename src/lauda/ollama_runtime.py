"""Ollama evidence. Loaded GPU bytes do not identify a GPU vendor or backend."""

from __future__ import annotations

import errno
import http.client
import ipaddress
import json
import os
import platform
import re
import shutil
import socket
import sys
import urllib.error
import urllib.request
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any
from urllib.parse import urlparse

from .config import JobOptions
from .utils import format_gb

if TYPE_CHECKING:
    from .hardware import HardwareInfo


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
    if parsed.port == 0:
        raise ValueError("A porta do Ollama precisa ser maior que zero.")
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


def find_local_binary() -> str | None:
    """Discovery only: never run a candidate or accept a renderer-supplied path."""
    candidates = [shutil.which("ollama")]
    if sys.platform == "win32":
        for variable, suffix in (("LOCALAPPDATA", "Programs/Ollama/ollama.exe"),
                                 ("ProgramFiles", "Ollama/ollama.exe")):
            if root := os.environ.get(variable):
                candidates.append(str(Path(root) / suffix))
    else:
        candidates.extend(["/usr/local/bin/ollama", "/usr/bin/ollama",
                           "/opt/homebrew/bin/ollama", "/Applications/Ollama.app/Contents/Resources/ollama"])
    for candidate in candidates:
        if candidate and sys.platform == "win32" and Path(candidate).suffix.lower() != ".exe":
            continue
        if candidate and Path(candidate).is_file() and (sys.platform == "win32" or os.access(candidate, os.X_OK)):
            return str(Path(candidate).resolve())
    return None


def _connection_failure(exc: BaseException) -> str | None:
    reason = exc.reason if isinstance(exc, urllib.error.URLError) else exc
    if isinstance(reason, TimeoutError):
        return "timeout"
    if isinstance(exc, urllib.error.HTTPError):
        return None
    if isinstance(reason, ConnectionRefusedError) or getattr(reason, "errno", None) == errno.ECONNREFUSED or getattr(reason, "winerror", None) == 10061:
        return "refused"
    if isinstance(reason, OSError) and (isinstance(reason, socket.gaierror) or getattr(reason, "errno", None) in (errno.ENETUNREACH, errno.EHOSTUNREACH)):
        return "unreachable"
    return None


def local_installed_models() -> list[dict[str, Any]]:
    """Read-only inspection of local Ollama manifests when the daemon is stopped."""
    raw_root = os.environ.get("OLLAMA_MODELS", "").strip()
    models_root = Path(raw_root).expanduser() if raw_root else (Path.home() / ".ollama" / "models")
    manifests_root = models_root / "manifests"
    if not manifests_root.is_dir() or manifests_root.is_symlink():
        return []
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    try:
        resolved_root = manifests_root.resolve()
        for path in sorted(manifests_root.rglob("*")):
            try:
                if path.is_symlink() or not path.is_file():
                    continue
                resolved = path.resolve()
                if not resolved.is_relative_to(resolved_root):
                    continue
                rel = path.relative_to(manifests_root).parts
                if len(rel) < 3:
                    continue
                registry, *namespace_parts, model_name, tag = rel
                if not model_name or not tag:
                    continue
                if registry == "registry.ollama.ai" and namespace_parts == ["library"]:
                    full_name = f"{model_name}:{tag}"
                elif registry == "registry.ollama.ai" and namespace_parts:
                    full_name = f"{'/'.join(namespace_parts)}/{model_name}:{tag}"
                else:
                    prefix = "/".join([registry, *namespace_parts])
                    full_name = f"{prefix}/{model_name}:{tag}"
                if full_name in seen:
                    continue
                raw = json.loads(path.read_text(encoding="utf-8"))
                if not isinstance(raw, dict):
                    continue
                total_size = 0
                cfg = raw.get("config")
                if isinstance(cfg, dict) and isinstance(cfg.get("size"), int | float) and cfg["size"] > 0:
                    total_size += int(cfg["size"])
                for layer in raw.get("layers") or []:
                    if isinstance(layer, dict) and isinstance(layer.get("size"), int | float) and layer["size"] > 0:
                        total_size += int(layer["size"])
                seen.add(full_name)
                entries.append({
                    "name": full_name,
                    "size": total_size or None,
                    "modified_at": "",
                    "details": {},
                })
            except (OSError, ValueError, TypeError):
                continue
    except OSError:
        return []
    return entries


def human_unavailable_reason(options: JobOptions) -> str:
    """Short, non-technical explanation when Ollama cannot be used."""
    try:
        target = endpoint(options.ollama_host)
    except ValueError:
        return "O endereço configurado para o servidor Ollama é inválido. Confira as opções avançadas."
    if not target["local"]:
        return "Não foi possível conectar ao servidor Ollama externo configurado. Confira o endereço nas opções avançadas e sua conexão."
    if not (shutil.which("ollama") or find_local_binary()):
        return (
            "O Ollama não está instalado neste computador. "
            "Instale o Ollama para usar resumos e IA local, ou continue usando apenas a transcrição."
        )
    return (
        "Não foi possível abrir o Ollama automaticamente neste computador. "
        "Tente novamente ou continue usando apenas a transcrição."
    )


def _service_status(info: dict, failure: str | None = None) -> None:
    local = info["endpoint"]["local"]
    binary = info.get("binary_path")
    if info["available"]:
        status = "ready"
    elif failure == "timeout":
        status = "timeout"
    elif failure and not local:
        status = "unreachable_external"
    elif failure == "refused":
        status = "service_stopped" if binary else "not_installed"
    else:
        status = "api_error"
    host = info["endpoint"]["host"]
    parsed = urlparse(host)
    timeout_msg = (
        "O Ollama demorou para responder neste computador. Tente novamente em instantes ou continue usando apenas a transcrição."
        if local
        else "O servidor Ollama externo não respondeu a tempo. Confira a conexão e tente novamente."
    )
    api_error_msg = (
        "O Ollama instalado neste computador não respondeu como esperado. Tente novamente ou continue usando apenas a transcrição."
        if local
        else "O servidor Ollama externo não respondeu como esperado. Confira o endereço nas opções avançadas."
    )
    info.update({
        "status_code": status,
        "binary_found": bool(binary),
        "can_start_local": bool(status == "service_stopped" and binary and parsed.scheme == "http" and parsed.path in ("", "/")),
        "user_message": {
            "ready": "Ollama disponível. Você já pode baixar e usar modelos de resumo.",
            "service_stopped": "Ollama instalado e pronto. Ele será aberto automaticamente quando você gerar resumos, títulos ou baixar modelos.",
            "not_installed": "O Ollama não foi encontrado neste computador. Instale o Ollama para usar resumos e IA local, ou continue usando apenas a transcrição.",
            "unreachable_external": "Não foi possível conectar ao servidor Ollama externo configurado. Confira o endereço nas opções avançadas e sua conexão.",
            "timeout": timeout_msg,
            "api_error": api_error_msg,
        }[status],
        "technical_detail": "; ".join(dict.fromkeys(info["errors"].values()))[:8192],
    })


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


def diagnose(options: JobOptions, *, timeout: float = 5) -> dict:
    try:
        target = endpoint(options.ollama_host)
    except ValueError as exc:
        return {
            "endpoint": {"host": options.ollama_host, "local": False, "scope": "externo"},
            "available": False, "models": [], "loaded": [], "errors": {"endpoint": str(exc)},
            "status_code": "invalid_endpoint", "binary_found": False, "binary_path": None,
            "can_start_local": False, "user_message": "O endereço do servidor Ollama configurado é inválido. Confira o campo nas opções avançadas.",
            "technical_detail": str(exc),
        }
    info: dict[str, Any] = {
        "endpoint": target,
        "binary_path": find_local_binary() if target["local"] else None,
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
    failure = None
    for route, key in (
        ("/api/version", "server"),
        ("/api/tags", "installed"),
        ("/api/ps", "running"),
    ):
        try:
            payload = request(options, route) if timeout == 5 else request(options, route, None, timeout)
            if route == "/api/version":
                if not isinstance(payload.get("version"), str) or not payload["version"].strip():
                    raise ValueError("Versão do servidor ausente ou inválida.")
            else:
                model_entries(payload)
            info[key] = payload
        except (OSError, ValueError, TypeError, AttributeError) as exc:
            info["errors"][route] = str(exc)
            failure = _connection_failure(exc)
            if failure:
                break
    info["available"] = "installed" in info and "server" in info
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
    _service_status(info, failure)
    if (
        info["status_code"] == "service_stopped"
        and info["endpoint"]["local"]
        and info.get("binary_path")
        and os.environ.get("LAUDA_SKIP_OLLAMA_DISK_SCAN") != "1"
    ):
        disk_models = local_installed_models()
        if disk_models:
            info["installed"] = {"models": disk_models}
            info["models"] = [m["name"] for m in disk_models]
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
    info["recommendations"] = recommend_ollama_models(
        installed_models=info["models"],
        current_model=options.ollama_model,
        ollama_device=options.effective_ollama_device,
        processing_profile=options.processing_profile,
        endpoint_local=info["endpoint"]["local"],
    )
    # Client hardware is explicitly separate, including for external servers.
    info["client"] = {"python": sys.version.split()[0], "os": platform.platform()}
    return info


OLLAMA_RECOMMENDED_CATALOG: tuple[dict[str, Any], ...] = (
    {
        "model": "qwen3:0.6b",
        "size_gb": 0.5,
        "runtime_gb": 1.0,
        "summary": "Ultraleve; cabe em praticamente qualquer CPU ou GPU.",
    },
    {
        "model": "qwen3:1.7b",
        "size_gb": 1.4,
        "runtime_gb": 2.2,
        "summary": "Leve e rápido para CPUs ou GPUs de entrada.",
    },
    {
        "model": "qwen3:4b",
        "size_gb": 2.6,
        "runtime_gb": 3.8,
        "summary": "Equilibrado para GPUs de 4–6 GB ou 8+ GB de RAM.",
    },
    {
        "model": "qwen3:8b",
        "size_gb": 5.2,
        "runtime_gb": 6.5,
        "summary": "Alta qualidade para GPUs de 8 GB (ex.: RX 580) ou 16+ GB de RAM.",
    },
    {
        "model": "qwen3:14b",
        "size_gb": 9.3,
        "runtime_gb": 11.0,
        "summary": "Mais pesado; pede > 10 GB de VRAM para evitar divisão com RAM.",
    },
)

_SIZE_TAG_RE = re.compile(r":(\d+(?:\.\d+)?)b\b", re.IGNORECASE)


def _estimate_ollama_runtime_gb(model: str) -> tuple[float, float] | None:
    normalized = model.strip().lower()
    for item in OLLAMA_RECOMMENDED_CATALOG:
        if item["model"] == normalized:
            return float(item["size_gb"]), float(item["runtime_gb"])
    match = _SIZE_TAG_RE.search(normalized)
    if not match:
        return None
    billions = float(match.group(1))
    # Estimativa conservadora Q4_K_M (~0.66 GB/B) + overhead de runtime/contexto.
    size_gb = round(max(0.4, billions * 0.66), 1)
    runtime_gb = round(size_gb + max(0.5, billions * 0.12), 1)
    return size_gb, runtime_gb


def _model_fit(
    runtime_gb: float,
    size_gb: float,
    *,
    vram_gb: float | None,
    ram_gb: float | None,
    cpu_only: bool,
) -> tuple[str, str]:
    if cpu_only or vram_gb is None:
        warning = ""
        if ram_gb is not None and runtime_gb > ram_gb * 0.65:
            warning = (
                f"Pesado para {format_gb(ram_gb)} de RAM na CPU (~{format_gb(size_gb)} em disco; "
                f"~{format_gb(runtime_gb)} em uso) — pode ficar lento ou pressionar a memória."
            )
        return "CPU", warning
    if runtime_gb <= vram_gb - 0.5:
        return "Cabe na VRAM", ""
    warning = (
        f"Excede os {format_gb(vram_gb)} de VRAM detectados (~{format_gb(size_gb)} pesos / "
        f"~{format_gb(runtime_gb)} com contexto) e vai dividir carga com CPU/RAM ou ficar lento."
    )
    if ram_gb is not None and runtime_gb > vram_gb + ram_gb * 0.55:
        warning += f" Também pressiona os {format_gb(ram_gb)} de RAM."
    return "Misto GPU+RAM", warning


def recommend_ollama_models(
    hardware: HardwareInfo | None = None,
    *,
    installed_models: Iterable[str] = (),
    current_model: str | None = None,
    ollama_device: str = "auto",
    processing_profile: str = "auto",
    endpoint_local: bool = True,
) -> dict[str, Any]:
    """Catálogo curado de modelos Ollama e análise de encaixe na VRAM/RAM local."""
    from .hardware import detect_hardware

    hw = hardware or detect_hardware()
    installed_set = {m.strip() for m in installed_models if isinstance(m, str) and m.strip()}
    ram_gb = round(hw.ram_gb, 1) if hw.ram_gb is not None else None
    dedicated_vram = max(
        (g.vram_gb for g in hw.gpus if g.vram_gb is not None and g.vram_gb >= 1.0),
        default=None,
    )
    if dedicated_vram is None and hw.gpu_vram_gb is not None and hw.gpu_vram_gb >= 1.0:
        dedicated_vram = hw.gpu_vram_gb
    vram_gb = round(dedicated_vram, 1) if dedicated_vram is not None else None
    gpu_name = (
        hw.graphics.name
        if hw.graphics and hw.graphics.vram_gb and hw.graphics.vram_gb >= 1.0
        else hw.gpu_name
    )
    cpu_only = (processing_profile == "cpu_only") or (ollama_device == "cpu") or (vram_gb is None)

    if cpu_only or vram_gb is None:
        if ram_gb is None or ram_gb >= 12.0:
            primary = "qwen3:4b"
            recommended_set = {"qwen3:4b", "qwen3:1.7b", "qwen3:0.6b"}
        elif ram_gb >= 6.0:
            primary = "qwen3:1.7b"
            recommended_set = {"qwen3:1.7b", "qwen3:0.6b"}
        else:
            primary = "qwen3:0.6b"
            recommended_set = {"qwen3:0.6b"}
    elif vram_gb >= 12.0:
        primary = "qwen3:8b"
        recommended_set = {"qwen3:8b", "qwen3:4b", "qwen3:14b"} if vram_gb >= 13.0 else {"qwen3:8b", "qwen3:4b"}
    elif vram_gb >= 7.0:
        primary = "qwen3:8b"
        recommended_set = {"qwen3:8b", "qwen3:4b"}
    elif vram_gb >= 4.0:
        primary = "qwen3:4b"
        recommended_set = {"qwen3:4b", "qwen3:1.7b"}
    else:
        primary = "qwen3:1.7b"
        recommended_set = {"qwen3:1.7b", "qwen3:0.6b"}

    catalog: list[dict[str, Any]] = []
    for item in OLLAMA_RECOMMENDED_CATALOG:
        model_name = str(item["model"])
        size_gb = float(item["size_gb"])
        runtime_gb = float(item["runtime_gb"])
        fit, warning = _model_fit(
            runtime_gb, size_gb, vram_gb=vram_gb, ram_gb=ram_gb, cpu_only=cpu_only
        )
        catalog.append({
            "model": model_name,
            "size_gb": size_gb,
            "runtime_gb": runtime_gb,
            "fit": fit,
            "recommended": model_name in recommended_set,
            "primary_recommended": model_name == primary,
            "installed": model_name in installed_set or f"{model_name}:latest" in installed_set,
            "summary": item["summary"],
            "warning": warning,
        })

    selected_model = (current_model or "").strip() or "qwen3:14b"
    current_entry = next((c for c in catalog if c["model"] == selected_model.lower()), None)
    if current_entry is not None:
        current_fit = current_entry["fit"]
        current_warning = current_entry["warning"]
    else:
        est = _estimate_ollama_runtime_gb(selected_model)
        if est is None:
            current_fit = "CPU" if cpu_only else "Não estimável"
            current_warning = ""
        else:
            current_fit, current_warning = _model_fit(
                est[1], est[0], vram_gb=vram_gb, ram_gb=ram_gb, cpu_only=cpu_only
            )
    if not endpoint_local:
        current_warning = ""

    return {
        "recommended_model": primary,
        "gpu_name": gpu_name,
        "vram_gb": vram_gb,
        "ram_gb": ram_gb,
        "cpu_only": cpu_only,
        "endpoint_local": endpoint_local,
        "current_model": selected_model,
        "current_fit": current_fit,
        "current_warning": current_warning,
        "catalog": catalog,
    }


def unload(options: JobOptions, model: str) -> tuple[bool, str]:
    try:
        request(options, "/api/generate", {"model": model, "keep_alive": 0}, timeout=5)
        return True, "descarregamento solicitado; confirmar em /api/ps"
    except (OSError, ValueError) as exc:
        return False, str(exc)
