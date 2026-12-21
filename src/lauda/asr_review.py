"""Segunda hipótese seletiva; nunca substitui automaticamente a transcrição."""

from __future__ import annotations

import gc
import math
import tempfile
import wave
from dataclasses import asdict, replace
from pathlib import Path
from typing import Any

from .config import JobOptions
from .hardware import detect_hardware, select_runtime
from .transcribe import ProgressCallback, _load_model, _run_transcription
from .types import LanguageInfo, SegmentInfo


def review_reasons(segment: SegmentInfo, options: JobOptions) -> list[str]:
    reasons = []
    for name, threshold, lower in (
        ("avg_logprob", options.asr_review_logprob, True),
        ("no_speech_prob", options.asr_review_no_speech, False),
        ("compression_ratio", options.asr_review_compression, False),
    ):
        value = getattr(segment, name)
        if value is not None and math.isfinite(value) and (
            value < threshold if lower else value > threshold
        ):
            reasons.append(name)
    return reasons


def review_segments(
    wav_path: Path, segments: list[SegmentInfo], options: JobOptions,
    language: LanguageInfo, *, progress: ProgressCallback | None = None,
) -> list[dict]:
    if not options.asr_second_pass:
        return []
    selected = [(index, seg, review_reasons(seg, options)) for index, seg in enumerate(segments)]
    selected = [entry for entry in selected if entry[2]]
    if not selected:
        return []
    records: list[dict[str, Any]] = [{
        "segment_index": index, "segment_id": segment.id, "start": segment.start, "end": segment.end,
        "reasons": reasons, "pass1": asdict(segment), "pass2": None, "delta_avg_logprob": None,
        "status": "pending", "automatically_applied": False,
        "comparison_note": "Pontuações entre estratégias/modelos não comprovam acerto; confira o áudio.",
    } for index, segment, reasons in selected]
    model = None
    try:
        # Only external glossary/context is reused. Previous hypotheses never enter the prompt.
        review_options = replace(
            options, model=options.asr_review_model or options.model,
            language=language.code or options.language, batch_size=0, asr_second_pass=False,
            condition_on_previous_text=False, asr_chunk_seconds=0,
            beam_size=min(20, max(10, options.beam_size + 5)),
            temperature=0.2 if options.temperature != 0.2 else 0.4,
            vad=False,
        )
        if progress:
            progress(0, f"segunda passada: carregando modelo para {len(records)} trecho(s)")
        choice = select_runtime(
            requested_device="cpu" if review_options.effective_device == "vulkan" else review_options.effective_device,
            requested_compute_type=review_options.compute_type,
            requested_model=review_options.model, hardware=detect_hardware(),
            limits=review_options.limits,
        )
        # Review uses Whisper scores even when pass 1 used ONNX (which lacks them).
        if choice.engine == "onnx":
            from .hardware import cpu_fallback

            choice = cpu_fallback(choice, "Segunda passada com métricas Whisper.", options.limits)
        model = _load_model(choice, review_options, offline_only=True)
        with wave.open(str(wav_path), "rb") as audio, tempfile.TemporaryDirectory(prefix="lauda-review-") as directory:
            rate, total = audio.getframerate(), audio.getnframes()
            for pos, record in enumerate(records):
                try:
                    start, end = record["start"], record["end"]
                    if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end <= total / rate + 0.001):
                        raise ValueError("Intervalo inválido para segunda passada")
                    first, last = int(start * rate), min(total, math.ceil(end * rate))
                    audio.setpos(first)
                    clip = Path(directory) / "review.wav"
                    with wave.open(str(clip), "wb") as output:
                        output.setparams(audio.getparams())
                        output.writeframes(audio.readframes(last - first))
                    offset = first / rate
                    duration = (last - first) / rate

                    def review_progress(fraction: float, message: str, p: int = pos) -> None:
                        if progress:
                            progress((p + fraction) / len(records), f"segunda passada {p + 1}/{len(records)}: {message}")

                    hypothesis = _run_transcription(
                        model, choice, clip, review_options, media_duration=duration,
                        progress=review_progress,
                    )
                    from .incremental_asr import _offset_window

                    _offset_window(hypothesis, offset, duration)
                    scores = [(seg.avg_logprob, seg.end - seg.start) for seg in hypothesis.segments if seg.avg_logprob is not None]
                    weight = sum(width for _, width in scores)
                    score = sum(value * width for value, width in scores) / weight if weight else None
                    first_score = record["pass1"]["avg_logprob"]
                    record.update(
                        status="review" if hypothesis.segments else "empty",
                        pass2={"text": hypothesis.text, "segments": [asdict(seg) for seg in hypothesis.segments],
                               "runtime": asdict(choice), "avg_logprob": score,
                               "beam_size": review_options.beam_size, "temperature": review_options.temperature,
                               "vad": review_options.vad, "initial_prompt": review_options.initial_prompt},
                        delta_avg_logprob=score - first_score if score is not None and first_score is not None else None,
                    )
                except Exception as exc:
                    record.update(status="error", error=str(exc)[:500])
                if progress:
                    progress((pos + 1) / len(records), f"segunda passada {pos + 1}/{len(records)} concluída; original preservado")
    except Exception as exc:
        for record in records:
            if record["status"] == "pending":
                record.update(status="error", error=str(exc)[:500])
    finally:
        del model
        gc.collect()
    return records
