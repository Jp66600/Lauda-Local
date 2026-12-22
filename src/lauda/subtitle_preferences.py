"""Explicit per-person subtitle presentation preferences, independent of identity."""
from __future__ import annotations

import math
from typing import Any


def normalize_subtitle_preferences(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict) or set(raw) - {"max_words", "target_cps"}:
        raise ValueError("Preferências de legenda inválidas.")
    clean: dict[str, Any] = {}
    for key, value in raw.items():
        low, high = (1, 60) if key == "max_words" else (5, 40)
        if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high:
            raise ValueError(f"Valor inválido para {key}.")
        if key == "max_words" and (type(value) is not int):
            raise ValueError("O limite de palavras deve ser inteiro.")
        clean[key] = value
    return clean
