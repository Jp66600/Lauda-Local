"""Templates locais de resumo: instruções próprias além dos três estilos embutidos."""

from __future__ import annotations

import copy
import os
from pathlib import Path
from typing import Any
from uuid import uuid4

from . import json_store, profile

_MAX_TEMPLATES = 128
MAX_INSTRUCTIONS = 4000
#: Valor de `SummaryInfo.style` quando o resumo seguiu um template do usuário.
CUSTOM_STYLE = "personalizado"
_FIELDS = {"id", "name", "description", "instructions"}

#: Nomes reservados aos estilos embutidos (somente leitura na interface).
BUILTIN_NAMES: dict[str, str] = {
    "executivo": "Resumo executivo",
    "ata": "Ata de reunião",
    "aula": "Aula / Estudo",
}


def _line(value: Any, label: str, limit: int, *, required: bool = True) -> str:
    if type(value) is not str or len(value) > limit or any(ord(c) < 32 for c in value):
        raise ValueError(f"{label} inválido.")
    cleaned = value.strip()
    if required and not cleaned:
        raise ValueError(f"{label} é obrigatório.")
    return cleaned


def validate_template(value: Any) -> dict[str, str]:
    if not isinstance(value, dict) or set(value) != _FIELDS:
        raise ValueError("Template de resumo inválido.")
    instructions = value["instructions"]
    if (
        type(instructions) is not str
        or len(instructions) > MAX_INSTRUCTIONS
        or any(ord(c) < 32 and c not in "\t\r\n" for c in instructions)
    ):
        raise ValueError(f"Instruções do template inválidas (até {MAX_INSTRUCTIONS} caracteres).")
    if not instructions.strip():
        raise ValueError("Informe as instruções do template.")
    return {
        "id": _line(value["id"], "ID do template", 128),
        "name": _line(value["name"], "Nome do template", 128),
        "description": _line(value["description"], "Descrição do template", 300, required=False),
        "instructions": instructions.replace("\r\n", "\n").strip(),
    }


def _empty() -> dict[str, Any]:
    return {"version": 1, "templates": []}


def validate_library(value: Any) -> dict[str, Any]:
    if (
        not isinstance(value, dict)
        or set(value) != {"version", "templates"}
        or type(value["version"]) is not int
        or value["version"] != 1
    ):
        raise ValueError("Banco de templates de resumo incompatível.")
    raw = value["templates"]
    if not isinstance(raw, list) or len(raw) > _MAX_TEMPLATES:
        raise ValueError(f"São aceitos até {_MAX_TEMPLATES} templates de resumo.")
    templates: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    seen_names = {name.casefold() for name in BUILTIN_NAMES.values()}
    for item in raw:
        template = validate_template(item)
        if template["id"] in seen_ids:
            raise ValueError("Template de resumo duplicado por ID.")
        if template["name"].casefold() in seen_names:
            raise ValueError(f"Já existe um estilo de resumo chamado '{template['name']}'.")
        seen_ids.add(template["id"])
        seen_names.add(template["name"].casefold())
        templates.append(template)
    return {"version": 1, "templates": templates}


def bank_path() -> Path:
    return Path(os.environ.get("LAUDA_PROFILE_DIR", str(profile.DATA_DIR))) / "summary_templates.json"


def load(path: Path | None = None) -> dict[str, Any]:
    return validate_library(json_store.read(path or bank_path(), _empty()))


def snapshot(library: dict[str, Any], template_id: str) -> dict[str, str]:
    bank = validate_library(library)
    found = next((item for item in bank["templates"] if item["id"] == template_id), None)
    if found is None:
        raise ValueError("Este template de resumo foi excluído. Escolha outro estilo.")
    return copy.deepcopy(found)


def change(operation: str, payload: dict[str, Any], *, path: Path | None = None) -> dict[str, Any]:
    """Lê, valida e atualiza `summary_templates.json` sob lock compartilhado."""

    def mutate(raw: Any) -> dict[str, Any]:
        bank = validate_library(raw)
        if operation == "save-template":
            raw_id = payload.get("id")
            item_id = _line(raw_id, "ID do template", 128) if raw_id else str(uuid4())
            position = next((i for i, t in enumerate(bank["templates"]) if t["id"] == item_id), None)
            if raw_id and position is None:
                raise ValueError("Template não encontrado; atualize a lista.")
            item = validate_template(
                {
                    "id": item_id,
                    "name": payload.get("name"),
                    "description": payload.get("description", ""),
                    "instructions": payload.get("instructions"),
                }
            )
            if position is None:
                bank["templates"].append(item)
            else:
                bank["templates"][position] = item
        elif operation == "delete-template":
            item_id = _line(payload.get("id"), "ID do template", 128)
            bank["templates"] = [t for t in bank["templates"] if t["id"] != item_id]
        else:
            raise ValueError("Operação de template desconhecida.")
        return validate_library(bank)

    return json_store.update(path or bank_path(), _empty(), mutate)


def run_template_task(payload: dict[str, Any], *, path: Path | None = None) -> dict[str, Any]:
    operation = payload.get("operation")
    library = change(operation if type(operation) is str else "", payload, path=path)
    return {
        "ok": True,
        "summary_template_library": library,
        "message": (
            "Template excluído; itens já na fila preservam as instruções capturadas."
            if operation == "delete-template"
            else "Template de resumo salvo."
        ),
    }
