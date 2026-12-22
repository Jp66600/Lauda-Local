"""RUN-31 / GI-35: plano de 1 a N saídas por processamento."""

from __future__ import annotations

import json
import shutil
import zipfile
from pathlib import Path

import pytest
from conftest import ffmpeg_required

from lauda import outputs as plan_mod
from lauda import pipeline
from lauda.config import JobOptions
from lauda.serialize import from_json_dict, read_json, to_json_dict
from lauda.transcribe import TranscriptionOutput
from lauda.types import LanguageInfo, SegmentInfo

TEXTO = "Olá, ação — “aspas”, vírgula; e emoji 🎙️ no fim."


def _opts(tmp_path: Path, **kwargs) -> JobOptions:
    return JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "saida", **kwargs)


# ------------------------------------------------------------ contrato --

def test_uma_saida_e_varias_saidas_validas():
    assert plan_mod.normalize_plan([{"content": "transcript", "format": "txt"}]) == [
        {"content": "transcript", "format": "txt", "options": {}}
    ]
    plano = plan_mod.normalize_plan([
        {"content": "data", "format": "json"},
        {"content": "subtitles", "format": "vtt", "options": {"density": "curta"}},
        {"content": "report", "format": "txt", "options": {}},
        {"content": "subtitles", "format": "srt"},
    ])
    assert [plan_mod.entry_id(e) for e in plano] == ["report.txt", "subtitles.srt", "subtitles.vtt", "data.json"]
    assert plano[1]["options"] == {"density": "equilibrada"}
    assert plano[2]["options"] == {"density": "curta"}


@pytest.mark.parametrize(
    ("raw", "trecho"),
    [
        ([], "ao menos uma"),
        ({"content": "report"}, "lista"),
        ([{"content": "report", "format": "txt"}, {"content": "report", "format": "txt"}], "repetida"),
        ([{"content": "speech", "format": "rtf"}], "formato"),
        ([{"content": "video", "format": "avi"}], "formato"),
        ([{"content": "video", "format": "mp4", "options": {"profile": "mkv_h264"}}], "incompatível"),
        ([{"content": "nada", "format": "txt"}], "desconhecido"),
        ([{"content": "subtitles", "format": "txt"}], "formato"),
        ([{"content": "report", "format": "txt", "options": {"density": "curta"}}], "Opções"),
        ([{"content": "subtitles", "format": "srt", "options": {"density": "gigante"}}], "Densidade"),
        ([{"content": "report", "format": "txt", "extra": 1}], "inválida"),
    ],
)
def test_plano_vazio_duplicado_planejado_ou_incompativel_e_recusado(raw, trecho):
    with pytest.raises(ValueError, match=trecho):
        plan_mod.normalize_plan(raw)


def test_job_options_recusa_plano_explicito_vazio(tmp_path: Path):
    with pytest.raises(ValueError, match="ao menos uma"):
        _opts(tmp_path, output_plan=[])


def test_migracao_dos_write_preserva_escolhas_e_padroes(tmp_path: Path):
    padrao = _opts(tmp_path)
    assert [plan_mod.entry_id(e) for e in padrao.output_plan or []] == [
        "report.txt", "transcript.txt", "subtitles.srt", "data.json"
    ]
    antigo = JobOptions.from_dict({
        "input_path": str(tmp_path / "a.wav"), "output_dir": str(tmp_path),
        "write_txt": False, "write_transcript": True, "write_json": False,
        "write_srt": False, "write_vtt": True, "subtitle_density": "longa",
    })
    assert antigo.output_plan == [
        {"content": "transcript", "format": "txt", "options": {}},
        {"content": "subtitles", "format": "vtt", "options": {"density": "longa"}},
    ]
    # Ida e volta pelo dicionário do worker mantém o plano.
    assert JobOptions.from_dict(antigo.to_dict()).output_plan == antigo.output_plan


def test_plano_explicito_espelha_os_campos_antigos(tmp_path: Path):
    options = _opts(tmp_path, write_txt=True, output_plan=[{"content": "subtitles", "format": "vtt"}])
    assert (options.write_txt, options.write_transcript, options.write_json, options.write_srt, options.write_vtt) == (
        False, False, False, False, True
    )


def test_legado_sem_nenhuma_saida_e_recusado_antes_de_processar(tmp_path: Path):
    options = _opts(tmp_path, write_txt=False, write_transcript=False, write_json=False, write_srt=False)
    assert options.output_plan == []
    with pytest.raises(ValueError, match="ao menos uma"):
        pipeline.process_media(options)
    from lauda.runner import run_with_recovery

    with pytest.raises(ValueError, match="ao menos uma"):
        run_with_recovery(options)


def test_catalogo_marca_planejados_como_indisponiveis():
    itens = {item["content"]: item for item in plan_mod.catalog()}
    assert all(itens[c]["available"] for c in ("report", "transcript", "subtitles", "data", "speech", "video"))
    assert "pdf" in itens["speech"]["formats"] and not itens["speech"]["planned_formats"]
    assert itens["video"]["formats"] == ["mp4", "mkv"]
    assert set(itens["video"]["options"]) == {"density", "profile"}
    assert itens["subtitles"]["requires"] == ["speech"]


def test_entregas_atravessam_o_json(tmp_path: Path):
    from tests_helpers import make_result

    result = make_result()
    result.deliveries = [{"id": "report.txt", "content": "report", "format": "txt", "label": "x", "status": "failed", "error": "e"}]
    assert from_json_dict(json.loads(json.dumps(to_json_dict(result)))).deliveries == result.deliveries
    payload = to_json_dict(result)
    payload["deliveries"] = [{"id": "x", "status": "talvez"}]
    with pytest.raises(ValueError, match="deliveries"):
        from_json_dict(payload)
    payload.pop("deliveries")
    assert from_json_dict(payload).deliveries == []  # resultado antigo


def test_notify_aceita_callback_antigo_e_novo():
    um: list = []
    dois: list = []
    plan_mod.notify(um.append, {"a": "b"}, [{"id": "x"}])
    plan_mod.notify(lambda o, d: dois.append((o, d)), {"a": "b"}, [{"id": "x"}])
    assert um == [{"a": "b"}]
    assert dois == [({"a": "b"}, [{"id": "x"}])]


def test_cli_aceita_saidas(tmp_path: Path):
    from lauda.cli import _plan_from_cli

    assert _plan_from_cli(None, "curta") is None
    plano = _plan_from_cli("transcript.txt, subtitles.srt", "curta")
    options = _opts(tmp_path, output_plan=plano)
    assert [plan_mod.entry_id(e) for e in options.output_plan or []] == ["transcript.txt", "subtitles.srt"]
    assert options.output_plan[1]["options"] == {"density": "curta"}  # type: ignore[index]
    with pytest.raises(ValueError):
        _plan_from_cli("srt", "curta")


# ------------------------------------------------------------- fluxo --

def _fake_asr(monkeypatch, calls: list[int]):
    def fake(wav_path, options, **kwargs):
        calls.append(1)
        return TranscriptionOutput(
            segments=[
                SegmentInfo(id=0, start=0.0, end=1.5, text=TEXTO),
                SegmentInfo(id=1, start=1.5, end=2.8, text="Segunda fala, longa o bastante para a legenda."),
            ],
            text=TEXTO + " Segunda fala, longa o bastante para a legenda.",
            language=LanguageInfo(code="pt", probability=0.9, source="auto"),
        )

    monkeypatch.setattr(pipeline, "transcribe_audio", fake)


@ffmpeg_required
def test_uma_saida_so_entrega_ela_e_json_interno_fica_fora_do_zip(tone_wav: Path, tmp_path: Path, monkeypatch):
    calls: list[int] = []
    _fake_asr(monkeypatch, calls)
    options = JobOptions(
        input_path=tone_wav, output_dir=tmp_path / "saida",
        output_plan=[{"content": "transcript", "format": "txt"}],
        create_zip=True,
    )
    result = pipeline.process_media(options, checkpoint_root=tmp_path / "cp")

    assert [(d["id"], d["status"]) for d in result.deliveries] == [("transcript.txt", "done")]
    assert Path(result.outputs["transcript.txt"]).read_text(encoding="utf-8").count(TEXTO) == 1
    assert "report.txt" not in result.outputs and "srt" not in result.outputs
    # Interno: sempre presente para retomada/edição, mas não é entrega escolhida.
    data = Path(result.outputs["data.json"])
    assert data.is_file() and read_json(data).deliveries == result.deliveries
    with zipfile.ZipFile(result.outputs["zip"]) as pacote:
        nomes = pacote.namelist()
    assert [n.rsplit("/", 1)[-1] for n in nomes] == [f"{tone_wav.stem}.transcript.txt"]


@ffmpeg_required
def test_varias_saidas_falha_parcial_e_repeticao_sem_retranscrever(tone_wav: Path, tmp_path: Path, monkeypatch):
    calls: list[int] = []
    _fake_asr(monkeypatch, calls)
    plano = [
        {"content": "report", "format": "txt"},
        {"content": "transcript", "format": "txt"},
        {"content": "subtitles", "format": "srt", "options": {"density": "curta"}},
        {"content": "subtitles", "format": "vtt", "options": {"density": "longa"}},
        {"content": "data", "format": "json"},
    ]
    import lauda.subtitles as subtitles

    original_vtt = subtitles.write_vtt

    def quebra_vtt(*args, **kwargs):
        raise OSError("exportador VTT indisponível")

    monkeypatch.setattr(subtitles, "write_vtt", quebra_vtt)
    local_wav = tmp_path / "tone.wav"
    shutil.copy2(tone_wav, local_wav)
    vistos: list = []
    result = pipeline.process_media(
        JobOptions(input_path=local_wav, output_dir=tmp_path / "saida", output_plan=plano, create_zip=True),
        checkpoint_root=tmp_path / "cp",
        on_outputs=lambda outputs, deliveries: vistos.append(deliveries),
    )
    estados = {d["id"]: d["status"] for d in result.deliveries}
    assert estados == {
        "report.txt": "done", "transcript.txt": "done", "subtitles.srt": "done",
        "subtitles.vtt": "failed", "data.json": "done",
    }
    assert vistos and vistos[0]  # o Electron recebe o estado antes do resumo
    assert "vtt" not in result.outputs
    assert any("VTT" in f and "falhou" in f for f in result.partial_failures)
    srt = Path(result.outputs["srt"]).read_text(encoding="utf-8")
    assert TEXTO in " ".join(srt.split())  # texto íntegro, com Unicode
    with zipfile.ZipFile(result.outputs["zip"]) as pacote:
        sufixos = sorted(n.rsplit(".", 1)[-1] for n in pacote.namelist())
    assert sufixos == ["json", "srt", "txt", "txt"]
    assert calls == [1]

    # Repetir só o que faltou: sem mídia original, sem ASR, sem apagar o resto.
    monkeypatch.setattr(subtitles, "write_vtt", original_vtt)
    srt_antes = Path(result.outputs["srt"]).stat().st_mtime_ns
    tone_moved = tmp_path / "longe.wav"
    local_wav.replace(tone_moved)
    try:
        regravadas: list = []
        again = pipeline.process_media(
            JobOptions(
                input_path=local_wav, output_dir=tmp_path / "saida", output_plan=plano,
                postprocess_from=result.outputs["data.json"], retry_outputs=True,
            ),
            on_outputs=lambda outputs, deliveries: regravadas.append(deliveries),
        )
    finally:
        tone_moved.replace(local_wav)
    assert calls == [1]
    assert {d["id"]: d["status"] for d in again.deliveries}["subtitles.vtt"] == "done"
    assert Path(again.outputs["vtt"]).read_text(encoding="utf-8").startswith("WEBVTT")
    assert Path(again.outputs["srt"]).stat().st_mtime_ns == srt_antes
    assert not any("VTT" in f for f in again.partial_failures)
    assert read_json(Path(again.outputs["data.json"])).text == result.text
    with zipfile.ZipFile(again.outputs["zip"]) as pacote:
        assert any(n.endswith(".vtt") for n in pacote.namelist())


@ffmpeg_required
def test_retomada_preserva_o_plano_capturado(tone_wav: Path, tmp_path: Path, monkeypatch):
    """O ponto de retomada não depende das saídas: trocar o plano não refaz ASR."""
    calls: list[int] = []
    _fake_asr(monkeypatch, calls)
    import lauda.pipeline as pm

    def quebra(*args, **kwargs):
        raise RuntimeError("morreu no resumo")

    monkeypatch.setattr(pm, "summarize_transcript", quebra)
    options = JobOptions(
        input_path=tone_wav, output_dir=tmp_path / "saida", summarize=True,
        output_plan=[{"content": "subtitles", "format": "srt"}],
    )
    with pytest.raises(RuntimeError):
        pm.process_media(options, checkpoint_root=tmp_path / "cp")
    # O SRT escolhido já existe antes do resumo; o texto não se perdeu.
    work = tmp_path / "saida"
    srts = list(work.rglob("*.srt"))
    assert len(srts) == 1 and TEXTO in " ".join(srts[0].read_text(encoding="utf-8").split())

    monkeypatch.setattr(pm, "summarize_transcript", lambda text, opts: __import__("lauda.types", fromlist=["SummaryInfo"]).SummaryInfo(available=False, reason="off"))
    again = pm.process_media(
        JobOptions(input_path=tone_wav, output_dir=tmp_path / "saida", summarize=True,
                   output_plan=[{"content": "subtitles", "format": "srt"}, {"content": "report", "format": "txt"}]),
        checkpoint_root=tmp_path / "cp",
    )
    assert calls == [1], "a retomada não transcreve de novo"
    assert {d["id"] for d in again.deliveries} == {"subtitles.srt", "report.txt"}
    assert json.loads(Path(again.outputs["data.json"]).read_text(encoding="utf-8"))["processing"]["effective_options"]["output_plan"][0]["content"] == "report"
