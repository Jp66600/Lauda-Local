"""RUN-53: seleção, parsing, ausência de rede e encerramento de subprocesso real."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from lauda import hardware, model_manager, vulkan_asr
from lauda.config import JobOptions
from lauda.gpus import Gpu
from lauda.limits import ResourceLimits


def rx580():
    return hardware.HardwareInfo(False, 0, None, None, 16, 32, "Windows", (Gpu("amd", "Radeon RX 580 Series", 8, False),), 8)


def local_runtime(root, monkeypatch):
    monkeypatch.setattr(vulkan_asr, "MODELS", {"small": ("ggml-small.bin", 4)})
    exe = root / "whisper.cpp" / ("whisper-cli.exe" if os.name == "nt" else "whisper-cli")
    exe.parent.mkdir(parents=True)
    exe.write_bytes(b"test")
    target = vulkan_asr.model_path(root, "small")
    target.parent.mkdir(parents=True)
    target.write_bytes(b"ggml")
    monkeypatch.delenv("LAUDA_WHISPER_CPP", raising=False)


def test_selection_is_explicit_offline_and_respects_limits(tmp_path, monkeypatch):
    local_runtime(tmp_path, monkeypatch)
    monkeypatch.setattr(hardware, "detect_hardware", rx580)
    choice = hardware.select_runtime(requested_device="vulkan", requested_model="small", models_dir=tmp_path)
    assert choice.engine == "vulkan" and choice.device == "vulkan" and choice.on_gpu
    cpu = hardware.select_runtime(requested_device="vulkan", requested_model="small", models_dir=tmp_path,
                                  limits=ResourceLimits(gpu_percent=0))
    assert cpu.device == "cpu"
    with pytest.raises(ValueError, match="limite de VRAM"):
        hardware.select_runtime(requested_device="vulkan", requested_model="small", models_dir=tmp_path,
                                limits=ResourceLimits(vram_percent=10))
    vulkan_asr.model_path(tmp_path, "small").write_bytes(b"x")
    with pytest.raises(ValueError, match="pesos GGML"):
        hardware.select_runtime(requested_device="vulkan", requested_model="small", models_dir=tmp_path)


def test_three_states_and_inventory_never_execute_or_download(tmp_path, monkeypatch):
    monkeypatch.delenv("LAUDA_WHISPER_CPP", raising=False)
    monkeypatch.setattr(vulkan_asr.shutil, "which", lambda _: None)
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: pytest.fail("consulta executou um processo"))
    def matrix(device="auto"):
        return hardware.asr_compatibility_matrix(rx580(), models_dir=tmp_path, requested_device=device, directml_available=False)
    by = {x["model"]: x for x in matrix()["models"]}
    assert by["small"]["gpu_state"] == "setup_required"
    assert by["small"]["gpu_action"] == "setup_vulkan"
    assert by["distil-large-v3"]["gpu_state"] == "cpu_only"
    local_runtime(tmp_path, monkeypatch)
    entry = next(x for x in matrix("vulkan")["models"] if x["model"] == "small")
    assert entry["gpu_state"] == "ready" and entry["expected_device"] == "vulkan"
    assert entry["installed"] and "Vulkan" in entry["device_badge"]
    vulkan_asr.model_path(tmp_path, "small").unlink()
    entry = next(x for x in matrix()["models"] if x["model"] == "small")
    assert entry["gpu_action"] == "download_vulkan"


def test_parse_unicode_words_control_tokens_and_offset():
    def token(text, start, end, token_id=20):
        return {"text": text, "offsets": {"from": start, "to": end}, "id": token_id, "p": 0.9}
    data = {"transcription": [{"text": " Ciência útil!", "offsets": {"from": 0, "to": 1000}, "tokens": [
        token("[_BEG_]", 0, 0, 50364), token(" Ci", 0, 100), token("ência", 100, 300),
        token(" útil", 400, 900), token("!", 900, 1000),
    ]}]}
    result = vulkan_asr.parse_segments(data, offset=30, words=True)
    assert result[0].text == "Ciência útil!"
    assert [w.word for w in result[0].words] == ["Ciência", "útil!"]
    assert result[0].words[1].end == 31
    data["transcription"][0]["offsets"]["to"] = float("nan")
    with pytest.raises(ValueError, match="Tempo inválido"):
        vulkan_asr.parse_segments(data)


def test_gpu_verification_rejects_enumeration_and_wrong_adapter():
    vulkan_asr.verify_gpu("Radeon RX 580 Series\nwhisper_backend_init_gpu: using Vulkan0 backend", "Radeon RX 580 Series")
    with pytest.raises(RuntimeError, match="CPU recusado"):
        vulkan_asr.verify_gpu("Found 1 Vulkan devices: Radeon RX 580 Series\nusing CPU backend", "Radeon RX 580 Series")
    with pytest.raises(RuntimeError, match="placa esperada"):
        vulkan_asr.verify_gpu("using Vulkan0 backend\nIntel Arc", "Radeon RX 580 Series")


def test_directml_benchmark_requires_explicit_weights_before_loading(tmp_path, monkeypatch):
    from lauda import gpu_bench

    monkeypatch.setattr(hardware, "inspect_asr_model_local", lambda *a, **k: (False, tmp_path, ["model.bin"], None))
    options = JobOptions(input_path=tmp_path / "missing.wav", output_dir=tmp_path, models_dir=tmp_path)
    with pytest.raises(FileNotFoundError, match="Baixe explicitamente"):
        gpu_bench.run(options.input_path, options, "RX 580")


def test_real_subprocess_drains_stderr_and_timeout_kills(tmp_path):
    result = vulkan_asr._invoke([sys.executable, "-c", "import sys;sys.stderr.write('x'*200000)"],
                                timeout=10, progress=None, label="teste")
    assert len(result) == 200000
    with pytest.raises(RuntimeError, match="8 MiB"):
        vulkan_asr._invoke([sys.executable, "-c", "import sys;sys.stdout.write('x'*(9*1024**2))"],
                           timeout=10, progress=None, label="teste")
    marker = tmp_path / "pid.json"
    code = f"import os,time,json;from pathlib import Path;Path({str(marker)!r}).write_text(json.dumps(os.getpid()));time.sleep(30)"
    with pytest.raises(subprocess.TimeoutExpired):
        vulkan_asr._invoke([sys.executable, "-c", code], timeout=1, progress=None, label="teste")
    import psutil
    assert not psutil.pid_exists(json.loads(marker.read_text()))


def test_download_and_uninstall_are_explicit_and_confined(tmp_path, monkeypatch):
    monkeypatch.delenv("LAUDA_OFFLINE", raising=False)
    monkeypatch.setattr(vulkan_asr, "MODELS", {"small": ("ggml-small.bin", 4)})
    spec = model_manager.RemoteFileSpec("https://example.invalid/ggml", "ggml-small.bin", 4)
    monkeypatch.setattr(model_manager, "_resolve_hf_repo_files", lambda *a, **k: ("revision", [spec]))
    def download(specs, staging, **kwargs):
        p = staging / "model.part"
        p.write_bytes(b"ggml")
        return [(spec, p)]
    monkeypatch.setattr(model_manager, "_download_specs_to_staging", download)
    options = JobOptions(input_path=tmp_path, output_dir=tmp_path, models_dir=tmp_path / "models")
    assert model_manager.install_model("asr-vulkan", "small", options)["ok"]
    assert vulkan_asr.installed(options.models_dir, "small")
    assert model_manager.uninstall_model("asr-vulkan", "small", options)["freed_bytes"] == 4
    assert not vulkan_asr.installed(options.models_dir, "small")
    with pytest.raises(ValueError):
        model_manager.install_model("asr-vulkan", "../../outside", options)


@pytest.mark.skipif(os.environ.get("LAUDA_VULKAN_REAL") != "1", reason="Ensaio GPU opt-in; sem downloads.")
def test_real_pipeline_preserves_media_words_and_outputs(tmp_path, monkeypatch):
    from lauda.pipeline import process_media
    from lauda.utils import sha256_file

    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    media = Path(os.environ["LAUDA_VULKAN_MEDIA"]).resolve(strict=True)
    models = Path(os.environ["LAUDA_VULKAN_MODELS"]).resolve(strict=True)
    before = sha256_file(media)
    result = process_media(JobOptions(input_path=media, output_dir=tmp_path, models_dir=models,
        model="small", device="vulkan", language="pt", beam_size=1, cpu_threads=6,
        word_timestamps=True, write_vtt=True, summarize=False, auto_title=False), resume=False)
    assert result.processing.engine == "vulkan" and result.processing.device == "vulkan"
    assert result.text and all(s.words for s in result.segments)
    import wave
    with wave.open(str(media), "rb") as source:
        duration = source.getnframes() / source.getframerate()
    assert all(0 <= w.start <= w.end <= duration + 0.1 for s in result.segments for w in s.words)
    assert Path(result.outputs["data.json"]).is_file()
    assert Path(result.outputs["srt"]).is_file()
    assert sha256_file(media) == before
