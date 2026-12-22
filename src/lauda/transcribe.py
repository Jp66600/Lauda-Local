"""Transcrição offline com faster-whisper (CTranslate2).

Decisões que importam:
* VAD ligado por padrão — o Whisper alucina texto em silêncio prolongado.
* `condition_on_previous_text=False` por padrão — evita que uma alucinação
  contamine todos os segmentos seguintes.
* Se a GPU falhar (cuDNN ausente, VRAM insuficiente), cai para CPU sozinho.
"""

from __future__ import annotations

import gc
import logging
import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from .config import JobOptions
from .errors import ModelNotAvailableError, TranscriptionError
from .hardware import (
    RuntimeChoice,
    cpu_fallback,
    detect_hardware,
    inspect_asr_model_local,
    select_runtime,
    short_gpu_label,
)
from .progress import emit_stage_progress, format_clock, stage_heartbeat
from .types import LanguageInfo, SegmentInfo, WordInfo

log = logging.getLogger("lauda.transcribe")

ProgressCallback = Callable[[float, str], None]

#: Sinais típicos de GPU sem as bibliotecas CUDA/cuDNN corretas.
_GPU_FAILURE_MARKERS = (
    "cudnn",
    "cublas",
    "cuda",
    "libcudnn",
    "out of memory",
    "no kernel image",
    "invalid device",
)


@dataclass
class TranscriptionOutput:
    segments: list[SegmentInfo] = field(default_factory=list)
    text: str = ""
    language: LanguageInfo = field(default_factory=LanguageInfo)
    duration: float | None = None
    duration_after_vad: float | None = None
    runtime: RuntimeChoice | None = None
    engine_version: str = ""
    model_path: str | None = None
    batch_size: int = 0


def _engine_version() -> str:
    try:
        import faster_whisper

        return getattr(faster_whisper, "__version__", "desconhecida")
    except Exception:  # pragma: no cover
        return "desconhecida"


def _looks_like_gpu_failure(exc: BaseException) -> bool:
    message = str(exc).lower()
    return any(marker in message for marker in _GPU_FAILURE_MARKERS)


def _load_model(choice: RuntimeChoice, options: JobOptions, *, offline_only: bool = False) -> Any:
    from faster_whisper import WhisperModel

    options.models_dir.mkdir(parents=True, exist_ok=True)
    offline = os.environ.get("LAUDA_OFFLINE", "").strip() in ("1", "true", "True")
    log.info(
        "Carregando modelo '%s' (device=%s, compute_type=%s, %d threads)…",
        choice.model,
        choice.device,
        choice.compute_type,
        options.effective_cpu_threads,
    )
    return WhisperModel(
        choice.model,
        device=choice.device,
        compute_type=choice.compute_type,
        download_root=str(options.models_dir),
        local_files_only=offline or offline_only,
        cpu_threads=options.effective_cpu_threads,
        num_workers=options.limits.gpu_workers() if choice.device == "cuda" else 1,
    )


def engine_label_for(choice: RuntimeChoice, options: JobOptions) -> str:
    """Rótulo curto do motor/dispositivo efetivo para exibição na UI."""
    if choice.engine == "onnx":
        gpu = short_gpu_label(choice.device_name) or "GPU"
        return f"{gpu} · DirectML"
    if choice.engine == "vulkan":
        return f"{short_gpu_label(choice.device_name) or 'GPU'} · Vulkan"
    if choice.device == "cuda":
        gpu = short_gpu_label(choice.device_name) or "NVIDIA"
        return f"{gpu} · CUDA"
    threads = options.effective_cpu_threads
    return f"CPU · {threads} thread{'s' if threads != 1 else ''}"


def load_model_with_fallback(
    options: JobOptions,
    progress: ProgressCallback | None = None,
) -> tuple[Any, RuntimeChoice]:
    """Carrega o modelo, rebaixando para CPU se a GPU não colaborar."""
    choice = select_runtime(
        requested_device=options.effective_device,
        requested_compute_type=options.compute_type,
        requested_model=options.model,
        hardware=detect_hardware(),
        limits=options.limits,
        models_dir=options.models_dir,
    )
    label = engine_label_for(choice, options)
    installed, _, _, _ = inspect_asr_model_local(choice.model, options.models_dir)
    load_substage = "loading_model" if installed else "downloading_model"
    base_msg = (
        f"Carregando modelo {choice.model} ({label})..."
        if installed
        else f"Baixando e carregando modelo {choice.model} ({label})..."
    )
    emit_stage_progress(
        progress,
        0.0,
        base_msg,
        substage=load_substage,
        indeterminate=True,
        engine_label=label,
    )
    try:
        with stage_heartbeat(
            progress,
            0.0,
            lambda sec: f"{base_msg[:-3]} ({sec:.0f}s)...",
            interval=3.0,
            substage=load_substage,
            indeterminate=True,
            engine_label=label,
        ):
            return _load_model(choice, options), choice
    except Exception as exc:
        if choice.device == "cuda" and _looks_like_gpu_failure(exc):
            log.warning("Falha ao usar a GPU (%s). Tentando CPU…", exc.__class__.__name__)
            fallback = cpu_fallback(
                choice, f"{exc.__class__.__name__}: {exc}"[:200], options.limits
            )
        elif "local_files_only" in str(exc) or "not found" in str(exc).lower():
            raise ModelNotAvailableError(
                f"O modelo '{choice.model}' não está em {options.models_dir} e o download "
                "está desabilitado (LAUDA_OFFLINE).",
                hint="Rode: python scripts/download_models.py --model " + choice.model,
            ) from exc
        else:
            raise TranscriptionError(
                f"Falha ao carregar o modelo '{choice.model}'.", hint=str(exc)[:400]
            ) from exc
    # Failed native allocations can be held by the exception traceback/cycles.
    gc.collect()
    fb_label = engine_label_for(fallback, options)
    emit_stage_progress(
        progress,
        0.0,
        f"Carregando modelo {fallback.model} ({fb_label})...",
        substage="loading_model",
        indeterminate=True,
        engine_label=fb_label,
    )
    try:
        with stage_heartbeat(
            progress,
            0.0,
            lambda sec: f"Carregando modelo {fallback.model} ({fb_label}, {sec:.0f}s)...",
            interval=3.0,
            substage="loading_model",
            indeterminate=True,
            engine_label=fb_label,
        ):
            return _load_model(fallback, options), fallback
    except Exception as cpu_exc:
        raise TranscriptionError(
            "Não consegui carregar o modelo nem na GPU nem na CPU.",
            hint=str(cpu_exc)[:400],
        ) from cpu_exc


class _GpuRuntimeFailure(RuntimeError):
    """A GPU carregou o modelo mas falhou ao inferir (cuBLAS/cuDNN/VRAM)."""


def _run_onnx(
    wav_path: Path,
    options: JobOptions,
    choice: RuntimeChoice,
    progress: ProgressCallback | None,
    media_duration: float | None,
) -> TranscriptionOutput:
    """Transcreve pelo segundo motor, na placa que não é NVIDIA."""
    from . import onnx_engine

    saida = onnx_engine.transcribe(
        wav_path, options, choice, progress=progress, media_duration=media_duration
    )
    if not saida.segments:
        raise TranscriptionError("A placa de vídeo não devolveu nenhum trecho.")
    return saida


def transcribe_audio(
    wav_path: Path,
    options: JobOptions,
    *,
    progress: ProgressCallback | None = None,
    media_duration: float | None = None,
) -> TranscriptionOutput:
    """Transcreve o WAV normalizado e devolve segmentos + idioma detectado.

    Se a GPU falhar no meio do caminho — o caso clássico é `cublas64_12.dll`
    ausente, que só aparece na primeira inferência — refaz tudo na CPU em vez
    de devolver um relatório vazio.
    """
    escolha = select_runtime(
        requested_device=options.effective_device,
        requested_compute_type=options.compute_type,
        requested_model=options.model,
        hardware=detect_hardware(),
        limits=options.limits,
        models_dir=options.models_dir,
    )
    gpu_failure = ""
    if escolha.engine == "vulkan":
        from .vulkan_asr import transcribe

        try:
            return transcribe(wav_path, options, escolha, progress=progress, media_duration=media_duration)
        except Exception as exc:
            if options.effective_device != "auto":
                raise
            gpu_failure = f"ASR Vulkan falhou ({exc}); usando CPU."
            log.warning("%s", gpu_failure)
            options = replace(options, device="cpu")
    onnx_failure = ""
    if escolha.engine == "onnx":
        try:
            try:
                return _run_onnx(wav_path, options, escolha, progress, media_duration)
            finally:
                # Collect successful sessions; failure tracebacks are cleared below.
                gc.collect()
        except Exception as exc:
            # A placa não-NVIDIA é um ganho, não um requisito: se ela falhar, o
            # trabalho continua no processador em vez de morrer. O motivo vai
            # para o registro inteiro, porque é assim que ele chega até mim.
            onnx_failure = f"ASR DirectML falhou ({exc}); usando CPU."
            options = replace(options, device="cpu")
            log.warning(
                "O segundo motor (placa de vídeo) falhou: %s. Refazendo no processador.",
                str(exc),
            )

    if onnx_failure:
        # The exception must be out of scope before collecting failed DML sessions.
        gc.collect()
    model, choice = load_model_with_fallback(options, progress=progress)
    if gpu_failure:
        choice.notes.append(gpu_failure)
    if onnx_failure:
        choice.notes.append(onnx_failure)
    try:
        return _run_transcription(
            model, choice, wav_path, options, progress=progress, media_duration=media_duration
        )
    except _GpuRuntimeFailure as exc:
        log.warning("GPU falhou durante a transcrição (%s). Refazendo na CPU…", str(exc))
        fallback = cpu_fallback(choice, str(exc)[:200], options.limits)
    finally:
        # Also release cyclic wrappers after success, before the next ASR window.
        del model
        gc.collect()
    # Exit the except block so its traceback no longer retains the GPU engine.
    gc.collect()
    fb_label = engine_label_for(fallback, options)
    emit_stage_progress(
        progress,
        0.0,
        f"Recarregando modelo {fallback.model} ({fb_label})...",
        substage="loading_model",
        indeterminate=True,
        engine_label=fb_label,
    )
    cpu_model = _load_model(fallback, options)
    try:
        return _run_transcription(
            cpu_model, fallback, wav_path, options,
            progress=progress, media_duration=media_duration,
        )
    finally:
        del cpu_model
        gc.collect()


def _make_engine(model: Any, options: JobOptions) -> tuple[Any, dict[str, Any]]:
    """Escolhe entre transcrição sequencial e em lote.

    O modo em lote (`batch_size > 0`) é bem mais rápido, mas produz trechos
    muito mais longos — medimos ~6x mais grossos. Isso estraga legenda e
    piora a diarização, então ele é opt-in e nunca o padrão.
    """
    if options.batch_size <= 0:
        return model, {}

    try:
        from faster_whisper import BatchedInferencePipeline
    except ImportError:  # pragma: no cover - faster-whisper antigo
        log.warning("Esta versão do faster-whisper não tem inferência em lote.")
        return model, {}

    log.info("Modo rápido ligado (lotes de %d).", options.batch_size)
    return BatchedInferencePipeline(model=model), {"batch_size": options.batch_size}


#: Estes modelos foram destilados só para transcrever: com `translate`, devolvem o
#: idioma original e o trabalho sairia errado sem aviso.
TRANSLATE_MODEL_HINT = (
    "Transcrever direto em inglês não funciona com os modelos turbo e distil. "
    "Escolha tiny, base, small, medium ou large-v3."
)


def can_translate_audio(model: str) -> bool:
    name = Path(model).name.lower()
    return not ("turbo" in name or "distil" in name or name.endswith(".en"))


def _run_transcription(
    model: Any,
    choice: RuntimeChoice,
    wav_path: Path,
    options: JobOptions,
    *,
    progress: ProgressCallback | None,
    media_duration: float | None,
) -> TranscriptionOutput:
    vad_parameters = {"min_silence_duration_ms": 500, "speech_pad_ms": 200}
    engine, extra = _make_engine(model, options)
    if options.asr_translate:
        # O motor pode ter trocado o modelo pedido por outro que cabe na memória.
        if not can_translate_audio(choice.model):
            raise TranscriptionError("O modelo escolhido não traduz áudio.", hint=TRANSLATE_MODEL_HINT)
        extra = {**extra, "task": "translate"}
    try:
        segments_iter, info = engine.transcribe(
            str(wav_path),
            language=options.language_code,
            beam_size=options.beam_size,
            temperature=options.temperature,
            initial_prompt=options.effective_initial_prompt,
            word_timestamps=options.word_timestamps,
            vad_filter=options.vad,
            vad_parameters=vad_parameters if options.vad else None,
            condition_on_previous_text=options.condition_on_previous_text,
            **extra,
        )
    except Exception as exc:
        if choice.device == "cuda" and _looks_like_gpu_failure(exc):
            raise _GpuRuntimeFailure(str(exc)[:300]) from exc
        raise TranscriptionError("A engine de STT falhou ao iniciar.", hint=str(exc)[:400]) from exc

    total = media_duration or getattr(info, "duration", None) or 0.0
    label = engine_label_for(choice, options)
    collected: list[SegmentInfo] = []
    infer_started = time.monotonic()

    prep_substage = "asr_vad" if options.vad else "loading_model"
    prep_msg = (
        "Analisando voz e silêncio (VAD)..."
        if options.vad
        else "Preparando transcrição..."
    )
    emit_stage_progress(
        progress,
        0.04,
        prep_msg,
        substage=prep_substage,
        indeterminate=True,
        engine_label=label,
        audio_total=total or None,
    )

    state_lock = threading.Lock()
    beat_state: dict[str, Any] = {
        "got_first": False,
        "pos": 0.0,
        "frac": 0.04,
        "last_emit": time.monotonic(),
    }
    stop_beat = threading.Event()

    def heartbeat() -> None:
        while not stop_beat.wait(3.0):
            with state_lock:
                if time.monotonic() - beat_state["last_emit"] < 2.8:
                    continue
                got_first = beat_state["got_first"]
                pos_now = beat_state["pos"]
                frac_now = beat_state["frac"]
                beat_state["last_emit"] = time.monotonic()
            elapsed = max(1.0, time.monotonic() - infer_started)
            if not got_first:
                emit_stage_progress(
                    progress,
                    frac_now,
                    f"Analisando voz e preparando primeira fala ({elapsed:.0f}s)...",
                    substage=prep_substage,
                    indeterminate=True,
                    engine_label=label,
                    audio_total=total or None,
                )
            else:
                pos_str = format_clock(pos_now)
                tot_str = f" / {format_clock(total)}" if total > 0 else ""
                emit_stage_progress(
                    progress,
                    frac_now,
                    f"Transcrevendo {pos_str}{tot_str} (processando trecho)...",
                    substage="transcribing",
                    indeterminate=False,
                    audio_pos=pos_now,
                    audio_total=total or None,
                    engine_label=label,
                )

    beat_thread = threading.Thread(target=heartbeat, daemon=True) if progress is not None else None
    if beat_thread is not None:
        beat_thread.start()

    try:
        for index, segment in enumerate(segments_iter):
            words: list[WordInfo] = []
            for word in getattr(segment, "words", None) or []:
                words.append(
                    WordInfo(
                        start=round(float(word.start), 3),
                        end=round(float(word.end), 3),
                        word=word.word,
                        probability=round(float(word.probability), 4)
                        if word.probability is not None
                        else None,
                    )
                )
            collected.append(
                SegmentInfo(
                    id=index,
                    start=round(float(segment.start), 3),
                    end=round(float(segment.end), 3),
                    text=segment.text.strip(),
                    words=words,
                    avg_logprob=round(float(segment.avg_logprob), 4)
                    if segment.avg_logprob is not None
                    else None,
                    no_speech_prob=round(float(segment.no_speech_prob), 4)
                    if segment.no_speech_prob is not None
                    else None,
                    compression_ratio=round(float(segment.compression_ratio), 4)
                    if segment.compression_ratio is not None
                    else None,
                    temperature=getattr(segment, "temperature", None),
                )
            )
            if progress:
                pos = min(total, float(segment.end)) if total > 0 else float(segment.end)
                done = min(1.0, max(0.05, pos / total)) if total > 0 else 0.05
                elapsed = time.monotonic() - infer_started
                speed_x = round(pos / elapsed, 2) if elapsed >= 1.5 and pos > 0 else None
                pos_str = format_clock(pos)
                msg = (
                    f"Transcrevendo {pos_str} / {format_clock(total)}"
                    if total > 0
                    else f"Transcrevendo {pos_str}"
                )
                if speed_x:
                    msg += f" · {speed_x:.1f}x"
                with state_lock:
                    beat_state["got_first"] = True
                    beat_state["pos"] = pos
                    beat_state["frac"] = done
                    beat_state["last_emit"] = time.monotonic()
                emit_stage_progress(
                    progress,
                    done,
                    msg,
                    substage="transcribing",
                    indeterminate=False,
                    audio_pos=pos,
                    audio_total=total or None,
                    speed_x=speed_x,
                    engine_label=label,
                )
    except Exception as exc:
        if choice.device == "cuda" and _looks_like_gpu_failure(exc):
            raise _GpuRuntimeFailure(str(exc)[:300]) from exc
        raise TranscriptionError("Erro durante a transcrição.", hint=str(exc)[:400]) from exc
    finally:
        stop_beat.set()
        if beat_thread is not None:
            beat_thread.join(timeout=1.0)
        # Libera VRAM assim que possível; o GC do Python demoraria demais.
        del model

    language = LanguageInfo(
        code=getattr(info, "language", None) or options.language_code,
        probability=round(float(info.language_probability), 4)
        if getattr(info, "language_probability", None) is not None
        else None,
        source="manual" if options.language_code else "auto",
    )

    return TranscriptionOutput(
        segments=collected,
        text=" ".join(seg.text for seg in collected).strip(),
        language=language,
        duration=getattr(info, "duration", None),
        duration_after_vad=getattr(info, "duration_after_vad", None),
        runtime=choice,
        engine_version=_engine_version(),
        model_path=str(options.models_dir),
        batch_size=options.batch_size,
    )
