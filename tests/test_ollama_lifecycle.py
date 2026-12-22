"""GI-62 (RUN-58): ciclo de vida automático do Ollama local e mensagens humanas."""

from __future__ import annotations

import json
import socket
import subprocess
import sys
import textwrap
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from lauda import (
    ask_transcript,
    model_manager,
    ollama_runtime,
    pipeline,
    summarize,
    topic_mapper,
)
from lauda.config import JobOptions
from lauda.transcribe import TranscriptionOutput
from lauda.types import SegmentInfo


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _is_port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.2)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def _write_fake_ollama_shim(tmp_path: Path, state_file: Path) -> str:
    """Create a real subprocess shim that behaves like `ollama serve`."""
    script = tmp_path / "fake_ollama_serve.py"
    script.write_text(
        textwrap.dedent(
            """
            import json
            import os
            import signal
            import sys
            import threading
            from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
            from pathlib import Path
            from urllib.parse import urlparse

            state_path = Path(os.environ["LAUDA_TEST_OLLAMA_STATE"])
            installed = [{"name": "qwen3:0.6b", "size": 500_000_000, "details": {}}]
            loaded = set()
            calls = []

            def flush_state(**extra):
                state_path.write_text(
                    json.dumps(
                        {
                            "pid": os.getpid(),
                            "host": os.environ.get("OLLAMA_HOST", ""),
                            "installed": [m["name"] for m in installed],
                            "loaded": sorted(loaded),
                            "calls": calls,
                            **extra,
                        }
                    ),
                    encoding="utf-8",
                )

            class Handler(BaseHTTPRequestHandler):
                def log_message(self, *_args):
                    pass

                def send_json(self, payload, code=200):
                    raw = json.dumps(payload).encode("utf-8")
                    self.send_response(code)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)

                def do_GET(self):
                    calls.append(("GET", self.path))
                    flush_state()
                    if self.path == "/api/version":
                        self.send_json({"version": "0.9.0-test"})
                    elif self.path == "/api/tags":
                        self.send_json({"models": installed})
                    elif self.path == "/api/ps":
                        self.send_json(
                            {"models": [{"name": m, "size": 500_000_000, "size_vram": 0} for m in sorted(loaded)]}
                        )
                    else:
                        self.send_json({}, 404)

                def do_POST(self):
                    length = int(self.headers.get("Content-Length", "0"))
                    body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                    calls.append(("POST", self.path, body.get("model"), body.get("keep_alive")))
                    if self.path == "/api/show":
                        self.send_json({"model_info": {"qwen3.context_length": 8192}, "details": {}})
                    elif self.path == "/api/pull":
                        name = body["model"]
                        if not any(m["name"] == name for m in installed):
                            installed.append({"name": name, "size": 1000, "details": {}})
                        flush_state()
                        self.send_response(200)
                        self.send_header("Content-Type", "application/x-ndjson")
                        self.end_headers()
                        self.wfile.write((json.dumps({"status": "downloading", "completed": 500, "total": 1000}) + "\\n").encode())
                        self.wfile.write(b'{"status":"success"}\\n')
                    elif self.path == "/api/generate":
                        if body.get("keep_alive") == 0:
                            loaded.discard(body.get("model", ""))
                        else:
                            loaded.add(body.get("model", ""))
                        flush_state()
                        self.send_json({"done": True})
                    elif self.path == "/api/chat":
                        model = body["model"]
                        if body.get("keep_alive") == 0:
                            loaded.discard(model)
                        else:
                            loaded.add(model)
                        flush_state()
                        prompt = (body.get("messages") or [{}])[-1].get("content", "")
                        if "temas" in prompt or "assuntos" in prompt:
                            content = json.dumps({"temas": [{"tema": "Orçamento", "ancora": "", "inicio": "00:00", "fim": "00:05", "resumo": "Discussão."}]})
                        elif "titulo" in prompt:
                            content = json.dumps({"titulo": "Planejamento automático local"})
                        elif "resumo" in prompt:
                            content = json.dumps({"resumo": "Resumo automático gerado com sucesso.", "topicos": ["Planejamento"], "acoes": [], "citacoes": []})
                        else:
                            content = "Decisão tomada [00:00]."
                        self.send_json({"model": model, "done": True, "message": {"content": content}})
                    else:
                        self.send_json({}, 404)

                def do_DELETE(self):
                    length = int(self.headers.get("Content-Length", "0"))
                    body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                    calls.append(("DELETE", self.path, body.get("model")))
                    if self.path == "/api/delete":
                        target = body.get("model")
                        installed[:] = [m for m in installed if m["name"] != target]
                        flush_state()
                        self.send_json({"done": True})
                    else:
                        self.send_json({}, 404)

            if __name__ == "__main__":
                parsed = urlparse(os.environ["OLLAMA_HOST"])
                server = ThreadingHTTPServer((parsed.hostname, parsed.port), Handler)
                flush_state()
                stop = threading.Event()
                signal.signal(signal.SIGTERM, lambda *_a: stop.set())
                threading.Thread(target=server.serve_forever, daemon=True).start()
                try:
                    while not stop.is_set():
                        stop.wait(0.2)
                finally:
                    server.shutdown()
                    server.server_close()
            """
        ).strip()
        + "\n",
        encoding="utf-8",
    )

    if sys.platform == "win32":
        # Compile a tiny real .exe so find_local_binary() / Popen([binary, "serve"]) runs natively without PATH hacks.
        import os

        cs_path = tmp_path / "OllamaShim.cs"
        exe_path = tmp_path / "ollama.exe"
        cs_path.write_text(
            textwrap.dedent(
                f"""
                using System;
                using System.Diagnostics;
                class Shim {{
                    static int Main(string[] args) {{
                        var p = new ProcessStartInfo({json.dumps(sys.executable)}, {json.dumps(str(script))});
                        p.UseShellExecute = false;
                        p.CreateNoWindow = true;
                        using (var child = Process.Start(p)) {{
                            child.WaitForExit();
                            return child.ExitCode;
                        }}
                    }}
                }}
                """
            ).strip(),
            encoding="utf-8",
        )
        compiler = Path(os.environ.get("SYSTEMROOT", r"C:\Windows")) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
        subprocess.run(
            [str(compiler), "/nologo", "/target:exe", f"/out:{exe_path}", str(cs_path)],
            check=True,
            capture_output=True,
        )
        return str(exe_path)

    wrapper = tmp_path / "ollama"
    wrapper.write_text(f"#!/bin/sh\nexec {json.dumps(sys.executable)} {json.dumps(str(script))} \"$@\"\n", encoding="utf-8")
    wrapper.chmod(0o755)
    return str(wrapper)


def _wait_port_closed(port: int, timeout: float = 5.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not _is_port_open(port):
            return True
        time.sleep(0.05)
    return not _is_port_open(port)


def test_ciclo_automatico_inicia_usa_e_fecha_servico_local(tmp_path: Path, monkeypatch, tone_wav):
    state_file = tmp_path / "ollama_state.json"
    monkeypatch.setenv("LAUDA_TEST_OLLAMA_STATE", str(state_file))
    shim = _write_fake_ollama_shim(tmp_path, state_file)
    monkeypatch.setattr(summarize.shutil, "which", lambda _n: shim)
    monkeypatch.setattr(ollama_runtime, "find_local_binary", lambda: shim)

    port = _free_port()
    host = f"http://127.0.0.1:{port}"
    assert not _is_port_open(port)

    opts = JobOptions(
        input_path=tone_wav,
        output_dir=tmp_path / "out",
        ollama_host=host,
        ollama_model="qwen3:0.6b",
        ollama_allow_fallback=False,
        summarize=True,
        auto_title=True,
        device="cpu",
        model="tiny",
    )

    # 1) Pipeline completo (resumo + título) inicia uma vez e fecha ao terminar.
    text = (
        "A equipe planeja a entrega automática de transcrições e resumos locais com verificação completa "
        "para garantir que todos os arquivos sejam processados com qualidade e segurança durante a semana."
    )
    monkeypatch.setattr(
        pipeline,
        "transcribe_audio",
        lambda *_a, **_kw: TranscriptionOutput(text=text, segments=[SegmentInfo(id=0, start=0.0, end=5.0, text=text)]),
    )
    result = pipeline.process_media(opts, resume=False)
    assert result.summary.available is True
    assert result.subject == "Planejamento automático local"
    assert _wait_port_closed(port), "Ollama iniciado pelo pipeline permaneceu aberto após concluir"
    state = json.loads(state_file.read_text(encoding="utf-8"))
    assert sum(1 for c in state["calls"] if c[0] == "POST" and c[1] == "/api/chat") == 2

    # 2) Download e desinstalação de modelo abrem e fecham o serviço automaticamente.
    state_file.unlink()
    pull_res = model_manager.install_model("ollama", "qwen3:4b", opts)
    assert pull_res["ok"] is True
    assert _wait_port_closed(port), "Ollama permaneceu aberto após download de modelo"
    assert "qwen3:4b" in json.loads(state_file.read_text(encoding="utf-8"))["installed"]

    del_res = model_manager.uninstall_model("ollama", "qwen3:4b", opts)
    assert del_res["ok"] is True
    assert _wait_port_closed(port), "Ollama permaneceu aberto após desinstalar modelo"
    assert "qwen3:4b" not in json.loads(state_file.read_text(encoding="utf-8"))["installed"]

    # 3) Pergunte à Transcrição abre e fecha automaticamente sem alterar o .data.json.
    data_file = Path(result.outputs["data.json"])
    ask_res = ask_transcript.ask_transcript({
        "data_path": str(data_file),
        "question": "Qual foi a decisão?",
        "model": "qwen3:0.6b",
        "options": {"ollama_host": host, "ollama_device": "cpu"},
    })
    assert ask_res["ok"] is True
    assert _wait_port_closed(port), "Ollama permaneceu aberto após Pergunte à Transcrição"

    # 4) Mapeamento temático abre e fecha automaticamente.
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(tmp_path / "profile"))
    map_res = topic_mapper.build_topic_map([opts.output_dir], opts, topic_model="qwen3:0.6b", include_history=False)
    assert map_res["ok"] is True
    assert _wait_port_closed(port), "Ollama permaneceu aberto após mapeamento temático"


def test_ciclo_automatico_fecha_em_erro_ou_cancelamento(tmp_path: Path, monkeypatch):
    import threading

    state_file = tmp_path / "ollama_state.json"
    monkeypatch.setenv("LAUDA_TEST_OLLAMA_STATE", str(state_file))
    shim = _write_fake_ollama_shim(tmp_path, state_file)
    monkeypatch.setattr(summarize.shutil, "which", lambda _n: shim)
    monkeypatch.setattr(ollama_runtime, "find_local_binary", lambda: shim)

    port = _free_port()
    host = f"http://127.0.0.1:{port}"
    opts = JobOptions(
        input_path=tmp_path / "a.wav",
        output_dir=tmp_path / "out",
        ollama_host=host,
        ollama_model="modelo-inexistente:1b",
        ollama_allow_fallback=False,
    )

    # Erro de modelo inexistente ainda deve encerrar o Ollama recém-iniciado.
    res = summarize.summarize_transcript("Texto qualquer para resumir.", opts)
    assert res.available is False
    assert _wait_port_closed(port), "Ollama não foi fechado após falha de modelo"

    # Cancelamento durante a sessão também encerra o Ollama iniciado.
    cancel = threading.Event()
    with summarize.ollama_session(opts, cancel=cancel):
        ok, proc = summarize.ensure_ollama(opts, cancel=cancel)
        assert ok is True and proc is None  # Sessão assume o processo
        assert _is_port_open(port)
        cancel.set()
    assert _wait_port_closed(port), "Ollama não foi fechado após cancelamento da sessão"


def test_servico_preexistente_permanece_aberto_e_descarrega_modelo(tmp_path: Path, monkeypatch):
    loaded_models: set[str] = set()
    calls: list[tuple] = []

    class PreExistingHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def send_json(self, payload, code=200):
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            if self.path == "/api/version":
                self.send_json({"version": "0.9.0-external"})
            elif self.path == "/api/tags":
                self.send_json({"models": [{"name": "qwen3:0.6b", "size": 500_000_000}]})
            elif self.path == "/api/ps":
                self.send_json(
                    {"models": [{"name": m, "size": 500_000_000, "size_vram": 0} for m in sorted(loaded_models)]}
                )
            else:
                self.send_json({}, 404)

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            calls.append((self.path, body.get("model"), body.get("keep_alive")))
            if self.path == "/api/show":
                self.send_json({"model_info": {"qwen3.context_length": 8192}, "details": {}})
            elif self.path == "/api/generate":
                if body.get("keep_alive") == 0:
                    loaded_models.discard(body.get("model", ""))
                self.send_json({"done": True})
            elif self.path == "/api/chat":
                model = body["model"]
                if body.get("keep_alive") == 0:
                    loaded_models.discard(model)
                else:
                    loaded_models.add(model)
                prompt = (body.get("messages") or [{}])[-1].get("content", "")
                content = (
                    '{"titulo": "Título com serviço prévio"}'
                    if "titulo" in prompt
                    else '{"resumo": "Resumo com serviço prévio.", "topicos": [], "acoes": [], "citacoes": []}'
                )
                self.send_json({"model": model, "done": True, "message": {"content": content}})
            else:
                self.send_json({}, 404)

    server = ThreadingHTTPServer(("127.0.0.1", 0), PreExistingHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(summarize.subprocess, "Popen", lambda *_a, **_k: pytest.fail("Não deve iniciar novo Ollama"))
    try:
        opts = JobOptions(
            input_path=tmp_path / "a.wav",
            output_dir=tmp_path / "out",
            ollama_host=host,
            ollama_model="qwen3:0.6b",
            ollama_unload=True,
        )
        summary = summarize.summarize_transcript("Texto para resumir com serviço já aberto.", opts)
        assert summary.available is True
        assert loaded_models == set(), "Modelo ficou retido em /api/ps após resumo"

        title, reason = summarize.suggest_title("A equipe revisou os entregáveis locais na reunião desta semana. " * 3, opts)
        assert title == "Título com serviço prévio" and reason == "ok"
        assert loaded_models == set(), "Modelo ficou retido em /api/ps após título"
        # Serviço externo continua ativo após o uso
        assert ollama_runtime.request(opts, "/api/version")["version"] == "0.9.0-external"
    finally:
        server.shutdown()
        server.server_close()


def test_diagnostico_le_manifestos_locais_parado_e_oculta_jargao(tmp_path: Path, monkeypatch):
    models_root = tmp_path / "ollama-models"
    manifest = models_root / "manifests" / "registry.ollama.ai" / "library" / "qwen3" / "4b"
    manifest.parent.mkdir(parents=True)
    manifest.write_text(
        json.dumps({"schemaVersion": 2, "config": {"size": 1000}, "layers": [{"size": 2_500_000_000}]}),
        encoding="utf-8",
    )
    monkeypatch.setenv("OLLAMA_MODELS", str(models_root))
    monkeypatch.delenv("LAUDA_SKIP_OLLAMA_DISK_SCAN", raising=False)
    monkeypatch.setattr(ollama_runtime, "find_local_binary", lambda: "/fixture/ollama")
    monkeypatch.setattr(ollama_runtime, "request", lambda *_a, **_k: (_ for _ in ()).throw(ConnectionRefusedError(111, "recusada")))

    opts = JobOptions(input_path=tmp_path, output_dir=tmp_path, ollama_host="http://127.0.0.1:11434", ollama_model="qwen3:4b")
    diag = ollama_runtime.diagnose(opts)
    assert diag["status_code"] == "service_stopped"
    assert diag["can_start_local"] is True
    assert "qwen3:4b" in diag["models"]
    assert "127.0.0.1" not in diag["user_message"]
    assert "OLLAMA_HOST" not in diag["user_message"]
    assert "WinError" not in diag["user_message"]
    assert diag["selected_models"][0]["state"] == "detectado"

    # Quando não instalado, mensagem é humana e clara.
    monkeypatch.setattr(ollama_runtime, "find_local_binary", lambda: None)
    monkeypatch.setattr(ollama_runtime.shutil, "which", lambda _n: None)
    diag_missing = ollama_runtime.diagnose(opts)
    assert diag_missing["status_code"] == "not_installed"
    assert "transcrição" in diag_missing["user_message"]
    assert "127.0.0.1" not in diag_missing["user_message"]
    human_reason = ollama_runtime.human_unavailable_reason(opts)
    assert "não está instalado" in human_reason
    assert "127.0.0.1" not in human_reason
