"""RUN-35 (GI-39): matriz de compatibilidade ASR e recomendações Ollama por hardware."""

from __future__ import annotations

from lauda import electron_bridge, gpu_bench, ollama_runtime, onnx_engine
from lauda.config import JobOptions
from lauda.gpus import Gpu
from lauda.hardware import HardwareInfo, asr_compatibility_matrix
from lauda.limits import ResourceLimits

RX580 = Gpu("amd", "Radeon RX 580 Series", 8.0, False)
LOW_VRAM_AMD = Gpu("amd", "Radeon RX 550", 2.0, False)
INTEL_IGPU = Gpu("intel", "Intel(R) UHD Graphics 630", 1.0, True)
RTX3060 = Gpu("nvidia", "NVIDIA GeForce RTX 3060", 12.0, False)
GTX_2GB = Gpu("nvidia", "NVIDIA GeForce GTX 1050", 2.0, False)


def _hw(gpus: tuple[Gpu, ...], *, cuda: bool = False, ram_gb: float = 32.0, cores: int = 8) -> HardwareInfo:
    return HardwareInfo(
        has_cuda=cuda,
        cuda_device_count=1 if cuda else 0,
        gpu_name=gpus[0].name if (cuda and gpus) else None,
        gpu_vram_gb=gpus[0].vram_gb if (cuda and gpus) else None,
        cpu_count=cores * 2,
        ram_gb=ram_gb,
        platform="Windows 11 (AMD64)",
        gpus=gpus,
        physical_cores=cores,
    )


def _by_model(matrix: dict) -> dict[str, dict]:
    return {item["model"]: item for item in matrix["models"]}


def test_rx580_sem_directml_explica_cada_modelo_sem_falsas_promessas(tmp_path, monkeypatch):
    monkeypatch.setattr(onnx_engine, "available", lambda: (False, "sem directml"))
    hw = _hw((RX580,))
    matrix = asr_compatibility_matrix(hw, models_dir=tmp_path)
    by = _by_model(matrix)

    assert matrix["recommended_model"] == "small"
    assert matrix["gpu_recommended_model"] == "large-v3-turbo"
    for m in ("medium", "large-v3", "distil-large-v3"):
        assert by[m]["expected_device"] == "cpu"
        assert by[m]["has_onnx_build"] is False
        assert by[m]["gpu_compatible"] is False
        if m == "distil-large-v3":
            assert "Sem integração DirectML homologada" in by[m]["reason"]
        else:
            assert by[m]["gpu_state"] == "setup_required"
            assert by[m]["gpu_action"] == "setup_vulkan"

    for m in ("tiny", "base", "small", "large-v3-turbo"):
        assert by[m]["expected_device"] == "cpu"
        assert by[m]["has_onnx_build"] is True
        assert by[m]["directml_capable"] is True
        assert by[m]["gpu_state"] == "setup_required"
        assert "GPU compatível" in by[m]["device_badge"]


def test_rx580_com_directml_aguardando_e_com_medicao_favoravel(tmp_path, monkeypatch):
    monkeypatch.setattr(onnx_engine, "available", lambda: (True, ""))
    monkeypatch.setattr("lauda.theme.PREFS_PATH", tmp_path / "ui.json")
    hw = _hw((RX580,))

    pending = asr_compatibility_matrix(hw, models_dir=tmp_path)
    by_pending = _by_model(pending)
    assert pending["recommended_model"] == "large-v3-turbo"
    assert by_pending["large-v3-turbo"]["expected_device"] == "cpu"
    assert by_pending["large-v3-turbo"]["gpu_compatible"] is True
    assert "Aguardando medição CPU vs DirectML" in by_pending["large-v3-turbo"]["reason"]
    assert by_pending["medium"]["gpu_action"] == "setup_vulkan"

    gpu_bench.save(
        gpu_bench.BenchResult(
            gpu=RX580.name,
            model="large-v3-turbo",
            onnx_speed=9.4,
            ctranslate2_speed=4.2,
            measured_at="2026-12-18 15:00",
        )
    )
    won = asr_compatibility_matrix(hw, models_dir=tmp_path)
    by_won = _by_model(won)
    assert by_won["large-v3-turbo"]["expected_device"] == "directml"
    assert by_won["large-v3-turbo"]["engine"] == "onnx"
    assert by_won["large-v3-turbo"]["device_badge"] == "GPU RX 580"
    assert by_won["medium"]["expected_device"] == "cpu"


def test_pouca_vram_sinaliza_insuficiencia_e_cuda_usa_gpu(tmp_path, monkeypatch):
    monkeypatch.setattr(onnx_engine, "available", lambda: (True, ""))
    monkeypatch.setattr("lauda.theme.PREFS_PATH", tmp_path / "ui.json")

    low_amd = _by_model(asr_compatibility_matrix(_hw((LOW_VRAM_AMD,)), models_dir=tmp_path))
    assert low_amd["large-v3-turbo"]["reason_code"] == "insufficient_vram"
    assert "VRAM insuficiente" in low_amd["large-v3-turbo"]["reason"]
    assert low_amd["small"]["reason_code"] == "awaiting_benchmark"

    igpu = _by_model(asr_compatibility_matrix(_hw((INTEL_IGPU,)), models_dir=tmp_path))
    assert igpu["tiny"]["reason_code"] == "insufficient_vram"

    cuda_matrix = asr_compatibility_matrix(_hw((RTX3060,), cuda=True), models_dir=tmp_path)
    by_cuda = _by_model(cuda_matrix)
    assert cuda_matrix["recommended_model"] == "large-v3-turbo"
    assert by_cuda["large-v3"]["expected_device"] == "cuda"
    assert by_cuda["large-v3"]["device_badge"] == "GPU CUDA"

    small_cuda = asr_compatibility_matrix(_hw((GTX_2GB,), cuda=True), models_dir=tmp_path)
    by_small_cuda = _by_model(small_cuda)
    assert small_cuda["recommended_model"] == "small"
    assert by_small_cuda["large-v3"]["reason_code"] == "insufficient_vram"
    assert by_small_cuda["small"]["expected_device"] == "cuda"


def test_maquina_sem_gpu_e_estado_local_instalado(tmp_path, monkeypatch):
    monkeypatch.setattr(onnx_engine, "available", lambda: (False, "sem directml"))
    # Cria pesos ONNX para tiny e pesos CTranslate2 simulados via cache local.
    onnx_dir = onnx_engine.model_dir_for(tmp_path, "tiny")
    (onnx_dir / "onnx").mkdir(parents=True)
    for f in ("config.json", "tokenizer.json", "preprocessor_config.json", "onnx/encoder_model.onnx", "onnx/decoder_model_merged.onnx"):
        (onnx_dir / f).write_text("ok", encoding="utf-8")

    ct2_cache = tmp_path / "models--Systran--faster-whisper-small" / "snapshots" / "rev1"
    ct2_cache.mkdir(parents=True)
    (ct2_cache.parent.parent / "refs").mkdir()
    (ct2_cache.parent.parent / "refs" / "main").write_text("rev1", encoding="utf-8")
    for f in ("model.bin", "config.json", "tokenizer.json"):
        (ct2_cache / f).write_text("ok", encoding="utf-8")

    cpu_matrix = asr_compatibility_matrix(
        _hw((), ram_gb=16.0),
        models_dir=tmp_path,
        limits=ResourceLimits(cpu_percent=60, ram_percent=50, gpu_percent=60, vram_percent=80),
    )
    by_cpu = _by_model(cpu_matrix)
    assert cpu_matrix["recommended_model"] == "small"
    assert cpu_matrix["gpu_recommended_model"] is None
    assert by_cpu["small"]["installed"] is True
    assert by_cpu["small"]["local_state"] == "instalado"
    assert by_cpu["medium"]["installed"] is False
    assert by_cpu["medium"]["local_state"] == "download necessário"
    assert by_cpu["tiny"]["device_badge"] == "Somente CPU"


def test_recomendacoes_ollama_rx580_cpu_e_cuda():
    rx580_recs = ollama_runtime.recommend_ollama_models(
        _hw((RX580,), ram_gb=32.0),
        installed_models=["qwen3:8b"],
        current_model="qwen3:14b",
    )
    assert rx580_recs["recommended_model"] == "qwen3:8b"
    assert rx580_recs["current_fit"] == "Misto GPU+RAM"
    assert "Excede os 8,0 GB de VRAM" in rx580_recs["current_warning"]
    by = {entry["model"]: entry for entry in rx580_recs["catalog"]}
    assert by["qwen3:8b"]["fit"] == "Cabe na VRAM"
    assert by["qwen3:8b"]["recommended"] is True
    assert by["qwen3:8b"]["installed"] is True
    assert by["qwen3:4b"]["fit"] == "Cabe na VRAM"
    assert by["qwen3:4b"]["recommended"] is True
    assert by["qwen3:14b"]["fit"] == "Misto GPU+RAM"

    cpu_recs = ollama_runtime.recommend_ollama_models(
        _hw((), ram_gb=8.0),
        installed_models=[],
        current_model="qwen3:14b",
    )
    assert cpu_recs["recommended_model"] == "qwen3:1.7b"
    assert cpu_recs["current_fit"] == "CPU"
    assert "RAM" in cpu_recs["current_warning"]
    by_cpu = {entry["model"]: entry for entry in cpu_recs["catalog"]}
    assert by_cpu["qwen3:0.6b"]["recommended"] is True
    assert by_cpu["qwen3:1.7b"]["recommended"] is True
    assert by_cpu["qwen3:8b"]["fit"] == "CPU"

    cuda_recs = ollama_runtime.recommend_ollama_models(
        _hw((RTX3060,), cuda=True, ram_gb=32.0),
        current_model="qwen3:8b",
    )
    assert cuda_recs["current_fit"] == "Cabe na VRAM"
    assert cuda_recs["current_warning"] == ""


def test_hardware_info_expoe_matriz_e_catalogo_no_hardware_real(tmp_path):
    opts = JobOptions(input_path=tmp_path, output_dir=tmp_path, ollama_host="http://127.0.0.1:1")
    payload = electron_bridge.hardware_info(opts)
    assert len(payload["asr_compatibility"]["models"]) == 7
    assert payload["asr_compatibility"]["recommended_model"] in ("tiny", "base", "small", "large-v3-turbo")
    assert len(payload["ollama_recommendations"]["catalog"]) >= 5
    assert payload["ollama_recommendations"]["recommended_model"]
