"""Testes de empacotamento, despacho --bridge/--worker e caminhos congelados."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from lauda import electron_bridge, environment_check, ffmpeg_tools, hardware
from lauda.config import JobOptions

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import build_release  # noqa: E402


def test_dispatch_frozen_bridge_e_worker(tmp_path, monkeypatch):
    calls: list[tuple[str, list[str]]] = []

    def fake_bridge(argv=None):
        calls.append(("bridge", list(argv or [])))
        return 0

    from lauda import worker as worker_mod

    def fake_worker(argv=None):
        calls.append(("worker", list(argv or [])))
        return 0

    monkeypatch.setattr(electron_bridge, "main", fake_bridge)
    monkeypatch.setattr(worker_mod, "main", fake_worker)

    req = str(tmp_path / "req.json")
    assert electron_bridge.dispatch_frozen(["--bridge", "hardware", req]) == 0
    assert electron_bridge.dispatch_frozen(["--bridge", "models", req]) == 0
    assert electron_bridge.dispatch_frozen(["--bridge", "task", req]) == 0
    assert electron_bridge.dispatch_frozen(["--bridge", "run", req]) == 0
    assert electron_bridge.dispatch_frozen(["--worker", req]) == 0

    assert calls == [
        ("bridge", ["hardware", req]),
        ("bridge", ["models", req]),
        ("bridge", ["task", req]),
        ("bridge", ["run", req]),
        ("worker", [req]),
    ]


def test_dispatch_frozen_recusa_sem_modo_quando_headless(capsys):
    rc = electron_bridge.dispatch_frozen(["desconhecido"], allow_desktop=False)
    assert rc == 2
    payload = json.loads(capsys.readouterr().out.strip())
    assert payload["t"] == "error"
    assert "--bridge" in payload["message"]


def test_dispatch_frozen_permite_desktop_apenas_quando_habilitado(monkeypatch):
    import types

    called: list[str] = []
    fake_desktop = types.ModuleType("lauda.desktop")
    fake_desktop.main = lambda: called.append("desktop") or 0  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "lauda.desktop", fake_desktop)

    assert electron_bridge.dispatch_frozen([], allow_desktop=True) == 0
    assert called == ["desktop"]


@pytest.mark.parametrize("entrypoint", ["worker_entry.py", "entrada.py"])
def test_entrypoints_empacotados_despacham_bridge_em_subprocesso(tmp_path, entrypoint):
    req = tmp_path / "request.json"
    req.write_text(json.dumps({"output_dir": str(tmp_path / "saida")}), encoding="utf-8")
    profile = tmp_path / "profile"
    profile.mkdir()

    env = {
        **os.environ,
        "PYTHONPATH": str(ROOT / "src"),
        "PYTHONUTF8": "1",
        "LAUDA_PROFILE_DIR": str(profile),
        "LAUDA_OFFLINE": "1",
        "HF_HUB_OFFLINE": "1",
    }
    proc = subprocess.run(
        [sys.executable, str(ROOT / "packaging" / entrypoint), "--bridge", "models", str(req)],
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    data = json.loads(proc.stdout.strip().splitlines()[-1])
    assert "available" in data
    assert "diagnosis" in data


def test_worker_entry_subprocesso_rejeita_chamada_sem_flag(tmp_path):
    env = {**os.environ, "PYTHONPATH": str(ROOT / "src"), "PYTHONUTF8": "1"}
    proc = subprocess.run(
        [sys.executable, str(ROOT / "packaging" / "worker_entry.py")],
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=15,
        check=False,
    )
    assert proc.returncode == 2
    payload = json.loads(proc.stdout.strip().splitlines()[-1])
    assert payload["t"] == "error"


def test_environment_check_em_modo_empacotado_usa_lauda_app_root(tmp_path, monkeypatch):
    app_root = tmp_path / "resources" / "app"
    for rel in ("renderer/index.html", "electron/main.js", "electron/preload.cjs"):
        file = app_root / "dist" / rel
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("fixture", encoding="utf-8")

    backend_exe = tmp_path / "resources" / "backend" / "lauda-worker.exe"
    backend_exe.parent.mkdir(parents=True, exist_ok=True)
    backend_exe.write_text("exe", encoding="utf-8")

    model = tmp_path / "weights"
    model.mkdir()
    for name in ("model.bin", "config.json", "tokenizer.json"):
        (model / name).write_text("fixture", encoding="utf-8")

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", str(backend_exe))
    monkeypatch.setenv("LAUDA_APP_ROOT", str(app_root))
    monkeypatch.setattr(environment_check, "resolve_tools", lambda: ffmpeg_tools.FFmpegTools("/ffmpeg", "/ffprobe", "test"))
    monkeypatch.setattr(environment_check, "detect_hardware", lambda: hardware.HardwareInfo(False, 0, None, None, 4, 16, "test"))
    monkeypatch.setattr(
        environment_check,
        "diagnose",
        lambda _: {
            "available": False,
            "models": [],
            "errors": {"/api/tags": "off"},
            "endpoint": {"host": "http://127.0.0.1:1", "scope": "loopback", "local": True},
        },
    )

    opts = JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out", model=str(model), models_dir=tmp_path / "models", auto_title=False)
    result = environment_check.check_environment(opts)
    checks = {c["item"]: c for c in result["checks"]}
    assert checks["Interface compilada"]["ok"] is True

    (app_root / "dist" / "renderer" / "index.html").unlink()
    result_missing = environment_check.check_environment(opts)
    checks_missing = {c["item"]: c for c in result_missing["checks"]}
    assert checks_missing["Interface compilada"]["ok"] is False
    assert "Reinstale" in checks_missing["Interface compilada"]["fix"]


def test_ffmpeg_bundled_dirs_inclui_pasta_separada_em_resources_ffmpeg(tmp_path, monkeypatch):
    backend_exe = tmp_path / "resources" / "backend" / "lauda-worker.exe"
    backend_exe.parent.mkdir(parents=True)
    backend_exe.write_text("exe", encoding="utf-8")
    ffmpeg_dir = tmp_path / "resources" / "ffmpeg"
    ffmpeg_dir.mkdir(parents=True)

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", str(backend_exe))
    monkeypatch.delattr(sys, "_MEIPASS", raising=False)

    dirs = ffmpeg_tools._bundled_dirs()
    assert ffmpeg_dir.resolve() in [d.resolve() for d in dirs]


def test_build_release_separa_destinos_e_preserva_dist(tmp_path, monkeypatch):
    fake_root = tmp_path / "repo"
    (fake_root / "dist" / "renderer").mkdir(parents=True)
    sentinel = fake_root / "dist" / "renderer" / "index.html"
    sentinel.write_text("frontend-ok", encoding="utf-8")
    (fake_root / "packaging").mkdir(parents=True)
    (fake_root / "packaging" / "lauda-worker.spec").write_text("# spec", encoding="utf-8")
    (fake_root / "release" / "backend" / "stale").mkdir(parents=True)
    (fake_root / "release" / "backend" / "stale" / "old.txt").write_text("old", encoding="utf-8")

    monkeypatch.setattr(build_release, "RAIZ", fake_root)
    monkeypatch.setattr(build_release, "RELEASE_ROOT", fake_root / "release")
    monkeypatch.setattr(build_release, "TKINTER_DIST", fake_root / "release" / "tkinter")
    monkeypatch.setattr(build_release, "BACKEND_DIST", fake_root / "release" / "backend")
    monkeypatch.setattr(build_release, "_pyinstaller_exe", lambda: "pyinstaller-mock")

    ran: list[list[str]] = []

    def fake_run(cmd, **_kwargs):
        ran.append(list(cmd))

    monkeypatch.setattr(build_release.subprocess, "run", fake_run)
    build_release.rodar_pyinstaller(
        fake_root / "packaging" / "lauda-worker.spec",
        fake_root / "release" / "backend",
        fake_root / "build" / "pyinstaller-backend",
    )

    assert sentinel.read_text(encoding="utf-8") == "frontend-ok"
    assert not (fake_root / "release" / "backend" / "stale").exists()
    assert "--distpath" in ran[0]
    dist_idx = ran[0].index("--distpath")
    assert Path(ran[0][dist_idx + 1]) == fake_root / "release" / "backend"


def test_receitas_electron_spec_e_installer_existem_com_regras_esperadas():
    spec = (ROOT / "packaging" / "lauda-worker.spec").read_text(encoding="utf-8")
    assert "worker_entry.py" in spec
    assert 'name="lauda-worker"' in spec
    assert '"tkinter"' in spec

    iss = (ROOT / "packaging" / "installer-electron.iss").read_text(encoding="utf-8")
    assert "CloseApplications=yes" in iss
    assert "PrivilegesRequired=lowest" in iss
    assert r"release\electron\{#AppName}\*" in iss
    assert r"release\installers" in iss
    uninstall_section = iss.split("[UninstallDelete]")[1].split("[Code]")[0]
    uninstall_directives = [
        line.strip() for line in uninstall_section.splitlines() if line.strip() and not line.strip().startswith(";")
    ]
    assert uninstall_directives
    assert all(".lauda" not in line for line in uninstall_directives)
