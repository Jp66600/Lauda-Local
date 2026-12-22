"""Opt-in independent WAV windows; a complete window is the commit boundary.

Equivalence is to uninterrupted windowed ASR, not Whisper's continuous context.
Snapshots have one writer (the profile's serial worker), like exported results.
Atomic replacement needs no persistent lock that a killed worker could abandon.
"""

from __future__ import annotations

import gc
import json
import logging
import math
import tempfile
import wave
from dataclasses import asdict, replace
from pathlib import Path
from typing import TYPE_CHECKING, Any

from . import json_store
from .checkpoint import options_fingerprint
from .config import JobOptions
from .errors import TranscriptionError
from .hardware import RuntimeChoice
from .progress import emit_stage_progress
from .types import LanguageInfo, SegmentInfo, WordInfo
from .utils import sha256_file

if TYPE_CHECKING:
    from .transcribe import ProgressCallback, TranscriptionOutput

log = logging.getLogger(__name__)
FORMAT_VERSION = 1


def _number(value, lower: float, upper: float) -> bool:
    return type(value) in (int, float) and math.isfinite(value) and lower <= value <= upper


def _decode_window(raw, start: float, end: float) -> TranscriptionOutput:
    from .transcribe import TranscriptionOutput

    if not isinstance(raw, dict) or not isinstance(raw.get("segments"), list):
        raise ValueError("janela sem segmentos válidos")
    result = TranscriptionOutput(**raw)
    result.language = LanguageInfo(**raw["language"])
    if result.language.code is not None and type(result.language.code) is not str:
        raise ValueError("idioma inválido")
    if result.language.probability is not None and not _number(result.language.probability, 0, 1):
        raise ValueError("probabilidade de idioma inválida")
    result.runtime = RuntimeChoice(**raw["runtime"]) if raw.get("runtime") else None
    if result.runtime and (
        any(type(getattr(result.runtime, key)) is not str for key in ("device", "model", "compute_type", "engine"))
        or not isinstance(result.runtime.notes, list)
        or any(type(note) is not str for note in result.runtime.notes)
    ):
        raise ValueError("motor inválido")
    if type(result.text) is not str or type(result.engine_version) is not str:
        raise ValueError("metadados inválidos")
    if type(result.batch_size) is not int or not 0 <= result.batch_size <= 32:
        raise ValueError("lote inválido")
    for value in (result.duration, result.duration_after_vad):
        if value is not None and not _number(value, 0, end - start + 0.001):
            raise ValueError("duração inválida")
    result.segments = []
    previous_start = start
    for item in raw["segments"]:
        segment = SegmentInfo(**{**item, "words": [WordInfo(**word) for word in item["words"]]})
        if (
            type(segment.text) is not str or type(segment.id) is not int
            or not _number(segment.start, previous_start, end)
            or not _number(segment.end, segment.start, end)
            or segment.start == segment.end
        ):
            raise ValueError("trecho fora da janela ou inválido")
        previous_start = segment.start
        for word in segment.words:
            if (
                type(word.word) is not str
                or not _number(word.start, segment.start, segment.end)
                or not _number(word.end, word.start, segment.end)
            ):
                raise ValueError("palavra fora do trecho ou inválida")
        result.segments.append(segment)
    return result


def _load_windows(state_path: Path | None, identity: dict, count: int, duration: float):
    if state_path is None or not state_path.exists():
        return []
    try:
        saved = json.loads(state_path.read_text(encoding="utf-8"))
        if not isinstance(saved, dict):
            raise ValueError("raiz precisa ser objeto")
        if saved.get("identity") != identity or saved.get("format_version") != FORMAT_VERSION:
            log.warning("Checkpoint incremental de outro áudio, opções ou versão; refazendo janelas.")
            return []
        windows = saved["windows"]
        if not isinstance(windows, list) or len(windows) > count:
            raise ValueError("quantidade de janelas inválida")
        for index, raw in enumerate(windows):
            _decode_window(raw, index * identity["seconds"], min((index + 1) * identity["seconds"], duration))
        return windows
    except (ValueError, TypeError, KeyError) as exc:
        raise OSError(f"Checkpoint incremental ASR inválido: {state_path}. {exc}") from exc


def _offset_window(result: TranscriptionOutput, offset: float, duration: float) -> None:
    for segment in result.segments:
        if not _number(segment.start, 0, duration) or not _number(segment.end, segment.start, math.inf):
            raise TranscriptionError("A transcrição retornou tempos inválidos na janela ASR.")
        segment.end = min(segment.end, duration)
        if segment.start >= segment.end:
            raise TranscriptionError("A transcrição retornou um trecho sem duração na janela ASR.")
        absolute_start = min(round(segment.start + offset, 3), offset + duration)
        absolute_end = min(round(segment.end + offset, 3), offset + duration)
        for word in segment.words:
            if not _number(word.start, 0, math.inf) or not _number(word.end, word.start, math.inf):
                raise TranscriptionError("A transcrição retornou tempos de palavra inválidos.")
            word.start = min(max(round(word.start + offset, 3), absolute_start), absolute_end)
            word.end = min(max(round(word.end + offset, 3), absolute_start), absolute_end)
        segment.start = absolute_start
        segment.end = absolute_end
    result.duration = duration
    if result.duration_after_vad is not None:
        result.duration_after_vad = min(result.duration_after_vad, duration)


def transcribe_windows(
    wav_path: Path, options: JobOptions, state_path: Path | None,
    progress: ProgressCallback | None = None,
) -> TranscriptionOutput:
    from .transcribe import TranscriptionOutput, transcribe_audio

    if not 30 <= options.asr_chunk_seconds <= 300:
        raise ValueError("Janela ASR precisa estar entre 30 e 300 segundos")
    identity = {
        "wav_sha256": sha256_file(wav_path),
        "seconds": options.asr_chunk_seconds,
        "options": options_fingerprint(options),
        "models_dir": str(options.models_dir),
    }
    with (
        wave.open(str(wav_path), "rb") as audio,
        tempfile.TemporaryDirectory(prefix="lauda-asr-") as directory,
    ):
        rate, total = audio.getframerate(), audio.getnframes()
        duration = total / rate
        width = options.asr_chunk_seconds * rate
        count = (total + width - 1) // width
        windows = _load_windows(state_path, identity, count, duration)
        saved = {"format_version": FORMAT_VERSION, "identity": identity, "windows": windows}
        for index in range(count):
            if index < len(windows):
                if progress:
                    progress((index + 1) / count, f"janela {index + 1}/{count} recuperada")
                continue
            audio.setpos(index * width)
            chunk = Path(directory) / "chunk.wav"
            with wave.open(str(chunk), "wb") as output:
                output.setparams(audio.getparams())
                output.writeframes(audio.readframes(width))

            class _WindowProgress:
                def __init__(self, window_idx: int) -> None:
                    self.window_idx = window_idx

                def __call__(self, fraction: float, message: str) -> None:
                    self.emit_stage(fraction, message)

                def emit_stage(self, fraction: float, message: str, **meta: Any) -> None:
                    if not progress:
                        return
                    overall = (self.window_idx + min(1.0, max(0.0, fraction))) / count
                    offset_s = self.window_idx * options.asr_chunk_seconds
                    if meta.get("audio_pos") is not None:
                        meta["audio_pos"] = offset_s + float(meta["audio_pos"])
                    meta["audio_total"] = duration
                    emit_stage_progress(
                        progress,
                        overall,
                        f"janela {self.window_idx + 1}/{count}: {message}",
                        **meta,
                    )

            window_progress = _WindowProgress(index)

            result = transcribe_audio(
                chunk, replace(options, asr_chunk_seconds=0),
                media_duration=min(width, total - index * width) / rate,
                progress=window_progress,
            )
            _offset_window(result, index * options.asr_chunk_seconds, min(width, total - index * width) / rate)
            raw = asdict(result)
            _decode_window(raw, index * options.asr_chunk_seconds, min((index + 1) * options.asr_chunk_seconds, duration))
            windows.append(raw)
            if state_path is not None:
                state_path.parent.mkdir(parents=True, exist_ok=True)
                json_store._atomic(state_path, saved)
            gc.collect()
            if progress:
                status = "salva" if state_path is not None else "concluída"
                progress((index + 1) / count, f"janela {index + 1}/{count} {status}")

    merged = TranscriptionOutput(duration=duration)
    notes: list[str] = []
    runtimes = set()
    vad_durations = []
    for index, raw in enumerate(windows):
        window_result = _decode_window(raw, index * options.asr_chunk_seconds, min((index + 1) * options.asr_chunk_seconds, duration))
        for segment in window_result.segments:
            segment.id = len(merged.segments)
            merged.segments.append(segment)
        if window_result.segments and (
            merged.language.code is None
            or (window_result.language.probability or 0) > (merged.language.probability or 0)
        ):
            merged.language = window_result.language
        if window_result.runtime:
            merged.runtime = window_result.runtime
            notes.extend(window_result.runtime.notes)
            runtimes.add((merged.runtime.engine, merged.runtime.device, merged.runtime.model))
        merged.engine_version = window_result.engine_version
        merged.model_path = window_result.model_path
        merged.batch_size = window_result.batch_size
        vad_durations.append(window_result.duration_after_vad)
    if vad_durations and all(value is not None for value in vad_durations):
        merged.duration_after_vad = sum(value for value in vad_durations if value is not None)
    merged.text = " ".join(segment.text for segment in merged.segments).strip()
    if merged.runtime:
        notes.append(f"ASR em janelas independentes de {options.asr_chunk_seconds}s; contexto não atravessa janelas. Retomada por janela completa.")
        if len(runtimes) > 1:
            notes.append(f"ASR usou motores/dispositivos/modelos diferentes por janela: {sorted(runtimes)}. Dispositivo final corresponde à última janela.")
        merged.runtime = replace(merged.runtime, notes=list(dict.fromkeys(notes)))
    return merged
