"""RUN-16 opt-in: real sequential ASR/Ollama, no downloads or service restart."""
from __future__ import annotations

import importlib.util
import json
import os
import platform
import shutil
import threading
import time
import weakref
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path

import pytest

from lauda import checkpoint, hardware, ollama_runtime, onnx_engine, pipeline, transcribe
from lauda.config import JobOptions
from lauda.utils import sha256_file

pytestmark = pytest.mark.skipif(
    os.environ.get("LAUDA_STAGE_REAL") != "1" or not all(os.environ.get(key) for key in (
        "LAUDA_CPU_TEST_MODEL", "LAUDA_CPU_TEST_MEDIA", "LAUDA_OLLAMA_TEST_MODEL",
    )), reason="RUN-16 opt-in exige LAUDA_STAGE_REAL=1 e pesos/fala/Ollama locais explícitos.",
)


def test_two_real_files_release_models_between_stages(tmp_path, monkeypatch):
    import psutil

    root = Path(__file__).resolve().parents[1]
    spec = importlib.util.spec_from_file_location("run16_resource_monitor", root / "scripts/validate_hardware.py")
    collector = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(collector)
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setattr(checkpoint, "CHECKPOINT_ROOT", tmp_path / "checkpoints")
    source = Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).resolve(strict=True)
    weights = Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve(strict=True)
    source_hash = sha256_file(source)
    references, boundaries = [], []
    native_load = transcribe._load_model
    real_summary, real_title = pipeline.summarize_transcript, pipeline.suggest_title

    def tracked_load(*args):
        model = native_load(*args)
        references.append(weakref.ref(model))
        return model

    def assert_released(stage):
        assert references and all(ref() is None for ref in references), "ASR wrapper retained at Ollama stage"
        boundaries.append({"stage": stage, "asr_wrappers_alive": sum(ref() is not None for ref in references)})

    def unloaded(options, stage):
        deadline = time.monotonic() + 5
        while True:
            entries = ollama_runtime.model_entries(ollama_runtime.request(options, "/api/ps"))
            if not any(entry["name"] == options.ollama_model for entry in entries):
                boundaries.append({"stage": stage, "model_absent_in_ps": True, "models": entries})
                return
            assert time.monotonic() < deadline, "Ollama model still resident before next stage"
            time.sleep(0.1)

    def summary(text, options):
        assert_released("before-summary")
        value = real_summary(text, options)
        unloaded(options, "after-summary")
        return value

    def title(text, options):
        assert_released("before-title")
        value = real_title(text, options)
        unloaded(options, "after-title")
        return value

    monkeypatch.setattr(transcribe, "_load_model", tracked_load)
    monkeypatch.setattr(pipeline, "summarize_transcript", summary)
    monkeypatch.setattr(pipeline, "suggest_title", title)
    log_path = os.environ.get("LAUDA_OLLAMA_TEST_SERVER_LOG")
    log = Path(log_path) if log_path else None
    start_stat = log.stat() if log else None
    evidence = {"started_at": datetime.now(UTC).isoformat(), "os": platform.platform(),
                "hardware": asdict(hardware.detect_hardware()), "samples": [], "boundaries": boundaries,
                "directml": onnx_engine.available(), "source_sha256": source_hash,
                "asr_weights_sha256": sha256_file(weights / "model.bin"),
                "scope": "Dois arquivos de fala sintética; referências Python e ausência em /api/ps observadas. RAM amostrada; não comprova bytes VRAM livres do driver nem pouca memória."}
    for index in range(2):
        media = tmp_path / f"speech-{index}.wav"
        shutil.copyfile(source, media)
        options = JobOptions(
            input_path=media, output_dir=tmp_path / "out", model=str(weights), device="cpu",
            language="en", beam_size=1, cpu_threads=4, summarize=True, auto_title=True,
            processing_profile="auto", ollama_device="auto", ollama_unload=True,
            ollama_host=os.environ.get("LAUDA_OLLAMA_TEST_HOST", "http://127.0.0.1:11434"),
            ollama_model=os.environ["LAUDA_OLLAMA_TEST_MODEL"], ollama_allow_fallback=False,
            ollama_autostart=False, ollama_num_ctx=2048, ollama_timeout=120,
            ollama_title_timeout=60, write_vtt=True, move_original=False,
        )
        if index == 0:
            evidence["options"] = options.to_dict()
            evidence["server"] = ollama_runtime.request(options, "/api/version")
            evidence["models"] = ollama_runtime.request(options, "/api/tags")
        sample = {"events": []}
        monitor = collector.ResourceMonitor(psutil, sample, threading.Event(), 120, 6000, True)
        monitor.start()
        try:
            result = pipeline.process_media(options, progress=monitor.progress, resume=True)
        finally:
            monitor.finish()
        sample["result"] = result.to_dict()
        evidence["samples"].append(sample)
        assert not collector.result_issues(result, options)
        assert not sample["measurement_errors"] and not sample["limit_violations"]
        assert result.processing.device == "cpu" and result.processing.engine == "ctranslate2"
        assert result.processing.effective_options["device"] == "cpu"
        assert result.processing.effective_options["processing_profile"] == "auto"
        assert result.segments and all(0 <= seg.start < seg.end <= result.probe.duration for seg in result.segments)
        assert result.summary.runtime["calls"] and result.processing.title_runtime["calls"]
        for call in result.summary.runtime["calls"] + result.processing.title_runtime["calls"]:
            assert call["device"] == os.environ.get("LAUDA_OLLAMA_EXPECT_DEVICE", "gpu")
            assert call["generation_completed"] and call["unload"]["requested"]
        assert not result.partial_failures, result.partial_failures
        for key in ("srt", "vtt"):
            assert "-->" in Path(result.outputs[key]).read_text(encoding="utf-8")
        unloaded(options, f"after-job-{index}")
    assert len(references) == 2 and all(ref() is None for ref in references)
    assert sha256_file(source) == source_hash
    if log:
        end_stat = log.stat()
        assert end_stat.st_ino == start_stat.st_ino and 0 <= end_stat.st_size - start_stat.st_size <= 2 * 1024**2
        with log.open("rb") as stream:
            stream.seek(start_stat.st_size)
            lines = stream.read(end_stat.st_size - start_stat.st_size).decode("utf-8", errors="replace").splitlines()
        evidence["server_log"] = {"offset_start": start_stat.st_size, "offset_end": end_stat.st_size,
            "lines": [line for line in lines if any(word in line for word in ("using device", "offloaded", "backend", "buffer size"))]}
        adapter = os.environ.get("LAUDA_OLLAMA_EXPECT_ADAPTER")
        if adapter:
            assert any("using device" in line and adapter in line for line in lines)
            assert any("offloaded" in line and "layers to GPU" in line for line in lines)
    evidence["ended_at"] = datetime.now(UTC).isoformat()
    output = Path(os.environ.get("LAUDA_OLLAMA_TEST_OUTPUT", str(tmp_path)))
    output.mkdir(parents=True, exist_ok=True)
    (output / "stage-resources.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
