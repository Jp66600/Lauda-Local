"""Testes do Dossiê do Projeto em Markdown, DOCX OOXML e PDF puro (GI-79 / RUN-75)."""

from __future__ import annotations

import io
import json
import os
import re
import subprocess
import sys
import zipfile
import zlib
from pathlib import Path
from xml.etree import ElementTree

import pytest

from lauda import project_dossier, projects


def _extract_docx_paragraphs(blob: bytes) -> list[str]:
    with zipfile.ZipFile(io.BytesIO(blob)) as package:
        assert package.testzip() is None
        names = set(package.namelist())
        assert {"[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"} <= names
        root = ElementTree.fromstring(package.read("word/document.xml"))  # noqa: S314 - XML gerado pelo próprio teste
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    paragraphs: list[str] = []
    for p in root.iter(f"{{{ns['w']}}}p"):
        parts: list[str] = []
        for node in p.iter():
            if node.tag == f"{{{ns['w']}}}t":
                parts.append(node.text or "")
            elif node.tag == f"{{{ns['w']}}}br":
                parts.append("\n")
        text = "".join(parts)
        if text:
            paragraphs.append(text)
    return paragraphs


def _extract_pdf_text(blob: bytes) -> str:
    """Extrai texto legível dos streams PDF decodificando CMap ToUnicode ou WinAnsi."""
    assert blob.startswith(b"%PDF-1.4")
    assert blob.rstrip().endswith(b"%%EOF")
    streams: list[str] = []
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", blob, flags=re.DOTALL):
        raw = match.group(1)
        try:
            streams.append(zlib.decompress(raw).decode("latin-1", errors="ignore"))
        except zlib.error:
            streams.append(raw.decode("latin-1", errors="ignore"))

    gid_to_unicode: dict[str, str] = {}
    for stream in streams:
        if "beginbfchar" not in stream:
            continue
        for bf_match in re.finditer(r"<([0-9A-Fa-f]{4})>\s+<([0-9A-Fa-f]+)>", stream):
            gid_hex = bf_match.group(1).upper()
            uni_bytes = bytes.fromhex(bf_match.group(2))
            gid_to_unicode[gid_hex] = uni_bytes.decode("utf-16-be", errors="replace")

    lines: list[str] = []
    for stream in streams:
        if "BT" not in stream or "Tj" not in stream:
            continue
        for tj_match in re.finditer(r"<([0-9A-Fa-f]+)>\s*Tj|\(([^()]*)\)\s*Tj", stream):
            if tj_match.group(1):
                hex_str = tj_match.group(1).upper()
                chars = [
                    gid_to_unicode.get(hex_str[i : i + 4], "?")
                    for i in range(0, len(hex_str), 4)
                ]
                lines.append("".join(chars))
            elif tj_match.group(2) is not None:
                lines.append(tj_match.group(2))
    return "\n".join(lines)


def _seed_work(
    root: Path,
    folder_name: str,
    stem: str,
    payload: dict,
) -> Path:
    meta_dir = root / folder_name / ".lauda"
    meta_dir.mkdir(parents=True, exist_ok=True)
    data_path = meta_dir / f"{stem}.data.json"
    data_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return data_path


def _sample_project() -> dict:
    return {
        "id": "proj-lybber",
        "name": "Lybber & Produto",
        "description": "Reuniões semanais de alinhamento e entregas.",
        "keywords": ["Lybber", "Dashfull", "ORÇAMENTO", "TermoSemMencao"],
        "replacements": [{"wrong": "Líber", "right": "Lybber"}],
        "meeting_preset_id": None,
    }


def _seed_dataset(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, dict]:
    profile_dir = tmp_path / "profile"
    out_dir = tmp_path / "out"
    profile_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(profile_dir))

    saved = projects.change(
        "save-project",
        {
            "name": "Lybber & Produto",
            "description": "Reuniões semanais de alinhamento e entregas.",
            "keywords": ["Lybber", "Dashfull", "ORÇAMENTO", "TermoSemMencao"],
            "replacements": [{"wrong": "Líber", "right": "Lybber"}],
            "meeting_preset_id": None,
        },
    )
    proj = saved["projects"][0]
    other_saved = projects.change(
        "save-project",
        {
            "name": "Projeto Externo",
            "description": "Outro projeto isolado.",
            "keywords": ["Externo"],
            "replacements": [],
            "meeting_preset_id": None,
        },
    )
    other_proj = other_saved["projects"][1]

    # Trabalho 1 (mais recente cronologicamente, mas criado antes): completo com resumo, decisões, ações, falantes e menções.
    _seed_work(
        out_dir,
        "reuniao_15-12-2026",
        "reuniao2",
        {
            "schema_version": 1,
            "subject": "Revisão de Sprint Lybber",
            "file_stem": "reuniao2",
            "source": {
                "name": "sprint-lybber.mp4",
                "path": str(tmp_path / "sprint-lybber.mp4"),
                "size_bytes": 1024,
                "size_human": "1 KB",
                "sha256": "b" * 64,
                "modified_at": "2026-12-15T14:30:00-03:00",
            },
            "probe": {"duration": 120.0},
            "processing": {"finished_at": "2026-12-15T14:40:00-03:00"},
            "language": {"code": "pt"},
            "diarization": {
                "available": True,
                "voice_matches": [
                    {"speaker": "SPEAKER_00", "name": "Ana Silva", "status": "confirmed", "label": "Ana Silva"},
                ],
            },
            "segments": [
                {"id": 0, "start": 5.0, "end": 65.0, "speaker": "SPEAKER_00", "text": "A entrega da Lybber com Dashfull ficou pronta."},
                {"id": 1, "start": 65.0, "end": 120.0, "speaker": "Bruno", "text": "Vamos aprovar o ORÇAMENTO ainda hoje."},
            ],
            "summary": {
                "available": True,
                "style": "ata",
                "template_name": "Ata Executiva",
                "summary": "Equipe alinhou a entrega do módulo Dashfull e aprovou o orçamento.",
                "topics": ["Integração Dashfull", "Aprovação financeira"],
                "decisions": ["Manter cronograma para sexta-feira"],
                "action_items": ["Ana envia build final até 18h", "Bruno publica notas da versão"],
                "quotes": ["A entrega da Lybber com Dashfull ficou pronta."],
            },
            "project": proj,
            "project_mentions": [
                {
                    "keyword": "Lybber",
                    "count": 1,
                    "timestamps": [5.0],
                    "occurrences": [{"segment_index": 0, "start": 5.0, "end": 65.0, "speaker": "SPEAKER_00", "count": 1, "excerpt": "A entrega da Lybber..."}],
                },
                {
                    "keyword": "Dashfull",
                    "count": 1,
                    "timestamps": [5.0],
                    "occurrences": [{"segment_index": 0, "start": 5.0, "end": 65.0, "speaker": "SPEAKER_00", "count": 1, "excerpt": "A entrega da Lybber..."}],
                },
                {
                    "keyword": "ORÇAMENTO",
                    "count": 1,
                    "timestamps": [65.0],
                    "occurrences": [{"segment_index": 1, "start": 65.0, "end": 120.0, "speaker": "Bruno", "count": 1, "excerpt": "Vamos aprovar o ORÇAMENTO..."}],
                },
            ],
        },
    )

    # Trabalho 2 (mais antigo dentro de dezembro): SEM resumo e SEM falantes, e sem project_mentions pré-calculado.
    _seed_work(
        out_dir,
        "gravacao_05-12-2026",
        "nota1",
        {
            "schema_version": 1,
            "subject": "Nota rápida sem resumo",
            "file_stem": "nota1",
            "source": {
                "name": "nota1.wav",
                "path": str(tmp_path / "nota1.wav"),
                "size_bytes": 512,
                "size_human": "512 B",
                "sha256": "a" * 64,
                "modified_at": "2026-12-05T09:00:00-03:00",
            },
            "probe": {"duration": 45.0},
            "language": {"code": "pt"},
            "segments": [
                {"id": 0, "start": 2.0, "end": 15.0, "speaker": None, "text": "Lembrete rápido sobre Lybber e Dashfull."},
            ],
            "summary": {"available": False},
            "project": proj,
        },
    )

    # Trabalho 3 (em novembro — fora do filtro de dezembro).
    _seed_work(
        out_dir,
        "kickoff_10-11-2026",
        "kickoff",
        {
            "schema_version": 1,
            "subject": "Kickoff Novembro",
            "file_stem": "kickoff",
            "source": {"name": "kickoff.wav", "modified_at": "2026-11-10T10:00:00-03:00"},
            "probe": {"duration": 60.0},
            "segments": [{"id": 0, "start": 0.0, "end": 10.0, "speaker": "Ana", "text": "Kickoff inicial."}],
            "summary": {"available": True, "summary": "Resumo de novembro.", "action_items": ["Item de novembro"]},
            "project": proj,
        },
    )

    # Trabalho de outro projeto (nunca deve vazar no dossiê).
    _seed_work(
        out_dir,
        "alheio_12-12-2026",
        "alheio",
        {
            "schema_version": 1,
            "subject": "Reunião Secreta Externa",
            "file_stem": "alheio",
            "source": {"name": "alheio.wav", "modified_at": "2026-12-12T10:00:00-03:00"},
            "probe": {"duration": 30.0},
            "segments": [{"id": 0, "start": 0.0, "end": 10.0, "speaker": "Carlos", "text": "Conteúdo exclusivo externo."}],
            "summary": {"available": True, "summary": "Segredo externo.", "action_items": ["Ação secreta externa"]},
            "project": other_proj,
        },
    )

    return out_dir, proj


def test_dossie_projeto_agrega_ordem_cronologica_periodo_e_trata_ausencias(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    out_dir, proj = _seed_dataset(tmp_path, monkeypatch)

    # Período completo (3 trabalhos do projeto, ordenados cronologicamente: nov -> 05/12 -> 15/12).
    full = project_dossier.build_project_dossier(proj["id"], roots=[out_dir], include_history=False)
    assert full["total_works"] == 3
    assert [w["title"] for w in full["works"]] == [
        "Kickoff Novembro",
        "Nota rápida sem resumo",
        "Revisão de Sprint Lybber",
    ]
    assert full["total_duration_seconds"] == 225.0
    assert "Reunião Secreta Externa" not in [w["title"] for w in full["works"]]

    # Filtro de período dezembro/2026 exclui novembro.
    dec = project_dossier.build_project_dossier(
        proj["id"],
        roots=[out_dir],
        date_from="2026-12-01",
        date_to="2026-12-31",
        include_history=False,
    )
    assert dec["total_works"] == 2
    assert dec["works_with_summary"] == 1
    assert dec["total_duration_seconds"] == 165.0
    assert dec["period_label"] == "01/12/2026 a 31/12/2026"
    assert [w["title"] for w in dec["works"]] == [
        "Nota rápida sem resumo",
        "Revisão de Sprint Lybber",
    ]

    # Trabalho sem resumo e sem falantes é preservado sem invenção de dados.
    no_sum = dec["works"][0]
    assert no_sum["speakers"] == []
    assert no_sum["summary"]["available"] is False
    # Detecção automática de keywords quando project_mentions não estava salvo.
    assert {m["keyword"]: m["count"] for m in no_sum["mentions"]} == {"Lybber": 1, "Dashfull": 1}

    # Trabalho completo resolve SPEAKER_00 -> Ana Silva e preserva ações/decisões.
    complete = dec["works"][1]
    assert [s["display"] for s in complete["speakers"]] == ["Ana Silva", "Bruno"]
    assert dec["total_actions"] == 3  # 2 action_items + 1 decision

    kw_by_name = {entry["keyword"]: entry for entry in dec["keyword_map"]}
    assert kw_by_name["Lybber"]["total_count"] == 2
    assert kw_by_name["Lybber"]["work_count"] == 2
    assert kw_by_name["Dashfull"]["total_count"] == 2
    assert kw_by_name["ORÇAMENTO"]["total_count"] == 1
    assert kw_by_name["TermoSemMencao"]["total_count"] == 0


def test_dossie_renderiza_e_valida_leitura_de_md_docx_e_pdf(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    out_dir, proj = _seed_dataset(tmp_path, monkeypatch)
    dossier = project_dossier.build_project_dossier(
        proj["id"],
        roots=[out_dir],
        date_from="2026-12-01",
        date_to="2026-12-31",
        include_history=False,
    )

    md_path = project_dossier.write_project_dossier(tmp_path / "export" / "dossie.md", dossier, "md")
    docx_path = project_dossier.write_project_dossier(tmp_path / "export" / "dossie.docx", dossier, "docx")
    pdf_path = project_dossier.write_project_dossier(tmp_path / "export" / "dossie.pdf", dossier, "pdf")

    # 1) Markdown
    md_text = md_path.read_text(encoding="utf-8")
    assert "# Dossiê do Projeto: Lybber & Produto" in md_text
    assert "## Síntese de itens de ação e decisões" in md_text
    assert "Ana envia build final até 18h" in md_text
    assert "Manter cronograma para sexta-feira" in md_text
    assert "## Mapa de menções de keywords" in md_text
    assert "ORÇAMENTO" in md_text
    assert "Nota rápida sem resumo" in md_text
    assert "Sem resumo disponível para este trabalho." in md_text
    assert "sem falantes atribuídos" in md_text
    assert "Segredo externo" not in md_text

    # 2) DOCX OOXML
    paragraphs = _extract_docx_paragraphs(docx_path.read_bytes())
    docx_joined = "\n".join(paragraphs)
    assert "Dossiê do Projeto: Lybber & Produto" in docx_joined
    assert "Síntese de itens de ação e decisões" in docx_joined
    assert "Ana envia build final até 18h" in docx_joined
    assert "Manter cronograma para sexta-feira" in docx_joined
    assert "Mapa de menções de keywords" in docx_joined
    assert "Nota rápida sem resumo" in docx_joined
    assert "Revisão de Sprint Lybber" in docx_joined
    assert "Sem resumo disponível para este trabalho." in docx_joined
    assert "Segredo externo" not in docx_joined

    # 3) PDF com extração real de texto via ToUnicode/WinAnsi
    pdf_text = _extract_pdf_text(pdf_path.read_bytes())
    assert "Lybber & Produto" in pdf_text
    assert "Ana envia build final" in pdf_text
    assert "ORÇAMENTO" in pdf_text
    assert "Nota rápida sem resumo" in pdf_text
    assert "Revisão de Sprint Lybber" in pdf_text
    assert "Sem resumo disponível para este trabalho." in pdf_text
    assert "Segredo externo" not in pdf_text


def test_dossie_periodo_vazio_snapshot_orfao_validacoes_e_ponte_cli(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    out_dir, proj = _seed_dataset(tmp_path, monkeypatch)

    # Período sem trabalhos gera os 3 formatos sem falha nem invenção.
    empty = project_dossier.build_project_dossier(
        proj["id"],
        roots=[out_dir],
        date_from="2025-01-01",
        date_to="2025-01-31",
        include_history=False,
    )
    assert empty["total_works"] == 0
    assert "Nenhum trabalho encontrado" in project_dossier.render_dossier_md(empty)
    assert _extract_docx_paragraphs(project_dossier.render_dossier_docx(empty))
    assert "Nenhum trabalho encontrado" in _extract_pdf_text(project_dossier.render_dossier_pdf(empty))

    # Exclui o projeto de projects.json: trabalhos existentes com snapshot continuam exportáveis.
    projects.change("delete-project", {"id": proj["id"]})
    orphan = project_dossier.build_project_dossier(proj["id"], roots=[out_dir], include_history=False)
    assert orphan["project"]["name"] == "Lybber & Produto"
    assert orphan["total_works"] == 3

    # A ponte não grava arquivo sem trabalhos, e a checagem prévia nunca grava.
    target = tmp_path / "vazio.pdf"
    request = {"project_id": proj["id"], "format": "pdf", "target_path": str(target), "roots": [str(out_dir)], "include_history": False}
    january = {"date_from": "2025-01-01", "date_to": "2025-01-31"}
    assert project_dossier.export_project_dossier_task({**request, **january}) == {"ok": True, "empty": True, "work_count": 0}
    del request["target_path"]
    assert project_dossier.export_project_dossier_task({**request, "check_only": True}) == {"ok": True, "empty": False, "work_count": 3}
    with pytest.raises(ValueError, match="destino obrigatório"):
        project_dossier.export_project_dossier_task(request)
    assert not target.exists()

    # Validações de datas, projeto inexistente e formato inválido.
    with pytest.raises(ValueError, match="posterior"):
        project_dossier.build_project_dossier(proj["id"], roots=[out_dir], date_from="2026-12-20", date_to="2026-12-01")
    with pytest.raises(ValueError, match="inválida"):
        project_dossier.build_project_dossier(proj["id"], roots=[out_dir], date_from="20/12/2026")
    with pytest.raises(ValueError, match="Projeto não encontrado"):
        project_dossier.build_project_dossier("nao-existe", roots=[out_dir], include_history=False)
    with pytest.raises(ValueError, match="não suportado"):
        project_dossier.write_project_dossier(tmp_path / "out.txt", orphan, "txt")

    # Ponte real via subprocesso `python -m lauda.electron_bridge project-dossier`.
    req_file = tmp_path / "dossier_req.json"
    out_pdf = tmp_path / "cli_dossie.pdf"
    req_file.write_text(
        json.dumps(
            {
                "project_id": proj["id"],
                "format": "pdf",
                "date_from": "2026-12-01",
                "date_to": "2026-12-31",
                "target_path": str(out_pdf),
                "roots": [str(out_dir)],
                "include_history": False,
            }
        ),
        encoding="utf-8",
    )
    proc = subprocess.run(
        [sys.executable, "-m", "lauda.electron_bridge", "project-dossier", str(req_file)],
        cwd=str(Path(__file__).resolve().parents[1]),
        env={
            **os.environ,
            "LAUDA_PROFILE_DIR": str(tmp_path / "profile"),
            "PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src"),
            "PYTHONUTF8": "1",
        },
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    resp = json.loads(proc.stdout.strip().splitlines()[-1])
    assert resp["ok"] is True
    assert resp["work_count"] == 2
    assert out_pdf.is_file()
    assert "Revisão de Sprint Lybber" in _extract_pdf_text(out_pdf.read_bytes())
