"""Escritor PDF puro em Python (stdlib) com fonte TrueType Unicode embutida.

Usado por `speech_export.render_pdf` para gerar PDFs A4 paginados, com quebra
de linha baseada nas larguras reais dos glifos (`hmtx`), mapa `ToUnicode` para
cópia/pesquisa de texto (incluindo acentos PT-BR e símbolos) e cabeçalho/rodapé.
Sem dependências externas: preserva `requirements.txt` e o pacote PyInstaller.
"""

from __future__ import annotations

import os
import struct
import zlib
from bisect import bisect_right
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

PAGE_WIDTH = 595.28   # A4 largura (pt)
PAGE_HEIGHT = 841.89  # A4 altura (pt)
MARGIN_X = 50.0
MARGIN_TOP = 54.0
MARGIN_BOTTOM = 50.0
CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN_X

# Paleta coerente com a identidade visual do projeto.
COLOR_INK = (0.071, 0.082, 0.110)      # #12151C
COLOR_MUTED = (0.294, 0.333, 0.388)    # #4B5563
COLOR_TEAL = (0.118, 0.420, 0.396)     # #1E6B65
COLOR_AMBER = (0.698, 0.416, 0.000)    # #B26A00
COLOR_RULE = (0.839, 0.855, 0.890)     # #D6DAE3

# Larguras aproximadas (em 1/1000 em) para fallback Type1 Helvetica/Courier.
_WINANSI_AVG_WIDTH = 540
_WINANSI_MONO_WIDTH = 600


def _font_search_dirs() -> list[Path]:
    dirs: list[Path] = []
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


def _find_font_file(names: Sequence[str], search_dirs: Sequence[Path]) -> Path | None:
    for name in names:
        for directory in search_dirs:
            candidate = directory / name
            if candidate.is_file():
                return candidate
    return None


@dataclass
class _TTFontData:
    """Metadados mínimos de um arquivo TrueType (.ttf) para escrita PDF Type0."""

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
    used_gids: dict[int, str] = field(default_factory=dict)

    @classmethod
    def from_path(cls, path: Path, name: str) -> _TTFontData:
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
        scale = 1000.0 / units_per_em
        bbox = (round(xmin * scale), round(ymin * scale), round(xmax * scale), round(ymax * scale))

        hhea_off = tables[b"hhea"][0]
        ascent_raw, descent_raw = struct.unpack(">hh", raw[hhea_off + 4 : hhea_off + 8])
        num_hmetrics = struct.unpack(">H", raw[hhea_off + 34 : hhea_off + 36])[0]

        maxp_off = tables[b"maxp"][0]
        num_glyphs = struct.unpack(">H", raw[maxp_off + 4 : maxp_off + 6])[0]

        hmtx_off = tables[b"hmtx"][0]
        h_widths: list[int] = []
        last_w = 500
        for g in range(min(num_hmetrics, num_glyphs)):
            adv = struct.unpack(">H", raw[hmtx_off + g * 4 : hmtx_off + g * 4 + 2])[0]
            last_w = round(adv * scale)
            h_widths.append(last_w)
        while len(h_widths) < num_glyphs:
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
        # Preferência: tabelas UCS-4 completas (formato 12) e depois BMP (formato 4).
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

        ext_ranges.sort(key=lambda item: item[0])
        ext_starts = [item[0] for item in ext_ranges]
        return cls(
            name=name,
            raw=raw,
            units_per_em=units_per_em,
            bbox=bbox,
            ascent=round(ascent_raw * scale),
            descent=round(descent_raw * scale),
            h_widths=h_widths,
            bmp_map=bmp_map,
            ext_starts=ext_starts,
            ext_ranges=ext_ranges,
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


def _tokenize_clusters(text: str) -> list[str]:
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


class _FontSet:
    """Resolve fontes TrueType do sistema com fallback Type1 WinAnsi."""

    def __init__(self) -> None:
        dirs = _font_search_dirs()
        reg_path = _find_font_file(
            ("segoeui.ttf", "calibri.ttf", "arial.ttf", "DejaVuSans.ttf", "LiberationSans-Regular.ttf", "NotoSans-Regular.ttf"),
            dirs,
        )
        bold_path = _find_font_file(
            ("segoeuib.ttf", "calibrib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf", "NotoSans-Bold.ttf"),
            dirs,
        )
        mono_path = _find_font_file(
            ("consola.ttf", "DejaVuSansMono.ttf", "LiberationMono-Regular.ttf", "cour.ttf"),
            dirs,
        )
        sym_path = _find_font_file(
            ("seguisym.ttf", "Symbola.ttf", "NotoSansSymbols2-Regular.ttf", "DejaVuSans.ttf"),
            dirs,
        )

        self.regular: _TTFontData | None = None
        self.bold: _TTFontData | None = None
        self.mono: _TTFontData | None = None
        self._sym_path = sym_path
        self.symbol: _TTFontData | None = None

        if reg_path is not None:
            try:
                self.regular = _TTFontData.from_path(reg_path, "LaudaSans")
                self.bold = _TTFontData.from_path(bold_path, "LaudaSansBold") if bold_path else self.regular
                self.mono = _TTFontData.from_path(mono_path, "LaudaMono") if mono_path else self.regular
            except ValueError:
                self.regular = None
                self.bold = None
                self.mono = None

    @property
    def is_truetype(self) -> bool:
        return self.regular is not None

    def _font_for_role(self, role: str) -> _TTFontData | None:
        if role == "bold":
            return self.bold
        if role == "mono":
            return self.mono
        return self.regular

    def _ensure_symbol(self) -> _TTFontData | None:
        if self.symbol is None and self._sym_path is not None:
            try:
                self.symbol = _TTFontData.from_path(self._sym_path, "LaudaSymbols")
            except ValueError:
                self._sym_path = None
                self.symbol = None
        return self.symbol

    def map_cluster(self, role: str, cluster: str) -> tuple[str, int, int]:
        """Devolve `(pdf_font_tag, gid, width_1000)` para um cluster Unicode."""
        font = self._font_for_role(role)
        if font is None:
            return role, ord(cluster[0]), _WINANSI_MONO_WIDTH if role == "mono" else _WINANSI_AVG_WIDTH

        base_cp = ord(cluster[0])
        gid = font.glyph_id(base_cp)
        if gid is not None:
            font.used_gids.setdefault(gid, cluster)
            return role, gid, font.glyph_width(gid)

        sym = self._ensure_symbol()
        if sym is not None:
            sym_gid = sym.glyph_id(base_cp)
            if sym_gid is not None:
                sym.used_gids.setdefault(sym_gid, cluster)
                return "symbol", sym_gid, sym.glyph_width(sym_gid)

        # Fallback: glifo '?' ou espaço na fonte principal para não quebrar layout.
        q_gid = font.glyph_id(ord("?")) or 0
        font.used_gids.setdefault(q_gid, "?")
        return role, q_gid, font.glyph_width(q_gid)

    def measure_text(self, role: str, text: str, size: float) -> float:
        total = 0
        for cluster in _tokenize_clusters(text):
            _tag, _gid, width = self.map_cluster(role, cluster)
            total += width
        return total * size / 1000.0


def _wrap_text(fonts: _FontSet, role: str, text: str, size: float, max_width: float) -> list[str]:
    """Quebra texto em linhas respeitando quebras explícitas e largura real dos glifos."""
    lines: list[str] = []
    paragraphs = text.split("\n")
    for paragraph in paragraphs:
        if not paragraph:
            lines.append("")
            continue
        words = paragraph.split(" ")
        current = ""
        for word in words:
            candidate = word if not current else f"{current} {word}"
            if fonts.measure_text(role, candidate, size) <= max_width:
                current = candidate
                continue
            if current:
                lines.append(current)
                current = ""
            # Palavra única maior que a linha (ex.: URL ou hash longo): quebra por glifo.
            if fonts.measure_text(role, word, size) <= max_width:
                current = word
            else:
                piece = ""
                for cluster in _tokenize_clusters(word):
                    test_piece = piece + cluster
                    if piece and fonts.measure_text(role, test_piece, size) > max_width:
                        lines.append(piece)
                        piece = cluster
                    else:
                        piece = test_piece
                current = piece
        lines.append(current)
    return lines


def _winansi_escape(text: str) -> str:
    encoded = text.encode("cp1252", errors="replace").decode("cp1252")
    out: list[str] = []
    for ch in encoded:
        if ch in ("\\", "(", ")"):
            out.append("\\" + ch)
        elif 32 <= ord(ch) <= 126 or ord(ch) >= 160:
            out.append(ch)
        else:
            out.append("?")
    return "".join(out)


def _utf16be_hex(text: str) -> str:
    return text.encode("utf-16-be").hex().upper()


def _build_tounicode_cmap(used_gids: dict[int, str]) -> bytes:
    entries = sorted(used_gids.items())
    lines = [
        "/CIDInit /ProcSet findresource begin",
        "12 dict begin",
        "begincmap",
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
        "/CMapName /Adobe-Identity-UCS def",
        "/CMapType 2 def",
        "1 begincodespacerange",
        "<0000> <FFFF>",
        "endcodespacerange",
    ]
    for offset in range(0, len(entries), 100):
        chunk = entries[offset : offset + 100]
        lines.append(f"{len(chunk)} beginbfchar")
        for gid, uni in chunk:
            lines.append(f"<{gid:04X}> <{_utf16be_hex(uni)}>")
        lines.append("endbfchar")
    lines.extend([
        "endcmap",
        "CMapName currentdict /CMap defineresource pop",
        "end",
        "end",
    ])
    return ("\n".join(lines) + "\n").encode("ascii")


def _pdf_font_tag(role: str) -> str:
    return {"regular": "F1", "bold": "F2", "mono": "F3", "symbol": "F4"}[role]


def _draw_runs_cmd(
    fonts: _FontSet,
    x: float,
    y: float,
    runs: Sequence[tuple[str, float, tuple[float, float, float], str]],
) -> str:
    """Gera comandos PDF para desenhar múltiplos runs na mesma linha base `(x, y)`."""
    cmds = ["BT", f"1 0 0 1 {x:.2f} {y:.2f} Tm"]
    for role, size, color, text in runs:
        if not text:
            continue
        r, g, b = color
        cmds.append(f"{r:.3f} {g:.3f} {b:.3f} rg")
        if not fonts.is_truetype:
            cmds.append(f"/{_pdf_font_tag(role)} {size:.2f} Tf")
            cmds.append(f"({_winansi_escape(text)}) Tj")
            continue
        current_tag: str | None = None
        buf: list[str] = []
        for cluster in _tokenize_clusters(text):
            eff_role, gid, _w = fonts.map_cluster(role, cluster)
            tag = _pdf_font_tag(eff_role)
            if tag != current_tag:
                if buf:
                    cmds.append(f"<{''.join(buf)}> Tj")
                    buf.clear()
                cmds.append(f"/{tag} {size:.2f} Tf")
                current_tag = tag
            buf.append(f"{gid:04X}")
        if buf:
            cmds.append(f"<{''.join(buf)}> Tj")
    cmds.append("ET")
    return "\n".join(cmds)


class _PDFAssembler:
    """Monta objetos PDF, tabela xref e trailer."""

    def __init__(self) -> None:
        self._objects: list[bytes] = []

    def add(self, body: bytes) -> int:
        self._objects.append(body)
        return len(self._objects)

    def set(self, obj_id: int, body: bytes) -> None:
        self._objects[obj_id - 1] = body

    def add_stream(self, payload: bytes, extra_dict: dict[str, str] | None = None, *, compress: bool = True) -> int:
        data = zlib.compress(payload, level=6) if compress else payload
        entries = {"/Length": str(len(data))}
        if compress:
            entries["/Filter"] = "/FlateDecode"
        if extra_dict:
            entries.update(extra_dict)
        header = "<< " + " ".join(f"{k} {v}" for k, v in entries.items()) + " >>"
        return self.add(header.encode("ascii") + b"\nstream\n" + data + b"\nendstream")

    def build(self, root_id: int) -> bytes:
        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: list[int] = [0]
        for idx, body in enumerate(self._objects, start=1):
            offsets.append(len(out))
            out.extend(f"{idx} 0 obj\n".encode("ascii"))
            out.extend(body)
            out.extend(b"\nendobj\n")
        xref_offset = len(out)
        out.extend(f"xref\n0 {len(self._objects) + 1}\n".encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
        out.extend(
            f"trailer\n<< /Size {len(self._objects) + 1} /Root {root_id} 0 R >>\n"
            f"startxref\n{xref_offset}\n%%EOF\n".encode("ascii")
        )
        return bytes(out)


def _register_tt_font(pdf: _PDFAssembler, font: _TTFontData) -> int:
    font_file_id = pdf.add_stream(font.raw, {"/Length1": str(len(font.raw))})
    xmin, ymin, xmax, ymax = font.bbox
    desc_id = pdf.add(
        (
            f"<< /Type /FontDescriptor /FontName /{font.name} /Flags 32 "
            f"/FontBBox [{xmin} {ymin} {xmax} {ymax}] /ItalicAngle 0 "
            f"/Ascent {font.ascent} /Descent {font.descent} /CapHeight {max(font.ascent, 700)} "
            f"/StemV 80 /FontFile2 {font_file_id} 0 R >>"
        ).encode("ascii")
    )
    widths_parts = [f"{gid} [{font.glyph_width(gid)}]" for gid in sorted(font.used_gids)]
    w_array = " ".join(widths_parts)
    cid_font_id = pdf.add(
        (
            f"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /{font.name} "
            f"/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> "
            f"/FontDescriptor {desc_id} 0 R /DW 500 /W [{w_array}] "
            f"/CIDToGIDMap /Identity >>"
        ).encode("ascii")
    )
    tounicode_id = pdf.add_stream(_build_tounicode_cmap(font.used_gids))
    return pdf.add(
        (
            f"<< /Type /Font /Subtype /Type0 /BaseFont /{font.name} "
            f"/Encoding /Identity-H /DescendantFonts [{cid_font_id} 0 R] "
            f"/ToUnicode {tounicode_id} 0 R >>"
        ).encode("ascii")
    )


def _format_duration_hhmmss(seconds: float) -> str:
    total = max(0, round(float(seconds)))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}"


def render_speech_pdf(
    data: dict[str, Any],
    *,
    times: bool = True,
    speakers: bool = True,
) -> bytes:
    """Renderiza estrutura canônica `lauda.speech` v1 em bytes PDF A4."""
    fonts = _FontSet()
    pages_cmds: list[list[str]] = [[]]
    y = PAGE_HEIGHT - MARGIN_TOP

    def new_page() -> None:
        nonlocal y
        pages_cmds.append([])
        y = PAGE_HEIGHT - MARGIN_TOP

    def ensure_space(height: float) -> None:
        if y - height < MARGIN_BOTTOM:
            new_page()

    source_name = str(data.get("source", {}).get("name") or "Transcrição")
    title_lines = _wrap_text(fonts, "bold", f"Transcrição — {source_name}", 15.0, CONTENT_WIDTH)
    for line in title_lines:
        ensure_space(20.0)
        pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 15.0, COLOR_INK, line)]))
        y -= 19.0
    y -= 2.0

    meta_parts: list[str] = []
    language = data.get("language")
    if language:
        meta_parts.append(f"Idioma: {language}")
    duration = data.get("source", {}).get("duration")
    if isinstance(duration, (int, float)) and duration > 0:
        meta_parts.append(f"Duração: {_format_duration_hhmmss(float(duration))}")
    turns = data.get("turns") or []
    meta_parts.append(f"Falas: {len(turns)}")
    meta_text = "  |  ".join(meta_parts)
    for line in _wrap_text(fonts, "regular", meta_text, 9.0, CONTENT_WIDTH):
        ensure_space(14.0)
        pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("regular", 9.0, COLOR_MUTED, line)]))
        y -= 13.0

    if speakers and data.get("speakers"):
        speaker_names = ", ".join(str(s["display"]) for s in data["speakers"])
        spk_lines = _wrap_text(fonts, "regular", f"Falantes: {speaker_names}", 9.0, CONTENT_WIDTH)
        for line in spk_lines:
            ensure_space(14.0)
            pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("regular", 9.0, COLOR_MUTED, line)]))
            y -= 13.0

    y -= 4.0
    ensure_space(14.0)
    r, g, b = COLOR_RULE
    pages_cmds[-1].append(f"q {r:.3f} {g:.3f} {b:.3f} RG 0.8 w {MARGIN_X:.2f} {y:.2f} m {PAGE_WIDTH - MARGIN_X:.2f} {y:.2f} l S Q")
    y -= 16.0

    body_size = 10.0
    body_leading = 14.5
    head_size = 9.5
    head_leading = 13.5

    for turn in turns:
        body_lines = _wrap_text(fonts, "regular", str(turn.get("text", "")), body_size, CONTENT_WIDTH)
        if not body_lines:
            body_lines = [""]

        header_runs: list[tuple[str, float, tuple[float, float, float], str]] = []
        if times:
            start_s = _clock_str(float(turn.get("start", 0.0)))
            end_s = _clock_str(float(turn.get("end", 0.0)))
            header_runs.append(("mono", 8.5, COLOR_MUTED, f"[{start_s} – {end_s}]"))
            if turn.get("overlaps_previous"):
                header_runs.append(("bold", 8.5, COLOR_AMBER, "  (sobreposta)"))
        if speakers:
            prefix = "  " if header_runs else ""
            header_runs.append(("bold", head_size, COLOR_TEAL, f"{prefix}{turn.get('speaker', '')}:"))

        # Evita cabeçalho órfão: exige espaço para cabeçalho + primeira linha do corpo.
        min_block = (head_leading if header_runs else 0.0) + body_leading
        ensure_space(min_block)

        if header_runs:
            # Se o cabeçalho exceder a largura (ex.: muitos nomes longos), garante que não vaze.
            head_text_joined = "".join(part[3] for part in header_runs)
            if fonts.measure_text("bold", head_text_joined, head_size) > CONTENT_WIDTH and speakers and times:
                time_runs = [run for run in header_runs if run[0] == "mono" or "sobreposta" in run[3]]
                spk_text = f"{turn.get('speaker', '')}:"
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, time_runs))
                y -= head_leading
                for spk_line in _wrap_text(fonts, "bold", spk_text, head_size, CONTENT_WIDTH):
                    ensure_space(head_leading + body_leading)
                    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", head_size, COLOR_TEAL, spk_line)]))
                    y -= head_leading
            else:
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, header_runs))
                y -= head_leading

        for line in body_lines:
            ensure_space(body_leading)
            if line:
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("regular", body_size, COLOR_INK, line)]))
            y -= body_leading

        y -= 6.5

    total_pages = len(pages_cmds)
    footer_y = 26.0
    for page_num, cmds in enumerate(pages_cmds, start=1):
        cmds.append(
            f"q {COLOR_RULE[0]:.3f} {COLOR_RULE[1]:.3f} {COLOR_RULE[2]:.3f} RG 0.5 w "
            f"{MARGIN_X:.2f} {footer_y + 12:.2f} m {PAGE_WIDTH - MARGIN_X:.2f} {footer_y + 12:.2f} l S Q"
        )
        cmds.append(_draw_runs_cmd(fonts, MARGIN_X, footer_y, [("regular", 8.0, COLOR_MUTED, f"Lauda Local — {source_name}"[:90])]))
        page_label = f"Página {page_num} de {total_pages}"
        label_w = fonts.measure_text("regular", page_label, 8.0)
        cmds.append(_draw_runs_cmd(fonts, PAGE_WIDTH - MARGIN_X - label_w, footer_y, [("regular", 8.0, COLOR_MUTED, page_label)]))

    pdf = _PDFAssembler()
    font_refs: dict[str, int] = {}
    if fonts.is_truetype and fonts.regular is not None:
        # Só embute variantes que realmente tiveram glifos usados no documento.
        font_refs["F1"] = _register_tt_font(pdf, fonts.regular)
        if fonts.bold is not None and fonts.bold is not fonts.regular and fonts.bold.used_gids:
            font_refs["F2"] = _register_tt_font(pdf, fonts.bold)
        else:
            font_refs["F2"] = font_refs["F1"]
        if fonts.mono is not None and fonts.mono is not fonts.regular and fonts.mono.used_gids:
            font_refs["F3"] = _register_tt_font(pdf, fonts.mono)
        else:
            font_refs["F3"] = font_refs["F1"]
        if fonts.symbol is not None and fonts.symbol.used_gids:
            font_refs["F4"] = _register_tt_font(pdf, fonts.symbol)
    else:
        font_refs["F1"] = pdf.add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        font_refs["F2"] = pdf.add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
        font_refs["F3"] = pdf.add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")

    font_dict = "<< " + " ".join(f"/{tag} {obj_id} 0 R" for tag, obj_id in font_refs.items()) + " >>"
    pages_id = pdf.add(b"")
    page_ids: list[int] = []
    for cmds in pages_cmds:
        stream_bytes = "\n".join(cmds).encode("ascii")
        content_id = pdf.add_stream(stream_bytes)
        page_id = pdf.add(
            (
                f"<< /Type /Page /Parent {pages_id} 0 R "
                f"/MediaBox [0 0 {PAGE_WIDTH:.2f} {PAGE_HEIGHT:.2f}] "
                f"/Resources << /Font {font_dict} >> "
                f"/Contents {content_id} 0 R >>"
            ).encode("ascii")
        )
        page_ids.append(page_id)

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    pdf.set(pages_id, f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii"))
    catalog_id = pdf.add(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii"))
    return pdf.build(catalog_id)


def _clock_str(seconds: float) -> str:
    total_ms = max(0, round(float(seconds) * 1000))
    hours, rest = divmod(total_ms, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    secs, ms = divmod(rest, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{ms:03d}"
