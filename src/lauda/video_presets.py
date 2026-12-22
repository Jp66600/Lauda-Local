"""Presets reutilizáveis e importação de modelos/templates para legendas em vídeo."""

from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import Any

from . import json_store, profile
from .video_subtitle import DEFAULT_VIDEO_STYLE, normalize_video_style

PRESETS_VERSION = 1

BUILTIN_VIDEO_PRESETS: tuple[dict[str, Any], ...] = (
    {
        "id": "builtin_padrao",
        "name": "Padrão Lauda (Fundo escuro)",
        "builtin": True,
        "style": dict(DEFAULT_VIDEO_STYLE),
    },
    {
        "id": "builtin_alto_contraste",
        "name": "Alto contraste (Amarelo)",
        "builtin": True,
        "style": normalize_video_style({
            **DEFAULT_VIDEO_STYLE,
            "text_color": "#FFE600",
            "outline_color": "#000000",
            "outline_width": 4.0,
            "bg_color": "#000000",
            "bg_opacity": 80,
            "bold": True,
        }),
    },
    {
        "id": "builtin_limpo",
        "name": "Limpo sem caixa de fundo",
        "builtin": True,
        "style": normalize_video_style({
            **DEFAULT_VIDEO_STYLE,
            "outline_width": 4.0,
            "shadow_depth": 2.0,
            "bg_opacity": 0,
            "box_padding": 0.0,
        }),
    },
)


def presets_path(path: Path | None = None) -> Path:
    return path or (profile.DATA_DIR / "video_presets.json")


def _default_store() -> dict[str, Any]:
    return {"version": PRESETS_VERSION, "presets": []}


def _validate_store(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict) or raw.get("version") != PRESETS_VERSION or not isinstance(raw.get("presets"), list):
        raise ValueError("Arquivo de presets de vídeo inválido.")
    clean_presets: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for item in raw["presets"]:
        if not isinstance(item, dict):
            raise ValueError("Preset de vídeo inválido.")
        pid = item.get("id")
        name = item.get("name")
        if type(pid) is not str or not pid.strip() or type(name) is not str or not name.strip():
            raise ValueError("Preset de vídeo precisa de id e nome.")
        if pid in seen_ids:
            continue
        seen_ids.add(pid)
        clean_presets.append({
            "id": pid.strip(),
            "name": name.strip()[:80],
            "builtin": False,
            "style": normalize_video_style(item.get("style")),
        })
    return {"version": PRESETS_VERSION, "presets": clean_presets}


def load_presets(path: Path | None = None) -> dict[str, Any]:
    target = presets_path(path)
    with json_store.locked(target):
        raw = json_store._read(target, _default_store())
        store = _validate_store(raw)
    return {
        "version": PRESETS_VERSION,
        "presets": [*BUILTIN_VIDEO_PRESETS, *store["presets"]],
    }


def save_preset(name: str, style: dict[str, Any], *, preset_id: str | None = None, path: Path | None = None) -> dict[str, Any]:
    if type(name) is not str or not name.strip():
        raise ValueError("Informe um nome para salvar o preset.")
    cleaned_name = name.strip()[:80]
    clean_style = normalize_video_style(style)
    target = presets_path(path)
    with json_store.locked(target):
        raw = json_store._read(target, _default_store())
        store = _validate_store(raw)
        pid = (preset_id or "").strip() or f"vp_{uuid.uuid4().hex[:10]}"
        if any(b["id"] == pid for b in BUILTIN_VIDEO_PRESETS):
            pid = f"vp_{uuid.uuid4().hex[:10]}"
        updated = [p for p in store["presets"] if p["id"] != pid and p["name"].lower() != cleaned_name.lower()]
        updated.append({
            "id": pid,
            "name": cleaned_name,
            "builtin": False,
            "style": clean_style,
        })
        next_store = {"version": PRESETS_VERSION, "presets": updated}
        json_store._atomic(target, next_store)
    return {"version": PRESETS_VERSION, "presets": [*BUILTIN_VIDEO_PRESETS, *updated], "saved_id": pid}


def delete_preset(preset_id: str, *, path: Path | None = None) -> dict[str, Any]:
    if type(preset_id) is not str or not preset_id.strip():
        raise ValueError("ID de preset inválido.")
    pid = preset_id.strip()
    if any(b["id"] == pid for b in BUILTIN_VIDEO_PRESETS):
        raise ValueError("Presets padrão do aplicativo não podem ser excluídos.")
    target = presets_path(path)
    with json_store.locked(target):
        raw = json_store._read(target, _default_store())
        store = _validate_store(raw)
        next_list = [p for p in store["presets"] if p["id"] != pid]
        if len(next_list) == len(store["presets"]):
            raise ValueError("Preset não encontrado.")
        json_store._atomic(target, {"version": PRESETS_VERSION, "presets": next_list})
    return {"version": PRESETS_VERSION, "presets": [*BUILTIN_VIDEO_PRESETS, *next_list]}


def _ass_color_to_hex_and_opacity(raw: str) -> tuple[str | None, int | None]:
    m = re.match(r"^&H([0-9a-fA-F]{6,8})&?$", raw.strip())
    if not m:
        return None, None
    hex_part = m.group(1).zfill(8)
    aa = int(hex_part[0:2], 16)
    bb = hex_part[2:4]
    gg = hex_part[4:6]
    rr = hex_part[6:8]
    opacity = round((255 - aa) / 255.0 * 100)
    return f"#{rr}{gg}{bb}".upper(), opacity


def _parse_ass_template(text: str) -> tuple[dict[str, Any], list[str]]:
    play_res_x = 1920.0
    play_res_y = 1080.0
    for line in text.splitlines():
        s = line.strip()
        if s.lower().startswith("playresx:"):
            try:
                play_res_x = max(160.0, float(s.split(":", 1)[1].strip()))
            except ValueError:
                pass
        elif s.lower().startswith("playresy:"):
            try:
                play_res_y = max(160.0, float(s.split(":", 1)[1].strip()))
            except ValueError:
                pass

    format_cols: list[str] = []
    style_vals: list[str] = []
    in_styles = False
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("["):
            in_styles = s.lower() == "[v4+ styles]"
            continue
        if not in_styles:
            continue
        if s.lower().startswith("format:"):
            format_cols = [c.strip().lower() for c in s.split(":", 1)[1].split(",")]
        elif s.lower().startswith("style:") and format_cols:
            style_vals = [v.strip() for v in s.split(":", 1)[1].split(",", len(format_cols) - 1)]
            break

    if not format_cols or not style_vals:
        raise ValueError("Nenhum bloco [V4+ Styles] com Style: válido foi encontrado no arquivo ASS.")

    row = dict(zip(format_cols, style_vals, strict=False))
    scale = 1080.0 / min(play_res_x, play_res_y)
    imported: dict[str, Any] = {}
    ignored: list[str] = []

    if row.get("fontname"):
        imported["font_family"] = row["fontname"]
    if "fontsize" in row:
        try:
            imported["font_size"] = round(min(140.0, max(12.0, float(row["fontsize"]) * scale)), 1)
        except ValueError:
            ignored.append("Fontsize")
    if "primarycolour" in row:
        c, _op = _ass_color_to_hex_and_opacity(row["primarycolour"])
        if c:
            imported["text_color"] = c
    if "outlinecolour" in row:
        c, _op = _ass_color_to_hex_and_opacity(row["outlinecolour"])
        if c:
            imported["outline_color"] = c
    if "backcolour" in row:
        c, op = _ass_color_to_hex_and_opacity(row["backcolour"])
        if c:
            imported["shadow_color"] = c
            if row.get("borderstyle") == "3" and op is not None:
                imported["bg_color"] = c
                imported["bg_opacity"] = op
    if "bold" in row:
        imported["bold"] = row["bold"] in ("-1", "1", "true", "True")
    if "italic" in row:
        imported["italic"] = row["italic"] in ("-1", "1", "true", "True")
    if "spacing" in row:
        try:
            imported["letter_spacing"] = round(min(12.0, max(0.0, float(row["spacing"]) * scale)), 2)
        except ValueError:
            ignored.append("Spacing")
    if "outline" in row:
        try:
            imported["outline_width"] = round(min(12.0, max(0.0, float(row["outline"]) * scale)), 2)
        except ValueError:
            ignored.append("Outline")
    if "shadow" in row:
        try:
            imported["shadow_depth"] = round(min(12.0, max(0.0, float(row["shadow"]) * scale)), 2)
        except ValueError:
            ignored.append("Shadow")
    if "alignment" in row:
        try:
            an = int(row["alignment"])
            pos_map = {1: "bottom", 2: "bottom", 3: "bottom", 4: "middle", 5: "middle", 6: "middle", 7: "top", 8: "top", 9: "top"}
            align_map = {1: "left", 4: "left", 7: "left", 2: "center", 5: "center", 8: "center", 3: "right", 6: "right", 9: "right"}
            if an in pos_map:
                imported["position"] = pos_map[an]
                imported["alignment"] = align_map[an]
        except ValueError:
            ignored.append("Alignment")
    if "marginl" in row and "marginr" in row:
        try:
            mx = max(float(row["marginl"]), float(row["marginr"])) / play_res_x * 100.0
            imported["margin_x_pct"] = round(min(45.0, max(1.0, mx)), 1)
        except ValueError:
            ignored.append("MarginL/MarginR")
    if "marginv" in row:
        try:
            my = float(row["marginv"]) / play_res_y * 100.0
            imported["margin_y_pct"] = round(min(45.0, max(1.0, my)), 1)
        except ValueError:
            ignored.append("MarginV")
    for unsupported in ("scaleX", "scaleY", "angle", "strikeout", "underline"):
        if unsupported.lower() in row and row[unsupported.lower()] not in ("0", "100"):
            ignored.append(unsupported)
    return imported, ignored


def import_style_template(file_path: str | Path, current_style: dict[str, Any] | None = None) -> dict[str, Any]:
    """Importa estilo de modelo `.json` ou `.ass` e explicita campos importados e precedência."""
    path = Path(file_path).expanduser().resolve()
    if not path.is_file():
        raise ValueError(f"Arquivo de modelo não encontrado: {path}")
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    suffix = path.suffix.lower()

    imported_raw: dict[str, Any] = {}
    ignored_fields: list[str] = []
    source_format = "json"
    if suffix in (".ass", ".ssa"):
        source_format = "ass"
        imported_raw, ignored_fields = _parse_ass_template(text)
    else:
        parsed = json.loads(text)
        if not isinstance(parsed, dict):
            raise ValueError("Modelo JSON inválido: esperado objeto.")
        raw_style_obj = parsed.get("style")
        if not isinstance(raw_style_obj, dict):
            raw_style_obj = parsed.get("video_style")
        candidate: dict[str, Any] = raw_style_obj if isinstance(raw_style_obj, dict) else parsed
        for key, value in candidate.items():
            if key in DEFAULT_VIDEO_STYLE:
                imported_raw[key] = value
            else:
                ignored_fields.append(key)

    base = normalize_video_style(current_style)
    merged = normalize_video_style({**base, **imported_raw})
    imported_fields = sorted(imported_raw.keys())
    return {
        "ok": True,
        "source_path": str(path),
        "source_format": source_format,
        "imported_values": {k: merged[k] for k in imported_fields},
        "imported_fields": imported_fields,
        "ignored_fields": sorted(set(ignored_fields)),
        "merged_style": merged,
        "precedence_note": (
            "Campos presentes no modelo foram carregados; campos ausentes mantiveram os valores atuais. "
            "Qualquer ajuste feito nos controles após importar tem precedência sobre o modelo."
        ),
    }
