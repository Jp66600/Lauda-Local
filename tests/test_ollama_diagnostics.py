"""RUN-15: do not turn discovery or a malformed allocation into GPU proof."""

from datetime import datetime
from unittest.mock import Mock
from urllib.error import URLError

import pytest

from lauda import ollama_runtime
from lauda.config import JobOptions


def options(tmp_path, **values):
    return JobOptions(input_path=tmp_path, output_dir=tmp_path, ollama_model="chosen:1", **values)


@pytest.mark.parametrize("models", [None, {}, [None], [42], [{"name": "chosen:1", "details": [], "size": 100, "size_vram": 0}]])
def test_malformed_ps_cannot_confirm_loading(tmp_path, monkeypatch, models):
    monkeypatch.setattr(ollama_runtime, "request", lambda *_: {"models": models})
    result = ollama_runtime.execution(options(tmp_path), "chosen:1", {"done": True})
    assert result["device"] == "desconhecido"
    assert result["allocation_state"] == "não verificável"
    assert result["inference_state"] == "concluída"
    assert result["reason"]


@pytest.mark.parametrize("vram,device", [(0, "cpu"), (50, "misto"), (100, "gpu"), (None, "desconhecido")])
def test_allocation_is_separate_from_inference(tmp_path, monkeypatch, vram, device):
    monkeypatch.setattr(ollama_runtime, "request", lambda *_: {"models": [
        {"name": "chosen:1", "size": 100, "size_vram": vram},
    ]})
    result = ollama_runtime.execution(options(tmp_path), "chosen:1", {"done": True})
    assert result["device"] == device
    assert result["allocation_state"] == ("observada" if vram is not None else "não verificável")
    assert result["inference_state"] == "concluída"
    assert datetime.fromisoformat(result["observed_at"]).tzinfo is not None
    assert "não verificável" in result["vendor"]
    assert "outro cliente" in result["observation_notice"]


def test_unrelated_loaded_model_does_not_make_preferred_ready(tmp_path, monkeypatch):
    def request(_, route, *args):
        return {
            "/api/version": {"version": "fixture"},
            "/api/tags": {"models": [{"name": "other:1"}]},
            "/api/ps": {"models": [{"name": "other:1", "size": 100, "size_vram": 100}]},
        }[route]

    monkeypatch.setattr(ollama_runtime, "request", request)
    result = ollama_runtime.diagnose(options(tmp_path, ollama_allow_fallback=False))
    selected = result["selected_models"][0]
    assert selected["requested"] == "chosen:1"
    assert selected["state"] == "não instalado"
    assert selected["inference_state"] == "não testada"
    assert selected["allocation"] is None


def test_external_diagnosis_does_not_inspect_client_capacity(tmp_path, monkeypatch):
    def request(_, route, *args):
        if route == "/api/version":
            return {"version": "fixture"}
        if route == "/api/show":
            return {"model_info": {}, "details": {"quantization_level": "Q4_K_M"}}
        return {"models": [{"name": "chosen:1", "size": 100, "size_vram": 50}]}

    monkeypatch.setattr(ollama_runtime, "request", request)
    monkeypatch.setattr(ollama_runtime, "local_capacity", lambda: pytest.fail("Client is not server telemetry"))
    result = ollama_runtime.diagnose(options(tmp_path, ollama_host="http://server.example"))
    selected = result["selected_models"][0]
    assert selected["state"] == "carregado"
    assert selected["inference_state"] == "não testada"
    assert selected["allocation"]["device"] == "misto"
    assert result["assessments"][0]["capacity"] == {}
    assert "não verificável" in result["server_gpu"]


@pytest.mark.parametrize("host,binary,error,status", [
    ("http://127.0.0.1:11434", "/fixture/ollama", URLError(ConnectionRefusedError(111, "recusada")), "service_stopped"),
    ("http://localhost:11434", None, ConnectionRefusedError(111, "recusada"), "not_installed"),
    ("http://[::1]:11434", "/fixture/ollama", ConnectionRefusedError(111, "recusada"), "service_stopped"),
    ("http://server.example:11434", None, URLError(ConnectionRefusedError(111, "recusada")), "unreachable_external"),
    ("http://127.0.0.1:11434", "/fixture/ollama", TimeoutError("prazo"), "timeout"),
    ("http://server.example:11434", None, TimeoutError("prazo"), "timeout"),
])
def test_estado_claro_e_uma_consulta_quando_socket_falha(tmp_path, monkeypatch, host, binary, error, status):
    query = Mock(side_effect=error)
    find = Mock(return_value=binary)
    monkeypatch.setattr(ollama_runtime, "request", query)
    monkeypatch.setattr(ollama_runtime, "find_local_binary", find)
    monkeypatch.setattr(ollama_runtime, "recommend_ollama_models", lambda **_: {})
    result = ollama_runtime.diagnose(options(tmp_path, ollama_host=host))
    assert result["status_code"] == status
    assert result["available"] is False
    assert result["binary_found"] is bool(binary)
    assert result["can_start_local"] is (status == "service_stopped")
    assert result["user_message"] and "urlopen" not in result["user_message"]
    assert len(result["errors"]) == query.call_count == 1
    assert result["technical_detail"] == str(error)
    if "server.example" in host:
        find.assert_not_called()


@pytest.mark.parametrize("host", ["file:///tmp/ollama", "http://user:secret@localhost", "http://localhost:bad", "http://localhost:0"])
def test_endpoint_invalido_nao_inspeciona_nem_conecta(tmp_path, monkeypatch, host):
    query = Mock()
    find = Mock()
    monkeypatch.setattr(ollama_runtime, "request", query)
    monkeypatch.setattr(ollama_runtime, "find_local_binary", find)
    result = ollama_runtime.diagnose(options(tmp_path, ollama_host=host))
    assert result["status_code"] == "invalid_endpoint"
    assert result["can_start_local"] is False
    query.assert_not_called()
    find.assert_not_called()


def test_api_invalida_nao_e_classificada_como_servico_parado(tmp_path, monkeypatch):
    monkeypatch.setattr(ollama_runtime, "request", lambda *_: {})
    monkeypatch.setattr(ollama_runtime, "find_local_binary", lambda: "/fixture/ollama")
    monkeypatch.setattr(ollama_runtime, "recommend_ollama_models", lambda **_: {})
    result = ollama_runtime.diagnose(options(tmp_path))
    assert result["status_code"] == "api_error"
    assert result["can_start_local"] is False
    assert len(result["errors"]) == 3


def test_descobre_instalacao_padrao_windows_sem_executar(tmp_path, monkeypatch):
    import subprocess

    monkeypatch.setattr(ollama_runtime.sys, "platform", "win32")
    monkeypatch.setattr(ollama_runtime.shutil, "which", lambda _: None)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    monkeypatch.delenv("ProgramFiles", raising=False)
    binary = tmp_path / "Programs/Ollama/ollama.exe"
    binary.parent.mkdir(parents=True)
    binary.touch()
    monkeypatch.setattr(subprocess, "Popen", lambda *_a, **_k: pytest.fail("Discovery must not run a process"))
    assert ollama_runtime.find_local_binary() == str(binary.resolve())


def startup_diagnosis(status="service_stopped", *, local=True):
    return {
        "endpoint": {"local": local}, "status_code": status, "available": status == "ready",
        "can_start_local": local and status == "service_stopped", "binary_path": "/fixture/ollama",
        "user_message": "Estado do Ollama", "technical_detail": "conexão recusada",
    }


def test_start_local_confirma_api_e_preserva_daemon(tmp_path, monkeypatch):
    from lauda import ollama_service

    monkeypatch.setattr(ollama_service, "diagnose", Mock(side_effect=[startup_diagnosis(), startup_diagnosis("ready")]))
    monkeypatch.setattr(ollama_service, "request", lambda *_a, **_k: {"version": "fixture"})
    process = Mock()
    spawn = Mock(return_value=process)
    monkeypatch.setattr(ollama_service.subprocess, "Popen", spawn)
    result = ollama_service.start_local(options(tmp_path, ollama_host="http://[::1]:12345"))
    assert result["ok"] is True
    args, kwargs = spawn.call_args
    assert args[0] == ["/fixture/ollama", "serve"]
    assert kwargs["env"]["OLLAMA_HOST"] == "http://[::1]:12345"
    assert kwargs["stdin"] == ollama_service.subprocess.DEVNULL
    assert kwargs["stdout"] == ollama_service.subprocess.DEVNULL
    process.terminate.assert_not_called()
    process.kill.assert_not_called()
    process.wait.assert_not_called()


@pytest.mark.parametrize("status,local", [("ready", True), ("not_installed", True), ("unreachable_external", False), ("ready", False), ("api_error", True)])
def test_start_nao_reinicia_servico_e_recusa_destino_externo(tmp_path, monkeypatch, status, local):
    from lauda import ollama_service

    monkeypatch.setattr(ollama_service, "diagnose", lambda *_a, **_k: startup_diagnosis(status, local=local))
    spawn = Mock()
    monkeypatch.setattr(ollama_service.subprocess, "Popen", spawn)
    result = ollama_service.start_local(options(tmp_path))
    assert result["ok"] is (status == "ready" and local)
    spawn.assert_not_called()


@pytest.mark.parametrize("mode", ["crash", "permission", "timeout", "cancel"])
def test_start_falha_com_detalhe_e_limpa_so_processo_criado(tmp_path, monkeypatch, mode):
    import threading

    from lauda import ollama_service, runner

    cancel = threading.Event()
    monkeypatch.setattr(ollama_service, "diagnose", lambda *_a, **_k: startup_diagnosis())
    process = Mock()
    process.poll.return_value = 1 if mode == "crash" else None

    def spawn(*_a, **kwargs):
        if mode == "permission":
            raise PermissionError("permissão negada")
        kwargs["stderr"].write(b"fixture: porta ocupada")
        return process

    def query(*_a, **_k):
        if mode == "cancel":
            cancel.set()
        raise ConnectionRefusedError("recusada")

    killed = Mock()
    monkeypatch.setattr(ollama_service.subprocess, "Popen", spawn)
    monkeypatch.setattr(ollama_service, "request", query)
    monkeypatch.setattr(runner, "_kill", killed)
    result = ollama_service.start_local(options(tmp_path), cancel=cancel, wait=0 if mode == "timeout" else 1)
    assert result["ok"] is False
    assert result["diagnosis"]["technical_detail"] == ("permissão negada" if mode == "permission" else "fixture: porta ocupada")
    assert bool(result.get("cancelled")) is (mode == "cancel")
    if mode in ("cancel", "timeout"):
        killed.assert_called_once_with(process)
