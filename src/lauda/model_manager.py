"""Gerenciamento explícito de download, instalação, limitação e desinstalação de modelos.

Cobre:
* ASR CTranslate2 (faster-whisper): tiny .. distil-large-v3
* ASR ONNX DirectML: tiny, base, small, large-v3-turbo
* Diarização / Vozes: SpeechBrain ECAPA e pyannote 3.1
* Resumo e IA: modelos Ollama (via API do servidor configurado)

Garantias:
* Nenhum download implícito durante consultas de catálogo.
* Limitação de banda (MB/s), margem mínima livre em disco (GB) e tentativas
  limitadas com retomada via HTTP Range em arquivos `.part`.
* Cancelamento rápido e limpeza de arquivos temporários em caso de cancelamento
  ou falha definitiva.
* Desinstalação segura restrita à pasta `models_dir` (sem seguir links externos).
"""

from __future__ import annotations

import http.client
import logging
import math
import os
import shutil
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from . import disk, onnx_engine, vulkan_asr
from .config import MODEL_CHOICES, JobOptions
from .diarize import ECAPA_MODEL, PYANNOTE_PIPELINE
from .hardware import (
    ASR_MODELS_ORDER,
    asr_compatibility_matrix,
    detect_hardware,
    inspect_asr_model_local,
)
from .ollama_runtime import diagnose as diagnose_ollama

log = logging.getLogger("lauda.model_manager")

#: Padrões aceitos para modelos CTranslate2 no cache do Hugging Face.
_CT2_ALLOWED_EXACT = {
    "config.json",
    "preprocessor_config.json",
    "model.bin",
    "tokenizer.json",
    "vocabulary.txt",
    "vocabulary.json",
}

#: Arquivos obrigatórios para o modelo SpeechBrain ECAPA.
ECAPA_FILES: tuple[str, ...] = (
    "hyperparams.yaml",
    "embedding_model.ckpt",
    "mean_var_norm_emb.ckpt",
    "classifier.ckpt",
    "label_encoder.ckpt",
)

#: Sub-modelos referenciados pelo pipeline pyannote 3.1.
PYANNOTE_REPOS: tuple[str, ...] = (
    PYANNOTE_PIPELINE,
    "pyannote/segmentation-3.0",
    "pyannote/wespeaker-voxceleb-resnet34-LM",
)

#: Estimativas de tamanho em disco (GB) para pré-checagem e exibição antes do download.
CTRANSLATE2_EST_SIZE_GB: dict[str, float] = {
    "tiny": 0.08,
    "base": 0.15,
    "small": 0.48,
    "medium": 1.50,
    "large-v3-turbo": 1.60,
    "large-v3": 3.00,
    "distil-large-v3": 1.50,
}

ONNX_EST_SIZE_GB: dict[str, float] = {
    "tiny": 0.10,
    "base": 0.18,
    "small": 0.55,
    "large-v3-turbo": 1.70,
}

DIARIZE_EST_SIZE_GB: dict[str, float] = {
    "ecapa": 0.09,
    "pyannote": 0.45,
}

ASR_DESCRIPTIONS: dict[str, str] = {
    "tiny": "Mais rápido e leve; indicado para rascunhos ou máquinas com pouca memória.",
    "base": "Rápido, precisão básica para áudios limpos.",
    "small": "Equilibrado em velocidade e precisão para português e uso geral.",
    "medium": "Boa precisão em gravações difíceis; mais pesado na CPU.",
    "large-v3-turbo": "Alta precisão com execução acelerada (ótimo custo-benefício em GPU).",
    "large-v3": "Máxima precisão multilíngue; exige mais disco, RAM e VRAM.",
    "distil-large-v3": "Alta precisão otimizada principalmente para inglês.",
}

VALID_MODEL_KINDS = frozenset({
    "asr-ctranslate2",
    "asr-onnx",
    "asr-vulkan",
    "diarize-ecapa",
    "diarize-pyannote",
    "ollama",
})

_RETRYABLE_HTTP_CODES = frozenset({408, 425, 429, 500, 502, 503, 504})
_ALLOWED_DOWNLOAD_SCHEMES = ("http", "https")


class DownloadCancelledError(RuntimeError):
    """Sinaliza cancelamento explícito pelo usuário durante um download."""


class DownloadValidationError(ValueError):
    """Erro de validação/pré-condição (espaço em disco, modo offline, autenticação)."""


@dataclass(frozen=True)
class DownloadLimits:
    """Política de limitação e resiliência aplicada aos downloads de modelos."""

    max_mb_per_sec: float = 0.0  # 0 = sem limite de banda
    min_free_gb: float = 1.0     # espaço livre mínimo preservado no volume
    max_retries: int = 2         # tentativas automáticas em erro transitório (0..5)
    timeout_seconds: float = 60.0

    def __post_init__(self) -> None:
        if (
            type(self.max_mb_per_sec) is bool
            or not isinstance(self.max_mb_per_sec, int | float)
            or not math.isfinite(self.max_mb_per_sec)
            or self.max_mb_per_sec < 0
            or self.max_mb_per_sec > 10_000
        ):
            raise ValueError("max_mb_per_sec deve estar entre 0 e 10000 MB/s.")
        if (
            type(self.min_free_gb) is bool
            or not isinstance(self.min_free_gb, int | float)
            or not math.isfinite(self.min_free_gb)
            or self.min_free_gb < 0
            or self.min_free_gb > 1000
        ):
            raise ValueError("min_free_gb deve estar entre 0 e 1000 GB.")
        if type(self.max_retries) is not int or not 0 <= self.max_retries <= 5:
            raise ValueError("max_retries deve ser um inteiro entre 0 e 5.")
        if (
            type(self.timeout_seconds) is bool
            or not isinstance(self.timeout_seconds, int | float)
            or not math.isfinite(self.timeout_seconds)
            or self.timeout_seconds < 5
            or self.timeout_seconds > 3600
        ):
            raise ValueError("timeout_seconds deve estar entre 5 e 3600 s.")

    @classmethod
    def from_dict(cls, raw: dict[str, Any] | None) -> DownloadLimits:
        if raw is None:
            return cls()
        if not isinstance(raw, dict):
            raise ValueError("download_limits deve ser um objeto.")
        allowed = {"max_mb_per_sec", "min_free_gb", "max_retries", "timeout_seconds"}
        unknown = set(raw.keys()) - allowed
        if unknown:
            raise ValueError(f"Campos desconhecidos em download_limits: {', '.join(sorted(unknown))}")
        mbps = raw.get("max_mb_per_sec", 0.0)
        free_gb = raw.get("min_free_gb", 1.0)
        retries = raw.get("max_retries", 2)
        timeout = raw.get("timeout_seconds", 60.0)
        for name, val in (("max_mb_per_sec", mbps), ("min_free_gb", free_gb), ("timeout_seconds", timeout)):
            if type(val) is bool or not isinstance(val, int | float):
                raise ValueError(f"{name} inválido.")
        if type(retries) is not int:
            raise ValueError("max_retries deve ser inteiro.")
        return cls(
            max_mb_per_sec=float(mbps),
            min_free_gb=float(free_gb),
            max_retries=retries,
            timeout_seconds=float(timeout),
        )

    @property
    def max_bytes_per_sec(self) -> float:
        return float(self.max_mb_per_sec) * 1024.0 * 1024.0


@dataclass(frozen=True)
class RemoteFileSpec:
    """Arquivo remoto a baixar para um caminho relativo de destino."""

    url: str
    rel_path: str
    size_bytes: int | None = None
    optional: bool = False


ProgressEmitFn = Callable[[dict[str, Any]], None]


def _is_offline() -> bool:
    return os.environ.get("LAUDA_OFFLINE", "").strip().lower() in ("1", "true", "yes", "sim")


def _hf_token(options: JobOptions | None = None) -> str:
    if options and options.hf_token:
        return options.hf_token.strip()
    return (os.environ.get("HF_TOKEN") or "").strip()


def _disk_stats(target: Path) -> tuple[int | None, int | None]:
    existing = target
    while not existing.exists() and existing != existing.parent:
        existing = existing.parent
    try:
        usage = shutil.disk_usage(existing)
        return int(usage.free), int(usage.total)
    except OSError:
        return None, None


def _ensure_within(root: Path, candidate: Path) -> Path:
    resolved_root = root.resolve()
    resolved_candidate = candidate.resolve()
    if resolved_candidate == resolved_root or not resolved_candidate.is_relative_to(resolved_root):
        raise ValueError(f"Caminho fora da pasta de modelos: {candidate}")
    return resolved_candidate


def _safe_rmtree(root: Path, target: Path) -> int:
    if not target.exists():
        return 0
    if target.is_symlink():
        raise ValueError(f"Links simbólicos não podem ser removidos aqui: {target}")
    safe_target = _ensure_within(root, target)
    size = disk.tree_size(safe_target)
    shutil.rmtree(safe_target)
    return size


def _format_bytes_pt(num_bytes: float) -> str:
    return disk.format_size(max(0.0, num_bytes))


def _format_eta_pt(seconds: float | None) -> str:
    if seconds is None or seconds < 0:
        return ""
    total = round(seconds)
    if total < 60:
        return f"~{total}s restantes"
    minutes, secs = divmod(total, 60)
    if minutes < 60:
        return f"~{minutes}m {secs:02d}s restantes"
    hours, minutes = divmod(minutes, 60)
    return f"~{hours}h {minutes:02d}m restantes"


def _ct2_repo_for(model: str) -> str:
    if model not in MODEL_CHOICES:
        raise ValueError(f"Modelo ASR desconhecido: {model!r}")
    from faster_whisper.utils import _MODELS

    repo = _MODELS.get(model)
    if not repo:
        raise ValueError(f"Repositório CTranslate2 não encontrado para {model!r}")
    return repo


def _ct2_cache_dir(models_dir: Path, repo: str) -> Path:
    return models_dir / ("models--" + repo.replace("/", "--"))


def _ecapa_dir(models_dir: Path) -> Path:
    return models_dir / "speechbrain" / "spkrec-ecapa-voxceleb"


def _pyannote_dir(models_dir: Path) -> Path:
    return models_dir / "pyannote" / "speaker-diarization-3.1"


def _is_ecapa_installed(models_dir: Path) -> bool:
    folder = _ecapa_dir(models_dir)
    return all((folder / name).is_file() and (folder / name).stat().st_size > 0 for name in ECAPA_FILES)


def _is_pyannote_installed(models_dir: Path) -> bool:
    folder = _pyannote_dir(models_dir)
    return (folder / "config.yaml").is_file() and (folder / "config.yaml").stat().st_size > 0


def list_models_inventory(options: JobOptions) -> dict[str, Any]:
    """Retorna o catálogo unificado (ASR, ONNX, Diarização e Ollama) sem baixar nada."""
    models_dir = options.models_dir
    hw = detect_hardware()
    directml, directml_reason = onnx_engine.available()
    asr_compat = asr_compatibility_matrix(
        hw,
        requested_device=options.effective_device,
        limits=options.limits,
        models_dir=models_dir,
        directml_available=directml,
        directml_reason=directml_reason,
    )
    compat_by_model = {entry["model"]: entry for entry in asr_compat["models"]}

    asr_entries: list[dict[str, Any]] = []
    for model in ASR_MODELS_ORDER:
        compat = compat_by_model[model]
        ct2_repo = _ct2_repo_for(model)
        ct2_installed, _, _, _ = inspect_asr_model_local(model, models_dir, engine="ctranslate2")
        ct2_cache = _ct2_cache_dir(models_dir, ct2_repo)
        ct2_size = disk.tree_size(ct2_cache) if ct2_installed or ct2_cache.exists() else 0

        onnx_repo = onnx_engine.supported_model(model)
        onnx_supported = onnx_repo is not None
        onnx_installed = False
        onnx_size = 0
        onnx_path = ""
        if onnx_supported:
            onnx_installed, onnx_folder, _, _ = inspect_asr_model_local(model, models_dir, engine="onnx")
            onnx_path = str(onnx_folder)
            onnx_size = disk.tree_size(onnx_folder) if onnx_installed or onnx_folder.exists() else 0

        asr_entries.append({
            "id": model,
            "description": ASR_DESCRIPTIONS.get(model, ""),
            "recommended": model == asr_compat["recommended_model"],
            "expected_device": compat["expected_device"],
            "device_badge": compat["device_badge"],
            "est_ram_gb": compat["est_ram_gb"],
            "est_vram_gb": compat["est_vram_gb"],
            "reason": compat["reason"],
            "gpu_state": compat["gpu_state"],
            "gpu_action": compat["gpu_action"],
            "vulkan": {
                "kind": "asr-vulkan", "supported": model in vulkan_asr.MODELS,
                "repo": vulkan_asr.REPO,
                "installed": vulkan_asr.installed(models_dir, model),
                "size_bytes": vulkan_asr.MODELS[model][1] if vulkan_asr.installed(models_dir, model) else 0,
                "est_size_gb": vulkan_asr.MODELS[model][1] / 1024**3 if model in vulkan_asr.MODELS else 0,
                "path": str(vulkan_asr.model_path(models_dir, model)) if model in vulkan_asr.MODELS else "",
            },
            "ctranslate2": {
                "kind": "asr-ctranslate2",
                "repo": ct2_repo,
                "installed": ct2_installed,
                "size_bytes": ct2_size,
                "est_size_gb": CTRANSLATE2_EST_SIZE_GB.get(model, 1.5),
                "path": str(ct2_cache),
            },
            "onnx": {
                "kind": "asr-onnx",
                "supported": onnx_supported,
                "repo": onnx_repo or "",
                "installed": onnx_installed,
                "size_bytes": onnx_size,
                "est_size_gb": ONNX_EST_SIZE_GB.get(model, 0.5) if onnx_supported else 0.0,
                "path": onnx_path,
            },
        })

    ecapa_folder = _ecapa_dir(models_dir)
    ecapa_installed = _is_ecapa_installed(models_dir)
    ecapa_size = disk.tree_size(ecapa_folder) if ecapa_folder.exists() else 0

    pyannote_folder = _pyannote_dir(models_dir)
    pyannote_installed = _is_pyannote_installed(models_dir)
    pyannote_size = disk.tree_size(pyannote_folder) if pyannote_folder.exists() else 0
    for extra in models_dir.glob("models--pyannote--*"):
        if extra.is_dir():
            pyannote_size += disk.tree_size(extra)

    diarization_entries = [
        {
            "id": "ecapa",
            "kind": "diarize-ecapa",
            "name": "SpeechBrain ECAPA (sem token)",
            "repo": ECAPA_MODEL,
            "installed": ecapa_installed,
            "size_bytes": ecapa_size,
            "est_size_gb": DIARIZE_EST_SIZE_GB["ecapa"],
            "requires_token": False,
            "has_token": True,
            "runtime_available": find_spec("speechbrain") is not None and find_spec("torch") is not None,
            "path": str(ecapa_folder),
            "description": "Identificação de falantes e perfis de voz sem necessidade de token.",
        },
        {
            "id": "pyannote",
            "kind": "diarize-pyannote",
            "name": "pyannote 3.1",
            "repo": PYANNOTE_PIPELINE,
            "installed": pyannote_installed,
            "size_bytes": pyannote_size,
            "est_size_gb": DIARIZE_EST_SIZE_GB["pyannote"],
            "requires_token": True,
            "has_token": bool(_hf_token(options)),
            "runtime_available": find_spec("pyannote") is not None and find_spec("torch") is not None,
            "path": str(pyannote_folder),
            "description": "Identifica quem fala mesmo quando duas pessoas falam ao mesmo tempo; exige chave de acesso e aceite dos termos no Hugging Face.",
        },
    ]

    try:
        ollama_diag = diagnose_ollama(options)
    except (ValueError, OSError) as exc:
        ollama_diag = {
            "available": False,
            "endpoint": {"host": options.ollama_host, "local": False, "scope": "externo"},
            "models": [],
            "errors": {"endpoint": str(exc)},
            "recommendations": None,
            "status_code": "api_error", "binary_found": False, "binary_path": None,
            "can_start_local": False, "user_message": "Não foi possível verificar o Ollama. Confira o destino e tente novamente.",
            "technical_detail": str(exc)[:8192],
        }

    installed_ollama: list[dict[str, Any]] = []
    for raw_entry in (ollama_diag.get("installed") or {}).get("models", []):
        if not isinstance(raw_entry, dict) or not raw_entry.get("name"):
            continue
        name = str(raw_entry["name"])
        raw_details = raw_entry.get("details")
        details: dict[str, Any] = raw_details if isinstance(raw_details, dict) else {}
        installed_ollama.append({
            "name": name,
            "size_bytes": int(raw_entry["size"]) if isinstance(raw_entry.get("size"), int | float) else None,
            "modified_at": str(raw_entry.get("modified_at") or ""),
            "parameter_size": str(details.get("parameter_size") or ""),
            "quantization_level": str(details.get("quantization_level") or ""),
        })

    free_bytes, total_bytes = _disk_stats(models_dir)
    used_bytes = disk.tree_size(models_dir)

    return {
        "models_dir": str(models_dir),
        "offline": _is_offline(),
        "disk": {
            "free_bytes": free_bytes,
            "total_bytes": total_bytes,
            "used_bytes": used_bytes,
        },
        "asr": asr_entries,
        "diarization": diarization_entries,
        "ollama": {
            "available": bool(ollama_diag.get("available")),
            "host": (ollama_diag.get("endpoint") or {}).get("host", options.ollama_host),
            "local": bool((ollama_diag.get("endpoint") or {}).get("local", True)),
            "reason": ollama_diag.get("user_message", "Ollama indisponível. Verifique o destino configurado."),
            **{key: ollama_diag.get(key) for key in ("status_code", "binary_found", "binary_path", "can_start_local", "user_message", "technical_detail")},
            "installed_models": installed_ollama,
            "recommendations": ollama_diag.get("recommendations"),
        },
    }


def _check_disk_headroom(
    models_dir: Path,
    required_bytes: int,
    limits: DownloadLimits,
) -> None:
    free_bytes, _ = _disk_stats(models_dir)
    if free_bytes is None:
        return
    min_free_bytes = int(limits.min_free_gb * 1024**3)
    needed_total = max(0, required_bytes) + min_free_bytes
    if free_bytes < needed_total:
        raise DownloadValidationError(
            f"Espaço insuficiente em disco para baixar o modelo: "
            f"necessário {_format_bytes_pt(required_bytes)} + {_format_bytes_pt(min_free_bytes)} "
            f"de margem mínima ({_format_bytes_pt(needed_total)}), mas há apenas "
            f"{_format_bytes_pt(free_bytes)} livres em {models_dir}."
        )


def _sleep_cancellable(seconds: float, cancel: threading.Event | None) -> None:
    if seconds <= 0:
        return
    if cancel is None:
        time.sleep(seconds)
        return
    deadline = time.monotonic() + seconds
    while True:
        if cancel.is_set():
            raise DownloadCancelledError("Download cancelado pelo usuário.")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return
        time.sleep(min(0.05, remaining))


def _validate_download_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme.lower() not in _ALLOWED_DOWNLOAD_SCHEMES or not parsed.hostname:
        raise ValueError(f"URL de download inválida: {url!r}")
    return url


def _classify_http_error(exc: urllib.error.HTTPError, url: str) -> tuple[bool, str]:
    if exc.code in (401, 403):
        return False, (
            "Acesso negado pelo servidor (HTTP "
            f"{exc.code}). Para modelos restritos (como pyannote), configure HF_TOKEN "
            "no ambiente e aceite os termos no Hugging Face."
        )
    if exc.code == 404:
        return False, f"Arquivo não encontrado no repositório ({url}, HTTP 404)."
    retryable = exc.code in _RETRYABLE_HTTP_CODES
    return retryable, f"Erro HTTP {exc.code} ao baixar arquivo."


def _download_single_file(
    spec: RemoteFileSpec,
    part_path: Path,
    *,
    limits: DownloadLimits,
    headers: dict[str, str],
    cancel: threading.Event | None,
    on_bytes: Callable[[int, int | None, float], None],
    on_retry: Callable[[int, int, str], None] | None = None,
) -> tuple[int, bool]:
    """Baixa `spec.url` para `part_path` com retomada HTTP Range, limite de banda e retentativas.

    Retorna `(bytes_baixados_neste_arquivo, encontrado)` — se `spec.optional` e HTTP 404,
    retorna `(0, False)` sem falhar.
    """
    _validate_download_url(spec.url)
    part_path.parent.mkdir(parents=True, exist_ok=True)
    max_bps = limits.max_bytes_per_sec
    chunk_size = 65536 if max_bps <= 0 else max(4096, min(65536, int(max_bps / 8)))

    for attempt in range(limits.max_retries + 1):
        if cancel and cancel.is_set():
            raise DownloadCancelledError("Download cancelado pelo usuário.")

        existing = part_path.stat().st_size if part_path.exists() else 0
        if spec.size_bytes and existing == spec.size_bytes:
            return existing, True
        if spec.size_bytes and existing > spec.size_bytes:
            part_path.unlink(missing_ok=True)
            existing = 0

        req_headers = dict(headers)
        if existing > 0:
            req_headers["Range"] = f"bytes={existing}-"

        request = urllib.request.Request(spec.url, headers=req_headers)  # noqa: S310
        try:
            with urllib.request.urlopen(request, timeout=limits.timeout_seconds) as response:  # noqa: S310
                status = getattr(response, "status", 200)
                resumed = status == 206 and existing > 0
                mode = "ab" if resumed else "wb"
                current_pos = existing if resumed else 0

                content_len_hdr = response.headers.get("Content-Length")
                content_len = int(content_len_hdr) if content_len_hdr and content_len_hdr.isdigit() else None
                expected_total = (
                    (existing + content_len) if (resumed and content_len is not None)
                    else content_len if content_len is not None
                    else spec.size_bytes
                )

                window_start = time.monotonic()
                window_bytes = 0
                speed_ema = 0.0
                last_report_t = window_start
                last_report_bytes = current_pos

                with open(part_path, mode) as handle:
                    while True:
                        if cancel and cancel.is_set():
                            raise DownloadCancelledError("Download cancelado pelo usuário.")
                        chunk = response.read(chunk_size)
                        if not chunk:
                            break
                        handle.write(chunk)
                        n = len(chunk)
                        current_pos += n
                        window_bytes += n

                        now = time.monotonic()
                        if max_bps > 0:
                            expected_elapsed = window_bytes / max_bps
                            actual_elapsed = now - window_start
                            if expected_elapsed > actual_elapsed:
                                _sleep_cancellable(expected_elapsed - actual_elapsed, cancel)
                                now = time.monotonic()
                            elif actual_elapsed - expected_elapsed > 1.0:
                                window_start = now
                                window_bytes = 0

                        dt = now - last_report_t
                        if dt >= 0.2:
                            inst_bps = (current_pos - last_report_bytes) / max(dt, 1e-6)
                            speed_ema = inst_bps if speed_ema <= 0 else (0.35 * inst_bps + 0.65 * speed_ema)
                            last_report_t = now
                            last_report_bytes = current_pos
                            on_bytes(current_pos, expected_total, speed_ema)

                if expected_total is not None and current_pos != expected_total:
                    raise OSError(
                        f"Arquivo '{spec.rel_path}' terminou incompleto "
                        f"({current_pos} de {expected_total} bytes)."
                    )
                if current_pos == 0:
                    raise OSError(f"Arquivo '{spec.rel_path}' foi recebido vazio.")
                on_bytes(current_pos, expected_total, speed_ema)
                return current_pos, True

        except DownloadCancelledError:
            raise
        except urllib.error.HTTPError as exc:
            if exc.code == 404 and spec.optional:
                part_path.unlink(missing_ok=True)
                return 0, False
            if exc.code == 416 and existing > 0:
                part_path.unlink(missing_ok=True)
                if attempt < limits.max_retries:
                    continue
            retryable, msg = _classify_http_error(exc, spec.url)
            if not retryable or attempt >= limits.max_retries:
                raise RuntimeError(msg) from exc
            wait = min(15.0, 1.5 * (2**attempt))
            if on_retry:
                on_retry(attempt + 1, limits.max_retries, msg)
            _sleep_cancellable(wait, cancel)
        except (urllib.error.URLError, TimeoutError, http.client.HTTPException, OSError) as exc:
            msg = f"Falha de rede ao baixar '{spec.rel_path}': {exc.__class__.__name__}: {exc}"
            if attempt >= limits.max_retries:
                raise RuntimeError(msg) from exc
            wait = min(15.0, 1.5 * (2**attempt))
            if on_retry:
                on_retry(attempt + 1, limits.max_retries, msg)
            _sleep_cancellable(wait, cancel)

    raise RuntimeError(f"Não foi possível baixar '{spec.rel_path}'.")


def _resolve_hf_repo_files(
    repo_id: str,
    *,
    exact_names: set[str] | None = None,
    required_names: tuple[str, ...] = (),
    optional_names: tuple[str, ...] = (),
    token: str = "",
) -> tuple[str, list[RemoteFileSpec]]:
    """Descobre revisão e arquivos no Hugging Face Hub, preservando tamanhos quando disponíveis."""
    from huggingface_hub import HfApi, hf_hub_url

    api = HfApi(token=token or None)
    try:
        info = api.model_info(repo_id, files_metadata=True)
    except Exception as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (401, 403):
            raise DownloadValidationError(
                f"Acesso negado ao repositório '{repo_id}'. Configure um HF_TOKEN válido e aceite os termos no Hugging Face."
            ) from exc
        if status == 404:
            raise DownloadValidationError(f"Repositório '{repo_id}' não encontrado no Hugging Face.") from exc
        raise RuntimeError(f"Falha ao consultar metadados de '{repo_id}': {exc}") from exc

    revision = getattr(info, "sha", None) or "main"
    siblings = getattr(info, "siblings", None) or []
    sizes_by_name = {
        str(getattr(s, "rfilename", "")): getattr(s, "size", None)
        for s in siblings
        if getattr(s, "rfilename", None)
    }

    specs: list[RemoteFileSpec] = []
    if exact_names is not None:
        for rfilename, size in sorted(sizes_by_name.items()):
            if rfilename in exact_names:
                specs.append(RemoteFileSpec(
                    url=hf_hub_url(repo_id, rfilename, revision=revision),
                    rel_path=rfilename,
                    size_bytes=int(size) if isinstance(size, int) and size >= 0 else None,
                    optional=False,
                ))
    else:
        for name in required_names:
            size = sizes_by_name.get(name)
            specs.append(RemoteFileSpec(
                url=hf_hub_url(repo_id, name, revision=revision),
                rel_path=name,
                size_bytes=int(size) if isinstance(size, int) and size >= 0 else None,
                optional=False,
            ))
        for name in optional_names:
            if sizes_by_name and name not in sizes_by_name:
                continue
            size = sizes_by_name.get(name)
            specs.append(RemoteFileSpec(
                url=hf_hub_url(repo_id, name, revision=revision),
                rel_path=name,
                size_bytes=int(size) if isinstance(size, int) and size >= 0 else None,
                optional=True,
            ))

    if not specs:
        raise RuntimeError(f"Nenhum arquivo esperado encontrado em '{repo_id}'.")
    return revision, specs


def _download_specs_to_staging(
    specs: list[RemoteFileSpec],
    staging_dir: Path,
    *,
    label: str,
    limits: DownloadLimits,
    headers: dict[str, str],
    cancel: threading.Event | None,
    emit_progress: ProgressEmitFn,
) -> list[tuple[RemoteFileSpec, Path]]:
    known_sizes = [s.size_bytes for s in specs if isinstance(s.size_bytes, int) and s.size_bytes > 0]
    total_known = sum(known_sizes) if len(known_sizes) == len(specs) else (sum(known_sizes) or None)
    completed_bytes = 0
    downloaded_files: list[tuple[RemoteFileSpec, Path]] = []

    for idx, spec in enumerate(specs, start=1):
        if cancel and cancel.is_set():
            raise DownloadCancelledError("Download cancelado pelo usuário.")

        part_path = staging_dir / (spec.rel_path + ".part")

        def handle_bytes(
            file_bytes: int,
            file_total: int | None,
            speed_bps: float,
            *,
            _idx: int = idx,
            _done_before: int = completed_bytes,
        ) -> None:
            overall_done = _done_before + file_bytes
            overall_total = total_known
            if overall_total is None and file_total is not None and len(specs) == 1:
                overall_total = file_total
            fraction = (
                min(1.0, max(0.0, overall_done / overall_total))
                if overall_total and overall_total > 0
                else (_idx - 1) / max(1, len(specs))
            )
            eta = (
                (overall_total - overall_done) / speed_bps
                if overall_total and overall_total > 0 and overall_total > overall_done and speed_bps > 1024
                else None
            )
            limit_tag = (
                f" · limite {limits.max_mb_per_sec:g} MB/s" if limits.max_mb_per_sec > 0 else ""
            )
            speed_str = f"{_format_bytes_pt(speed_bps)}/s" if speed_bps > 0 else ""
            eta_str = _format_eta_pt(eta)
            size_part = (
                f"{_format_bytes_pt(overall_done)} / {_format_bytes_pt(overall_total)}"
                if overall_total
                else _format_bytes_pt(overall_done)
            )
            details = " · ".join(p for p in (size_part, speed_str, eta_str) if p)
            emit_progress({
                "t": "task-progress",
                "fraction": fraction,
                "message": f"Baixando {label} ({_idx}/{len(specs)}): {details}{limit_tag}",
                "downloaded_bytes": int(overall_done),
                **({"total_bytes": int(overall_total)} if overall_total else {}),
                **({"speed_bps": float(speed_bps)} if speed_bps > 0 else {}),
                **({"eta_seconds": float(eta)} if eta is not None else {}),
                "indeterminate": overall_total is None,
            })

        def handle_retry(attempt_num: int, max_attempts: int, err_msg: str) -> None:
            emit_progress({
                "t": "task-progress",
                "fraction": None,
                "message": f"Reconectando download de {label} (tentativa {attempt_num}/{max_attempts}): {err_msg}",
                "indeterminate": True,
            })

        written, found = _download_single_file(
            spec,
            part_path,
            limits=limits,
            headers=headers,
            cancel=cancel,
            on_bytes=handle_bytes,
            on_retry=handle_retry,
        )
        if found:
            completed_bytes += written
            downloaded_files.append((spec, part_path))

    return downloaded_files


def _acquire_download_lock(models_dir: Path) -> Path:
    models_dir.mkdir(parents=True, exist_ok=True)
    lock_path = models_dir / ".download.lock"
    if lock_path.exists():
        try:
            age = time.time() - lock_path.stat().st_mtime
            if age < 60 * 60:
                raw_pid = lock_path.read_text(encoding="utf-8", errors="ignore").strip()
                if raw_pid.isdigit() and int(raw_pid) != os.getpid():
                    raise DownloadValidationError(
                        "Já existe outro download ou instalação de modelo em andamento."
                    )
        except OSError:
            pass
    lock_path.write_text(str(os.getpid()), encoding="utf-8")
    return lock_path


def install_model(
    kind: str,
    model: str,
    options: JobOptions,
    *,
    limits: DownloadLimits | None = None,
    cancel: threading.Event | None = None,
    emit_progress: ProgressEmitFn | None = None,
) -> dict[str, Any]:
    """Baixa e instala explicitamente um modelo, com checagem de disco, limite e limpeza."""
    if kind not in VALID_MODEL_KINDS:
        raise ValueError(f"Tipo de modelo desconhecido: {kind!r}")
    dl_limits = limits or DownloadLimits()
    emit = emit_progress or (lambda _ev: None)
    clean_model = model.strip()
    if not clean_model:
        raise ValueError("Informe o modelo a instalar.")

    if kind == "ollama":
        from . import ollama_runtime
        from .summarize import ensure_ollama, pull_model, stop_ollama

        est_bytes = 0
        try:
            diag = diagnose_ollama(options)
            rec_entry = next(
                (
                    c
                    for c in (diag.get("recommendations") or {}).get("catalog", [])
                    if c.get("model", "").lower() == clean_model.lower()
                ),
                None,
            )
            if rec_entry and isinstance(rec_entry.get("size_gb"), int | float):
                est_bytes = int(float(rec_entry["size_gb"]) * 1024**3)
        except Exception as exc:
            log.debug("Não foi possível estimar tamanho do modelo Ollama '%s': %s", clean_model, exc)

        if est_bytes > 0 and (diagnose_ollama_local(options)):
            _check_disk_headroom(options.models_dir, est_bytes, dl_limits)

        emit({"t": "task-progress", "fraction": None, "message": f"Preparando download do modelo {clean_model}...", "indeterminate": True})
        ok, process = ensure_ollama(options, cancel=cancel) if cancel is not None else ensure_ollama(options)
        if cancel and cancel.is_set():
            stop_ollama(process)
            return {"ok": False, "cancelled": True, "kind": kind, "model": clean_model, "message": f"Download de '{clean_model}' cancelado."}
        if not ok:
            raise RuntimeError(ollama_runtime.human_unavailable_reason(options))
        try:
            def on_ollama_progress(fraction: float | None, msg: str) -> None:
                emit({
                    "t": "task-progress",
                    "fraction": fraction,
                    "message": msg,
                    "indeterminate": fraction is None,
                })

            def on_ollama_metrics(metrics: dict[str, Any]) -> None:
                ev: dict[str, Any] = {
                    "t": "task-progress",
                    "fraction": metrics.get("fraction"),
                    "message": metrics.get("message", f"Baixando {clean_model}..."),
                    "indeterminate": metrics.get("fraction") is None,
                }
                for key in ("downloaded_bytes", "total_bytes", "speed_bps", "eta_seconds"):
                    if metrics.get(key) is not None:
                        ev[key] = metrics[key]
                emit(ev)

            ok, message = pull_model(
                options,
                clean_model,
                on_ollama_progress,
                cancel=cancel,
                on_metrics=on_ollama_metrics,
                max_retries=dl_limits.max_retries,
            )
            if cancel and cancel.is_set():
                return {"ok": False, "cancelled": True, "kind": kind, "model": clean_model, "message": f"Download de '{clean_model}' cancelado."}
            return {"ok": ok, "kind": kind, "model": clean_model, "message": message}
        finally:
            stop_ollama(process)

    if _is_offline():
        raise DownloadValidationError("Download bloqueado: o modo offline (LAUDA_OFFLINE) está ativo.")

    models_dir = options.models_dir
    token = _hf_token(options)
    headers = {"User-Agent": "LaudaLocal/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    lock_path = _acquire_download_lock(models_dir)
    staging_dir = models_dir / ".downloads" / f"{kind}-{clean_model.replace('/', '_')}-{os.getpid()}"
    try:
        if staging_dir.exists():
            shutil.rmtree(staging_dir, ignore_errors=True)
        staging_dir.mkdir(parents=True, exist_ok=True)

        if kind == "asr-ctranslate2":
            repo = _ct2_repo_for(clean_model)
            est_bytes = int(CTRANSLATE2_EST_SIZE_GB.get(clean_model, 1.5) * 1024**3)
            _check_disk_headroom(models_dir, est_bytes, dl_limits)
            emit({"t": "task-progress", "fraction": None, "message": f"Consultando arquivos de {clean_model} (CTranslate2)...", "indeterminate": True})
            revision, specs = _resolve_hf_repo_files(repo, exact_names=_CT2_ALLOWED_EXACT, token=token)
            exact_total = sum(s.size_bytes for s in specs if s.size_bytes)
            if exact_total > 0:
                _check_disk_headroom(models_dir, exact_total, dl_limits)

            downloaded = _download_specs_to_staging(
                specs, staging_dir, label=f"Whisper {clean_model}", limits=dl_limits,
                headers=headers, cancel=cancel, emit_progress=emit,
            )
            cache_dir = _ct2_cache_dir(models_dir, repo)
            snap_dir = cache_dir / "snapshots" / revision
            refs_dir = cache_dir / "refs"
            snap_dir.mkdir(parents=True, exist_ok=True)
            refs_dir.mkdir(parents=True, exist_ok=True)
            for spec, part_path in downloaded:
                target = snap_dir / spec.rel_path
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(part_path, target)
            (refs_dir / "main").write_text(revision, encoding="utf-8")
            installed_size = disk.tree_size(cache_dir)
            return {
                "ok": True,
                "kind": kind,
                "model": clean_model,
                "size_bytes": installed_size,
                "message": f"Modelo Whisper '{clean_model}' (CTranslate2) instalado ({_format_bytes_pt(installed_size)}).",
            }

        if kind == "asr-vulkan":
            if clean_model not in vulkan_asr.MODELS:
                raise ValueError(f"Modelo Vulkan não homologado: {clean_model!r}")
            name, size = vulkan_asr.MODELS[clean_model]
            _check_disk_headroom(models_dir, size, dl_limits)
            _, specs = _resolve_hf_repo_files(vulkan_asr.REPO, required_names=(name,), token=token)
            downloaded = _download_specs_to_staging(
                specs, staging_dir, label=f"Whisper GGML {clean_model}", limits=dl_limits,
                headers=headers, cancel=cancel, emit_progress=emit,
            )
            target = vulkan_asr.model_path(models_dir, clean_model)
            _ensure_within(models_dir, target)
            if len(downloaded) != 1 or downloaded[0][1].stat().st_size != size:
                raise DownloadValidationError("Pesos GGML inesperados ou incompletos; instalação recusada.")
            target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(downloaded[0][1], target)
            return {"ok": True, "kind": kind, "model": clean_model, "size_bytes": size,
                    "message": f"Modelo {clean_model} (GGML Vulkan) instalado. Selecione GPU Vulkan em Novo trabalho."}

        if kind == "asr-onnx":
            onnx_repo = onnx_engine.supported_model(clean_model)
            if onnx_repo is None:
                raise ValueError(f"Não existe build ONNX/DirectML publicado para '{clean_model}'.")
            est_bytes = int(ONNX_EST_SIZE_GB.get(clean_model, 0.5) * 1024**3)
            _check_disk_headroom(models_dir, est_bytes, dl_limits)
            emit({"t": "task-progress", "fraction": None, "message": f"Consultando arquivos ONNX de {clean_model}...", "indeterminate": True})
            required = tuple(onnx_engine._ONNX_FILES.keys())
            optional = tuple(onnx_engine._CONFIG_FILES)
            _, specs = _resolve_hf_repo_files(onnx_repo, required_names=required, optional_names=optional, token=token)
            exact_total = sum(s.size_bytes for s in specs if s.size_bytes)
            if exact_total > 0:
                _check_disk_headroom(models_dir, exact_total, dl_limits)

            downloaded = _download_specs_to_staging(
                specs, staging_dir, label=f"Whisper ONNX {clean_model}", limits=dl_limits,
                headers=headers, cancel=cancel, emit_progress=emit,
            )
            dest_dir = onnx_engine.model_dir_for(models_dir, clean_model)
            dest_dir.mkdir(parents=True, exist_ok=True)
            (dest_dir / "onnx").mkdir(exist_ok=True)
            for spec, part_path in downloaded:
                mapped_rel = onnx_engine._ONNX_FILES.get(spec.rel_path, spec.rel_path)
                target = dest_dir / mapped_rel
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(part_path, target)
            installed_size = disk.tree_size(dest_dir)
            return {
                "ok": True,
                "kind": kind,
                "model": clean_model,
                "size_bytes": installed_size,
                "message": f"Modelo ONNX '{clean_model}' (DirectML) instalado ({_format_bytes_pt(installed_size)}).",
            }

        if kind == "diarize-ecapa":
            if clean_model != "ecapa":
                raise ValueError(f"Modelo ECAPA inválido: {clean_model!r}")
            est_bytes = int(DIARIZE_EST_SIZE_GB["ecapa"] * 1024**3)
            _check_disk_headroom(models_dir, est_bytes, dl_limits)
            emit({"t": "task-progress", "fraction": None, "message": "Consultando arquivos do SpeechBrain ECAPA...", "indeterminate": True})
            _, specs = _resolve_hf_repo_files(ECAPA_MODEL, required_names=ECAPA_FILES, token=token)
            exact_total = sum(s.size_bytes for s in specs if s.size_bytes)
            if exact_total > 0:
                _check_disk_headroom(models_dir, exact_total, dl_limits)

            downloaded = _download_specs_to_staging(
                specs, staging_dir, label="SpeechBrain ECAPA", limits=dl_limits,
                headers=headers, cancel=cancel, emit_progress=emit,
            )
            dest_dir = _ecapa_dir(models_dir)
            dest_dir.mkdir(parents=True, exist_ok=True)
            for spec, part_path in downloaded:
                target = dest_dir / spec.rel_path
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(part_path, target)
            installed_size = disk.tree_size(dest_dir)
            return {
                "ok": True,
                "kind": kind,
                "model": clean_model,
                "size_bytes": installed_size,
                "message": f"Modelo SpeechBrain ECAPA instalado ({_format_bytes_pt(installed_size)}).",
            }

        if kind == "diarize-pyannote":
            if clean_model != "pyannote":
                raise ValueError(f"Modelo pyannote inválido: {clean_model!r}")
            if not token:
                raise DownloadValidationError(
                    "Defina HF_TOKEN no ambiente e aceite os termos de pyannote/speaker-diarization-3.1 no Hugging Face antes de baixar."
                )
            est_bytes = int(DIARIZE_EST_SIZE_GB["pyannote"] * 1024**3)
            _check_disk_headroom(models_dir, est_bytes, dl_limits)
            emit({"t": "task-progress", "fraction": None, "message": "Consultando arquivos do pyannote 3.1...", "indeterminate": True})
            _, pipeline_specs = _resolve_hf_repo_files(
                PYANNOTE_PIPELINE, required_names=("config.yaml",), optional_names=("README.md",), token=token,
            )
            downloaded = _download_specs_to_staging(
                pipeline_specs, staging_dir / "pipeline", label="pyannote 3.1", limits=dl_limits,
                headers=headers, cancel=cancel, emit_progress=emit,
            )
            dest_dir = _pyannote_dir(models_dir)
            dest_dir.mkdir(parents=True, exist_ok=True)
            for spec, part_path in downloaded:
                target = dest_dir / spec.rel_path
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(part_path, target)
            installed_size = disk.tree_size(dest_dir)
            return {
                "ok": True,
                "kind": kind,
                "model": clean_model,
                "size_bytes": installed_size,
                "message": f"Pipeline pyannote 3.1 instalado ({_format_bytes_pt(installed_size)}).",
            }

        raise ValueError(f"Tipo de modelo desconhecido: {kind!r}")
    except DownloadCancelledError:
        return {"ok": False, "cancelled": True, "kind": kind, "model": clean_model, "message": f"Download de '{clean_model}' cancelado."}
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)
        lock_path.unlink(missing_ok=True)


def diagnose_ollama_local(options: JobOptions) -> bool:
    try:
        from .ollama_runtime import endpoint

        return bool(endpoint(options.ollama_host)["local"])
    except Exception:
        return False


def uninstall_model(
    kind: str,
    model: str,
    options: JobOptions,
) -> dict[str, Any]:
    """Desinstala explicitamente um modelo local ou do Ollama e devolve o espaço liberado."""
    if kind not in VALID_MODEL_KINDS:
        raise ValueError(f"Tipo de modelo desconhecido: {kind!r}")
    clean_model = model.strip()
    if not clean_model:
        raise ValueError("Informe o modelo a desinstalar.")

    if kind == "ollama":
        from . import ollama_runtime
        from .summarize import delete_model, ensure_ollama, list_models, stop_ollama

        ok, process = ensure_ollama(options)
        if not ok:
            raise RuntimeError(ollama_runtime.human_unavailable_reason(options))
        try:
            known_size = 0
            try:
                diag = diagnose_ollama(options)
                for entry in (diag.get("installed") or {}).get("models", []):
                    if isinstance(entry, dict) and entry.get("name") == clean_model and isinstance(entry.get("size"), int | float):
                        known_size = int(entry["size"])
                        break
            except Exception as exc:
                log.debug("Não foi possível consultar tamanho prévio do modelo Ollama '%s': %s", clean_model, exc)
            deleted, message = delete_model(options, clean_model)
            if not deleted:
                return {"ok": False, "kind": kind, "model": clean_model, "freed_bytes": 0, "message": message}
            # Confirma se saiu de /api/tags
            names, _ = list_models(options)
            if names is not None and clean_model in names:
                return {"ok": False, "kind": kind, "model": clean_model, "freed_bytes": 0, "message": f"O Ollama manteve '{clean_model}' listado após a solicitação."}
            suffix = f" ({_format_bytes_pt(known_size)} liberados)" if known_size > 0 else ""
            return {"ok": True, "kind": kind, "model": clean_model, "freed_bytes": known_size, "message": f"Modelo Ollama '{clean_model}' desinstalado{suffix}."}
        finally:
            stop_ollama(process)

    models_dir = options.models_dir
    freed = 0
    if kind == "asr-ctranslate2":
        repo = _ct2_repo_for(clean_model)
        cache_dir = _ct2_cache_dir(models_dir, repo)
        freed += _safe_rmtree(models_dir, cache_dir)
        lock_repo = models_dir / ".locks" / ("models--" + repo.replace("/", "--"))
        if lock_repo.exists() and not lock_repo.is_symlink():
            freed += _safe_rmtree(models_dir, lock_repo)
    elif kind == "asr-vulkan":
        dest_dir = vulkan_asr.model_path(models_dir, clean_model).parent
        freed += _safe_rmtree(models_dir, dest_dir)
    elif kind == "asr-onnx":
        if onnx_engine.supported_model(clean_model) is None:
            raise ValueError(f"Modelo ONNX inválido: {clean_model!r}")
        dest_dir = onnx_engine.model_dir_for(models_dir, clean_model)
        freed += _safe_rmtree(models_dir, dest_dir)
    elif kind == "diarize-ecapa":
        if clean_model != "ecapa":
            raise ValueError(f"Modelo ECAPA inválido: {clean_model!r}")
        freed += _safe_rmtree(models_dir, _ecapa_dir(models_dir))
    elif kind == "diarize-pyannote":
        if clean_model != "pyannote":
            raise ValueError(f"Modelo pyannote inválido: {clean_model!r}")
        freed += _safe_rmtree(models_dir, _pyannote_dir(models_dir))
        for extra in sorted(models_dir.glob("models--pyannote--*")):
            if extra.is_dir() and not extra.is_symlink():
                freed += _safe_rmtree(models_dir, extra)

    if freed == 0:
        return {
            "ok": False,
            "kind": kind,
            "model": clean_model,
            "freed_bytes": 0,
            "message": f"O modelo '{clean_model}' ({kind}) não estava instalado localmente.",
        }
    return {
        "ok": True,
        "kind": kind,
        "model": clean_model,
        "freed_bytes": freed,
        "message": f"Modelo '{clean_model}' desinstalado ({_format_bytes_pt(freed)} liberados).",
    }
