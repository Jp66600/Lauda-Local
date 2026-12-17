"""Ponto de entrada do executável empacotado (Tkinter + suporte a --bridge/--worker).

`multiprocessing.freeze_support()` precisa rodar antes de qualquer importação
pesada no Windows para evitar reabertura recursiva da janela em subprocessos.
"""

from __future__ import annotations

import multiprocessing
import os
import sys


def main() -> int:
    multiprocessing.freeze_support()
    os.environ.setdefault("TORCH_CPP_LOG_LEVEL", "ERROR")
    from lauda.electron_bridge import dispatch_frozen

    return dispatch_frozen(sys.argv[1:], allow_desktop=True)


if __name__ == "__main__":
    raise SystemExit(main())
