"""Versioned local ECAPA profiles and immutable meeting snapshots.

Only normalized vectors and metadata are retained. Learning is always explicit.
"""
from __future__ import annotations

import copy
import math
import os
from pathlib import Path
from typing import Any
from uuid import uuid4

from . import json_store, profile
from .subtitle_preferences import normalize_subtitle_preferences
from .voice_rhythm import observe_rhythm, rhythm_support, validate_rhythm

MODEL = "speechbrain/spkrec-ecapa-voxceleb"
DIMENSION = 192


def _text(value: Any, limit: int = 128) -> str:
    if type(value) is not str or not value.strip() or len(value) > limit or any(ord(c) < 32 for c in value):
        raise ValueError("Nome/identificador de voz inválido")
    return value.strip()


def normalize(vector: Any) -> list[float]:
    if not isinstance(vector, list) or len(vector) != DIMENSION or any(
        type(v) not in (int, float) or not math.isfinite(v) for v in vector
    ):
        raise ValueError("Embedding ECAPA inválido (192 valores finitos)")
    norm = math.sqrt(sum(v * v for v in vector))
    if not math.isfinite(norm) or norm < 1e-9:
        raise ValueError("Embedding ECAPA sem sinal")
    return [float(v / norm) for v in vector]


def validate_snapshot(value: Any) -> dict:
    if not isinstance(value, dict) or set(value) != {"id", "name", "participants"}:
        raise ValueError("Preset de reunião inválido")
    people = value["participants"]
    if not isinstance(people, list) or not 1 <= len(people) <= 128:
        raise ValueError("Preset precisa de 1 a 128 pessoas")
    seen: set[str] = set()
    names: set[str] = set()
    for person in people:
        if not isinstance(person, dict) or set(person) - {"subtitle_preferences", "speech_rhythm"} != {"id", "name", "embedding", "samples", "model"}:
            raise ValueError("Participante inválido")
        if "speech_rhythm" in person:
            validate_rhythm(person["speech_rhythm"])
        if "subtitle_preferences" in person:
            normalize_subtitle_preferences(person["subtitle_preferences"])
        pid, name = _text(person["id"]), _text(person["name"])
        if pid in seen or name.casefold() in names or person["model"] != MODEL:
            raise ValueError("Participante duplicado ou modelo incompatível")
        seen.add(pid)
        names.add(name.casefold())
        if type(person["samples"]) is not int or not 0 <= person["samples"] <= 10000:
            raise ValueError("Contagem de amostras inválida")
        if person["embedding"] is not None:
            normalized = normalize(person["embedding"])
            if max(abs(a - b) for a, b in zip(normalized, person["embedding"], strict=True)) > 1e-4:
                raise ValueError("Embedding precisa estar normalizado")
        if (person["embedding"] is None) != (person["samples"] == 0):
            raise ValueError("Amostras inconsistentes com embedding")
    _text(value["id"])
    _text(value["name"])
    return copy.deepcopy(value)


def _empty() -> dict:
    return {"version": 1, "people": [], "presets": []}


def validate_library(value: Any) -> dict:
    if not isinstance(value, dict) or set(value) != {"version", "people", "presets"} or type(value["version"]) is not int or value["version"] != 1:
        raise ValueError("Banco de voz incompatível")
    people, presets = value["people"], value["presets"]
    if not isinstance(people, list) or not isinstance(presets, list) or len(people) > 128 or len(presets) > 128:
        raise ValueError("Banco de voz excede o limite")
    if people:
        validate_snapshot({"id": "library", "name": "library", "participants": people})
    ids = {person["id"] for person in people}
    seen: set[str] = set()
    for preset in presets:
        if not isinstance(preset, dict) or set(preset) != {"id", "name", "person_ids"}:
            raise ValueError("Preset inválido")
        pid = _text(preset["id"])
        _text(preset["name"])
        members = preset["person_ids"]
        if pid in seen or not isinstance(members, list) or not 1 <= len(members) <= 128 or any(type(p) is not str or p not in ids for p in members) or len(set(members)) != len(members):
            raise ValueError("Membros do preset inválidos")
        seen.add(pid)
    return copy.deepcopy(value)


def bank_path() -> Path:
    return Path(os.environ.get("LAUDA_PROFILE_DIR", str(profile.DATA_DIR))) / "voice_profiles.json"


def load(path: Path | None = None) -> dict:
    return validate_library(json_store.read(path or bank_path(), _empty()))


def snapshot(library: dict, preset_id: str) -> dict:
    library = validate_library(library)
    preset = next((p for p in library["presets"] if p["id"] == preset_id), None)
    if preset is None:
        raise ValueError("Preset não encontrado")
    return validate_snapshot({"id": preset["id"], "name": preset["name"], "participants": [
        p for p in library["people"] if p["id"] in preset["person_ids"]
    ]})


def change(operation: str, payload: dict, *, path: Path | None = None) -> dict:
    """Read/modify/write under the shared lock; never writes an invalid bank."""
    if operation == "list":
        return load(path)

    def mutate(raw: Any) -> dict:
        bank = validate_library(raw)
        if operation in ("save-person", "save-preset"):
            collection = bank["people" if operation == "save-person" else "presets"]
            item_id = _text(payload["id"]) if payload.get("id") else str(uuid4())
            existing = next((p for p in collection if p["id"] == item_id), None)
            if payload.get("id") and existing is None:
                raise ValueError("Perfil/preset não encontrado; atualize a lista")
            if operation == "save-person":
                item: dict[str, Any] = {"id": item_id, "name": _text(payload.get("name")), "embedding": None, "samples": 0, "model": MODEL}
                if existing:
                    item.update(embedding=existing["embedding"], samples=existing["samples"])
                    if "speech_rhythm" in existing:
                        item["speech_rhythm"] = copy.deepcopy(existing["speech_rhythm"])
                    if "subtitle_preferences" in existing:
                        item["subtitle_preferences"] = copy.deepcopy(existing["subtitle_preferences"])
                if "subtitle_preferences" in payload:
                    item["subtitle_preferences"] = normalize_subtitle_preferences(payload["subtitle_preferences"])
            else:
                item = {"id": item_id, "name": _text(payload.get("name")), "person_ids": payload.get("person_ids")}
            collection[:] = [p for p in collection if p["id"] != item_id] + [item]
        elif operation in ("delete-person", "delete-preset"):
            item_id = _text(payload.get("id"))
            key = "people" if operation == "delete-person" else "presets"
            bank[key] = [p for p in bank[key] if p["id"] != item_id]
            if key == "people":
                for preset in bank["presets"]:
                    preset["person_ids"] = [p for p in preset["person_ids"] if p != item_id]
                bank["presets"] = [p for p in bank["presets"] if p["person_ids"]]
        elif operation == "learn":
            if payload.get("confirmed") is not True:
                raise ValueError("Confirme que a amostra contém uma única voz limpa e revisada")
            person = next((p for p in bank["people"] if p["id"] == payload.get("id")), None)
            if person is None:
                raise ValueError("Pessoa não encontrada")
            vector = normalize(payload.get("embedding"))
            count = person["samples"]
            if count >= 10000:
                raise ValueError("Limite de amostras atingido")
            if count:
                # Bounded historical weight avoids making old mistakes permanent.
                weight = min(count, 20)
                vector = normalize([a * weight + b for a, b in zip(person["embedding"], vector, strict=True)])
            person.update(embedding=vector, samples=count + 1)
            if payload.get("observed_cps") is not None:
                person["speech_rhythm"] = observe_rhythm(person.get("speech_rhythm"), payload["observed_cps"])
        else:
            raise ValueError("Operação de voz desconhecida")
        return validate_library(bank)

    return json_store.update(path or bank_path(), _empty(), mutate)


def _hungarian_max(weights: list[list[float]]) -> dict[int, int]:
    """Exact maximum-weight assignment fallback when scipy is not installed."""
    n = len(weights)
    if n == 0:
        return {}
    m = len(weights[0])
    transposed = n > m
    mat = [[-weights[j][i] for j in range(n)] for i in range(m)] if transposed else [[-w for w in row] for row in weights]
    rows, cols = (m, n) if transposed else (n, m)
    u = [0.0] * (rows + 1)
    v = [0.0] * (cols + 1)
    p = [0] * (cols + 1)
    way = [0] * (cols + 1)
    for i in range(1, rows + 1):
        p[0] = i
        j0 = 0
        minv = [float("inf")] * (cols + 1)
        used = [False] * (cols + 1)
        while True:
            used[j0] = True
            i0 = p[j0]
            delta = float("inf")
            j1 = 0
            for j in range(1, cols + 1):
                if not used[j]:
                    cur = mat[i0 - 1][j - 1] - u[i0] - v[j]
                    if cur < minv[j]:
                        minv[j] = cur
                        way[j] = j0
                    if minv[j] < delta:
                        delta = minv[j]
                        j1 = j
            for j in range(cols + 1):
                if used[j]:
                    u[p[j]] += delta
                    v[j] -= delta
                else:
                    minv[j] -= delta
            j0 = j1
            if p[j0] == 0:
                break
        while True:
            j1 = way[j0]
            p[j0] = p[j1]
            j0 = j1
            if j0 == 0:
                break
    pairs = ((p[j] - 1, j - 1) for j in range(1, cols + 1) if p[j] > 0)
    return {col: row for row, col in pairs} if transposed else dict(pairs)


def _linear_sum_assignment_max(weights: list[list[float]]) -> dict[int, int]:
    if not weights:
        return {}
    try:
        from scipy.optimize import linear_sum_assignment
    except ImportError:
        return _hungarian_max(weights)
    return dict(zip(*linear_sum_assignment(weights, maximize=True), strict=True))


def match(centroids: dict[str, list[float]], preset: dict, *, confirmed: float = 0.80, suggested: float = 0.60, margin: float = 0.08, observed_rates: dict[str, float] | None = None) -> list[dict]:
    """Maximum-weight one-to-one assignment with private guest dummy columns.

    Similarity is a cosine score, never a calibrated probability of identity.
    Ambiguous candidates remain guests; suggestions do not rename the transcript.
    """
    preset = validate_snapshot(preset)
    speakers = sorted(centroids)
    people = [p for p in preset["participants"] if p["embedding"] is not None]
    vectors = [normalize(centroids[s]) for s in speakers]
    scores = [[sum(a * b for a, b in zip(v, p["embedding"], strict=True)) for p in people] for v in vectors]
    # At most 0.01: rhythm can break close assignments, never satisfy the acoustic
    # score/margin checks below. Unreviewed transcriptions never train this model.
    weights = [[score + .01 * rhythm_support(people[j], (observed_rates or {}).get(speakers[i])) if score >= suggested else -1.0
                for j, score in enumerate(row)] + [suggested - 1e-6] * len(speakers) for i, row in enumerate(scores)]
    assigned = _linear_sum_assignment_max(weights)
    result = []
    for index, speaker in enumerate(speakers):
        col = assigned[index]
        score = scores[index][col] if col < len(people) else max(scores[index], default=0.0)
        person = people[col] if col < len(people) else None
        other = max((v for j, v in enumerate(scores[index]) if j != col), default=-1.0)
        # Similar competing clusters also make an otherwise high score ambiguous.
        rival = max((row[col] for j, row in enumerate(scores) if j != index), default=-1.0) if person else 1.0
        status = "confirmed" if person and score >= confirmed and score - max(other, rival) >= margin else "suggestion" if person and score >= suggested and score - other >= margin else "guest"
        if status == "guest":
            person = None
        result.append({"speaker": speaker, "person_id": person["id"] if person else None,
                       "name": person["name"] if person else None, "similarity": round(max(-1.0, min(1.0, score)), 6),
                       "status": status, "label": person["name"] if status == "confirmed" and person else f"Convidado / {speaker}"})
    return result


def context(preset: dict | None) -> str:
    if preset is None:
        return ""
    preset = validate_snapshot(preset)
    return "Participantes esperados (não comprova presença nem identidade): " + ", ".join(p["name"] for p in preset["participants"])
