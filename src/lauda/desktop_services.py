"""Serviços de desktop sem dependência de Tkinter, usados pelo Electron."""

from __future__ import annotations

import hashlib
import json
import tempfile
from dataclasses import asdict
from pathlib import Path
from typing import Any

from .config import JobOptions
from .worker import emit


def _progress(message: str, fraction: float | None = None) -> None:
    emit({"t": "task-progress", "message": message, "fraction": fraction})


def backfill(payload: dict) -> dict:
    from .archive import locate_job, write_archive
    from .serialize import read_json
    from .subtitles import write_srt, write_vtt

    root = Path(payload["output_dir"]).expanduser().resolve()
    formats = payload.get("formats", ["srt"])
    if not formats or any(fmt not in ("srt", "vtt") for fmt in formats):
        raise ValueError("Escolha SRT, VTT ou os dois formatos.")
    density = payload.get("density", "equilibrada")
    if density not in ("curta", "equilibrada", "longa"):
        raise ValueError("Densidade de legenda inválida.")
    made, skipped, errors = 0, 0, []
    data_files = sorted(root.rglob("*.data.json")) if root.is_dir() else []
    for index, data in enumerate(data_files):
        _progress(f"Lendo {data.name}", index / max(len(data_files), 1))
        try:
            result = read_json(data)
            if not result.segments:
                skipped += 1
                continue
            paths = locate_job(data.parent, data.name[:-len(".data.json")])
            changed = False
            for fmt in formats:
                target = paths.srt if fmt == "srt" else paths.vtt
                if target.exists():
                    skipped += 1
                    continue
                (write_srt if fmt == "srt" else write_vtt)(target, result.segments, density=density)
                made += 1
                changed = True
            if changed:
                write_archive(paths)
        except Exception as exc:
            errors.append(f"{data.name}: {exc}")
    return {"ok": True, "made": made, "skipped": skipped, "errors": errors, "message": f"{made} legenda(s) criada(s); {skipped} já existente(s) ou sem fala."}


def _marks(paths: list[Path]) -> dict[str, Any]:
    marks: dict[str, Any] = {}
    for root in paths:
        entries = [root, *sorted(root.rglob("*"))] if root.is_dir() else [root]
        for path in entries:
            if path.is_symlink():
                raise ValueError(f"A prévia não aceita links simbólicos: {path}")
            if path.exists():
                stat = path.stat()
                # Nanosegundos excedem a precisão de Number ao passar pelo IPC.
                marks[str(path)] = [stat.st_size, str(stat.st_mtime_ns), path.is_dir()]
            else:
                marks[str(path)] = None
    return marks


def plan_migration(payload: dict) -> dict:
    from . import reorganize, summarize

    old = Path(payload["old_root"]).expanduser().resolve()
    new = Path(payload["new_root"]).expanduser().resolve()
    if not old.is_dir() or old == new:
        raise ValueError("Escolha uma pasta antiga existente e um destino diferente.")
    media_dirs = [Path(p).expanduser().resolve() for p in payload.get("media_dirs", [])]
    options = JobOptions.from_dict({"input_path": str(old), "output_dir": str(new), **payload.get("options", {})})
    titles: dict[str, str | None] = {}

    def title(text: str) -> str | None:
        if not payload.get("auto_title"):
            return None
        digest = hashlib.sha256(text.encode()).hexdigest()
        if digest not in titles:
            _progress("Descobrindo o assunto de um trabalho antigo...")
            titles[digest] = summarize.suggest_title(text, options)[0]
        return titles[digest]

    _progress("Preparando a prévia; nenhum arquivo será alterado.")
    jobs = reorganize.plan(old, media_dirs, new, title)
    if not payload.get("move_original", False):
        for job in jobs:
            job.moves = [move for move in job.moves if move.kind != "original"]
    paths = [move.source for job in jobs for move in job.moves]
    paths += [job.job_dir for job in jobs]
    serialized = json.loads(json.dumps([asdict(job) for job in jobs], default=str))
    return {"ok": True, "count": len(jobs), "lines": reorganize.describe(jobs), "plan": {"jobs": serialized, "marks": _marks(paths)}}


def apply_migration(payload: dict) -> dict:
    from .reorganize import Job, Move, apply

    plan = payload["plan"]
    saved = plan["marks"]
    if _marks([Path(p) for p in saved]) != saved:
        raise ValueError("Os arquivos mudaram desde a prévia. Gere uma nova prévia antes de aplicar.")
    jobs = [Job(
        stem=item["stem"], name=item["name"], job_dir=Path(item["job_dir"]), work_dir=Path(item["work_dir"]),
        moves=[Move(kind=m["kind"], source=Path(m["source"]), target=Path(m["target"]) if m["target"] else None) for m in item["moves"]],
    ) for item in plan["jobs"]]
    # Preserva as cópias antigas: a reorganização não precisa apagar dados.
    kept: list[str] = []
    lines = apply(jobs, trash=lambda p: kept.append(f"Cópia preservada: {p}"))
    errors = [line for line in lines if ": ERRO" in line or "NÃO movido" in line]
    return {"ok": not errors, "lines": lines + kept, "errors": errors, "message": f"{len(jobs)} trabalho(s) conferido(s). As cópias antigas foram preservadas."}


def run_task(action: str, payload: dict) -> dict:
    if action == "backfill":
        return backfill(payload)
    if action == "plan-migration":
        return plan_migration(payload)
    if action == "apply-migration":
        return apply_migration(payload)
    if action == "pull-model":
        from .summarize import ensure_ollama, pull_model, stop_ollama

        options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **payload.get("options", {})})
        model = str(payload.get("model", "")).strip()
        if not model or any(c.isspace() for c in model):
            raise ValueError("Informe o nome do modelo Ollama, por exemplo qwen3:8b.")
        _progress("Conectando ao Ollama local...")
        ok, process = ensure_ollama(options)
        if not ok:
            raise ValueError("Ollama indisponível. Instale e abra o Ollama para baixar modelos.")
        try:
            ok, message = pull_model(options, model, lambda fraction, message: _progress(message, fraction))
            return {"ok": ok, "message": message}
        finally:
            stop_ollama(process)
    if action == "benchmark":
        from .extract import extract_audio
        from .gpu_bench import run
        from .hardware import detect_hardware

        options = JobOptions.from_dict(payload["options"])
        gpu = detect_hardware().graphics
        if gpu is None:
            raise ValueError("Nenhuma placa de vídeo identificada.")
        _progress("Extraindo um trecho do arquivo escolhido...")
        with tempfile.TemporaryDirectory(prefix="lauda-bench-") as folder:
            wav = extract_audio(options.input_path, Path(folder))
            _progress("Medindo CPU e DirectML. O carregamento dos modelos pode demorar.")
            result = run(wav, options, gpu.name)
        return {"ok": True, "message": result.describe(), "result": result.as_dict()}
    raise ValueError(f"Operação desconhecida: {action}")
