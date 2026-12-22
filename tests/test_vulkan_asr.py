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


@pytest.mark.parametrize("vendor", ["amd", "intel"])
def test_automatico_escolhe_vulkan_pronto_e_matriz_concorda(tmp_path, monkeypatch, vendor):
    local_runtime(tmp_path, monkeypatch)
    gpu = Gpu(vendor, "GPU de teste", 8, False)
    hw = hardware.HardwareInfo(False, 0, None, None, 8, 32, "Windows", (gpu,))
    monkeypatch.setattr("lauda.onnx_engine.available", lambda: (False, "onnxruntime sem DirectML"))
    choice = hardware.select_runtime(hardware=hw, requested_model="small", models_dir=tmp_path)
    matrix = hardware.asr_compatibility_matrix(hw, models_dir=tmp_path)
    entry = next(item for item in matrix["models"] if item["model"] == "small")
    assert choice.device == entry["expected_device"] == "vulkan"
    assert choice.engine == entry["engine"] == "vulkan"
    assert choice.model == "small" and entry["installed"]
    assert entry["est_vram_gb"] == vulkan_asr.VRAM_GB["small"]
    assert matrix["recommended_model"] == "small"
    assert "automaticamente" in " ".join(choice.notes)


def test_automatico_respeita_cpu_nvidia_pesos_motor_e_vram(tmp_path, monkeypatch):
    local_runtime(tmp_path, monkeypatch)
    monkeypatch.setattr("lauda.onnx_engine.available", lambda: (False, "indisponível"))
    hw = rx580()
    def select(**kwargs):
        return hardware.select_runtime(hardware=hw, requested_model="small", models_dir=tmp_path, **kwargs)
    assert select(requested_device="cpu").device == "cpu"
    assert select(limits=ResourceLimits(gpu_percent=0)).device == "cpu"
    assert select(limits=ResourceLimits(vram_percent=10)).device == "cpu"
    nvidia = hardware.HardwareInfo(True, 1, "NVIDIA", 8, 8, 32, "Windows", (Gpu("nvidia", "NVIDIA", 8, False),))
    assert hardware.select_runtime(hardware=nvidia, models_dir=tmp_path).device == "cuda"
    assert hardware.select_runtime(hardware=hardware.HardwareInfo(False, 0, None, None, 8, 32, "Windows"), models_dir=tmp_path).device == "cpu"
    vulkan_asr.model_path(tmp_path, "small").unlink()
    choice = select()
    assert choice.device == "cpu" and "faltam os pesos" in " ".join(choice.notes)
    exe = vulkan_asr.binary(tmp_path)
    assert exe is not None
    exe.unlink()
    assert select().device == "cpu" and "falta preparar o motor" in " ".join(select().notes)
    options = JobOptions(input_path=tmp_path, output_dir=tmp_path, processing_profile="cpu_only", device="auto")
    assert options.effective_device == "cpu"


def test_falha_vulkan_automatico_retorna_cpu_com_aviso_mas_explicito_propaga(tmp_path, monkeypatch):
    from lauda import transcribe as transcription

    local_runtime(tmp_path, monkeypatch)
    monkeypatch.setattr(transcription, "detect_hardware", rx580)
    def fail(*args, **kwargs):
        raise RuntimeError("backend Vulkan ausente")
    monkeypatch.setattr(vulkan_asr, "transcribe", fail)
    def load(options, **kwargs):
        assert options.effective_device == "cpu"
        return object(), hardware.RuntimeChoice("cpu", "int8", "small", "CPU", [])
    monkeypatch.setattr(transcription, "load_model_with_fallback", load)
    monkeypatch.setattr(transcription, "_run_transcription", lambda model, choice, *a, **k: choice)
    options = JobOptions(input_path=tmp_path, output_dir=tmp_path, models_dir=tmp_path, device="auto")
    result = transcription.transcribe_audio(tmp_path / "audio.wav", options)
    assert result.device == "cpu" and "ASR Vulkan falhou" in " ".join(result.notes)
    from dataclasses import replace
    with pytest.raises(RuntimeError, match="backend Vulkan ausente"):
        transcription.transcribe_audio(tmp_path / "audio.wav", replace(options, device="vulkan"))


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


@pytest.mark.parametrize("word_timestamps", [True, False])
def test_word_timestamps_keep_phrases_as_segments(tmp_path, monkeypatch, word_timestamps):
    """Um segmento por palavra fazia a diarização inventar um falante por palavra."""
    import wave

    wav = tmp_path / "audio.wav"
    with wave.open(str(wav), "wb") as target:
        target.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        target.writeframes(b"\0\0" * 32000)
    local_runtime(tmp_path, monkeypatch)
    seen = []

    def invoke(args, **kwargs):
        seen.append(args)
        tokens = [{"text": t, "offsets": {"from": a, "to": b}, "id": 20, "p": 0.9}
                  for t, a, b in ((" Bom", 0, 400), (" dia", 400, 900), (" equipe", 900, 1800))]
        Path(args[args.index("-of") + 1]).with_suffix(".json").write_text(json.dumps({"transcription": [
            {"text": " Bom dia equipe", "offsets": {"from": 0, "to": 1800}, "tokens": tokens}]}), encoding="utf-8")
        return "using Vulkan0 backend Radeon RX 580 Series"

    monkeypatch.setattr(vulkan_asr, "_invoke", invoke)
    options = JobOptions(input_path=wav, output_dir=tmp_path, models_dir=tmp_path, model="small", device="vulkan",
                         vad=False, word_timestamps=word_timestamps)
    choice = hardware.RuntimeChoice("vulkan", "ggml", "small", "Radeon RX 580 Series", [])
    result = vulkan_asr.transcribe(wav, options, choice)
    assert not {"-ml", "--max-len", "-sow", "--split-on-word"} & set(seen[0]) and "-ojf" in seen[0]
    assert [s.text for s in result.segments] == ["Bom dia equipe"]
    assert [w.word for w in result.segments[0].words] == (["Bom", "dia", "equipe"] if word_timestamps else [])
    # GI-78: tradução direta para inglês é opt-in também no whisper.cpp.
    options.asr_translate = True
    vulkan_asr.transcribe(wav, options, choice)
    assert "-tr" not in seen[0] and "-tr" in seen[1]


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
