"""RUN-38 / GI-42: entrega direta de arquivos, título curto por IA (< 15 palavras), ZIP opcional e retrocompatibilidade."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from conftest import ffmpeg_required

from lauda import archive, desktop_services, pipeline, summarize, transcript_edit
from lauda.config import LAUDA_META_DIRNAME, WORK_DIRNAME, JobOptions, OutputPaths
from lauda.organize import (
    JOB_ROOT_DIRNAME,
    job_folder_name,
    readable_file_stem,
    readable_file_title,
)
from lauda.serialize import read_json
from lauda.transcribe import TranscriptionOutput
from lauda.types import LanguageInfo, SegmentInfo


def _fake_asr(monkeypatch, text: str = "Alinhamento das entregas do projeto Dashfull e Lybber.") -> None:
    def fake(wav_path, options, **kwargs):
        return TranscriptionOutput(
            segments=[
                SegmentInfo(id=0, start=0.0, end=1.4, text=text, speaker="Ana"),
                SegmentInfo(id=1, start=1.5, end=3.0, text="Proximo passo definido com todos.", speaker="Bruno"),
            ],
            text=f"{text} Proximo passo definido com todos.",
            language=LanguageInfo(code="pt", probability=0.95, source="auto"),
        )

    monkeypatch.setattr(pipeline, "transcribe_audio", fake)


def test_titulo_legivel_sanitizado_windows_e_menor_que_15_palavras():
    bruto = '  "Alinhamento: Dashfull / Lybber? <Fase 2> | Revisao"  '
    limpo = readable_file_title(bruto)
    assert all(ch not in limpo for ch in '<>:"/\\|?*')
    assert "Alinhamento" in limpo and "Dashfull" in limpo
    curto_muitas_palavras = " ".join(f"p{i}" for i in range(1, 22))
    assert len(readable_file_title(curto_muitas_palavras).split()) == 14
    longo = " ".join(f"palavra{i}" for i in range(1, 22))
    limitado = readable_file_title(longo)
    assert len(limitado) <= 96 and len(limitado.split()) < 15
    assert readable_file_title("CON") == "CON - trabalho"
    stem = readable_file_stem("Alinhamento de entregas Dashfull e Lybber - 09-12-2026", "09-12-2026")
    assert stem == "Alinhamento de entregas Dashfull e Lybber - 09-12-2026"


def test_suggest_title_limita_abaixo_de_15_palavras(tmp_path: Path, monkeypatch):
    opts = JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out")
    monkeypatch.setattr(summarize, "ensure_ollama", lambda _o: (True, None))
    monkeypatch.setattr(summarize, "list_models", lambda _o: (["qwen3:8b"], "ok"))
    monkeypatch.setattr(summarize, "pick_model", lambda _o, _n: ("qwen3:8b", "ok"))
    twenty_words = " ".join(f"termo{i}" for i in range(1, 21))
    monkeypatch.setattr(summarize, "_chat", lambda *_a, **_kw: json.dumps({"titulo": twenty_words}))
    fala = " ".join(["reuniao"] * 25)
    titulo, motivo = summarize.suggest_title(fala, opts)
    assert motivo == "ok"
    assert titulo is not None and len(titulo.split()) == 14


@ffmpeg_required
def test_entrega_direta_docx_pdf_srt_com_titulo_ia_sem_zip(tone_wav: Path, tmp_path: Path, monkeypatch):
    _fake_asr(monkeypatch)
    monkeypatch.setattr(
        pipeline,
        "suggest_title",
        lambda _t, _o: ("Alinhamento de entregas Dashfull e Lybber", "ok"),
    )
    saida = tmp_path / "saida"
    plano = [
        {"content": "speech", "format": "docx", "options": {"times": True, "speakers": True}},
        {"content": "speech", "format": "pdf", "options": {"times": True, "speakers": True}},
        {"content": "subtitles", "format": "srt", "options": {"density": "equilibrada"}},
    ]
    result = pipeline.process_media(
        JobOptions(
            input_path=tone_wav,
            output_dir=saida,
            output_plan=plano,
            auto_title=True,
            ai_file_naming=True,
        ),
        checkpoint_root=tmp_path / "cp",
    )

    pasta_nome = job_folder_name("Alinhamento de entregas Dashfull e Lybber", tone_wav, None)
    job_dir = saida / JOB_ROOT_DIRNAME / pasta_nome
    assert job_dir.is_dir()
    assert "zip" not in result.outputs
    assert not any(job_dir.glob("*.zip"))
    visiveis = sorted(p.name for p in job_dir.iterdir() if p.is_file())
    assert len(visiveis) == 3
    assert all(name.startswith("Alinhamento de entregas Dashfull e Lybber - ") for name in visiveis)
    assert [Path(name).suffix for name in visiveis] == [".docx", ".pdf", ".srt"]
    assert (job_dir / LAUDA_META_DIRNAME / f"{tone_wav.stem}.data.json").is_file()
    assert result.subject == "Alinhamento de entregas Dashfull e Lybber"

    # Editar transcrição atualiza DOCX, PDF e SRT diretamente, sem criar ZIP indesejado.
    edit_res = transcript_edit.edit_transcript({
        "data_path": result.outputs["data.json"],
        "edits": [{"index": 0, "text": "Texto revisado diretamente na pasta."}],
    })
    assert edit_res["ok"] is True
    assert "zip" not in edit_res["outputs"]
    assert not any(job_dir.glob("*.zip"))
    srt_path = Path(edit_res["outputs"]["srt"])
    assert srt_path.parent == job_dir
    assert "Texto revisado diretamente na pasta." in srt_path.read_text(encoding="utf-8")


@ffmpeg_required
def test_rename_job_e_backfill_direto_e_retrocompatibilidade_legada(tone_wav: Path, tmp_path: Path, monkeypatch):
    _fake_asr(monkeypatch)
    saida = tmp_path / "saida"
    plano = [
        {"content": "report", "format": "txt"},
        {"content": "speech", "format": "docx"},
    ]
    result = pipeline.process_media(
        JobOptions(input_path=tone_wav, output_dir=saida, output_plan=plano),
        checkpoint_root=tmp_path / "cp",
    )
    data_path = Path(result.outputs["data.json"])
    job_dir = data_path.parent.parent
    original_bytes = tone_wav.read_bytes()

    # Renomeia pelo Hub (manual e com IA simulada) preservando a mídia original intacta.
    monkeypatch.setattr(summarize, "suggest_title", lambda _t, _o: ("Revisao tecnica do sprint", "ok"))
    renamed = desktop_services.rename_job({"data_path": str(data_path), "use_ai": True})
    assert renamed["ok"] is True
    assert renamed["title"] == "Revisao tecnica do sprint"
    assert Path(renamed["outputs"]["speech.docx"]).parent == job_dir
    assert Path(renamed["outputs"]["speech.docx"]).name.startswith("Revisao tecnica do sprint - ")
    assert Path(renamed["outputs"]["report.txt"]).is_file()
    assert not (job_dir / f"{tone_wav.stem}.report.txt").exists()
    assert tone_wav.read_bytes() == original_bytes
    assert read_json(data_path).subject == "Revisao tecnica do sprint"

    # Backfill gera SRT diretamente em job_dir sem criar ZIP.
    bf = desktop_services.backfill({"output_dir": str(saida), "data_path": str(data_path), "formats": ["srt"]})
    assert bf["made"] == 1
    srts = list(job_dir.glob("*.srt"))
    assert len(srts) == 1 and srts[0].name.startswith("Revisao tecnica do sprint - ")
    assert not any(job_dir.glob("*.zip"))

    # Trabalho legado em .arquivos/ + .zip continua abrindo, editando e atualizando ZIP normalmente.
    legado_root = tmp_path / "legado" / JOB_ROOT_DIRNAME
    legado_work = legado_root / WORK_DIRNAME
    legado_job = legado_root / "antigo_10-12-2026"
    legado_work.mkdir(parents=True)
    legado_job.mkdir(parents=True)
    legado_paths = OutputPaths(base_dir=legado_work, stem="aula", job_dir=legado_job, job_name="antigo_10-12-2026")
    legado_data = read_json(data_path)
    legado_data.outputs = {
        "data.json": str(legado_paths.data_json),
        "report.txt": str(legado_paths.report_txt),
        "transcript.txt": str(legado_paths.transcript_txt),
        "srt": str(legado_paths.srt),
        "zip": str(legado_paths.archive),
    }
    legado_data.deliveries = [
        {"id": "report.txt", "content": "report", "format": "txt", "label": "Laudo", "status": "done", "path": str(legado_paths.report_txt)},
        {"id": "transcript.txt", "content": "transcript", "format": "txt", "label": "Texto", "status": "done", "path": str(legado_paths.transcript_txt)},
        {"id": "subtitles.srt", "content": "subtitles", "format": "srt", "label": "SRT", "status": "done", "path": str(legado_paths.srt)},
    ]
    legado_data.processing.effective_options = {
        "output_dir": str(legado_root.parent),
        "write_txt": True, "write_transcript": True, "write_json": False, "write_srt": True, "write_vtt": False,
        "output_plan": [{"content": "report", "format": "txt"}, {"content": "transcript", "format": "txt"}, {"content": "subtitles", "format": "srt"}],
    }
    from lauda.serialize import write_json

    write_json(legado_paths.data_json, legado_data)
    archive.write_archive(legado_paths)

    assert archive.locate_job(legado_work, "aula").archive == legado_paths.archive
    edited_legado = transcript_edit.edit_transcript({
        "data_path": str(legado_paths.data_json),
        "edits": [{"index": 0, "text": "Fala legada atualizada."}],
    })
    assert edited_legado["ok"] is True
    assert "Fala legada atualizada." in legado_paths.transcript_txt.read_text(encoding="utf-8")
    with zipfile.ZipFile(legado_paths.archive) as pacote:
        assert "antigo_10-12-2026/aula.transcript.txt" in pacote.namelist()
        assert "Fala legada atualizada." in pacote.read("antigo_10-12-2026/aula.transcript.txt").decode("utf-8")
