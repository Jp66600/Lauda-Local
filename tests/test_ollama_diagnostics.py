"""RUN-15: do not turn discovery or a malformed allocation into GPU proof."""

from datetime import datetime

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
