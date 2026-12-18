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
    render_csv,
    render_docx,
    render_md,
    render_pdf,
    render_txt,
)
from lauda.types import DiarizationInfo, SegmentInfo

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
    assert "[00:01:00.000 – 00:01:06.000] (sobreposta) Maria:" in txt
    plain = render_txt(data, times=False, speakers=False)
    assert plain == "\n".join(TEXTOS) + "\n"
    md = render_md(data)
    assert md.startswith("# Transcrição")
    assert "\\*markdown\\* \\_e\\_ \\<tags\\> \\| pipes" in md
    assert "**Ana**" in md and "`00:00:00.000 – 00:00:02.000`" in md
    assert "2:00" not in render_md(data, times=False)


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
    body = paragraphs[2:]  # título e lista de falantes
    assert len(body) == len(TEXTOS)
    for paragraph, text in zip(body, TEXTOS, strict=True):
        assert paragraph.endswith(text)
    assert body[0].startswith("00:00:00.000 – 00:00:02.000  Ana: ")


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
    assert "D83CDF99" in decompressed  # emoji 🎙 preservado no ToUnicode CMap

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
    assert [e["options"] for e in plano] == [{"times": True, "speakers": True}] * len(FORMATS)
    assert "pdf" in FORMATS
    with pytest.raises(ValueError, match="formato"):
        plan_mod.normalize_plan([{"content": "speech", "format": "rtf"}])
    with pytest.raises(ValueError, match="times"):
        plan_mod.normalize_plan([{"content": "speech", "format": "txt", "options": {"times": "sim"}}])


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
