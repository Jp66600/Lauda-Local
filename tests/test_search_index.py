"""Testes do índice SQLite FTS5 de busca global (GI-48 / RUN-44)."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

from lauda import search_index


def _write_work(
    folder: Path,
    stem: str,
    *,
    title: str,
    date_iso: str,
    segments: list[dict],
    project: dict | None = None,
    mentions: list[dict] | None = None,
    voice_matches: list[dict] | None = None,
    summary_text: str = "",
) -> Path:
    meta_dir = folder / ".lauda"
    meta_dir.mkdir(parents=True, exist_ok=True)
    data_path = meta_dir / f"{stem}.data.json"
    payload = {
        "schema_version": 1,
        "source": {
            "name": f"{stem}.wav",
            "path": str(folder / f"{stem}.wav"),
            "size_bytes": 1024,
            "size_human": "1 KB",
            "sha256": "a" * 64,
            "modified_at": date_iso,
            "duration_seconds": 60.0,
        },
        "probe": {"format_name": "wav", "duration": 60.0, "nb_streams": 1, "tags": {}, "video": [], "audio": [], "subtitles": [], "chapters": [], "raw": {}},
        "processing": {"model": "tiny", "device": "cpu", "effective_options": {}},
        "language": {"code": "pt", "probability": 0.99, "source": "manual"},
        "diarization": {
            "available": bool(voice_matches),
            "backend": "ecapa",
            "voice_matches": voice_matches or [],
        },
        "text": " ".join(s["text"] for s in segments),
        "segments": segments,
        "summary": {
            "available": bool(summary_text),
            "summary": summary_text,
            "topics": [],
            "action_items": [],
            "quotes": [],
        },
        "subject": title,
        "file_stem": stem,
        **({"project": project} if project is not None else {}),
        **({"project_mentions": mentions} if mentions is not None else {}),
    }
    data_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return data_path


def test_fts5_busca_ptbr_acentos_frase_e_filtros(tmp_path: Path):
    out = tmp_path / "saida"
    db = tmp_path / "profile" / "search_index.sqlite3"
    proj_a = {"id": "p-alpha", "name": "Projeto Alpha", "description": "", "keywords": ["Orçamento", "Dashfull"], "replacements": [], "meeting_preset_id": None}
    proj_b = {"id": "p-beta", "name": "Projeto Beta", "description": "", "keywords": ["Cronograma"], "replacements": [], "meeting_preset_id": None}

    dp1 = _write_work(
        out / "Reuniao_1",
        "r1",
        title="Alinhamento Financeiro",
        date_iso="2026-12-10T10:00:00-03:00",
        project=proj_a,
        mentions=[{"keyword": "Orçamento", "count": 1, "timestamps": [12.5], "occurrences": []}],
        voice_matches=[{"speaker": "SPEAKER_00", "person_id": "1", "name": "Ana", "similarity": 0.91, "status": "confirmed", "label": "Ana"}],
        segments=[
            {"id": 0, "start": 2.0, "end": 5.0, "speaker": "SPEAKER_00", "text": "Bom dia pessoal."},
            {"id": 1, "start": 12.5, "end": 18.0, "speaker": "SPEAKER_00", "text": "Precisamos revisar o orçamento de marketing e as ações da semana."},
        ],
        summary_text="Revisão financeira da campanha.",
    )
    dp2 = _write_work(
        out / "Reuniao_2",
        "r2",
        title="Planejamento Técnico",
        date_iso="2026-12-15T14:00:00-03:00",
        project=proj_b,
        segments=[
            {"id": 0, "start": 25.0, "end": 31.0, "speaker": "Carlos", "text": "O cronograma de entrega foi aprovado sem orçamento extra."},
        ],
    )
    _write_work(
        out / "Reuniao_3",
        "r3",
        title="Nota Avulsa",
        date_iso="2026-12-18T09:00:00-03:00",
        project=None,
        segments=[{"id": 0, "start": 4.0, "end": 8.0, "speaker": "Ana", "text": "Tema diferente sem relação."}],
    )

    # Busca sem acento encontra "orçamento" e "ações" com destaque
    res = search_index.search_works("orcamento acoes", roots=[out], db_path=db, include_history=False)
    assert res["ok"] is True
    assert res["indexed_works"] == 3
    assert len(res["hits"]) == 1
    hit = res["hits"][0]
    assert hit["data_path"] == str(dp1)
    assert hit["start"] == 12.5
    assert hit["speaker"] == "Ana"
    assert hit["project_name"] == "Projeto Alpha"
    assert any(p["match"] for p in hit["snippet_parts"])

    # Filtro por projeto
    res_b = search_index.search_works("orcamento", roots=[out], project_id="p-beta", db_path=db, include_history=False)
    assert [h["data_path"] for h in res_b["hits"]] == [str(dp2)]

    # Filtro sem projeto
    res_none = search_index.search_works("", roots=[out], project_id="__none__", db_path=db, include_history=False)
    assert len(res_none["hits"]) == 1
    assert res_none["hits"][0]["work_title"] == "Nota Avulsa"

    # Filtro por falante resolvido
    res_spk = search_index.search_works("orcamento", roots=[out], speaker="Carlos", db_path=db, include_history=False)
    assert [h["data_path"] for h in res_spk["hits"]] == [str(dp2)]

    # Filtro por período
    res_period = search_index.search_works("orcamento", roots=[out], date_from="2026-12-12", date_to="2026-12-16", db_path=db, include_history=False)
    assert [h["data_path"] for h in res_period["hits"]] == [str(dp2)]

    # Frase exata e entrada com pontuação especial não quebram o parser FTS5
    res_phrase = search_index.search_works('"orçamento de marketing"', roots=[out], db_path=db, include_history=False)
    assert len(res_phrase["hits"]) == 1
    res_special = search_index.search_works("C++: revisão (100%)", roots=[out], db_path=db, include_history=False)
    assert res_special["ok"] is True


def test_sync_incremental_tolerancia_corrompido_e_remocao(tmp_path: Path):
    out = tmp_path / "saida"
    db = tmp_path / "search_index.sqlite3"
    dp = _write_work(
        out / "W1",
        "w1",
        title="Reunião Um",
        date_iso="2026-12-18T10:00:00-03:00",
        segments=[{"id": 0, "start": 1.0, "end": 3.0, "speaker": "Ana", "text": "Primeira versão."}],
    )
    bad = out / "Corrompido" / ".lauda" / "bad.data.json"
    bad.parent.mkdir(parents=True, exist_ok=True)
    bad.write_text("{json quebrado", encoding="utf-8")

    s1 = search_index.sync_index([out], db_path=db, include_history=False)
    assert s1["indexed"] == 1
    assert s1["invalid"] == 1

    # Segunda chamada sem mudança pula o arquivo
    s2 = search_index.sync_index([out], db_path=db, include_history=False)
    assert s2["indexed"] == 0
    assert s2["skipped"] == 1

    # Alterar arquivo reindexa incrementalmente
    _write_work(
        out / "W1",
        "w1",
        title="Reunião Um",
        date_iso="2026-12-18T10:00:00-03:00",
        segments=[{"id": 0, "start": 1.0, "end": 3.0, "speaker": "Ana", "text": "Versão atualizada com aprovação."}],
    )
    os.utime(dp, ns=(dp.stat().st_atime_ns, dp.stat().st_mtime_ns + 1_000_000))
    s3 = search_index.sync_index([out], db_path=db, include_history=False)
    assert s3["indexed"] == 1

    res = search_index.search_works("aprovacao", roots=[out], refresh=False, db_path=db, include_history=False)
    assert len(res["hits"]) == 1

    # Remoção do disco limpa o índice
    dp.unlink()
    s4 = search_index.sync_index([out], db_path=db, include_history=False)
    assert s4["removed"] == 1
    assert s4["total_works"] == 0


def test_busca_fts5_abaixo_de_200ms_entre_multiplos_trabalhos(tmp_path: Path):
    out = tmp_path / "saida"
    db = tmp_path / "search_index.sqlite3"
    for i in range(25):
        segs = [
            {
                "id": j,
                "start": float(j * 5),
                "end": float(j * 5 + 4),
                "speaker": "Ana" if j % 2 == 0 else "Bruno",
                "text": (
                    f"Trecho {j} da reunião {i} sobre arquitetura local e orçamento anual."
                    if (i == 17 and j == 12)
                    else f"Comentário operacional número {j} sobre tarefas rotineiras do dia {i}."
                ),
            }
            for j in range(40)
        ]
        _write_work(
            out / f"Trabalho_{i:02d}",
            f"t{i:02d}",
            title=f"Reunião {i}",
            date_iso=f"2026-12-{(i % 28) + 1:02d}T10:00:00-03:00",
            segments=segs,
        )

    search_index.sync_index([out], db_path=db, include_history=False)
    t0 = time.perf_counter()
    res = search_index.search_works("orcamento anual", roots=[out], refresh=False, db_path=db, include_history=False)
    wall_ms = (time.perf_counter() - t0) * 1000.0
    assert res["indexed_works"] == 25
    assert len(res["hits"]) == 1
    assert res["hits"][0]["start"] == 60.0
    assert res["elapsed_ms"] < 200.0
    assert wall_ms < 200.0


def test_remove_works_from_index_e_topic_map_imediatamente(tmp_path: Path):
    from lauda import topic_mapper

    out = tmp_path / "saida"
    db = tmp_path / "profile" / "search_index.sqlite3"
    tmap = tmp_path / "profile" / "topic_map.json"
    dp1 = _write_work(
        out / "Trabalho_A",
        "a",
        title="Reunião Alfa",
        date_iso="2026-12-10T10:00:00-03:00",
        segments=[{"id": 0, "start": 1.0, "end": 3.0, "speaker": "Ana", "text": "Assunto exclusivo Alfa."}],
    )
    dp2 = _write_work(
        out / "Trabalho_B",
        "b",
        title="Reunião Beta",
        date_iso="2026-12-11T10:00:00-03:00",
        segments=[{"id": 0, "start": 1.0, "end": 3.0, "speaker": "Bia", "text": "Assunto exclusivo Beta."}],
    )
    tmap.parent.mkdir(parents=True, exist_ok=True)
    tmap.write_text(
        json.dumps(
            {
                "version": 1,
                "model": "qwen3:8b",
                "updated_at": "2026-12-12T00:00:00Z",
                "works": {
                    str(dp1): {"topics": [{"topic": "Alfa", "anchor_keyword": None, "summary": "Resumo Alfa"}]},
                    str(dp2): {"topics": [{"topic": "Beta", "anchor_keyword": None, "summary": "Resumo Beta"}]},
                },
            }
        ),
        encoding="utf-8",
    )

    search_index.sync_index([out], db_path=db, include_history=False)
    rem = search_index.remove_works_from_index(
        data_paths=[str(dp1)],
        output_dirs=[str(out / "Trabalho_A")],
        db_path=db,
    )
    assert rem == {"ok": True, "removed": 1}
    removed_topics = topic_mapper.remove_works_from_topic_map(
        data_paths=[str(dp1)],
        output_dirs=[str(out / "Trabalho_A")],
        map_path=tmap,
    )
    assert removed_topics == 1

    # Mesmo com refresh=False, o trabalho removido não aparece mais na busca.
    res_a = search_index.search_works("Alfa", roots=[out], refresh=False, db_path=db, include_history=False)
    res_b = search_index.search_works("Beta", roots=[out], refresh=False, db_path=db, include_history=False)
    assert res_a["hits"] == []
    assert [h["data_path"] for h in res_b["hits"]] == [str(dp2)]
    saved_map = json.loads(tmap.read_text(encoding="utf-8"))
    assert list(saved_map["works"].keys()) == [str(dp2)]
