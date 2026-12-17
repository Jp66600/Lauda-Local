"""RUN-13 opt-in: fixed local speech/weights, actual kill and new-process resume."""

from __future__ import annotations

import json
import math
import os
import platform
import subprocess
import sys
import time
import wave
from dataclasses import replace
from difflib import SequenceMatcher
from pathlib import Path

import pytest

from lauda.config import JobOptions
from lauda.hardware import detect_hardware
from lauda.utils import sha256_file

pytestmark = pytest.mark.skipif(
    not (os.environ.get("LAUDA_CPU_TEST_MODEL") and os.environ.get("LAUDA_CPU_TEST_MEDIA")
         and os.environ.get("LAUDA_INCREMENTAL_REAL") == "1"),
    reason="Opt-in RUN-13: pesos/fala locais e LAUDA_INCREMENTAL_REAL=1; sem download.",
)


def test_long_speech_kill_resume_equivalence_and_snapshot_cost(tmp_path):
    model = Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve(strict=True)
    source = Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).resolve(strict=True)
    assert (model / "model.bin").stat().st_size > 0
    output = Path(os.environ.get("LAUDA_INCREMENTAL_OUTPUT", str(tmp_path / "evidence"))).resolve()
    output.mkdir(parents=True, exist_ok=True)
    media = tmp_path / "long.wav"
    # Fixed 15-minute speech fixture, repeated PCM; its period deliberately does
    # not line up with the 30-second windows, exercising speech at the borders.
    with wave.open(str(source), "rb") as original, wave.open(str(media), "wb") as target:
        assert original.getnchannels() == 1 and original.getsampwidth() == 2
        params = original.getparams()
        data = original.readframes(original.getnframes())
        frames = params.framerate * 900
        target.setparams(params)
        repeated = (data * math.ceil(frames * 2 / len(data)))[:frames * 2]
        target.writeframes(repeated)
    options = JobOptions(
        input_path=media, output_dir=tmp_path / "baseline-out", model=str(model),
        processing_profile="cpu_only", device="cpu", cpu_threads=4, beam_size=1,
        language=os.environ.get("LAUDA_INCREMENTAL_LANGUAGE", "en"),
        temperature=0.0, asr_chunk_seconds=30, write_vtt=True,
        summarize=False, auto_title=False, move_original=False,
    )
    env = {**os.environ, "LAUDA_OFFLINE": "1", "HF_HUB_OFFLINE": "1",
           "HF_HUB_DISABLE_TELEMETRY": "1", "PYTHONUTF8": "1",
           "LAUDA_PROFILE_DIR": str(tmp_path / "profile"),
           "PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src")}
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    env.update(TMP=str(scratch), TEMP=str(scratch))
    worker = Path(__file__).parent / "fixtures" / "incremental_asr_worker.py"

    def launch(name, opts, **extra):
        config = {"options": opts.to_dict(), "count": 30,
                  "checkpoints": str(tmp_path / name / "checkpoints"),
                  "evidence": str(output / f"{name}.json"), **extra}
        path = tmp_path / f"{name}.json"
        path.write_text(json.dumps(config), encoding="utf-8")
        log = (output / f"{name}.log").open("w", encoding="utf-8")
        try:
            child = subprocess.Popen([sys.executable, str(worker), str(path)], env=env,
                                     stdout=log, stderr=log)
        finally:
            log.close()
        return child

    def finish(child, name):
        try:
            assert child.wait(timeout=1200) == 0, (output / f"{name}.log").read_text(encoding="utf-8")
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=10)
        return json.loads((output / f"{name}.json").read_text(encoding="utf-8"))

    baseline = finish(launch("baseline", options), "baseline")
    ready = tmp_path / "ready.json"
    resumed_options = replace(options, output_dir=tmp_path / "resumed-out")
    interrupted = launch("resumed", resumed_options, pause_window=15, ready=str(ready))
    try:
        deadline = time.monotonic() + 1200
        while not ready.exists() and time.monotonic() < deadline:
            assert interrupted.poll() is None, (output / "resumed.log").read_text(encoding="utf-8")
            time.sleep(0.1)
        assert ready.exists(), "no substantial committed progress before timeout"
        interrupted.kill()
        interrupted.wait(timeout=10)
    finally:
        if interrupted.poll() is None:
            interrupted.kill()
            interrupted.wait(timeout=10)
    committed_metrics = json.loads(ready.read_text(encoding="utf-8"))
    state = next((tmp_path / "resumed" / "checkpoints").glob("*/asr-windows.json"))
    committed = json.loads(state.read_text(encoding="utf-8"))
    assert len(committed["windows"]) == 15
    assert not state.with_name(state.name + ".lock").exists()
    # New interpreter, same profile and options; no Python state is carried over.
    resumed = finish(launch("resumed", resumed_options), "resumed")
    first, second = baseline["result"], resumed["result"]
    assert first["text"].strip() and first["text"] == second["text"]
    assert first["segments"] == second["segments"]
    assert first["language"] == second["language"]
    assert len(resumed["model_load_seconds"]) == 15
    assert len([event for event in resumed["events"] if event[2].endswith("recuperada")]) == 15
    assert not state.exists(), "checkpoint should be cleared only after successful completion"
    for result in (first, second):
        assert result["processing"]["device"] == "cpu"
        assert not any(reason.startswith("Transcrição:") for reason in result["partial_failures"])
        assert all(0 <= segment["start"] < segment["end"] <= 900 for segment in result["segments"])
        for key in ("report.txt", "transcript.txt", "data.json", "srt", "vtt", "zip"):
            assert Path(result["outputs"][key]).stat().st_size > 0
        expected = " ".join(s["text"] for s in result["segments"]).split()
        for key in ("srt", "vtt"):
            contents = Path(result["outputs"][key]).read_text(encoding="utf-8").removeprefix("WEBVTT\n")
            actual = " ".join(" ".join(block.splitlines()[2:]) for block in contents.strip().split("\n\n"))
            assert actual.split() == expected
    native = finish(launch("native", replace(options, asr_chunk_seconds=0), native=True), "native")
    snapshots = baseline["snapshots"]
    summary = {
        "date": "2026-12-17", "os": platform.platform(), "python": sys.version,
        "hardware": str(detect_hardware()), "source_sha256": sha256_file(source),
        "media_sha256": sha256_file(media), "model_sha256": sha256_file(model / "model.bin"),
        "model": str(model), "duration_seconds": 900, "chunk_seconds": 30,
        "language_requested": options.language,
        "windows_committed_before_kill": 15, "resumed_windows": 15,
        "exact_text_segments_language_equivalence": True,
        "baseline_seconds": baseline["seconds"], "resumed_seconds": resumed["seconds"],
        "native_seconds": native["seconds"], "segments": len(first["segments"]),
        "snapshot_final_bytes": snapshots[-1]["bytes"],
        "snapshot_total_bytes": sum(s["bytes"] for s in snapshots),
        "snapshot_total_seconds": sum(s["seconds"] for s in snapshots),
        "snapshot_max_seconds": max(s["seconds"] for s in snapshots),
        "model_load_total_seconds": sum(baseline["model_load_seconds"]),
        "model_load_count": len(baseline["model_load_seconds"]),
        "tokens_windowed": len(first["text"].split()), "tokens_native": len(native["result"]["text"].split()),
        "native_token_similarity": SequenceMatcher(None, first["text"].split(), native["result"]["text"].split(), autojunk=False).ratio(),
        "native_exact_text_equivalence": first["text"] == native["result"]["text"],
        "notice": "Token similarity is not WER or a human quality evaluation. Repeated synthetic speech, not a natural conversation.",
    }
    (output / "interrupted.json").write_text(json.dumps(committed_metrics, indent=2), encoding="utf-8")
    (output / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
