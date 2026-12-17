"""RUN-15: explicit local models/server; capture only new server-log evidence."""

from __future__ import annotations

import json
import os
import platform
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path

import pytest

from lauda import inference, ollama_runtime, summarize
from lauda.config import JobOptions

pytestmark = pytest.mark.skipif(
    not os.environ.get("LAUDA_OLLAMA_TEST_MODEL"),
    reason="Defina LAUDA_OLLAMA_TEST_MODEL; servidor/pesos devem estar instalados.",
)


@pytest.mark.parametrize("device", ["cpu", "auto"])
def test_real_summary_title_and_server_allocation(tmp_path, device):
    model = os.environ["LAUDA_OLLAMA_TEST_MODEL"]
    options = JobOptions(
        input_path=tmp_path / "unused.wav", output_dir=tmp_path / "out",
        ollama_host=os.environ.get("LAUDA_OLLAMA_TEST_HOST", "http://127.0.0.1:11434"),
        ollama_model=model, ollama_allow_fallback=False, ollama_autostart=False,
        processing_profile="auto", ollama_device=device, cpu_threads=4,
        ollama_num_ctx=2048, ollama_timeout=120, ollama_title_timeout=60,
        ollama_unload=True,
    )
    before = ollama_runtime.diagnose(options)
    assert model in before["models"], "Instale explicitamente os pesos antes do ensaio."
    log_path = os.environ.get("LAUDA_OLLAMA_TEST_SERVER_LOG")
    log = Path(log_path) if log_path else None
    if log:
        assert before["endpoint"]["local"], "Log local não comprova servidor externo."
    start_stat = log.stat() if log else None
    text = (
        "A equipe decidiu criar um aplicativo local para transcrever entrevistas. "
        "Ana revisará as legendas até sexta-feira. Bruno escreverá o manual. "
        "O projeto deve preservar os áudios e exportar resumo, transcrição e legendas."
    )
    started = datetime.now(UTC).isoformat()
    summary = summarize.summarize_transcript(text, options)
    title, reason = summarize.suggest_title(text, options)
    title_runtime = inference.last.get()
    evidence = {
        "started_at": started, "ended_at": datetime.now(UTC).isoformat(),
        "os": platform.platform(), "server": before.get("server"),
        "options": options.to_dict(), "before": before,
        "summary": asdict(summary), "title": title, "title_reason": reason,
        "title_runtime": title_runtime,
        "server_log": {"state": "não fornecido; fabricante/backend não verificáveis"},
    }
    if log and start_stat:
        end_stat = log.stat()
        assert end_stat.st_ino == start_stat.st_ino and end_stat.st_size >= start_stat.st_size, "Log rotacionado; repetir ensaio."
        assert end_stat.st_size - start_stat.st_size <= 2 * 1024**2, "Trecho excede limite; repetir isoladamente."
        with log.open("rb") as stream:
            stream.seek(start_stat.st_size)
            new_log = stream.read(end_stat.st_size - start_stat.st_size).decode("utf-8", errors="replace")
        relevant = [line for line in new_log.splitlines() if any(key in line for key in (
            "using device", "offloaded", "loaded Vulkan backend", "loaded ROCm backend",
            "model buffer size", "compute buffer size", 'msg="gpu memory"',
        ))]
        evidence["server_log"] = {
            "path": str(log), "offset_start": start_stat.st_size, "offset_end": end_stat.st_size,
            "lines": relevant,
            "notice": "Somente bytes novos durante este ensaio; correlacionar com modelo/alocação/resposta. Log compartilhado não exclui outros clientes.",
        }
    output = Path(os.environ.get("LAUDA_OLLAMA_TEST_OUTPUT", str(tmp_path)))
    output.mkdir(parents=True, exist_ok=True)
    (output / f"diagnostics-{device}.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
    assert summary.available and summary.summary.strip(), summary.reason
    assert title, reason
    for stage in (summary.runtime, title_runtime):
        assert stage["calls"]
        for call in stage["calls"]:
            assert call["model"] == model
            assert call["generation_completed"] and call["inference_state"] == "concluída"
            assert call["allocation_state"] == "observada"
            assert call["device"] == ("cpu" if device == "cpu" else os.environ.get("LAUDA_OLLAMA_EXPECT_DEVICE", call["device"]))
            assert call["context_policy"] == "confirmada"
            assert call["details"]["quantization_level"]
            assert "não verificável" in call["vendor"] and "não verificável" in call["backend"]
    adapter = os.environ.get("LAUDA_OLLAMA_EXPECT_ADAPTER")
    if device == "auto" and adapter:
        assert log, "Comprovação de adaptador exige log explícito do servidor."
        lines = evidence["server_log"]["lines"]
        assert any("using device" in line and adapter in line for line in lines)
        assert any("offloaded" in line and "layers to GPU" in line for line in lines)


@pytest.mark.skipif(
    not os.environ.get("LAUDA_OLLAMA_TEST_MIXED_LAYERS"),
    reason="Defina LAUDA_OLLAMA_TEST_MIXED_LAYERS para alocação parcial controlada.",
)
def test_real_controlled_mixed_allocation(tmp_path):
    model = os.environ["LAUDA_OLLAMA_TEST_MODEL"]
    options = JobOptions(
        input_path=tmp_path, output_dir=tmp_path,
        ollama_host=os.environ.get("LAUDA_OLLAMA_TEST_HOST", "http://127.0.0.1:11434"),
        ollama_model=model, ollama_allow_fallback=False, ollama_autostart=False,
    )
    before = ollama_runtime.diagnose(options)
    assert model in before["models"]
    layers = int(os.environ["LAUDA_OLLAMA_TEST_MIXED_LAYERS"])
    assert layers > 0
    evidence = {"server": before.get("server"), "num_gpu_requested": layers, "calls": [],
                "scope": "API real com camadas parciais explícitas; não simula VRAM insuficiente nem altera a política automática do Lauda."}
    output = Path(os.environ.get("LAUDA_OLLAMA_TEST_OUTPUT", str(tmp_path)))
    output.mkdir(parents=True, exist_ok=True)
    try:
        for stage, prompt in (
            ("resumo", 'Resuma em JSON com a chave resumo: Ana revisará as legendas. Bruno escreverá o manual.'),
            ("titulo", 'Crie um título em JSON com a chave titulo para um projeto de transcrição local de entrevistas.'),
        ):
            response = ollama_runtime.request(options, "/api/chat", {
                "model": model, "stream": False, "think": False, "format": "json",
                "keep_alive": "1m", "messages": [{"role": "user", "content": prompt}],
                "options": {"num_gpu": layers, "num_ctx": 2048, "num_thread": 4, "temperature": 0},
            }, timeout=120)
            content = summarize._parse_json_block(response["message"]["content"])
            call = ollama_runtime.execution(options, model, response)
            evidence["calls"].append({"stage": stage, "content": content, "runtime": call})
            assert content.get(stage)
            assert call["generation_completed"]
            assert call["device"] == "misto", call
            assert 0 < call["vram_bytes"] < call["size_bytes"]
    finally:
        evidence["unload"] = ollama_runtime.unload(options, model)
        (output / "diagnostics-mixed.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
