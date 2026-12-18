"""Testes de Projetos, Glossário de Keywords e Menções (GI-47 / RUN-43)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from lauda import checkpoint, history, projects
from lauda.config import JobOptions
from lauda.desktop_services import run_task
from lauda.pipeline import process_media
from lauda.serialize import from_json_dict, read_json, to_json_dict, write_json
from lauda.transcribe import TranscriptionOutput
from lauda.transcript_edit import edit_transcript
from lauda.types import LanguageInfo, ProbeResult, SegmentInfo


def test_projects_crud_lock_backup_e_validacao(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(tmp_path))

    assert projects.load() == {"version": 1, "projects": []}

    saved = projects.change(
        "save-project",
        {
            "name": "Lybber",
            "description": "Reuniões de produto",
            "keywords": ["Lybber", "Dashfull", "lybber", "KPI"],
            "replacements": [{"wrong": "Líber", "right": "Lybber"}],
            "meeting_preset_id": "preset-1",
        },
    )
    assert len(saved["projects"]) == 1
    proj = saved["projects"][0]
    assert proj["name"] == "Lybber"
    assert proj["keywords"] == ["Lybber", "Dashfull", "KPI"]
    assert proj["replacements"] == [{"wrong": "Líber", "right": "Lybber"}]
    assert proj["meeting_preset_id"] == "preset-1"

    # Nome duplicado (case-insensitive) é recusado sem corromper o arquivo.
    with pytest.raises(ValueError, match="Já existe"):
        projects.change("save-project", {"name": "lybber", "keywords": ["Outra"]})

    # Atualiza o projeto e cria backup automático.
    updated = projects.change(
        "save-project",
        {
            "id": proj["id"],
            "name": "Lybber Produto",
            "description": "Atualizado",
            "keywords": ["Lybber", "API REST"],
            "replacements": [{"wrong": "Líber", "right": "Lybber"}],
            "meeting_preset_id": None,
        },
    )
    assert updated["projects"][0]["name"] == "Lybber Produto"
    assert (tmp_path / "projects.json.bak").is_file()

    # Corrompe o arquivo principal e confirma recuperação automática pelo .bak.
    projects.bank_path().write_text("{corrompido", encoding="utf-8")
    recovered = projects.load()
    assert len(recovered["projects"]) == 1
    assert any(p.name.startswith("projects.json.corrupt-") for p in tmp_path.iterdir())

    # Snapshot imutável e exclusão.
    snap = projects.snapshot(recovered, proj["id"])
    snap["keywords"].append("Mutado")
    assert "Mutado" not in projects.load()["projects"][0]["keywords"]

    after_del = projects.change("delete-project", {"id": proj["id"]})
    assert after_del["projects"] == []


def test_initial_prompt_respeita_orcamento_e_fingerprint(tmp_path: Path):
    many_keywords = [f"TermoTecnico{i:02d}" for i in range(80)]
    snap = {
        "id": "proj-1",
        "name": "Lybber",
        "description": "",
        "keywords": many_keywords,
        "replacements": [],
        "meeting_preset_id": None,
    }
    preset = {
        "id": "team-1",
        "name": "Equipe",
        "participants": [
            {
                "id": "p1",
                "name": "Ana Silva",
                "embedding": None,
                "samples": 0,
                "model": "speechbrain/spkrec-ecapa-voxceleb",
            }
        ],
    }
    opts = JobOptions(
        input_path=tmp_path / "a.wav",
        output_dir=tmp_path / "out",
        initial_prompt="Glossário manual: ACME",
        speaker_hints=["Ana Silva", "Bruno"],
        meeting_preset=preset,
        project_snapshot=snap,
    )
    prompt = opts.effective_initial_prompt
    assert prompt is not None
    assert "Glossário manual: ACME" in prompt
    assert "TermoTecnico00" in prompt
    assert len(prompt) <= projects.INITIAL_PROMPT_MAX_CHARS

    # Alterar keywords do projeto altera o fingerprint de retomada ASR.
    opts_other = JobOptions(
        input_path=tmp_path / "a.wav",
        output_dir=tmp_path / "out",
        project_snapshot={**snap, "keywords": ["OutraKeyword"]},
    )
    assert checkpoint.options_fingerprint(opts) != checkpoint.options_fingerprint(opts_other)

    # Roundtrip de JobOptions mantém project_snapshot.
    restored = JobOptions.from_dict(opts.to_dict())
    assert restored.project_snapshot == snap


def test_detect_keyword_mentions_com_fronteira_e_timestamps():
    snap = {
        "id": "p1",
        "name": "Lybber",
        "description": "",
        "keywords": ["AI", "Lybber", "Plano Diretor"],
        "replacements": [],
        "meeting_preset_id": None,
    }
    segments = [
        SegmentInfo(id=0, start=1.5, end=4.0, text="Na caixa tem algo, mas AI e Lybber entraram.", speaker="Ana"),
        SegmentInfo(id=1, start=10.25, end=14.0, text="Revisamos o Plano   Diretor da Lybber.", speaker="Bruno"),
    ]
    mentions = projects.detect_keyword_mentions(segments, snap)
    by_kw = {m["keyword"]: m for m in mentions}
    assert by_kw["AI"]["count"] == 1  # não casa com "caixa"
    assert by_kw["AI"]["timestamps"] == [1.5]
    assert by_kw["Lybber"]["count"] == 2
    assert by_kw["Lybber"]["timestamps"] == [1.5, 10.25]
    assert by_kw["Lybber"]["occurrences"][0]["speaker"] == "Ana"
    assert by_kw["Plano Diretor"]["count"] == 1
    assert by_kw["Plano Diretor"]["timestamps"] == [10.25]


def test_pipeline_injeta_keywords_no_whisper_e_grava_mencoes_no_data_json(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(tmp_path / "profile"))
    media = tmp_path / "reuniao.wav"
    media.write_bytes(b"RIFF" + b"\x00" * 64)
    out_dir = tmp_path / "out"

    seen_prompts: list[str | None] = []

    monkeypatch.setattr("lauda.pipeline.ensure_processable", lambda _opts: None)
    monkeypatch.setattr("lauda.pipeline.resolve_tools", lambda: type("Tools", (), {"version": "9.0"})())
    monkeypatch.setattr(
        "lauda.pipeline.probe_media",
        lambda _path: ProbeResult(format_name="wav", duration=12.0),
    )
    monkeypatch.setattr(
        "lauda.pipeline.extract_audio",
        lambda _src, dst, **_kw: Path(dst).write_bytes(b"wav"),
    )

    def fake_transcribe(_wav: Path, options: JobOptions, **_kw) -> TranscriptionOutput:
        seen_prompts.append(options.effective_initial_prompt)
        return TranscriptionOutput(
            segments=[
                SegmentInfo(id=0, start=0.5, end=3.2, text="Hoje vamos integrar Lybber com Dashfull."),
                SegmentInfo(id=1, start=4.0, end=8.0, text="A equipe Líber confirmou Dashfull."),
            ],
            text="Hoje vamos integrar Lybber com Dashfull. A equipe Líber confirmou Dashfull.",
            language=LanguageInfo(code="pt", probability=0.98),
            duration=12.0,
        )

    # Sem audio stream no ProbeResult de teste? Força has_audio para exercer ASR.
    from lauda.types import AudioStreamInfo

    monkeypatch.setattr(
        "lauda.pipeline.probe_media",
        lambda _path: ProbeResult(
            format_name="wav",
            duration=12.0,
            audio=[AudioStreamInfo(index=0, codec="pcm_s16le", sample_rate=16000, channels=1)],
        ),
    )
    monkeypatch.setattr("lauda.pipeline.transcribe_audio", fake_transcribe)

    snap = {
        "id": "proj-lybber",
        "name": "Lybber",
        "description": "Projeto principal",
        "keywords": ["Lybber", "Dashfull"],
        "replacements": [{"wrong": "Líber", "right": "Lybber"}],
        "meeting_preset_id": None,
    }
    opts = JobOptions(
        input_path=media,
        output_dir=out_dir,
        initial_prompt="Termo extra",
        project_snapshot=snap,
    )
    result = process_media(opts, resume=False)

    assert len(seen_prompts) == 1
    assert seen_prompts[0] is not None
    assert "Termo extra" in seen_prompts[0]
    assert "Lybber" in seen_prompts[0]
    assert "Dashfull" in seen_prompts[0]

    data_path = Path(result.outputs["data.json"])
    saved = read_json(data_path)
    assert saved.project == snap
    by_kw = {m["keyword"]: m for m in saved.project_mentions}
    assert by_kw["Lybber"]["count"] == 1
    assert by_kw["Dashfull"]["count"] == 2

    # Histórico registra project_id e project_name.
    entry = history.entry_from_result(result, out_dir)
    assert entry.project_id == "proj-lybber"
    assert entry.project_name == "Lybber"

    # Editar transcrição (aplicando "Líber" -> "Lybber") recalcula project_mentions!
    edit_res = edit_transcript(
        {
            "data_path": str(data_path),
            "edits": [{"index": 1, "id": 1, "text": "A equipe Lybber confirmou Dashfull."}],
        }
    )
    assert edit_res["ok"] is True
    after_edit = read_json(data_path)
    by_kw_after = {m["keyword"]: m for m in after_edit.project_mentions}
    assert by_kw_after["Lybber"]["count"] == 2
    assert by_kw_after["Lybber"]["timestamps"] == [0.5, 4.0]


def test_assign_job_project_atualiza_trabalho_concluido_e_desvincula(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(tmp_path / "profile"))
    from tests_helpers import make_result

    lib = projects.change(
        "save-project",
        {
            "name": "ACME",
            "description": "Cliente",
            "keywords": ["resultado", "ACME"],
            "replacements": [],
            "meeting_preset_id": None,
        },
    )
    pid = lib["projects"][0]["id"]

    job_dir = tmp_path / "out" / "Trabalho"
    meta_dir = job_dir / ".lauda"
    data_path = meta_dir / "entrada.data.json"
    res = make_result("resultado de teste para ACME")
    res.outputs = {"data.json": str(data_path)}
    write_json(data_path, res)

    # Roundtrip legado sem project funciona.
    raw_legacy = to_json_dict(res)
    assert "project" not in raw_legacy
    assert from_json_dict(raw_legacy).project is None

    assigned = run_task("projects", {"operation": "assign-job-project", "data_path": str(data_path), "project_id": pid})
    assert assigned["ok"] is True
    assert assigned["project"]["id"] == pid
    reloaded = read_json(data_path)
    assert reloaded.project["name"] == "ACME"
    assert {m["keyword"] for m in reloaded.project_mentions} == {"resultado", "ACME"}
    assert Path(str(data_path) + ".bak").is_file()

    # Desvincular projeto limpa project e project_mentions.
    unlinked = run_task("projects", {"operation": "assign-job-project", "data_path": str(data_path), "project_id": None})
    assert unlinked["ok"] is True
    assert unlinked["project"] is None
    reloaded_none = read_json(data_path)
    assert reloaded_none.project is None
    assert reloaded_none.project_mentions == []
    assert json.loads(data_path.read_text(encoding="utf-8")).get("project") is None
