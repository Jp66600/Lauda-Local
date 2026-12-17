"""Ponto de entrada do motor Python empacotado para o desktop Electron (`lauda-worker.exe`).

Aceita apenas `--bridge <acao> [arquivo]` (ponte JSON do Electron) ou
`--worker <job.json>` (subprocesso supervisionado pelo `runner.py`). Nunca abre
a janela Tkinter de compatibilidade.
"""

from __future__ import annotations

import multiprocessing
import os
import sys


def main() -> int:
    multiprocessing.freeze_support()
    os.environ.setdefault("TORCH_CPP_LOG_LEVEL", "ERROR")
    from lauda.electron_bridge import dispatch_frozen

    return dispatch_frozen(sys.argv[1:], allow_desktop=False)


if __name__ == "__main__":
    raise SystemExit(main())
