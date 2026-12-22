"""Gera ou refaz só o resumo de um trabalho pronto, sem tocar em mídia nem transcrição."""

from __future__ import annotations

import copy
import functools
import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from . import json_store
from .config import JobOptions
from .types import JobResult

log = logging.getLogger(__name__)

#: Preferências atuais que valem para um trabalho antigo: só o motor de texto.
_ENGINE_KEYS = {"processing_profile", "cpu_threads", "limits"}
_OLD_FAILURES = ("Resumo:", "Repetição do resumo:")


class _Cancelled(Exception):
    pass


def resolve_data_path(raw_path: Any) -> Path:
    if type(raw_path) is not str or not raw_path.strip() or "\0" in raw_path:
        raise ValueError("Caminho do arquivo .data.json obrigatório.")
    candidate = Path(raw_path).expanduser()
    if candidate.is_symlink():
        raise ValueError("Links simbólicos não são permitidos.")
    data_path = candidate.resolve()
    if not data_path.name.lower().endswith(".data.json") or not data_path.is_file():
        raise ValueError(f"Arquivo .data.json não encontrado: {data_path}")
    return data_path


def load_result(data_path: Path) -> tuple[dict[str, Any], JobResult]:
    from .serialize import from_json_dict

    raw = json_store._read(data_path, None)
    if not isinstance(raw, dict):
        raise ValueError(f"Conteúdo inválido em {data_path}")
    return raw, from_json_dict(raw)


def text_engine_options(result: JobResult, payload: dict[str, Any], **extra: Any) -> JobOptions:
    """Opções gravadas no trabalho + o motor de texto configurado agora."""
    raw = payload.get("options")
    current = raw if isinstance(raw, dict) else {}
    engine = {k: v for k, v in current.items() if k.startswith("ollama_") or k in _ENGINE_KEYS}
    merged = {
        **(result.processing.effective_options or {}),
        **engine,
        # O vínculo de projeto pode ter mudado depois do processamento.
        "project_snapshot": copy.deepcopy(result.project),
        **extra,
        "input_path": ".",
        "output_dir": ".",
    }
    return JobOptions.from_dict(merged)


def _attempt(target: Path, write: Callable[[], Any]) -> list[str]:
    try:
        write()
    except OSError as exc:
        log.warning("Não foi possível regravar %s: %s", target, exc)
        return [target.name]
    return []


def rewrite_visible_data(data_path: Path, result: JobResult) -> list[str]:
    """Regrava o `.dados.json` visível, quando ele é uma das entregas."""
    from .serialize import to_json_dict

    failed: list[str] = []
    for delivery in result.deliveries:
        if delivery.get("id") == "data.json" and delivery.get("status") == "done" and delivery.get("path"):
            visible = Path(delivery["path"])
            if visible.resolve() != data_path.resolve():
                failed += _attempt(visible, functools.partial(json_store._atomic, visible, to_json_dict(result)))
    return failed


def rewrite_archive(data_path: Path, result: JobResult) -> list[str]:
    """Atualiza o ZIP do trabalho, quando existe."""
    from . import archive
    from . import outputs as output_plan

    archive._ZIPS.pop(str(data_path), None)
    paths = archive.locate_job(data_path.parent, data_path.name[: -len(".data.json")])
    if "zip" not in result.outputs and not paths.archive.is_file():
        return []
    plan = output_plan.plan_of_effective_options(result.processing.effective_options)
    members = output_plan.archive_members(paths, plan, result.deliveries, result.outputs) if result.deliveries else None
    return _attempt(paths.archive, lambda: archive.write_archive(paths, members))


def _rewrite_outputs(data_path: Path, result: JobResult) -> list[str]:
    """Regrava o que mostra o resumo. Devolve os nomes que não puderam ser gravados."""
    from . import archive
    from . import outputs as output_plan
    from .report import render_report
    from .speech_export import write_speech

    failed: list[str] = []

    paths = archive.locate_job(data_path.parent, data_path.name[: -len(".data.json")])
    plan = output_plan.plan_of_effective_options(result.processing.effective_options)

    report_path = result.outputs.get("report.txt")
    if report_path and Path(report_path).is_file():
        target = Path(report_path)
        failed += _attempt(target, lambda: json_store.atomic_write_text(target, render_report(result)))

    for entry in plan:
        if entry["content"] != "speech" or not entry["options"].get("include_summary", True):
            continue
        speech = Path(result.outputs.get(output_plan.entry_id(entry)) or output_plan._path_for(paths, output_plan.entry_id(entry)))
        # Uma entrega que nunca saiu continua a cargo de "Repetir saídas que faltaram".
        if not speech.is_file():
            continue
        options = entry["options"]

        def write(target: Path = speech, fmt: str = entry["format"], opts: dict[str, Any] = options) -> None:
            write_speech(
                target, result, fmt,
                times=opts.get("times", True), speakers=opts.get("speakers", True),
                grouping=opts.get("grouping", "grouped"), include_summary=True,
            )

        failed += _attempt(speech, write)

    return [*failed, *rewrite_visible_data(data_path, result), *rewrite_archive(data_path, result)]


def regenerate_summary(
    payload: dict[str, Any],
    *,
    cancel: threading.Event | None = None,
    progress: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    from . import summarize
    from .serialize import to_json_dict

    if not isinstance(payload, dict):
        raise ValueError("Payload inválido para gerar resumo.")
    data_path = resolve_data_path(payload.get("data_path"))
    _, initial = load_result(data_path)
    source = summarize.format_transcript_for_summary(initial)
    if not source.strip():
        raise ValueError("Este trabalho não tem transcrição para resumir.")

    options = text_engine_options(
        initial, payload,
        summarize=True,
        summary_style=payload.get("summary_style") or "executivo",
        summary_template=payload.get("summary_template"),
    )

    def cancelled() -> bool:
        return cancel is not None and cancel.is_set()

    def stop() -> dict[str, Any]:
        return {"ok": False, "cancelled": True, "message": "Geração do resumo cancelada. O resumo anterior foi mantido."}

    if progress:
        progress("Gerando o resumo com a IA local...")
    with summarize.ollama_session(options, cancel=cancel):
        summary = summarize.summarize_transcript(source, options, cancel=cancel)
    if cancelled():
        return stop()
    if not summary.available:
        return {
            "ok": False,
            "error": f"Não foi possível gerar o resumo: {summary.reason or 'a IA de texto não respondeu.'} O resumo anterior foi mantido.",
        }

    with json_store.locked(data_path):
        raw_data, result = load_result(data_path)
        # A inferência leva minutos: outra edição pode ter chegado antes.
        if summarize.format_transcript_for_summary(result) != source:
            raise ValueError("A transcrição mudou durante a geração. Gere o resumo novamente.")
        result.summary = summary
        result.partial_failures = [f for f in result.partial_failures if not f.startswith(_OLD_FAILURES)]
        effective = dict(result.processing.effective_options or {})
        effective.update(summarize=True, summary_style=options.summary_style, summary_template=options.summary_template)
        result.processing.effective_options = effective

        json_store._atomic(Path(str(data_path) + ".bak"), raw_data)
        json_store._atomic(data_path, to_json_dict(result))
        failed = _rewrite_outputs(data_path, result)

    message = "Resumo atualizado."
    if failed:
        message += f" Não foi possível regravar: {', '.join(failed)}. Feche o arquivo se estiver aberto e gere novamente."
    return {
        "ok": True,
        "data_path": str(data_path),
        "style": summary.style,
        "template_name": summary.template_name,
        "not_rewritten": failed,
        "message": message,
    }
