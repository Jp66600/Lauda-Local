"""Ponte JSON da interface Electron para o supervisor do aplicativo."""

from __future__ import annotations

import json
import sys
import threading
from pathlib import Path

from .config import JobOptions
from .worker import emit


def hardware_info() -> dict:
    from .hardware import assess_machine, detect_hardware

    hw = detect_hardware()
    assessment = assess_machine(hw)
    return {
        "cpu_count": hw.cores,
        "ram_gb": round(hw.ram_gb, 1) if hw.ram_gb is not None else None,
        "gpus": [{"name": g.name, "vram_gb": g.vram_gb, "vendor": g.vendor} for g in hw.gpus],
        "primary_gpu": hw.graphics.name if hw.graphics else None,
        "level": assessment.level, "headline": assessment.headline,
        "advice": assessment.advice,
    }


def run_job(payload: dict, cancel_event: threading.Event) -> int:
    from . import history
    from .logging_setup import setup_logging
    from .runner import run_with_recovery

    setup_logging(quiet=True)
    options = JobOptions.from_dict(payload)

    def progress(stage: str, fraction: float, message: str) -> None:
        emit({"t": "progress", "stage": stage, "fraction": fraction, "message": message})

    try:
        result, _attempts = run_with_recovery(options, progress=progress, cancel=cancel_event)
    except Exception as exc:
        if cancel_event.is_set():
            emit({"t": "cancelled"})
            return 0
        history.record(history.entry_from_failure(options.input_path, str(exc)))
        emit({"t": "error", "message": str(exc), "kind": type(exc).__name__})
        return 1
    history.record(history.entry_from_result(result, options.output_dir))
    emit({"t": "done", "result": result.outputs})
    return 0


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    except AttributeError:
        pass
    try:
        if args == ["hardware"]:
            emit(hardware_info())
            return 0
        if args == ["models"]:
            from .summarize import list_models

            names, reason = list_models(JobOptions(input_path=Path("."), output_dir=Path(".")))
            emit({"models": names or [], "available": names is not None, "reason": reason})
            return 0
        if len(args) != 2 or args[0] != "run":
            raise ValueError("uso: python -m lauda.electron_bridge hardware|models|run <job.json>")
        payload = json.loads(Path(args[1]).read_text(encoding="utf-8"))
        cancel = threading.Event()

        def listen() -> None:
            for line in sys.stdin:
                if line.strip() == "cancel":
                    cancel.set()
                    return
            cancel.set()  # O Electron fechou: encerra o worker também.

        threading.Thread(target=listen, daemon=True).start()
        return run_job(payload, cancel)
    except Exception as exc:
        emit({"t": "error", "message": str(exc), "kind": type(exc).__name__})
        return 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
