"""Monta os pacotes Python de distribuição em destinos separados de `dist/`.

    .venv-build\\Scripts\\python.exe scripts\\build_release.py --target backend
    .venv-build\\Scripts\\python.exe scripts\\build_release.py --target tkinter

Destinos (nunca apaga `dist/`, que guarda o build do frontend/Electron):

- `release/backend/lauda-worker/` — motor Python para o desktop Electron
- `release/tkinter/Lauda Local/`  — pacote legado Python/Tkinter
- `release/installers/`           — instaladores Inno Setup gerados

Rode-o com o Python do `.venv-build`, não com o de desenvolvimento: é o que
define quais bibliotecas entram no pacote.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
SPEC = RAIZ / "packaging" / "lauda.spec"
WORKER_SPEC = RAIZ / "packaging" / "lauda-worker.spec"
ISS = RAIZ / "packaging" / "installer.iss"
RELEASE_ROOT = RAIZ / "release"
TKINTER_DIST = RELEASE_ROOT / "tkinter"
BACKEND_DIST = RELEASE_ROOT / "backend"
INSTALLERS_DIR = RELEASE_ROOT / "installers"
PASTA_APP = TKINTER_DIST / "Lauda Local"
PASTA_BACKEND = BACKEND_DIST / "lauda-worker"

#: Pacotes que não podem entrar: peso morto para o aplicativo de janela.
PROIBIDOS = ("nvidia", "gradio", "gradio_client")

#: Onde o Inno Setup costuma ficar depois do `winget install JRSoftware.InnoSetup`.
ISCC_CANDIDATOS = (
    Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Inno Setup 6" / "ISCC.exe",
    Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Inno Setup 6" / "ISCC.exe",
    Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Inno Setup 6" / "ISCC.exe",
)


def formatar(tamanho: float) -> str:
    for unidade in ("B", "KB", "MB", "GB"):
        if tamanho < 1024 or unidade == "GB":
            return f"{tamanho:.0f} {unidade}" if unidade == "B" else f"{tamanho:.1f} {unidade}"
        tamanho /= 1024
    return f"{tamanho:.1f} GB"  # pragma: no cover - inalcançável


def tamanho_da_pasta(pasta: Path) -> int:
    return sum(f.stat().st_size for f in pasta.rglob("*") if f.is_file())


def conferir_ambiente(target: str = "tkinter") -> None:
    """O venv de build define o pacote: um engano aqui vira 2 GB a mais."""
    scripts_dir = str(Path(__file__).resolve().parent)
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    from check_release_integrity import run_checks

    require_tkinter_build = target in ("tkinter", "all")
    integrity_errors = run_checks(
        RAIZ,
        check_env=True,
        check_build_env=require_tkinter_build,
        check_installed=True,
    )
    if integrity_errors:
        raise SystemExit(
            "O ambiente de build falhou na verificação de versão/dependências:\n"
            + "\n".join(f"  - {err}" for err in integrity_errors)
            + "\nUse .venv-build com `pip install -r requirements.txt -r packaging\\requirements-build.txt` "
            "e `pip install --no-deps -e .`."
        )

    site = Path(sys.prefix) / "Lib" / "site-packages"
    achados = [nome for nome in PROIBIDOS if (site / nome).exists()]
    if achados:
        raise SystemExit(
            f"O ambiente de build tem {', '.join(achados)} instalado.\n"
            "Use o .venv-build (CPU, sem Gradio) — veja o cabeçalho deste arquivo."
        )
    if require_tkinter_build:
        try:
            import torch

            if "+cpu" not in torch.__version__ and torch.cuda.is_available():
                print("  aviso: o torch instalado parece ser o de GPU (pacote muito maior).")
        except ImportError:
            raise SystemExit("torch ausente: instale o extra `diarize` no ambiente de build.") from None


def limpar(pasta: Path) -> None:
    """Apaga a pasta, com uma mensagem util quando o Windows nao deixa.

    O caso comum: algum terminal (ou o Explorador) esta com a pasta aberta. O
    Windows nao apaga um diretorio que e a pasta de trabalho de um processo, e
    a mensagem crua do Python nao diz isso.
    """
    if not pasta.exists():
        return
    try:
        shutil.rmtree(pasta)
    except OSError as exc:
        raise SystemExit(
            f"Nao consegui apagar {pasta}: {exc}\n"
            "Feche janelas de terminal ou do Explorador que estejam dentro dessa "
            "pasta e rode de novo."
        ) from exc


def _pyinstaller_exe() -> str:
    candidate = Path(sys.prefix) / "Scripts" / "pyinstaller.exe"
    if candidate.exists():
        return str(candidate)
    posix_candidate = Path(sys.prefix) / "bin" / "pyinstaller"
    if posix_candidate.exists():
        return str(posix_candidate)
    raise SystemExit("PyInstaller ausente no ambiente atual. Instale `packaging/requirements-build.txt`.")


def rodar_pyinstaller(spec: Path = SPEC, distpath: Path = TKINTER_DIST, workpath: Path | None = None) -> None:
    print(f"-- PyInstaller ({spec.name})...")
    limpar(distpath)
    distpath.mkdir(parents=True, exist_ok=True)
    effective_workpath = workpath or (RAIZ / "build" / f"pyinstaller-{spec.stem}")
    subprocess.run(
        [
            _pyinstaller_exe(),
            str(spec),
            "--noconfirm",
            "--distpath",
            str(distpath),
            "--workpath",
            str(effective_workpath),
        ],
        check=True,
        cwd=RAIZ,
    )


def conferir_pacote() -> None:
    """O que costuma faltar num pacote Tkinter do PyInstaller, verificado um a um."""
    exigidos = [
        PASTA_APP / "Lauda Local.exe",
        PASTA_APP / "_internal" / "ffmpeg.exe",
        PASTA_APP / "_internal" / "ffprobe.exe",
        PASTA_APP / "_internal" / "LICENCAS.txt",
    ]
    faltando = [caminho for caminho in exigidos if not caminho.exists()]
    if faltando:
        raise SystemExit(
            "O pacote saiu incompleto:\n"
            + "\n".join(f"  - falta {c.relative_to(PASTA_APP)}" for c in faltando)
        )
    print(f"  pasta Tkinter: {formatar(tamanho_da_pasta(PASTA_APP))}")


def conferir_backend() -> None:
    """Confere a saída do backend Python empacotado para o Electron."""
    exigidos = [
        PASTA_BACKEND / "lauda-worker.exe",
        PASTA_BACKEND / "_internal" / "LICENCAS.txt",
    ]
    faltando = [caminho for caminho in exigidos if not caminho.exists()]
    if faltando:
        raise SystemExit(
            "O pacote do backend saiu incompleto:\n"
            + "\n".join(f"  - falta {c.relative_to(PASTA_BACKEND)}" for c in faltando)
        )
    print(f"  pasta backend: {formatar(tamanho_da_pasta(PASTA_BACKEND))}")


def rodar_inno(iss: Path = ISS, pattern: str = "LaudaLocal-Tkinter-*-setup.exe") -> Path | None:
    iscc = next((c for c in ISCC_CANDIDATOS if c.exists()), None)
    if iscc is None:
        print(
            "-- Inno Setup nao encontrado; o instalador não foi gerado.\n"
            "  winget install --id JRSoftware.InnoSetup"
        )
        return None
    print(f"-- Inno Setup ({iss.name})...")
    INSTALLERS_DIR.mkdir(parents=True, exist_ok=True)
    subprocess.run([str(iscc), str(iss)], check=True, cwd=RAIZ)
    setups = sorted(INSTALLERS_DIR.glob(pattern))
    return setups[-1] if setups else None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Empacota o backend Electron e/ou edição Tkinter em release/.")
    parser.add_argument(
        "--target",
        choices=("tkinter", "backend", "all"),
        default="tkinter",
        help="Qual pacote PyInstaller construir (padrão: tkinter).",
    )
    parser.add_argument("--skip-installer", action="store_true", help="Não chama o Inno Setup ao final.")
    args = parser.parse_args(argv)

    conferir_ambiente(target=args.target)
    if args.target in ("backend", "all"):
        rodar_pyinstaller(WORKER_SPEC, BACKEND_DIST, RAIZ / "build" / "pyinstaller-backend")
        conferir_backend()
        print(f"  backend portátil : {PASTA_BACKEND}")
    if args.target in ("tkinter", "all"):
        rodar_pyinstaller(SPEC, TKINTER_DIST, RAIZ / "build" / "pyinstaller-tkinter")
        conferir_pacote()
        instalador = None if args.skip_installer else rodar_inno(ISS)
        print(f"  pasta Tkinter    : {PASTA_APP}")
        if instalador:
            print(f"  instalador       : {instalador} ({formatar(instalador.stat().st_size)})")
    print("\nPronto (dist/ preservado intacto).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
