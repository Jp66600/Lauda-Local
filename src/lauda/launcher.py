"""Inicialização desktop principal: Electron no código-fonte, sem abrir Tkinter."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path


def main() -> int:
    root = Path(__file__).resolve().parents[2]
    binary = root / "node_modules" / "electron" / "dist" / ("electron.exe" if sys.platform == "win32" else "electron")
    compiled = [root / "dist" / name for name in ("renderer/index.html", "electron/main.js", "electron/preload.cjs")]
    if not binary.is_file() or not all(file.is_file() for file in compiled):
        message = "A interface Electron ainda não foi preparada. Na pasta do Lauda, execute: npm ci e npm run build."
        if sys.platform == "win32":
            import ctypes

            ctypes.windll.user32.MessageBoxW(None, message, "Lauda Local", 0x10)
        elif sys.stderr is not None:
            sys.stderr.write(message + "\n")
        return 1
    env = dict(os.environ)
    env.pop("ELECTRON_RUN_AS_NODE", None)
    subprocess.Popen([str(binary), str(root)], cwd=root, env=env, start_new_session=True)
    return 0
