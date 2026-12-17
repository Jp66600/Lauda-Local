"""RUN-14 opt-in: 1/15/60 minutos reais, CPU limitada/padrão, sem downloads."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import wave
from pathlib import Path

import pytest

from lauda.config import JobOptions
from lauda.hardware import detect_hardware
from lauda.limits import ResourceLimits
from lauda.utils import sha256_file

pytestmark = pytest.mark.skipif(
    os.environ.get("LAUDA_LONG_CPU_REAL") != "1"
    or not all(os.environ.get(key) for key in (
        "LAUDA_CPU_TEST_MODEL", "LAUDA_CPU_TEST_MEDIA", "LAUDA_OLLAMA_TEST_MODEL",
    )),
    reason="RUN-14 opt-in: LAUDA_LONG_CPU_REAL=1, pesos/fala/Ollama locais já instalados.",
)
ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("cpu_percent", [25, 100], ids=["cpu-limitada", "cpu-padrao"])
@pytest.mark.parametrize("duration", [60, 900, 3600], ids=["1min", "15min", "60min"])
def test_fala_longa_cpu_com_resumo_titulo_e_memoria_medida(tmp_path, duration, cpu_percent):
    model = Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve(strict=True)
    source = Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).resolve(strict=True)
    assert (model / "model.bin").stat().st_size > 0
    output = Path(os.environ.get("LAUDA_LONG_CPU_OUTPUT", str(tmp_path / "evidence"))).resolve()
    output.mkdir(parents=True, exist_ok=True)
    name = f"{duration}s-cpu{cpu_percent}"
    media = tmp_path / f"{name}.wav"
    with wave.open(str(source), "rb") as original:
        assert original.getnchannels() == 1 and original.getsampwidth() == 2
        data = original.readframes(original.getnframes())
        assert data
        params = original.getparams()
    with wave.open(str(media), "wb") as target:
        target.setparams(params)
        remaining = duration * params.framerate * 2
        while remaining:
            block = data[:remaining]
            target.writeframesraw(block)
            remaining -= len(block)
    options = JobOptions(
        input_path=media, output_dir=tmp_path / "outputs", model=str(model), language="en", beam_size=1,
        temperature=0, asr_chunk_seconds=30, batch_size=0,
        limits=ResourceLimits(cpu_percent=cpu_percent, gpu_percent=0),
        ollama_host=os.environ.get("LAUDA_OLLAMA_TEST_HOST", "http://127.0.0.1:11434"),
        ollama_model=os.environ["LAUDA_OLLAMA_TEST_MODEL"], ollama_allow_fallback=False,
        ollama_num_ctx=2048, ollama_timeout=300, ollama_title_timeout=60,
        processing_profile="cpu_only", ollama_autostart=False,
    )
    config = output / f"{name}-options.json"
    config.write_text(json.dumps(options.to_dict(), indent=2), encoding="utf-8")
    evidence_file = output / f"{name}.json"
    # Limites definidos ANTES da execução, para esta máquina; não simulam 8/16 GB.
    command = [sys.executable, str(ROOT / "scripts/validate_hardware.py"), "--run",
               "--case", "cpu-cpu", "--input", str(media), "--options-json", str(config),
               "--max-seconds", "600", "--max-ram-mb", "6000", "--output", str(evidence_file)]
    completed = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=660,
                               env={**os.environ, "LAUDA_OFFLINE": "1", "HF_HUB_OFFLINE": "1",
                                    "HF_HUB_DISABLE_TELEMETRY": "1", "PYTHONUTF8": "1"})
    evidence = json.loads(evidence_file.read_text(encoding="utf-8"))
    evidence["fixture"] = {"source_sha256": sha256_file(source), "media_sha256": sha256_file(media),
                           "model_sha256": sha256_file(model / "model.bin"),
                           "description": "Fala sintética repetida; não mede precisão em conversa natural.",
                           "installed_ram_gb": detect_hardware().ram_gb}
    evidence_file.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
    assert completed.returncode == 0, completed.stdout + completed.stderr
    assert evidence["status"] == "aprovado", evidence.get("reason")
    sample = evidence["samples"][0]
    assert sample["memory_samples"] > 0 and sample["peak_worker_rss_bytes"] > 0
    assert sample["peak_ollama_rss_bytes"] > 0
    assert sample["peak_combined_rss_bytes"] < 6000 * 1024**2
    assert sample["elapsed_seconds"] <= 600
    assert sample["audio_duration_seconds"] == duration
    assert sample["execution_to_audio_ratio"] > 0
    assert sample["execution_to_audio_ratio"] == pytest.approx(sample["elapsed_seconds"] / duration)
    result = sample["result"]
    assert result["text"].strip() and result["segments"]
    assert result["processing"]["device"] == "cpu"
    assert result["processing"]["batch_size"] == 0
    assert result["summary"]["available"] and result["processing"]["title_runtime"]["calls"]
    assert any(e["stage"] == "title" for e in sample["events"])
    assert not sample["limit_violations"] and not sample["measurement_errors"]
    for stage in ("asr", "summarize", "title"):
        assert any(t["name"] == stage and t["seconds"] > 0 for t in sample["stage_timings"])
    assert all(0 <= s["start"] < s["end"] <= duration for s in result["segments"])
