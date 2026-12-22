"""Serialização do resultado para .data.json (machine-readable)."""

from __future__ import annotations

import dataclasses
import json
from dataclasses import asdict
from pathlib import Path
from typing import Any

from .subtitle_preferences import normalize_subtitle_preferences
from .types import (
    AudioDiagnostics,
    AudioStreamInfo,
    ChapterInfo,
    DiarizationInfo,
    JobResult,
    LanguageInfo,
    ProbeResult,
    ProcessingInfo,
    SegmentInfo,
    SourceInfo,
    SpeakerStat,
    StageTiming,
    SubtitleStreamInfo,
    SummaryInfo,
    TextStats,
    VideoStreamInfo,
    VisualInfo,
    WordInfo,
)

#: Versão do schema. Suba quando remover/renomear campos.
SCHEMA_VERSION = 1


def to_json_dict(result: JobResult) -> dict[str, Any]:
    """Estrutura estável do JSON (ordem das chaves fixa)."""
    from . import translate

    return {
        "schema_version": SCHEMA_VERSION,
        "source": asdict(result.source),
        "probe": asdict(result.probe),
        "processing": asdict(result.processing),
        "language": asdict(result.language),
        "speakers": [asdict(speaker) for speaker in result.diarization.speakers],
        "diarization": {
            "voice_matches": result.diarization.voice_matches,
            "available": result.diarization.available,
            "backend": result.diarization.backend,
            "speaker_count": result.diarization.speaker_count,
            "reason": result.diarization.reason,
            "expected_speakers": result.diarization.expected_speakers,
            "expected_min_speakers": result.diarization.expected_min_speakers,
            "expected_max_speakers": result.diarization.expected_max_speakers,
            "detected_speakers": result.diarization.detected_speakers,
            "applied_speakers": result.diarization.applied_speakers,
            "forced_speakers": result.diarization.forced_speakers,
            "divergence_detected": result.diarization.divergence_detected,
            "divergence_reason": result.diarization.divergence_reason,
        },
        "text": result.text,
        "asr_reviews": list(result.asr_reviews),
        **({"subtitle_edit_version": result.subtitle_edit_version} if result.subtitle_edit_version else {}),
        "segments": [
            {
                "id": segment.id,
                "start": segment.start,
                "end": segment.end,
                "speaker": segment.speaker,
                "text": segment.text,
                "words": [asdict(word) for word in segment.words],
                "avg_logprob": segment.avg_logprob,
                "no_speech_prob": segment.no_speech_prob,
                "compression_ratio": segment.compression_ratio,
                "temperature": segment.temperature,
                **({"subtitle_preferences": segment.subtitle_preferences} if segment.subtitle_preferences else {}),
                **({"subtitle_locked": True} if segment.subtitle_locked else {}),
                **({"style_override": segment.style_override} if segment.style_override else {}),
            }
            for segment in result.segments
        ],
        "stats": asdict(result.stats),
        "coverage": asdict(result.coverage),
        "summary": asdict(result.summary),
        "visual": asdict(result.visual),
        "diagnostics": asdict(result.diagnostics),
        "partial_failures": list(result.partial_failures),
        "outputs": dict(result.outputs),
        "deliveries": [dict(item) for item in result.deliveries],
        "subject": result.subject,
        "file_stem": result.file_stem,
        **({"project": result.project} if result.project is not None else {}),
        **({"project_mentions": list(result.project_mentions)} if result.project_mentions else {}),
        **({"translations": translate.to_json(result)} if result.translations else {}),
    }


def write_json(path: Path, result: JobResult) -> Path:
    from .json_store import _atomic

    path.parent.mkdir(parents=True, exist_ok=True)
    # Cancellation during a repeat must leave the previous exported result readable.
    _atomic(path, to_json_dict(result))
    return path


# --------------------------------------------------------------------------- #
# Leitura de volta (usada pelos pontos de retomada e pelo processo filho)
# --------------------------------------------------------------------------- #
def _expect_dict(value: Any, name: str) -> dict[str, Any]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError(f"Resultado JSON inválido: {name} deve ser objeto.")
    return value


def _expect_list(value: Any, name: str) -> list[Any]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError(f"Resultado JSON inválido: {name} deve ser lista.")
    return value


def _build(cls, data: Any):
    """Reconstrói uma dataclass a partir do dicionário, ignorando campos extras."""
    if data is None:
        return None
    if not isinstance(data, dict):
        raise ValueError(f"Resultado JSON inválido ({cls.__name__}): esperado objeto.")
    fields = {f.name for f in dataclasses.fields(cls)}
    try:
        return cls(**{k: v for k, v in data.items() if k in fields})
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Resultado JSON inválido ({cls.__name__}): {exc}") from exc


def _opt_non_neg_int(data: dict[str, Any], key: str) -> int | None:
    value = data.get(key)
    if value is None:
        return None
    if type(value) is not int or value < 0:
        raise ValueError(f"Resultado JSON inválido: diarization.{key} deve ser inteiro não negativo.")
    return value


def _opt_str(data: dict[str, Any], key: str) -> str | None:
    value = data.get(key)
    if value is None:
        return None
    if type(value) is not str:
        raise ValueError(f"Resultado JSON inválido: diarization.{key} deve ser string.")
    return value


def _opt_bool(data: dict[str, Any], key: str) -> bool:
    value = data.get(key)
    if value is None:
        return False
    if type(value) is not bool:
        raise ValueError(f"Resultado JSON inválido: diarization.{key} deve ser booleano.")
    return value


def from_json_dict(payload: dict[str, Any]) -> JobResult:
    """Refaz o JobResult a partir do dicionário gerado por `to_json_dict`.

    A ida e volta precisa ser fiel: é ela que permite retomar um trabalho
    interrompido sem refazer a transcrição.
    """
    if not isinstance(payload, dict):
        raise ValueError("Resultado JSON inválido: esperado objeto.")
    version = payload.get("schema_version", SCHEMA_VERSION)
    if type(version) is not int or version != SCHEMA_VERSION:
        raise ValueError("Versão do resultado JSON desconhecida")

    probe_data = _expect_dict(payload.get("probe"), "probe")
    probe_tags = _expect_dict(probe_data.get("tags"), "probe.tags")
    probe_raw = _expect_dict(probe_data.get("raw"), "probe.raw")
    nb_streams = probe_data.get("nb_streams", 0)
    if type(nb_streams) is not int or nb_streams < 0:
        raise ValueError("Resultado JSON inválido: probe.nb_streams deve ser inteiro não negativo.")
    probe = ProbeResult(
        format_name=probe_data.get("format_name"),
        format_long_name=probe_data.get("format_long_name"),
        duration=probe_data.get("duration"),
        bit_rate=probe_data.get("bit_rate"),
        nb_streams=nb_streams,
        tags=probe_tags,
        video=[_build(VideoStreamInfo, item) for item in _expect_list(probe_data.get("video"), "probe.video")],
        audio=[_build(AudioStreamInfo, item) for item in _expect_list(probe_data.get("audio"), "probe.audio")],
        subtitles=[_build(SubtitleStreamInfo, item) for item in _expect_list(probe_data.get("subtitles"), "probe.subtitles")],
        chapters=[_build(ChapterInfo, item) for item in _expect_list(probe_data.get("chapters"), "probe.chapters")],
        raw=probe_raw,
    )

    segments: list[SegmentInfo] = []
    for item in _expect_list(payload.get("segments"), "segments"):
        if not isinstance(item, dict):
            raise ValueError("Resultado JSON inválido: segmento deve ser objeto.")
        segment = _build(SegmentInfo, item)
        segment.subtitle_preferences = normalize_subtitle_preferences(segment.subtitle_preferences)
        segment.words = [_build(WordInfo, word) for word in _expect_list(item.get("words"), "segment.words")]
        segments.append(segment)

    diarization_data = _expect_dict(payload.get("diarization"), "diarization")
    diarization = DiarizationInfo(
        voice_matches=_expect_list(diarization_data.get("voice_matches"), "voice_matches"),
        available=bool(diarization_data.get("available")),
        backend=_opt_str(diarization_data, "backend"),
        speakers=[_build(SpeakerStat, item) for item in _expect_list(payload.get("speakers"), "speakers")],
        speaker_count=_opt_non_neg_int(diarization_data, "speaker_count"),
        reason=_opt_str(diarization_data, "reason"),
        expected_speakers=_opt_non_neg_int(diarization_data, "expected_speakers"),
        expected_min_speakers=_opt_non_neg_int(diarization_data, "expected_min_speakers"),
        expected_max_speakers=_opt_non_neg_int(diarization_data, "expected_max_speakers"),
        detected_speakers=_opt_non_neg_int(diarization_data, "detected_speakers"),
        applied_speakers=_opt_non_neg_int(diarization_data, "applied_speakers"),
        forced_speakers=_opt_bool(diarization_data, "forced_speakers"),
        divergence_detected=_opt_bool(diarization_data, "divergence_detected"),
        divergence_reason=_opt_str(diarization_data, "divergence_reason"),
    )

    stats = _build(TextStats, _expect_dict(payload.get("stats"), "stats"))
    top_words_raw = _expect_list(stats.top_words, "stats.top_words")
    top_words: list[tuple[str, int]] = []
    for entry in top_words_raw:
        if not isinstance(entry, (list, tuple)) or len(entry) != 2 or type(entry[0]) is not str or type(entry[1]) is not int:
            raise ValueError("Resultado JSON inválido: stats.top_words deve conter pares [texto, inteiro].")
        top_words.append((entry[0], entry[1]))
    stats.top_words = top_words

    processing_data = _expect_dict(payload.get("processing"), "processing")
    processing = _build(ProcessingInfo, processing_data)
    processing.stages = [_build(StageTiming, item) for item in _expect_list(processing.stages, "processing.stages")]

    text = payload.get("text", "")
    if type(text) is not str:
        raise ValueError("Resultado JSON inválido: text deve ser string.")
    partial_failures = _expect_list(payload.get("partial_failures"), "partial_failures")
    if any(type(entry) is not str for entry in partial_failures):
        raise ValueError("Resultado JSON inválido: partial_failures deve conter strings.")
    outputs = _expect_dict(payload.get("outputs"), "outputs")
    if any(type(k) is not str or type(v) is not str for k, v in outputs.items()):
        raise ValueError("Resultado JSON inválido: outputs deve mapear strings.")
    deliveries = _expect_list(payload.get("deliveries"), "deliveries")
    for item in deliveries:
        if (
            not isinstance(item, dict)
            or type(item.get("id")) is not str
            or item.get("status") not in ("done", "failed", "skipped", "pending", "cancelled")
            or any(type(v) is not str for v in item.values())
        ):
            raise ValueError("Resultado JSON inválido: deliveries.")

    subject = payload.get("subject", "")
    if type(subject) is not str:
        raise ValueError("Resultado JSON inválido: subject deve ser string.")
    file_stem = payload.get("file_stem", "")
    if type(file_stem) is not str:
        raise ValueError("Resultado JSON inválido: file_stem deve ser string.")

    raw_project = payload.get("project")
    if raw_project is not None:
        from .projects import validate_snapshot as validate_project_snapshot

        project = validate_project_snapshot(raw_project)
    else:
        project = None

    raw_mentions = _expect_list(payload.get("project_mentions"), "project_mentions")
    project_mentions: list[dict[str, Any]] = []
    for entry in raw_mentions:
        count = entry.get("count") if isinstance(entry, dict) else None
        if (
            not isinstance(entry, dict)
            or type(entry.get("keyword")) is not str
            or type(count) is not int
            or count < 0
            or not isinstance(entry.get("timestamps", []), list)
            or not isinstance(entry.get("occurrences", []), list)
        ):
            raise ValueError("Resultado JSON inválido: project_mentions.")
        project_mentions.append(dict(entry))

    from . import translate

    return JobResult(
        source=_build(SourceInfo, _expect_dict(payload.get("source"), "source")),
        probe=probe,
        processing=processing,
        language=_build(LanguageInfo, _expect_dict(payload.get("language"), "language")),
        diagnostics=_build(AudioDiagnostics, _expect_dict(payload.get("diagnostics"), "diagnostics")),
        text=text,
        segments=segments,
        diarization=diarization,
        stats=stats,
        summary=_build(SummaryInfo, _expect_dict(payload.get("summary"), "summary")),
        visual=_build(VisualInfo, _expect_dict(payload.get("visual"), "visual")),
        partial_failures=list(partial_failures),
        outputs=dict(outputs),
        asr_reviews=_expect_list(payload.get("asr_reviews"), "asr_reviews"),
        subtitle_edit_version=payload.get("subtitle_edit_version"),
        deliveries=[dict(item) for item in deliveries],
        subject=subject,
        file_stem=file_stem,
        project=project,
        project_mentions=project_mentions,
        translations=translate.from_json(payload.get("translations")),
    )


def read_json(path: Path) -> JobResult:
    """Lê um .data.json (ou um ponto de retomada) de volta para JobResult."""
    return from_json_dict(json.loads(Path(path).read_text(encoding="utf-8")))
