"""Composição, prévia e renderização de vídeo com legendas gravadas na imagem.

Garante que a prévia na interface e o render final pelo ffmpeg/libass usem as
mesmas regras de composição, medição real de glifos TrueType, área segura,
rotação/SAR e validação do arquivo final.
"""

from __future__ import annotations

import base64
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

from .cues import Cue, _timed_text_units, build_cues, resolve_density
from .errors import LaudaError
from .ffmpeg_tools import hidden_console, resolve_tools
from .ffmpeg_tools import run as run_ffmpeg
from .fonts import ResolvedFont, discover_font_families, resolve_font_family, tokenize_clusters
from .probe import probe_media
from .progress import format_clock
from .types import JobResult, ProbeResult, SegmentInfo
from .win_process import terminate_descendants

log = logging.getLogger("lauda.video_subtitle")

POSITIONS: tuple[str, ...] = ("bottom", "middle", "top")
ALIGNMENTS: tuple[str, ...] = ("left", "center", "right")
VIDEO_FORMATS: tuple[str, ...] = ("mp4", "mkv")

_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_ASS_AN = {
    ("bottom", "left"): 1,
    ("bottom", "center"): 2,
    ("bottom", "right"): 3,
    ("middle", "left"): 4,
    ("middle", "center"): 5,
    ("middle", "right"): 6,
    ("top", "left"): 7,
    ("top", "center"): 8,
    ("top", "right"): 9,
}

DEFAULT_VIDEO_STYLE: dict[str, Any] = {
    "position": "bottom",
    "alignment": "center",
    "margin_x_pct": 5.0,
    "margin_y_pct": 6.0,
    "font_family": "Segoe UI",
    "bold": False,
    "italic": False,
    "font_size": 48.0,
    "min_font_size": 24.0,
    "text_color": "#FFFFFF",
    "outline_color": "#000000",
    "outline_width": 3.0,
    "shadow_color": "#000000",
    "shadow_depth": 1.5,
    "bg_color": "#0B0F17",
    "bg_opacity": 65,
    "box_padding": 12.0,
    "line_spacing": 6.0,
    "letter_spacing": 0.0,
    "max_lines": 2,
    "show_speaker": True,
}

_STYLE_ALLOWED_KEYS = set(DEFAULT_VIDEO_STYLE)

_PROFILE_DEFS: tuple[dict[str, Any], ...] = (
    {
        "id": "auto",
        "format": "any",
        "label": "Automático (melhor compatível para o formato)",
        "description": "Seleciona H.264 compatível disponível no ffmpeg.",
        "video_codec": "libx264",
        "audio_codec": "aac",
        "crf": 20,
        "preset": "medium",
        "hardware": False,
    },
    {
        "id": "mp4_h264",
        "format": "mp4",
        "label": "MP4 — H.264 + AAC (máxima compatibilidade)",
        "description": "Reproduz em navegadores, Windows, celular e TVs (CRF 20).",
        "video_codec": "libx264",
        "audio_codec": "aac",
        "crf": 20,
        "preset": "medium",
        "hardware": False,
    },
    {
        "id": "mp4_h264_hq",
        "format": "mp4",
        "label": "MP4 — H.264 Alta qualidade (CRF 17)",
        "description": "Maior fidelidade visual com arquivo maior.",
        "video_codec": "libx264",
        "audio_codec": "aac",
        "crf": 17,
        "preset": "slow",
        "hardware": False,
    },
    {
        "id": "mp4_hevc",
        "format": "mp4",
        "label": "MP4 — H.265 / HEVC (compacto)",
        "description": "Arquivo menor mantendo boa nitidez das legendas.",
        "video_codec": "libx265",
        "audio_codec": "aac",
        "crf": 24,
        "preset": "medium",
        "hardware": False,
    },
    {
        "id": "mkv_h264",
        "format": "mkv",
        "label": "MKV — H.264 (áudio preservado sem perda quando compatível)",
        "description": "Copia a faixa de áudio original quando aceita pelo MKV.",
        "video_codec": "libx264",
        "audio_codec": "copy",
        "crf": 20,
        "preset": "medium",
        "hardware": False,
    },
    {
        "id": "mkv_hevc",
        "format": "mkv",
        "label": "MKV — H.265 / HEVC (compacto)",
        "description": "HEVC em MKV com preservação de áudio compatível.",
        "video_codec": "libx265",
        "audio_codec": "copy",
        "crf": 24,
        "preset": "medium",
        "hardware": False,
    },
)

KNOWN_VIDEO_PROFILE_IDS: tuple[str, ...] = tuple(item["id"] for item in _PROFILE_DEFS)


class VideoSubtitleError(LaudaError):
    """Erro explícito de validação, capacidade ou renderização de vídeo legendado."""


def _clean_color(value: Any, name: str) -> str:
    if type(value) is not str or not _HEX_COLOR_RE.match(value.strip()):
        raise ValueError(f"Cor inválida em {name}: use formato #RRGGBB.")
    return value.strip().upper()


def _clean_float(value: Any, name: str, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
        raise ValueError(f"Valor numérico inválido em {name}.")
    num = float(value)
    if not (low <= num <= high):
        raise ValueError(f"{name} deve estar entre {low} e {high}.")
    return round(num, 2)


def _clean_int(value: Any, name: str, low: int, high: int) -> int:
    if type(value) is not int or not (low <= value <= high):
        raise ValueError(f"{name} deve ser inteiro entre {low} e {high}.")
    return value


def normalize_video_style(raw: Any) -> dict[str, Any]:
    """Valida e normaliza um dicionário de estilo de legenda em vídeo."""
    if raw is None:
        return dict(DEFAULT_VIDEO_STYLE)
    if not isinstance(raw, dict):
        raise ValueError("Estilo de vídeo inválido: esperado objeto.")
    unknown = set(raw) - _STYLE_ALLOWED_KEYS
    if unknown:
        raise ValueError(f"Campos desconhecidos no estilo de vídeo: {', '.join(sorted(unknown))}.")
    merged = {**DEFAULT_VIDEO_STYLE, **raw}
    pos = merged["position"]
    align = merged["alignment"]
    if pos not in POSITIONS:
        raise ValueError(f"Posição vertical inválida: {pos!r}.")
    if align not in ALIGNMENTS:
        raise ValueError(f"Alinhamento horizontal inválido: {align!r}.")
    font_family = merged["font_family"]
    if type(font_family) is not str or not font_family.strip() or len(font_family) > 128 or "\0" in font_family or "\n" in font_family or "\r" in font_family:
        raise ValueError("Família de fonte inválida.")
    for flag in ("bold", "italic", "show_speaker"):
        if type(merged[flag]) is not bool:
            raise ValueError(f"Booleano inválido no estilo de vídeo: {flag}.")
    font_size = _clean_float(merged["font_size"], "font_size", 12.0, 140.0)
    min_font_size = _clean_float(merged["min_font_size"], "min_font_size", 10.0, 120.0)
    if min_font_size > font_size:
        raise ValueError("O tamanho mínimo da fonte não pode ser maior que o tamanho principal.")
    return {
        "position": pos,
        "alignment": align,
        "margin_x_pct": _clean_float(merged["margin_x_pct"], "margin_x_pct", 1.0, 45.0),
        "margin_y_pct": _clean_float(merged["margin_y_pct"], "margin_y_pct", 1.0, 45.0),
        "font_family": font_family.strip(),
        "bold": merged["bold"],
        "italic": merged["italic"],
        "font_size": font_size,
        "min_font_size": min_font_size,
        "text_color": _clean_color(merged["text_color"], "text_color"),
        "outline_color": _clean_color(merged["outline_color"], "outline_color"),
        "outline_width": _clean_float(merged["outline_width"], "outline_width", 0.0, 12.0),
        "shadow_color": _clean_color(merged["shadow_color"], "shadow_color"),
        "shadow_depth": _clean_float(merged["shadow_depth"], "shadow_depth", 0.0, 12.0),
        "bg_color": _clean_color(merged["bg_color"], "bg_color"),
        "bg_opacity": _clean_int(merged["bg_opacity"], "bg_opacity", 0, 100),
        "box_padding": _clean_float(merged["box_padding"], "box_padding", 0.0, 32.0),
        "line_spacing": _clean_float(merged["line_spacing"], "line_spacing", 0.0, 32.0),
        "letter_spacing": _clean_float(merged["letter_spacing"], "letter_spacing", 0.0, 12.0),
        "max_lines": _clean_int(merged["max_lines"], "max_lines", 1, 6),
        "show_speaker": merged["show_speaker"],
    }


CUE_STYLE_FIELDS = {
    "text_color", "font_family", "font_size", "bold", "italic", "bg_color",
    "bg_opacity", "outline_color", "outline_width", "position", "alignment", "show_speaker",
}


def normalize_cue_style(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict) or set(raw) - CUE_STYLE_FIELDS:
        raise ValueError("Personalização de legenda inválida.")
    clean = normalize_video_style({"min_font_size": 10, **raw})
    return {key: clean[key] for key in raw}


def _parse_ratio(raw: str | None) -> float:
    if not raw or ":" not in raw:
        return 1.0
    left, _, right = raw.partition(":")
    try:
        num, den = float(left), float(right)
        if num > 0 and den > 0:
            return num / den
    except ValueError:
        pass
    return 1.0


@dataclass(frozen=True)
class DisplayGeometry:
    coded_width: int
    coded_height: int
    display_width: int
    display_height: int
    rotation: int
    sar: float
    aspect_ratio: float


def display_geometry_from_probe(probe: ProbeResult) -> DisplayGeometry:
    """Calcula resolução exibida real considerando rotação e proporção de pixel (SAR)."""
    real_videos = [v for v in probe.video if v.nb_frames is None or v.nb_frames > 1]
    if not real_videos:
        raise VideoSubtitleError(
            "O arquivo de entrada não contém faixa de vídeo (somente áudio); não é possível gravar vídeo legendado."
        )
    stream = real_videos[0]
    w = stream.width or stream.coded_width or 0
    h = stream.height or stream.coded_height or 0
    if w <= 0 or h <= 0:
        raise VideoSubtitleError("Não foi possível determinar a resolução do vídeo de entrada.")
    rotation = (stream.rotation or 0) % 360
    if rotation in (90, 270):
        w, h = h, w
    sar = _parse_ratio(stream.sample_aspect_ratio)
    display_w = max(2, round(w * sar))
    display_h = h
    return DisplayGeometry(
        coded_width=w,
        coded_height=h,
        display_width=display_w,
        display_height=display_h,
        rotation=rotation,
        sar=round(sar, 4),
        aspect_ratio=round(display_w / display_h, 4),
    )


@dataclass
class ComposedCue:
    start: float
    end: float
    text: str
    speaker: str | None
    lines: list[str]
    line_widths: list[float]
    font_size_px: float
    line_positions: list[tuple[float, float]]
    box_rect: tuple[float, float, float, float]
    max_glyph_right: float
    min_glyph_left: float
    min_glyph_top: float
    max_glyph_bottom: float


@dataclass
class CompositionResult:
    fits: bool
    reason: str
    geometry: DisplayGeometry
    safe_rect: tuple[float, float, float, float]
    requested_font_family: str
    resolved_font_family: str
    font_substituted: bool
    font_path: Path
    symbol_path: Path | None
    requested_font_size_px: float
    min_legible_font_size_px: float
    effective_font_size_px: float
    outline_px: float
    shadow_px: float
    pad_x_px: float
    pad_y_px: float
    line_gap_px: float
    letter_spacing_px: float
    cues: list[ComposedCue] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    style: dict[str, Any] = field(default_factory=dict)


def _wrap_measured_lines(
    font: ResolvedFont,
    text: str,
    font_size_px: float,
    max_width: float,
    spacing_px: float,
) -> tuple[list[str], bool]:
    """Quebra em linhas usando larguras reais de glifos.

    Retorna `(linhas, cabeu_ao_menos_um_glifo)`. Palavras/URLs sem espaços são
    quebradas entre clusters Unicode; jamais descarta caracteres.
    """
    if max_width <= 0:
        return [], False
    lines: list[str] = []
    for paragraph in text.split("\n"):
        if not paragraph:
            lines.append("")
            continue
        words = paragraph.split(" ")
        current = ""
        for word in words:
            candidate = word if not current else f"{current} {word}"
            if font.measure_text(candidate, font_size_px, spacing_px) <= max_width:
                current = candidate
                continue
            if current:
                lines.append(current)
                current = ""
            if font.measure_text(word, font_size_px, spacing_px) <= max_width:
                current = word
                continue
            piece = ""
            for cluster in tokenize_clusters(word):
                if font.measure_text(cluster, font_size_px, spacing_px) > max_width:
                    return [], False
                test_piece = piece + cluster
                if piece and font.measure_text(test_piece, font_size_px, spacing_px) > max_width:
                    lines.append(piece)
                    piece = cluster
                else:
                    piece = test_piece
            current = piece
        lines.append(current)
    return lines, True


def _split_cue_units(cue: Cue) -> list[tuple[float, float, str]]:
    """Extrai unidades temporizadas (palavra/token) mantendo o texto exato."""
    timed = _timed_text_units(cue)
    if timed:
        return [(u.start, u.end, u.text) for u in timed]
    tokens = cue.text.split()
    if len(tokens) <= 1 or cue.duration <= 0:
        return [(cue.start, cue.end, cue.text.strip())]
    total_chars = sum(len(tok) for tok in tokens) or 1
    out: list[tuple[float, float, str]] = []
    cur_start = cue.start
    consumed = 0
    for idx, tok in enumerate(tokens):
        consumed += len(tok)
        cur_end = cue.end if idx == len(tokens) - 1 else cue.start + cue.duration * (consumed / total_chars)
        if cur_end <= cur_start:
            cur_end = min(cue.end, cur_start + 0.04)
        out.append((cur_start, cur_end, tok))
        cur_start = cur_end
    return out


def _split_oversize_unit(
    font: ResolvedFont,
    prefix: str,
    unit_text: str,
    start: float,
    end: float,
    font_size_px: float,
    max_width: float,
    spacing_px: float,
    max_lines: int,
) -> list[tuple[float, float, str]] | None:
    """Divide uma palavra/URL gigantesca em pedaços que cabem em `max_lines`."""
    clusters = tokenize_clusters(unit_text)
    if not clusters:
        return [(start, end, "")]
    # Garante que prefixo + ao menos 1 cluster caiba em `max_lines`.
    test_lines, ok = _wrap_measured_lines(font, prefix + clusters[0], font_size_px, max_width, spacing_px)
    if not ok or len(test_lines) > max_lines:
        return None
    parts: list[str] = []
    cur = ""
    for cluster in clusters:
        candidate = cur + cluster
        lines, ok = _wrap_measured_lines(font, prefix + candidate, font_size_px, max_width, spacing_px)
        if ok and len(lines) <= max_lines:
            cur = candidate
        else:
            if not cur:
                return None
            parts.append(cur)
            lines2, ok2 = _wrap_measured_lines(font, prefix + cluster, font_size_px, max_width, spacing_px)
            if not ok2 or len(lines2) > max_lines:
                return None
            cur = cluster
    if cur:
        parts.append(cur)
    total = sum(len(p) for p in parts) or 1
    dur = max(0.05, end - start)
    out: list[tuple[float, float, str]] = []
    t0 = start
    acc = 0
    for i, part in enumerate(parts):
        acc += len(part)
        t1 = end if i == len(parts) - 1 else start + dur * (acc / total)
        out.append((t0, max(t0 + 0.02, t1), part))
        t0 = out[-1][1]
    return out


def _partition_cue_into_subcues(
    font: ResolvedFont,
    cue: Cue,
    *,
    show_speaker: bool,
    font_size_px: float,
    max_width: float,
    spacing_px: float,
    max_lines: int,
) -> list[tuple[Cue, list[str]]] | None:
    """Reparte uma legenda longa em sub-cues sincronizados sem perder texto nem falante."""
    prefix = f"[{cue.speaker}] " if show_speaker and cue.speaker else ""
    body = cue.text.strip()
    if not body:
        return []
    full_lines, ok = _wrap_measured_lines(font, prefix + body, font_size_px, max_width, spacing_px)
    if ok and len(full_lines) <= max_lines:
        return [(Cue(start=cue.start, end=cue.end, text=body, speaker=cue.speaker), full_lines)]

    raw_units = _split_cue_units(cue)
    units: list[tuple[float, float, str]] = []
    for u_start, u_end, u_text in raw_units:
        test_lines, u_ok = _wrap_measured_lines(font, prefix + u_text, font_size_px, max_width, spacing_px)
        if u_ok and len(test_lines) <= max_lines:
            units.append((u_start, u_end, u_text))
        else:
            split_big = _split_oversize_unit(
                font, prefix, u_text, u_start, u_end, font_size_px, max_width, spacing_px, max_lines
            )
            if not split_big:
                return None
            units.extend(split_big)

    groups: list[tuple[float, float, str, list[str]]] = []
    cur_tokens: list[str] = []
    cur_start = units[0][0]
    cur_end = units[0][1]
    cur_lines: list[str] = []
    for u_start, u_end, u_text in units:
        candidate_body = " ".join([*cur_tokens, u_text]) if cur_tokens else u_text
        cand_lines, c_ok = _wrap_measured_lines(font, prefix + candidate_body, font_size_px, max_width, spacing_px)
        if c_ok and len(cand_lines) <= max_lines:
            if not cur_tokens:
                cur_start = u_start
            cur_tokens.append(u_text)
            cur_end = u_end
            cur_lines = cand_lines
        else:
            if not cur_tokens:
                return None
            groups.append((cur_start, cur_end, " ".join(cur_tokens), cur_lines))
            solo_lines, s_ok = _wrap_measured_lines(font, prefix + u_text, font_size_px, max_width, spacing_px)
            if not s_ok or len(solo_lines) > max_lines:
                return None
            cur_tokens = [u_text]
            cur_start = u_start
            cur_end = u_end
            cur_lines = solo_lines
    if cur_tokens:
        groups.append((cur_start, cur_end, " ".join(cur_tokens), cur_lines))

    # Garante duração mínima positiva e monotonicidade estrita dentro de [cue.start, cue.end].
    out: list[tuple[Cue, list[str]]] = []
    prev_end = cue.start
    for i, (g_start, g_end, g_text, g_lines) in enumerate(groups):
        s = max(prev_end, g_start)
        e = cue.end if i == len(groups) - 1 else max(s + 0.04, min(cue.end, g_end))
        if e <= s:
            e = s + 0.04
        out.append((Cue(start=s, end=e, text=g_text, speaker=cue.speaker), g_lines))
        prev_end = e
    return out


def compose_video_subtitles(
    segments: list[SegmentInfo],
    geometry: DisplayGeometry,
    raw_style: dict[str, Any] | None = None,
    *,
    density: str | None = None,
) -> CompositionResult:
    """Calcula a composição completa dentro da área segura, sem vazar nenhum glifo."""
    style = normalize_video_style(raw_style)
    font = resolve_font_family(
        style["font_family"], bold=style["bold"], italic=style["italic"]
    )
    warnings: list[str] = []
    if font.substituted:
        warnings.append(
            f"Fonte '{font.requested_family}' não está disponível; usando substituta '{font.resolved_family}'."
        )

    dw, dh = geometry.display_width, geometry.display_height
    safe_left = round(dw * style["margin_x_pct"] / 100.0, 2)
    safe_right = round(dw - safe_left, 2)
    safe_top = round(dh * style["margin_y_pct"] / 100.0, 2)
    safe_bottom = round(dh - safe_top, 2)
    safe_w = safe_right - safe_left
    safe_h = safe_bottom - safe_top
    safe_rect = (safe_left, safe_top, safe_right, safe_bottom)

    short_side = min(dw, dh)
    scale = max(0.30, short_side / 1080.0)
    req_px = max(10.0, round(style["font_size"] * scale, 2))
    min_px = max(10.0, round(min(style["font_size"], style["min_font_size"]) * scale, 2))

    outline_px = round(style["outline_width"] * scale, 2)
    shadow_px = round(style["shadow_depth"] * scale, 2)
    pad_x = round(style["box_padding"] * scale, 2) if style["bg_opacity"] > 0 else 0.0
    pad_y = round(style["box_padding"] * 0.75 * scale, 2) if style["bg_opacity"] > 0 else 0.0
    line_gap_px = round(style["line_spacing"] * scale, 2)
    letter_spacing_px = round(style["letter_spacing"] * scale, 2)

    guard = 2.0
    chrome_left = max(pad_x, outline_px) + guard
    chrome_right = max(pad_x, outline_px + shadow_px) + guard
    chrome_top = max(pad_y, outline_px) + guard
    chrome_bottom = max(pad_y, outline_px + shadow_px) + guard
    avail_w = safe_w - chrome_left - chrome_right
    avail_h = safe_h - chrome_top - chrome_bottom

    def fail(reason: str, eff_px: float = req_px) -> CompositionResult:
        return CompositionResult(
            fits=False,
            reason=reason,
            geometry=geometry,
            safe_rect=safe_rect,
            requested_font_family=font.requested_family,
            resolved_font_family=font.resolved_family,
            font_substituted=font.substituted,
            font_path=font.font_path,
            symbol_path=font.symbol_path,
            requested_font_size_px=req_px,
            min_legible_font_size_px=min_px,
            effective_font_size_px=eff_px,
            outline_px=outline_px,
            shadow_px=shadow_px,
            pad_x_px=pad_x,
            pad_y_px=pad_y,
            line_gap_px=line_gap_px,
            letter_spacing_px=letter_spacing_px,
            cues=[],
            warnings=warnings,
            style=style,
        )

    if avail_w < 12.0 or avail_h < 12.0:
        return fail(
            f"Configuração impossível: área segura útil ({avail_w:.0f}×{avail_h:.0f} px) é pequena demais após margens, contorno e espaçamento. Reduza as margens ou o preenchimento."
        )

    raw_cues = build_cues(segments, resolve_density(density))
    if not raw_cues:
        return CompositionResult(
            fits=True,
            reason="",
            geometry=geometry,
            safe_rect=safe_rect,
            requested_font_family=font.requested_family,
            resolved_font_family=font.resolved_family,
            font_substituted=font.substituted,
            font_path=font.font_path,
            symbol_path=font.symbol_path,
            requested_font_size_px=req_px,
            min_legible_font_size_px=min_px,
            effective_font_size_px=req_px,
            outline_px=outline_px,
            shadow_px=shadow_px,
            pad_x_px=pad_x,
            pad_y_px=pad_y,
            line_gap_px=line_gap_px,
            letter_spacing_px=letter_spacing_px,
            cues=[],
            warnings=warnings,
            style=style,
        )

    all_text = " ".join(
        (f"[{c.speaker}] {c.text}" if style["show_speaker"] and c.speaker else c.text) for c in raw_cues
    )
    missing_chars = font.missing_codepoints(all_text)
    if missing_chars:
        sample = "".join(missing_chars[:6])
        warnings.append(
            f"Alguns caracteres ({sample}) não têm glifo em '{font.resolved_family}'; serão exibidos com substituto."
        )

    composed: list[ComposedCue] = []
    min_used_px = req_px
    any_split = False

    # Degraus de redução respeitando estritamente o mínimo de legibilidade `min_px`.
    candidates = [req_px]
    cur = req_px * 0.92
    while cur > min_px + 0.5:
        candidates.append(round(cur, 2))
        cur *= 0.90
    if min_px < req_px:
        candidates.append(min_px)

    for cue in raw_cues:
        placed: list[tuple[Cue, list[str]]] | None = None
        chosen_px = req_px
        for cand_px in candidates:
            max_v_lines = int((avail_h + line_gap_px) // (cand_px + line_gap_px))
            if max_v_lines < 1:
                continue
            eff_max_lines = min(style["max_lines"], max_v_lines)
            attempt = _partition_cue_into_subcues(
                font,
                cue,
                show_speaker=style["show_speaker"],
                font_size_px=cand_px,
                max_width=avail_w,
                spacing_px=letter_spacing_px,
                max_lines=eff_max_lines,
            )
            if attempt is not None:
                placed = attempt
                chosen_px = cand_px
                break

        if placed is None:
            return fail(
                f"Configuração impossível: mesmo no tamanho mínimo legível ({min_px:.1f} px), o texto ou nome de falante não cabe na área segura ({safe_w:.0f}×{safe_h:.0f} px) com até {style['max_lines']} linha(s). Reduza as margens, o tamanho mínimo ou aumente o número de linhas.",
                eff_px=min_px,
            )

        if len(placed) > 1:
            any_split = True
        min_used_px = min(min_used_px, chosen_px)

        for sub_cue, lines in placed:
            widths = [
                round(font.measure_text(line, chosen_px, letter_spacing_px), 2)
                for line in lines
            ]
            max_line_w = max(widths) if widths else 0.0
            n_lines = len(lines)
            block_text_h = n_lines * chosen_px + max(0, n_lines - 1) * line_gap_px

            box_w = min(safe_w, round(max_line_w + chrome_left + chrome_right, 2))
            box_h = min(safe_h, round(block_text_h + chrome_top + chrome_bottom, 2))

            align = style["alignment"]
            pos = style["position"]
            if align == "left":
                box_x = safe_left
                anchor_x = safe_left + chrome_left
            elif align == "right":
                box_x = round(safe_right - box_w, 2)
                anchor_x = safe_right - chrome_right
            else:
                box_x = round((safe_left + safe_right - box_w) / 2.0, 2)
                anchor_x = round((safe_left + safe_right) / 2.0, 2)

            if pos == "top":
                box_y = safe_top
            elif pos == "middle":
                box_y = round((safe_top + safe_bottom - box_h) / 2.0, 2)
            else:
                box_y = round(safe_bottom - box_h, 2)

            text_top_y = round(box_y + chrome_top, 2)
            line_positions = [
                (anchor_x, round(text_top_y + i * (chosen_px + line_gap_px), 2))
                for i in range(n_lines)
            ]

            if align == "left":
                glyph_left = anchor_x - outline_px
                glyph_right = anchor_x + max_line_w + outline_px + shadow_px
            elif align == "right":
                glyph_left = anchor_x - max_line_w - outline_px
                glyph_right = anchor_x + outline_px + shadow_px
            else:
                glyph_left = anchor_x - (max_line_w / 2.0) - outline_px
                glyph_right = anchor_x + (max_line_w / 2.0) + outline_px + shadow_px
            glyph_top = text_top_y - outline_px
            glyph_bottom = text_top_y + block_text_h + outline_px + shadow_px

            if (
                box_x < safe_left - 0.5
                or box_x + box_w > safe_right + 0.5
                or box_y < safe_top - 0.5
                or box_y + box_h > safe_bottom + 0.5
                or glyph_left < safe_left - 0.5
                or glyph_right > safe_right + 0.5
                or glyph_top < safe_top - 0.5
                or glyph_bottom > safe_bottom + 0.5
            ):
                return fail(
                    "Configuração impossível: os limites com contorno/sombra ultrapassam a área segura.",
                    eff_px=chosen_px,
                )

            composed.append(
                ComposedCue(
                    start=sub_cue.start,
                    end=sub_cue.end,
                    text=sub_cue.text,
                    speaker=sub_cue.speaker,
                    lines=lines,
                    line_widths=widths,
                    font_size_px=chosen_px,
                    line_positions=line_positions,
                    box_rect=(box_x, box_y, box_w, box_h),
                    max_glyph_right=round(glyph_right, 2),
                    min_glyph_left=round(glyph_left, 2),
                    min_glyph_top=round(glyph_top, 2),
                    max_glyph_bottom=round(glyph_bottom, 2),
                )
            )

    if any_split:
        warnings.append("Legendas longas foram repartidas em blocos sincronizados para respeitar a área segura.")
    if min_used_px < req_px - 0.1:
        warnings.append(
            f"Fonte reduzida automaticamente até {min_used_px:.1f} px (piso {min_px:.1f} px) para caber sem cortar."
        )

    return CompositionResult(
        fits=True,
        reason="",
        geometry=geometry,
        safe_rect=safe_rect,
        requested_font_family=font.requested_family,
        resolved_font_family=font.resolved_family,
        font_substituted=font.substituted,
        font_path=font.font_path,
        symbol_path=font.symbol_path,
        requested_font_size_px=req_px,
        min_legible_font_size_px=min_px,
        effective_font_size_px=min_used_px,
        outline_px=outline_px,
        shadow_px=shadow_px,
        pad_x_px=pad_x,
        pad_y_px=pad_y,
        line_gap_px=line_gap_px,
        letter_spacing_px=letter_spacing_px,
        cues=composed,
        warnings=warnings,
        style=style,
    )


def _ass_color(hex_rgb: str, opacity_pct: int = 100) -> str:
    rgb = hex_rgb.lstrip("#")
    r, g, b = rgb[0:2], rgb[2:4], rgb[4:6]
    alpha = round((100 - max(0, min(100, opacity_pct))) / 100.0 * 255)
    return f"&H{alpha:02X}{b}{g}{r}"


def _ass_bgr(hex_rgb: str) -> str:
    rgb = hex_rgb.lstrip("#")
    return f"&H{rgb[4:6]}{rgb[2:4]}{rgb[0:2]}&"


def _ass_alpha(opacity_pct: int) -> str:
    alpha = round((100 - max(0, min(100, opacity_pct))) / 100.0 * 255)
    return f"&H{alpha:02X}&"


def _ass_time(seconds: float) -> str:
    total_cs = max(0, round(seconds * 100))
    cs = total_cs % 100
    total_s = total_cs // 100
    s = total_s % 60
    total_m = total_s // 60
    m = total_m % 60
    h = total_m // 60
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _escape_ass_text(text: str) -> str:
    # Evita tags acidentais `{...}` ou quebras `\` no texto transcrito.
    return (
        text.replace("\\", "\u29f5")
        .replace("{", "\uff5b")
        .replace("}", "\uff5d")
    )


def render_ass_script(comp: CompositionResult, style_id: str = "") -> str:
    """Gera script ASS com camada 0 de caixa e camada 1 linha a linha exata."""
    style = comp.style
    dw, dh = comp.geometry.display_width, comp.geometry.display_height
    top_an = _ASS_AN[("top", style["alignment"])]
    bold_flag = -1 if style["bold"] else 0
    italic_flag = -1 if style["italic"] else 0
    primary = _ass_color(style["text_color"], 100)
    outline_c = _ass_color(style["outline_color"], 100)
    shadow_c = _ass_color(style["shadow_color"], 80)

    lines: list[str] = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {dw}",
        f"PlayResY: {dh}",
        "ScaledBorderAndShadow: yes",
        "WrapStyle: 2",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        (
            f"Style: Default{style_id},{comp.resolved_font_family},{comp.effective_font_size_px:.2f},"
            f"{primary},&H000000FF,{outline_c},{shadow_c},"
            f"{bold_flag},{italic_flag},0,0,100,100,{comp.letter_spacing_px:.2f},0,1,"
            f"{comp.outline_px:.2f},{comp.shadow_px:.2f},{top_an},0,0,0,1"
        ),
        (
            f"Style: Box{style_id},{comp.resolved_font_family},{comp.effective_font_size_px:.2f},"
            "&H00FFFFFF,&H000000FF,&H00000000,&H00000000,"
            "0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1"
        ),
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    bg_opacity = style["bg_opacity"]
    bg_bgr = _ass_bgr(style["bg_color"])
    bg_alpha = _ass_alpha(bg_opacity)
    for cue in comp.cues:
        t0 = _ass_time(cue.start)
        t1 = _ass_time(cue.end)
        if bg_opacity > 0:
            bx, by, bw, bh = cue.box_rect
            iw = max(1, round(bw))
            ih = max(1, round(bh))
            lines.append(
                f"Dialogue: 0,{t0},{t1},Box{style_id},,0,0,0,,"
                f"{{\\an7\\pos({bx:.2f},{by:.2f})\\1c{bg_bgr}\\1a{bg_alpha}\\p1}}"
                f"m 0 0 l {iw} 0 l {iw} {ih} l 0 {ih}{{\\p0}}"
            )
        fs_override = f"\\fs{cue.font_size_px:.2f}" if abs(cue.font_size_px - comp.effective_font_size_px) > 0.05 else ""
        for text_line, (lx, ly) in zip(cue.lines, cue.line_positions, strict=True):
            safe_txt = _escape_ass_text(text_line)
            lines.append(
                f"Dialogue: 1,{t0},{t1},Default{style_id},,0,0,0,,"
                f"{{\\an{top_an}\\pos({lx:.2f},{ly:.2f}){fs_override}}}{safe_txt}"
            )
    return "\n".join(lines) + "\n"


def compose_styled_subtitles(
    segments: list[SegmentInfo], geometry: DisplayGeometry,
    raw_style: dict[str, Any] | None, density: str | None = None,
) -> list[CompositionResult]:
    base = normalize_video_style(raw_style)
    groups: dict[tuple[tuple[str, Any], ...], list[SegmentInfo]] = {}
    for segment in segments:
        override = normalize_cue_style(segment.style_override)
        groups.setdefault(tuple(sorted(override.items())), []).append(segment)
    compositions = []
    for key, group in groups.items():
        style = {**base, **dict(key)}
        style["min_font_size"] = min(style["min_font_size"], style["font_size"])
        compositions.append(compose_video_subtitles(group, geometry, style, density=density))
    return compositions


def render_styled_ass(compositions: list[CompositionResult]) -> str:
    if not compositions:
        raise ValueError("Nenhuma composição para gravar no vídeo.")
    header = event_format = ""
    styles: list[str] = []
    events: list[str] = []
    for index, comp in enumerate(compositions):
        before, after = render_ass_script(comp, str(index)).split("[Events]\n", 1)
        lines = before.strip().splitlines()
        if index == 0:
            header = "\n".join(lines[:-2])
            event_format = after.splitlines()[0]
        styles.extend(lines[-2:])
        events.extend(after.splitlines()[1:])
    return "\n".join([header, *styles, "", "[Events]", event_format, *events, ""])


def _escape_filter_path(path: Path) -> str:
    return path.as_posix().replace("\\", "/").replace(":", r"\:").replace("'", r"\'")


def _populate_fonts_dir(target_dir: Path, font_path: Path, symbol_path: Path | None) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    for src in [font_path, *([symbol_path] if symbol_path and symbol_path != font_path else [])]:
        dst = target_dir / src.name
        if dst.exists():
            continue
        try:
            os.link(src, dst)
        except OSError:
            shutil.copy2(src, dst)


@lru_cache(maxsize=4)
def _cached_ffmpeg_capabilities(ffmpeg_bin: str, version: str | None) -> dict[str, Any]:
    filters_proc = run_ffmpeg([ffmpeg_bin, "-hide_banner", "-filters"], timeout=20)
    encoders_proc = run_ffmpeg([ffmpeg_bin, "-hide_banner", "-encoders"], timeout=20)
    filters_txt = filters_proc.stdout or ""
    encoders_txt = encoders_proc.stdout or ""
    has_ass = bool(re.search(r"(?m)^\s*[TSC.]{2,3}\s+ass\s+", filters_txt))
    has_subtitles = bool(re.search(r"(?m)^\s*[TSC.]{2,3}\s+subtitles\s+", filters_txt))

    available_encoders: set[str] = set()
    for line in encoders_txt.splitlines():
        m = re.match(r"^\s*[VASFXBD.]{6}\s+([a-zA-Z0-9_-]+)\s+", line)
        if m:
            available_encoders.add(m.group(1))

    # Encoders de hardware listados pelo ffmpeg podem falhar sem driver/GPU compatível;
    # testamos um quadro mínimo antes de oferecer como opção disponível.
    hw_candidates = (
        ("h264_amf", "mp4_h264_amf", "MP4 — H.264 Hardware AMD (AMF)"),
        ("h264_nvenc", "mp4_h264_nvenc", "MP4 — H.264 Hardware NVIDIA (NVENC)"),
        ("h264_qsv", "mp4_h264_qsv", "MP4 — H.264 Hardware Intel (QSV)"),
    )
    verified_hw: list[dict[str, Any]] = []
    for enc, prof_id, label in hw_candidates:
        if enc not in available_encoders:
            continue
        try:
            probe_enc = run_ffmpeg(
                [ffmpeg_bin, "-hide_banner", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=128x128:d=0.04", "-frames:v", "1", "-c:v", enc, "-f", "null", "-"],
                timeout=10,
            )
            ok = probe_enc.returncode == 0
        except Exception:
            ok = False
        if ok:
            verified_hw.append({
                "id": prof_id,
                "format": "mp4",
                "label": label,
                "description": f"Codificação acelerada via {enc}.",
                "video_codec": enc,
                "audio_codec": "aac",
                "crf": None,
                "preset": None,
                "hardware": True,
                "available": True,
                "reason": "Disponível e testado no ambiente.",
            })

    profiles: list[dict[str, Any]] = []
    for p in _PROFILE_DEFS:
        vcodec = p["video_codec"]
        acodec = p["audio_codec"]
        v_ok = vcodec in available_encoders
        a_ok = acodec == "copy" or acodec in available_encoders
        if p["id"] == "auto":
            v_ok = "libx264" in available_encoders or any(True for _ in verified_hw)
        reason = "Disponível no ffmpeg local." if (v_ok and a_ok) else (
            f"Encoder de vídeo '{vcodec}' ausente neste ffmpeg." if not v_ok else f"Encoder de áudio '{acodec}' ausente neste ffmpeg."
        )
        profiles.append({
            **p,
            "available": bool(v_ok and a_ok),
            "reason": reason,
        })
    profiles.extend(verified_hw)

    return {
        "ffmpeg": ffmpeg_bin,
        "version": version,
        "has_ass_filter": has_ass,
        "has_subtitles_filter": has_subtitles,
        "encoders": sorted(available_encoders),
        "profiles": profiles,
    }


def inspect_video_capabilities() -> dict[str, Any]:
    """Inspeciona filtros, encoders e fontes realmente disponíveis no runtime atual."""
    tools = resolve_tools()
    caps = dict(_cached_ffmpeg_capabilities(tools.ffmpeg, tools.version))
    fonts = discover_font_families()
    caps["fonts"] = fonts
    caps["has_fonts"] = len(fonts) > 0
    caps["ready"] = bool(caps["has_ass_filter"] and caps["has_fonts"] and any(p["available"] and p["format"] == "mp4" for p in caps["profiles"]))
    return caps


def resolve_video_profile(fmt: str, profile_id: str | None) -> dict[str, Any]:
    caps = inspect_video_capabilities()
    profiles = caps["profiles"]
    req = (profile_id or "auto").strip() or "auto"
    if req == "auto":
        preferred_id = "mp4_h264" if fmt == "mp4" else "mkv_h264"
        for p in profiles:
            if p["id"] == preferred_id and p["available"]:
                return p
        for p in profiles:
            if p["format"] == fmt and p["available"]:
                return p
        raise VideoSubtitleError(f"Nenhum perfil de vídeo disponível no ffmpeg para o formato {fmt.upper()}.")

    match = next((p for p in profiles if p["id"] == req), None)
    if match is None:
        raise VideoSubtitleError(f"Perfil de vídeo desconhecido: {req!r}.")
    if match["format"] not in ("any", fmt):
        raise VideoSubtitleError(f"O perfil '{match['label']}' não corresponde ao formato {fmt.upper()}.")
    if not match["available"]:
        raise VideoSubtitleError(f"Perfil indisponível neste ambiente: {match['reason']}")
    return match


def estimate_output_bytes(probe: ProbeResult, profile: dict[str, Any]) -> int:
    """Estima o tamanho do arquivo renderizado para avisar e verificar espaço livre."""
    duration = probe.duration or 60.0
    if probe.bit_rate and probe.bit_rate > 0:
        base_bps = float(probe.bit_rate)
    else:
        geom = display_geometry_from_probe(probe)
        pixels = geom.display_width * geom.display_height
        base_bps = max(500_000.0, pixels * 2.2)
    factor = 0.72 if "hevc" in profile["video_codec"] else (1.35 if profile.get("crf") == 17 else 1.05)
    estimated = int((base_bps * factor / 8.0) * max(1.0, duration) * 1.15)
    return max(256 * 1024, estimated)


def preview_video_subtitles(
    raw_style: dict[str, Any] | None = None,
    *,
    width: int = 1920,
    height: int = 1080,
    rotation: int = 0,
    sar: str | None = None,
    sample_text: str | None = None,
    sample_speaker: str | None = "SPEAKER_00",
    media_path: str | None = None,
    density: str = "equilibrada",
    profile_id: str = "auto",
    output_format: str = "mp4",
    render_frame: bool = False,
    frame_seconds: float | None = None,
    cue_start: float | None = None,
    cue_end: float | None = None,
) -> dict[str, Any]:
    """Calcula a prévia com as mesmas regras do render final (e PNG real do libass)."""
    style = normalize_video_style(raw_style)
    probe: ProbeResult | None = None
    media_file: Path | None = None
    audio_only = False
    if media_path:
        candidate = Path(media_path).expanduser().resolve()
        if candidate.is_file():
            probe = probe_media(candidate)
            if not probe.has_video:
                audio_only = True
            else:
                media_file = candidate

    if probe is not None and probe.has_video:
        geom = display_geometry_from_probe(probe)
    else:
        w, h = (height, width) if rotation % 360 in (90, 270) else (width, height)
        sar_val = _parse_ratio(sar)
        dw = max(2, round(w * sar_val))
        geom = DisplayGeometry(
            coded_width=w, coded_height=h, display_width=dw, display_height=h,
            rotation=rotation % 360, sar=round(sar_val, 4), aspect_ratio=round(dw / h, 4),
        )

    text = (sample_text or "Exemplo de legenda com acentuação: reunião confirmada para amanhã às 09h30.").strip()
    duration = max(4.0, (probe.duration if probe and probe.duration else 8.0))
    span = cue_end - cue_start if cue_start is not None and cue_end is not None else None
    sample_elapsed = frame_seconds - cue_start if frame_seconds is not None and cue_start is not None else None
    seg = SegmentInfo(
        id=0, start=0.0, end=span if span is not None else min(duration, 6.0),
        text=text, speaker=sample_speaker or None, subtitle_locked=span is not None,
    )
    comp = compose_video_subtitles([seg], geom, style, density=density)

    caps = inspect_video_capabilities()
    resolved_prof = None
    profile_error = None
    try:
        resolved_prof = resolve_video_profile(output_format, profile_id)
    except Exception as exc:
        profile_error = str(exc)

    est_bytes = None
    if probe is not None and probe.has_video and resolved_prof is not None:
        est_bytes = estimate_output_bytes(probe, resolved_prof)

    preview_png_b64: str | None = None
    if render_frame and comp.fits and caps["has_ass_filter"]:
        preview_png_b64 = _render_preview_png(
            comp, media_file=media_file, duration=probe.duration if probe else None,
            frame_seconds=frame_seconds, subtitle_elapsed=sample_elapsed,
        )

    return {
        "ok": comp.fits and profile_error is None,
        "fits": comp.fits,
        "error": comp.reason or profile_error or "",
        "audio_only": audio_only,
        "needs_reencode": True,
        "estimated_bytes": est_bytes,
        "geometry": {
            "display_width": geom.display_width,
            "display_height": geom.display_height,
            "coded_width": geom.coded_width,
            "coded_height": geom.coded_height,
            "rotation": geom.rotation,
            "sar": geom.sar,
        },
        "safe_rect": list(comp.safe_rect),
        "requested_font_family": comp.requested_font_family,
        "resolved_font_family": comp.resolved_font_family,
        "font_substituted": comp.font_substituted,
        "requested_font_size_px": comp.requested_font_size_px,
        "min_legible_font_size_px": comp.min_legible_font_size_px,
        "effective_font_size_px": comp.effective_font_size_px,
        "warnings": comp.warnings,
        "cues": [
            {
                "start": c.start,
                "end": c.end,
                "lines": c.lines,
                "line_widths": c.line_widths,
                "font_size_px": c.font_size_px,
                "line_positions": [list(p) for p in c.line_positions],
                "box_rect": list(c.box_rect),
            }
            for c in comp.cues
        ],
        "preview_png": preview_png_b64,
        "capabilities": caps,
        "profile": resolved_prof,
    }


def _render_preview_png(
    comp: CompositionResult,
    *,
    media_file: Path | None = None,
    duration: float | None = None,
    frame_seconds: float | None = None,
    subtitle_elapsed: float | None = None,
) -> str | None:
    tools = resolve_tools()
    ass_text = render_ass_script(comp)
    with tempfile.TemporaryDirectory(prefix="lauda-preview-") as td:
        tmp = Path(td)
        fdir = tmp / "fonts"
        _populate_fonts_dir(fdir, comp.font_path, comp.symbol_path)
        ass_path = tmp / "preview.ass"
        ass_path.write_text(ass_text, encoding="utf-8")
        out_png = tmp / "frame.png"
        prefix = f"setpts=PTS-STARTPTS+{subtitle_elapsed:.6f}/TB," if subtitle_elapsed is not None else ""
        vf = (
            f"{prefix}ass='{_escape_filter_path(ass_path)}':fontsdir='{_escape_filter_path(fdir)}',"
            "scale='min(960,iw)':-2"
        )
        if media_file is not None:
            seek = max(0.0, min(frame_seconds, (duration or frame_seconds + 1) - 0.04)) if frame_seconds is not None else max(0.0, min(1.0, (duration or 2.0) * 0.25))
            cmd = [
                tools.ffmpeg, "-hide_banner", "-nostdin", "-v", "error", "-y",
                "-ss", f"{seek:.3f}", "-i", str(media_file),
                "-frames:v", "1", "-vf", vf, str(out_png),
            ]
        else:
            dw, dh = comp.geometry.display_width, comp.geometry.display_height
            cmd = [
                tools.ffmpeg, "-hide_banner", "-nostdin", "-v", "error", "-y",
                "-f", "lavfi", "-i", f"color=c=#18202C:s={dw}x{dh}:d=0.2",
                "-frames:v", "1", "-vf", vf, str(out_png),
            ]
        proc = run_ffmpeg(cmd, timeout=20)
        if proc.returncode == 0 and out_png.is_file():
            return "data:image/png;base64," + base64.b64encode(out_png.read_bytes()).decode("ascii")
    return None


def _audio_args_for_format(probe: ProbeResult, fmt: str, audio_codec: str) -> list[str]:
    if not probe.has_audio:
        return ["-an"]
    codec = (probe.audio[0].codec or "").lower()
    if audio_codec == "copy":
        if fmt == "mp4" and codec not in ("aac", "mp3", "alac", "ac3", "eac3"):
            return ["-c:a", "aac", "-b:a", "192k"]
        return ["-c:a", "copy"]
    if fmt == "mp4" and codec == "aac":
        return ["-c:a", "copy"]
    return ["-c:a", audio_codec, "-b:a", "192k"]


def render_subtitled_video(
    source_path: Path,
    target_path: Path,
    result: JobResult,
    raw_style: dict[str, Any] | None = None,
    *,
    density: str | None = None,
    profile_id: str = "auto",
    progress: Any | None = None,
    cancel: threading.Event | None = None,
) -> Path:
    """Renderiza cópia do vídeo com legendas gravadas, preservando original e sincronismo."""
    if not source_path.is_file():
        raise VideoSubtitleError(f"Mídia original não encontrada para gerar vídeo legendado: {source_path}")
    probe = result.probe if result.probe.video else probe_media(source_path)
    geom = display_geometry_from_probe(probe)
    if not result.segments:
        raise VideoSubtitleError("Não há falas transcritas para gravar no vídeo.")

    caps = inspect_video_capabilities()
    if not caps["has_ass_filter"]:
        raise VideoSubtitleError(
            "Este ffmpeg não possui o filtro 'ass' (libass) para gravar legendas no vídeo."
        )
    fmt = target_path.suffix.lstrip(".").lower() or "mp4"
    profile = resolve_video_profile(fmt, profile_id)
    compositions = compose_styled_subtitles(result.segments, geom, raw_style, density)
    for comp in compositions:
        if not comp.fits:
            raise VideoSubtitleError(comp.reason)
        for warn in comp.warnings:
            log.info("Vídeo legendado: %s", warn)

    target_path.parent.mkdir(parents=True, exist_ok=True)
    est_bytes = estimate_output_bytes(probe, profile)
    free_bytes = shutil.disk_usage(target_path.parent).free
    if free_bytes < est_bytes:
        raise VideoSubtitleError(
            f"Espaço insuficiente no disco para gravar o vídeo legendado: "
            f"estimado {est_bytes / (1024 ** 2):.1f} MiB, disponível {free_bytes / (1024 ** 2):.1f} MiB."
        )

    tools = resolve_tools()
    tmp_out = target_path.with_name(f".{target_path.stem}.tmp.{os.getpid()}{target_path.suffix}")
    ass_text = render_styled_ass(compositions)

    with tempfile.TemporaryDirectory(prefix="lauda-video-") as td:
        work = Path(td)
        fdir = work / "fonts"
        for comp in compositions:
            _populate_fonts_dir(fdir, comp.font_path, comp.symbol_path)
        ass_path = work / "subtitles.ass"
        ass_path.write_text(ass_text, encoding="utf-8")

        vf = f"ass='{_escape_filter_path(ass_path)}':fontsdir='{_escape_filter_path(fdir)}'"
        cmd: list[str] = [
            tools.ffmpeg, "-hide_banner", "-nostdin", "-y",
            "-progress", "pipe:1", "-nostats", "-v", "error",
            "-i", str(source_path),
            "-map", "0:v:0",
            "-map", "0:a?",
            "-vf", vf,
            "-c:v", profile["video_codec"],
        ]
        if profile.get("preset"):
            cmd.extend(["-preset", str(profile["preset"])])
        if profile.get("crf") is not None:
            cmd.extend(["-crf", str(profile["crf"])])
        cmd.extend(["-pix_fmt", "yuv420p"])
        cmd.extend(_audio_args_for_format(probe, fmt, profile["audio_codec"]))
        if fmt == "mp4":
            cmd.extend(["-movflags", "+faststart"])
        cmd.extend(["-map_metadata", "0", str(tmp_out)])

        startupinfo, creationflags = hidden_console()
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            startupinfo=startupinfo,
            creationflags=creationflags,
        )
        stderr_lines: list[str] = []

        def drain_err() -> None:
            if proc.stderr is None:
                return
            for line in proc.stderr:
                stderr_lines.append(line.rstrip())
                if len(stderr_lines) > 40:
                    stderr_lines.pop(0)

        err_thread = threading.Thread(target=drain_err, daemon=True)
        err_thread.start()

        stop_watch = threading.Event()
        if cancel is not None:
            def watch_cancel() -> None:
                while not stop_watch.is_set():
                    if cancel.is_set() and proc.poll() is None:
                        terminate_descendants(proc.pid)
                        try:
                            proc.kill()
                        except OSError:
                            pass
                        return
                    stop_watch.wait(0.1)

            threading.Thread(target=watch_cancel, daemon=True).start()

        total_us = max(1.0, (probe.duration or 1.0) * 1_000_000.0)
        try:
            if proc.stdout is not None:
                for line in proc.stdout:
                    if cancel is not None and cancel.is_set():
                        terminate_descendants(proc.pid)
                        proc.kill()
                        raise VideoSubtitleError("Renderização do vídeo cancelada.")
                    key, sep, val = line.strip().partition("=")
                    if sep and key in ("out_time_us", "out_time_ms") and val.isdigit():
                        pos_s = int(val) / 1_000_000.0
                        frac = min(0.99, max(0.0, int(val) / total_us))
                        if progress is not None:
                            total_s = probe.duration or 0.0
                            msg = (
                                f"Gravando vídeo legendado ({format_clock(pos_s)} / {format_clock(total_s)})"
                                if total_s > 0
                                else f"Gravando vídeo legendado ({round(frac * 100)}%)..."
                            )
                            if hasattr(progress, "report_stage"):
                                progress.report_stage(
                                    "video",
                                    frac,
                                    msg,
                                    substage="video",
                                    indeterminate=False,
                                    audio_pos=pos_s,
                                    audio_total=total_s or None,
                                )
                            else:
                                progress("video", 0.92 + frac * 0.07, msg)
            if cancel is not None and cancel.is_set():
                terminate_descendants(proc.pid)
                proc.kill()
                raise VideoSubtitleError("Renderização do vídeo cancelada.")
            rc = proc.wait()
            stop_watch.set()
            err_thread.join(timeout=2)
            if rc != 0:
                detail = "\n".join(stderr_lines[-5:]) or f"código {rc}"
                raise VideoSubtitleError(f"Falha ao renderizar vídeo legendado: {detail}")

            out_probe = probe_media(tmp_out)
            out_geom = display_geometry_from_probe(out_probe)
            if abs(out_geom.aspect_ratio - geom.aspect_ratio) > 0.03:
                raise VideoSubtitleError(
                    f"Proporção do vídeo final divergiu ({out_geom.display_width}×{out_geom.display_height} vs {geom.display_width}×{geom.display_height})."
                )
            if probe.has_audio and not out_probe.has_audio:
                raise VideoSubtitleError("O vídeo final perdeu a faixa de áudio.")
            if probe.duration and out_probe.duration:
                tol = max(0.6, probe.duration * 0.02)
                if abs(out_probe.duration - probe.duration) > tol:
                    raise VideoSubtitleError(
                        f"Duração do vídeo final divergiu ({out_probe.duration:.2f}s vs {probe.duration:.2f}s)."
                    )
            tmp_out.replace(target_path)
            return target_path
        except Exception:
            if proc.poll() is None:
                terminate_descendants(proc.pid)
                proc.kill()
                proc.wait(timeout=5)
            tmp_out.unlink(missing_ok=True)
            raise
