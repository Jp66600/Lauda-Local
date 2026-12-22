"""Perfil CPU: contratos sem modelos e ensaio opt-in com pesos/fala locais."""

from __future__ import annotations

import json
import os
import subprocess
import zipfile
from pathlib import Path

import pytest

from lauda.config import JobOptions
from lauda.ffmpeg_tools import resolve_tools
from lauda.hardware import HardwareInfo, select_runtime
from lauda.pipeline import process_media
from lauda.serialize import from_json_dict, to_json_dict


@pytest.mark.parametrize("has_cuda", [False, True])
def test_perfil_cpu_prevalece_sobre_cuda_e_sobrevive_serializacao(tmp_path, has_cuda):
    options = JobOptions(
        input_path=tmp_path / "a.wav", output_dir=tmp_path,
        processing_profile="cpu_only", device="cuda", ollama_device="auto", cpu_threads=2,
    )
    restored = JobOptions.from_dict(options.to_dict())
    hw = HardwareInfo(has_cuda, int(has_cuda), "GPU" if has_cuda else None, 8, 8, 16, "Windows")
    runtime = select_runtime(requested_device=restored.effective_device, hardware=hw)
    assert restored.effective_device == restored.effective_ollama_device == "cpu"
    assert restored.effective_cpu_threads == 2
    assert runtime.device == "cpu" and runtime.engine == "ctranslate2"


def test_threads_registradas_e_resultado_legado_continuam_compativeis():
    from tests_helpers import make_result

    result = make_result("Olá")
    result.processing.cpu_threads = 2
    payload = to_json_dict(result)
    assert from_json_dict(payload).processing.cpu_threads == 2
    del payload["processing"]["cpu_threads"]
    assert from_json_dict(payload).processing.cpu_threads == 0


@pytest.mark.skipif(
    not (os.environ.get("LAUDA_CPU_TEST_MODEL") and os.environ.get("LAUDA_CPU_TEST_MEDIA")),
    reason="Ensaio opt-in: informe LAUDA_CPU_TEST_MODEL e LAUDA_CPU_TEST_MEDIA locais; não baixa pesos.",
)
@pytest.mark.parametrize("video", [False, True], ids=["audio", "video"])
@pytest.mark.parametrize("ollama_enabled", [False, True], ids=["sem-ollama", "ollama-ausente"])
def test_inferencia_asr_cpu_offline_com_todos_os_formatos(tmp_path, monkeypatch, video, ollama_enabled):
    """Inferência ASR real; serviço ausente não homologa resumo/título."""
    model = Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve(strict=True)
    source = Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).resolve(strict=True)
    assert (model / "model.bin").stat().st_size > 0
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_DISABLE_TELEMETRY", "1")
    if video:
        target = tmp_path / "fala.mp4"
        subprocess.run([
            resolve_tools().ffmpeg, "-y", "-v", "error", "-f", "lavfi", "-i",
            "color=c=black:s=64x64:r=10", "-i", str(source), "-shortest",
            "-c:v", "mpeg4", "-c:a", "aac", str(target),
        ], check=True, capture_output=True, timeout=30)
        source = target
    options = JobOptions(
        input_path=source, output_dir=tmp_path / "out", model=str(model),
        device="cuda", processing_profile="cpu_only", cpu_threads=2,
        language="auto", beam_size=1, write_vtt=True, summarize=ollama_enabled,
        auto_title=ollama_enabled, ollama_host="http://127.0.0.1:1",
        ollama_autostart=False,
    )
    result = process_media(options, resume=False)
    assert result.text.strip() and result.segments
    assert result.processing.device == "cpu"
    assert result.processing.cpu_threads == 2
    assert result.processing.effective_options["processing_profile"] == "cpu_only"
    assert all(0 <= segment.start < segment.end for segment in result.segments)
    assert not any(failure.startswith("Transcrição:") for failure in result.partial_failures)
    for key in ("report.txt", "transcript.txt", "data.json", "srt", "vtt", "zip"):
        assert Path(result.outputs[key]).stat().st_size > 0
    payload = json.loads(Path(result.outputs["data.json"]).read_text(encoding="utf-8"))
    assert payload["processing"]["device"] == "cpu"
    assert payload["text"] == result.text
    report = Path(result.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "Somente CPU" in report and "Threads ASR" in report
    srt = Path(result.outputs["srt"]).read_text(encoding="utf-8")
    vtt = Path(result.outputs["vtt"]).read_text(encoding="utf-8")
    assert "-->" in srt and vtt.startswith("WEBVTT") and "-->" in vtt
    expected_words = " ".join(segment.text for segment in result.segments).split()
    for subtitles in (srt, vtt.removeprefix("WEBVTT\n")):
        text = " ".join(
            " ".join(block.splitlines()[2:])
            for block in subtitles.strip().split("\n\n")
        )
        assert text.split() == expected_words
    assert zipfile.is_zipfile(result.outputs["zip"])
    assert not result.summary.available
    if ollama_enabled:
        assert any(failure.startswith("Resumo:") for failure in result.partial_failures)
        assert any(failure.startswith("Nome da pasta:") for failure in result.partial_failures)


@pytest.mark.skipif(
    not (
        os.environ.get("LAUDA_CPU_TEST_MODEL")
        and os.environ.get("LAUDA_CPU_TEST_MEDIA")
        and os.environ.get("LAUDA_OLLAMA_TEST_MODEL")
    ),
    reason=(
        "Ensaio opt-in: informe LAUDA_CPU_TEST_MODEL, LAUDA_CPU_TEST_MEDIA "
        "e LAUDA_OLLAMA_TEST_MODEL locais; não baixa pesos."
    ),
)
@pytest.mark.parametrize("video", [False, True], ids=["audio", "video"])
def test_inferencia_cpu_completa_asr_e_ollama_real(tmp_path, monkeypatch, video):
    """Ponta a ponta CPU only com ASR + resumo + título reais em Ollama CPU."""
    model = Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve(strict=True)
    source = Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).resolve(strict=True)
    ollama_model = os.environ["LAUDA_OLLAMA_TEST_MODEL"]
    assert (model / "model.bin").stat().st_size > 0
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_DISABLE_TELEMETRY", "1")
    if video:
        target = tmp_path / "fala.mp4"
        subprocess.run([
            resolve_tools().ffmpeg, "-y", "-v", "error", "-f", "lavfi", "-i",
            "color=c=black:s=64x64:r=10", "-i", str(source), "-shortest",
            "-c:v", "mpeg4", "-c:a", "aac", str(target),
        ], check=True, capture_output=True, timeout=30)
        source = target
    options = JobOptions(
        input_path=source,
        output_dir=tmp_path / "out",
        model=str(model),
        device="cuda",
        ollama_device="auto",
        processing_profile="cpu_only",
        cpu_threads=2,
        language="auto",
        beam_size=1,
        write_vtt=True,
        summarize=True,
        auto_title=True,
        ollama_host=os.environ.get("LAUDA_OLLAMA_TEST_HOST", "http://127.0.0.1:11434"),
        ollama_model=ollama_model,
        ollama_allow_fallback=False,
        ollama_autostart=False,
        ollama_num_ctx=2048,
        ollama_think="off",
        ollama_timeout=120,
        ollama_title_timeout=60,
        move_original=False,
    )
    result = process_media(options, resume=False)
    assert result.text.strip() and result.segments
    assert result.partial_failures == []
    assert result.processing.device == "cpu"
    assert result.processing.cpu_threads == 2
    assert result.processing.effective_options["processing_profile"] == "cpu_only"
    assert options.effective_ollama_device == "cpu"
    assert result.summary.available is True
    assert (result.summary.summary or "").strip()
    summary_calls = result.summary.runtime.get("calls") or []
    title_calls = result.processing.title_runtime.get("calls") or []
    assert summary_calls and title_calls
    for call in [*summary_calls, *title_calls]:
        assert call["requested_device"] == "cpu"
        assert call["device"] == "cpu"
        assert call["cpu_policy"] == "confirmada"
        assert call["vram_bytes"] == 0
        assert call["generation_completed"] is True
        assert call["model"] == ollama_model
    for key in ("report.txt", "transcript.txt", "data.json", "srt", "vtt", "zip"):
        assert Path(result.outputs[key]).stat().st_size > 0
    assert zipfile.is_zipfile(result.outputs["zip"])
    payload = json.loads(Path(result.outputs["data.json"]).read_text(encoding="utf-8"))
    assert payload["processing"]["device"] == "cpu"
    assert payload["summary"]["available"] is True
    assert payload["summary"]["runtime"]["calls"]
    assert payload["processing"]["title_runtime"]["calls"]
    report = Path(result.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "Somente CPU" in report and "Threads ASR" in report
    assert "dispositivo: cpu" in report and "CPU no título" in report
    srt = Path(result.outputs["srt"]).read_text(encoding="utf-8")
    vtt = Path(result.outputs["vtt"]).read_text(encoding="utf-8")
    expected_words = " ".join(segment.text for segment in result.segments).split()
    for subtitles in (srt, vtt.removeprefix("WEBVTT\n")):
        text = " ".join(
            " ".join(block.splitlines()[2:])
            for block in subtitles.strip().split("\n\n")
        )
        assert text.split() == expected_words
    evidence_dir = os.environ.get("LAUDA_CPU_EVIDENCE_DIR")
    if evidence_dir:
        out_dir = Path(evidence_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        kind = "video" if video else "audio"
        (out_dir / f"cpu-only-{kind}.json").write_text(
            json.dumps(result.to_dict(), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
