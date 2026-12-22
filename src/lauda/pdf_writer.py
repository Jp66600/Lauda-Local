"""Escritor PDF puro em Python (stdlib) com fonte TrueType Unicode embutida.

Usado por `speech_export.render_pdf` para gerar PDFs A4 paginados, com quebra
de linha baseada nas larguras reais dos glifos (`hmtx`), mapa `ToUnicode` para
cópia/pesquisa de texto (incluindo acentos PT-BR e símbolos) e cabeçalho/rodapé.
Sem dependências externas: preserva `requirements.txt` e o pacote PyInstaller.
"""

from __future__ import annotations

import zlib
from collections.abc import Sequence
from typing import Any

from .fonts import TTFontData as _TTFontData
from .fonts import find_font_file as _find_font_file
from .fonts import font_search_dirs as _font_search_dirs
from .fonts import tokenize_clusters as _tokenize_clusters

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
COLOR_SURFACE = (0.957, 0.969, 0.973)  # #F4F7F8

# Larguras aproximadas (em 1/1000 em) para fallback Type1 Helvetica/Courier.
_WINANSI_AVG_WIDTH = 540
_WINANSI_MONO_WIDTH = 600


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
    return _clock_str(seconds)


def _format_spoken_duration(seconds: float) -> str:
    total = max(0, round(float(seconds)))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    if hours > 0:
        return f"{hours}h {minutes:02d}min" if secs == 0 else f"{hours}h {minutes:02d}min {secs:02d}s"
    if minutes > 0:
        return f"{minutes}min {secs:02d}s"
    return f"{secs}s"


def _clean_pdf_title(data: dict[str, Any]) -> str:
    from pathlib import Path

    explicit = str(data.get("title") or "").strip()
    if explicit:
        return explicit
    raw_name = str(data.get("source", {}).get("name") or "").strip()
    if not raw_name:
        return "Transcrição"
    stem = Path(raw_name).stem.strip()
    return stem or raw_name


def render_speech_pdf(
    data: dict[str, Any],
    *,
    times: bool = True,
    speakers: bool = True,
    include_summary: bool = True,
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

    def draw_rule(width: float = 0.7) -> None:
        r, g, b = COLOR_RULE
        pages_cmds[-1].append(
            f"q {r:.3f} {g:.3f} {b:.3f} RG {width:.2f} w {MARGIN_X:.2f} {y:.2f} m {PAGE_WIDTH - MARGIN_X:.2f} {y:.2f} l S Q"
        )

    title = _clean_pdf_title(data)
    title_lines = _wrap_text(fonts, "bold", title, 16.0, CONTENT_WIDTH)
    for line in title_lines:
        ensure_space(22.0)
        pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 16.0, COLOR_INK, line)]))
        y -= 20.0
    y -= 2.0

    meta_parts: list[str] = []
    date_str = str(data.get("date") or "").strip()
    if date_str:
        meta_parts.append(f"Data: {date_str}")
    duration = data.get("source", {}).get("duration")
    if isinstance(duration, (int, float)) and duration > 0:
        meta_parts.append(f"Duração: {_format_duration_hhmmss(float(duration))}")
    language = data.get("language")
    if language:
        meta_parts.append(f"Idioma: {language}")
    turns = data.get("turns") or []
    meta_parts.append(f"Turnos: {len(turns)}")
    meta_text = "  ·  ".join(meta_parts)
    for line in _wrap_text(fonts, "regular", meta_text, 9.0, CONTENT_WIDTH):
        ensure_space(14.0)
        pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("regular", 9.0, COLOR_MUTED, line)]))
        y -= 13.0

    y -= 4.0
    ensure_space(14.0)
    draw_rule(0.8)
    y -= 16.0

    if speakers and data.get("speakers"):
        ensure_space(28.0)
        pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 11.0, COLOR_TEAL, "Participantes")]))
        y -= 15.0
        for spk in data["speakers"]:
            display = str(spk.get("display", ""))
            secs = spk.get("seconds")
            ratio = spk.get("ratio")
            if isinstance(secs, (int, float)) and secs > 0:
                pct = f"{float(ratio or 0.0) * 100:.1f}%".replace(".", ",")
                line_text = f"•  {display}  —  {_format_spoken_duration(float(secs))} ({pct})"
            else:
                line_text = f"•  {display}"
            for line in _wrap_text(fonts, "regular", line_text, 9.5, CONTENT_WIDTH - 8.0):
                ensure_space(14.0)
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X + 4.0, y, [("regular", 9.5, COLOR_INK, line)]))
                y -= 13.5
        y -= 6.0

    summary = data.get("summary") if include_summary else None
    if isinstance(summary, dict) and summary.get("available"):
        ensure_space(32.0)
        pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 11.5, COLOR_TEAL, str(summary.get("template_name") or "Resumo executivo")[:72])]))
        y -= 16.0
        summary_text = str(summary.get("summary") or "").strip()
        if summary_text:
            wrapped_summary = _wrap_text(fonts, "regular", summary_text, 10.0, CONTENT_WIDTH - 14.0)
            block_h = len(wrapped_summary) * 14.5 + 10.0
            if y - block_h >= MARGIN_BOTTOM:
                sr, sg, sb = COLOR_SURFACE
                tr, tg, tb = COLOR_TEAL
                box_bottom = y - block_h + 10.0
                pages_cmds[-1].append(
                    f"q {sr:.3f} {sg:.3f} {sb:.3f} rg {MARGIN_X:.2f} {box_bottom:.2f} {CONTENT_WIDTH:.2f} {block_h:.2f} re f "
                    f"{tr:.3f} {tg:.3f} {tb:.3f} rg {MARGIN_X:.2f} {box_bottom:.2f} 3.00 {block_h:.2f} re f Q"
                )
            y -= 4.0
            for line in wrapped_summary:
                ensure_space(15.0)
                if line:
                    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X + 10.0, y, [("regular", 10.0, COLOR_INK, line)]))
                y -= 14.5
            y -= 8.0

        for heading, items, bullet in (
            ("Tópicos principais", summary.get("topics") or [], "•"),
            ("Itens de ação", summary.get("action_items") or [], "[ ]"),
            ("Citações", summary.get("quotes") or [], "“"),
        ):
            if not items:
                continue
            ensure_space(26.0)
            pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 10.0, COLOR_INK, heading)]))
            y -= 14.0
            for item in items:
                item_str = f'“{item}”' if bullet == "“" else f"{bullet}  {item}"
                for line in _wrap_text(fonts, "regular", item_str, 9.5, CONTENT_WIDTH - 10.0):
                    ensure_space(14.0)
                    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X + 8.0, y, [("regular", 9.5, COLOR_INK, line)]))
                    y -= 13.5
            y -= 5.0

        y -= 2.0
        ensure_space(14.0)
        draw_rule(0.6)
        y -= 16.0

    ensure_space(26.0)
    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 11.5, COLOR_TEAL, "Transcrição")]))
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
        if speakers:
            header_runs.append(("bold", head_size, COLOR_TEAL, f"{turn.get('speaker', '')}"))
        if times:
            start_s = _clock_str(float(turn.get("start", 0.0)))
            end_s = _clock_str(float(turn.get("end", 0.0)))
            prefix = "   " if header_runs else ""
            header_runs.append(("mono", 8.5, COLOR_MUTED, f"{prefix}{start_s} – {end_s}"))
            if turn.get("overlaps_previous"):
                header_runs.append(("bold", 8.5, COLOR_AMBER, "  (sobreposta)"))

        # Evita cabeçalho órfão: exige espaço para cabeçalho + primeira linha do corpo.
        min_block = (head_leading if header_runs else 0.0) + body_leading
        ensure_space(min_block)

        if header_runs:
            # Se o cabeçalho exceder a largura (ex.: muitos nomes longos), garante que não vaze.
            head_text_joined = "".join(part[3] for part in header_runs)
            if fonts.measure_text("bold", head_text_joined, head_size) > CONTENT_WIDTH and speakers and times:
                time_runs = [run for run in header_runs if run[0] == "mono" or "sobreposta" in run[3]]
                spk_text = f"{turn.get('speaker', '')}"
                for spk_line in _wrap_text(fonts, "bold", spk_text, head_size, CONTENT_WIDTH):
                    ensure_space(head_leading + body_leading)
                    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", head_size, COLOR_TEAL, spk_line)]))
                    y -= head_leading
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, time_runs))
                y -= head_leading
            else:
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, header_runs))
                y -= head_leading

        for line in body_lines:
            ensure_space(body_leading)
            if line:
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("regular", body_size, COLOR_INK, line)]))
            y -= body_leading

        y -= 7.0

    return _finalize_pdf_pages(fonts, pages_cmds, title)


def _finalize_pdf_pages(fonts: _FontSet, pages_cmds: list[list[str]], footer_title: str) -> bytes:
    """Adiciona rodapés, embute fontes usadas e serializa o documento PDF A4."""
    total_pages = len(pages_cmds)
    footer_y = 26.0
    for page_num, cmds in enumerate(pages_cmds, start=1):
        cmds.append(
            f"q {COLOR_RULE[0]:.3f} {COLOR_RULE[1]:.3f} {COLOR_RULE[2]:.3f} RG 0.5 w "
            f"{MARGIN_X:.2f} {footer_y + 12:.2f} m {PAGE_WIDTH - MARGIN_X:.2f} {footer_y + 12:.2f} l S Q"
        )
        cmds.append(_draw_runs_cmd(fonts, MARGIN_X, footer_y, [("regular", 8.0, COLOR_MUTED, f"Lauda Local — {footer_title}"[:90])]))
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


def render_dossier_pdf(dossier: dict[str, Any]) -> bytes:
    """Renderiza o Dossiê consolidado de um Projeto em PDF A4 paginado."""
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

    def draw_rule(width: float = 0.7) -> None:
        r, g, b = COLOR_RULE
        pages_cmds[-1].append(
            f"q {r:.3f} {g:.3f} {b:.3f} RG {width:.2f} w {MARGIN_X:.2f} {y:.2f} m {PAGE_WIDTH - MARGIN_X:.2f} {y:.2f} l S Q"
        )

    def write_lines(
        text: str,
        *,
        role: str = "regular",
        size: float = 10.0,
        leading: float = 14.0,
        color: tuple[float, float, float] = COLOR_INK,
        indent: float = 0.0,
    ) -> None:
        nonlocal y
        for line in _wrap_text(fonts, role, text, size, CONTENT_WIDTH - indent):
            ensure_space(leading + 1.0)
            if line:
                pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X + indent, y, [(role, size, color, line)]))
            y -= leading

    project = dossier.get("project") or {}
    project_name = str(project.get("name") or "Projeto")
    description = str(project.get("description") or "").strip()
    keywords = [str(kw) for kw in (project.get("keywords") or []) if str(kw).strip()]
    title = f"Dossiê do Projeto — {project_name}"

    for line in _wrap_text(fonts, "bold", title, 16.0, CONTENT_WIDTH):
        ensure_space(22.0)
        pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 16.0, COLOR_INK, line)]))
        y -= 20.0
    y -= 2.0

    if description:
        write_lines(description, role="regular", size=10.0, leading=14.0, color=COLOR_MUTED)
        y -= 2.0

    total_works = int(dossier.get("total_works", 0))
    total_dur = dossier.get("total_duration_seconds")
    dur_label = _format_spoken_duration(float(total_dur)) if isinstance(total_dur, (int, float)) and total_dur > 0 else "Não registrada"
    period_label = str(dossier.get("period_label") or "Todo o período")
    generated_label = str(dossier.get("generated_at_display") or "").strip()

    meta_parts = [
        f"Período: {period_label}",
        f"Gravações: {total_works}",
        f"Duração acumulada: {dur_label}",
    ]
    if generated_label:
        meta_parts.append(f"Gerado em: {generated_label}")
    write_lines("  ·  ".join(meta_parts), role="regular", size=9.0, leading=13.0, color=COLOR_MUTED)

    if keywords:
        write_lines(f"Keywords do glossário: {', '.join(keywords)}", role="regular", size=9.0, leading=13.0, color=COLOR_MUTED)
    else:
        write_lines("Keywords do glossário: nenhuma keyword cadastrada.", role="regular", size=9.0, leading=13.0, color=COLOR_MUTED)

    y -= 4.0
    ensure_space(14.0)
    draw_rule(0.8)
    y -= 16.0

    # 1. Síntese de itens de ação e decisões
    ensure_space(28.0)
    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 11.5, COLOR_TEAL, "Síntese de itens de ação e decisões")]))
    y -= 16.0
    actions_groups = dossier.get("consolidated_actions") or []
    if not actions_groups:
        write_lines("Nenhum item de ação ou decisão registrado nos trabalhos deste período.", size=9.5, leading=13.5, color=COLOR_MUTED)
    else:
        for group in actions_groups:
            header = str(group.get("work_title") or "Trabalho")
            g_meta = [part for part in (group.get("date"), group.get("source_name")) if part]
            if g_meta:
                header = f"{header} ({' · '.join(str(p) for p in g_meta)})"
            ensure_space(26.0)
            write_lines(header, role="bold", size=10.0, leading=14.0, color=COLOR_INK)
            for item in group.get("decisions") or []:
                write_lines(f"•  [Decisão] {item}", size=9.5, leading=13.5, indent=8.0)
            for item in group.get("action_items") or []:
                write_lines(f"[ ]  {item}", size=9.5, leading=13.5, indent=8.0)
            y -= 4.0

    y -= 4.0
    ensure_space(14.0)
    draw_rule(0.6)
    y -= 16.0

    # 2. Mapa de menções de keywords
    ensure_space(28.0)
    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 11.5, COLOR_TEAL, "Mapa de menções de keywords")]))
    y -= 16.0
    keyword_map = dossier.get("keyword_map") or []
    mentioned = [entry for entry in keyword_map if int(entry.get("total_count", 0)) > 0]
    unmentioned = [str(entry.get("keyword", "")) for entry in keyword_map if int(entry.get("total_count", 0)) == 0]
    if not mentioned and not unmentioned:
        write_lines("Nenhuma keyword ou menção registrada.", size=9.5, leading=13.5, color=COLOR_MUTED)
    else:
        if not mentioned:
            write_lines("Nenhuma menção de keyword detectada nos trabalhos incluídos.", size=9.5, leading=13.5, color=COLOR_MUTED)
        for entry in mentioned:
            kw_title = f"{entry['keyword']} — {entry['total_count']} menção(ões) em {entry['work_count']} trabalho(s)"
            ensure_space(24.0)
            write_lines(kw_title, role="bold", size=10.0, leading=14.0, color=COLOR_INK)
            for wref in entry.get("works") or []:
                clocks = ", ".join(_clock_str(float(t)) for t in (wref.get("timestamps") or [])[:10])
                extra_ts = "…" if len(wref.get("timestamps") or []) > 10 else ""
                date_part = f" ({wref['date']})" if wref.get("date") else ""
                line_txt = f"•  {wref['work_title']}{date_part}: {wref['count']}×"
                if clocks:
                    line_txt += f" [{clocks}{extra_ts}]"
                write_lines(line_txt, size=9.0, leading=13.0, color=COLOR_INK, indent=8.0)
            y -= 3.0
        if unmentioned:
            write_lines(f"Keywords sem menções no período: {', '.join(unmentioned)}", size=9.0, leading=13.0, color=COLOR_MUTED)

    y -= 4.0
    ensure_space(14.0)
    draw_rule(0.6)
    y -= 16.0

    # 3. Trabalhos incluídos (ordem cronológica)
    ensure_space(28.0)
    pages_cmds[-1].append(_draw_runs_cmd(fonts, MARGIN_X, y, [("bold", 11.5, COLOR_TEAL, "Trabalhos incluídos (ordem cronológica)")]))
    y -= 16.0
    works = dossier.get("works") or []
    if not works:
        write_lines("Nenhum trabalho encontrado para este projeto no período selecionado.", size=9.5, leading=13.5, color=COLOR_MUTED)
    else:
        for idx, work in enumerate(works, start=1):
            ensure_space(36.0)
            w_title = f"{idx}. {work.get('title') or 'Trabalho'}"
            write_lines(w_title, role="bold", size=11.0, leading=15.0, color=COLOR_INK)

            w_meta: list[str] = []
            if work.get("date_display"):
                w_meta.append(f"Data: {work['date_display']}")
            w_dur = work.get("duration_seconds")
            if isinstance(w_dur, (int, float)) and w_dur > 0:
                w_meta.append(f"Duração: {_format_spoken_duration(float(w_dur))}")
            if work.get("language"):
                w_meta.append(f"Idioma: {work['language']}")
            if work.get("source_name"):
                w_meta.append(f"Arquivo: {work['source_name']}")
            if w_meta:
                write_lines("  ·  ".join(w_meta), size=8.5, leading=12.5, color=COLOR_MUTED)

            speakers_list = work.get("speakers") or []
            if speakers_list:
                spk_parts: list[str] = []
                for spk in speakers_list:
                    disp = str(spk.get("display", ""))
                    secs = spk.get("seconds")
                    ratio = spk.get("ratio")
                    if isinstance(secs, (int, float)) and secs > 0:
                        pct = f"{float(ratio or 0.0) * 100:.1f}%".replace(".", ",")
                        spk_parts.append(f"{disp} ({_format_spoken_duration(float(secs))}, {pct})")
                    else:
                        spk_parts.append(disp)
                write_lines(f"Participantes: {', '.join(spk_parts)}", size=9.0, leading=13.0, color=COLOR_INK)
            else:
                write_lines("Participantes: sem falantes atribuídos.", size=9.0, leading=13.0, color=COLOR_MUTED)

            summary = work.get("summary")
            if isinstance(summary, dict) and summary.get("available"):
                heading_lbl = str(summary.get("template_name") or "Resumo")
                write_lines(heading_lbl, role="bold", size=9.5, leading=13.5, color=COLOR_TEAL)
                summary_text = str(summary.get("summary") or "").strip()
                if summary_text:
                    write_lines(summary_text, size=9.5, leading=13.5, color=COLOR_INK, indent=6.0)
                for lbl, key, bullet in (
                    ("Tópicos principais", "topics", "•"),
                    ("Decisões", "decisions", "•"),
                    ("Itens de ação", "action_items", "[ ]"),
                    ("Destaques e citações", "quotes", "“"),
                ):
                    items = summary.get(key) or []
                    if not items:
                        continue
                    write_lines(lbl, role="bold", size=9.0, leading=13.0, color=COLOR_INK, indent=6.0)
                    for item in items:
                        txt = f'“{item}”' if bullet == "“" else f"{bullet}  {item}"
                        write_lines(txt, size=9.0, leading=13.0, color=COLOR_INK, indent=12.0)
            else:
                write_lines("Sem resumo disponível para este trabalho.", size=9.0, leading=13.0, color=COLOR_MUTED)

            w_mentions = work.get("mentions") or []
            if w_mentions:
                m_str = ", ".join(f"{m['keyword']} ({m['count']}×)" for m in w_mentions)
                write_lines(f"Keywords mencionadas: {m_str}", size=9.0, leading=13.0, color=COLOR_MUTED)

            y -= 6.0
            if idx < len(works):
                ensure_space(12.0)
                draw_rule(0.4)
                y -= 12.0

    return _finalize_pdf_pages(fonts, pages_cmds, f"Dossiê: {project_name}")


def _clock_str(seconds: float) -> str:
    total_s = max(0, round(float(seconds)))
    hours, rest = divmod(total_s, 3600)
    minutes, secs = divmod(rest, 60)
    if hours > 0:
        return f"{hours:02d}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"
