"""RUN-12: falhas HTTP reais de fixture e preservação de etapas já válidas."""

from __future__ import annotations

import json
import socket
import threading
import time
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from conftest import ffmpeg_required
from tests_helpers import make_result

from lauda import ollama_runtime, pipeline, summarize
from lauda.checkpoint import CheckpointStore, job_key
from lauda.config import JobOptions
from lauda.serialize import read_json, write_json
from lauda.types import SummaryInfo

TEXT = "A equipe decidiu revisar as legendas e preparar o manual. " * 10


@pytest.fixture
def recovery_server():
    class Handler(BaseHTTPRequestHandler):
        fault = ""
        calls = []
        chats = 0

        def log_message(self, *_):
            pass

        def send(self, value, code=200, slow=False):
            raw = value if isinstance(value, bytes) else json.dumps(value).encode()
            self.send_response(code)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            try:
                if slow:
                    for byte in raw[:12]:
                        self.wfile.write(bytes([byte]))
                        self.wfile.flush()
                        time.sleep(0.2)
                else:
                    self.wfile.write(raw)
            except OSError:
                pass

        def do_GET(self):
            self.calls.append(self.path)
            if self.path == "/api/tags":
                self.send({"models": [{"name": "fixture:1"}]}, slow=self.fault == "slow-tags")
            else:
                self.send({"models": []}, slow=self.fault == "slow-metadata")

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            self.calls.append(self.path)
            if self.path != "/api/chat":
                self.send({})
                return
            type(self).chats += 1
            fault = self.fault
            if fault.startswith("once-"):
                fault = fault.removeprefix("once-") if self.chats == 1 else ""
            if fault == "disconnect":
                self.connection.shutdown(socket.SHUT_RDWR)
                self.connection.close()
            elif fault == "truncated":
                self.send_response(200)
                self.send_header("Content-Length", "200")
                self.end_headers()
                try:
                    self.wfile.write(b'{"model":"')
                    self.wfile.flush()
                except OSError:
                    pass
                self.connection.close()
            elif fault in ("oom", "slow-error"):
                self.send({"error": "insufficient memory"}, 500, slow=fault == "slow-error")
            elif fault == "invalid-envelope":
                self.send(b"{oops")
            elif fault == "empty":
                self.send({"message": {"content": ""}})
            elif fault == "invalid-content":
                self.send({"message": {"content": "sem JSON"}})
            elif fault == "title-failure" and "titulo" in body["messages"][-1]["content"]:
                self.send({"error": "title failed"}, 500)
            else:
                self.send({"model": "fixture:1", "done": True, "message": {
                    "content": '{"resumo":"Resumo válido preservado.","titulo":"Projeto local"}',
                }}, slow=fault == "slow-chat")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}", Handler
    server.shutdown()
    server.server_close()
    thread.join(timeout=2)


def options(tmp_path, host, **kw):
    values = dict(input_path=tmp_path / "missing.wav", output_dir=tmp_path / "out",
                  ollama_host=host, ollama_model="fixture:1", ollama_autostart=False,
                  ollama_allow_fallback=False)
    return JobOptions(**(values | kw))


@pytest.mark.parametrize("fault", ["slow-tags", "slow-chat", "slow-error", "slow-metadata"])
@pytest.mark.parametrize("kind", ["summary", "title"])
def test_total_deadline_includes_probes_error_bodies_and_metadata(tmp_path, recovery_server, fault, kind):
    host, handler = recovery_server
    handler.fault = fault
    opts = options(tmp_path, host, ollama_timeout=1, ollama_title_timeout=1, ollama_retries=2)
    started = time.monotonic()
    result = (summarize.summarize_transcript(TEXT, opts) if kind == "summary"
              else summarize.suggest_title(TEXT, opts))
    assert time.monotonic() - started < 1.8
    assert handler.chats <= 1, "prazo esgotado não autoriza outra inferência"
    if fault == "slow-metadata":
        assert result.available if kind == "summary" else result[0]
    else:
        reason = result.reason if kind == "summary" else result[1]
        assert "não confirmada" in reason


@pytest.mark.parametrize("fault", ["disconnect", "oom", "invalid-envelope", "empty", "invalid-content"])
def test_failures_are_partial_and_retries_are_bounded(tmp_path, recovery_server, fault):
    host, handler = recovery_server
    handler.fault = fault
    result = summarize.summarize_transcript(TEXT, options(tmp_path, host, ollama_retries=2))
    assert not result.available and result.reason
    assert 1 <= handler.chats <= 3
    assert "/api/pull" not in handler.calls


@pytest.mark.parametrize("fault", ["once-invalid-envelope", "once-empty", "once-invalid-content", "once-oom"])
def test_transient_failure_recovers_once_within_configured_budget(tmp_path, recovery_server, fault):
    host, handler = recovery_server
    handler.fault = fault
    result = summarize.summarize_transcript(TEXT, options(tmp_path, host, ollama_retries=1))
    assert result.available and handler.chats == 2
    assert result.runtime["failures"] and result.runtime["calls"][0]["attempt"] == 2


def test_optional_hardware_probe_cannot_discard_valid_inference_or_exceed_deadline(tmp_path, recovery_server, monkeypatch):
    host, handler = recovery_server
    monkeypatch.setattr(ollama_runtime, "local_capacity", lambda: (time.sleep(2), {})[1])
    started = time.monotonic()
    result = summarize.summarize_transcript(TEXT, options(tmp_path, host, ollama_timeout=1))
    assert result.available and handler.chats == 1
    assert time.monotonic() - started < 1.8


def test_probe_deadline_does_not_start_unnecessary_service(tmp_path, monkeypatch):
    from lauda import inference

    monkeypatch.setattr(summarize, "list_models", lambda _: (None, "timeout"))
    monkeypatch.setattr(summarize.subprocess, "Popen", lambda *_a, **_k: pytest.fail("serviço iniciado após prazo"))
    token = inference.state.set({"deadline": time.monotonic() - 1})
    try:
        with pytest.raises(TimeoutError):
            summarize.ensure_ollama(options(tmp_path, "http://127.0.0.1:1", ollama_autostart=True))
    finally:
        inference.state.reset(token)


def saved_result(tmp_path):
    saved = tmp_path / "a.data.json"
    result = make_result(TEXT)
    result.outputs = {"data.json": str(saved)}
    result.summary = SummaryInfo(available=True, summary="Resumo anterior válido")
    write_json(saved, result)
    return saved, result


def test_retry_failure_keeps_previous_valid_summary(tmp_path, recovery_server, monkeypatch):
    host, handler = recovery_server
    handler.fault = "oom"
    saved, original = saved_result(tmp_path)
    monkeypatch.setattr(pipeline, "transcribe_audio", lambda *_a, **_k: pytest.fail("ASR repetido"))
    monkeypatch.setattr(pipeline, "move_into", lambda *_a, **_k: pytest.fail("original movido"))
    result = pipeline.process_media(options(tmp_path, host, postprocess_from=str(saved), summarize=True))
    assert result.summary == original.summary
    assert read_json(saved).summary == original.summary
    assert result.partial_failures and "Repetição do resumo:" in result.partial_failures[-1]
    assert result.text == original.text and result.segments == original.segments


@ffmpeg_required
def test_valid_summary_is_saved_before_title_can_be_cancelled(tmp_path, tone_wav, monkeypatch):
    opts = JobOptions(input_path=tone_wav, output_dir=tmp_path / "out", summarize=True, auto_title=True)
    original = make_result(TEXT)
    original.source = pipeline.build_source_info(tone_wav)
    from lauda.probe import probe_media
    original.probe = probe_media(tone_wav)
    store = CheckpointStore(job_key(original.source.sha256, opts), root=tmp_path / "checkpoints")
    store.save("asr", original)
    monkeypatch.setattr(pipeline, "transcribe_audio", lambda *_a, **_k: pytest.fail("ASR repetido"))
    monkeypatch.setattr(pipeline, "summarize_transcript", lambda *_: SummaryInfo(available=True, summary="Resumo completo"))

    def cancel_title(*_):
        saved = list(opts.output_dir.rglob("*.data.json"))
        assert len(saved) == 1
        assert read_json(saved[0]).summary.summary == "Resumo completo"
        raise KeyboardInterrupt

    monkeypatch.setattr(pipeline, "suggest_title", cancel_title)
    with pytest.raises(KeyboardInterrupt):
        pipeline.process_media(opts, checkpoint_root=tmp_path / "checkpoints")
    assert store.load() is not None


def test_title_failure_and_retry_preserve_summary_without_media(tmp_path, recovery_server):
    host, handler = recovery_server
    saved, original = saved_result(tmp_path)
    handler.fault = "title-failure"
    opts = options(tmp_path, host, postprocess_from=str(saved), auto_title=True)
    result = pipeline.process_media(opts)
    assert result.summary == original.summary and result.partial_failures
    handler.fault = ""
    result = pipeline.process_media(replace(opts, move_original=True))
    assert result.summary == original.summary and not result.partial_failures
    assert result.processing.title_runtime["suggested_title"]
    assert result.source == original.source


@pytest.mark.parametrize("failure", ["replace", "fsync"])
def test_interrupted_export_keeps_previous_json(tmp_path, monkeypatch, failure):
    from lauda import json_store

    saved, original = saved_result(tmp_path)
    previous = saved.read_bytes()

    def fail(*_):
        raise OSError("gravação interrompida")

    monkeypatch.setattr(json_store.os, failure, fail)
    with pytest.raises(OSError, match="interrompida"):
        write_json(saved, replace(original, text="substituição"))
    assert saved.read_bytes() == previous
    assert not list(Path(tmp_path).glob("*.tmp"))


def test_asr_metadata_survives_export_and_retry(tmp_path):
    from lauda.serialize import from_json_dict, to_json_dict

    result = make_result(TEXT)
    result.segments[0].temperature = 0.0
    payload = to_json_dict(result)
    assert from_json_dict(payload).segments == result.segments
    del payload["segments"][0]["temperature"]
    assert from_json_dict(payload).segments[0].temperature is None


def test_truncated_http_body_does_not_retry_duplicate_inference(tmp_path, recovery_server):
    host, handler = recovery_server
    handler.fault = "truncated"
    result = summarize.summarize_transcript(TEXT, options(tmp_path, host, ollama_retries=2))
    assert not result.available and handler.chats == 1
    assert "IncompleteRead" in result.reason
