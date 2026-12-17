"""RUN-28 opt-in: fala local com ruído fixo, inferência real pelo Lauda, sem vídeo."""

from __future__ import annotations

import array
import json
import math
import os
import random
import sys
import wave
from pathlib import Path

import pytest

from lauda import asr_review
from lauda.config import JobOptions
from lauda.pipeline import process_media
from lauda.serialize import read_json
from lauda.utils import sha256_file

pytestmark = pytest.mark.skipif(
    os.environ.get("LAUDA_REVIEW_REAL") != "1" or not os.environ.get("LAUDA_CPU_TEST_MEDIA"),
    reason="Opt-in RUN-28: LAUDA_REVIEW_REAL=1 e LAUDA_CPU_TEST_MEDIA WAV local; pesos tiny instalados.",
)


def test_trecho_ruidoso_reprocessa_so_segmentos_selecionados(tmp_path, monkeypatch):
    source = Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).resolve(strict=True)
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_DISABLE_TELEMETRY", "1")
    noisy = tmp_path / "fala-ruidosa.wav"
    with wave.open(str(source), "rb") as original:
        assert original.getsampwidth() == 2
        params = original.getparams()
        samples = array.array("h", original.readframes(min(original.getnframes(), original.getframerate() * 30)))
    if sys.byteorder != "little":
        samples.byteswap()
    # Two independent 30s windows distinguish noisy speech from clean speech.
    sample_count = params.framerate * params.nchannels * 60
    samples = (samples * math.ceil(sample_count / len(samples)))[:sample_count]
    rms = math.sqrt(sum(value * value for value in samples) / len(samples))
    rng = random.Random(28)
    for index in range(len(samples) // 2):
        samples[index] = max(-32768, min(32767, round(samples[index] + rng.gauss(0, rms))))
    if sys.byteorder != "little":
        samples.byteswap()
    with wave.open(str(noisy), "wb") as target:
        target.setparams(params)
        target.writeframes(samples.tobytes())
    options = JobOptions(
        input_path=noisy, output_dir=tmp_path / "out", model="tiny", language="auto",
        processing_profile="cpu_only", cpu_threads=1, beam_size=5, write_vtt=True,
        asr_second_pass=True, asr_review_logprob=-0.3, asr_chunk_seconds=30,
    )
    calls = []
    real_transcription = asr_review._run_transcription

    def observe(*args, **kwargs):
        calls.append(kwargs["media_duration"])
        return real_transcription(*args, **kwargs)

    monkeypatch.setattr(asr_review, "_run_transcription", observe)
    result = process_media(options, resume=False)
    assert result.segments and result.text.strip()
    selected = [index for index, segment in enumerate(result.segments) if asr_review.review_reasons(segment, options)]
    assert selected and len(selected) < len(result.segments) and len(calls) == len(selected)
    assert [review["segment_index"] for review in result.asr_reviews] == selected
    assert all(review["status"] in ("review", "empty") for review in result.asr_reviews)
    assert all(not review["automatically_applied"] for review in result.asr_reviews)
    assert len({segment.id for segment in result.segments}) == len(result.segments)
    restored = read_json(Path(result.outputs["data.json"]))
    assert restored.asr_reviews == result.asr_reviews
    assert restored.text == result.text
    evidence = Path(os.environ.get("LAUDA_REVIEW_EVIDENCE", str(tmp_path / "evidence.json")))
    evidence.parent.mkdir(parents=True, exist_ok=True)
    evidence.write_text(json.dumps({
        "source_sha256": sha256_file(source), "noisy_sha256": sha256_file(noisy),
        "seed": 28, "noise_rms": rms, "noisy_fraction": 0.5,
        "model": result.processing.model, "device": result.processing.device,
        "segments": len(result.segments), "selected_indices": selected,
        "inference_calls": len(calls), "review_seconds": calls,
        "reviews": result.asr_reviews, "elapsed_seconds": result.processing.elapsed_seconds,
        "notice": "Ensaio de seleção/rastreabilidade; sem avaliação humana de acurácia.",
    }, ensure_ascii=False, indent=2), encoding="utf-8")
