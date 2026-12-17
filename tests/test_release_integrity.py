from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import check_release_integrity as cri  # noqa: E402


def _copy_repo_metadata(tmp_path: Path) -> Path:
    (tmp_path / "src" / "lauda").mkdir(parents=True)
    (tmp_path / "packaging").mkdir(parents=True)
    for rel in (
        "package.json",
        "package-lock.json",
        "pyproject.toml",
        "requirements.txt",
        "requirements-dev.txt",
        "requirements-amd.txt",
        "requirements-gpu.txt",
        "requirements-diarize.txt",
        "src/lauda/__init__.py",
        "packaging/installer.iss",
        "packaging/installer-electron.iss",
        "packaging/LEIA-ME.txt",
        "packaging/requirements-build.txt",
    ):
        shutil.copy2(ROOT / rel, tmp_path / rel)
    return tmp_path


def test_repositorio_atual_tem_versao_e_travas_integros() -> None:
    assert cri.run_checks(ROOT, check_env=True, check_dev_env=True) == []


def test_conversao_semver_para_pep440() -> None:
    assert cri.semver_to_pep440("0.22.0-beta") == "0.22.0b1"
    assert cri.semver_to_pep440("0.22.0-beta.2") == "0.22.0b2"
    assert cri.semver_to_pep440("0.22.0-alpha") == "0.22.0a1"
    assert cri.semver_to_pep440("1.0.0-rc.3") == "1.0.0rc3"
    assert cri.semver_to_pep440("1.0.0") == "1.0.0"
    with pytest.raises(ValueError):
        cri.semver_to_pep440("0.22-beta")


def test_detecta_divergencia_em_cada_arquivo_de_versao(tmp_path: Path) -> None:
    repo = _copy_repo_metadata(tmp_path)

    # 1) __init__.py divergente
    init_file = repo / "src" / "lauda" / "__init__.py"
    init_file.write_text('APP_VERSION = "0.21.0-beta"\n', encoding="utf-8")
    errors = cri.check_versions(repo)
    assert any("src/lauda/__init__.py" in err for err in errors)
    shutil.copy2(ROOT / "src/lauda/__init__.py", init_file)

    # 2) pyproject.toml divergente
    pyproject = repo / "pyproject.toml"
    pyproject.write_text(pyproject.read_text(encoding="utf-8").replace("0.22.0b1", "0.21.0b1"), encoding="utf-8")
    errors = cri.check_versions(repo)
    assert any("pyproject.toml" in err for err in errors)
    shutil.copy2(ROOT / "pyproject.toml", pyproject)

    # 3) package-lock.json divergente em packages[""]
    lock_file = repo / "package-lock.json"
    lock_data = json.loads(lock_file.read_text(encoding="utf-8"))
    lock_data["packages"][""]["version"] = "0.20.0-beta"
    lock_file.write_text(json.dumps(lock_data), encoding="utf-8")
    errors = cri.check_versions(repo)
    assert any('package-lock.json (packages[""])' in err for err in errors)
    shutil.copy2(ROOT / "package-lock.json", lock_file)

    # 4) installer.iss divergente
    iss_file = repo / "packaging" / "installer.iss"
    iss_file.write_text(iss_file.read_text(encoding="utf-8").replace("0.22.0-beta", "0.20.0-beta"), encoding="utf-8")
    errors = cri.check_versions(repo)
    assert any("packaging/installer.iss" in err for err in errors)
    shutil.copy2(ROOT / "packaging/installer.iss", iss_file)

    # 5) installer-electron.iss divergente
    iss_electron = repo / "packaging" / "installer-electron.iss"
    iss_electron.write_text(iss_electron.read_text(encoding="utf-8").replace("0.22.0-beta", "0.20.0-beta"), encoding="utf-8")
    errors = cri.check_versions(repo)
    assert any("packaging/installer-electron.iss" in err for err in errors)
    shutil.copy2(ROOT / "packaging/installer-electron.iss", iss_electron)

    # 6) packaging/LEIA-ME.txt divergente
    leia_file = repo / "packaging" / "LEIA-ME.txt"
    leia_file.write_text(leia_file.read_text(encoding="utf-8").replace("0.22.0-beta", "0.20.0-beta"), encoding="utf-8")
    errors = cri.check_versions(repo)
    assert any("packaging/LEIA-ME.txt" in err for err in errors)


def test_detecta_quebra_da_trava_pyav_ou_dependencia_sem_pin(tmp_path: Path) -> None:
    repo = _copy_repo_metadata(tmp_path)

    pyproject = repo / "pyproject.toml"
    pyproject.write_text(pyproject.read_text(encoding="utf-8").replace('"av>=11,<19"', '"av>=11"'), encoding="utf-8")
    errors = cri.check_dependency_locks(repo)
    assert any("av<19" in err for err in errors)
    shutil.copy2(ROOT / "pyproject.toml", pyproject)

    req = repo / "requirements.txt"
    req.write_text(req.read_text(encoding="utf-8").replace("av==18.1.1", "av==19.0.0"), encoding="utf-8")
    errors = cri.check_dependency_locks(repo)
    assert any("av==19.0.0" in err for err in errors)

    req.write_text(req.read_text(encoding="utf-8").replace("av==19.0.0", "av>=18,<19"), encoding="utf-8")
    errors = cri.check_dependency_locks(repo)
    assert any("sem trava exata" in err for err in errors)
    shutil.copy2(ROOT / "requirements.txt", req)

    build_req = repo / "packaging" / "requirements-build.txt"
    build_req.write_text(build_req.read_text(encoding="utf-8") + "\ngradio==5.0.0\n", encoding="utf-8")
    errors = cri.check_dependency_locks(repo)
    assert any("gradio" in err for err in errors)


def test_detecta_drift_em_ambiente_instalado(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo = _copy_repo_metadata(tmp_path)
    real_version = cri.metadata.version

    def fake_version(pkg: str) -> str:
        if cri.normalize_pkg(pkg) == "av":
            return "19.0.0"
        return real_version(pkg)

    monkeypatch.setattr(cri.metadata, "version", fake_version)
    errors = cri.check_installed_environment(repo)
    assert any("av" in err and "19.0.0" in err for err in errors)


def test_cli_retorna_codigo_1_em_divergencia(tmp_path: Path) -> None:
    repo = _copy_repo_metadata(tmp_path)
    init_file = repo / "src" / "lauda" / "__init__.py"
    init_file.write_text('APP_VERSION = "9.9.9"\n', encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, str(SCRIPTS_DIR / "check_release_integrity.py"), "--root", str(repo)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 1
    assert "APP_VERSION" in proc.stderr or "__init__.py" in proc.stderr


def test_build_release_recusa_ambiente_com_versao_ou_trava_divergente(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import build_release

    monkeypatch.setattr(cri, "run_checks", lambda *a, **kw: ["Divergência simulada"])
    with pytest.raises(SystemExit, match="verificação de versão/dependências"):
        build_release.conferir_ambiente()
