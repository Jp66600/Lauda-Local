"""Explicit voice learning from reviewed result segments or a short sample."""
from __future__ import annotations

import hashlib
import math
import tempfile
from contextlib import nullcontext
from itertools import pairwise
from pathlib import Path

from . import json_store, voice_profiles
from .config import JobOptions
from .diarize import encode_segments
from .extract import wav_duration_seconds
from .ffmpeg_tools import resolve_tools, run
from .serialize import from_json_dict
from .types import SegmentInfo


def _source(raw: object) -> Path:
    if type(raw) is not str or not raw.strip() or "\0" in raw:
        raise ValueError("Mídia original não encontrada")
    path = Path(raw)
    if not path.is_absolute() or path.is_symlink() or not path.is_file():
        raise ValueError("Mídia original não encontrada ou link não permitido")
    return path


def run_voice_task(payload: dict) -> dict:
    operation = payload.get("operation")
    allowed = {
        "save-person": {"operation", "id", "name", "subtitle_preferences"},
        "save-preset": {"operation", "id", "name", "person_ids"},
        "delete-person": {"operation", "id"}, "delete-preset": {"operation", "id"},
        "learn-result": {"operation", "id", "data_path", "expected_segments", "confirmed"},
        "learn-sample": {"operation", "id", "source_path", "confirmed"},
    }
    if not isinstance(operation, str) or operation not in allowed or set(payload) - allowed[operation]:
        raise ValueError("Operação/payload de voz inválido")
    if operation not in ("learn-result", "learn-sample"):
        return {"ok": True, "library": voice_profiles.change(operation, payload), "message": "Banco de voz atualizado; itens na fila preservados."}
    if payload.get("confirmed") is not True:
        raise ValueError("Confirme que ouviu e revisou uma única voz limpa")
    if not any(p["id"] == payload.get("id") for p in voice_profiles.load()["people"]):
        raise ValueError("Pessoa não encontrada")
    data_path = None
    observed_cps = None
    stamp = None
    if operation == "learn-result":
        data_path = _source(payload.get("data_path"))
        if not data_path.name.lower().endswith(".data.json"):
            raise ValueError("Selecione um resultado .data.json")
        with json_store.locked(data_path):
            result = from_json_dict(json_store._read(data_path, None))
            stamp = hashlib.sha256(data_path.read_bytes()).digest()
        expected = payload.get("expected_segments")
        if not isinstance(expected, list) or not 1 <= len(expected) <= 20:
            raise ValueError("Selecione de 1 a 20 trechos revisados, até 60 segundos")
        spans, speakers, indices = [], set(), set()
        for entry in expected:
            if not isinstance(entry, dict) or set(entry) != {"index", "start", "end", "text", "speaker"}:
                raise ValueError("Trecho revisado inválido")
            index = entry["index"]
            if any(type(entry[key]) not in (int, float) or not math.isfinite(entry[key]) for key in ("start", "end")) or type(entry["text"]) is not str or type(entry["speaker"]) is not str:
                raise ValueError("Campos de trecho inválidos")
            if type(index) is not int or not 0 <= index < len(result.segments) or index in indices:
                raise ValueError("Índice de trecho inválido ou repetido")
            segment = result.segments[index]
            if any(entry[key] != getattr(segment, key) for key in ("start", "end", "text", "speaker")):
                raise ValueError("A transcrição mudou. Reabra antes de associar a voz")
            spans.append((segment.start, segment.end))
            speakers.add(segment.speaker)
            indices.add(index)
        if len(speakers) != 1 or not next(iter(speakers)):
            raise ValueError("Selecione trechos de um único falante identificado")
        duration = sum(end - start for start, end in spans)
        characters = sum(len("".join(result.segments[index].text.split())) for index in indices)
        if duration > 0 and .5 <= characters / duration <= 100:
            observed_cps = characters / duration
        source = None
        for candidate in (result.outputs.get("original"), result.source.path):
            try:
                source = _source(candidate)
                break
            except ValueError:
                continue
        if source is None:
            raise ValueError("Mídia original ausente; aprendizado não altera o perfil")
    else:
        source = _source(payload.get("source_path"))
        spans = [(0.0, 30.0)]
    if any(not all(type(v) in (int, float) and math.isfinite(v) for v in span) or span[0] < 0 or not 0.6 <= span[1] - span[0] <= 30 for span in spans) or sum(end-start for start, end in spans) > 60:
        raise ValueError("Use trechos limpos de 0,6 a 30 segundos, total máximo de 60 segundos")
    # Overlap would count the same acoustic evidence twice.
    ordered = sorted(spans)
    if any(right[0] < left[1] for left, right in pairwise(ordered)):
        raise ValueError("Os trechos selecionados se sobrepõem")
    vectors = []
    with tempfile.TemporaryDirectory(prefix="lauda-voice-") as folder:
        for index, (start, end) in enumerate(spans):
            wav = Path(folder) / f"clip-{index}.wav"
            tools = resolve_tools()
            proc = run([tools.ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-ss", str(start), "-i", str(source), "-t", str(end-start), "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000", "-acodec", "pcm_s16le", str(wav)], timeout=60)
            duration = wav_duration_seconds(wav) or 0
            if proc.returncode or duration < 0.6:
                raise ValueError("A amostra não contém áudio suficiente")
            options = JobOptions(input_path=source, output_dir=Path(folder), processing_profile="cpu_only", cpu_threads=2)
            matrix, kept = encode_segments(wav, options, [SegmentInfo(id=0, start=0, end=duration, text="revisado")])
            if not kept:
                raise ValueError("Amostra sem voz suficiente")
            vectors.extend(matrix.tolist())
    embedding = voice_profiles.normalize([sum(vector[i] for vector in vectors) for i in range(voice_profiles.DIMENSION)])
    with json_store.locked(data_path) if data_path is not None else nullcontext():
        if data_path is not None and hashlib.sha256(data_path.read_bytes()).digest() != stamp:
            raise ValueError("A transcrição mudou durante o aprendizado; tente novamente")
        library = voice_profiles.change("learn", {"id": payload["id"], "confirmed": True, "embedding": embedding, "observed_cps": observed_cps})
    return {"ok": True, "library": library, "message": "Voz associada ao perfil; vetor e referência de ritmo revisada guardados quando disponíveis. Itens já na fila não mudam."}
