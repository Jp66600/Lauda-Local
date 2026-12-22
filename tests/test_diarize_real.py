"""Opt-in RUN-26 (GI-30): diarização ECAPA real offline com divergência de falantes."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

from lauda.config import JobOptions
from lauda.diarize import diarize
from lauda.ffmpeg_tools import resolve_tools
from lauda.pipeline import process_media
from lauda.serialize import read_json
from lauda.types import SegmentInfo

pytestmark = pytest.mark.skipif(
    os.environ.get("LAUDA_DIARIZE_REAL") != "1",
    reason="Opt-in RUN-26: defina LAUDA_DIARIZE_REAL=1 com pesos tiny + ECAPA em ./models.",
)


def _two_speaker_dialogue(target_dir: Path) -> Path:
    """Concatena duas vozes SAPI reais distintas alternando turnos com pausas."""
    media_root = Path("build/run29-media")
    turns = [
        media_root / "voice-0-0.wav",
        media_root / "voice-1-0.wav",
        media_root / "voice-0-1.wav",
        media_root / "voice-1-1.wav",
    ]
    if not all(part.is_file() for part in turns):
        pytest.skip("Amostras SAPI reais em build/run29-media ausentes.")

    ffmpeg = resolve_tools().ffmpeg
    silence = target_dir / "silence.wav"
    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=16000:cl=mono:d=1.5",
            str(silence),
        ],
        check=True,
    )
    sequence = [turns[0], silence, turns[1], silence, turns[2], silence, turns[3]]
    listing = target_dir / "concat.txt"
    listing.write_text(
        "\n".join(f"file '{part.resolve()}'" for part in sequence) + "\n",
        encoding="utf-8",
    )
    dialogue = target_dir / "dialogue_2_speakers.wav"
    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-v",
            "error",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(listing),
            "-ar",
            "16000",
            "-ac",
            "1",
            str(dialogue),
        ],
        check=True,
    )
    return dialogue


def test_ecapa_real_acusa_divergencia_99_em_dialogo_de_2_vozes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_DISABLE_TELEMETRY", "1")

    models_dir = Path("models")
    if not (models_dir / "speechbrain" / "spkrec-ecapa-voxceleb" / "embedding_model.ckpt").is_file():
        pytest.skip("Pesos ECAPA locais ausentes em ./models.")
    if not any(models_dir.glob("models--Systran--faster-whisper-tiny*")):
        pytest.skip("Modelo tiny local ausente em ./models.")

    dialogue = _two_speaker_dialogue(tmp_path)

    # 1. Pipeline completo (Whisper tiny + word_timestamps + ECAPA real) com dica 99.
    out_99 = tmp_path / "hint99"
    opts_99 = JobOptions(
        input_path=dialogue,
        output_dir=out_99,
        models_dir=models_dir,
        model="tiny",
        language="en",
        word_timestamps=True,
        processing_profile="cpu_only",
        cpu_threads=4,
        diarize=True,
        diarize_backend="ecapa",
        num_speakers=99,
        force_num_speakers=False,
        write_srt=True,
    )
    res_99 = process_media(opts_99)

    assert res_99.diarization.available is True
    assert res_99.diarization.expected_speakers == 99
    assert res_99.diarization.detected_speakers == 2
    assert res_99.diarization.applied_speakers == 2
    assert res_99.diarization.speaker_count == 2
    assert res_99.diarization.forced_speakers is False
    assert res_99.diarization.divergence_detected is True
    assert res_99.diarization.divergence_reason is not None
    assert "99" in res_99.diarization.divergence_reason
    assert "2" in res_99.diarization.divergence_reason
    assert {seg.speaker for seg in res_99.segments} == {"SPEAKER_00", "SPEAKER_01"}
    assert any("divergência" in msg.lower() for msg in res_99.partial_failures)

    report = Path(res_99.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "Esperados       : 99 (dica esperada)" in report
    assert "Detectados (voz): 2" in report
    assert "Aplicados       : 2" in report
    assert "[DIVERGÊNCIA]" in report

    restored = read_json(Path(res_99.outputs["data.json"]))
    assert restored.diarization == res_99.diarization

    # 2. Dica compatível (num_speakers=2) sobre os mesmos segmentos não acusa divergência.
    segs_2 = [SegmentInfo(id=s.id, start=s.start, end=s.end, text=s.text) for s in res_99.segments]
    info_2 = diarize(
        dialogue,
        JobOptions(
            input_path=dialogue,
            output_dir=tmp_path / "hint2",
            models_dir=models_dir,
            processing_profile="cpu_only",
            cpu_threads=4,
            diarize=True,
            diarize_backend="ecapa",
            num_speakers=2,
            force_num_speakers=False,
        ),
        segments=segs_2,
    )
    assert info_2.detected_speakers == 2
    assert info_2.applied_speakers == 2
    assert info_2.divergence_detected is False
    assert info_2.divergence_reason is None

    # 3. Faixa divergente (4..6) sem forçar mantém 2 falantes naturais.
    segs_range = [SegmentInfo(id=s.id, start=s.start, end=s.end, text=s.text) for s in res_99.segments]
    info_range = diarize(
        dialogue,
        JobOptions(
            input_path=dialogue,
            output_dir=tmp_path / "range4_6",
            models_dir=models_dir,
            processing_profile="cpu_only",
            cpu_threads=4,
            diarize=True,
            diarize_backend="ecapa",
            min_speakers=4,
            max_speakers=6,
            force_num_speakers=False,
        ),
        segments=segs_range,
    )
    assert info_range.expected_min_speakers == 4
    assert info_range.expected_max_speakers == 6
    assert info_range.detected_speakers == 2
    assert info_range.applied_speakers == 2
    assert info_range.divergence_detected is True

    # 4. Opt-in force_num_speakers=True força clusters artificiais e preserva divergência.
    segs_forced = [SegmentInfo(id=s.id, start=s.start, end=s.end, text=s.text) for s in res_99.segments]
    info_forced = diarize(
        dialogue,
        JobOptions(
            input_path=dialogue,
            output_dir=tmp_path / "forced99",
            models_dir=models_dir,
            processing_profile="cpu_only",
            cpu_threads=4,
            diarize=True,
            diarize_backend="ecapa",
            num_speakers=99,
            force_num_speakers=True,
        ),
        segments=segs_forced,
    )
    assert info_forced.forced_speakers is True
    assert info_forced.applied_speakers > 2
    assert info_forced.divergence_detected is True
    assert info_forced.divergence_reason is not None and "forçada" in info_forced.divergence_reason

    evidence_path = Path(os.environ.get("LAUDA_DIARIZE_EVIDENCE", str(tmp_path / "run26-evidence.json")))
    evidence_path.parent.mkdir(parents=True, exist_ok=True)
    evidence_path.write_text(
        json.dumps(
            {
                "asr_model": res_99.processing.model,
                "asr_device": res_99.processing.device,
                "diarize_backend": res_99.diarization.backend,
                "hint_99": {
                    "expected": res_99.diarization.expected_speakers,
                    "detected": res_99.diarization.detected_speakers,
                    "applied": res_99.diarization.applied_speakers,
                    "forced": res_99.diarization.forced_speakers,
                    "divergence_detected": res_99.diarization.divergence_detected,
                    "divergence_reason": res_99.diarization.divergence_reason,
                    "segment_speakers": [s.speaker for s in res_99.segments],
                },
                "hint_2": {
                    "detected": info_2.detected_speakers,
                    "applied": info_2.applied_speakers,
                    "divergence_detected": info_2.divergence_detected,
                },
                "range_4_6": {
                    "detected": info_range.detected_speakers,
                    "applied": info_range.applied_speakers,
                    "divergence_detected": info_range.divergence_detected,
                },
                "forced_99": {
                    "detected": info_forced.detected_speakers,
                    "applied": info_forced.applied_speakers,
                    "forced": info_forced.forced_speakers,
                    "divergence_reason": info_forced.divergence_reason,
                },
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
