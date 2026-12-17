"""Diagnóstico somente leitura com instalações e serviços isolados."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from lauda import environment_check, hardware, ollama_runtime
from lauda.config import JobOptions
from lauda.ffmpeg_tools import FFmpegTools


@pytest.fixture
def installation(tmp_path, monkeypatch):
    root = tmp_path / "app"
    page = root / "dist/renderer/index.html"
    page.parent.mkdir(parents=True)
    page.write_text("<html></html>")
    for name in ("electron/main.js", "electron/preload.cjs"):
        file = root / "dist" / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("// fixture")
    monkeypatch.setattr(environment_check, "PROJECT_ROOT", root, raising=False)
    monkeypatch.setattr(environment_check, "resolve_tools", lambda: FFmpegTools("/ffmpeg", "/ffprobe", "test"))
    hw = hardware.HardwareInfo(False, 0, None, None, 4, 16, "test")
    monkeypatch.setattr(environment_check, "detect_hardware", lambda: hw)
    monkeypatch.setattr(environment_check, "diagnose", lambda _: {
        "available": False, "models": [], "errors": {"/api/tags": "conexão recusada"},
        "endpoint": {"host": "http://127.0.0.1:1", "scope": "loopback", "local": True},
    })
    model = tmp_path / "weights"
    model.mkdir()
    for name in ("model.bin", "config.json", "tokenizer.json"):
        (model / name).write_text("fixture")
    return JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out", model=str(model), models_dir=tmp_path / "cache", auto_title=False)


def by_name(result):
    return {item["item"]: item for item in result["checks"]}


def test_ambiente_pronto_sem_ollama_e_sem_criar_pastas(installation):
    result = environment_check.check_environment(installation)
    assert result["ready"]
    checks = by_name(result)
    assert not checks["Ollama"]["required"]
    assert checks["ffmpeg/ffprobe"]["path"] == "/ffmpeg"
    assert "/ffprobe" in checks["ffmpeg/ffprobe"]["reason"]
    assert checks["Espaço para resultados"]["free_bytes"] > 0
    assert checks["Espaço para pesos ASR"]["free_bytes"] > 0
    assert not installation.output_dir.exists()
    assert not installation.models_dir.exists()


def test_sem_ffmpeg_preserva_os_demais_diagnosticos(installation, monkeypatch):
    def absent():
        raise FileNotFoundError("ffmpeg ausente")
    monkeypatch.setattr(environment_check, "resolve_tools", absent)
    result = environment_check.check_environment(installation)
    assert not result["ready"]
    assert "LAUDA_FFMPEG" in by_name(result)["ffmpeg/ffprobe"]["fix"]
    assert by_name(result)["Pesos ASR"]["ok"]


@pytest.mark.parametrize("file", ["renderer/index.html", "electron/main.js", "electron/preload.cjs"])
def test_build_incompleto_orienta_preparo(installation, file):
    (environment_check.PROJECT_ROOT / "dist" / file).unlink()
    result = environment_check.check_environment(installation)
    assert not result["ready"]
    assert "npm run build" in by_name(result)["Interface compilada"]["fix"]


@pytest.mark.parametrize("empty", [True, False])
def test_modelo_vazio_ou_ausente_orienta_instalacao(installation, empty):
    file = Path(installation.model) / "model.bin"
    file.write_bytes(b"") if empty else file.unlink()
    check = by_name(environment_check.check_environment(installation))["Pesos ASR"]
    assert not check["ok"]
    assert "model.bin" in check["reason"]
    assert "explicitamente" in check["fix"]


def test_gpu_indisponivel_expoe_alternativa_cpu(installation):
    result = environment_check.check_environment(installation)
    check = by_name(result)["Aceleração ASR"]
    assert not check["required"]
    assert "CPU" in check["reason"]
    assert result["ready"]


def test_ollama_obrigatorio_apenas_para_opcoes_selecionadas(installation):
    installation.summarize = True
    checks = by_name(environment_check.check_environment(installation))
    assert checks["Ollama"]["required"] and not checks["Ollama"]["ok"]
    assert checks["Ollama"]["path"] == "http://127.0.0.1:1"
    assert "conexão recusada" in checks["Ollama"]["reason"]
    assert "desative" in checks["Ollama"]["fix"]


@pytest.mark.parametrize("model", ["small", "large-v3-turbo", "distil-large-v3"])
def test_cache_usa_repositorio_real_e_revisao_atual(installation, model):
    from faster_whisper.utils import _MODELS

    installation.model = model
    repo = installation.models_dir / ("models--" + _MODELS[model].replace("/", "--"))
    # An older complete snapshot must not mask an incomplete current revision.
    for rev in ("old", "current"):
        folder = repo / "snapshots" / rev
        folder.mkdir(parents=True)
        for name in ("model.bin", "config.json", "tokenizer.json"):
            (folder / name).write_text("fixture")
    ref = repo / "refs/main"
    ref.parent.mkdir()
    ref.write_text("current")
    file = repo / "snapshots/current/model.bin"
    file.write_bytes(b"")
    check = by_name(environment_check.check_environment(installation))["Pesos ASR"]
    assert not check["ok"]
    assert check["path"] == str(file.parent)
    file.write_text("fixture")
    assert by_name(environment_check.check_environment(installation))["Pesos ASR"]["ok"]


def test_dependencia_ausente_distingue_opcional_de_obrigatoria(installation, monkeypatch):
    original = environment_check.version

    def package_version(package):
        if package in ("speechbrain", "onnxruntime-directml"):
            raise environment_check.PackageNotFoundError(package)
        return original(package)

    monkeypatch.setattr(environment_check, "version", package_version)
    result = environment_check.check_environment(installation)
    assert result["ready"]
    assert not by_name(result)["onnxruntime-directml"]["required"]
    installation.diarize = True
    assert not environment_check.check_environment(installation)["ready"]


def test_sem_espaco_nao_informa_pronto(installation, monkeypatch):
    from collections import namedtuple

    usage = namedtuple("usage", "total used free")
    monkeypatch.setattr(environment_check.shutil, "disk_usage", lambda _: usage(100, 100, 0))
    result = environment_check.check_environment(installation)
    assert not result["ready"]
    assert by_name(result)["Espaço para resultados"]["free_bytes"] == 0


def test_diarizacao_auto_respeita_backend_disponivel(installation, monkeypatch):
    from lauda import diarize

    installation.diarize = True
    monkeypatch.setattr(diarize, "check_readiness", lambda _: diarize.DiarizationReadiness(True, "pesos locais", "pyannote"))
    monkeypatch.setattr(environment_check, "version", lambda package: "fixture")
    checks = by_name(environment_check.check_environment(installation))
    assert checks["pyannote.audio"]["required"]
    assert not checks["speechbrain"]["required"]
    assert checks["Diarização"]["path"] == "pyannote"


@pytest.mark.parametrize("host,local", [("http://localhost:11434", True), ("http://127.3.4.5:11434", True), ("http://[::1]:11434", True), ("https://servidor.example:11434", False)])
def test_destino_efetivo_inclui_ambiente_e_classificacao(tmp_path, monkeypatch, host, local):
    monkeypatch.setenv("OLLAMA_HOST", host)
    options = JobOptions(input_path=tmp_path, output_dir=tmp_path)
    monkeypatch.setattr(ollama_runtime, "request", lambda _, route: {"version": "fixture"} if route == "/api/version" else {"models": []})
    result = ollama_runtime.diagnose(options)
    assert result["endpoint"]["host"] == host
    assert result["endpoint"]["local"] is local
    assert result["available"]
    assert "texto" in result["endpoint"]["notice"]


@pytest.mark.parametrize("host", ["file:///a", "http://u:p@localhost", "http://localhost?token=x", "http://localhost:invalid", "http://localhost:65536"])
def test_endpoint_invalido_recusado_antes_da_rede(host):
    with pytest.raises(ValueError):
        ollama_runtime.endpoint(host)


@pytest.mark.parametrize("route", ["/api/version", "/api/tags", "/api/ps"])
@pytest.mark.parametrize("payload", [{}, {"models": None}, {"models": ["inválido"]}])
def test_resposta_http_malformada_vira_diagnostico(tmp_path, route, payload):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            value = payload if self.path == route else {"version": "test"} if self.path == "/api/version" else {"models": []}
            data = json.dumps(value).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            options = JobOptions(input_path=tmp_path, output_dir=tmp_path, ollama_host=f"http://127.0.0.1:{server.server_port}")
            result = ollama_runtime.diagnose(options)
            assert route in result["errors"]
            if route == "/api/tags":
                assert not result["available"]
        finally:
            server.shutdown()
            thread.join(timeout=2)
