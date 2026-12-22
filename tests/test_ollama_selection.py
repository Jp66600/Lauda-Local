"""RUN-11: seleção, memória e evidências sem baixar modelos nos testes padrão."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from lauda import inference, ollama_runtime, pipeline, summarize
from lauda.config import JobOptions


@pytest.fixture
def ollama_server():
    class Handler(BaseHTTPRequestHandler):
        names = ["gpt-oss:20b", "qwen3:0.6b"]
        calls = []
        fail = set()

        def log_message(self, *_):
            pass

        def send(self, value, code=200):
            raw = json.dumps(value).encode()
            self.send_response(code)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            if self.path == "/api/tags":
                self.send({"models": [{"name": name, "size": 500_000_000} for name in self.names]})
            elif self.path == "/api/ps":
                self.send({"models": [{"name": "qwen3:0.6b", "size": 800_000_000, "size_vram": 0, "context_length": 1024}]})
            else:
                self.send({"version": "fixture"})

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            self.calls.append((self.path, body))
            if self.path == "/api/show":
                self.send({"model_info": {"qwen3.context_length": 32768}, "details": {"quantization_level": "Q4_K_M"}})
            elif self.path == "/api/chat":
                if body["model"] in self.fail:
                    self.send({"error": "model requires more system memory"}, 500)
                else:
                    self.send({"model": body["model"], "done": True, "message": {"content": '{"resumo":"Resumo breve.","titulo":"Projeto de transcrição local"}'}})
            else:
                self.send({"done": True})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}", Handler
    server.shutdown()
    server.server_close()
    thread.join(timeout=2)


def options(tmp_path, host, **kw):
    return JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out", ollama_host=host, **kw)


def test_pedido_sem_tag_carrega_a_tag_instalada(tmp_path, ollama_server):
    host, handler = ollama_server
    result = summarize.summarize_transcript("Texto.", options(tmp_path, host, ollama_model="qwen3", ollama_allow_fallback=False))
    assert result.available and result.model == "qwen3:0.6b"
    assert not result.runtime["calls"][0]["fallback"]
    assert [body["model"] for route, body in handler.calls if route == "/api/chat"] == ["qwen3:0.6b"]


def test_reserva_registra_raciocinio_efetivo_e_motivo_da_carga(tmp_path, ollama_server):
    host, handler = ollama_server
    handler.fail = {"gpt-oss:20b"}
    result = summarize.summarize_transcript("Texto.", options(tmp_path, host, ollama_model="gpt-oss:20b", ollama_fallback_model="qwen3:0.6b"))
    assert result.available and result.model == "qwen3:0.6b"
    assert result.runtime["calls"][0]["think"] is False
    assert "more system memory" in result.runtime["failures"][0]["reason"]
    assert "reserva" in result.reason.lower()


def test_texto_longo_mantem_reserva_que_carregou(tmp_path, ollama_server):
    host, handler = ollama_server
    handler.fail = {"gpt-oss:20b"}
    result = summarize.summarize_transcript("Uma frase da entrevista. " * 100, options(tmp_path, host, ollama_model="gpt-oss:20b", ollama_fallback_model="qwen3:0.6b", ollama_num_ctx=1024))
    assert result.available
    models = [body["model"] for route, body in handler.calls if route == "/api/chat"]
    assert models.count("gpt-oss:20b") == 1
    assert len(models) > 3 and set(models[1:]) == {"qwen3:0.6b"}
    assert all(call["context_requested"] == 1024 for call in result.runtime["calls"])


def test_reserva_listada_que_nao_carrega_retorna_diagnostico(tmp_path, ollama_server):
    host, handler = ollama_server
    handler.fail = {"gpt-oss:20b", "qwen3:0.6b"}
    result = summarize.summarize_transcript("Texto.", options(tmp_path, host, ollama_model="gpt-oss:20b", ollama_fallback_model="qwen3:0.6b"))
    assert not result.available
    assert len(result.runtime["failures"]) == 2
    assert "more system memory" in result.reason and "contexto" in result.reason
    assert [body["model"] for route, body in handler.calls if route == "/api/chat"] == ["gpt-oss:20b", "qwen3:0.6b"]
    assert all(route != "/api/pull" for route, _ in handler.calls)


def test_contexto_divergente_e_troca_no_titulo_ficam_visiveis(tmp_path, ollama_server):
    host, handler = ollama_server
    handler.fail = {"gpt-oss:20b"}
    title, reason = summarize.suggest_title("A equipe planeja um projeto local de transcrição de entrevistas com revisão de legendas e exportação dos relatórios na próxima semana.", options(tmp_path, host, ollama_model="gpt-oss:20b", ollama_fallback_model="qwen3:0.6b", ollama_num_ctx=2048, ollama_title_timeout=30))
    assert title and "qwen3:0.6b" in reason
    runtime = inference.last.get()
    assert runtime["budget_seconds"] == 30
    assert runtime["calls"][0]["context_policy"] == "divergente"


@pytest.mark.parametrize("patch", [{"ollama_model": ""}, {"ollama_model": "bad model"}, {"ollama_fallback_model": None}, {"ollama_think": 1}])
def test_opcoes_python_recusam_modelos_e_raciocinio_invalidos(tmp_path, patch):
    with pytest.raises(ValueError):
        options(tmp_path, "http://localhost:11434", **patch)


def test_avaliacao_separa_pesos_estimados_alocacao_e_capacidade_remota(tmp_path, ollama_server, monkeypatch):
    host, _ = ollama_server
    monkeypatch.setattr(ollama_runtime, "local_capacity", lambda: {"ram_available_bytes": 100_000_000, "vram_total_bytes": 200_000_000})
    result = ollama_runtime.assess_model(options(tmp_path, host), "qwen3:0.6b")
    assert result["weights_bytes"] == 500_000_000
    assert result["context_max_tokens"] == 32768
    assert result["fit"] == "risco de memória"
    assert "estimativa" in result["notice"]
    assert result["loaded"]["size_bytes"] == 800_000_000
    external = options(tmp_path, "https://example.test")
    monkeypatch.setattr(ollama_runtime, "request", lambda *_args, **_kw: {})
    result = ollama_runtime.assess_model(external, "qwen3:0.6b")
    assert result["capacity"] == {} and result["fit"] == "não verificável"


@pytest.mark.parametrize("retry", [False, True], ids=["pipeline", "repetir-titulo"])
def test_resumo_curto_nao_impede_titulo_quando_transcricao_tem_assunto(tmp_path, ollama_server, monkeypatch, tone_wav, retry):
    from tests_helpers import make_result

    from lauda.serialize import write_json
    from lauda.transcribe import TranscriptionOutput
    from lauda.types import SegmentInfo, SummaryInfo

    host, handler = ollama_server
    text = "A equipe planeja um projeto local de transcrição de entrevistas com revisão de legendas e exportação dos relatórios na próxima semana."
    opts = options(tmp_path, host, ollama_model="qwen3:0.6b", auto_title=True, summarize=True)
    if retry:
        saved = tmp_path / "a.data.json"
        result = make_result(text)
        result.summary = SummaryInfo(available=True, summary="Resumo breve.")
        write_json(saved, result)
        opts.postprocess_from = str(saved)
        opts.summarize = False
    else:
        opts.input_path = tone_wav
        monkeypatch.setattr(pipeline, "transcribe_audio", lambda *_a, **_kw: TranscriptionOutput(text=text, segments=[SegmentInfo(id=0, start=0, end=1, text=text)]))
    result = pipeline.process_media(opts, resume=False)
    assert result.processing.title_runtime["calls"]
    assert not any(f.startswith("Nome da pasta:") for f in result.partial_failures)
    title_calls = [b for route, b in handler.calls if route == "/api/chat" and 'titulo' in b["messages"][-1]["content"]]
    assert len(title_calls) == 1
