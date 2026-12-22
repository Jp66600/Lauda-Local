"""Opt-in real ECAPA inference on six fixed, locally generated speech samples."""
from __future__ import annotations

import json
import os
import wave
from pathlib import Path

import pytest

from lauda import voice_profiles as voices
from lauda.config import JobOptions
from lauda.diarize import encode_segments
from lauda.types import SegmentInfo

pytestmark = pytest.mark.skipif(os.environ.get("LAUDA_VOICE_REAL") != "1", reason="Opt-in ECAPA local: LAUDA_VOICE_REAL=1")


def test_ecapa_real_grupo_e_voz_externa(tmp_path, monkeypatch):
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_DISABLE_TELEMETRY", "1")
    root = Path("build/run29-media")
    vectors = {}
    for person in range(3):
        for sample in range(2):
            wav = root / f"voice-{person}-{sample}.wav"
            with wave.open(str(wav), "rb") as stream:
                duration = stream.getnframes() / stream.getframerate()
            options = JobOptions(input_path=wav, output_dir=tmp_path, processing_profile="cpu_only", cpu_threads=2)
            matrix, kept = encode_segments(wav, options, [SegmentInfo(id=0, start=0, end=duration, text="speech")])
            assert kept
            vectors[person, sample] = voices.normalize(sum(matrix).tolist())
    path = tmp_path / "voice_profiles.json"
    bank = voices.change("save-person", {"name": "Hazel"}, path=path)
    bank = voices.change("save-person", {"name": "Zira"}, path=path)
    for index, person in enumerate(bank["people"]):
        voices.change("learn", {"id": person["id"], "embedding": vectors[index, 0], "confirmed": True}, path=path)
    bank = voices.change("save-preset", {"name": "Equipe", "person_ids": [p["id"] for p in bank["people"]]}, path=path)
    preset = voices.snapshot(bank, bank["presets"][0]["id"])
    result = voices.match({f"S{i}": vectors[i, 1] for i in range(3)}, preset)
    Path("build/run29-real-evidence.json").write_text(json.dumps({
        "model": voices.MODEL, "device": "cpu", "samples": "SAPI Hazel Desktop, Zira Desktop, Susan; two different passages each",
        "thresholds": {"confirmed": 0.8, "suggested": 0.6, "margin": 0.08}, "matches": result,
        "scope": "Real ECAPA inference on synthetic speech; no claim of human meeting accuracy",
    }, indent=2), encoding="utf-8")
    assert result[0]["name"] == "Hazel" and result[1]["name"] == "Zira"
    assert result[2]["status"] == "guest"
