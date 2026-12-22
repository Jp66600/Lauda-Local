"""Escala dinâmica de progresso por etapa e telemetria contínua de execução."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .config import JobOptions

ProgressFn = Callable[[str, float, str], None]

#: Ordem canônica de etapas para alocação proporcional de pesos.
_BASE_WEIGHTS: dict[str, float] = {
    "probe": 0.01,
    "extract": 0.08,
    "vad": 0.02,
    "asr": 0.68,
    "asr_review": 0.08,
    "align": 0.01,
    "diarize": 0.18,
    "visual": 0.04,
    "summarize": 0.10,
    "title": 0.03,
    "translation": 0.12,
    "render": 0.03,
    "video": 0.22,
}


def format_clock(seconds: float | None) -> str:
    """Formata segundos em mm:ss ou hh:mm:ss para exibição limpa."""
    if seconds is None or seconds < 0:
        return "00:00"
    total = round(seconds)
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    if hours > 0:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


def emit_stage_progress(
    progress: Any,
    fraction: float,
    message: str,
    *,
    substage: str | None = None,
    indeterminate: bool | None = None,
    audio_pos: float | None = None,
    audio_total: float | None = None,
    speed_x: float | None = None,
    engine_label: str | None = None,
) -> None:
    """Envia progresso de subetapa mantendo compatibilidade com callbacks (frac, msg)."""
    if progress is None:
        return
    meta: dict[str, Any] = {}
    if substage is not None:
        meta["substage"] = substage
    if indeterminate is not None:
        meta["indeterminate"] = indeterminate
    if audio_pos is not None:
        meta["audio_pos"] = round(max(0.0, float(audio_pos)), 2)
    if audio_total is not None and audio_total > 0:
        meta["audio_total"] = round(float(audio_total), 2)
    if speed_x is not None and speed_x > 0:
        meta["speed_x"] = round(float(speed_x), 2)
    if engine_label:
        meta["engine_label"] = engine_label
    if hasattr(progress, "emit_stage"):
        progress.emit_stage(fraction, message, **meta)
    else:
        progress(fraction, message)


@contextmanager
def stage_heartbeat(
    progress: Any,
    fraction: float,
    message_fn: Callable[[float], str],
    *,
    interval: float = 3.0,
    substage: str | None = None,
    indeterminate: bool = True,
    engine_label: str | None = None,
    audio_pos: float | None = None,
    audio_total: float | None = None,
) -> Iterator[None]:
    """Emite batimentos periódicos enquanto uma chamada nativa não produz eventos."""
    if progress is None or interval <= 0:
        yield
        return
    stop = threading.Event()
    started = time.monotonic()

    def beat() -> None:
        while not stop.wait(interval):
            elapsed = max(1.0, time.monotonic() - started)
            emit_stage_progress(
                progress,
                fraction,
                message_fn(elapsed),
                substage=substage,
                indeterminate=indeterminate,
                engine_label=engine_label,
                audio_pos=audio_pos,
                audio_total=audio_total,
            )

    thread = threading.Thread(target=beat, daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join(timeout=1.0)


class StageScale:
    """Mapeia frações locais 0..1 de cada etapa ativa para 0..1 global sem saltos."""

    def __init__(self, ranges: dict[str, tuple[float, float]]) -> None:
        self._ranges = dict(ranges)
        self._last = 0.0
        self._lock = threading.Lock()

    @classmethod
    def for_job(
        cls,
        options: JobOptions,
        *,
        has_audio: bool = True,
        has_video: bool = False,
        saved_wav: bool = False,
        done_stages: set[str] | None = None,
    ) -> StageScale:
        done = done_stages or set()
        if options.retry_video:
            return cls._normalize({"video": 0.95, "render": 0.05}, start=0.0)
        if options.retry_outputs:
            return cls._normalize({"render": 1.0}, start=0.0)
        if options.postprocess_from:
            post_weights: dict[str, float] = {}
            if options.summarize:
                post_weights["summarize"] = 0.70
            if options.auto_title or options.ai_file_naming:
                post_weights["title"] = 0.25
            post_weights["render"] = 0.05
            return cls._normalize(post_weights, start=0.0)

        plan = options.output_plan or []
        wants_video = has_video and any(entry.get("content") == "video" for entry in plan)
        weights: dict[str, float] = {}
        if has_audio and not saved_wav and "extract" not in done:
            weights["extract"] = _BASE_WEIGHTS["extract"]
        if has_audio and "vad" not in done:
            weights["vad"] = _BASE_WEIGHTS["vad"]
        if has_audio and "asr" not in done:
            weights["asr"] = 0.60 if options.asr_second_pass else _BASE_WEIGHTS["asr"]
            if options.asr_second_pass:
                weights["asr_review"] = _BASE_WEIGHTS["asr_review"]
        if has_audio and "align" not in done:
            weights["align"] = _BASE_WEIGHTS["align"]
        if options.diarize and has_audio and "diarize" not in done:
            weights["diarize"] = _BASE_WEIGHTS["diarize"]
        if options.visual:
            weights["visual"] = _BASE_WEIGHTS["visual"]
        if options.summarize:
            weights["summarize"] = _BASE_WEIGHTS["summarize"]
        if options.auto_title or options.ai_file_naming:
            weights["title"] = _BASE_WEIGHTS["title"]
        if options.subtitle_translation is not None:
            weights["translation"] = _BASE_WEIGHTS["translation"]
        weights["render"] = _BASE_WEIGHTS["render"]
        if wants_video:
            weights["video"] = _BASE_WEIGHTS["video"]

        scale = cls._normalize(weights, start=0.01)
        scale._ranges["probe"] = (0.0, 0.01)
        return scale

    @classmethod
    def _normalize(cls, weights: dict[str, float], *, start: float = 0.0) -> StageScale:
        total = sum(max(0.0, v) for v in weights.values()) or 1.0
        span = max(0.0, 1.0 - start)
        cursor = start
        ranges: dict[str, tuple[float, float]] = {}
        for name, weight in weights.items():
            width = span * (max(0.0, weight) / total)
            ranges[name] = (cursor, cursor + width)
            cursor += width
        if weights:
            last_name = next(reversed(weights))
            ranges[last_name] = (ranges[last_name][0], 1.0)
        return cls(ranges)

    def span(self, stage: str) -> tuple[float, float]:
        if stage in self._ranges:
            return self._ranges[stage]
        return (self._last, min(1.0, self._last + 0.01))

    def map_fraction(self, stage: str, stage_fraction: float) -> float:
        clamped = min(1.0, max(0.0, float(stage_fraction)))
        low, high = self.span(stage)
        mapped = low + (high - low) * clamped
        with self._lock:
            if mapped > self._last:
                self._last = min(1.0, mapped)
            return round(self._last, 4)


class StageProgressAdapter:
    """Adapter de 2 argumentos `(fraction, message)` que repassa metadados ao pipeline."""

    def __init__(
        self,
        scale: StageScale,
        stage: str,
        emit_fn: Callable[..., None],
        *,
        pipeline_stage: str | None = None,
    ) -> None:
        self.scale = scale
        self.stage = stage
        self.pipeline_stage = pipeline_stage or stage
        self.emit_fn = emit_fn

    def __call__(self, fraction: float, message: str) -> None:
        self.emit_stage(fraction, message)

    def emit_stage(self, fraction: float, message: str, **meta: Any) -> None:
        global_frac = self.scale.map_fraction(self.stage, fraction)
        self.emit_fn(self.pipeline_stage, global_frac, message, **meta)

    def report_stage(self, stage: str, fraction: float, message: str, **meta: Any) -> None:
        mapped_stage = stage if stage in self.scale._ranges else self.stage
        global_frac = self.scale.map_fraction(mapped_stage, fraction)
        self.emit_fn(stage, global_frac, message, **meta)


class ProgressReporter:
    """Encapsula `ProgressFn(stage, frac, msg)` e emissão rica opcional para IPC."""

    def __init__(
        self,
        callback: ProgressFn | None = None,
        on_event: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self._callback = callback
        self._on_event = on_event

    def __call__(self, stage: str, fraction: float, message: str) -> None:
        self.emit(stage, fraction, message)

    def emit(self, stage: str, fraction: float, message: str, **meta: Any) -> None:
        clamped = min(1.0, max(0.0, float(fraction)))
        if self._on_event is not None:
            payload: dict[str, Any] = {
                "t": "progress",
                "stage": stage,
                "fraction": clamped,
                "message": message,
            }
            for key, value in meta.items():
                if value is not None:
                    payload[key] = value
            self._on_event(payload)
        if self._callback is not None:
            if hasattr(self._callback, "emit_dict") and meta:
                self._callback.emit_dict(stage, clamped, message, **meta)
            else:
                self._callback(stage, clamped, message)
