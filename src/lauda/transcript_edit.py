"""Edição atômica de falas/falantes em .data.json e regeneração das saídas."""

from __future__ import annotations

import hashlib
import math
from dataclasses import replace
from pathlib import Path
from typing import Any

from . import archive, json_store
from . import outputs as output_plan
from .cues import DEFAULT_DENSITY
from .diarize import speaker_stats
from .report import render_plain_transcript, render_report
from .serialize import from_json_dict, to_json_dict
from .subtitle_preferences import normalize_subtitle_preferences
from .subtitles import render_srt, render_vtt
from .textstats import compute_stats
from .types import SegmentInfo
from .video_subtitle import normalize_cue_style

_MAX_SPEAKER_CHARS = 128
_MAX_SEGMENT_TEXT_CHARS = 32768
_VALID_DENSITIES = ("curta", "equilibrada", "longa")


def _normalize_speaker(value: Any, label: str) -> str | None:
    if value is None:
        return None
    if type(value) is not str:
        raise ValueError(f"{label} deve ser texto ou nulo.")
    if "\0" in value or "\r" in value or "\n" in value:
        raise ValueError(f"{label} contém caracteres inválidos.")
    if len(value) > _MAX_SPEAKER_CHARS:
        raise ValueError(f"{label} excede {_MAX_SPEAKER_CHARS} caracteres.")
    cleaned = value.strip()
    return cleaned or None


def _normalize_text(value: Any, label: str) -> str:
    if type(value) is not str:
        raise ValueError(f"{label} deve ser texto.")
    if "\0" in value:
        raise ValueError(f"{label} contém caracteres inválidos.")
    if len(value) > _MAX_SEGMENT_TEXT_CHARS:
        raise ValueError(f"{label} excede {_MAX_SEGMENT_TEXT_CHARS} caracteres.")
    return value.strip()


def _parse_speaker_renames(raw: Any) -> dict[str, str | None]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise ValueError("speaker_renames deve ser um objeto.")
    if len(raw) > 512:
        raise ValueError("speaker_renames excede o limite de entradas.")
    renames: dict[str, str | None] = {}
    for old_key, new_val in raw.items():
        if type(old_key) is not str or not old_key.strip():
            raise ValueError("Chave inválida em speaker_renames.")
        if "\0" in old_key or "\r" in old_key or "\n" in old_key or len(old_key) > _MAX_SPEAKER_CHARS:
            raise ValueError("Nome de falante original inválido em speaker_renames.")
        renames[old_key] = _normalize_speaker(new_val, f"speaker_renames[{old_key}]")
    return renames


def _parse_edits(raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("edits deve ser uma lista.")
    parsed: list[dict[str, Any]] = []
    for pos, entry in enumerate(raw):
        if not isinstance(entry, dict):
            raise ValueError(f"edits[{pos}] deve ser um objeto.")
        idx = entry.get("index")
        if type(idx) is not int or idx < 0:
            raise ValueError(f"edits[{pos}].index deve ser inteiro não negativo.")
        has_text = "text" in entry
        has_speaker = "speaker" in entry
        if not has_text and not has_speaker:
            raise ValueError(f"edits[{pos}] precisa alterar text ou speaker.")
        item: dict[str, Any] = {"index": idx}
        if "id" in entry and entry["id"] is not None:
            if type(entry["id"]) is not int or entry["id"] < 0:
                raise ValueError(f"edits[{pos}].id inválido.")
            item["id"] = entry["id"]
        if has_text:
            item["text"] = _normalize_text(entry["text"], f"edits[{pos}].text")
        if has_speaker:
            item["speaker"] = _normalize_speaker(entry["speaker"], f"edits[{pos}].speaker")
        parsed.append(item)
    return parsed


def _replace_subtitles(raw: Any, segments: list[SegmentInfo], duration: float | None) -> list[SegmentInfo]:
    if not isinstance(raw, list) or len(raw) > 50_000:
        raise ValueError("Lista de legendas inválida.")
    previous_end = 0.0
    used_ids: set[int] = set()
    originals = {item.id: item for item in segments}
    updated: list[SegmentInfo] = []
    for cue in raw:
        if not isinstance(cue, dict) or set(cue) - {"id", "start", "end", "text", "speaker", "style_override", "subtitle_preferences"}:
            raise ValueError("Legenda inválida.")
        cue_id, raw_start, raw_end = cue.get("id"), cue.get("start"), cue.get("end")
        if type(cue_id) is not int or cue_id < 0 or cue_id in used_ids:
            raise ValueError("ID de legenda inválido ou repetido.")
        if raw_start is None or raw_end is None or type(raw_start) not in (int, float) or type(raw_end) not in (int, float):
            raise ValueError("Tempos de legenda inválidos.")
        start, end = float(raw_start), float(raw_end)
        if not math.isfinite(start) or not math.isfinite(end):
            raise ValueError("Tempos de legenda inválidos.")
        if start < previous_end or end - start < 0.019999 or (duration and end > duration + 0.001):
            raise ValueError("Tempos fora do vídeo, sobrepostos ou menores que 20 ms.")
        text = _normalize_text(cue.get("text"), "Legenda")
        if not text:
            raise ValueError("Preencha o texto de todas as legendas antes de salvar.")
        speaker = _normalize_speaker(cue.get("speaker"), "Falante")
        style = normalize_cue_style(cue.get("style_override", {}))
        old = originals.get(cue_id)
        preferences = normalize_subtitle_preferences(cue.get("subtitle_preferences", old.subtitle_preferences if old else {}))
        if old is not None and (old.start, old.end, old.text) == (start, end, text):
            updated.append(replace(old, speaker=speaker, subtitle_locked=True, style_override=style, subtitle_preferences=preferences))
        else:
            updated.append(SegmentInfo(cue_id, start, end, text, speaker, subtitle_locked=True, style_override=style, subtitle_preferences=preferences))
        previous_end = end
        used_ids.add(cue_id)
    return updated


def edit_transcript(payload: dict[str, Any]) -> dict[str, Any]:
    """Aplica edições em `*.data.json` sob lock/backup e regera TXT/SRT/VTT/ZIP."""
    if not isinstance(payload, dict):
        raise ValueError("Payload inválido para edição da transcrição.")

    raw_path = payload.get("data_path")
    if type(raw_path) is not str or not raw_path.strip() or "\0" in raw_path:
        raise ValueError("Caminho do arquivo .data.json obrigatório.")
    candidate = Path(raw_path).expanduser()
    if candidate.is_symlink():
        raise ValueError("Links simbólicos não são permitidos na edição.")
    data_path = candidate.resolve()
    if data_path.is_symlink():
        raise ValueError("Links simbólicos não são permitidos na edição.")
    if not data_path.name.lower().endswith(".data.json") or not data_path.is_file():
        raise ValueError(f"Arquivo .data.json não encontrado: {data_path}")

    expected_count = payload.get("expected_segment_count")
    if expected_count is not None and (type(expected_count) is not int or expected_count < 0):
        raise ValueError("expected_segment_count inválido.")

    include_vtt = payload.get("include_vtt", False)
    if type(include_vtt) is not bool:
        raise ValueError("include_vtt deve ser booleano.")

    density_raw = payload.get("density")
    if density_raw is not None and density_raw not in _VALID_DENSITIES:
        raise ValueError("Densidade de legenda inválida.")

    speaker_renames = _parse_speaker_renames(payload.get("speaker_renames"))
    edits = _parse_edits(payload.get("edits"))

    with json_store.locked(data_path):
        raw_data = json_store._read(data_path, None)
        if not isinstance(raw_data, dict):
            raise ValueError(f"Conteúdo inválido em {data_path}")
        result = from_json_dict(raw_data)
        replacement = payload.get("subtitle_cues")
        if replacement is not None:
            # The revision is read under the writer lock, including same-length edits.
            revision = hashlib.sha256(data_path.read_bytes()).hexdigest()
            if payload.get("expected_revision") != revision or edits or speaker_renames:
                raise ValueError("A transcrição mudou. Reabra o trabalho antes de salvar.")
            result.segments = _replace_subtitles(replacement, result.segments, result.probe.duration)
            result.subtitle_edit_version = 1
            result.asr_reviews = []

        if expected_count is not None and len(result.segments) != expected_count:
            raise ValueError(
                "A transcrição foi modificada fora do editor. Atualize os arquivos antes de salvar."
            )

        for entry in edits:
            idx = entry["index"]
            if idx >= len(result.segments):
                raise ValueError(f"Índice de segmento fora do intervalo: {idx}")
            if "id" in entry and result.segments[idx].id != entry["id"]:
                raise ValueError(
                    f"Segmento #{idx} não corresponde ao ID esperado ({entry['id']})."
                )

        original_speakers = [segment.speaker for segment in result.segments]
        changed_indices: set[int] = set(range(len(result.segments))) if replacement is not None else set()
        if speaker_renames:
            for idx, segment in enumerate(result.segments):
                if segment.speaker is not None and segment.speaker in speaker_renames:
                    updated_speaker = speaker_renames[segment.speaker]
                    if updated_speaker != segment.speaker:
                        segment.speaker = updated_speaker
                        changed_indices.add(idx)

        for entry in edits:
            idx = entry["index"]
            segment = result.segments[idx]
            if "text" in entry and entry["text"] != segment.text:
                segment.text = entry["text"]
                # Timestamps por palavra antigos perdem correspondência após edição manual.
                segment.words = []
                changed_indices.add(idx)
            if "speaker" in entry and entry["speaker"] != segment.speaker:
                segment.speaker = entry["speaker"]
                changed_indices.add(idx)

        for identity in result.diarization.voice_matches:
            previous_label = identity.get("reviewed_name") or identity.get("label")
            affected = [i for i, name in enumerate(original_speakers) if name == previous_label]
            names = {result.segments[i].speaker for i in affected}
            if affected and any(i in changed_indices and result.segments[i].speaker != original_speakers[i] for i in affected):
                reviewed = next(iter(names)) if len(names) == 1 else None
                identity["reviewed_name"] = reviewed
                identity["review_status"] = "accepted" if reviewed and reviewed == identity.get("name") else "corrected" if len(names) == 1 else "mixed"

        result.text = " ".join(
            segment.text.strip() for segment in result.segments if segment.text.strip()
        ).strip()

        computed_speakers = speaker_stats(result.segments, result.probe.duration)
        result.diarization.speakers = computed_speakers
        result.diarization.speaker_count = len(computed_speakers)
        if computed_speakers and not result.diarization.available:
            result.diarization.available = True
            result.diarization.backend = result.diarization.backend or "manual"
            result.diarization.reason = None
        if result.diarization.applied_speakers is not None:
            result.diarization.applied_speakers = len(computed_speakers)

        eff = result.processing.effective_options
        raw_top_n = eff.get("top_words", 20)
        top_n = raw_top_n if type(raw_top_n) is int and raw_top_n > 0 else 20
        result.stats = compute_stats(
            result.text,
            result.segments,
            language=result.language.code,
            duration=result.probe.duration,
            top_n=top_n,
        )
        if result.project is not None:
            from .projects import detect_keyword_mentions

            result.project_mentions = detect_keyword_mentions(result.segments, result.project)

        stem = data_path.name[: -len(".data.json")]
        archive._ZIPS.pop(str(data_path), None)
        paths = archive.locate_job(data_path.parent, stem)
        density = str(density_raw or eff.get("subtitle_density") or DEFAULT_DENSITY)
        if density not in _VALID_DENSITIES:
            density = DEFAULT_DENSITY
        if density_raw is not None:
            eff["subtitle_density"] = density

        do_report = (
            "report.txt" in result.outputs
            or paths.report_txt.is_file()
            or bool(eff.get("write_txt", True))
        )
        do_transcript = (
            "transcript.txt" in result.outputs
            or paths.transcript_txt.is_file()
            or bool(eff.get("write_transcript", True))
        )
        do_srt = (bool(result.segments) or replacement is not None) and (
            "srt" in result.outputs
            or paths.srt.is_file()
            or bool(eff.get("write_srt", True))
        )
        do_vtt = (bool(result.segments) or replacement is not None) and (
            include_vtt
            or "vtt" in result.outputs
            or paths.vtt.is_file()
            or bool(eff.get("write_vtt", False))
        )
        plan_entries = output_plan.plan_of_effective_options(eff)
        plan_ids = {output_plan.entry_id(entry) for entry in plan_entries}
        has_speech_plan = any(entry["content"] == "speech" for entry in plan_entries)
        is_direct = output_plan.is_direct_layout(paths)
        if is_direct or "create_zip" in eff:
            do_zip = (
                "zip" in result.outputs
                or paths.archive.is_file()
                or bool(eff.get("create_zip", False))
            ) and (do_report or do_transcript or do_srt or do_vtt or has_speech_plan or "data.json" in plan_ids)
        else:
            do_zip = (
                "zip" in result.outputs
                or paths.archive.is_file()
                or do_report
                or do_transcript
                or do_srt
                or do_vtt
            )

        outputs = dict(result.outputs)
        outputs["data.json"] = str(data_path)
        if do_report:
            outputs["report.txt"] = str(paths.report_txt)
        if do_transcript:
            outputs["transcript.txt"] = str(paths.transcript_txt)
        if do_srt:
            outputs["srt"] = str(paths.srt)
        if do_vtt:
            outputs["vtt"] = str(paths.vtt)
        if do_zip:
            outputs["zip"] = str(paths.archive)
        else:
            outputs.pop("zip", None)
        result.outputs = outputs
        regenerated = {
            "report.txt": (do_report, paths.report_txt),
            "transcript.txt": (do_transcript, paths.transcript_txt),
            "subtitles.srt": (do_srt, paths.srt),
            "subtitles.vtt": (do_vtt, paths.vtt),
        }
        for delivery in result.deliveries:
            flag, target = regenerated.get(delivery.get("id", ""), (False, None))
            if flag and target is not None:
                delivery.update(status="done", path=str(target))
                delivery.pop("error", None)
        zip_members = [target for flag, target in regenerated.values() if flag]
        visible_data_target: Path | None = None
        if "data.json" in plan_ids:
            if is_direct:
                visible_data_target = output_plan._path_for(paths, "data.json")
                zip_members.append(visible_data_target)
                for delivery in result.deliveries:
                    if delivery.get("id") == "data.json":
                        delivery.update(status="done", path=str(visible_data_target))
                        delivery.pop("error", None)
            else:
                zip_members.append(data_path)

        backup_path = Path(str(data_path) + ".bak")
        json_store._atomic(backup_path, raw_data)
        serialized = to_json_dict(result)
        json_store._atomic(data_path, serialized)
        if visible_data_target is not None:
            json_store._atomic(visible_data_target, serialized)
        archive._ZIPS.pop(str(data_path), None)

        if do_transcript:
            json_store.atomic_write_text(
                paths.transcript_txt, render_plain_transcript(result)
            )
        if do_srt:
            json_store.atomic_write_text(
                paths.srt, render_srt(result.segments, density=density)
            )
        if do_vtt:
            json_store.atomic_write_text(
                paths.vtt, render_vtt(result.segments, density=density)
            )
        if do_report:
            json_store.atomic_write_text(paths.report_txt, render_report(result))
        # Falas (RUN-32): re-exporta do resultado revisado, sem Whisper/diarização.
        for entry in plan_entries:
            if entry["content"] != "speech":
                continue
            from .speech_export import write_speech

            key = output_plan.entry_id(entry)
            target = output_plan._path_for(paths, key)
            write_speech(
                target,
                result,
                entry["format"],
                times=entry["options"].get("times", True),
                speakers=entry["options"].get("speakers", True),
                grouping=entry["options"].get("grouping", "grouped"),
                include_summary=entry["options"].get("include_summary", True),
            )
            result.outputs[key] = str(target)
            zip_members.append(target)
            for delivery in result.deliveries:
                if delivery.get("id") == key:
                    delivery.update(status="done", path=str(target))
                    delivery.pop("error", None)
        if has_speech_plan:
            serialized = to_json_dict(result)
            json_store._atomic(data_path, serialized)
            if visible_data_target is not None:
                json_store._atomic(visible_data_target, serialized)
        if do_zip:
            archive.write_archive(paths, zip_members)

        return {
            "ok": True,
            "data_path": str(data_path),
            "backup_path": str(backup_path),
            "outputs": dict(result.outputs),
            "edited_segments": len(changed_indices),
            "speaker_count": len(computed_speakers),
            "text": result.text,
            "message": (
                f"Transcrição salva ({len(changed_indices)} trecho(s) alterado(s)) "
                "e saídas regeneradas."
            ),
        }
