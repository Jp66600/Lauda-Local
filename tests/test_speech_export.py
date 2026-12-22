"""RUN-32 / GI-36: transcrição fala a fala em TXT, Markdown, JSON, CSV, DOCX e PDF."""

from __future__ import annotations

import csv
import io
import json
import re
import time
import zipfile
import zlib
from pathlib import Path
from xml.etree import ElementTree

import pytest
from tests_helpers import make_result

from lauda import outputs as plan_mod
from lauda.config import JobOptions, OutputPaths
from lauda.desktop_services import run_task
from lauda.pipeline import _write_outputs
from lauda.serialize import read_json, write_json
from lauda.speech_export import (
    FORMATS,
    UNATTRIBUTED,
    build_turns,
    group_turns,
    human_clock,
    render_csv,
    render_docx,
    render_md,
    render_pdf,
    render_txt,
)
from lauda.types import DiarizationInfo, SegmentInfo, SummaryInfo

LONGO = "Palavra " * 400 + "fim."
TEXTOS = [
    'Olá, "pessoal"; vamos — começar? 🎙️',
    "Linha com vírgula, ponto e vírgula; e\nquebra de linha",
    "Trecho sem falante atribuído.",
    LONGO.strip(),
    "Sobreposição *markdown* _e_ <tags> | pipes",
]


def _result():
    result = make_result(" ".join(TEXTOS))
    result.segments = [
        SegmentInfo(id=0, start=0.0, end=2.0, text=TEXTOS[0], speaker="SPEAKER_00"),
        SegmentInfo(id=1, start=2.0, end=4.0, text=TEXTOS[1], speaker="SPEAKER_01"),
        SegmentInfo(id=2, start=4.0, end=5.0, text=TEXTOS[2], speaker=None),
        SegmentInfo(id=3, start=5.0, end=65.0, text=TEXTOS[3], speaker="SPEAKER_02"),
        SegmentInfo(id=4, start=60.0, end=66.0, text=TEXTOS[4], speaker="Maria"),
    ]
    result.diarization = DiarizationInfo(available=True, backend="ecapa", speaker_count=4, voice_matches=[
        {"speaker": "SPEAKER_00", "person_id": "ana", "name": "Ana", "similarity": 0.93, "status": "confirmed", "label": "Ana"},
        {"speaker": "SPEAKER_01", "person_id": "bia", "name": "Bia", "similarity": 0.71, "status": "suggestion", "label": "Convidado / SPEAKER_01"},
        {"speaker": "SPEAKER_02", "person_id": None, "name": None, "similarity": 0.2, "status": "guest", "label": "Convidado / SPEAKER_02"},
    ])
    return result


def test_falas_preservam_ordem_texto_tempos_e_identidades_sem_inventar():
    data = build_turns(_result())
    assert data["schema"] == "lauda.speech" and data["version"] == 1
    assert [t["text"] for t in data["turns"]] == TEXTOS
    assert [(t["start"], t["end"]) for t in data["turns"]] == [(0, 2), (2, 4), (4, 5), (5, 65), (60, 66)]
    assert [t["speaker"] for t in data["turns"]] == [
        "Ana", "SPEAKER_01 (possível: Bia)", UNATTRIBUTED, "Convidado / SPEAKER_02", "Maria",
    ]
    assert [t["speaker_status"] for t in data["turns"]] == ["confirmed", "suggestion", "unattributed", "guest", "named"]
    assert [t["overlaps_previous"] for t in data["turns"]] == [False, False, False, False, True]
    assert [s["id"] for s in data["speakers"]] == ["SPEAKER_00", "SPEAKER_01", "SPEAKER_02", "Maria"]


def test_um_falante_e_revisao_do_editor():
    result = _result()
    result.segments = result.segments[:1]
    result.diarization.voice_matches[0] = {**result.diarization.voice_matches[0], "status": "suggestion", "reviewed_name": "Ana Souza", "review_status": "accepted"}
    data = build_turns(result)
    assert [(t["speaker"], t["speaker_status"]) for t in data["turns"]] == [("Ana Souza", "reviewed")]


def test_txt_e_markdown_sem_perda_e_com_opcoes():
    data = build_turns(_result())
    txt = render_txt(data)
    for text in TEXTOS:
        assert txt.count(text) == 1
    assert "[01:00 – 01:06] (sobreposta) Maria:" in txt
    assert ".000" not in txt
    plain = render_txt(data, times=False, speakers=False)
    assert plain == "\n".join(TEXTOS) + "\n"
    md = render_md(data)
    assert md.startswith("# entrada\n")
    assert ".mp4" not in md.splitlines()[0] and ".wav" not in md.splitlines()[0]
    assert "\\*markdown\\* \\_e\\_ \\<tags\\> \\| pipes" in md
    assert "**Ana**" in md and "`00:00 – 00:02`" in md
    assert ".000" not in md
    assert "00:02" not in render_md(data, times=False)


def test_csv_tem_colunas_explicitas_e_escaping_correto():
    data = build_turns(_result())
    raw = render_csv(data)
    assert raw.startswith("﻿")
    rows = list(csv.reader(io.StringIO(raw.lstrip("﻿"), newline="")))
    assert rows[0] == ["indice", "inicio", "fim", "inicio_s", "fim_s", "falante_id", "falante", "situacao_falante", "sobreposta", "texto"]
    assert [row[-1] for row in rows[1:]] == TEXTOS
    assert rows[3][5] == "" and rows[3][6] == UNATTRIBUTED
    assert rows[5][8] == "sim"


def test_docx_e_um_pacote_valido_com_todo_o_texto():
    blob = render_docx(build_turns(_result()))
    with zipfile.ZipFile(io.BytesIO(blob)) as package:
        assert package.testzip() is None
        names = set(package.namelist())
        assert {"[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"} <= names
        root = ElementTree.fromstring(package.read("word/document.xml"))  # noqa: S314 - XML gerado pelo próprio teste
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    paragraphs = []
    for p in root.iter(f"{{{ns['w']}}}p"):
        parts = []
        for node in p.iter():
            if node.tag == f"{{{ns['w']}}}t":
                parts.append(node.text or "")
            elif node.tag == f"{{{ns['w']}}}br":
                parts.append("\n")
        paragraphs.append("".join(parts))
    assert paragraphs[0] == "entrada"
    assert "Transcrição" in paragraphs
    turn_paragraphs = paragraphs[paragraphs.index("Transcrição") + 1 :]
    assert len(turn_paragraphs) == len(TEXTOS)
    for paragraph, text in zip(turn_paragraphs, TEXTOS, strict=True):
        assert paragraph.endswith(text)
    assert turn_paragraphs[0].startswith("00:00 – 00:02  Ana: ")
    assert all(".000" not in p for p in paragraphs)


def _pdf_streams_text(blob: bytes) -> str:
    """Descompacta streams FlateDecode de um PDF para inspeção estrutural sem deps extras."""
    chunks: list[str] = []
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", blob, flags=re.DOTALL):
        raw = match.group(1)
        try:
            chunks.append(zlib.decompress(raw).decode("latin-1", errors="ignore"))
        except zlib.error:
            chunks.append(raw.decode("latin-1", errors="ignore"))
    return "\n".join(chunks)


def _fontset_supports_codepoint(codepoint: int) -> bool:
    from lauda.pdf_writer import _FontSet

    fonts = _FontSet()
    if fonts.regular is not None and fonts.regular.glyph_id(codepoint) is not None:
        return True
    sym = fonts._ensure_symbol()
    return sym is not None and sym.glyph_id(codepoint) is not None


def test_pdf_valido_multipagina_unicode_e_opcoes():
    data = build_turns(_result())
    # Adiciona turnos extras + URL longa sem espaços para forçar paginação e quebra por glifo.
    for i in range(25):
        data["turns"].append({
            "index": 5 + i,
            "start": 70.0 + i * 3,
            "end": 72.5 + i * 3,
            "speaker_id": "SPEAKER_00",
            "speaker": "Ana",
            "speaker_status": "confirmed",
            "overlaps_previous": False,
            "text": f"Turno extra {i}: https://exemplo.com/{'segmento' * 15} — acentuação PT-BR.",
        })
    blob = render_pdf(data)
    assert blob.startswith(b"%PDF-1.4") and blob.rstrip().endswith(b"%%EOF")
    assert blob.count(b"/Type /Page ") >= 2
    decompressed = _pdf_streams_text(blob)
    assert "/CIDInit /ProcSet findresource" in decompressed
    assert "2014" in decompressed  # travessão '—' preservado no ToUnicode CMap em qualquer fonte TTF
    if _fontset_supports_codepoint(0x1F399):
        assert "D83CDF99" in decompressed  # emoji 🎙 preservado quando fonte de símbolos cobre U+1F399

    no_times = render_pdf(build_turns(_result()), times=False, speakers=True)
    assert no_times.startswith(b"%PDF-1.4")
    no_speakers = render_pdf(build_turns(_result()), times=True, speakers=False)
    assert no_speakers.startswith(b"%PDF-1.4")


def test_reuniao_longa_2h_medicao_todos_formatos():
    """Mede tempo e integridade ao exportar reunião de 2 horas (1800 falas) nos 6 formatos."""
    result = make_result("Reunião longa")
    result.probe.duration = 7200.0
    result.segments = [
        SegmentInfo(
            id=i,
            start=i * 4.0,
            end=i * 4.0 + 3.8,
            text=f"Fala #{i}: alinhamento técnico sobre módulos, prazos e validação.",
            speaker=f"SPEAKER_{i % 5:02d}",
        )
        for i in range(1800)
    ]
    data = build_turns(result)
    assert len(data["turns"]) == 1800

    t0 = time.perf_counter()
    txt = render_txt(data)
    md = render_md(data)
    csv_raw = render_csv(data)
    docx_blob = render_docx(data)
    pdf_blob = render_pdf(data)
    elapsed = time.perf_counter() - t0

    assert elapsed < 10.0, f"Exportação de 2h demorou {elapsed:.2f}s"
    assert "Fala #1799:" in txt and "Fala \\#1799:" in md
    assert csv_raw.count("\n") >= 1801
    assert zipfile.ZipFile(io.BytesIO(docx_blob)).testzip() is None
    assert pdf_blob.startswith(b"%PDF-1.4") and pdf_blob.count(b"/Type /Page ") >= 20


def test_plano_aceita_falas_em_varios_formatos_incluindo_pdf():
    plano = plan_mod.normalize_plan([{"content": "speech", "format": f} for f in FORMATS])
    assert [e["options"] for e in plano] == [
        {"times": True, "speakers": True, "grouping": "grouped", "include_summary": True}
    ] * len(FORMATS)
    assert "pdf" in FORMATS
    with pytest.raises(ValueError, match="formato"):
        plan_mod.normalize_plan([{"content": "speech", "format": "rtf"}])
    with pytest.raises(ValueError, match="times"):
        plan_mod.normalize_plan([{"content": "speech", "format": "txt", "options": {"times": "sim"}}])
    with pytest.raises(ValueError, match="Agrupamento"):
        plan_mod.normalize_plan([{"content": "speech", "format": "txt", "options": {"grouping": "aleatorio"}}])
    with pytest.raises(ValueError, match="include_summary"):
        plan_mod.normalize_plan([{"content": "speech", "format": "txt", "options": {"include_summary": "sim"}}])


def test_agrupamento_de_turnos_e_resumo_executivo_no_topo_de_docx_pdf_md():
    assert human_clock(65) == "01:05"
    assert human_clock(3665) == "01:01:05"
    result = make_result("Bom dia pessoal. Vamos revisar o cronograma. Certo, combinado.")
    result.subject = "Alinhamento semanal de produto"
    result.source.name = "reuniao_produto.mp4"
    result.probe.duration = 4000.0
    result.segments = [
        SegmentInfo(id=0, start=0.0, end=2.0, text="Bom dia pessoal.", speaker="Ana"),
        SegmentInfo(id=1, start=2.5, end=5.0, text="Vamos revisar o cronograma.", speaker="Ana"),
        SegmentInfo(id=2, start=5.5, end=8.0, text="Certo, combinado com a equipe — ação! 🎙️", speaker="Bruno"),
        SegmentInfo(id=3, start=3660.0, end=3665.0, text="Encerrando após uma hora.", speaker="Bruno"),
    ]
    result.summary = SummaryInfo(
        available=True,
        provider="ollama",
        model="qwen3:8b",
        style="ata",
        summary="Equipe alinhou cronograma semanal.",
        topics=["Cronograma", "Entregas"],
        action_items=["Ana: enviar plano atualizado"],
        quotes=["Vamos revisar o cronograma."],
    )
    data = build_turns(result)
    assert data["title"] == "Alinhamento semanal de produto"
    grouped = group_turns(data["turns"])
    assert len(grouped) == 3  # Ana fundida, Bruno separado por pausa > 2s
    assert grouped[0]["text"] == "Bom dia pessoal. Vamos revisar o cronograma."
    assert grouped[0]["start"] == 0.0 and grouped[0]["end"] == 5.0
    assert grouped[1]["speaker"] == "Bruno" and grouped[2]["start"] == 3660.0

    md = render_md(data)
    assert md.startswith("# Alinhamento semanal de produto\n")
    assert ".mp4" not in md
    assert md.index("## Resumo executivo") < md.index("## Transcrição")
    assert "- [ ] Ana: enviar plano atualizado" in md
    assert "`00:00 – 00:05` **Ana**: Bom dia pessoal. Vamos revisar o cronograma." in md
    assert "`01:01:00 – 01:01:05` **Bruno**: Encerrando após uma hora." in md
    assert ".000" not in md
    md_exact = render_md(data, grouping="exact", include_summary=False)
    assert "## Resumo executivo" not in md_exact
    assert "`00:00 – 00:02` **Ana**: Bom dia pessoal." in md_exact

    docx_blob = render_docx(data)
    with zipfile.ZipFile(io.BytesIO(docx_blob)) as package:
        xml = package.read("word/document.xml").decode("utf-8")
    assert "Alinhamento semanal de produto" in xml and ".mp4" not in xml
    assert "Resumo executivo" in xml and "Itens de ação" in xml
    assert xml.index("Resumo executivo") < xml.index("Transcrição")
    assert "Bom dia pessoal. Vamos revisar o cronograma." in xml
    assert "01:01:00 – 01:01:05" in xml and ".000" not in xml

    pdf_blob = render_pdf(data)
    assert pdf_blob.startswith(b"%PDF-1.4") and pdf_blob.rstrip().endswith(b"%%EOF")
    streams = _pdf_streams_text(pdf_blob)
    assert "/ToUnicode" in pdf_blob.decode("latin-1", errors="ignore")
    assert "2014" in streams  # travessão '—' preservado
    if _fontset_supports_codepoint(0x1F399):
        assert "D83CDF99" in streams  # emoji 🎙 preservado quando fonte de símbolos cobre U+1F399
    # Granularidade exata preservada no JSON e CSV mesmo quando humano agrupa:
    assert len(data["turns"]) == 4
    assert len(list(csv.reader(io.StringIO(render_csv(data).lstrip("﻿"), newline="")))) == 5


def _seed(tmp_path: Path, plano: list[dict]) -> tuple[Path, OutputPaths]:
    job = tmp_path / "reuniao"
    work = job / ".arquivos"
    work.mkdir(parents=True)
    media = job / "reuniao.wav"
    media.write_bytes(b"RIFF")
    result = _result()
    result.source.path, result.source.name = str(media), media.name
    options = JobOptions(input_path=media, output_dir=tmp_path, output_plan=plano)
    result.processing.effective_options = options.to_dict()
    paths = OutputPaths(base_dir=work, stem="reuniao", job_dir=job, job_name="reuniao")
    _write_outputs(paths, result, options)
    result.outputs["zip"] = str(paths.archive)
    write_json(paths.data_json, result)
    return paths.data_json, paths


def test_varios_formatos_no_mesmo_job_e_reexportacao_apos_edicao(tmp_path: Path):
    plano = [{"content": "speech", "format": f} for f in FORMATS] + [{"content": "subtitles", "format": "srt"}]
    data_json, paths = _seed(tmp_path, plano)
    result = read_json(data_json)
    estados = {d["id"]: d["status"] for d in result.deliveries}
    assert estados == {**{f"speech.{f}": "done" for f in FORMATS}, "subtitles.srt": "done"}
    falas = {f: paths.base_dir / f"reuniao.falas.{f}" for f in FORMATS}
    assert json.loads(falas["json"].read_text(encoding="utf-8"))["turns"][0]["text"] == TEXTOS[0]

    response = run_task("edit-transcript", {
        "data_path": str(data_json), "expected_segment_count": 5,
        "speaker_renames": {"SPEAKER_02": "Carlos"},
        "edits": [{"index": 0, "id": 0, "text": "Texto revisado no editor.", "speaker": "SPEAKER_00"}],
    })
    assert response["ok"] is True
    txt = falas["txt"].read_text(encoding="utf-8")
    assert "Texto revisado no editor." in txt and TEXTOS[0] not in txt
    assert "Carlos:" in txt
    payload = json.loads(falas["json"].read_text(encoding="utf-8"))
    assert [t["text"] for t in payload["turns"]][1:] == TEXTOS[1:]
    assert falas["pdf"].read_bytes().startswith(b"%PDF-1.4")
    with zipfile.ZipFile(paths.archive) as package:
        nomes = package.namelist()
    assert sum(bool(re.search(r"\.falas\.(txt|md|json|csv|docx|pdf)$", n)) for n in nomes) == len(FORMATS)
