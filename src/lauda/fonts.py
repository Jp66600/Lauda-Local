"""Leitura e medição de fontes TrueType (.ttf) compartilhadas entre PDF e vídeo.

Mantém uma única implementação de parser `head`/`hhea`/`OS/2`/`hmtx`/`cmap`/`name`
para medir glifos reais sem dependências externas.
"""

from __future__ import annotations

import logging
import os
import struct
import sys
from bisect import bisect_right
from collections.abc import Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

log = logging.getLogger("lauda.fonts")

_DEFAULT_FALLBACK_FAMILIES: tuple[str, ...] = (
    "Segoe UI",
    "Arial",
    "Calibri",
    "DejaVu Sans",
    "Liberation Sans",
    "Noto Sans",
    "Tahoma",
    "Verdana",
)

_SYMBOL_FONT_FILES: tuple[str, ...] = (
    "seguisym.ttf",
    "Symbola.ttf",
    "NotoSansSymbols2-Regular.ttf",
    "DejaVuSans.ttf",
)


def font_search_dirs(extra_dirs: Sequence[Path] = ()) -> list[Path]:
    """Pastas de fontes do sistema (ou override explícito via `LAUDA_FONTS_DIR`)."""
    dirs: list[Path] = [Path(d) for d in extra_dirs]
    override = os.environ.get("LAUDA_FONTS_DIR", "").strip()
    if override:
        for chunk in override.split(os.pathsep):
            if chunk.strip():
                dirs.append(Path(chunk.strip()).expanduser())
    else:
        if getattr(sys, "frozen", False):
            meipass = getattr(sys, "_MEIPASS", None)
            if meipass:
                dirs.append(Path(meipass) / "lauda" / "resources" / "fonts")
            exe_dir = Path(sys.executable).resolve().parent
            dirs.append(exe_dir / "fonts")
            dirs.append(exe_dir.parent / "fonts")
        else:
            dirs.append(Path(__file__).resolve().parent / "resources" / "fonts")

        win_dir = os.environ.get("WINDIR")
        if win_dir:
            dirs.append(Path(win_dir) / "Fonts")
        dirs.extend([
            Path("C:/Windows/Fonts"),
            Path("/usr/share/fonts/truetype/dejavu"),
            Path("/usr/share/fonts/truetype/liberation"),
            Path("/usr/share/fonts/truetype/noto"),
            Path("/usr/share/fonts"),
            Path("/Library/Fonts"),
            Path("/System/Library/Fonts"),
            Path("/System/Library/Fonts/Supplemental"),
        ])
    seen: set[Path] = set()
    unique: list[Path] = []
    for directory in dirs:
        if directory not in seen and directory.is_dir():
            seen.add(directory)
            unique.append(directory)
    return unique


def find_font_file(names: Sequence[str], search_dirs: Sequence[Path]) -> Path | None:
    for name in names:
        for directory in search_dirs:
            candidate = directory / name
            if candidate.is_file():
                return candidate
    return None


def tokenize_clusters(text: str) -> list[str]:
    """Agrupa seletores de variação (U+FE0E/U+FE0F) ao caractere base."""
    clusters: list[str] = []
    for ch in text:
        if ord(ch) in (0xFE0E, 0xFE0F) and clusters:
            clusters[-1] += ch
        elif ord(ch) < 32 and ch != "\t":
            continue
        elif ch == "\t":
            clusters.append(" ")
        else:
            clusters.append(ch)
    return clusters


def _decode_name_string(raw: bytes, platform_id: int, encoding_id: int) -> str | None:
    try:
        if platform_id == 3 or platform_id == 0:
            return raw.decode("utf-16-be").strip("\x00").strip()
        if platform_id == 1 and encoding_id == 0:
            return raw.decode("mac_roman", errors="replace").strip("\x00").strip()
    except Exception:
        return None
    return None


def _parse_name_table(raw: bytes, offset: int, length: int) -> tuple[str, str]:
    if offset + 6 > len(raw) or length < 6:
        return "", ""
    count, string_offset = struct.unpack(">HH", raw[offset + 2 : offset + 6])
    storage_base = offset + string_offset
    candidates: dict[tuple[int, int], str] = {}
    for i in range(count):
        rec = offset + 6 + i * 12
        if rec + 12 > len(raw):
            break
        pid, eid, _lid, nid, str_len, str_off = struct.unpack(">HHHHHH", raw[rec : rec + 12])
        if nid not in (1, 2, 16, 17):
            continue
        start = storage_base + str_off
        end = start + str_len
        if end > len(raw):
            continue
        text = _decode_name_string(raw[start:end], pid, eid)
        if text:
            # Prefere Windows Unicode (pid=3, eid=1/10) em relação a MacRoman (pid=1).
            priority = 2 if pid == 3 else 1 if pid == 0 else 0
            prev_key = (nid, priority)
            if prev_key not in candidates:
                candidates[prev_key] = text

    def pick(nid: int) -> str:
        for prio in (2, 1, 0):
            if (nid, prio) in candidates:
                return candidates[(nid, prio)]
        return ""

    family = pick(16) or pick(1)
    subfamily = pick(17) or pick(2)
    return family, subfamily


@dataclass
class TTFontData:
    """Metadados e métricas reais de um arquivo TrueType (.ttf)."""

    name: str
    raw: bytes
    units_per_em: int
    bbox: tuple[int, int, int, int]
    ascent: int
    descent: int
    h_widths: list[int]
    bmp_map: dict[int, int]
    ext_starts: list[int]
    ext_ranges: list[tuple[int, int, int]]
    raw_advances: list[int] = field(default_factory=list)
    libass_span: int = 1000
    family: str = ""
    subfamily: str = ""
    is_bold: bool = False
    is_italic: bool = False
    used_gids: dict[int, str] = field(default_factory=dict)

    @classmethod
    def from_path(cls, path: Path, name: str | None = None) -> TTFontData:
        raw = path.read_bytes()
        if len(raw) < 12:
            raise ValueError(f"Arquivo TTF inválido: {path}")
        sfnt = raw[:4]
        if sfnt not in (b"\x00\x01\x00\x00", b"true"):
            raise ValueError(f"Fonte não é TrueType simples: {path}")
        num_tables = struct.unpack(">H", raw[4:6])[0]
        tables: dict[bytes, tuple[int, int]] = {}
        for i in range(num_tables):
            rec_off = 12 + i * 16
            if rec_off + 16 > len(raw):
                break
            tag, _chk, offset, length = struct.unpack(">4sIII", raw[rec_off : rec_off + 16])
            tables[tag] = (offset, length)

        for req in (b"head", b"hhea", b"maxp", b"hmtx", b"cmap"):
            if req not in tables:
                raise ValueError(f"Tabela {req.decode()} ausente em {path}")

        head_off = tables[b"head"][0]
        units_per_em = struct.unpack(">H", raw[head_off + 18 : head_off + 20])[0] or 1000
        xmin, ymin, xmax, ymax = struct.unpack(">hhhh", raw[head_off + 36 : head_off + 44])
        mac_style = struct.unpack(">H", raw[head_off + 44 : head_off + 46])[0]
        scale = 1000.0 / units_per_em
        bbox = (round(xmin * scale), round(ymin * scale), round(xmax * scale), round(ymax * scale))

        hhea_off = tables[b"hhea"][0]
        ascent_raw, descent_raw = struct.unpack(">hh", raw[hhea_off + 4 : hhea_off + 8])
        num_hmetrics = struct.unpack(">H", raw[hhea_off + 34 : hhea_off + 36])[0]

        win_span = 0
        fs_selection = 0
        if b"OS/2" in tables:
            os2_off, os2_len = tables[b"OS/2"]
            if os2_len >= 78 and os2_off + 78 <= len(raw):
                fs_selection = struct.unpack(">H", raw[os2_off + 62 : os2_off + 64])[0]
                win_asc, win_desc = struct.unpack(">HH", raw[os2_off + 74 : os2_off + 78])
                win_span = win_asc + win_desc

        libass_span = win_span if win_span > 0 else max(1, ascent_raw - descent_raw)

        maxp_off = tables[b"maxp"][0]
        num_glyphs = struct.unpack(">H", raw[maxp_off + 4 : maxp_off + 6])[0]

        hmtx_off = tables[b"hmtx"][0]
        h_widths: list[int] = []
        raw_advances: list[int] = []
        last_w = 500
        last_raw = units_per_em // 2
        for g in range(min(num_hmetrics, num_glyphs)):
            adv = struct.unpack(">H", raw[hmtx_off + g * 4 : hmtx_off + g * 4 + 2])[0]
            last_raw = adv
            last_w = round(adv * scale)
            raw_advances.append(last_raw)
            h_widths.append(last_w)
        while len(h_widths) < num_glyphs:
            raw_advances.append(last_raw)
            h_widths.append(last_w)

        cmap_off = tables[b"cmap"][0]
        num_subtables = struct.unpack(">H", raw[cmap_off + 2 : cmap_off + 4])[0]
        subtables: dict[tuple[int, int], int] = {}
        for i in range(num_subtables):
            rec = cmap_off + 4 + i * 8
            pid, eid, sub_rel = struct.unpack(">HHI", raw[rec : rec + 8])
            subtables[(pid, eid)] = cmap_off + sub_rel

        bmp_map: dict[int, int] = {}
        ext_ranges: list[tuple[int, int, int]] = []
        for key in ((3, 10), (0, 4), (3, 1), (0, 3), (0, 1)):
            if key not in subtables:
                continue
            sub = subtables[key]
            fmt = struct.unpack(">H", raw[sub : sub + 2])[0]
            if fmt == 12 and not ext_ranges:
                num_groups = struct.unpack(">I", raw[sub + 12 : sub + 16])[0]
                for g in range(num_groups):
                    g_off = sub + 16 + g * 12
                    start_c, end_c, start_g = struct.unpack(">III", raw[g_off : g_off + 12])
                    if end_c <= 0xFFFF:
                        for cp in range(start_c, end_c + 1):
                            bmp_map[cp] = start_g + (cp - start_c)
                    else:
                        if start_c <= 0xFFFF:
                            for cp in range(start_c, 0x10000):
                                bmp_map[cp] = start_g + (cp - start_c)
                            ext_ranges.append((0x10000, end_c, start_g + (0x10000 - start_c)))
                        else:
                            ext_ranges.append((start_c, end_c, start_g))
                break
            if fmt == 4 and not bmp_map:
                seg_count_x2 = struct.unpack(">H", raw[sub + 6 : sub + 8])[0]
                seg_count = seg_count_x2 // 2
                end_off = sub + 14
                start_off = end_off + seg_count_x2 + 2
                delta_off = start_off + seg_count_x2
                range_off = delta_off + seg_count_x2
                for s in range(seg_count):
                    end_c = struct.unpack(">H", raw[end_off + s * 2 : end_off + s * 2 + 2])[0]
                    start_c = struct.unpack(">H", raw[start_off + s * 2 : start_off + s * 2 + 2])[0]
                    id_delta = struct.unpack(">h", raw[delta_off + s * 2 : delta_off + s * 2 + 2])[0]
                    id_range = struct.unpack(">H", raw[range_off + s * 2 : range_off + s * 2 + 2])[0]
                    if start_c == 0xFFFF and end_c == 0xFFFF:
                        continue
                    for cp in range(start_c, end_c + 1):
                        if id_range == 0:
                            gid = (cp + id_delta) & 0xFFFF
                        else:
                            addr = range_off + s * 2 + id_range + 2 * (cp - start_c)
                            if addr + 2 > len(raw):
                                continue
                            val = struct.unpack(">H", raw[addr : addr + 2])[0]
                            gid = (val + id_delta) & 0xFFFF if val != 0 else 0
                        if gid != 0:
                            bmp_map[cp] = gid

        family, subfamily = ("", "")
        if b"name" in tables:
            family, subfamily = _parse_name_table(raw, *tables[b"name"])
        if not family:
            family = path.stem

        is_bold = bool((fs_selection & 0x20) or (mac_style & 0x01) or ("bold" in subfamily.lower()))
        is_italic = bool((fs_selection & 0x01) or (mac_style & 0x02) or ("italic" in subfamily.lower()) or ("oblique" in subfamily.lower()))

        ext_ranges.sort(key=lambda item: item[0])
        ext_starts = [item[0] for item in ext_ranges]
        return cls(
            name=name or family,
            raw=raw,
            units_per_em=units_per_em,
            bbox=bbox,
            ascent=round(ascent_raw * scale),
            descent=round(descent_raw * scale),
            h_widths=h_widths,
            bmp_map=bmp_map,
            ext_starts=ext_starts,
            ext_ranges=ext_ranges,
            raw_advances=raw_advances,
            libass_span=libass_span,
            family=family,
            subfamily=subfamily,
            is_bold=is_bold,
            is_italic=is_italic,
        )

    def glyph_id(self, codepoint: int) -> int | None:
        if codepoint <= 0xFFFF:
            return self.bmp_map.get(codepoint)
        if not self.ext_ranges:
            return None
        idx = bisect_right(self.ext_starts, codepoint) - 1
        if idx >= 0:
            start_c, end_c, start_g = self.ext_ranges[idx]
            if start_c <= codepoint <= end_c:
                return start_g + (codepoint - start_c)
        return None

    def glyph_width(self, gid: int) -> int:
        if 0 <= gid < len(self.h_widths):
            return self.h_widths[gid]
        return 500

    def glyph_raw_advance(self, gid: int) -> int:
        if 0 <= gid < len(self.raw_advances):
            return self.raw_advances[gid]
        return self.units_per_em // 2


@dataclass(frozen=True)
class FontFaceMeta:
    family: str
    subfamily: str
    bold: bool
    italic: bool
    path: Path


@dataclass
class ResolvedFont:
    requested_family: str
    resolved_family: str
    substituted: bool
    font_path: Path
    metrics: TTFontData
    symbol_path: Path | None = None
    symbol_metrics: TTFontData | None = None

    def measure_text(self, text: str, font_size_px: float, spacing_px: float = 0.0) -> float:
        """Largura horizontal real do texto no libass (em pixels do quadro)."""
        if not text:
            return 0.0
        clusters = tokenize_clusters(text)
        if not clusters:
            return 0.0
        total = 0.0
        for cluster in clusters:
            cp = ord(cluster[0])
            gid = self.metrics.glyph_id(cp)
            if gid is not None:
                total += self.metrics.glyph_raw_advance(gid) * font_size_px / self.metrics.libass_span
                continue
            if self.symbol_metrics is not None:
                sgid = self.symbol_metrics.glyph_id(cp)
                if sgid is not None:
                    total += (
                        self.symbol_metrics.glyph_raw_advance(sgid)
                        * font_size_px
                        / self.symbol_metrics.libass_span
                    )
                    continue
            qgid = self.metrics.glyph_id(ord("?")) or 0
            total += self.metrics.glyph_raw_advance(qgid) * font_size_px / self.metrics.libass_span
        if len(clusters) > 1 and spacing_px:
            total += (len(clusters) - 1) * spacing_px
        # Pequena folga para overhang de itálico/serifa/hinting do FreeType.
        if self.metrics.is_italic:
            total += font_size_px * 0.08
        return total

    def missing_codepoints(self, text: str) -> list[str]:
        """Retorna caracteres sem glifo na fonte principal nem na de símbolos."""
        missing: list[str] = []
        seen: set[str] = set()
        for cluster in tokenize_clusters(text):
            cp = ord(cluster[0])
            if cp == 0x20 or cluster in seen:
                continue
            if self.metrics.glyph_id(cp) is not None:
                continue
            if self.symbol_metrics is not None and self.symbol_metrics.glyph_id(cp) is not None:
                continue
            seen.add(cluster)
            missing.append(cluster)
        return missing


@lru_cache(maxsize=8)
def _scan_ttf_catalog(dirs_key: tuple[str, ...]) -> tuple[FontFaceMeta, ...]:
    faces: list[FontFaceMeta] = []
    seen_files: set[Path] = set()
    for raw_dir in dirs_key:
        directory = Path(raw_dir)
        if not directory.is_dir():
            continue
        try:
            entries = sorted(directory.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            continue
        for entry in entries:
            if entry.suffix.lower() != ".ttf" or not entry.is_file() or entry in seen_files:
                continue
            seen_files.add(entry)
            try:
                meta = _read_quick_meta(entry)
            except Exception as exc:
                log.debug("Ignorando fonte %s: %s", entry, exc)
                continue
            if meta is not None:
                faces.append(meta)
    return tuple(faces)


def _read_quick_meta(path: Path) -> FontFaceMeta | None:
    """Lê apenas `head`, `OS/2` e `name` para catalogar rápido sem ler `cmap`/`hmtx`."""
    with path.open("rb") as fh:
        header = fh.read(12)
        if len(header) < 12 or header[:4] not in (b"\x00\x01\x00\x00", b"true"):
            return None
        num_tables = struct.unpack(">H", header[4:6])[0]
        dir_bytes = fh.read(num_tables * 16)
        tables: dict[bytes, tuple[int, int]] = {}
        for i in range(num_tables):
            rec = dir_bytes[i * 16 : (i + 1) * 16]
            if len(rec) < 16:
                break
            tag, _chk, off, length = struct.unpack(">4sIII", rec)
            if tag in (b"head", b"OS/2", b"name"):
                tables[tag] = (off, length)
        if b"head" not in tables or b"name" not in tables:
            return None

        mac_style = 0
        head_off, head_len = tables[b"head"]
        if head_len >= 46:
            fh.seek(head_off + 44)
            mac_style = struct.unpack(">H", fh.read(2))[0]

        fs_selection = 0
        if b"OS/2" in tables:
            os2_off, os2_len = tables[b"OS/2"]
            if os2_len >= 64:
                fh.seek(os2_off + 62)
                fs_selection = struct.unpack(">H", fh.read(2))[0]

        name_off, name_len = tables[b"name"]
        fh.seek(name_off)
        name_bytes = fh.read(name_len)
        family, subfamily = _parse_name_table(name_bytes, 0, len(name_bytes))
        if not family:
            family = path.stem

    bold = bool((fs_selection & 0x20) or (mac_style & 0x01) or ("bold" in subfamily.lower()))
    italic = bool((fs_selection & 0x01) or (mac_style & 0x02) or ("italic" in subfamily.lower()) or ("oblique" in subfamily.lower()))
    return FontFaceMeta(family=family, subfamily=subfamily, bold=bold, italic=italic, path=path)


def discover_font_families(extra_dirs: Sequence[Path] = ()) -> list[str]:
    """Lista ordenada das famílias TrueType realmente disponíveis no ambiente."""
    dirs = font_search_dirs(extra_dirs)
    faces = _scan_ttf_catalog(tuple(str(d) for d in dirs))
    families: dict[str, str] = {}
    for face in faces:
        key = face.family.strip().lower()
        if key and key not in families:
            families[key] = face.family.strip()
    return sorted(families.values(), key=str.casefold)


def _pick_face(faces: Sequence[FontFaceMeta], *, bold: bool, italic: bool) -> FontFaceMeta:
    def score(face: FontFaceMeta) -> tuple[int, int, str]:
        return (
            0 if face.bold == bold else 1,
            0 if face.italic == italic else 1,
            face.path.name.lower(),
        )

    return min(faces, key=score)


def resolve_font_family(
    requested_family: str,
    *,
    bold: bool = False,
    italic: bool = False,
    extra_dirs: Sequence[Path] = (),
) -> ResolvedFont:
    """Resolve uma família TrueType, registrando substituição quando ausente."""
    dirs = font_search_dirs(extra_dirs)
    faces = _scan_ttf_catalog(tuple(str(d) for d in dirs))
    if not faces:
        raise RuntimeError(
            "Nenhuma fonte TrueType (.ttf) foi encontrada no sistema para gravar legendas no vídeo."
        )

    by_family: dict[str, list[FontFaceMeta]] = {}
    for face in faces:
        by_family.setdefault(face.family.strip().lower(), []).append(face)

    cleaned = (requested_family or "").strip()
    req_key = cleaned.lower()
    substituted = False
    chosen_faces = by_family.get(req_key)
    if chosen_faces is None:
        substituted = bool(cleaned)
        for fallback in _DEFAULT_FALLBACK_FAMILIES:
            chosen_faces = by_family.get(fallback.lower())
            if chosen_faces is not None:
                break
        if chosen_faces is None:
            first_key = sorted(by_family)[0]
            chosen_faces = by_family[first_key]

    face = _pick_face(chosen_faces, bold=bold, italic=italic)
    metrics = TTFontData.from_path(face.path, face.family)

    sym_path = find_font_file(_SYMBOL_FONT_FILES, dirs)
    sym_metrics: TTFontData | None = None
    if sym_path is not None and sym_path != face.path:
        try:
            sym_metrics = TTFontData.from_path(sym_path, "LaudaSymbols")
        except Exception:
            sym_metrics = None

    return ResolvedFont(
        requested_family=cleaned or face.family,
        resolved_family=face.family,
        substituted=substituted and (face.family.lower() != req_key),
        font_path=face.path,
        metrics=metrics,
        symbol_path=sym_path,
        symbol_metrics=sym_metrics,
    )
