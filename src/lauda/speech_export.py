"""Transcrição e documentos para leitura humana (RUN-32 / GI-36 + RUN-39 / GI-43).

Exporta TXT, Markdown, JSON, CSV, DOCX e PDF a partir do resultado canônico
(`JobResult` revisado no editor):
- TXT, MD, DOCX e PDF usam por padrão o modo "Turnos agrupados (leitura)"
  (`grouping="grouped"`), fundindo segmentos consecutivos do mesmo falante
  separados por pausas curtas sem nunca misturar falantes nem perder/duplicar
  texto, e formatam horários limpos (`MM:SS` ou `HH:MM:SS`, sem milissegundos).
- O modo "Por trecho exato" (`grouping="exact"`) mantém um bloco por segmento
  para auditoria fina.
- JSON (`lauda.speech` v1) e CSV preservam sempre a granularidade exata por
  segmento.
- Quando há resumo disponível e `include_summary=True`, DOCX, PDF, MD e TXT
  apresentam cabeçalho limpo, participantes, Resumo executivo, Tópicos e
  Itens de ação no topo antes da transcrição.

DOCX (OOXML mínimo) e PDF (`pdf_writer.py`) são gerados com a biblioteca padrão,
sem dependência externa.
"""

from __future__ import annotations

import csv
import io
import json
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from .config import AUDIO_EXTENSIONS, VIDEO_EXTENSIONS
from .pdf_writer import render_speech_pdf
from .types import JobResult

SCHEMA = "lauda.speech"
SCHEMA_VERSION = 1
UNATTRIBUTED = "Sem falante atribuído"
FORMATS = ("txt", "md", "json", "csv", "docx", "pdf")
GROUPINGS = ("grouped", "exact")
DEFAULT_MAX_GAP = 2.0
DEFAULT_MAX_CHARS = 700


def _clock(seconds: float) -> str:
    total_ms = max(0, round(float(seconds) * 1000))
    hours, rest = divmod(total_ms, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    secs, ms = divmod(rest, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{ms:03d}"


def human_clock(seconds: float) -> str:
    """Horário limpo para leitura humana (`MM:SS` ou `HH:MM:SS`, sem milissegundos)."""
    total_s = max(0, round(float(seconds)))
    hours, rest = divmod(total_s, 3600)
    minutes, secs = divmod(rest, 60)
    if hours > 0:
        return f"{hours:02d}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


def _format_spoken_duration(seconds: float) -> str:
    total_s = max(0, round(float(seconds)))
    hours, rest = divmod(total_s, 3600)
    minutes, secs = divmod(rest, 60)
    if hours > 0:
        return f"{hours}h {minutes:02d}min" if secs == 0 else f"{hours}h {minutes:02d}min {secs:02d}s"
    if minutes > 0:
        return f"{minutes}min {secs:02d}s"
    return f"{secs}s"


def _clean_document_title(result: JobResult) -> str:
    raw = (result.subject or "").strip()
    if raw:
        candidate = Path(raw)
        if candidate.suffix.lower() in (AUDIO_EXTENSIONS | VIDEO_EXTENSIONS) and candidate.stem:
            return candidate.stem.strip()
        return raw
    name = (result.source.name or "").strip()
    if not name:
        return "Transcrição"
    stem = Path(name).stem.strip()
    return stem or name


def _format_display_date(result: JobResult) -> str:
    for raw in (result.processing.finished_at, result.source.modified_at):
        if not raw or not isinstance(raw, str):
            continue
        try:
            dt = datetime.fromisoformat(raw)
            if dt.hour == 0 and dt.minute == 0 and dt.second == 0:
                return dt.strftime("%d/%m/%Y")
            return dt.strftime("%d/%m/%Y %H:%M")
        except ValueError:
            continue
    return ""


def _identities(result: JobResult) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for match in result.diarization.voice_matches or []:
        speaker = match.get("speaker")
        if not isinstance(speaker, str):
            continue
        reviewed = match.get("reviewed_name")
        status = match.get("status")
        if reviewed:
            display, kind = str(reviewed), "reviewed"
        elif status == "confirmed" and match.get("name"):
            display, kind = str(match["name"]), "confirmed"
        elif status == "suggestion" and match.get("name"):
            display, kind = f"{speaker} (possível: {match['name']})", "suggestion"
        else:
            display, kind = str(match.get("label") or f"Convidado / {speaker}"), "guest"
        out[speaker] = {
            "display": display, "status": kind, "name": match.get("name"),
            "similarity": match.get("similarity"),
        }
    return out


def build_turns(result: JobResult) -> dict[str, Any]:
    """Estrutura canônica das falas, base de todos os formatos."""
    identities = _identities(result)
    speakers: dict[str, dict[str, Any]] = {}
    speaker_seconds: dict[str, float] = {}
    turns: list[dict[str, Any]] = []
    previous_end: float | None = None
    for index, segment in enumerate(result.segments):
        speaker_id = segment.speaker if segment.speaker else None
        if speaker_id is None:
            display, status = UNATTRIBUTED, "unattributed"
        elif speaker_id in identities:
            display, status = identities[speaker_id]["display"], identities[speaker_id]["status"]
        elif speaker_id.startswith("SPEAKER_"):
            display, status = speaker_id, "anonymous"
        else:
            display, status = speaker_id, "named"  # renomeado no editor
        seg_dur = max(0.0, float(segment.end) - float(segment.start))
        if speaker_id is not None:
            speaker_seconds[speaker_id] = speaker_seconds.get(speaker_id, 0.0) + seg_dur
            if speaker_id not in speakers:
                speakers[speaker_id] = {
                    "id": speaker_id,
                    "display": display,
                    "status": status,
                    **({k: identities[speaker_id][k] for k in ("name", "similarity")} if speaker_id in identities else {}),
                }
        turns.append({
            "index": index, "start": float(segment.start), "end": float(segment.end),
            "speaker_id": speaker_id, "speaker": display, "speaker_status": status,
            "text": segment.text,
            "overlaps_previous": previous_end is not None and float(segment.start) < previous_end,
        })
        previous_end = max(previous_end or 0.0, float(segment.end))

    total_spoken = sum(speaker_seconds.values())
    for spk_id, spk_info in speakers.items():
        secs = round(speaker_seconds.get(spk_id, 0.0), 3)
        spk_info["seconds"] = secs
        spk_info["ratio"] = round(secs / total_spoken, 4) if total_spoken > 0 else 0.0

    summary_payload: dict[str, Any] | None = None
    if result.summary.available and (
        (result.summary.summary or "").strip()
        or result.summary.topics
        or result.summary.action_items
        or result.summary.quotes
    ):
        summary_payload = {
            "available": True,
            "style": result.summary.style or "executivo",
            **({"template_name": result.summary.template_name} if result.summary.template_name else {}),
            "summary": (result.summary.summary or "").strip(),
            "topics": list(result.summary.topics),
            "action_items": list(result.summary.action_items),
            "quotes": list(result.summary.quotes),
        }

    payload: dict[str, Any] = {
        "schema": SCHEMA,
        "version": SCHEMA_VERSION,
        "title": _clean_document_title(result),
        "date": _format_display_date(result),
        "source": {"name": result.source.name, "sha256": result.source.sha256, "duration": result.probe.duration},
        "language": result.language.code,
        "speakers": list(speakers.values()),
        "turns": turns,
        "notes": {
            "unattributed": UNATTRIBUTED,
            "overlap": "Falas sobrepostas mantêm a ordem do resultado e são marcadas em overlaps_previous.",
            "identity": "Nomes só aparecem quando confirmados ou revisados; 'possível' indica sugestão não confirmada.",
        },
    }
    if summary_payload is not None:
        payload["summary"] = summary_payload
    return payload


def group_turns(
    turns: list[dict[str, Any]],
    *,
    max_gap: float = DEFAULT_MAX_GAP,
    max_chars: int = DEFAULT_MAX_CHARS,
) -> list[dict[str, Any]]:
    """Funde turnos consecutivos do mesmo falante separados por pausas curtas.

    Nunca mistura falantes diferentes e preserva integralmente o texto de todos
    os segmentos na mesma ordem, sem cortar nem duplicar conteúdo.
    """
    grouped: list[dict[str, Any]] = []
    for raw_turn in turns:
        turn = dict(raw_turn)
        text = str(turn.get("text", ""))
        if not grouped:
            grouped.append(turn)
            continue
        prev = grouped[-1]
        same_speaker = (prev.get("speaker_id"), prev.get("speaker")) == (turn.get("speaker_id"), turn.get("speaker"))
        gap = float(turn.get("start", 0.0)) - float(prev.get("end", 0.0))
        prev_text = str(prev.get("text", ""))
        needs_space = bool(
            prev_text and text and not prev_text[-1].isspace() and not text[0].isspace()
        )
        combined_len = len(prev_text) + (1 if needs_space else 0) + len(text)
        if (
            same_speaker
            and not turn.get("overlaps_previous")
            and gap <= max_gap
            and combined_len <= max_chars
        ):
            prev["text"] = f"{prev_text}{' ' if needs_space else ''}{text}"
            prev["end"] = max(float(prev.get("end", 0.0)), float(turn.get("end", 0.0)))
        else:
            grouped.append(turn)
    return grouped


def _select_turns(data: dict[str, Any], grouping: str) -> list[dict[str, Any]]:
    if grouping not in GROUPINGS:
        raise ValueError(f"Modo de agrupamento não suportado: {grouping!r}")
    turns = list(data.get("turns") or [])
    if grouping == "grouped":
        return group_turns(turns)
    return [dict(turn) for turn in turns]


def _doc_title(data: dict[str, Any]) -> str:
    explicit = str(data.get("title") or "").strip()
    if explicit:
        return explicit
    raw_name = str(data.get("source", {}).get("name") or "").strip()
    if not raw_name:
        return "Transcrição"
    stem = Path(raw_name).stem.strip()
    return stem or raw_name


def summary_heading(summary: dict[str, Any]) -> str:
    """Título da seção: o nome do template do usuário ou o título de sempre."""
    return str(summary.get("template_name") or "Resumo executivo")


def _summary_block(data: dict[str, Any], include_summary: bool) -> dict[str, Any] | None:
    if not include_summary:
        return None
    summary = data.get("summary")
    if not isinstance(summary, dict) or not summary.get("available"):
        return None
    return summary


def _meta_parts(data: dict[str, Any]) -> list[str]:
    parts: list[str] = []
    date_str = str(data.get("date") or "").strip()
    if date_str:
        parts.append(f"Data: {date_str}")
    duration = data.get("source", {}).get("duration")
    if isinstance(duration, (int, float)) and duration > 0:
        parts.append(f"Duração: {human_clock(float(duration))}")
    language = str(data.get("language") or "").strip()
    if language:
        parts.append(f"Idioma: {language}")
    return parts


def _speaker_label_with_stats(spk: dict[str, Any]) -> str:
    display = str(spk.get("display", ""))
    secs = spk.get("seconds")
    ratio = spk.get("ratio")
    if isinstance(secs, (int, float)) and secs > 0:
        pct = f"{float(ratio or 0.0) * 100:.1f}".replace(".", ",")
        return f"{display} — {_format_spoken_duration(float(secs))} ({pct}%)"
    return display


def _line_head(turn: dict[str, Any], times: bool, speakers: bool) -> str:
    parts = []
    if times:
        parts.append(f"[{human_clock(turn['start'])} – {human_clock(turn['end'])}]")
        if turn.get("overlaps_previous"):
            parts.append("(sobreposta)")
    if speakers:
        parts.append(f"{turn['speaker']}:")
    return " ".join(parts)


def render_txt(
    data: dict[str, Any],
    *,
    times: bool = True,
    speakers: bool = True,
    grouping: str = "grouped",
    include_summary: bool = True,
) -> str:
    turns = _select_turns(data, grouping)
    summary = _summary_block(data, include_summary)
    lines: list[str] = []
    if summary is not None:
        lines.append(_doc_title(data))
        meta = _meta_parts(data)
        if meta:
            lines.append(" | ".join(meta))
        if speakers and data.get("speakers"):
            lines.append("Participantes: " + ", ".join(_speaker_label_with_stats(s) for s in data["speakers"]))
        lines.append("")
        if summary.get("summary"):
            lines += [summary_heading(summary).upper(), str(summary["summary"]), ""]
        if summary.get("topics"):
            lines += ["TÓPICOS PRINCIPAIS"] + [f"- {t}" for t in summary["topics"]] + [""]
        if summary.get("action_items"):
            lines += ["ITENS DE AÇÃO"] + [f"[ ] {a}" for a in summary["action_items"]] + [""]
        if summary.get("quotes"):
            lines += ["CITAÇÕES"] + [f'"{q}"' for q in summary["quotes"]] + [""]
        lines += ["TRANSCRIÇÃO", ""]
    for turn in turns:
        head = _line_head(turn, times, speakers)
        lines.append(f"{head} {turn['text']}" if head else turn["text"])
    return "\n".join(lines) + ("\n" if lines else "")


def _md_escape(text: str) -> str:
    return "".join("\\" + ch if ch in "\\`*_[]<>#|" else ch for ch in text)


def render_md(
    data: dict[str, Any],
    *,
    times: bool = True,
    speakers: bool = True,
    grouping: str = "grouped",
    include_summary: bool = True,
) -> str:
    turns = _select_turns(data, grouping)
    summary = _summary_block(data, include_summary)
    title = _doc_title(data)
    out = [f"# {_md_escape(title)}", ""]
    meta = _meta_parts(data)
    if meta:
        out += [" · ".join(_md_escape(part) for part in meta), ""]
    if speakers and data.get("speakers"):
        out += ["## Participantes", ""] + [
            f"- {_md_escape(_speaker_label_with_stats(s))}" for s in data["speakers"]
        ] + [""]
    if summary is not None:
        out += [f"## {_md_escape(summary_heading(summary))}", ""]
        if summary.get("summary"):
            out += [_md_escape(str(summary["summary"])), ""]
        if summary.get("topics"):
            out += ["### Tópicos principais", ""] + [f"- {_md_escape(str(t))}" for t in summary["topics"]] + [""]
        if summary.get("action_items"):
            out += ["### Itens de ação", ""] + [f"- [ ] {_md_escape(str(a))}" for a in summary["action_items"]] + [""]
        if summary.get("quotes"):
            out += ["### Citações", ""] + [f"> {_md_escape(str(q))}" for q in summary["quotes"]] + [""]
    out += ["## Transcrição", ""]
    for turn in turns:
        head = []
        if times:
            head.append(f"`{human_clock(turn['start'])} – {human_clock(turn['end'])}`")
            if turn.get("overlaps_previous"):
                head.append("*(sobreposta)*")
        if speakers:
            head.append(f"**{_md_escape(turn['speaker'])}**")
        text = _md_escape(turn["text"]).replace("\n", "  \n")
        out.append(f"{' '.join(head)}: {text}" if head else text)
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def render_json(data: dict[str, Any]) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def render_csv(data: dict[str, Any]) -> str:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\r\n", quoting=csv.QUOTE_MINIMAL)
    writer.writerow(["indice", "inicio", "fim", "inicio_s", "fim_s", "falante_id", "falante", "situacao_falante", "sobreposta", "texto"])
    for turn in data["turns"]:
        writer.writerow([
            turn["index"], _clock(turn["start"]), _clock(turn["end"]), f"{turn['start']:.3f}", f"{turn['end']:.3f}",
            turn["speaker_id"] or "", turn["speaker"], turn["speaker_status"],
            "sim" if turn["overlaps_previous"] else "não", turn["text"],
        ])
    # BOM: o Excel no Windows só reconhece UTF-8 (acentos) com ele.
    return "﻿" + buffer.getvalue()


def _xml_text(text: str) -> str:
    # Remove caracteres de controle que o XML 1.0 não aceita (exceto tab/quebra).
    clean = "".join(ch for ch in text if ch in "\t\n" or ord(ch) >= 32)
    return escape(clean)


def _docx_run(
    text: str,
    *,
    bold: bool = False,
    italic: bool = False,
    mono: bool = False,
    color: str | None = None,
    size_half_pt: int | None = None,
) -> str:
    props = ""
    if bold:
        props += "<w:b/>"
    if italic:
        props += "<w:i/>"
    if mono:
        props += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>'
    if color:
        props += f'<w:color w:val="{color}"/>'
    if size_half_pt is not None:
        props += f'<w:sz w:val="{size_half_pt}"/><w:szCs w:val="{size_half_pt}"/>'
    pieces = text.split("\n")
    body = '<w:br/>'.join(f'<w:t xml:space="preserve">{_xml_text(piece)}</w:t>' for piece in pieces)
    return f"<w:r>{f'<w:rPr>{props}</w:rPr>' if props else ''}{body}</w:r>"


def _docx_heading(text: str, style: str = "Heading1") -> str:
    return f'<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr>{_docx_run(text)}</w:p>'


def _docx_participants_table(speakers_list: list[dict[str, Any]]) -> str:
    border = 'w:val="single" w:sz="4" w:space="0" w:color="D6DAE3"'
    tbl_pr = (
        '<w:tblPr><w:tblW w:w="9638" w:type="dxa"/>'
        f'<w:tblBorders><w:top {border}/><w:bottom {border}/><w:insideH {border}/>'
        '<w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders>'
        '<w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/>'
        '<w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>'
    )
    grid = '<w:tblGrid><w:gridCol w:w="5200"/><w:gridCol w:w="2400"/><w:gridCol w:w="2038"/></w:tblGrid>'

    def _cell(content: str, *, shading: str | None = None, width: int = 3000) -> str:
        shd = f'<w:shd w:val="clear" w:color="auto" w:fill="{shading}"/>' if shading else ""
        return f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>{shd}</w:tcPr>{content}</w:tc>'

    header_row = (
        "<w:tr>"
        + _cell(f"<w:p>{_docx_run('Participante', bold=True, color='12151C', size_half_pt=20)}</w:p>", shading="F1F5F9", width=5200)
        + _cell(f"<w:p>{_docx_run('Tempo de fala', bold=True, color='12151C', size_half_pt=20)}</w:p>", shading="F1F5F9", width=2400)
        + _cell(f"<w:p>{_docx_run('Participação', bold=True, color='12151C', size_half_pt=20)}</w:p>", shading="F1F5F9", width=2038)
        + "</w:tr>"
    )
    rows = [header_row]
    for spk in speakers_list:
        secs = spk.get("seconds")
        ratio = spk.get("ratio")
        dur_str = _format_spoken_duration(float(secs)) if isinstance(secs, (int, float)) and secs > 0 else "—"
        pct_str = f"{float(ratio or 0.0) * 100:.1f}%".replace(".", ",") if isinstance(secs, (int, float)) and secs > 0 else "—"
        rows.append(
            "<w:tr>"
            + _cell(f"<w:p>{_docx_run(str(spk.get('display', '')), bold=True, color='1E6B65', size_half_pt=20)}</w:p>", width=5200)
            + _cell(f"<w:p>{_docx_run(dur_str, color='4B5563', size_half_pt=20)}</w:p>", width=2400)
            + _cell(f"<w:p>{_docx_run(pct_str, color='4B5563', size_half_pt=20)}</w:p>", width=2038)
            + "</w:tr>"
        )
    return f"<w:tbl>{tbl_pr}{grid}{''.join(rows)}</w:tbl>"


def pack_docx(blocks: list[str], *, lang: str = "pt-BR") -> bytes:
    """Empacota blocos WordprocessingML em um arquivo `.docx` (OOXML válido)."""
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + "".join(blocks)
        + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>'
        "</w:body></w:document>"
    )
    styles = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f'<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:color w:val="12151C"/><w:lang w:val="{_xml_text(lang)}"/></w:rPr></w:rPrDefault></w:docDefaults>'
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="12151C"/></w:rPr></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="D6DAE3"/></w:pBdr></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1E6B65"/></w:rPr></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="Heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="140" w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="12151C"/></w:rPr></w:style>'
        "</w:styles>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        "</Relationships>"
    )
    doc_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        "</Relationships>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as package:
        package.writestr("[Content_Types].xml", content_types)
        package.writestr("_rels/.rels", rels)
        package.writestr("word/document.xml", document)
        package.writestr("word/styles.xml", styles)
        package.writestr("word/_rels/document.xml.rels", doc_rels)
    return buffer.getvalue()


def render_docx(
    data: dict[str, Any],
    *,
    times: bool = True,
    speakers: bool = True,
    grouping: str = "grouped",
    include_summary: bool = True,
) -> bytes:
    turns = _select_turns(data, grouping)
    summary = _summary_block(data, include_summary)
    title = _doc_title(data)
    blocks: list[str] = [
        f'<w:p><w:pPr><w:pStyle w:val="Title"/><w:spacing w:after="60"/></w:pPr>{_docx_run(title)}</w:p>'
    ]
    meta = _meta_parts(data)
    if meta:
        blocks.append(
            '<w:p><w:pPr><w:spacing w:after="160"/>'
            '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="D6DAE3"/></w:pBdr></w:pPr>'
            + _docx_run("  ·  ".join(meta), color="4B5563", size_half_pt=19)
            + "</w:p>"
        )
    if speakers and data.get("speakers"):
        blocks.append(_docx_heading("Participantes", "Heading1"))
        blocks.append(_docx_participants_table(data["speakers"]))
        blocks.append('<w:p><w:pPr><w:spacing w:after="80"/></w:pPr></w:p>')

    if summary is not None:
        blocks.append(_docx_heading(summary_heading(summary), "Heading1"))
        if summary.get("summary"):
            for para in str(summary["summary"]).split("\n"):
                if para.strip():
                    blocks.append(
                        f'<w:p><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr>{_docx_run(para.strip(), color="12151C")}</w:p>'
                    )
        if summary.get("topics"):
            blocks.append(_docx_heading("Tópicos principais", "Heading2"))
            for topic in summary["topics"]:
                blocks.append(
                    f'<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:after="80"/></w:pPr>{_docx_run("•  " + str(topic), color="12151C")}</w:p>'
                )
        if summary.get("action_items"):
            blocks.append(_docx_heading("Itens de ação", "Heading2"))
            for item in summary["action_items"]:
                blocks.append(
                    f'<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:after="80"/></w:pPr>{_docx_run("☐  " + str(item), color="12151C")}</w:p>'
                )
        if summary.get("quotes"):
            blocks.append(_docx_heading("Citações", "Heading2"))
            for quote in summary["quotes"]:
                blocks.append(
                    f'<w:p><w:pPr><w:ind w:left="360"/><w:spacing w:after="80"/></w:pPr>{_docx_run(f"“{quote}”", italic=True, color="4B5563")}</w:p>'
                )

    blocks.append(_docx_heading("Transcrição", "Heading1"))
    for turn in turns:
        head_runs = ""
        if times:
            head_runs += _docx_run(f"{human_clock(turn['start'])} – {human_clock(turn['end'])}", mono=True, color="4B5563", size_half_pt=18)
            if turn.get("overlaps_previous"):
                head_runs += _docx_run("  (sobreposta)", bold=True, color="B26A00", size_half_pt=18)
            if speakers:
                head_runs += _docx_run("  ", size_half_pt=18)
        if speakers:
            head_runs += _docx_run(f"{turn['speaker']}: ", bold=True, color="1E6B65")
        elif head_runs:
            head_runs += _docx_run("  ")
        body_run = _docx_run(turn["text"], color="12151C")
        blocks.append(
            f'<w:p><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr>{head_runs}{body_run}</w:p>'
        )

    return pack_docx(blocks)


def render_pdf(
    data: dict[str, Any],
    *,
    times: bool = True,
    speakers: bool = True,
    grouping: str = "grouped",
    include_summary: bool = True,
) -> bytes:
    """Renderiza a transcrição em PDF A4 paginado com fontes embutidas."""
    turns = _select_turns(data, grouping)
    prepared = {**data, "turns": turns}
    return render_speech_pdf(prepared, times=times, speakers=speakers, include_summary=include_summary)


def write_speech(
    path: Path,
    result: JobResult,
    fmt: str,
    *,
    times: bool = True,
    speakers: bool = True,
    grouping: str = "grouped",
    include_summary: bool = True,
) -> Path:
    """Grava a transcrição no formato pedido (gravação atômica)."""
    from .json_store import atomic_write_bytes

    data = build_turns(result)
    if fmt == "txt":
        payload = render_txt(data, times=times, speakers=speakers, grouping=grouping, include_summary=include_summary).encode("utf-8")
    elif fmt == "md":
        payload = render_md(data, times=times, speakers=speakers, grouping=grouping, include_summary=include_summary).encode("utf-8")
    elif fmt == "json":
        payload = render_json(data).encode("utf-8")
    elif fmt == "csv":
        payload = render_csv(data).encode("utf-8")
    elif fmt == "docx":
        payload = render_docx(data, times=times, speakers=speakers, grouping=grouping, include_summary=include_summary)
    elif fmt == "pdf":
        payload = render_pdf(data, times=times, speakers=speakers, grouping=grouping, include_summary=include_summary)
    else:
        raise ValueError(f"Formato de falas não suportado: {fmt!r}")
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_bytes(path, payload)
    return path
