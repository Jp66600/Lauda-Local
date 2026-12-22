"""Testes de download, instalação, limitação, tratamento de erro e desinstalação de modelos."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from lauda import model_manager, onnx_engine
from lauda.config import JobOptions
from lauda.desktop_services import run_task
from lauda.hardware import inspect_asr_model_local
from lauda.model_manager import (
    DownloadLimits,
    DownloadValidationError,
    RemoteFileSpec,
    install_model,
    list_models_inventory,
    uninstall_model,
)


def _options(tmp_path: Path, *, ollama_host: str = "http://127.0.0.1:1") -> JobOptions:
    models_dir = tmp_path / "models"
    models_dir.mkdir(parents=True, exist_ok=True)
    return JobOptions(
        input_path=tmp_path,
        output_dir=tmp_path / "out",
        models_dir=models_dir,
        ollama_host=ollama_host,
    )


class _ModelFileServer:
    """Servidor HTTP local com suporte a Range, falhas simuladas e throttling testável."""

    def __init__(self, files: dict[str, bytes]) -> None:
        self.files = files
        self.fail_first_n: dict[str, int] = {}
        self.partial_cut_once: dict[str, int] = {}
        self.status_override: dict[str, int] = {}
        self.requests: list[tuple[str, str | None]] = []

        parent = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args) -> None:
                return

            def do_GET(self) -> None:
                rel = self.path.lstrip("/")
                range_hdr = self.headers.get("Range")
                parent.requests.append((rel, range_hdr))

                if rel in parent.status_override:
                    self.send_response(parent.status_override[rel])
                    self.end_headers()
                    return

                if parent.fail_first_n.get(rel, 0) > 0:
                    parent.fail_first_n[rel] -= 1
                    self.send_response(503)
                    self.end_headers()
                    return

                data = parent.files.get(rel)
                if data is None:
                    self.send_response(404)
                    self.end_headers()
                    return

                start = 0
                status = 200
                if range_hdr and range_hdr.startswith("bytes="):
                    raw_start = range_hdr[len("bytes="):].split("-")[0]
                    if raw_start.isdigit():
                        start = int(raw_start)
                        if start >= len(data):
                            self.send_response(416)
                            self.end_headers()
                            return
                        status = 206

                payload = data[start:]
                self.send_response(status)
                if status == 206:
                    self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()

                cut = parent.partial_cut_once.pop(rel, None)
                if cut is not None and cut < len(payload):
                    self.wfile.write(payload[:cut])
                    self.wfile.flush()
                    # Encerra abruptamente antes do Content-Length para testar retomada.
                    return

                for offset in range(0, len(payload), 16384):
                    self.wfile.write(payload[offset:offset + 16384])
                    self.wfile.flush()

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self._server.server_address[1]}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


def test_download_limits_valida_campos():
    dl = DownloadLimits.from_dict({"max_mb_per_sec": 5.5, "min_free_gb": 2.0, "max_retries": 3})
    assert dl.max_mb_per_sec == 5.5
    assert dl.min_free_gb == 2.0
    assert dl.max_retries == 3

    for bad in (
        {"max_mb_per_sec": -1},
        {"max_mb_per_sec": True},
        {"min_free_gb": -0.5},
        {"max_retries": 6},
        {"max_retries": -1},
        {"timeout_seconds": 1},
    ):
        with pytest.raises(ValueError):
            DownloadLimits.from_dict(bad)


def test_install_e_uninstall_ctranslate2_onnx_e_ecapa(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("LAUDA_OFFLINE", raising=False)
    monkeypatch.delenv("HF_HUB_OFFLINE", raising=False)
    opts = _options(tmp_path)
    server = _ModelFileServer({
        "ct2/model.bin": b"M" * 40_000,
        "ct2/config.json": b'{"ok":true}',
        "ct2/tokenizer.json": b'{"tok":1}',
        "ct2/vocabulary.txt": b"a\nb\n",
        "onnx/config.json": b'{"onnx":true}',
        "onnx/tokenizer.json": b'{"tok":1}',
        "onnx/preprocessor_config.json": b'{"pre":1}',
        "onnx/onnx/encoder_model_fp16.onnx": b"E" * 24_000,
        "onnx/onnx/decoder_model_merged_fp16.onnx": b"D" * 28_000,
        "ecapa/hyperparams.yaml": b"h: 1",
        "ecapa/embedding_model.ckpt": b"1" * 5000,
        "ecapa/mean_var_norm_emb.ckpt": b"2" * 500,
        "ecapa/classifier.ckpt": b"3" * 500,
        "ecapa/label_encoder.ckpt": b"4" * 500,
    })
    try:
        def fake_resolve(repo_id: str, **kwargs):
            if "faster-whisper-small" in repo_id:
                return "rev-small-1", [
                    RemoteFileSpec(f"{server.base_url}/ct2/model.bin", "model.bin", 40_000),
                    RemoteFileSpec(f"{server.base_url}/ct2/config.json", "config.json", len(b'{"ok":true}')),
                    RemoteFileSpec(f"{server.base_url}/ct2/tokenizer.json", "tokenizer.json", len(b'{"tok":1}')),
                    RemoteFileSpec(f"{server.base_url}/ct2/vocabulary.txt", "vocabulary.txt", len(b"a\nb\n")),
                ]
            if "whisper-tiny" in repo_id:
                return "rev-onnx-1", [
                    RemoteFileSpec(f"{server.base_url}/onnx/config.json", "config.json", len(b'{"onnx":true}'), optional=True),
                    RemoteFileSpec(f"{server.base_url}/onnx/tokenizer.json", "tokenizer.json", len(b'{"tok":1}'), optional=True),
                    RemoteFileSpec(f"{server.base_url}/onnx/preprocessor_config.json", "preprocessor_config.json", len(b'{"pre":1}'), optional=True),
                    RemoteFileSpec(f"{server.base_url}/onnx/onnx/encoder_model_fp16.onnx", "onnx/encoder_model_fp16.onnx", 24_000),
                    RemoteFileSpec(f"{server.base_url}/onnx/onnx/decoder_model_merged_fp16.onnx", "onnx/decoder_model_merged_fp16.onnx", 28_000),
                ]
            return "rev-ecapa-1", [
                RemoteFileSpec(f"{server.base_url}/ecapa/{name}", name, len(server.files[f"ecapa/{name}"]))
                for name in model_manager.ECAPA_FILES
            ]

        monkeypatch.setattr(model_manager, "_resolve_hf_repo_files", fake_resolve)

        events: list[dict] = []
        res_ct2 = install_model(
            "asr-ctranslate2", "small", opts,
            limits=DownloadLimits(max_mb_per_sec=0, min_free_gb=0.0, max_retries=1),
            emit_progress=events.append,
        )
        assert res_ct2["ok"] is True
        assert any("downloaded_bytes" in e for e in events)
        ok_ct2, _, missing_ct2, _ = inspect_asr_model_local("small", opts.models_dir, engine="ctranslate2")
        assert ok_ct2 is True and missing_ct2 == []

        res_onnx = install_model(
            "asr-onnx", "tiny", opts,
            limits=DownloadLimits(max_mb_per_sec=0, min_free_gb=0.0, max_retries=1),
        )
        assert res_onnx["ok"] is True
        ok_onnx, onnx_dir, missing_onnx, _ = inspect_asr_model_local("tiny", opts.models_dir, engine="onnx")
        assert ok_onnx is True and missing_onnx == []
        assert (onnx_dir / "onnx" / "encoder_model.onnx").read_bytes() == b"E" * 24_000

        res_ecapa = install_model(
            "diarize-ecapa", "ecapa", opts,
            limits=DownloadLimits(max_mb_per_sec=0, min_free_gb=0.0, max_retries=1),
        )
        assert res_ecapa["ok"] is True

        inv = list_models_inventory(opts)
        small_entry = next(m for m in inv["asr"] if m["id"] == "small")
        tiny_entry = next(m for m in inv["asr"] if m["id"] == "tiny")
        ecapa_entry = next(d for d in inv["diarization"] if d["id"] == "ecapa")
        assert small_entry["ctranslate2"]["installed"] is True
        assert small_entry["ctranslate2"]["size_bytes"] > 40_000
        assert tiny_entry["onnx"]["installed"] is True
        assert ecapa_entry["installed"] is True

        # Desinstalação de cada tipo libera espaço e atualiza o estado local.
        u1 = uninstall_model("asr-ctranslate2", "small", opts)
        assert u1["ok"] is True and u1["freed_bytes"] > 40_000
        assert inspect_asr_model_local("small", opts.models_dir, engine="ctranslate2")[0] is False

        u2 = uninstall_model("asr-onnx", "tiny", opts)
        assert u2["ok"] is True and u2["freed_bytes"] >= 52_000
        assert inspect_asr_model_local("tiny", opts.models_dir, engine="onnx")[0] is False

        u3 = uninstall_model("diarize-ecapa", "ecapa", opts)
        assert u3["ok"] is True and u3["freed_bytes"] >= 6_500
        assert uninstall_model("diarize-ecapa", "ecapa", opts)["ok"] is False
    finally:
        server.close()


def test_download_aplica_limite_de_banda_retomada_range_e_retentativas(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("LAUDA_OFFLINE", raising=False)
    monkeypatch.delenv("HF_HUB_OFFLINE", raising=False)
    opts = _options(tmp_path)
    payload = b"X" * (128 * 1024)  # 128 KB
    server = _ModelFileServer({
        "ecapa/hyperparams.yaml": b"h: 1",
        "ecapa/embedding_model.ckpt": payload,
        "ecapa/mean_var_norm_emb.ckpt": b"2" * 100,
        "ecapa/classifier.ckpt": b"3" * 100,
        "ecapa/label_encoder.ckpt": b"4" * 100,
    })
    # Falha 1x com 503 e corta 1x após 32 KB para validar retry + HTTP Range resume.
    server.fail_first_n["ecapa/embedding_model.ckpt"] = 1
    server.partial_cut_once["ecapa/embedding_model.ckpt"] = 32768
    try:
        monkeypatch.setattr(
            model_manager,
            "_resolve_hf_repo_files",
            lambda *_a, **_kw: (
                "rev-1",
                [
                    RemoteFileSpec(f"{server.base_url}/ecapa/{name}", name, len(server.files[f"ecapa/{name}"]))
                    for name in model_manager.ECAPA_FILES
                ],
            ),
        )
        # 0.25 MB/s = 256 KB/s -> 128 KB deve respeitar o limitador (~0.45s+)
        started = time.monotonic()
        res = install_model(
            "diarize-ecapa",
            "ecapa",
            opts,
            limits=DownloadLimits(max_mb_per_sec=0.25, min_free_gb=0.0, max_retries=3),
        )
        elapsed = time.monotonic() - started
        assert res["ok"] is True
        assert elapsed >= 0.35
        assert (opts.models_dir / "speechbrain" / "spkrec-ecapa-voxceleb" / "embedding_model.ckpt").read_bytes() == payload
        # Verifica que houve retomada via Range após o corte parcial.
        range_reqs = [hdr for rel, hdr in server.requests if rel == "ecapa/embedding_model.ckpt" and hdr]
        assert any(hdr == "bytes=32768-" for hdr in range_reqs)
    finally:
        server.close()


def test_download_trata_espaco_insuficiente_offline_403_e_cancelamento(tmp_path: Path, monkeypatch):
    opts = _options(tmp_path)

    # 1) Offline bloqueado antes de qualquer rede.
    monkeypatch.setenv("LAUDA_OFFLINE", "1")
    with pytest.raises(DownloadValidationError, match="modo offline"):
        install_model("diarize-ecapa", "ecapa", opts)
    monkeypatch.delenv("LAUDA_OFFLINE", raising=False)

    # 2) Espaço insuficiente bloqueado na pré-checagem.
    monkeypatch.setattr(model_manager, "_disk_stats", lambda _p: (100 * 1024**2, 100 * 1024**3))
    with pytest.raises(DownloadValidationError, match="Espaço insuficiente"):
        install_model("asr-ctranslate2", "small", opts, limits=DownloadLimits(min_free_gb=1.0))

    # 3) Erro HTTP 403 não faz retentativas infinitas e orienta sobre HF_TOKEN.
    monkeypatch.setattr(model_manager, "_disk_stats", lambda _p: (100 * 1024**3, 500 * 1024**3))
    server = _ModelFileServer({"gated/hyperparams.yaml": b"x"})
    server.status_override["gated/hyperparams.yaml"] = 403
    try:
        monkeypatch.setattr(
            model_manager,
            "_resolve_hf_repo_files",
            lambda *_a, **_kw: ("rev", [RemoteFileSpec(f"{server.base_url}/gated/hyperparams.yaml", "hyperparams.yaml", 10)]),
        )
        with pytest.raises(RuntimeError, match="HF_TOKEN"):
            install_model("diarize-ecapa", "ecapa", opts, limits=DownloadLimits(max_retries=3, min_free_gb=0.0))
        assert len(server.requests) == 1
    finally:
        server.close()

    # 4) Cancelamento imediato limpa staging .part e devolve cancelled=True.
    cancel = threading.Event()
    server2 = _ModelFileServer({
        "ecapa/hyperparams.yaml": b"h: 1",
        "ecapa/embedding_model.ckpt": b"Z" * (512 * 1024),
        "ecapa/mean_var_norm_emb.ckpt": b"2" * 100,
        "ecapa/classifier.ckpt": b"3" * 100,
        "ecapa/label_encoder.ckpt": b"4" * 100,
    })
    try:
        monkeypatch.setattr(
            model_manager,
            "_resolve_hf_repo_files",
            lambda *_a, **_kw: (
                "rev-1",
                [
                    RemoteFileSpec(f"{server2.base_url}/ecapa/{name}", name, len(server2.files[f"ecapa/{name}"]))
                    for name in model_manager.ECAPA_FILES
                ],
            ),
        )

        def on_prog(ev: dict) -> None:
            if ev.get("downloaded_bytes", 0) > 0:
                cancel.set()

        res_cancel = install_model(
            "diarize-ecapa",
            "ecapa",
            opts,
            limits=DownloadLimits(max_mb_per_sec=0.05, min_free_gb=0.0, max_retries=0),
            cancel=cancel,
            emit_progress=on_prog,
        )
        assert res_cancel["ok"] is False
        assert res_cancel["cancelled"] is True
        assert not (opts.models_dir / "speechbrain" / "spkrec-ecapa-voxceleb").exists()
        assert not any((opts.models_dir / ".downloads").glob("*")) if (opts.models_dir / ".downloads").exists() else True
    finally:
        server2.close()


def test_ollama_install_e_uninstall_via_api_local(tmp_path: Path):
    installed = [{"name": "qwen3:4b", "size": 2_600_000_000, "details": {"parameter_size": "4B"}}]
    deleted_calls: list[str] = []

    class FakeOllama(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:
            return

        def do_GET(self) -> None:
            if self.path == "/api/version":
                body = json.dumps({"version": "0.9.0"}).encode()
            elif self.path == "/api/tags":
                body = json.dumps({"models": installed}).encode()
            elif self.path == "/api/ps":
                body = json.dumps({"models": []}).encode()
            else:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            req = json.loads(self.rfile.read(length).decode() or "{}")
            if self.path == "/api/pull":
                installed.append({"name": req["model"], "size": 1_000_000})
                self.send_response(200)
                self.end_headers()
                self.wfile.write((json.dumps({"status": "downloading", "completed": 500_000, "total": 1_000_000}) + "\n").encode())
                self.wfile.write((json.dumps({"status": "success"}) + "\n").encode())
                return
            self.send_response(404)
            self.end_headers()

        def do_DELETE(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            req = json.loads(self.rfile.read(length).decode() or "{}")
            if self.path == "/api/delete":
                target = req.get("model")
                deleted_calls.append(target)
                before = len(installed)
                installed[:] = [m for m in installed if m["name"] != target]
                self.send_response(200 if len(installed) < before else 404)
                self.end_headers()
                return
            self.send_response(404)
            self.end_headers()

    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeOllama)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    host = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        opts = _options(tmp_path, ollama_host=host)
        pull_res = run_task(
            "install-model",
            {"kind": "ollama", "model": "qwen3:0.6b", "options": {"models_dir": str(opts.models_dir), "ollama_host": host}},
        )
        assert pull_res["ok"] is True
        inventory = list_models_inventory(opts)["ollama"]
        assert inventory["status_code"] == "ready"
        assert inventory["user_message"].startswith("Ollama disponível")
        assert inventory["can_start_local"] is False
        assert any(m["name"] == "qwen3:0.6b" for m in inventory["installed_models"])

        del_res = run_task(
            "uninstall-model",
            {"kind": "ollama", "model": "qwen3:4b", "options": {"models_dir": str(opts.models_dir), "ollama_host": host}},
        )
        assert del_res["ok"] is True
        assert del_res["freed_bytes"] == 2_600_000_000
        assert deleted_calls == ["qwen3:4b"]
    finally:
        server.shutdown()
        server.server_close()


def test_electron_bridge_model_catalog_cli(tmp_path: Path):
    req = tmp_path / "catalog.json"
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    onnx_dir = onnx_engine.model_dir_for(models_dir, "tiny")
    (onnx_dir / "onnx").mkdir(parents=True)
    for f in ("config.json", "tokenizer.json", "preprocessor_config.json", "onnx/encoder_model.onnx", "onnx/decoder_model_merged.onnx"):
        (onnx_dir / f).write_text("ok", encoding="utf-8")

    req.write_text(json.dumps({"models_dir": str(models_dir), "ollama_host": "http://127.0.0.1:1"}), encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, "-m", "lauda.electron_bridge", "model-catalog", str(req)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=20,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    data = json.loads(proc.stdout.strip().splitlines()[-1])
    assert len(data["asr"]) == 7
    tiny = next(m for m in data["asr"] if m["id"] == "tiny")
    assert tiny["onnx"]["installed"] is True
    assert len(data["diarization"]) == 2


def test_catalogo_preserva_estado_e_detalhe_sem_repetir_erro(tmp_path, monkeypatch):
    opts = _options(tmp_path)
    diagnosis = {
        "available": False, "endpoint": {"host": opts.ollama_host, "local": True},
        "status_code": "service_stopped", "binary_found": True, "binary_path": "/fixture/ollama",
        "can_start_local": True, "user_message": "O Ollama está instalado, mas o serviço local não está rodando.",
        "technical_detail": "conexão recusada", "errors": {"/api/version": "conexão recusada"},
    }
    monkeypatch.setattr(model_manager, "diagnose_ollama", lambda _: diagnosis)
    result = list_models_inventory(opts)["ollama"]
    for key in ("status_code", "binary_found", "binary_path", "can_start_local", "user_message", "technical_detail"):
        assert result[key] == diagnosis[key]
    assert result["reason"] == diagnosis["user_message"]


def test_tarefa_iniciar_ollama_valida_payload_e_propaga_cancelamento(tmp_path, monkeypatch):
    from lauda import ollama_service

    event = threading.Event()
    observed = []

    def start(opts, **kwargs):
        observed.append((opts, kwargs))
        return {"ok": True}

    monkeypatch.setattr(ollama_service, "start_local", start)
    assert run_task("start-ollama", {"options": {"ollama_host": "http://127.0.0.1:12345"}}, cancel=event)["ok"]
    assert observed[0][0].ollama_host == "http://127.0.0.1:12345"
    assert observed[0][1]["cancel"] is event
    for bad in ({"binary_path": "evil.exe"}, {"options": []}):
        with pytest.raises(ValueError):
            run_task("start-ollama", bad)


def test_gerenciamento_de_modelos_usa_ciclo_automatico_e_respeita_autostart_false(tmp_path, monkeypatch):
    from lauda import ollama_runtime, summarize

    observed = []
    stopped = []
    fake_proc = object()
    monkeypatch.setattr(model_manager, "diagnose_ollama", lambda _: {})
    monkeypatch.setattr(ollama_runtime, "find_local_binary", lambda: None)
    monkeypatch.setattr(summarize.shutil, "which", lambda _n: None)

    def ensure(opts, **_kw):
        observed.append(opts.ollama_autostart)
        if not opts.ollama_autostart:
            return False, None
        return True, fake_proc

    monkeypatch.setattr(summarize, "ensure_ollama", ensure)
    monkeypatch.setattr(summarize, "stop_ollama", lambda p: stopped.append(p))
    monkeypatch.setattr(summarize, "pull_model", lambda *_a, **_k: (True, "ok"))
    monkeypatch.setattr(summarize, "delete_model", lambda *_a, **_k: (True, "ok"))
    monkeypatch.setattr(summarize, "list_models", lambda *_a, **_k: ([], "ok"))

    opts = _options(tmp_path)
    assert install_model("ollama", "qwen3:0.6b", opts)["ok"] is True
    assert uninstall_model("ollama", "qwen3:0.6b", opts)["ok"] is True
    assert observed == [True, True]
    assert stopped == [fake_proc, fake_proc]

    opts_no_auto = JobOptions(
        input_path=opts.input_path,
        output_dir=opts.output_dir,
        models_dir=opts.models_dir,
        ollama_host=opts.ollama_host,
        ollama_autostart=False,
    )
    for operation in (install_model, uninstall_model):
        with pytest.raises(RuntimeError, match="Ollama"):
            operation("ollama", "qwen3:0.6b", opts_no_auto)
    assert observed == [True, True, False, False]
