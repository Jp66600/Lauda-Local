"""Testes de edição atômica de falas/falantes e re-exportação de saídas (GI-31 / RUN-27)."""

from __future__ import annotations

import hashlib
import json
import os
import zipfile
from pathlib import Path

import pytest
from tests_helpers import make_result

from lauda import json_store
from lauda.config import OutputPaths
from lauda.desktop_services import run_task
from lauda.pipeline import _write_outputs
from lauda.report import write_report
from lauda.serialize import read_json
from lauda.types import DiarizationInfo, SegmentInfo, SpeakerStat, WordInfo


def _seed_job_outputs(root: Path, *, write_vtt: bool = False) -> tuple[Path, Path, OutputPaths]:
    job_dir = root / "reuniao"
    work_dir = job_dir / ".arquivos"
    work_dir.mkdir(parents=True)

    media = job_dir / "reuniao.wav"
    media.write_bytes(b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\x3e\x00\x00\x00\x7d\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00")

    result = make_result("Bom dia pessoal. Vamos comecar. Alinhado com todos.")
    result.segments = [
        SegmentInfo(
            id=0,
            start=0.0,
            end=2.0,
            text="Bom dia pessoal.",
            speaker="SPEAKER_00",
            words=[
                WordInfo(start=0.0, end=0.5, word="Bom"),
                WordInfo(start=0.5, end=1.0, word="dia"),
                WordInfo(start=1.0, end=2.0, word="pessoal."),
            ],
        ),
        SegmentInfo(
            id=1,
            start=2.2,
            end=4.5,
            text="Vamos comecar.",
            speaker="SPEAKER_01",
            words=[
                WordInfo(start=2.2, end=3.2, word="Vamos"),
                WordInfo(start=3.2, end=4.5, word="comecar."),
            ],
        ),
        SegmentInfo(
            id=2,
            start=4.8,
            end=7.0,
            text="Alinhado com todos.",
            speaker="SPEAKER_00",
        ),
    ]
    result.source.path = str(media)
    result.source.name = media.name
    result.probe.duration = 8.0
    result.diarization = DiarizationInfo(
        available=True,
        backend="ecapa",
        speaker_count=2,
        speakers=[
            SpeakerStat(speaker="SPEAKER_00", seconds=4.2, ratio=0.6462, segments=2),
            SpeakerStat(speaker="SPEAKER_01", seconds=2.3, ratio=0.3538, segments=1),
        ],
    )
    options = result.processing.effective_options
    options = dict(options)

    from lauda.archive import write_archive
    from lauda.config import JobOptions

    job_opts = JobOptions(
        input_path=media,
        output_dir=root,
        write_txt=True,
        write_transcript=True,
        write_json=True,
        write_srt=True,
        write_vtt=write_vtt,
        word_timestamps=True,
    )
    result.processing.effective_options = job_opts.to_dict()
    paths = OutputPaths(base_dir=work_dir, stem="reuniao", job_dir=job_dir, job_name="reuniao")
    outputs = _write_outputs(paths, result, job_opts)
    outputs["zip"] = str(paths.archive)
    outputs["original"] = str(media)
    result.outputs = outputs
    from lauda.serialize import write_json

    write_json(paths.data_json, result)
    write_report(paths.report_txt, result)
    write_archive(paths)
    return paths.data_json, media, paths


def test_edit_transcript_atualiza_textos_falantes_backup_e_todas_saidas(tmp_path: Path):
    data_json, media, paths = _seed_job_outputs(tmp_path, write_vtt=False)
    media_sha_before = hashlib.sha256(media.read_bytes()).hexdigest()
    media_mtime_before = media.stat().st_mtime_ns
    assert not paths.vtt.exists()

    response = run_task(
        "edit-transcript",
        {
            "data_path": str(data_json),
            "expected_segment_count": 3,
            "speaker_renames": {"SPEAKER_00": "Maria"},
            "edits": [
                {"index": 1, "id": 1, "text": "Vamos iniciar agora.", "speaker": "João"},
            ],
            "include_vtt": True,
        },
    )

    assert response["ok"] is True
    assert response["edited_segments"] == 3
    assert response["speaker_count"] == 2

    # Mídia original intocada.
    assert hashlib.sha256(media.read_bytes()).hexdigest() == media_sha_before
    assert media.stat().st_mtime_ns == media_mtime_before

    # Backup preserva o JSON anterior.
    backup_path = Path(str(data_json) + ".bak")
    assert backup_path.is_file()
    backup_payload = json.loads(backup_path.read_text(encoding="utf-8"))
    assert backup_payload["segments"][1]["text"] == "Vamos comecar."
    assert backup_payload["segments"][0]["speaker"] == "SPEAKER_00"

    # JSON salvo com novos textos/falantes, words preservados onde texto não mudou e limpos onde mudou.
    updated = read_json(data_json)
    assert updated.segments[0].speaker == "Maria"
    assert updated.segments[1].speaker == "João"
    assert updated.segments[2].speaker == "Maria"
    assert updated.segments[1].text == "Vamos iniciar agora."
    assert len(updated.segments[0].words) == 3
    assert updated.segments[1].words == []
    assert "Vamos iniciar agora." in updated.text
    assert "Vamos comecar." not in updated.text
    assert [stat.speaker for stat in updated.diarization.speakers] == ["Maria", "João"]
    assert updated.outputs["vtt"] == str(paths.vtt)

    # Todas as saídas regeneradas refletem o estado novo.
    report_text = paths.report_txt.read_text(encoding="utf-8")
    transcript_text = paths.transcript_txt.read_text(encoding="utf-8")
    srt_text = paths.srt.read_text(encoding="utf-8")
    vtt_text = paths.vtt.read_text(encoding="utf-8")

    for content in (report_text, transcript_text, srt_text, vtt_text):
        assert "Vamos iniciar agora." in content
        assert "Vamos comecar." not in content

    for content in (report_text, srt_text, vtt_text):
        assert "Maria" in content
        assert "João" in content
        assert "SPEAKER_00" not in content
        assert "SPEAKER_01" not in content

    # ZIP contém todas as saídas atualizadas, inclusive .vtt recém-gerado.
    with zipfile.ZipFile(paths.archive, "r") as archive_zip:
        names = set(archive_zip.namelist())
        assert "reuniao/reuniao.data.json" in names
        assert "reuniao/reuniao.report.txt" in names
        assert "reuniao/reuniao.transcript.txt" in names
        assert "reuniao/reuniao.srt" in names
        assert "reuniao/reuniao.vtt" in names
        assert "Vamos iniciar agora." in archive_zip.read("reuniao/reuniao.srt").decode("utf-8")
        assert "Maria" in archive_zip.read("reuniao/reuniao.report.txt").decode("utf-8")
        assert "João" in archive_zip.read("reuniao/reuniao.vtt").decode("utf-8")


def test_edit_transcript_ativa_diarizacao_manual_quando_estava_desligada(tmp_path: Path):
    data_json, _media, paths = _seed_job_outputs(tmp_path, write_vtt=False)
    payload = json.loads(data_json.read_text(encoding="utf-8"))
    payload["diarization"] = {"available": False, "speaker_count": None, "reason": "desligada"}
    payload["speakers"] = []
    for seg in payload["segments"]:
        seg["speaker"] = None
    data_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    response = run_task(
        "edit-transcript",
        {
            "data_path": str(data_json),
            "edits": [{"index": 0, "speaker": "Ana"}, {"index": 1, "speaker": "Carlos"}],
        },
    )
    assert response["ok"] is True
    updated = read_json(data_json)
    assert updated.diarization.available is True
    assert updated.diarization.backend == "manual"
    assert updated.diarization.speaker_count == 2
    assert "Ana" in paths.report_txt.read_text(encoding="utf-8")


def test_edit_transcript_recusa_lock_ocupado_concorrencia_e_payloads_invalidos(tmp_path: Path, monkeypatch):
    data_json, _media, _paths = _seed_job_outputs(tmp_path, write_vtt=False)
    original_bytes = data_json.read_bytes()

    # Simula lock ocupado (sem esperar 5s inteiros no teste).
    lock_dir = Path(str(data_json) + ".lock")
    lock_dir.mkdir()
    orig_monotonic = json_store.time.monotonic
    calls = {"n": 0}

    def fast_monotonic() -> float:
        calls["n"] += 1
        return orig_monotonic() + (10.0 if calls["n"] > 2 else 0.0)

    monkeypatch.setattr(json_store.time, "monotonic", fast_monotonic)
    with pytest.raises(OSError, match="Perfil ocupado"):
        run_task("edit-transcript", {"data_path": str(data_json), "edits": [{"index": 0, "text": "X"}]})
    lock_dir.rmdir()
    assert data_json.read_bytes() == original_bytes

    monkeypatch.undo()
    for bad in (
        {"data_path": str(tmp_path / "nao-existe.txt")},
        {"data_path": str(data_json), "expected_segment_count": 99},
        {"data_path": str(data_json), "edits": [{"index": 99, "text": "fora"}]},
        {"data_path": str(data_json), "edits": [{"index": 0, "id": 999, "text": "id errado"}]},
        {"data_path": str(data_json), "edits": [{"index": 0, "text": "a\0b"}]},
        {"data_path": str(data_json), "edits": [{"index": 0, "speaker": "A\nB"}]},
        {"data_path": str(data_json), "density": "invalida"},
        {"data_path": str(data_json), "include_vtt": "sim"},
    ):
        with pytest.raises(ValueError):
            run_task("edit-transcript", bad)
    assert data_json.read_bytes() == original_bytes

    if hasattr(os, "symlink"):
        link = tmp_path / "atalho.data.json"
        try:
            link.symlink_to(data_json)
        except OSError:
            pass
        else:
            with pytest.raises(ValueError, match="Links simbólicos"):
                run_task("edit-transcript", {"data_path": str(link), "edits": []})


def test_editor_recusa_revisao_obsoleta_e_intervalos_sobrepostos(tmp_path):
    data_path, _, _ = _seed_job_outputs(tmp_path)
    old_bytes = data_path.read_bytes()
    revision = hashlib.sha256(old_bytes).hexdigest()
    cues = [{"id": 0, "start": 0, "end": 2, "text": "Primeira fala"},
            {"id": 1, "start": 1, "end": 3, "text": "Segunda fala"}]
    with pytest.raises(ValueError, match="sobrepostos"):
        run_task("edit-transcript", {"data_path": str(data_path), "subtitle_cues": cues, "expected_revision": revision})
    assert data_path.read_bytes() == old_bytes
    cues[1]["start"] = 2
    data_path.write_bytes(old_bytes + b"\n")
    with pytest.raises(ValueError, match="transcrição mudou"):
        run_task("edit-transcript", {"data_path": str(data_path), "subtitle_cues": cues, "expected_revision": revision})
    assert data_path.read_bytes() == old_bytes + b"\n"
