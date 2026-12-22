"""Serviços de desktop usados pelo aplicativo Electron."""

from __future__ import annotations

import hashlib
import json
import tempfile
import threading
from dataclasses import asdict, replace
from pathlib import Path
from typing import Any

from .config import LAUDA_META_DIRNAME, JobOptions
from .worker import emit


def _progress(message: str, fraction: float | None = None) -> None:
    emit({"t": "task-progress", "message": message, "fraction": fraction})


def backfill(payload: dict) -> dict:
    from .archive import locate_job, write_archive
    from .serialize import read_json
    from .subtitles import write_srt, write_vtt

    if not isinstance(payload, dict) or type(payload.get("output_dir")) is not str or not payload["output_dir"].strip():
        raise ValueError("Pasta de saída obrigatória para gerar legendas.")
    root = Path(payload["output_dir"]).expanduser().resolve()
    formats = payload.get("formats", ["srt"])
    if not isinstance(formats, list) or not formats or any(fmt not in ("srt", "vtt") for fmt in formats):
        raise ValueError("Escolha SRT, VTT ou os dois formatos.")
    density = payload.get("density", "equilibrada")
    if density not in ("curta", "equilibrada", "longa"):
        raise ValueError("Densidade de legenda inválida.")
    made, skipped, errors = 0, 0, []
    if payload.get("data_path") is not None:
        raw_path = payload["data_path"]
        if type(raw_path) is not str:
            raise ValueError("Arquivo de dados inválido.")
        candidate = Path(raw_path).resolve()
        if not candidate.is_relative_to(root) or not candidate.name.endswith(".data.json"):
            raise ValueError("O arquivo de dados precisa estar na pasta de saída.")
        data_files = [candidate]
    else:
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
                result.outputs[fmt] = str(target)
                key = f"subtitles.{fmt}"
                for d_item in result.deliveries:
                    if d_item.get("id") == key:
                        d_item.update(status="done", path=str(target))
                        d_item.pop("error", None)
                made += 1
                changed = True
            if changed:
                if paths.base_dir.name == LAUDA_META_DIRNAME:
                    from .serialize import write_json

                    write_json(data, result)
                    if "zip" in result.outputs or paths.archive.is_file():
                        write_archive(paths)
                else:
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


def plan_migration(payload: dict, *, cancel: threading.Event | None = None) -> dict:
    from . import reorganize, summarize

    if not isinstance(payload, dict):
        raise ValueError("Payload inválido para prévia de migração.")
    old_raw, new_raw = payload.get("old_root"), payload.get("new_root")
    if type(old_raw) is not str or not old_raw.strip() or type(new_raw) is not str or not new_raw.strip():
        raise ValueError("Informe a pasta antiga e a pasta de destino.")
    old = Path(old_raw).expanduser().resolve()
    new = Path(new_raw).expanduser().resolve()
    if not old.is_dir() or old == new:
        raise ValueError("Escolha uma pasta antiga existente e um destino diferente.")
    media_dirs_raw = payload.get("media_dirs", [])
    if not isinstance(media_dirs_raw, list) or any(type(p) is not str or not p.strip() for p in media_dirs_raw):
        raise ValueError("Lista de pastas de mídia inválida.")
    media_dirs = [Path(p).expanduser().resolve() for p in media_dirs_raw]
    raw_options = payload.get("options", {})
    if not isinstance(raw_options, dict):
        raise ValueError("Opções de migração inválidas.")
    auto_title = payload.get("auto_title", False)
    move_original = payload.get("move_original", False)
    if type(auto_title) is not bool or type(move_original) is not bool:
        raise ValueError("Flags booleanas de migração inválidas.")
    options = JobOptions.from_dict({"input_path": str(old), "output_dir": str(new), **raw_options})
    titles: dict[str, str | None] = {}

    def title(text: str) -> str | None:
        if not auto_title:
            return None
        digest = hashlib.sha256(text.encode()).hexdigest()
        if digest not in titles:
            _progress("Descobrindo o assunto de um trabalho antigo...")
            titles[digest] = summarize.suggest_title(text, options)[0]
        return titles[digest]

    _progress("Preparando a prévia; nenhum arquivo será alterado.")
    with summarize.ollama_session(options, cancel=cancel):
        jobs = reorganize.plan(old, media_dirs, new, title)
    if not move_original:
        for job in jobs:
            job.moves = [move for move in job.moves if move.kind != "original"]
    paths = [move.source for job in jobs for move in job.moves]
    paths += [job.job_dir for job in jobs]
    serialized = json.loads(json.dumps([asdict(job) for job in jobs], default=str))
    return {"ok": True, "count": len(jobs), "lines": reorganize.describe(jobs), "plan": {"jobs": serialized, "marks": _marks(paths)}}


def apply_migration(payload: dict) -> dict:
    from .reorganize import Job, Move, apply

    if not isinstance(payload, dict) or not isinstance(payload.get("plan"), dict):
        raise ValueError("Plano de migração inválido.")
    plan = payload["plan"]
    saved = plan.get("marks")
    raw_jobs = plan.get("jobs")
    if not isinstance(saved, dict) or not isinstance(raw_jobs, list):
        raise ValueError("Plano de migração incompleto.")
    if _marks([Path(p) for p in saved]) != saved:
        raise ValueError("Os arquivos mudaram desde a prévia. Gere uma nova prévia antes de aplicar.")
    jobs = []
    for item in raw_jobs:
        if not isinstance(item, dict) or not isinstance(item.get("moves"), list):
            raise ValueError("Item inválido no plano de migração.")
        jobs.append(Job(
            stem=str(item["stem"]), name=str(item["name"]), job_dir=Path(item["job_dir"]), work_dir=Path(item["work_dir"]),
            moves=[Move(kind=str(m["kind"]), source=Path(m["source"]), target=Path(m["target"]) if m.get("target") else None) for m in item["moves"]],
        ))
    # Preserva as cópias antigas: a reorganização não precisa apagar dados.
    kept: list[str] = []
    lines = apply(jobs, trash=lambda p: kept.append(f"Cópia preservada: {p}"))
    errors = [line for line in lines if ": ERRO" in line or "NÃO movido" in line]
    return {"ok": not errors, "lines": lines + kept, "errors": errors, "message": f"{len(jobs)} trabalho(s) conferido(s). As cópias antigas foram preservadas."}


def _safe_job_date_str(result: Any, fallback_path: Path) -> str:
    from .organize import _date_from_name, _date_from_tags, format_date

    src = Path(result.source.path) if result.source.path else fallback_path
    d = _date_from_tags(result.probe.tags) or _date_from_name(src.name)
    if d is not None:
        return format_date(d)
    if src.exists():
        from datetime import datetime

        return format_date(datetime.fromtimestamp(src.stat().st_mtime).date())
    if result.source.modified_at:
        try:
            from datetime import datetime

            return format_date(datetime.fromisoformat(result.source.modified_at).date())
        except ValueError:
            pass
    from datetime import datetime

    return format_date(datetime.fromtimestamp(fallback_path.stat().st_mtime).date())


def rename_job(payload: dict, *, cancel: threading.Event | None = None) -> dict:
    """Gera (opcionalmente via IA) e aplica um novo título ao trabalho, mantendo a mídia original intacta."""
    from . import archive, json_store, summarize
    from . import outputs as output_plan
    from .organize import readable_file_stem, readable_file_title
    from .report import render_report
    from .serialize import from_json_dict, to_json_dict

    if not isinstance(payload, dict):
        raise ValueError("Payload inválido para renomear trabalho.")
    raw_path = payload.get("data_path")
    if type(raw_path) is not str or not raw_path.strip() or "\0" in raw_path:
        raise ValueError("Caminho do arquivo .data.json obrigatório.")
    candidate = Path(raw_path).expanduser()
    if candidate.is_symlink():
        raise ValueError("Links simbólicos não são permitidos.")
    data_path = candidate.resolve()
    if data_path.is_symlink() or not data_path.name.lower().endswith(".data.json") or not data_path.is_file():
        raise ValueError(f"Arquivo .data.json não encontrado: {data_path}")

    use_ai = payload.get("use_ai", False)
    if type(use_ai) is not bool:
        raise ValueError("use_ai deve ser booleano.")
    raw_title = payload.get("title")
    if raw_title is not None and type(raw_title) is not str:
        raise ValueError("title deve ser texto.")

    initial_raw = json_store._read(data_path, None)
    if not isinstance(initial_raw, dict):
        raise ValueError(f"Conteúdo inválido em {data_path}")
    initial_result = from_json_dict(initial_raw)

    chosen_title = (raw_title or "").strip()
    if use_ai:
        _progress("Gerando título curto com IA (< 15 palavras)...")
        raw_opts = payload.get("options")
        override_opts: dict[str, Any] = raw_opts if isinstance(raw_opts, dict) else {}
        saved_opts = dict(initial_result.processing.effective_options or {})
        merged_opts = {**saved_opts, **override_opts, "input_path": ".", "output_dir": "."}
        opts = JobOptions.from_dict(merged_opts)
        src_text = summarize.title_source(
            initial_result.text,
            initial_result.summary.summary if initial_result.summary.available else "",
        )
        with summarize.ollama_session(opts, cancel=cancel):
            ai_title, reason = summarize.suggest_title(src_text, opts)
        if not ai_title:
            return {"ok": False, "error": f"Não foi possível gerar título com IA ({reason})."}
        chosen_title = ai_title

    clean_title = readable_file_title(chosen_title)
    if not clean_title:
        raise ValueError("Informe um título válido com letras ou números.")

    with json_store.locked(data_path):
        raw_data = json_store._read(data_path, None)
        if not isinstance(raw_data, dict):
            raise ValueError(f"Conteúdo inválido em {data_path}")
        result = from_json_dict(raw_data)
        stem = data_path.name[: -len(".data.json")]
        archive._ZIPS.pop(str(data_path), None)
        paths = archive.locate_job(data_path.parent, stem)
        date_str = _safe_job_date_str(result, data_path)
        new_file_stem = readable_file_stem(clean_title, date_str) or paths.effective_file_stem

        if output_plan.is_direct_layout(paths):
            new_paths = replace(paths, file_stem=new_file_stem)
            renames: list[tuple[Path, Path, str, str]] = []
            seen_sources: set[Path] = set()
            for delivery in result.deliveries:
                key = delivery.get("id", "")
                if key not in output_plan.OUTPUT_KEYS:
                    continue
                out_key = output_plan.OUTPUT_KEYS[key]
                old_str = delivery.get("path") or ("" if key == "data.json" else result.outputs.get(out_key, ""))
                if not old_str:
                    continue
                old_file = Path(old_str)
                if old_file == data_path or not old_file.is_file():
                    continue
                new_file = output_plan._path_for(new_paths, key)
                if old_file.resolve() == new_file.resolve():
                    continue
                if new_file.exists():
                    raise ValueError(f"Já existe um arquivo com o nome {new_file.name}.")
                if old_file.resolve() not in seen_sources:
                    seen_sources.add(old_file.resolve())
                    renames.append((old_file, new_file, key, out_key))
            for key in output_plan.ORDER:
                out_key = output_plan.OUTPUT_KEYS[key]
                if key == "data.json" or out_key not in result.outputs:
                    continue
                old_file = Path(result.outputs[out_key])
                if not old_file.is_file() or old_file.resolve() in seen_sources:
                    continue
                new_file = output_plan._path_for(new_paths, key)
                if old_file.resolve() == new_file.resolve():
                    continue
                if new_file.exists():
                    raise ValueError(f"Já existe um arquivo com o nome {new_file.name}.")
                seen_sources.add(old_file.resolve())
                renames.append((old_file, new_file, key, out_key))

            for out_key, raw_file in result.outputs.items():
                old_file = Path(raw_file)
                # `<nome>.en.srt` acompanha o novo nome do trabalho.
                if not out_key.startswith("translation.") or not old_file.is_file() or not old_file.name.startswith(f"{paths.effective_file_stem}."):
                    continue
                new_file = old_file.with_name(new_file_stem + old_file.name[len(paths.effective_file_stem):])
                if old_file == new_file:
                    continue
                if new_file.exists():
                    raise ValueError(f"Já existe um arquivo com o nome {new_file.name}.")
                renames.append((old_file, new_file, out_key, out_key))

            for old_file, new_file, key, out_key in renames:
                old_file.replace(new_file)
                if key != "data.json":
                    result.outputs[out_key] = str(new_file)
                for delivery in result.deliveries:
                    if delivery.get("id") == key:
                        delivery["path"] = str(new_file)
            result.file_stem = new_file_stem
        else:
            new_paths = paths

        result.subject = clean_title
        backup_path = Path(str(data_path) + ".bak")
        json_store._atomic(backup_path, raw_data)

        if "report.txt" in result.outputs and Path(result.outputs["report.txt"]).is_file():
            json_store.atomic_write_text(Path(result.outputs["report.txt"]), render_report(result))

        serialized = to_json_dict(result)
        json_store._atomic(data_path, serialized)
        for delivery in result.deliveries:
            if delivery.get("id") == "data.json" and delivery.get("status") == "done" and delivery.get("path"):
                vis_data = Path(delivery["path"])
                if vis_data.resolve() != data_path.resolve():
                    json_store._atomic(vis_data, serialized)

        if "zip" in result.outputs or new_paths.archive.is_file():
            plan = output_plan.plan_of_effective_options(result.processing.effective_options)
            members = output_plan.archive_members(new_paths, plan, result.deliveries, result.outputs) if result.deliveries else None
            archive.write_archive(new_paths, members)

        archive._ZIPS.pop(str(data_path), None)
        return {
            "ok": True,
            "title": clean_title,
            "file_stem": result.file_stem,
            "data_path": str(data_path),
            "outputs": dict(result.outputs),
            "deliveries": list(result.deliveries),
            "message": f"Título atualizado: {clean_title}",
        }


def run_task(action: str, payload: dict, *, cancel: threading.Event | None = None) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Payload de operação inválido.")
    if action == "start-ollama":
        from .ollama_service import start_local

        if set(payload) - {"options"} or not isinstance(payload.get("options", {}), dict):
            raise ValueError("Opções inválidas para iniciar Ollama.")
        options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **payload.get("options", {})})
        return start_local(options, cancel=cancel, progress=lambda message: _progress(message, None))
    if action == "ask-transcript":
        from .ask_transcript import ask_transcript

        _progress("Consultando trechos da transcrição...", None)
        return ask_transcript(
            payload,
            cancel=cancel,
            progress=lambda message: _progress(message, None),
        )
    if action == "regenerate-summary":
        from .summary_regen import regenerate_summary

        return regenerate_summary(payload, cancel=cancel, progress=lambda message: _progress(message, None))
    if action == "translate-subtitles":
        from .translate import translate_work

        return translate_work(payload, cancel=cancel, progress=_progress)
    if action == "summary-templates":
        from .summary_templates import run_template_task

        _progress("Atualizando templates de resumo...")
        return run_template_task(payload)
    if action == "rename-job":
        return rename_job(payload, cancel=cancel)
    if action == "voice-profiles":
        from .voice_tasks import run_voice_task

        _progress("Atualizando perfis de voz...")
        return run_voice_task(payload)
    if action == "projects":
        from .projects import run_project_task

        _progress("Atualizando projetos e glossário...")
        return run_project_task(payload)
    if action == "map-topics":
        from .topic_mapper import build_topic_map

        raw_roots = payload.get("roots", [])
        if not isinstance(raw_roots, list) or any(type(r) is not str or not r.strip() for r in raw_roots):
            raise ValueError("Pastas de trabalhos inválidas para mapeamento temático.")
        raw_options = payload.get("options", {})
        if not isinstance(raw_options, dict):
            raise ValueError("Opções inválidas para mapeamento temático.")
        raw_model = payload.get("topic_model")
        if raw_model is not None and type(raw_model) is not str:
            raise ValueError("Modelo dedicado inválido.")
        force = payload.get("force", False)
        if type(force) is not bool:
            raise ValueError("force deve ser booleano.")
        options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **raw_options})
        _progress("Preparando mapeamento temático...", None)
        return build_topic_map(
            [Path(r) for r in raw_roots],
            options,
            topic_model=raw_model.strip() if raw_model else None,
            force=force,
            cancel=cancel,
            progress=lambda frac, msg: _progress(msg, frac),
        )
    if action == "backfill":
        return backfill(payload)
    if action == "plan-migration":
        return plan_migration(payload, cancel=cancel)
    if action == "apply-migration":
        return apply_migration(payload)
    if action == "edit-transcript":
        from .transcript_edit import edit_transcript

        _progress("Salvando edições e regenerando saídas...")
        return edit_transcript(payload)
    if action == "pull-model":
        from .model_manager import DownloadLimits, install_model

        raw_options = payload.get("options", {})
        if not isinstance(raw_options, dict):
            raise ValueError("Opções inválidas para baixar modelo.")
        options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **raw_options})
        raw_model = payload.get("model")
        model = raw_model.strip() if type(raw_model) is str else ""
        if not model or any(c.isspace() for c in model):
            raise ValueError("Informe o nome do modelo Ollama, por exemplo qwen3:8b.")
        limits = DownloadLimits.from_dict(payload.get("download_limits"))
        return install_model("ollama", model, options, limits=limits, cancel=cancel, emit_progress=emit)
    if action == "install-model":
        from .model_manager import VALID_MODEL_KINDS, DownloadLimits, install_model

        raw_kind = payload.get("kind")
        kind = raw_kind.strip() if type(raw_kind) is str else ""
        if kind not in VALID_MODEL_KINDS:
            raise ValueError("Tipo de modelo inválido.")
        raw_model = payload.get("model")
        model = raw_model.strip() if type(raw_model) is str else ""
        if not model or any(c.isspace() for c in model):
            raise ValueError("Informe um identificador de modelo válido.")
        raw_options = payload.get("options", {})
        if not isinstance(raw_options, dict):
            raise ValueError("Opções inválidas para instalar modelo.")
        options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **raw_options})
        limits = DownloadLimits.from_dict(payload.get("download_limits"))
        return install_model(kind, model, options, limits=limits, cancel=cancel, emit_progress=emit)
    if action == "uninstall-model":
        from .model_manager import VALID_MODEL_KINDS, uninstall_model

        raw_kind = payload.get("kind")
        kind = raw_kind.strip() if type(raw_kind) is str else ""
        if kind not in VALID_MODEL_KINDS:
            raise ValueError("Tipo de modelo inválido.")
        raw_model = payload.get("model")
        model = raw_model.strip() if type(raw_model) is str else ""
        if not model or any(c.isspace() for c in model):
            raise ValueError("Informe um identificador de modelo válido.")
        raw_options = payload.get("options", {})
        if not isinstance(raw_options, dict):
            raise ValueError("Opções inválidas para desinstalar modelo.")
        options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", **raw_options})
        _progress(f"Desinstalando modelo {model}...")
        return uninstall_model(kind, model, options)
    if action == "benchmark":
        from .extract import extract_audio
        from .gpu_bench import run
        from .hardware import detect_hardware

        raw_options = payload.get("options")
        if not isinstance(raw_options, dict):
            raise ValueError("Opções inválidas para benchmark.")
        options = JobOptions.from_dict(raw_options)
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
