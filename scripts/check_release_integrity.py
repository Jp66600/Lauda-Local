"""Verifica consistência de versão e travas de dependências reproduzíveis."""

from __future__ import annotations

import argparse
import ast
import json
import platform
import re
import sys
import tomllib
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

_SEMVER_RE = re.compile(
    r"^(?P<major>0|[1-9]\d*)\.(?P<minor>0|[1-9]\d*)\.(?P<patch>0|[1-9]\d*)"
    r"(?:-(?P<tag>alpha|beta|rc)(?:\.(?P<num>[1-9]\d*))?)?$"
)
_TAG_MAP = {"alpha": "a", "beta": "b", "rc": "rc"}
_PIN_RE = re.compile(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*==\s*([^;\s]+)\s*(?:;\s*(.+))?$")
_REQ_NAME_RE = re.compile(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(.*)$")


def normalize_pkg(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def semver_to_pep440(version: str) -> str:
    match = _SEMVER_RE.fullmatch(version.strip())
    if not match:
        raise ValueError(f"Versão semver inválida ou fora do padrão esperado: {version!r}")
    base = f"{match.group('major')}.{match.group('minor')}.{match.group('patch')}"
    tag = match.group("tag")
    if not tag:
        return base
    num = match.group("num") or "1"
    return f"{base}{_TAG_MAP[tag]}{num}"


def _read_init_version(path: Path) -> str:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == "APP_VERSION":
                    value = ast.literal_eval(node.value)
                    if isinstance(value, str):
                        return value
    raise ValueError(f"APP_VERSION não encontrado em {path}")


def _read_iss_version(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    match = re.search(r'^\s*#define\s+AppVersion\s+"([^"]+)"', text, flags=re.MULTILINE)
    if not match:
        raise ValueError(f"#define AppVersion não encontrado em {path}")
    return match.group(1)


def _read_readme_pkg_version(path: Path) -> str:
    first_line = path.read_text(encoding="utf-8").splitlines()[0] if path.exists() else ""
    prefix = "LAUDA LOCAL — versão de teste "
    if not first_line.startswith(prefix):
        raise ValueError(f"Cabeçalho de versão não encontrado em {path}")
    return first_line[len(prefix) :].strip()


def read_versions(root: Path) -> dict[str, str]:
    pkg = json.loads((root / "package.json").read_text(encoding="utf-8"))
    lock = json.loads((root / "package-lock.json").read_text(encoding="utf-8"))
    pyproject = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))
    lock_root_pkg = lock.get("packages", {}).get("", {})
    return {
        "package.json": str(pkg["version"]),
        "package-lock.json (root)": str(lock["version"]),
        'package-lock.json (packages[""])': str(lock_root_pkg["version"]),
        "src/lauda/__init__.py": _read_init_version(root / "src" / "lauda" / "__init__.py"),
        "pyproject.toml": str(pyproject["project"]["version"]),
        "packaging/installer.iss": _read_iss_version(root / "packaging" / "installer.iss"),
        "packaging/installer-electron.iss": _read_iss_version(root / "packaging" / "installer-electron.iss"),
        "packaging/LEIA-ME.txt": _read_readme_pkg_version(root / "packaging" / "LEIA-ME.txt"),
    }


def check_versions(root: Path, *, check_installed: bool = False) -> list[str]:
    errors: list[str] = []
    try:
        versions = read_versions(root)
    except Exception as exc:
        return [f"Falha ao ler versões do repositório: {exc}"]

    canonical = versions["package.json"]
    try:
        expected_pep440 = semver_to_pep440(canonical)
    except ValueError as exc:
        return [str(exc)]

    for source in (
        "package-lock.json (root)",
        'package-lock.json (packages[""])',
        "src/lauda/__init__.py",
        "packaging/installer.iss",
        "packaging/installer-electron.iss",
        "packaging/LEIA-ME.txt",
    ):
        found = versions[source]
        if found != canonical:
            errors.append(
                f"Divergência de versão em {source}: encontrado {found!r}, esperado {canonical!r}."
            )

    pyproject_found = versions["pyproject.toml"]
    if pyproject_found != expected_pep440:
        errors.append(
            f"Divergência de versão PEP 440 em pyproject.toml: encontrado {pyproject_found!r}, "
            f"esperado {expected_pep440!r} (para {canonical!r})."
        )

    if check_installed:
        try:
            installed_ver = metadata.version("lauda")
        except metadata.PackageNotFoundError:
            errors.append("Pacote 'lauda' não está instalado no ambiente Python atual.")
        else:
            if installed_ver != expected_pep440:
                errors.append(
                    f"Metadado instalado de 'lauda' divergente: encontrado {installed_ver!r}, "
                    f"esperado {expected_pep440!r}. Rode `pip install --no-deps -e .`."
                )

    return errors


def _iter_req_lines(path: Path) -> tuple[list[str], list[str]]:
    constraints: list[str] = []
    entries: list[str] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        if line.startswith(("-c ", "--constraint ")):
            constraints.append(line.split(None, 1)[1].strip())
            continue
        if line.startswith("-"):
            continue
        entries.append(line)
    return constraints, entries


def _parse_pinned_file(path: Path) -> tuple[list[str], dict[str, tuple[str, str | None]], list[str]]:
    constraints, entries = _iter_req_lines(path)
    pins: dict[str, tuple[str, str | None]] = {}
    errors: list[str] = []
    for entry in entries:
        match = _PIN_RE.fullmatch(entry)
        if not match:
            errors.append(f"{path.name}: dependência sem trava exata (==): {entry!r}")
            continue
        name = normalize_pkg(match.group(1))
        version = match.group(2)
        marker = match.group(3).strip() if match.group(3) else None
        pins[name] = (version, marker)
    return constraints, pins, errors


def _marker_applies(marker: str | None) -> bool:
    if not marker:
        return True
    try:
        from packaging.markers import Marker

        return bool(Marker(marker).evaluate())
    except ImportError:
        pass
    if marker == 'platform_system == "Windows"':
        return platform.system() == "Windows"
    if marker == 'platform_python_implementation != "PyPy"':
        return platform.python_implementation() != "PyPy"
    if "platform_machine" in marker:
        return platform.machine().lower() in {"x86_64", "amd64", "arm64", "aarch64"}
    return True


def _has_upper_bound(spec: str) -> bool:
    spec_part = spec.split(";", 1)[0]
    return any(op in spec_part for op in ("<", "~=", "=="))


def check_dependency_locks(root: Path) -> list[str]:
    errors: list[str] = []

    pyproject = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))
    deps = [str(item) for item in pyproject.get("project", {}).get("dependencies", [])]
    av_specs = [d for d in deps if normalize_pkg(_REQ_NAME_RE.match(d).group(1)) == "av"]  # type: ignore[union-attr]
    if not av_specs or not any("<19" in s for s in av_specs):
        errors.append("pyproject.toml deve manter a trava `av<19` (PyAV 19 quebra faster-whisper 1.2).")

    req_path = root / "requirements.txt"
    _, core_pins, core_parse_errors = _parse_pinned_file(req_path)
    errors.extend(core_parse_errors)

    required_core = {
        "faster-whisper": "1.2.1",
        "ctranslate2": "4.8.2",
        "av": "18.1.1",
        "huggingface-hub": None,
        "onnxruntime": None,
        "typer": None,
        "rich": None,
        "python-dotenv": None,
    }
    for pkg, expected_ver in required_core.items():
        if pkg not in core_pins:
            errors.append(f"requirements.txt deve fixar {pkg!r}.")
        elif expected_ver and core_pins[pkg][0] != expected_ver:
            errors.append(
                f"requirements.txt: {pkg}=={core_pins[pkg][0]} diverge da versão validada {expected_ver!r}."
            )

    if "av" in core_pins:
        av_ver = core_pins["av"][0]
        if av_ver == "18.1.0" or int(av_ver.split(".", 1)[0]) >= 19:
            errors.append(f"requirements.txt: versão inválida de av ({av_ver}); manter <19 e !=18.1.0.")

    for forbidden in ("pytest", "mypy", "ruff", "gradio", "gradio-client", "nvidia-cublas-cu12", "nvidia-cudnn-cu12"):
        if forbidden in core_pins:
            errors.append(f"requirements.txt não deve misturar dependência opcional/dev ({forbidden}).")

    dev_path = root / "requirements-dev.txt"
    dev_constraints, dev_pins, dev_errors = _parse_pinned_file(dev_path)
    errors.extend(dev_errors)
    if "requirements.txt" not in dev_constraints:
        errors.append("requirements-dev.txt deve referenciar `-c requirements.txt`.")
    for pkg in ("pytest", "mypy", "ruff", "pillow", "tkinterdnd2"):
        if pkg not in dev_pins:
            errors.append(f"requirements-dev.txt deve fixar {pkg!r}.")

    build_path = root / "packaging" / "requirements-build.txt"
    build_constraints, build_entries = _iter_req_lines(build_path)
    if "../requirements.txt" not in build_constraints:
        errors.append("packaging/requirements-build.txt deve referenciar `-c ../requirements.txt`.")
    build_map: dict[str, str] = {}
    for entry in build_entries:
        match = _REQ_NAME_RE.match(entry)
        if not match:
            continue
        pkg = normalize_pkg(match.group(1))
        spec = match.group(2).strip()
        if pkg.startswith(("nvidia", "gradio")):
            errors.append(f"packaging/requirements-build.txt não pode incluir {pkg!r}.")
        if not _has_upper_bound(spec):
            errors.append(f"packaging/requirements-build.txt: {entry!r} precisa de trava superior (<, ~= ou ==).")
        build_map[pkg] = spec
    for pkg in ("pillow", "tkinterdnd2"):
        if pkg not in build_map or not build_map[pkg].startswith("=="):
            errors.append(f"packaging/requirements-build.txt deve fixar {pkg!r} com ==.")
        elif pkg in dev_pins and build_map[pkg] != f"=={dev_pins[pkg][0]}":
            errors.append(
                f"packaging/requirements-build.txt: {pkg}{build_map[pkg]} diverge de requirements-dev.txt ({dev_pins[pkg][0]})."
            )

    amd_path = root / "requirements-amd.txt"
    _, amd_entries = _iter_req_lines(amd_path)
    amd_map: dict[str, str] = {}
    for entry in amd_entries:
        match = _REQ_NAME_RE.match(entry)
        if not match:
            continue
        pkg = normalize_pkg(match.group(1))
        spec = match.group(2).strip()
        amd_map[pkg] = spec
        if not _has_upper_bound(spec):
            errors.append(f"requirements-amd.txt: {entry!r} deve ter limite superior explícito.")
    for pkg, expected in (("faster-whisper", "==1.2.1"), ("ctranslate2", "==4.8.2"), ("av", "==18.1.1")):
        if amd_map.get(pkg) != expected:
            errors.append(f"requirements-amd.txt deve fixar {pkg}{expected}.")
    if "huggingface-hub" not in amd_map or "<1" not in amd_map["huggingface-hub"]:
        errors.append("requirements-amd.txt deve limitar huggingface-hub<1 para compatibilidade com transformers<5.")
    if "onnxruntime-directml" not in amd_map:
        errors.append("requirements-amd.txt deve declarar onnxruntime-directml.")

    for opt_name in ("requirements-gpu.txt", "requirements-diarize.txt"):
        opt_constraints, opt_entries = _iter_req_lines(root / opt_name)
        if "requirements.txt" not in opt_constraints:
            errors.append(f"{opt_name} deve referenciar `-c requirements.txt`.")
        for entry in opt_entries:
            if not _has_upper_bound(entry):
                errors.append(f"{opt_name}: {entry!r} deve ter limite superior explícito.")

    return errors


def _check_pins_against_env(path: Path) -> list[str]:
    _, pins, parse_errors = _parse_pinned_file(path)
    if parse_errors:
        return parse_errors
    errors: list[str] = []
    for pkg, (expected_ver, marker) in pins.items():
        if not _marker_applies(marker):
            continue
        try:
            actual_ver = metadata.version(pkg)
        except metadata.PackageNotFoundError:
            errors.append(f"Dependência obrigatória ausente no ambiente ({path.name}): {pkg}=={expected_ver}.")
            continue
        if actual_ver != expected_ver:
            errors.append(
                f"Versão divergente no ambiente ({path.name}) para {pkg}: "
                f"instalado {actual_ver!r}, esperado {expected_ver!r}."
            )
    return errors


def check_installed_environment(root: Path, *, include_dev: bool = False, include_build: bool = False) -> list[str]:
    errors = _check_pins_against_env(root / "requirements.txt")
    if include_dev:
        errors.extend(_check_pins_against_env(root / "requirements-dev.txt"))
    if include_build:
        build_path = root / "packaging" / "requirements-build.txt"
        _, build_entries = _iter_req_lines(build_path)
        for entry in build_entries:
            match = _PIN_RE.fullmatch(entry)
            if not match:
                continue
            pkg = normalize_pkg(match.group(1))
            expected_ver = match.group(2)
            marker = match.group(3).strip() if match.group(3) else None
            if not _marker_applies(marker):
                continue
            try:
                actual_ver = metadata.version(pkg)
            except metadata.PackageNotFoundError:
                errors.append(f"Dependência de build ausente ({build_path.name}): {pkg}=={expected_ver}.")
            else:
                if actual_ver != expected_ver:
                    errors.append(
                        f"Versão divergente no build ({build_path.name}) para {pkg}: "
                        f"instalado {actual_ver!r}, esperado {expected_ver!r}."
                    )
    return errors


def run_checks(
    root: Path = ROOT,
    *,
    check_installed: bool = False,
    check_env: bool = False,
    check_dev_env: bool = False,
    check_build_env: bool = False,
) -> list[str]:
    errors: list[str] = []
    errors.extend(check_versions(root, check_installed=check_installed))
    errors.extend(check_dependency_locks(root))
    if check_env or check_dev_env or check_build_env:
        errors.extend(
            check_installed_environment(
                root,
                include_dev=check_dev_env,
                include_build=check_build_env,
            )
        )
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verifica versões e travas de dependências do Lauda Local.")
    parser.add_argument("--root", type=Path, default=ROOT, help="Raiz do repositório a verificar.")
    parser.add_argument("--check-env", action="store_true", help="Confere se o Python atual atende às versões de requirements.txt.")
    parser.add_argument("--check-dev-env", action="store_true", help="Confere também as travas de requirements-dev.txt.")
    parser.add_argument("--check-build-env", action="store_true", help="Confere também as travas fixas de packaging/requirements-build.txt.")
    parser.add_argument("--check-installed", action="store_true", help="Confere se o pacote 'lauda' instalado corresponde ao pyproject.toml.")
    args = parser.parse_args(argv)

    root = args.root.resolve()
    errors = run_checks(
        root,
        check_installed=args.check_installed,
        check_env=args.check_env,
        check_dev_env=args.check_dev_env,
        check_build_env=args.check_build_env,
    )
    if errors:
        print("Falha na verificação de versão/dependências:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    versions = read_versions(root)
    print(f"OK: versão unificada {versions['package.json']} (Python {versions['pyproject.toml']}) e travas de dependências íntegras.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
