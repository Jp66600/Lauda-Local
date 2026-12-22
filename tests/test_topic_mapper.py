"""Testes do mapeador temático dedicado via Ollama (GI-48 / RUN-44)."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from test_search_index import _write_work

from lauda import search_index, topic_mapper
from lauda.config import JobOptions


def test_pick_topic_model_prefere_modelo_leve_sem_embeddings_e_sem_download():
    opts = JobOptions(input_path=Path("."), output_dir=Path("."), ollama_model="qwen3:14b")
    chosen, reason = topic_mapper.pick_topic_model(opts, ["nomic-embed-text:latest", "qwen3:14b", "qwen3:0.6b"])
    assert chosen == "qwen3:0.6b"
    assert reason == "ok"

    # Modelo explícito de embeddings é recusado com mensagem clara
    opts_embed = JobOptions(input_path=Path("."), output_dir=Path("."), ollama_topic_model="nomic-embed-text:latest")
    chosen_e, reason_e = topic_mapper.pick_topic_model(opts_embed, ["nomic-embed-text:latest", "qwen3:0.6b"])
    assert chosen_e is None
    assert "embeddings" in reason_e

    # Modelo dedicado ausente não inventa download
    opts_missing = JobOptions(input_path=Path("."), output_dir=Path("."), ollama_topic_model="gemma3:1b")
    chosen_m, reason_m = topic_mapper.pick_topic_model(opts_missing, ["qwen3:0.6b"])
    assert chosen_m is None
    assert "não está instalado" in reason_m


def test_build_topic_map_agrupa_assuntos_entre_trabalhos_com_ancoras(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(tmp_path / "profile"))
    out = tmp_path / "saida"
    proj = {
        "id": "p-fin",
        "name": "Financeiro",
        "description": "",
        "keywords": ["Orçamento", "Dashfull"],
        "replacements": [],
        "meeting_preset_id": None,
    }
    dp1 = _write_work(
        out / "Reuniao_A",
        "ra",
        title="Comitê de Dezembro",
        date_iso="2026-12-10T10:00:00-03:00",
        project=proj,
        segments=[
            {"id": 0, "start": 10.0, "end": 18.0, "speaker": "Ana", "text": "Vamos revisar o orçamento de TI."},
            {"id": 1, "start": 30.0, "end": 36.0, "speaker": "Ana", "text": "A integração com o Dashfull entra em janeiro."},
        ],
    )
    dp2 = _write_work(
        out / "Reuniao_B",
        "rb",
        title="Revisão Trimestral",
        date_iso="2026-12-14T15:00:00-03:00",
        project=proj,
        segments=[
            {"id": 0, "start": 45.0, "end": 52.0, "speaker": "Bruno", "text": "Fechamos o orçamento aprovado para nuvem."},
        ],
    )

    chat_requests: list[dict] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            if self.path == "/api/tags":
                body = json.dumps({"models": [{"name": "qwen3:0.6b"}, {"name": "qwen3:14b"}]}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(404)
            self.end_headers()

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            raw = json.loads(self.rfile.read(length).decode("utf-8"))
            if self.path == "/api/chat":
                chat_requests.append(raw)
                prompt = raw["messages"][-1]["content"]
                if "Comitê de Dezembro" in prompt:
                    content = json.dumps(
                        {
                            "temas": [
                                {"tema": "Orçamento de TI", "ancora": "Orçamento", "inicio": "00:10", "fim": "00:18", "resumo": "Revisão do orçamento de TI."},
                                {"tema": "Integração Dashfull", "ancora": "Dashfull", "inicio": "00:30", "fim": "00:36", "resumo": "Entrada do Dashfull em janeiro."},
                            ]
                        }
                    )
                else:
                    content = json.dumps(
                        {
                            "temas": [
                                {"tema": "Orçamento de Nuvem", "ancora": "Orçamento", "inicio": "00:45", "fim": "00:52", "resumo": "Aprovação do orçamento de nuvem."},
                            ]
                        }
                    )
                resp = {"model": "qwen3:0.6b", "message": {"content": content}}
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(resp).encode())
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"{}")

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        opts = JobOptions(
            input_path=Path("."),
            output_dir=out,
            ollama_host=f"http://127.0.0.1:{server.server_address[1]}",
            ollama_model="qwen3:14b",
            ollama_topic_model="qwen3:0.6b",
            ollama_unload=False,
        )
        res = topic_mapper.build_topic_map([out], opts, include_history=False)
        assert res["ok"] is True
        assert res["model"] == "qwen3:0.6b"
        assert res["processed_works"] == 2
        assert res["works_count"] == 2
        assert len(chat_requests) == 2
        assert all(req["model"] == "qwen3:0.6b" for req in chat_requests)

        # O assunto âncora "Orçamento" agrupa as duas reuniões diferentes
        orc_group = next(t for t in res["topics"] if t["anchor_keyword"] == "Orçamento")
        assert orc_group["work_count"] == 2
        assert orc_group["mention_count"] == 2
        assert {m["data_path"] for m in orc_group["mentions"]} == {str(dp1), str(dp2)}
        assert any(m["start"] == 10.0 and m["speaker"] == "Ana" for m in orc_group["mentions"])
        assert any(m["start"] == 45.0 and m["speaker"] == "Bruno" for m in orc_group["mentions"])

        # Segunda execução sem mudanças usa cache offline sem chamar /api/chat de novo
        res_cached = topic_mapper.build_topic_map([out], opts, include_history=False)
        assert res_cached["processed_works"] == 0
        assert res_cached["skipped_works"] == 2
        assert len(chat_requests) == 2

        # Os temas mapeados também ficam pesquisáveis no FTS5
        fts = search_index.search_works("nuvem", roots=[out], refresh=False, include_history=False)
        assert len(fts["hits"]) >= 1
    finally:
        server.shutdown()
        server.server_close()

    # Mesmo com Ollama indisponível, leitura offline preserva o mapa salvo e erro é tratado sem quebrar
    offline_opts = JobOptions(
        input_path=Path("."),
        output_dir=out,
        ollama_host="http://127.0.0.1:1",
        ollama_topic_model="qwen3:0.6b",
        ollama_autostart=False,
    )
    err_res = topic_mapper.build_topic_map([out], offline_opts, force=True, include_history=False)
    assert err_res["ok"] is False
    assert err_res["available"] is False

    offline_map = topic_mapper.get_topic_map()
    assert offline_map["ok"] is True
    assert offline_map["topics_count"] >= 2


def test_build_topic_map_cancelamento(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(tmp_path / "profile"))
    out = tmp_path / "saida"
    _write_work(
        out / "Reuniao_C",
        "rc",
        title="Reunião Cancelável",
        date_iso="2026-12-18T10:00:00-03:00",
        segments=[{"id": 0, "start": 0.0, "end": 4.0, "speaker": "Ana", "text": "Texto de teste."}],
    )

    class TagsOnlyHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"models": [{"name": "qwen3:0.6b"}]}).encode())

    server = HTTPServer(("127.0.0.1", 0), TagsOnlyHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        cancel = threading.Event()
        cancel.set()
        opts = JobOptions(
            input_path=Path("."),
            output_dir=out,
            ollama_host=f"http://127.0.0.1:{server.server_address[1]}",
            ollama_topic_model="qwen3:0.6b",
            ollama_unload=False,
        )
        res = topic_mapper.build_topic_map([out], opts, cancel=cancel, include_history=False)
        assert res["ok"] is False
        assert res["cancelled"] is True
    finally:
        server.shutdown()
        server.server_close()
