"""Monta o pacote do backend Python de distribuição em destino separado de `dist/`.

    .venv-build\\Scripts\\python.exe scripts\\build_release.py --target backend --skip-installer

Destinos (nunca apaga `dist/`, que guarda o build do frontend/Electron):

- `release/backend/lauda-worker/` — motor Python para o desktop Electron
- `release/electron/Lauda Local/` — montagem final via `npm run package:electron`
- `release/installers/`           — instalador Inno Setup (`packaging/installer-electron.iss`)

Rode-o com o Python do `.venv-build`, não com o de desenvolvimento: é o que
define quais bibliotecas entram no pacote.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
WORKER_SPEC = RAIZ / "packaging" / "lauda-worker.spec"
RELEASE_ROOT = RAIZ / "release"
BACKEND_DIST = RELEASE_ROOT / "backend"
PASTA_BACKEND = BACKEND_DIST / "lauda-worker"

#: Pacotes que não podem entrar: peso morto para o motor empacotado.
PROIBIDOS = ("nvidia", "gradio", "gradio_client")


def formatar(tamanho: float) -> str:
    for unidade in ("B", "KB", "MB", "GB"):
        if tamanho < 1024 or unidade == "GB":
            return f"{tamanho:.0f} {unidade}" if unidade == "B" else f"{tamanho:.1f} {unidade}"
        tamanho /= 1024
    return f"{tamanho:.1f} GB"  # pragma: no cover - inalcançável


def tamanho_da_pasta(pasta: Path) -> int:
    return sum(f.stat().st_size for f in pasta.rglob("*") if f.is_file())


def conferir_ambiente(target: str = "backend") -> None:
    """O venv de build define o pacote: um engano aqui vira 2 GB a mais."""
    scripts_dir = str(Path(__file__).resolve().parent)
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    from check_release_integrity import run_checks

    if target != "backend":
        raise SystemExit(f"Target desconhecido: {target!r}. Use --target backend.")
    integrity_errors = run_checks(
        RAIZ,
        check_env=True,
        check_build_env=True,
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


def rodar_pyinstaller(spec: Path = WORKER_SPEC, distpath: Path = BACKEND_DIST, workpath: Path | None = None) -> None:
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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Empacota o backend Python do desktop Electron em release/.")
    parser.add_argument(
        "--target",
        choices=("backend",),
        default="backend",
        help="Qual pacote PyInstaller construir (padrão: backend).",
    )
    parser.add_argument("--skip-installer", action="store_true", help="Mantido por compatibilidade (use npm run package:electron para o instalador).")
    args = parser.parse_args(argv)

    conferir_ambiente(target=args.target)
    rodar_pyinstaller(WORKER_SPEC, BACKEND_DIST, RAIZ / "build" / "pyinstaller-backend")
    conferir_backend()
    print(f"  backend portátil : {PASTA_BACKEND}")
    print("\nPronto (dist/ preservado intacto).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
