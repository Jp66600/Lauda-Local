"""Ponte JSON da interface Electron para o supervisor do aplicativo."""

from __future__ import annotations

import json
import sys
import threading
from pathlib import Path

from .config import JobOptions
from .worker import emit


def hardware_info() -> dict:
    from dataclasses import asdict

    from . import theme
    from .hardware import assess_machine, detect_hardware
    from .limits import PRESETS

    hw = detect_hardware()
    assessment = assess_machine(hw)
    try:
        import onnxruntime

        directml = "DmlExecutionProvider" in onnxruntime.get_available_providers()
    except ImportError:
        directml = False
    return {
        "cpu_count": hw.cores,
        "ram_gb": round(hw.ram_gb, 1) if hw.ram_gb is not None else None,
        "gpus": [{"name": g.name, "vram_gb": g.vram_gb, "vendor": g.vendor} for g in hw.gpus],
        "primary_gpu": hw.graphics.name if hw.graphics else None,
        "level": assessment.level, "headline": assessment.headline,
        "advice": assessment.advice,
        "findings": [asdict(finding) for finding in assessment.findings],
        "presets": [asdict(preset) for preset in PRESETS],
        "directml_available": directml,
        "bench": theme.load_value("gpu_bench", {}),
    }


def run_job(
    payload: dict, cancel_event: threading.Event, pause_event: threading.Event | None = None
) -> int:
    from . import checkpoint, history
    from .logging_setup import setup_logging
    from .runner import run_with_recovery

    setup_logging(quiet=True)
    options = JobOptions.from_dict(payload)

    def progress(stage: str, fraction: float, message: str) -> None:
        emit({"t": "progress", "stage": stage, "fraction": fraction, "message": message})

    try:
        result, _attempts = run_with_recovery(
            options, progress=progress, cancel=cancel_event, pause=pause_event,
            checkpoint_root=checkpoint.CHECKPOINT_ROOT,
            on_event=lambda kind, message: emit({"t": "state", "kind": kind, "message": message}),
        )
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
    import os

    from dotenv import load_dotenv

    load_dotenv()
    profile_dir = os.environ.get("LAUDA_PROFILE_DIR")
    if profile_dir:
        from . import checkpoint, history, profile, theme

        profile.DATA_DIR = Path(profile_dir)
        profile.LEGACY_DIRS = ()
        theme.PREFS_PATH = Path(profile_dir) / "ui.json"
        checkpoint.CHECKPOINT_ROOT = Path(profile_dir) / "checkpoints"
        history.HISTORY_PATH = Path(profile_dir) / "history.json"
    args = list(sys.argv[1:] if argv is None else argv)
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    except AttributeError:
        pass
    try:
        if args and args[0] == "hardware":
            emit(hardware_info())
            return 0
        if args and args[0] == "models":
            from .summarize import list_models

            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **saved})
            names, reason = list_models(options)
            emit({"models": names or [], "available": names is not None, "reason": reason})
            return 0
        if len(args) == 2 and args[0] == "task":
            from .desktop_services import run_task

            task = json.loads(Path(args[1]).read_text(encoding="utf-8"))
            result = run_task(task["action"], task.get("payload", {}))
            emit({"t": "task-done", "result": result})
            return 0
        if len(args) != 2 or args[0] != "run":
            raise ValueError("uso: python -m lauda.electron_bridge hardware|models|run <job.json>")
        payload = json.loads(Path(args[1]).read_text(encoding="utf-8"))
        cancel = threading.Event()
        pause = threading.Event()

        def listen() -> None:
            for line in sys.stdin:
                if line.strip() == "cancel":
                    cancel.set()
                    return
                if line.strip() == "pause":
                    pause.set()
                elif line.strip() == "resume":
                    pause.clear()
            cancel.set()  # O Electron fechou: encerra o worker também.

        threading.Thread(target=listen, daemon=True).start()
        return run_job(payload, cancel, pause)
    except Exception as exc:
        emit({"t": "error", "message": str(exc), "kind": type(exc).__name__})
        return 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
