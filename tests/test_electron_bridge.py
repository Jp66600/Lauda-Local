"""Contrato da ponte Electron com o supervisor e o histórico reais."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from pathlib import Path

from conftest import ffmpeg_required

from lauda import electron_bridge, history, runner


def test_ponte_usa_supervisor_e_registra_resultado(tmp_path, monkeypatch, capsys):
    from tests_helpers import make_result

    result = make_result()
    result.outputs = {"report_txt": str(tmp_path / "laudo.txt")}
    received = {}

    def run(options, **kwargs):
        received["input"] = options.input_path
        received["cancel"] = kwargs["cancel"]
        kwargs["progress"]("asr", 0.5, "Transcrevendo")
        return result, []

    monkeypatch.setattr(runner, "run_with_recovery", run)
    cancel = threading.Event()
    assert electron_bridge.run_job({"input_path": str(tmp_path / "audio.wav"), "output_dir": str(tmp_path)}, cancel) == 0
    events = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert received["cancel"] is cancel
    assert events[-1] == {"t": "done", "outcome": "ok", "result": result.outputs, "deliveries": []}
    assert history.load()[0].file_name == "entrada.wav"


def test_cancelamento_nao_inventa_conclusao(tmp_path, monkeypatch, capsys):
    def cancelled(*args, **kwargs):
        raise runner.RecoveryFailed("Processamento cancelado.")

    monkeypatch.setattr(runner, "run_with_recovery", cancelled)
    cancel = threading.Event()
    cancel.set()
    assert electron_bridge.run_job({"input_path": str(tmp_path), "output_dir": str(tmp_path)}, cancel) == 0
    assert json.loads(capsys.readouterr().out)["t"] == "cancelled"
    assert history.load() == []


def test_falha_tem_evento_e_historico(tmp_path, monkeypatch, capsys):
    def fail(*args, **kwargs):
        raise RuntimeError("falhou")

    monkeypatch.setattr(runner, "run_with_recovery", fail)
    assert electron_bridge.run_job({"input_path": str(tmp_path), "output_dir": str(tmp_path)}, threading.Event()) == 1
    assert json.loads(capsys.readouterr().out)["message"] == "falhou"
    assert history.load()[0].status == "erro"


@ffmpeg_required
def test_supervisor_real_entrega_zip_e_historico(tmp_path, silent_video):
    home = tmp_path / "home"
    home.mkdir()
    payload = {"input_path": str(silent_video), "output_dir": str(tmp_path / "saida"), "create_zip": True}
    script = (
        "import json,sys,threading; from lauda.electron_bridge import run_job; "
        "raise SystemExit(run_job(json.loads(sys.argv[1]),threading.Event()))"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script, json.dumps(payload)],
        env={**os.environ, "USERPROFILE": str(home), "HOME": str(home), "PYTHONUTF8": "1"},
        capture_output=True, text=True, encoding="utf-8", timeout=30,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    done = json.loads(proc.stdout.strip().splitlines()[-1])
    assert done["t"] == "done"
    assert Path(done["result"]["zip"]).is_file()
    entries = json.loads((home / ".lauda" / "history.json").read_text(encoding="utf-8"))
    assert entries[0]["file_name"] == silent_video.name


@ffmpeg_required
def test_modelo_ausente_termina_como_erro_com_causa_e_saidas(tmp_path, tone_wav):
    """Falha real de carga do ASR, pelo supervisor e pelo worker verdadeiros."""
    home = tmp_path / "home"
    home.mkdir()
    payload = {
        "input_path": str(tone_wav), "output_dir": str(tmp_path / "saida"), "model": "tiny",
        "models_dir": str(tmp_path / "sem-pesos"), "device": "cpu", "write_srt": True,
    }
    script = (
        "import json,sys,threading; from lauda.electron_bridge import run_job; "
        "raise SystemExit(run_job(json.loads(sys.argv[1]),threading.Event()))"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script, json.dumps(payload)],
        env={**os.environ, "USERPROFILE": str(home), "HOME": str(home), "PYTHONUTF8": "1",
             "LAUDA_OFFLINE": "1", "HF_HUB_OFFLINE": "1"},
        capture_output=True, text=True, encoding="utf-8", timeout=60,
    )
    assert proc.returncode == 1, proc.stdout + proc.stderr
    event = json.loads(proc.stdout.strip().splitlines()[-1])
    assert (event["t"], event["outcome"]) == ("error", "transcription_failed")
    assert "'tiny' não está em" in event["message"] and "Baixe o modelo" in event["message"]
    assert Path(event["result"]["data.json"]).is_file()
    assert {item["id"]: item["status"] for item in event["deliveries"]}["subtitles.srt"] == "failed"
    entry = json.loads((home / ".lauda" / "history.json").read_text(encoding="utf-8"))[0]
    assert (entry["status"], entry["outcome"]) == ("erro", "transcription_failed")
