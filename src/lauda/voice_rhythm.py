"""Reviewed rhythm statistics used only as a bounded acoustic assignment tie-break."""
from __future__ import annotations

import math
from typing import Any


def validate_rhythm(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict) or set(raw) != {"mean_cps", "m2", "samples"}:
        raise ValueError("Histórico de ritmo inválido.")
    if type(raw["samples"]) is not int or not 1 <= raw["samples"] <= 10000:
        raise ValueError("Contagem de ritmo inválida.")
    for key, high in (("mean_cps", 100), ("m2", 100_000_000)):
        value = raw[key]
        if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= high:
            raise ValueError("Estatística de ritmo inválida.")
    if raw["mean_cps"] < .5:
        raise ValueError("Ritmo nominal inválido.")
    return dict(raw)


def observe_rhythm(previous: dict | None, cps: float) -> dict:
    if type(cps) not in (int, float) or not math.isfinite(cps) or not .5 <= cps <= 100:
        raise ValueError("Ritmo observado inválido.")
    if not previous:
        return {"mean_cps": cps, "m2": 0., "samples": 1}
    previous = validate_rhythm(previous)
    if previous["samples"] >= 10000:
        return previous
    count = previous["samples"] + 1
    delta = cps - previous["mean_cps"]
    mean = previous["mean_cps"] + delta / count
    return validate_rhythm({"mean_cps": mean, "m2": previous["m2"] + delta * (cps - mean), "samples": count})


def rhythm_support(person: dict, observed: float | None) -> float:
    stats = person.get("speech_rhythm")
    if not stats or observed is None or not math.isfinite(observed) or observed <= 0:
        return 0.
    stats = validate_rhythm(stats)
    if stats["samples"] < 3:
        return 0.
    deviation = math.sqrt(stats["m2"] / (stats["samples"] - 1))
    tolerance = max(3., stats["mean_cps"] * .35, deviation)
    return math.exp(-.5 * ((observed - stats["mean_cps"]) / tolerance) ** 2)
