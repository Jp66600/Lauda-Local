"""Transcrição fala a fala (RUN-32 / GI-36): TXT, Markdown, JSON, CSV, DOCX e PDF.

Cada fala é um segmento do resultado canônico (o mesmo `JobResult` revisado no
editor), com início, fim, falante e texto. Nada é fundido nem cortado: a ordem,
o texto integral e os tempos são os do resultado, para que a exportação não
perca nem duplique conteúdo.

Falantes:
- o id estável é o rótulo do segmento (`SPEAKER_00`, ou o nome dado no editor);
- identidades de voz (GI-33/34) só viram nome quando confirmadas ou revisadas;
  sugestões aparecem como "possível", convidados mantêm o rótulo anônimo;
- trecho sem falante sai como "Sem falante atribuído" — nunca é inventado.

Sobreposição: segmentos que começam antes do fim do anterior são mantidos na
ordem do resultado e marcados (`overlaps_previous`). DOCX (OOXML mínimo) e
PDF (`pdf_writer.py`) são gerados com a biblioteca padrão, sem dependência externa.
"""

from __future__ import annotations

import csv
import io
import json
import zipfile
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from .pdf_writer import render_speech_pdf
from .types import JobResult

SCHEMA = "lauda.speech"
SCHEMA_VERSION = 1
UNATTRIBUTED = "Sem falante atribuído"
FORMATS = ("txt", "md", "json", "csv", "docx", "pdf")


def _clock(seconds: float) -> str:
    total_ms = max(0, round(float(seconds) * 1000))
    hours, rest = divmod(total_ms, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    secs, ms = divmod(rest, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{ms:03d}"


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
        if speaker_id is not None and speaker_id not in speakers:
            speakers[speaker_id] = {"id": speaker_id, "display": display, "status": status,
                                    **({k: identities[speaker_id][k] for k in ("name", "similarity")} if speaker_id in identities else {})}
        turns.append({
            "index": index, "start": float(segment.start), "end": float(segment.end),
            "speaker_id": speaker_id, "speaker": display, "speaker_status": status,
            "text": segment.text,
            "overlaps_previous": previous_end is not None and float(segment.start) < previous_end,
        })
        previous_end = max(previous_end or 0.0, float(segment.end))
    return {
        "schema": SCHEMA, "version": SCHEMA_VERSION,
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


def _line_head(turn: dict[str, Any], times: bool, speakers: bool) -> str:
    parts = []
    if times:
        parts.append(f"[{_clock(turn['start'])} – {_clock(turn['end'])}]")
        if turn["overlaps_previous"]:
            parts.append("(sobreposta)")
    if speakers:
        parts.append(f"{turn['speaker']}:")
    return " ".join(parts)


def render_txt(data: dict[str, Any], *, times: bool = True, speakers: bool = True) -> str:
    lines = []
    for turn in data["turns"]:
        head = _line_head(turn, times, speakers)
        lines.append(f"{head} {turn['text']}" if head else turn["text"])
    return "\n".join(lines) + ("\n" if lines else "")


def _md_escape(text: str) -> str:
    return "".join("\\" + ch if ch in "\\`*_[]<>#|" else ch for ch in text)


def render_md(data: dict[str, Any], *, times: bool = True, speakers: bool = True) -> str:
    out = [f"# Transcrição — {_md_escape(data['source']['name'])}", ""]
    if speakers and data["speakers"]:
        out += ["## Falantes", ""] + [f"- {_md_escape(s['display'])}" for s in data["speakers"]] + [""]
    out += ["## Falas", ""]
    for turn in data["turns"]:
        head = []
        if times:
            head.append(f"`{_clock(turn['start'])} – {_clock(turn['end'])}`")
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


def _docx_run(text: str, *, bold: bool = False, mono: bool = False) -> str:
    props = ("<w:b/>" if bold else "") + ('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' if mono else "")
    pieces = text.split("\n")
    body = '<w:br/>'.join(f'<w:t xml:space="preserve">{_xml_text(piece)}</w:t>' for piece in pieces)
    return f"<w:r>{f'<w:rPr>{props}</w:rPr>' if props else ''}{body}</w:r>"


def render_docx(data: dict[str, Any], *, times: bool = True, speakers: bool = True) -> bytes:
    paragraphs = [f'<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>{_docx_run("Transcrição — " + data["source"]["name"])}</w:p>']
    if speakers and data["speakers"]:
        names = ", ".join(s["display"] for s in data["speakers"])
        paragraphs.append(f"<w:p>{_docx_run('Falantes: ', bold=True)}{_docx_run(names)}</w:p>")
    for turn in data["turns"]:
        runs = ""
        if times:
            runs += _docx_run(f"{_clock(turn['start'])} – {_clock(turn['end'])}  ", mono=True)
        if speakers:
            runs += _docx_run(f"{turn['speaker']}: ", bold=True)
        runs += _docx_run(turn["text"])
        paragraphs.append(f'<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>{runs}</w:p>')
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + "".join(paragraphs)
        + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>'
        "</w:body></w:document>"
    )
    styles = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault></w:docDefaults>'
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
        "</w:styles>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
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


def render_pdf(data: dict[str, Any], *, times: bool = True, speakers: bool = True) -> bytes:
    """Renderiza a transcrição fala a fala em PDF A4 paginado com fontes embutidas."""
    return render_speech_pdf(data, times=times, speakers=speakers)


def write_speech(path: Path, result: JobResult, fmt: str, *, times: bool = True, speakers: bool = True) -> Path:
    """Grava a transcrição fala a fala no formato pedido (gravação atômica)."""
    from .json_store import atomic_write_bytes

    data = build_turns(result)
    if fmt == "txt":
        payload = render_txt(data, times=times, speakers=speakers).encode("utf-8")
    elif fmt == "md":
        payload = render_md(data, times=times, speakers=speakers).encode("utf-8")
    elif fmt == "json":
        payload = render_json(data).encode("utf-8")
    elif fmt == "csv":
        payload = render_csv(data).encode("utf-8")
    elif fmt == "docx":
        payload = render_docx(data, times=times, speakers=speakers)
    elif fmt == "pdf":
        payload = render_pdf(data, times=times, speakers=speakers)
    else:
        raise ValueError(f"Formato de falas não suportado: {fmt!r}")
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_bytes(path, payload)
    return path
