"""O coletor não pode aprovar medições incompletas ou fora dos limites."""

from __future__ import annotations

import importlib.util
import json
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from tests_helpers import make_result

SPEC = importlib.util.spec_from_file_location(
    "validate_hardware", Path(__file__).resolve().parents[1] / "scripts/validate_hardware.py"
)
collector = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(collector)


def fake_psutil(*, fail=False):
    class Process:
        pid = 1

        def children(self, **_):
            return []

        def is_running(self):
            return True

        def memory_info(self):
            if fail:
                raise PermissionError("medição recusada")
            return SimpleNamespace(rss=1024)

    return SimpleNamespace(Process=Process, process_iter=lambda _: [], Error=OSError,
                           NoSuchProcess=ProcessLookupError)


@pytest.mark.parametrize("failure_kind", ["prazo", "medicao", "validacao"])
def test_coletor_recusa_aprovacao_sem_medicao_ou_apos_prazo(tmp_path, monkeypatch, failure_kind):
    from lauda import environment_check, hardware, ollama_runtime, runner

    monkeypatch.setattr(environment_check, "check_environment", lambda _: {
        "ready": True, "ollama": {"endpoint": {"local": True}},
    })
    monkeypatch.setattr(ollama_runtime, "diagnose", lambda _: {})
    monkeypatch.setattr(hardware, "detect_hardware", lambda: hardware.HardwareInfo(
        False, 0, None, 2, 2, 16, "fixture"
    ))
    monkeypatch.setattr(collector.subprocess, "check_output", lambda *a, **kw: b"{}".decode())
    monkeypatch.setitem(sys.modules, "psutil", fake_psutil(fail=failure_kind == "medicao"))
    if failure_kind == "validacao":
        def invalid(*_):
            raise OSError("Artefato sem permissão de leitura")
        monkeypatch.setattr(collector, "result_issues", invalid)
    result = make_result("Fala local")
    def run(*a, **kw):
        time.sleep(0.03)  # Completa antes do primeiro tick de 100 ms do coletor antigo.
        return result, []
    monkeypatch.setattr(runner, "run_with_recovery", run)
    output = tmp_path / "evidence.json"
    monkeypatch.setattr(sys, "argv", [
        "validate_hardware.py", "--run", "--case", "no-ollama", "--input", str(tmp_path / "a.wav"),
        "--max-seconds", "0.001" if failure_kind == "prazo" else "1", "--max-ram-mb", "10",
        "--output", str(output),
    ])
    assert collector.main() == 1
    sample = json.loads(output.read_text(encoding="utf-8"))["samples"][0]
    assert sample["status"] == "falhou"
    if failure_kind == "medicao":
        assert sample["measurement_errors"]
    elif failure_kind == "prazo":
        assert "prazo" in sample["limit_violations"]
    else:
        assert "sem permissão" in sample["reason"]


@pytest.mark.parametrize("raw", ["0", "-1", "nan", "inf"])
def test_limites_de_aceite_invalidos_sao_recusados(raw, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["validate_hardware.py", "--max-seconds", raw])
    with pytest.raises(SystemExit) as exc:
        collector.main()
    assert exc.value.code == 2


def test_memoria_nao_duplica_ollama_que_ja_esta_na_arvore_do_worker():
    child = SimpleNamespace(pid=2, memory_info=lambda: SimpleNamespace(rss=200),
                            parents=lambda: [own],
                            info={"name": "ollama.exe", "memory_info": SimpleNamespace(rss=200)})
    runner = SimpleNamespace(pid=4, memory_info=lambda: SimpleNamespace(rss=400),
                             parents=lambda: [server], info={"name": "ollama.exe"})
    server = SimpleNamespace(pid=3, info={"name": "ollama.exe"},
                             parents=list,
                             children=lambda **_: [runner],
                             memory_info=lambda: SimpleNamespace(rss=300))
    own = SimpleNamespace(pid=1, children=lambda **_: [child],
                          memory_info=lambda: SimpleNamespace(rss=100))
    psutil = SimpleNamespace(Process=lambda: own, process_iter=lambda _: [child, server, runner],
                            NoSuchProcess=ProcessLookupError)
    assert collector.process_memory(psutil, True) == (300, 700)
    assert collector.process_memory(psutil, False) == (300, 0)
    assert [p.pid for p in collector.ollama_roots(psutil)] == [2, 3]


def test_pico_combinado_e_por_etapa_usa_amostras_simultaneas(monkeypatch):
    values = iter([(100, 900), (900, 0)])
    monkeypatch.setattr(collector, "ollama_roots", lambda *_: [])
    monkeypatch.setattr(collector, "process_memory", lambda *a: next(values))
    sample = {"events": [], "status": "aprovado"}
    monitor = collector.ResourceMonitor(None, sample, threading.Event(), 10, 10, True)
    monitor.progress("asr", 0.2, "transcrevendo")
    monitor.capture()
    monitor.progress("summarize", 0.9, "resumindo")
    monitor.capture()
    assert sample["peak_combined_rss_bytes"] == 1000  # Não soma picos de instantes diferentes.
    assert sample["stages"]["asr"]["peak_combined_rss_bytes"] == 1000
    assert sample["stages"]["summarize"]["peak_combined_rss_bytes"] == 900


def test_violacao_de_ram_sobrevive_ao_fim_com_sucesso_do_worker(monkeypatch):
    monkeypatch.setattr(collector, "ollama_roots", lambda *_: [])
    monkeypatch.setattr(collector, "process_memory", lambda *a: (20 * 1024**2, 0))
    sample, cancel = {"events": [], "status": "aprovado"}, threading.Event()
    monitor = collector.ResourceMonitor(None, sample, cancel, 10, 1, True)
    monitor.start()
    sample["status"] = "aprovado"  # Mesmo se o worker vencer a corrida com cancelamento.
    monitor.finish()
    assert cancel.is_set() and sample["status"] == "falhou"
    assert sample["limit_violations"] == ["RAM"]


def test_aviso_de_cpu_e_janelas_nao_recusa_resultado_completo(tmp_path):
    from lauda.config import JobOptions
    result = make_result("Fala completa")
    result.partial_failures = ["GPU desligada nos limites de uso: processando na CPU.",
                               "ASR em janelas independentes de 30s; contexto não atravessa janelas."]
    artifact = tmp_path / "output"
    artifact.write_text("resultado", encoding="utf-8")
    result.outputs = dict.fromkeys(("report.txt", "transcript.txt", "data.json", "srt", "vtt", "zip"), str(artifact))
    opts = JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path)
    assert collector.result_issues(result, opts) == []
    assert collector.result_issues(result, JobOptions.from_dict({**opts.to_dict(), "auto_title": True}))


def test_correlacao_de_log_exige_novos_bytes_adaptador_e_offload(tmp_path):
    log = tmp_path / "ollama.log"
    log.write_text("using device Vulkan0: Radeon RX 580 Series\noffloaded 29/29 layers to GPU\n", encoding="utf-8")
    before = log.stat()
    ok, reason, _ = collector.correlate_server_log(log, before, "Radeon RX 580 Series")
    assert not ok and "Adaptador" in reason

    with log.open("a", encoding="utf-8") as handle:
        handle.write("using device Vulkan0: Radeon RX 580 Series\noffloaded 29/29 layers to GPU\n")
    ok, reason, info = collector.correlate_server_log(log, before, "Radeon RX 580 Series")
    assert ok and reason == "ok" and info is not None and len(info["lines"]) == 2

    log.write_text("truncated", encoding="utf-8")
    ok, reason, _ = collector.correlate_server_log(log, before, "Radeon RX 580 Series")
    assert not ok and "truncado" in reason

    runtimes = collector.collect_runtimes()
    assert "faster-whisper" in runtimes and "onnx_providers" in runtimes
