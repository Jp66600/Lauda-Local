"""Ponte JSON da interface Electron para o supervisor do aplicativo."""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from pathlib import Path

from .config import JobOptions
from .worker import emit


def _start_parent_watchdog(cancel_event: threading.Event | None = None, *, grace_seconds: float = 5.0) -> None:
    """Monitora a morte do processo pai (Electron) para evitar processos órfãos."""
    raw_pid = os.environ.get("LAUDA_PARENT_PID", "").strip()
    if not raw_pid:
        return
    try:
        parent_pid = int(raw_pid)
    except ValueError:
        return
    if parent_pid <= 0:
        return

    def wait_parent() -> None:
        if sys.platform == "win32":
            from .win_process import terminate_descendants, wait_for_pid_exit

            wait_for_pid_exit(parent_pid)
            if cancel_event is not None:
                cancel_event.set()
                time.sleep(grace_seconds)
            terminate_descendants(os.getpid())
            os._exit(1)
        else:
            while True:
                try:
                    os.kill(parent_pid, 0)
                except OSError:
                    break
                time.sleep(0.2)
            if cancel_event is not None:
                cancel_event.set()
                time.sleep(grace_seconds)
            import signal

            try:
                if os.getpgrp() == os.getpid():
                    os.killpg(os.getpid(), signal.SIGKILL)
            except OSError:
                pass
            os._exit(1)

    threading.Thread(target=wait_parent, daemon=True).start()


def hardware_info(options: JobOptions | None = None) -> dict:
    from dataclasses import asdict

    from . import onnx_engine, theme
    from .hardware import asr_compatibility_matrix, assess_machine, detect_hardware
    from .limits import PRESETS
    from .ollama_runtime import recommend_ollama_models

    resolved_options = options or JobOptions(input_path=Path("."), output_dir=Path("."))
    hw = detect_hardware()
    assessment = assess_machine(hw)
    directml, directml_reason = onnx_engine.available()
    from .environment_check import check_environment

    environment = check_environment(resolved_options, hardware=hw)
    asr_compat = asr_compatibility_matrix(
        hw,
        requested_device=resolved_options.effective_device,
        limits=resolved_options.limits,
        models_dir=resolved_options.models_dir,
        directml_available=directml,
        directml_reason=directml_reason,
    )
    ollama_recs = (environment.get("ollama") or {}).get("recommendations") or recommend_ollama_models(
        hw,
        installed_models=(environment.get("ollama") or {}).get("models", []),
        current_model=resolved_options.ollama_model,
        ollama_device=resolved_options.effective_ollama_device,
        processing_profile=resolved_options.processing_profile,
    )
    return {
        "environment": environment,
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
        "asr_compatibility": asr_compat,
        "ollama_recommendations": ollama_recs,
    }


def run_job(
    payload: dict, cancel_event: threading.Event, pause_event: threading.Event | None = None
) -> int:
    from . import checkpoint, history
    from .logging_setup import setup_logging
    from .outcome import failure_message, outcome_of, transcription_failure
    from .runner import run_with_recovery

    setup_logging(quiet=True)
    options = JobOptions.from_dict(payload)

    class _BridgeProgress:
        def __call__(self, stage: str, fraction: float, message: str) -> None:
            self.emit_dict(stage, fraction, message)

        def emit_dict(self, stage: str, fraction: float, message: str, **meta: object) -> None:
            event: dict[str, object] = {
                "t": "progress",
                "stage": stage,
                "fraction": fraction,
                "message": message,
            }
            for key, value in meta.items():
                if value is not None:
                    event[key] = value
            emit(event)

    progress = _BridgeProgress()

    try:
        result, _attempts = run_with_recovery(
            options, progress=progress, cancel=cancel_event, pause=pause_event,
            checkpoint_root=checkpoint.CHECKPOINT_ROOT,
            on_event=lambda kind, message: emit({"t": "state", "kind": kind, "message": message}),
            on_outputs=lambda outputs, deliveries: emit(
                {"t": "outputs", "result": outputs, "deliveries": deliveries}
            ),
        )
    except Exception as exc:
        if cancel_event.is_set():
            emit({"t": "cancelled"})
            return 0
        history.record(history.entry_from_failure(options.input_path, str(exc)))
        emit({"t": "error", "message": str(exc), "kind": type(exc).__name__})
        return 1
    history.record(history.entry_from_result(result, options.output_dir))
    outcome = outcome_of(result)
    event = {
        "t": "done", "outcome": outcome,
        "result": result.outputs, "deliveries": result.deliveries,
    }
    failure = transcription_failure(result)
    if failure is not None:
        # O laudo e o JSON existem, mas sem a etapa principal nada foi concluído.
        emit({**event, "t": "error", "kind": "TranscriptionFailed", "message": failure_message(failure)[:4000]})
        return 1
    if result.partial_failures:
        label = "Concluído com avisos: " if outcome == "warnings" else "Concluído. Observações: "
        event["message"] = label + "; ".join(result.partial_failures)[:4000]
    emit(event)
    return 0


def _handle_video_info(payload: dict) -> dict:
    from .video_presets import delete_preset, import_style_template, load_presets, save_preset
    from .video_subtitle import inspect_video_capabilities, preview_video_subtitles

    op = payload.get("op")
    if op == "capabilities":
        return {"ok": True, "capabilities": inspect_video_capabilities(), "presets": load_presets()["presets"]}
    if op == "preview":
        return preview_video_subtitles(
            payload.get("style"),
            width=int(payload.get("width", 1920)),
            height=int(payload.get("height", 1080)),
            rotation=int(payload.get("rotation", 0)),
            sar=payload.get("sar"),
            sample_text=payload.get("sample_text"),
            sample_speaker=payload.get("sample_speaker"),
            media_path=payload.get("media_path"),
            density=str(payload.get("density", "equilibrada")),
            profile_id=str(payload.get("profile_id", "auto")),
            output_format=str(payload.get("output_format", "mp4")),
            render_frame=bool(payload.get("render_frame", False)),
            frame_seconds=payload.get("frame_seconds"),
            cue_start=payload.get("cue_start"),
            cue_end=payload.get("cue_end"),
        )
    if op == "list-presets":
        return {"ok": True, **load_presets()}
    if op == "save-preset":
        return {"ok": True, **save_preset(payload.get("name", ""), payload.get("style") or {}, preset_id=payload.get("id"))}
    if op == "delete-preset":
        return {"ok": True, **delete_preset(payload.get("id", ""))}
    if op == "import-template":
        return import_style_template(payload.get("file_path", ""), payload.get("current_style"))
    raise ValueError(f"Operação de vídeo desconhecida: {op!r}")


def _listen_for_control(cancel: threading.Event, pause: threading.Event) -> None:
    try:
        for line in sys.stdin:
            command = line.strip()
            if command == "cancel":
                break
            if command == "pause":
                pause.set()
            elif command == "resume":
                pause.clear()
    except OSError:
        pass
    cancel.set()  # O Electron encerrou o canal ou solicitou cancelamento.


def _export_clip(payload: dict, cancel: threading.Event) -> dict:
    from .types import SegmentInfo
    from .video_clip import render_video_clip
    from .video_subtitle import VideoEncodeCancelled

    def report(fraction: float) -> None:
        emit({"t": "task-progress", "fraction": fraction, "message": "Exportando clipe de vídeo..."})

    cues = [SegmentInfo(**cue) for cue in payload["subtitle_cues"]]
    if payload.get("data_path"):
        from . import json_store
        from .serialize import from_json_dict

        saved = from_json_dict(json_store.read(Path(payload["data_path"]), {}))
        originals = {cue.id: cue for cue in saved.segments}
        for cue in cues:
            old = originals.get(cue.id)
            if old and (old.start, old.end, old.text) == (cue.start, cue.end, cue.text):
                cue.words = list(old.words)
    try:
        path = render_video_clip(
            Path(payload["source_path"]), Path(payload["target_path"]), cues,
            margin=payload["margin"], burn_subtitles=payload["burn_subtitles"],
            style=payload.get("video_style"), density=payload.get("density"), progress=report, cancel=cancel,
        )
    except VideoEncodeCancelled:
        return {"ok": False, "cancelled": True, "message": "Exportação do clipe cancelada."}
    return {"ok": True, "path": str(path)}


def main(argv: list[str] | None = None) -> int:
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
    cancel = threading.Event()
    pause = threading.Event()
    bridge_job: int | None = None
    if sys.platform == "win32":
        from .win_process import assign_self_to_kill_on_close_job

        # Only the explicit startup action may create a persistent local service.
        allow_breakaway = False
        if len(args) == 2 and args[0] == "task":
            try:
                startup_task = json.loads(Path(args[1]).read_text(encoding="utf-8"))
                allow_breakaway = isinstance(startup_task, dict) and startup_task.get("action") == "start-ollama"
            except (ValueError, OSError):
                pass
        bridge_job = assign_self_to_kill_on_close_job(allow_breakaway=allow_breakaway)
    if not (len(args) == 2 and args[0] == "task"):
        _start_parent_watchdog(cancel if args and args[0] == "run" else None)
    try:
        if args and args[0] == "voices":
            from .voice_profiles import load

            emit({"library": load()})
            return 0
        if args and args[0] == "projects":
            from .projects import load as load_projects

            emit({"library": load_projects()})
            return 0
        if args and args[0] == "project-dossier":
            from .project_dossier import export_project_dossier_task

            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para project-dossier: esperado objeto.")
            emit(export_project_dossier_task(saved))
            return 0
        if args and args[0] == "summary-templates":
            from .summary_templates import load as load_summary_templates

            emit({"library": load_summary_templates()})
            return 0
        if args and args[0] == "search":
            from .search_index import search_works

            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para search: esperado objeto.")
            raw_roots = saved.get("roots") or []
            if not isinstance(raw_roots, list) or any(type(r) is not str or not r.strip() for r in raw_roots):
                raise ValueError("roots inválido para search.")
            emit(
                search_works(
                    str(saved.get("query") or ""),
                    roots=[Path(r) for r in raw_roots],
                    project_id=saved.get("project_id") if type(saved.get("project_id")) is str else None,
                    speaker=saved.get("speaker") if type(saved.get("speaker")) is str else None,
                    date_from=saved.get("date_from") if type(saved.get("date_from")) is str else None,
                    date_to=saved.get("date_to") if type(saved.get("date_to")) is str else None,
                    limit=int(saved.get("limit", 50)) if type(saved.get("limit", 50)) is int else 50,
                    refresh=bool(saved.get("refresh", True)),
                )
            )
            return 0
        if args and args[0] == "search-remove":
            from .search_index import remove_works_from_index
            from .topic_mapper import remove_works_from_topic_map

            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para search-remove: esperado objeto.")
            raw_dps = saved.get("data_paths") or []
            raw_dirs = saved.get("output_dirs") or []
            if not isinstance(raw_dps, list) or any(type(p) is not str or not p.strip() for p in raw_dps):
                raise ValueError("data_paths inválido para search-remove.")
            if not isinstance(raw_dirs, list) or any(type(d) is not str or not d.strip() for d in raw_dirs):
                raise ValueError("output_dirs inválido para search-remove.")
            res = remove_works_from_index(data_paths=raw_dps, output_dirs=raw_dirs)
            remove_works_from_topic_map(data_paths=raw_dps, output_dirs=raw_dirs)
            emit(res)
            return 0
        if args and args[0] == "topic-map":
            from .topic_mapper import get_topic_map

            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para topic-map: esperado objeto.")
            emit(
                get_topic_map(
                    project_id=saved.get("project_id") if type(saved.get("project_id")) is str else None,
                    query=saved.get("query") if type(saved.get("query")) is str else None,
                )
            )
            return 0
        if args and args[0] == "video":
            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para video: esperado objeto.")
            if saved.get('op') == 'timeline-data':
                from .timeline_media import TimelineCancelled, timeline_media

                threading.Thread(target=_listen_for_control, args=(cancel, pause), daemon=True).start()
                try:
                    emit(timeline_media(Path(saved['data_path']), Path(saved['media_path']), saved['kind'], cancel))
                except TimelineCancelled:
                    emit({'ok': False, 'cancelled': True})
                return 0
            emit(_handle_video_info(saved))
            return 0
        if args and args[0] == "hardware":
            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para hardware: esperado objeto.")
            emit(hardware_info(JobOptions.from_dict({"input_path": ".", "output_dir": ".", **saved})))
            return 0
        if args and args[0] == "models":
            from .ollama_runtime import diagnose

            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para models: esperado objeto.")
            options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **saved})
            diagnosis = diagnose(options)
            reason = diagnosis["user_message"]
            emit({"models": diagnosis["models"], "available": diagnosis["available"], "reason": reason, "diagnosis": diagnosis})
            return 0
        if args and args[0] == "model-catalog":
            from .model_manager import list_models_inventory

            saved = json.loads(Path(args[1]).read_text(encoding="utf-8")) if len(args) > 1 else {}
            if not isinstance(saved, dict):
                raise ValueError("Payload inválido para model-catalog: esperado objeto.")
            options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **saved})
            emit(list_models_inventory(options))
            return 0
        if len(args) == 2 and args[0] == "task":
            task = json.loads(Path(args[1]).read_text(encoding="utf-8"))
            if not isinstance(task, dict) or type(task.get("action")) is not str:
                raise ValueError("Payload inválido para task: esperado objeto com action.")
            task_payload = task.get("payload", {})
            if not isinstance(task_payload, dict):
                raise ValueError("Payload inválido para task: payload deve ser objeto.")
            if task["action"] == "export-video-clip":
                _start_parent_watchdog(cancel)
                threading.Thread(target=_listen_for_control, args=(cancel, pause), daemon=True).start()
                result = _export_clip(task_payload, cancel)
            elif task["action"] in ("start-ollama", "install-model", "pull-model", "uninstall-model", "rename-job", "plan-migration", "map-topics", "ask-transcript", "regenerate-summary", "translate-subtitles"):
                from .desktop_services import run_task

                _start_parent_watchdog(cancel)
                threading.Thread(target=_listen_for_control, args=(cancel, pause), daemon=True).start()
                result = run_task(task["action"], task_payload, cancel=cancel)
            else:
                from .desktop_services import run_task

                _start_parent_watchdog()
                result = run_task(task["action"], task_payload)
            emit({"t": "task-done", "result": result})
            return 0
        if len(args) != 2 or args[0] != "run":
            raise ValueError("uso: python -m lauda.electron_bridge hardware|models|run <job.json>")
        payload = json.loads(Path(args[1]).read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("Payload inválido para run: esperado objeto.")

        threading.Thread(target=_listen_for_control, args=(cancel, pause), daemon=True).start()
        return run_job(payload, cancel, pause)
    except Exception as exc:
        emit({"t": "error", "message": str(exc), "kind": type(exc).__name__})
        return 2
    finally:
        if bridge_job is not None:
            from .win_process import close_job

            close_job(bridge_job)


def dispatch_frozen(argv: list[str] | None = None) -> int:
    """Despacha o executável empacotado entre --bridge (Electron) e --worker."""
    args = list(sys.argv[1:] if argv is None else argv)
    if "--bridge" in args:
        idx = args.index("--bridge")
        return int(main(args[:idx] + args[idx + 1 :]) or 0)
    if "--worker" in args:
        idx = args.index("--worker")
        from .worker import main as worker_main

        return int(worker_main(args[:idx] + args[idx + 1 :]) or 0)
    emit({"t": "error", "message": "Uso: lauda-worker --bridge <acao> [arquivo] | --worker <job.json>"})
    return 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
