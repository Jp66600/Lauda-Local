"""Deterministic HTTP and resource contracts; no hardware homologation claims."""

from __future__ import annotations

import json
import sys
import threading
import time
import wave
from dataclasses import asdict, replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from lauda import diarize, json_store, ollama_runtime, pipeline, summarize, transcribe
from lauda.config import JobOptions
from lauda.hardware import RuntimeChoice
from lauda.incremental_asr import transcribe_windows
from lauda.types import LanguageInfo, SegmentInfo, SummaryInfo, WordInfo


@pytest.fixture
def server():
    class Handler(BaseHTTPRequestHandler):
        calls = []
        fail_preferred = False
        delay = 0.0
        vram = 50

        def log_message(self, *_):
            pass

        def send(self, data, code=200):
            body = json.dumps(data).encode()
            self.send_response(code)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except OSError:
                pass

        def do_GET(self):
            if self.path == "/api/version":
                self.send({"version": "test"})
            elif self.path == "/api/tags":
                self.send({"models": [{"name": "preferred:1"}, {"name": "reserve:1"}]})
            elif self.path == "/api/ps":
                self.send({"models": [{"name": "reserve:1", "size": 100, "size_vram": self.vram}]})
            else:
                self.send({}, 404)

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            self.calls.append((self.path, body))
            if self.path == "/api/generate":
                self.send({"done": True})
                return
            time.sleep(self.delay)
            if self.fail_preferred and body["model"] == "preferred:1":
                self.send({"error": "insufficient memory"}, 500)
                return
            self.send(
                {
                    "model": body["model"],
                    "done": True,
                    "eval_count": 2,
                    "message": {
                        "content": json.dumps(
                            {"resumo": "Resumo válido", "titulo": "Título válido"}
                        )
                    },
                }
            )

    http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=http.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{http.server_port}", Handler
    http.shutdown()
    http.server_close()
    thread.join(timeout=2)


def options(tmp_path, host="http://127.0.0.1:1", **kw):
    return JobOptions(
        input_path=tmp_path / "a.wav",
        output_dir=tmp_path / "out",
        ollama_host=host,
        ollama_model="preferred:1",
        ollama_fallback_model="reserve:1",
        **kw,
    )


@pytest.mark.parametrize(
    "host,local",
    [
        ("http://localhost:11434", True),
        ("http://[::1]:11434", True),
        ("http://127.2.3.4:11434", True),
        ("https://server.example", False),
        ("http://localhost.example", False),
    ],
)
def test_endpoint_scope(host, local):
    assert ollama_runtime.endpoint(host)["local"] is local


@pytest.mark.parametrize(
    "vram,device",
    [(0, "cpu"), (50, "misto"), (100, "gpu"), (None, "desconhecido"), (-1, "desconhecido")],
)
def test_placement_does_not_invent_amd(vram, device):
    result = ollama_runtime.placement({"size": 100, "size_vram": vram})
    assert result["device"] == device
    assert "não verificável" in result["vendor"]


def test_cpu_profile_and_loading_fallback(server, tmp_path):
    host, handler = server
    handler.fail_preferred = True
    handler.vram = 0
    opts = options(tmp_path, host, processing_profile="cpu_only", ollama_num_ctx=2048)
    assert opts.effective_device == opts.effective_ollama_device == "cpu"
    result = summarize.summarize_transcript("Texto para resumir", opts)
    assert result.available and result.model == "reserve:1"
    evidence = result.runtime["calls"][-1]
    assert evidence["device"] == "cpu" and evidence["fallback"]
    assert result.runtime["failures"][0]["model"] == "preferred:1"
    chats = [body for route, body in handler.calls if route == "/api/chat"]
    assert len(chats) == 2
    assert all(
        body["options"]["num_gpu"] == 0 and body["options"]["num_ctx"] == 2048 for body in chats
    )
    assert any(
        route == "/api/generate" and body["keep_alive"] == 0 for route, body in handler.calls
    )


def test_cpu_registra_threads_e_politica_tambem_no_titulo(server, tmp_path):
    host, handler = server
    handler.vram = 0
    opts = options(tmp_path, host, processing_profile="cpu_only", cpu_threads=2)
    summary = summarize.summarize_transcript("Texto para resumir", opts)
    title, reason = summarize.suggest_title("Projeto local de transcrição de entrevistas e geração de laudos. " * 10, opts)
    from lauda import inference

    assert summary.available and title and reason == "ok"
    for runtime in (summary.runtime, inference.last.get()):
        evidence = runtime["calls"][-1]
        # The preferred model is absent from /api/ps: never claim CPU on request alone.
        assert evidence["device"] == "desconhecido"
        assert evidence["cpu_policy"] == "não verificável"
        assert evidence["threads_requested"] == 2
        assert evidence["reason"]
    chats = [body for route, body in handler.calls if route == "/api/chat"]
    assert len(chats) == 2
    assert all(body["options"]["num_gpu"] == 0 for body in chats)
    assert all(body["options"]["num_thread"] == 2 for body in chats)


@pytest.mark.parametrize("vram,policy", [(0, "confirmada"), (50, "não atendida"), (None, "não verificável")])
def test_cpu_solicitada_distingue_alocacao_confirmada_divergente_e_desconhecida(server, tmp_path, vram, policy):
    host, handler = server
    handler.vram = vram
    evidence = ollama_runtime.execution(options(tmp_path, host, processing_profile="cpu_only"), "reserve:1")
    assert evidence["cpu_policy"] == policy


@pytest.mark.parametrize("backend", ["pyannote", "ecapa"])
def test_perfil_cpu_impede_cuda_tambem_na_diarizacao(tmp_path, monkeypatch, backend):
    opts = options(tmp_path, processing_profile="cpu_only", device="cuda")
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: True), device=lambda value: value))
    if backend == "pyannote":
        class Pipeline:
            @staticmethod
            def from_pretrained(*_, **__):
                return Pipeline()

            def to(self, _):
                pytest.fail("CUDA foi ativada com o perfil Somente CPU")

            def __call__(self, *_, **__):
                return SimpleNamespace(itertracks=lambda **_: [])

        monkeypatch.setitem(sys.modules, "pyannote.audio", SimpleNamespace(Pipeline=Pipeline))
        assert diarize._run_pyannote(tmp_path / "a.wav", opts) == []
    else:
        captured = {}

        class StopAfterLoad(Exception):
            pass

        def load(**kwargs):
            captured.update(kwargs)
            raise StopAfterLoad

        monkeypatch.setitem(sys.modules, "speechbrain.inference.speaker", SimpleNamespace(EncoderClassifier=SimpleNamespace(from_hparams=load)))
        monkeypatch.setattr(diarize, "_read_wav_mono", lambda _: (None, 16000))
        monkeypatch.setattr(diarize, "_limit_torch_threads", lambda _: None)
        with pytest.raises(StopAfterLoad):
            diarize._run_ecapa(tmp_path / "a.wav", opts, [SegmentInfo(id=0, start=0, end=4, text="Olá")])
        assert captured["run_opts"]["device"] == "cpu"


def test_fallback_policy_and_no_implicit_pull(server, tmp_path):
    host, handler = server
    handler.fail_preferred = True
    result = summarize.summarize_transcript(
        "Texto", options(tmp_path, host, ollama_allow_fallback=False)
    )
    assert not result.available
    assert len([r for r, b in handler.calls if r == "/api/chat"]) == 1
    assert all(route != "/api/pull" for route, _ in handler.calls)


def test_total_deadline_does_not_retry_uncertain_inference(server, tmp_path):
    host, handler = server
    handler.delay = 1.5
    started = time.monotonic()
    result = summarize.summarize_transcript(
        "Texto", options(tmp_path, host, ollama_timeout=1, ollama_retries=2)
    )
    assert time.monotonic() - started < 1.4
    assert not result.available and "não confirmada" in result.reason
    assert len([r for r, b in handler.calls if r == "/api/chat"]) == 1


def test_json_recovery_and_concurrent_writers(tmp_path):
    file = tmp_path / "prefs.json"
    json_store.write(file, {"old": 1})
    json_store.write(file, {"old": 2})
    file.write_text("{")
    assert json_store.read(file, {}) == {"old": 1}
    assert list(tmp_path.glob("prefs.json.corrupt-*"))
    errors = []

    def update(index):
        try:
            json_store.update(file, {}, lambda raw: {**raw, str(index): index})
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=update, args=(i,)) for i in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert not errors and len(json_store.read(file, {})) == 9


def test_incremental_resume_matches_uninterrupted_windowed_mode(tmp_path, monkeypatch):
    wav = tmp_path / "a.wav"
    with wave.open(str(wav), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(16000)
        output.writeframes(b"\0\0" * 16000 * 65)
    calls = []

    def fake(*_, **__):
        calls.append(1)
        return transcribe.TranscriptionOutput(
            segments=[
                SegmentInfo(
                    id=0, start=1, end=2, text="Olá", words=[WordInfo(start=1, end=2, word="Olá")]
                )
            ],
            language=LanguageInfo(code="pt"),
            runtime=RuntimeChoice("cpu", "int8", "tiny", None, []),
        )

    monkeypatch.setattr(transcribe, "transcribe_audio", fake)
    opts = options(tmp_path, model="tiny", asr_chunk_seconds=30)

    def interrupted(fraction, message):
        if fraction >= 1 / 3:
            raise InterruptedError("power loss")

    with pytest.raises(InterruptedError):
        transcribe_windows(wav, opts, tmp_path / "resume.json", interrupted)
    assert len(calls) == 1
    resumed = transcribe_windows(wav, opts, tmp_path / "resume.json")
    assert len(calls) == 3
    baseline = transcribe_windows(wav, opts, tmp_path / "full.json")
    assert asdict(resumed) == asdict(baseline)
    assert [s.start for s in resumed.segments] == [1, 31, 61]
    assert (tmp_path / "resume.json").stat().st_size < 20000
    transcribe_windows(wav, replace(opts, language="en"), tmp_path / "resume.json")
    assert len(calls) == 9  # option change invalidates every window


def test_retry_postprocess_never_runs_asr_or_moves_original(tmp_path, monkeypatch):
    from tests_helpers import write_fake_result

    from lauda.serialize import read_json, write_json

    saved = tmp_path / "a.data.json"
    write_fake_result(saved)
    result = read_json(saved)
    result.outputs = {"data.json": str(saved)}
    write_json(saved, result)
    monkeypatch.setattr(pipeline, "transcribe_audio", lambda *_a, **_k: pytest.fail("ASR repeated"))
    monkeypatch.setattr(pipeline, "move_into", lambda *_a, **_k: pytest.fail("original moved"))
    monkeypatch.setattr(
        pipeline,
        "summarize_transcript",
        lambda *_: SummaryInfo(available=True, summary="Novo resumo"),
    )
    result = pipeline.process_media(
        options(tmp_path, postprocess_from=str(saved), summarize=True, move_original=True)
    )
    assert result.summary.summary == "Novo resumo"
    assert read_json(saved).text == "resultado de teste"


def test_invalid_json_objects_are_refused():
    for raw in ("[]", "null", "42", ""):
        with pytest.raises(ValueError):
            summarize._parse_json_block(raw)


def test_gpu_model_is_released_before_loading_cpu_fallback(tmp_path, monkeypatch):
    released = []
    class Model:
        def __del__(self):
            released.append(True)
    choice = RuntimeChoice('cuda', 'float16', 'tiny', 'test GPU', [])
    monkeypatch.setattr(transcribe, 'select_runtime', lambda **_: choice)
    monkeypatch.setattr(transcribe, 'detect_hardware', lambda: None)
    monkeypatch.setattr(transcribe, 'load_model_with_fallback', lambda *_a, **_kw: (Model(), choice))
    def run(model, runtime, *_a, **_kw):
        if runtime.device == 'cuda':
            raise transcribe._GpuRuntimeFailure('out of memory')
        return transcribe.TranscriptionOutput(runtime=runtime)
    def load(*_):
        assert released, 'GPU model retained by exception traceback'
        return object()
    monkeypatch.setattr(transcribe, '_run_transcription', run)
    monkeypatch.setattr(transcribe, '_load_model', load)
    assert transcribe.transcribe_audio(tmp_path/'a.wav', options(tmp_path, model='tiny')).runtime.device == 'cpu'
