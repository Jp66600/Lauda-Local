# -*- mode: python ; coding: utf-8 -*-
"""Receita do PyInstaller para o motor Python do desktop Electron (`lauda-worker.exe`).

    .venv-build\\Scripts\\pyinstaller.exe packaging\\lauda-worker.spec --noconfirm --distpath release\\backend --workpath build\\pyinstaller-backend

Gera `release/backend/lauda-worker/` para ser embutido em
`resources/backend/` do aplicativo Electron empacotado. O `ffmpeg` entra em
destino separado (`resources/ffmpeg/`), sem duplicar arquivos no `_internal`.
"""

from __future__ import annotations

from pathlib import Path

from PyInstaller.utils.hooks import collect_all, collect_data_files

RAIZ = Path(SPECPATH).parent

binarios = []
dados = []
ocultos = []

# Núcleo obrigatório do motor ASR / IPC.
for pacote in (
    "ctranslate2",
    "faster_whisper",
    "onnxruntime",
    "av",
):
    extra_bin, extra_dados, extra_ocultos = collect_all(pacote)
    binarios += extra_bin
    dados += extra_dados
    ocultos += extra_ocultos

# Motores opcionais (diarização e ONNX/DirectML): incluídos quando instalados no venv de build.
for pacote in (
    "speechbrain",
    "torchaudio",
    "torch",
    "optimum",
    "transformers",
):
    try:
        extra_bin, extra_dados, extra_ocultos = collect_all(pacote)
    except Exception:
        continue
    binarios += extra_bin
    dados += extra_dados
    ocultos += extra_ocultos

dados += collect_data_files("lauda", includes=["resources/**"])
dados.append((str(RAIZ / "packaging" / "LICENCAS.txt"), "."))

ocultos += [
    "lauda.electron_bridge",
    "lauda.worker",
    "lauda.desktop_services",
    "lauda.pipeline",
    "lauda.environment_check",
    "lauda.ollama_runtime",
    "lauda.incremental_asr",
    "lauda.win_process",
    "lauda.diarize",
    "lauda.summarize",
    "lauda.onnx_engine",
    "lauda.gpu_bench",
    "lauda.fonts",
    "lauda.video_subtitle",
    "lauda.video_clip",
    "lauda.video_presets",
]

analise = Analysis(
    [str(RAIZ / "packaging" / "worker_entry.py")],
    pathex=[str(RAIZ / "src")],
    binaries=binarios,
    datas=dados,
    hiddenimports=ocultos,
    hookspath=[],
    runtime_hooks=[],
    excludes=[
        "tkinter",
        "_tkinter",
        "tkinterdnd2",
        "gradio",
        "gradio_client",
        "reportlab",
        "pypdf",
        "pypdfium2",
        "pytest",
        "mypy",
        "ruff",
        "matplotlib",
        "IPython",
        "notebook",
        "torch.distributed",
        "torch.testing",
    ],
    noarchive=False,
)


def _descartavel(destino: str) -> bool:
    caminho = destino.replace("\\", "/")
    if caminho.startswith(("torch/include/", "torch/test/", "torch/utils/benchmark/")):
        return True
    if caminho.startswith("torch/") and caminho.endswith((".lib", ".h", ".hpp", ".cuh")):
        return True
    return "dist-info/licenses/third_party/" in caminho


analise.datas = [item for item in analise.datas if not _descartavel(item[0])]
analise.binaries = [item for item in analise.binaries if not _descartavel(item[0])]

pyz = PYZ(analise.pure)

exe = EXE(
    pyz,
    analise.scripts,
    [],
    exclude_binaries=True,
    name="lauda-worker",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
)

coll = COLLECT(
    exe,
    analise.binaries,
    analise.datas,
    strip=False,
    upx=False,
    name="lauda-worker",
)
