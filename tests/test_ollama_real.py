"""Inferência opt-in com Ollama real já instalado; nenhum mock, pull ou autostart."""

from __future__ import annotations

import json
import os
import subprocess
from dataclasses import asdict
from pathlib import Path

import pytest

from lauda import inference, ollama_runtime, summarize
from lauda.config import JobOptions

pytestmark = pytest.mark.skipif(
    not os.environ.get("LAUDA_OLLAMA_TEST_MODEL"),
    reason="Defina LAUDA_OLLAMA_TEST_MODEL para inferência real com servidor e pesos existentes.",
)

TEXT = (
    "A equipe decidiu desenvolver um aplicativo local para transcrever entrevistas. "
    "O áudio deve permanecer no computador. Ana vai revisar as legendas até sexta-feira. "
    "Bruno vai preparar o manual e testar a exportação. O resumo deve destacar decisões, "
    "responsáveis e próximos passos."
)
MISSING = "lauda-run11-inexistente:fixture"


def real_options(tmp_path, **kw):
    values = {
        "input_path": tmp_path / "a.wav", "output_dir": tmp_path / "out",
        "ollama_host": os.environ.get("LAUDA_OLLAMA_TEST_HOST", "http://127.0.0.1:11434"),
        "ollama_model": os.environ["LAUDA_OLLAMA_TEST_MODEL"],
        "ollama_allow_fallback": False, "ollama_autostart": False,
        "processing_profile": "cpu_only", "cpu_threads": 4,
        "ollama_num_ctx": 2048, "ollama_timeout": 120, "ollama_title_timeout": 60,
    }
    values.update(kw)
    options = JobOptions(**values)
    names, reason = summarize.list_models(options)
    assert names is not None, reason
    assert os.environ["LAUDA_OLLAMA_TEST_MODEL"] in names, "Instale explicitamente o modelo antes do ensaio."
    assert MISSING not in names
    return options


def save_evidence(tmp_path, name, data):
    root = Path(os.environ.get("LAUDA_OLLAMA_TEST_OUTPUT", str(tmp_path)))
    root.mkdir(parents=True, exist_ok=True)
    (root / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


@pytest.mark.parametrize("case", ["off", "on", "reserva", "longo"])
def test_resumo_e_titulo_reais_cpu(tmp_path, case):
    patch = {}
    text = TEXT
    if case == "on":
        patch["ollama_think"] = "max"
    elif case == "reserva":
        patch.update(ollama_model=MISSING, ollama_allow_fallback=True, ollama_fallback_model=os.environ["LAUDA_OLLAMA_TEST_MODEL"])
    elif case == "longo":
        text *= 10
        patch["ollama_num_ctx"] = 1024
    options = real_options(tmp_path, **patch)
    summary = summarize.summarize_transcript(text, options)
    title, reason = summarize.suggest_title(text, options)
    runtime = inference.last.get()
    save_evidence(tmp_path, case, {"server": ollama_runtime.request(options, "/api/version"), "options": options.to_dict(), "summary": asdict(summary), "title": title, "title_reason": reason, "title_runtime": runtime})
    assert summary.available and summary.summary.strip(), summary.reason
    assert title, reason
    assert runtime["budget_seconds"] == 60
    for stage in (summary.runtime, runtime):
        assert stage["calls"]
        for call in stage["calls"]:
            assert call["model"] == os.environ["LAUDA_OLLAMA_TEST_MODEL"]
            assert call["device"] == "cpu" and call["cpu_policy"] == "confirmada"
            assert call["generation_completed"]
            assert call["context_policy"] == "confirmada"
            assert call["fallback"] is (case == "reserva")
    assert all(c["think"] is (case == "on") for c in summary.runtime["calls"])
    assert all(c["think"] is False for c in runtime["calls"])
    if case == "longo":
        assert len(summary.runtime["calls"]) > 2


@pytest.mark.parametrize("allow", [False, True], ids=["reserva-proibida", "ambos-ausentes"])
def test_modelo_real_ausente_retorna_orientacao_sem_inferencia(tmp_path, allow):
    options = real_options(tmp_path, ollama_model=MISSING, ollama_allow_fallback=allow, ollama_fallback_model=MISSING)
    result = summarize.summarize_transcript(TEXT, options)
    title, reason = summarize.suggest_title(TEXT, options)
    save_evidence(tmp_path, f"ausente-{allow}", {"summary": asdict(result), "title": title, "title_reason": reason, "title_runtime": inference.last.get()})
    assert not result.available and not result.runtime["calls"]
    assert title is None and "ollama pull" in reason
    assert "ollama pull" in result.reason


def test_inferencia_real_com_dispositivo_automatico(tmp_path):
    options = real_options(tmp_path, processing_profile="auto", ollama_device="auto")
    result = summarize.summarize_transcript(TEXT, options)
    save_evidence(tmp_path, "automatico", {"summary": asdict(result)})
    assert result.available, result.reason
    assert result.runtime["calls"][-1]["generation_completed"]
    assert result.runtime["calls"][-1]["device"] in ("cpu", "gpu", "misto")


@pytest.mark.skipif(
    not (os.environ.get("LAUDA_CPU_TEST_MODEL") and os.environ.get("LAUDA_CPU_TEST_MEDIA")),
    reason="Pipeline real também exige LAUDA_CPU_TEST_MODEL e LAUDA_CPU_TEST_MEDIA locais.",
)
@pytest.mark.parametrize("video", [False, True], ids=["audio", "video"])
def test_pipeline_real_cpu_asr_resumo_titulo_e_formatos(tmp_path, monkeypatch, video):
    from lauda.ffmpeg_tools import resolve_tools
    from lauda.pipeline import process_media

    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    source = Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).resolve(strict=True)
    original = source.read_bytes()
    if video:
        target = tmp_path / "fala.mp4"
        subprocess.run([
            resolve_tools().ffmpeg, "-y", "-v", "error", "-f", "lavfi", "-i",
            "color=c=black:s=64x64:r=10", "-i", str(source), "-shortest", "-c:v", "mpeg4", "-c:a", "aac", str(target),
        ], check=True, capture_output=True, timeout=30)
        source = target
    options = real_options(tmp_path, input_path=source, model=str(Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve(strict=True)), device="cuda", summarize=True, auto_title=True, write_vtt=True, beam_size=1, move_original=False)
    result = process_media(options, resume=False)
    save_evidence(tmp_path, f"pipeline-{'video' if video else 'audio'}", result.to_dict())
    assert result.text.strip() and result.segments and not result.partial_failures
    assert result.summary.available and result.summary.summary.strip()
    assert result.processing.device == "cpu"
    assert result.processing.title_runtime["calls"]
    for call in result.summary.runtime["calls"] + result.processing.title_runtime["calls"]:
        assert call["device"] == "cpu" and call["generation_completed"]
    for key in ("report.txt", "transcript.txt", "data.json", "srt", "vtt", "zip"):
        assert Path(result.outputs[key]).stat().st_size > 0
    payload = json.loads(Path(result.outputs["data.json"]).read_text(encoding="utf-8"))
    assert payload["summary"]["runtime"]["calls"]
    assert payload["processing"]["title_runtime"]["calls"]
    assert Path(os.environ["LAUDA_CPU_TEST_MEDIA"]).read_bytes() == original
