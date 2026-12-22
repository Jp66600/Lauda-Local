"""Projetos locais versionados com glossário de keywords, substituições e menções."""

from __future__ import annotations

import copy
import os
import re
from pathlib import Path
from typing import Any
from uuid import uuid4

from . import json_store, profile

#: Orçamento aproximado para `initial_prompt` do Whisper (limite do modelo ~224 tokens).
INITIAL_PROMPT_MAX_TOKENS = 200
INITIAL_PROMPT_MAX_CHARS = 760
_MAX_PROJECTS = 256
_MAX_KEYWORDS = 200
_MAX_REPLACEMENTS = 200


def _text(value: Any, label: str, limit: int = 128, *, required: bool = True) -> str:
    if type(value) is not str or len(value) > limit or any(ord(c) < 32 for c in value):
        raise ValueError(f"{label} inválido.")
    cleaned = value.strip()
    if required and not cleaned:
        raise ValueError(f"{label} é obrigatório.")
    return cleaned


def _description(value: Any) -> str:
    if value is None:
        return ""
    if type(value) is not str or "\0" in value or len(value) > 1000:
        raise ValueError("Descrição do projeto inválida.")
    return value.strip()


def _normalize_keywords(raw: Any) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > _MAX_KEYWORDS:
        raise ValueError(f"Keywords precisam ser uma lista com até {_MAX_KEYWORDS} itens.")
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in raw:
        kw = _text(item, "Keyword", 128, required=False)
        if kw and kw.casefold() not in seen:
            seen.add(kw.casefold())
            cleaned.append(kw)
    return cleaned


def _normalize_replacements(raw: Any) -> list[dict[str, str]]:
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > _MAX_REPLACEMENTS:
        raise ValueError(f"Pares de correção precisam ter até {_MAX_REPLACEMENTS} itens.")
    cleaned: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict) or set(item) != {"wrong", "right"}:
            raise ValueError("Par de correção inválido (esperado wrong/right).")
        wrong = _text(item.get("wrong"), "Termo errado")
        right = _text(item.get("right"), "Termo certo")
        key = wrong.casefold()
        if key in seen:
            raise ValueError(f"Termo de correção duplicado: {wrong}")
        seen.add(key)
        cleaned.append({"wrong": wrong, "right": right})
    return cleaned


def validate_project(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != {
        "id",
        "name",
        "description",
        "keywords",
        "replacements",
        "meeting_preset_id",
    }:
        raise ValueError("Projeto inválido.")
    pid = _text(value["id"], "ID do projeto")
    name = _text(value["name"], "Nome do projeto")
    description = _description(value["description"])
    keywords = _normalize_keywords(value["keywords"])
    replacements = _normalize_replacements(value["replacements"])
    preset_id_raw = value["meeting_preset_id"]
    preset_id = (
        None
        if preset_id_raw is None or preset_id_raw == ""
        else _text(preset_id_raw, "Preset vinculado")
    )
    return {
        "id": pid,
        "name": name,
        "description": description,
        "keywords": keywords,
        "replacements": replacements,
        "meeting_preset_id": preset_id,
    }


def validate_snapshot(value: Any) -> dict[str, Any]:
    return copy.deepcopy(validate_project(value))


def _empty() -> dict[str, Any]:
    return {"version": 1, "projects": []}


def validate_library(value: Any) -> dict[str, Any]:
    if (
        not isinstance(value, dict)
        or set(value) != {"version", "projects"}
        or type(value["version"]) is not int
        or value["version"] != 1
    ):
        raise ValueError("Banco de projetos incompatível.")
    raw_projects = value["projects"]
    if not isinstance(raw_projects, list) or len(raw_projects) > _MAX_PROJECTS:
        raise ValueError("Banco de projetos excede o limite.")
    projects: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_names: set[str] = set()
    for raw in raw_projects:
        proj = validate_project(raw)
        if proj["id"] in seen_ids:
            raise ValueError("Projeto duplicado por ID.")
        if proj["name"].casefold() in seen_names:
            raise ValueError(f"Já existe um projeto chamado '{proj['name']}'.")
        seen_ids.add(proj["id"])
        seen_names.add(proj["name"].casefold())
        projects.append(proj)
    return {"version": 1, "projects": projects}


def bank_path() -> Path:
    return Path(os.environ.get("LAUDA_PROFILE_DIR", str(profile.DATA_DIR))) / "projects.json"


def load(path: Path | None = None) -> dict[str, Any]:
    return validate_library(json_store.read(path or bank_path(), _empty()))


def snapshot(library: dict[str, Any], project_id: str) -> dict[str, Any]:
    bank = validate_library(library)
    project = next((p for p in bank["projects"] if p["id"] == project_id), None)
    if project is None:
        raise ValueError("Projeto não encontrado.")
    return validate_snapshot(project)


def change(operation: str, payload: dict[str, Any], *, path: Path | None = None) -> dict[str, Any]:
    """Lê, valida e atualiza `projects.json` sob lock compartilhado."""
    if operation == "list":
        return load(path)

    def mutate(raw: Any) -> dict[str, Any]:
        bank = validate_library(raw)
        if operation == "save-project":
            raw_id = payload.get("id")
            item_id = _text(raw_id, "ID do projeto") if raw_id else str(uuid4())
            existing = next((p for p in bank["projects"] if p["id"] == item_id), None)
            if raw_id and existing is None:
                raise ValueError("Projeto não encontrado; atualize a lista.")
            item = validate_project(
                {
                    "id": item_id,
                    "name": payload.get("name"),
                    "description": payload.get("description", ""),
                    "keywords": payload.get("keywords", []),
                    "replacements": payload.get("replacements", []),
                    "meeting_preset_id": payload.get("meeting_preset_id"),
                }
            )
            bank["projects"] = [p for p in bank["projects"] if p["id"] != item_id] + [item]
        elif operation == "delete-project":
            item_id = _text(payload.get("id"), "ID do projeto")
            bank["projects"] = [p for p in bank["projects"] if p["id"] != item_id]
        else:
            raise ValueError("Operação de projeto desconhecida.")
        return validate_library(bank)

    return json_store.update(path or bank_path(), _empty(), mutate)


def _estimate_tokens(text: str) -> int:
    # Estimativa conservadora para Whisper BPE (~3.2 chars/token em PT-BR/EN).
    words = len(text.split())
    by_chars = (len(text) + 2) // 3
    return max(words, by_chars)


def _fit_within_budget(text: str, max_tokens: int, max_chars: int) -> str:
    clean = text.strip()
    if not clean:
        return ""
    if len(clean) <= max_chars and _estimate_tokens(clean) <= max_tokens:
        return clean
    limit = min(len(clean), max_chars)
    while limit > 0:
        candidate = clean[:limit].rstrip(" ,;.")
        if candidate and _estimate_tokens(candidate) <= max_tokens:
            return candidate
        cut = clean.rfind(" ", 0, limit)
        limit = cut if cut > 0 else limit - 20
    return ""


def build_initial_prompt(
    initial_prompt: str | None,
    speaker_hints: list[str] | None,
    meeting_preset: dict[str, Any] | None,
    project_snapshot: dict[str, Any] | None,
    *,
    max_tokens: int = INITIAL_PROMPT_MAX_TOKENS,
    max_chars: int = INITIAL_PROMPT_MAX_CHARS,
) -> str | None:
    """Combina glossário manual, keywords do projeto, falantes e preset dentro do orçamento do Whisper."""
    from .voice_profiles import context as preset_context

    parts: list[str] = []
    used_chars = 0
    used_tokens = 0

    def append_part(chunk: str) -> None:
        nonlocal used_chars, used_tokens
        clean = chunk.strip()
        if not clean:
            return
        sep = 1 if parts else 0
        rem_chars = max_chars - used_chars - sep
        rem_tokens = max_tokens - used_tokens
        if rem_chars <= 0 or rem_tokens <= 0:
            return
        fitted = _fit_within_budget(clean, rem_tokens, rem_chars)
        if fitted:
            parts.append(fitted)
            used_chars += sep + len(fitted)
            used_tokens += _estimate_tokens(fitted)

    if initial_prompt:
        # Preserva glossário manual curto integralmente; aplica limite quando combinado ou muito longo.
        if project_snapshot is None and not speaker_hints and meeting_preset is None:
            return initial_prompt
        append_part(initial_prompt)

    if project_snapshot is not None:
        validated = validate_project(project_snapshot)
        keywords = validated["keywords"]
        if keywords:
            prefix = f"Glossário do projeto ({validated['name']}): "
            sep = 1 if parts else 0
            rem_chars = max_chars - used_chars - sep
            rem_tokens = max_tokens - used_tokens
            if rem_chars > len(prefix) and rem_tokens > _estimate_tokens(prefix):
                chosen: list[str] = []
                for kw in keywords:
                    candidate = prefix + ", ".join([*chosen, kw])
                    if len(candidate) <= rem_chars and _estimate_tokens(candidate) <= rem_tokens:
                        chosen.append(kw)
                    elif not chosen:
                        fitted = _fit_within_budget(candidate, rem_tokens, rem_chars)
                        if fitted:
                            chosen.append(fitted[len(prefix) :])
                        break
                    else:
                        break
                if chosen:
                    append_part(prefix + ", ".join(chosen))

    if speaker_hints:
        append_part("Falantes esperados neste vídeo: " + ", ".join(speaker_hints))

    hint = preset_context(meeting_preset)
    if hint:
        append_part(hint)

    return "\n".join(parts) or None


def project_context(project_snapshot: dict[str, Any] | None) -> str:
    if project_snapshot is None:
        return ""
    proj = validate_project(project_snapshot)
    bits = [f"Projeto: {proj['name']}."]
    if proj["description"]:
        bits.append(proj["description"])
    if proj["keywords"]:
        bits.append("Termos e nomes-chave do projeto: " + ", ".join(proj["keywords"]))
    return " ".join(bits)


def _keyword_pattern(keyword: str) -> re.Pattern[str]:
    tokens = keyword.strip().split()
    escaped = r"\s+".join(re.escape(part) for part in tokens)
    prefix = r"(?<!\w)" if keyword[0].isalnum() or keyword[0] == "_" else ""
    suffix = r"(?!\w)" if keyword[-1].isalnum() or keyword[-1] == "_" else ""
    return re.compile(f"{prefix}{escaped}{suffix}", re.IGNORECASE)


def detect_keyword_mentions(
    segments: list[Any],
    project_snapshot: dict[str, Any] | None,
    *,
    max_occurrences_per_keyword: int = 500,
) -> list[dict[str, Any]]:
    """Detecta menções de keywords do projeto nos trechos transcritos."""
    if not project_snapshot or not segments:
        return []
    proj = validate_project(project_snapshot)
    keywords = proj["keywords"]
    if not keywords:
        return []

    mentions: list[dict[str, Any]] = []
    for kw in keywords:
        pattern = _keyword_pattern(kw)
        total_count = 0
        timestamps: list[float] = []
        occurrences: list[dict[str, Any]] = []
        for idx, seg in enumerate(segments):
            text = getattr(seg, "text", None) if not isinstance(seg, dict) else seg.get("text")
            if type(text) is not str or not text.strip():
                continue
            matches = list(pattern.finditer(text))
            if not matches:
                continue
            total_count += len(matches)
            start_raw = getattr(seg, "start", 0.0) if not isinstance(seg, dict) else seg.get("start", 0.0)
            end_raw = getattr(seg, "end", 0.0) if not isinstance(seg, dict) else seg.get("end", 0.0)
            seg_id = getattr(seg, "id", idx) if not isinstance(seg, dict) else seg.get("id", idx)
            speaker = getattr(seg, "speaker", None) if not isinstance(seg, dict) else seg.get("speaker")
            start_val = round(float(start_raw or 0.0), 3)
            end_val = round(float(end_raw or 0.0), 3)
            timestamps.append(start_val)
            if len(occurrences) < max_occurrences_per_keyword:
                excerpt = text.strip()
                if len(excerpt) > 220:
                    excerpt = excerpt[:217].rstrip() + "..."
                occurrences.append(
                    {
                        "segment_index": idx,
                        "segment_id": seg_id if type(seg_id) is int else idx,
                        "start": start_val,
                        "end": end_val,
                        "speaker": speaker if type(speaker) is str and speaker.strip() else None,
                        "count": len(matches),
                        "excerpt": excerpt,
                    }
                )
        if total_count > 0:
            mentions.append(
                {
                    "keyword": kw,
                    "count": total_count,
                    "timestamps": timestamps,
                    "occurrences": occurrences,
                }
            )
    return mentions


def assign_job_project(payload: dict[str, Any], *, projects_file: Path | None = None) -> dict[str, Any]:
    """Vincula ou altera o Projeto de um trabalho já concluído (`.data.json`) sob lock/backup."""
    from . import archive
    from .report import render_report
    from .serialize import from_json_dict, to_json_dict

    raw_path = payload.get("data_path")
    if type(raw_path) is not str or not raw_path.strip() or "\0" in raw_path:
        raise ValueError("Caminho do arquivo .data.json obrigatório.")
    candidate = Path(raw_path).expanduser()
    if candidate.is_symlink():
        raise ValueError("Links simbólicos não são permitidos.")
    data_path = candidate.resolve()
    if data_path.is_symlink() or not data_path.name.lower().endswith(".data.json") or not data_path.is_file():
        raise ValueError(f"Arquivo .data.json não encontrado: {data_path}")

    raw_project_id = payload.get("project_id")
    if raw_project_id is None or raw_project_id == "":
        chosen_project: dict[str, Any] | None = None
    else:
        pid = _text(raw_project_id, "ID do projeto")
        chosen_project = snapshot(load(projects_file), pid)

    with json_store.locked(data_path):
        raw_data = json_store._read(data_path, None)
        if not isinstance(raw_data, dict):
            raise ValueError(f"Conteúdo inválido em {data_path}")
        result = from_json_dict(raw_data)
        result.project = copy.deepcopy(chosen_project) if chosen_project is not None else None
        result.project_mentions = detect_keyword_mentions(result.segments, result.project)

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

        stem = data_path.name[: -len(".data.json")]
        archive._ZIPS.pop(str(data_path), None)
        paths = archive.locate_job(data_path.parent, stem)
        if "zip" in result.outputs or paths.archive.is_file():
            from . import outputs as output_plan

            plan = output_plan.plan_of_effective_options(result.processing.effective_options)
            members = output_plan.archive_members(paths, plan, result.deliveries, result.outputs) if result.deliveries else None
            archive.write_archive(paths, members)

    label = chosen_project["name"] if chosen_project else "Sem projeto"
    return {
        "ok": True,
        "data_path": str(data_path),
        "project": chosen_project,
        "project_mentions": result.project_mentions,
        "message": (
            f"Projeto vinculado: {label} ({len(result.project_mentions)} keyword(s) detectada(s))."
            if chosen_project
            else "Vínculo de projeto removido deste trabalho."
        ),
    }


def run_project_task(payload: dict[str, Any], *, projects_file: Path | None = None) -> dict[str, Any]:
    operation = payload.get("operation")
    if operation in ("save-project", "delete-project"):
        library = change(operation, payload, path=projects_file)
        return {
            "ok": True,
            "project_library": library,
            "message": "Projetos atualizados; itens já na fila preservam o snapshot capturado.",
        }
    if operation == "assign-job-project":
        return assign_job_project(payload, projects_file=projects_file)
    raise ValueError("Operação de projeto desconhecida.")
