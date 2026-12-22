"""RUN-12 opt-in: Ollama/modelo existentes, cancelamento e repetição reais."""

from __future__ import annotations

import http.client
import json
import os
import shutil
import threading
import time
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import pytest
from test_ollama_real import TEXT, real_options, save_evidence
from tests_helpers import make_result

from lauda import ollama_runtime, runner
from lauda.pipeline import process_media
from lauda.serialize import read_json, write_json
from lauda.types import SummaryInfo

pytestmark = pytest.mark.skipif(
    not os.environ.get("LAUDA_OLLAMA_TEST_MODEL"),
    reason="Defina LAUDA_OLLAMA_TEST_MODEL; não inicia serviço nem baixa pesos.",
)


def release_test_model(opts):
    # A cancelled request can leave this same test model loaded in CPU. Reset
    # its allocation through the configured unload policy before a device test.
    assert ollama_runtime.unload(opts, opts.ollama_model)[0]
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        loaded = ollama_runtime.request(opts, "/api/ps").get("models", [])
        if not any(m.get("name") == opts.ollama_model for m in loaded):
            return
        time.sleep(0.1)
    pytest.fail("O modelo do ensaio não descarregou; não é possível isolar o dispositivo")


@pytest.mark.parametrize("device", ["cpu", "auto"])
def test_cancel_multipart_real_preserves_saved_outputs_and_shared_server(tmp_path, device):
    opts = real_options(tmp_path, processing_profile="auto", ollama_device=device,
                        ollama_num_ctx=2048, ollama_timeout=120)
    release_test_model(opts)
    target = urlparse(opts.ollama_host)
    forwarded = threading.Event()
    second_finished = threading.Event()
    observations = {"requests": 0, "requested_options": [], "completed": [], "placements": []}

    class Proxy(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def forward(self):
            connection_type = http.client.HTTPSConnection if target.scheme == "https" else http.client.HTTPConnection
            connection = connection_type(target.hostname, target.port, timeout=120)
            body = self.rfile.read(int(self.headers.get("Content-Length", 0))) or None
            call_number = 0
            try:
                connection.request(self.command, target.path.rstrip("/") + self.path, body,
                                   {"Content-Type": "application/json"})
                if self.path == "/api/chat":
                    observations["requests"] += 1
                    call_number = observations["requests"]
                    observations["requested_options"].append(json.loads(body or b"{}").get("options"))
                    if observations["requests"] == 2:
                        forwarded.set()  # Second part sent to the real service, after a completed first part.
                response = connection.getresponse()
                raw = response.read()
                if self.path == "/api/chat" and response.status == 200:
                    observations["completed"].append(json.loads(raw))
                elif self.path == "/api/ps" and response.status == 200:
                    observations["placements"].extend(json.loads(raw).get("models", []))
                self.send_response(response.status)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            except (OSError, http.client.HTTPException):
                pass  # The local client is deliberately cancelled; real server stays owned externally.
            finally:
                connection.close()
                if call_number == 2:
                    second_finished.set()

        do_GET = forward
        do_POST = forward

    proxy = ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
    thread = threading.Thread(target=proxy.serve_forever, daemon=True)
    thread.start()
    saved = tmp_path / "saved.data.json"
    result = make_result(TEXT * 20)
    result.summary = SummaryInfo(available=True, summary="Resumo já salvo")
    result.outputs = {"data.json": str(saved)}
    write_json(saved, result)
    before = saved.read_bytes()
    cancel = threading.Event()
    timings = {}

    def stop_after_second_part():
        forwarded.wait(60)
        timings["cancel_requested"] = time.monotonic()
        cancel.set()

    watcher = threading.Thread(target=stop_after_second_part, daemon=True)
    watcher.start()
    events, outputs = [], []
    try:
        with pytest.raises(runner.RecoveryFailed, match="cancelado"):
            runner.run_with_recovery(
                replace(opts, ollama_host=f"http://127.0.0.1:{proxy.server_port}",
                        postprocess_from=str(saved), summarize=True, auto_title=False),
                cancel=cancel, on_event=lambda kind, message: events.append((kind, message)),
                on_outputs=outputs.append, checkpoint_root=tmp_path / "checkpoints",
            )
        timings["cancel_seconds"] = time.monotonic() - timings["cancel_requested"]
        assert forwarded.is_set(), "não chegou à segunda parte real"
        assert timings["cancel_seconds"] < 5
        assert saved.read_bytes() == before and outputs == [result.outputs]
        assert any(kind == "cancelado_local" and "não confirmada" in msg for kind, msg in events)
        assert observations["requests"] == 2
        assert any(response.get("done") for response in observations["completed"])
        placement = [ollama_runtime.placement(m) for m in observations["placements"]]
        assert any(p["device"] == "cpu" if device == "cpu" else p["device"] in ("cpu", "gpu", "misto") for p in placement)
        server = ollama_runtime.request(opts, "/api/version")
        save_evidence(tmp_path, f"run12-cancel-{device}", {"observations": observations, "placement": placement,
                      "timings": timings, "events": events, "server_after_cancel": server})
    finally:
        cancel.set()
        proxy.shutdown()
        proxy.server_close()
        if forwarded.is_set():
            assert second_finished.wait(30), "A requisição encaminhada não terminou; próximo dispositivo não isolado"
            release_test_model(opts)
        watcher.join(timeout=1)
        thread.join(timeout=2)


@pytest.mark.skipif(
    not (os.environ.get("LAUDA_CPU_TEST_MODEL") and os.environ.get("LAUDA_CPU_TEST_MEDIA")),
    reason="ASR real exige LAUDA_CPU_TEST_MODEL e LAUDA_CPU_TEST_MEDIA locais.",
)
@pytest.mark.parametrize("device", ["cpu", "auto"])
def test_real_timeout_then_retry_summary_title_without_original_or_asr(tmp_path, monkeypatch, device):
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    source = tmp_path / "fala.wav"
    shutil.copyfile(os.environ["LAUDA_CPU_TEST_MEDIA"], source)
    original = source.read_bytes()
    opts = real_options(tmp_path, input_path=source, model=str(Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve()),
                        processing_profile="cpu_only", summarize=False, auto_title=False,
                        beam_size=1, write_vtt=True, move_original=True)
    initial = process_media(opts, checkpoint_root=tmp_path / "checkpoints")
    assert initial.text.strip() and initial.segments and not source.exists()
    assert Path(initial.outputs["original"]).read_bytes() == original
    saved = Path(initial.outputs["data.json"])
    # Replay a long transcript to force multipart work beyond the one-second budget.
    initial.text *= 100
    write_json(saved, initial)
    retry = replace(opts, processing_profile="auto", ollama_device=device,
                    postprocess_from=str(saved), summarize=True, auto_title=False,
                    ollama_num_ctx=1024, ollama_timeout=1, ollama_retries=2)
    release_test_model(retry)
    started = time.monotonic()
    partial, attempts = runner.run_with_recovery(retry, checkpoint_root=tmp_path / "checkpoints")
    assert time.monotonic() - started < 5 and len(attempts) == 1
    assert not partial.summary.available and "não confirmada" in partial.summary.reason
    assert partial.text == initial.text and partial.segments == initial.segments
    save_evidence(tmp_path, f"run12-timeout-{device}", partial.to_dict())
    partial.text = " ".join(segment.text for segment in partial.segments)
    write_json(saved, partial)
    final, attempts = runner.run_with_recovery(
        replace(retry, auto_title=True, ollama_timeout=120, ollama_num_ctx=2048),
        checkpoint_root=tmp_path / "checkpoints",
    )
    assert len(attempts) == 1 and final.summary.available
    assert final.processing.title_runtime["suggested_title"] and not final.partial_failures
    assert read_json(saved).segments == initial.segments
    assert Path(final.outputs["original"]).read_bytes() == original and not source.exists()
    for call in final.summary.runtime["calls"] + final.processing.title_runtime["calls"]:
        assert call["generation_completed"]
        assert call["device"] == "cpu" if device == "cpu" else call["device"] in ("cpu", "gpu", "misto")
    save_evidence(tmp_path, f"run12-retry-{device}", final.to_dict())


def _assert_expected_device(call: dict, device: str) -> None:
    if device == "cpu":
        assert call["device"] == "cpu"
        return
    expected = os.environ.get("LAUDA_OLLAMA_EXPECT_DEVICE")
    if expected:
        assert call["device"] == expected
    else:
        assert call["device"] in ("cpu", "gpu", "misto")


def _start_fault_proxy(real_host: str, fault_mode: str):
    target = urlparse(real_host)
    state = {"chat_calls": 0, "forwarded_finished": threading.Event(), "devices": []}

    class FaultProxy(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def forward(self):
            connection_type = http.client.HTTPSConnection if target.scheme == "https" else http.client.HTTPConnection
            connection = connection_type(target.hostname, target.port, timeout=120)
            body = self.rfile.read(int(self.headers.get("Content-Length", 0))) or None
            call_num = 0
            try:
                connection.request(self.command, target.path.rstrip("/") + self.path, body,
                                   {"Content-Type": "application/json"})
                if self.path == "/api/chat":
                    state["chat_calls"] += 1
                    call_num = state["chat_calls"]
                response = connection.getresponse()
                raw = response.read()
                if self.path == "/api/ps" and response.status == 200:
                    for entry in json.loads(raw).get("models", []):
                        state["devices"].append(ollama_runtime.placement(entry)["device"])
                if self.path == "/api/chat":
                    if fault_mode == "connection_drop" and call_num == 1:
                        # Drop after real server completed so no concurrent request leaks into the next device test.
                        self.send_response(200)
                        self.send_header("Content-Length", "200")
                        self.end_headers()
                        self.wfile.write(b'{"model":"')
                        self.wfile.flush()
                        self.connection.close()
                        return
                    if fault_mode == "invalid_json" and call_num == 1:
                        raw = json.dumps({"model": json.loads(body or b"{}").get("model"), "done": True,
                                          "message": {"content": "{not-json"}}).encode("utf-8")
                    elif fault_mode == "empty_content" and call_num == 1:
                        raw = json.dumps({"model": json.loads(body or b"{}").get("model"), "done": True,
                                          "message": {"content": "   "}}).encode("utf-8")
                    elif fault_mode == "title_error" and call_num == 2:
                        err = json.dumps({"error": "simulated title failure"}).encode("utf-8")
                        self.send_response(500)
                        self.send_header("Content-Length", str(len(err)))
                        self.end_headers()
                        self.wfile.write(err)
                        return
                self.send_response(response.status)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            except (OSError, http.client.HTTPException):
                pass
            finally:
                connection.close()
                if call_num == 1:
                    state["forwarded_finished"].set()

        do_GET = forward
        do_POST = forward

    proxy = ThreadingHTTPServer(("127.0.0.1", 0), FaultProxy)
    thread = threading.Thread(target=proxy.serve_forever, daemon=True)
    thread.start()
    return proxy, thread, state


@pytest.mark.parametrize("device", ["cpu", "auto"])
def test_real_connection_drop_no_duplicate_and_explicit_retry(tmp_path, device):
    opts = real_options(tmp_path, processing_profile="auto", ollama_device=device,
                        ollama_num_ctx=2048, ollama_timeout=120, ollama_retries=2)
    release_test_model(opts)
    saved = tmp_path / "saved.data.json"
    result = make_result(TEXT)
    result.outputs = {"data.json": str(saved)}
    write_json(saved, result)
    proxy, thread, state = _start_fault_proxy(opts.ollama_host, "connection_drop")
    try:
        partial, attempts = runner.run_with_recovery(
            replace(opts, ollama_host=f"http://127.0.0.1:{proxy.server_port}",
                    postprocess_from=str(saved), summarize=True, auto_title=False),
            checkpoint_root=tmp_path / "checkpoints",
        )
        assert len(attempts) == 1 and state["chat_calls"] == 1
        assert not partial.summary.available
        assert partial.text == result.text and partial.segments == result.segments
        assert read_json(saved).text == result.text
    finally:
        proxy.shutdown()
        proxy.server_close()
        state["forwarded_finished"].wait(30)
        thread.join(timeout=2)

    release_test_model(opts)
    recovered, attempts = runner.run_with_recovery(
        replace(opts, postprocess_from=str(saved), summarize=True, auto_title=False),
        checkpoint_root=tmp_path / "checkpoints",
    )
    assert len(attempts) == 1 and recovered.summary.available
    call = recovered.summary.runtime["calls"][-1]
    assert call["generation_completed"]
    _assert_expected_device(call, device)
    save_evidence(tmp_path, f"run17-drop-{device}", {"partial": partial.to_dict(), "recovered": recovered.to_dict()})


@pytest.mark.parametrize("device", ["cpu", "auto"])
@pytest.mark.parametrize("fault", ["invalid_json", "empty_content"])
def test_real_invalid_or_empty_response_retries_and_succeeds(tmp_path, device, fault):
    opts = real_options(tmp_path, processing_profile="auto", ollama_device=device,
                        ollama_num_ctx=2048, ollama_timeout=120, ollama_retries=1)
    release_test_model(opts)
    saved = tmp_path / "saved.data.json"
    result = make_result(TEXT)
    result.outputs = {"data.json": str(saved)}
    write_json(saved, result)
    proxy, thread, state = _start_fault_proxy(opts.ollama_host, fault)
    try:
        recovered, attempts = runner.run_with_recovery(
            replace(opts, ollama_host=f"http://127.0.0.1:{proxy.server_port}",
                    postprocess_from=str(saved), summarize=True, auto_title=False),
            checkpoint_root=tmp_path / "checkpoints",
        )
        assert len(attempts) == 1 and state["chat_calls"] == 2
        assert recovered.summary.available and recovered.summary.summary.strip()
        assert len(recovered.summary.runtime["failures"]) == 1
        call = recovered.summary.runtime["calls"][-1]
        assert call["attempt"] == 2 and call["generation_completed"]
        _assert_expected_device(call, device)
        save_evidence(tmp_path, f"run17-{fault}-{device}", recovered.to_dict())
    finally:
        proxy.shutdown()
        proxy.server_close()
        thread.join(timeout=2)


@pytest.mark.skipif(
    not (os.environ.get("LAUDA_CPU_TEST_MODEL") and os.environ.get("LAUDA_CPU_TEST_MEDIA")),
    reason="ASR real exige LAUDA_CPU_TEST_MODEL e LAUDA_CPU_TEST_MEDIA locais.",
)
@pytest.mark.parametrize("device", ["cpu", "auto"])
def test_real_title_failure_preserves_summary_then_retries_title_only(tmp_path, monkeypatch, device):
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    source = tmp_path / "fala.wav"
    shutil.copyfile(os.environ["LAUDA_CPU_TEST_MEDIA"], source)
    original = source.read_bytes()
    opts = real_options(tmp_path, input_path=source, model=str(Path(os.environ["LAUDA_CPU_TEST_MODEL"]).resolve()),
                        processing_profile="auto", device="cpu", ollama_device=device,
                        summarize=True, auto_title=True, beam_size=1, cpu_threads=4,
                        ollama_num_ctx=2048, ollama_timeout=120, ollama_title_timeout=60,
                        ollama_retries=0, write_vtt=True, move_original=True)
    release_test_model(opts)
    proxy, thread, state = _start_fault_proxy(opts.ollama_host, "title_error")
    try:
        partial, attempts = runner.run_with_recovery(
            replace(opts, ollama_host=f"http://127.0.0.1:{proxy.server_port}"),
            checkpoint_root=tmp_path / "checkpoints",
        )
    finally:
        proxy.shutdown()
        proxy.server_close()
        thread.join(timeout=2)

    assert len(attempts) == 1 and state["chat_calls"] == 2
    assert partial.processing.device == "cpu"
    assert partial.summary.available and partial.summary.summary.strip()
    assert any("Nome da pasta" in note for note in partial.partial_failures)
    assert not source.exists() and Path(partial.outputs["original"]).read_bytes() == original
    saved = Path(partial.outputs["data.json"])
    assert read_json(saved).summary.summary == partial.summary.summary

    release_test_model(opts)
    final, attempts = runner.run_with_recovery(
        replace(opts, postprocess_from=str(saved), summarize=False, auto_title=True),
        checkpoint_root=tmp_path / "checkpoints",
    )
    assert len(attempts) == 1
    assert final.summary.available and final.summary.summary == partial.summary.summary
    assert final.processing.title_runtime["suggested_title"] and not final.partial_failures
    assert read_json(saved).segments == partial.segments
    assert Path(final.outputs["original"]).read_bytes() == original
    for call in partial.summary.runtime["calls"] + final.processing.title_runtime["calls"]:
        assert call["generation_completed"]
        _assert_expected_device(call, device)
    save_evidence(tmp_path, f"run17-title-fail-retry-{device}", {"partial": partial.to_dict(), "final": final.to_dict()})
