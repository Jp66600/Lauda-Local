"""Regressões da RUN-36 / GI-40: pesos dinâmicos, subetapas, heartbeat e speaker_hints."""

from __future__ import annotations

import json
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from conftest import ffmpeg_required

from lauda import diarize as diarize_mod
from lauda import pipeline, summarize
from lauda import transcribe as transcribe_mod
from lauda.checkpoint import options_fingerprint
from lauda.config import JobOptions
from lauda.extract import extract_audio, temp_wav_path
from lauda.hardware import RuntimeChoice
from lauda.probe import probe_media
from lauda.progress import StageScale, emit_stage_progress, stage_heartbeat
from lauda.types import LanguageInfo, SegmentInfo


def test_stage_scale_pesos_dinamicos_sem_saltos(tmp_path: Path):
    base = JobOptions(
        input_path=tmp_path / "a.wav",
        output_dir=tmp_path / "out",
        diarize=False,
        summarize=False,
        auto_title=False,
    )
    scale_light = StageScale.for_job(base, has_audio=True, has_video=False)
    extract_span = scale_light.span("extract")
    asr_span = scale_light.span("asr")
    render_span = scale_light.span("render")

    assert extract_span[0] == pytest.approx(0.01)
    # Sem diarização/resumo/vídeo, ASR ocupa a maior parte (>70%) e termina perto de render -> 1.0
    assert asr_span[1] - asr_span[0] > 0.70
    assert render_span[1] == pytest.approx(1.0)
    assert scale_light.map_fraction("asr", 0.0) == pytest.approx(asr_span[0], abs=0.001)
    f_low = scale_light.map_fraction("asr", 0.1)
    f_high = scale_light.map_fraction("asr", 0.5)
    assert f_high > f_low
    # Sem salto artificial 80% -> 100%
    assert asr_span[1] > 0.90

    full = JobOptions(
        input_path=tmp_path / "v.mp4",
        output_dir=tmp_path / "out",
        diarize=True,
        summarize=True,
        auto_title=True,
        output_plan=[
            {"content": "report", "format": "txt", "options": {}},
            {"content": "video", "format": "mp4", "options": {"density": "equilibrada", "profile": "auto"}},
        ],
    )
    scale_full = StageScale.for_job(full, has_audio=True, has_video=True)
    assert scale_full.span("diarize")[1] > scale_full.span("diarize")[0]
    assert scale_full.span("summarize")[1] > scale_full.span("summarize")[0]
    assert scale_full.span("video")[1] == pytest.approx(1.0)
    assert scale_full.span("asr")[1] < scale_light.span("asr")[1]


def test_speaker_hints_validacao_prompt_fingerprint_e_resumo(tmp_path: Path, monkeypatch):
    opt = JobOptions(
        input_path=tmp_path / "a.wav",
        output_dir=tmp_path / "out",
        ollama_model="qwen3:0.6b",
        speaker_hints=[" Ana ", "Bruno", "ana", ""],
    )
    assert opt.speaker_hints == ["Ana", "Bruno"]
    assert "Ana, Bruno" in (opt.effective_initial_prompt or "")

    opt_other = JobOptions(
        input_path=tmp_path / "a.wav",
        output_dir=tmp_path / "out",
        speaker_hints=["Ana", "Carla"],
    )
    assert options_fingerprint(opt) != options_fingerprint(opt_other)

    with pytest.raises(ValueError):
        JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out", speaker_hints=["a\nb"])

    captured_prompts: list[str] = []

    class _FakeResponse:
        def __init__(self, body: dict):
            self._body = body

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self) -> bytes:
            return json.dumps(self._body).encode("utf-8")

    def fake_bounded_json(request, timeout):
        body = json.loads(request.data.decode("utf-8"))
        captured_prompts.append(body["messages"][1]["content"])
        return {"message": {"content": '{"resumo": "ok", "topicos": [], "acoes": [], "citacoes": []}'}}

    monkeypatch.setattr(summarize, "list_models", lambda _opts: (["qwen3:0.6b"], "ok"))
    monkeypatch.setattr(summarize.inference, "bounded_json", fake_bounded_json)
    monkeypatch.setattr(summarize.ollama_runtime, "assess_model", lambda _o, _m: {})
    monkeypatch.setattr(summarize.ollama_runtime, "execution", lambda _o, _m, _p: {})
    monkeypatch.setattr(summarize.ollama_runtime, "unload", lambda _o, _m: (True, "ok"))

    info = summarize.summarize_transcript("olá mundo", opt)
    assert info.available
    assert captured_prompts and "Ana, Bruno" in captured_prompts[0]


@ffmpeg_required
def test_extract_audio_emite_progresso_continuo(tone_wav: Path):
    events: list[tuple[float, str, dict]] = []

    class _Collector:
        def __call__(self, frac: float, msg: str) -> None:
            events.append((frac, msg, {}))

        def emit_stage(self, frac: float, msg: str, **meta) -> None:
            events.append((frac, msg, meta))

    probe = probe_media(tone_wav)
    with temp_wav_path() as wav:
        extract_audio(tone_wav, wav, probe=probe, progress=_Collector())
        assert wav.exists()

    assert events[0][2].get("substage") == "extract"
    assert events[-1][0] == pytest.approx(1.0)
    assert any(ev[2].get("audio_total") for ev in events)


def test_stage_heartbeat_dispara_enquanto_bloqueado():
    ticks: list[tuple[float, str, dict]] = []

    class _Collector:
        def __call__(self, frac: float, msg: str) -> None:
            ticks.append((frac, msg, {}))

        def emit_stage(self, frac: float, msg: str, **meta) -> None:
            ticks.append((frac, msg, meta))

    with stage_heartbeat(_Collector(), 0.2, lambda s: f"aguardando {s:.0f}s", interval=0.02, substage="loading_model"):
        time.sleep(0.08)

    assert len(ticks) >= 1
    assert ticks[0][2].get("substage") == "loading_model"
    assert ticks[0][2].get("indeterminate") is True


def test_transcribe_emite_subetapas_sem_porcentagem_conflitante(tmp_path: Path, monkeypatch):
    wav = tmp_path / "dummy.wav"
    wav.write_bytes(b"RIFF" + b"\x00" * 40)
    opt = JobOptions(input_path=wav, output_dir=tmp_path / "out", model="tiny", device="cpu")
    choice = RuntimeChoice(device="cpu", compute_type="int8", model="tiny", engine="ctranslate2", notes=[], device_name="CPU")

    monkeypatch.setattr(transcribe_mod, "select_runtime", lambda **_kw: choice)
    monkeypatch.setattr(transcribe_mod, "inspect_asr_model_local", lambda *_a, **_kw: (True, tmp_path, [], None))

    fake_segments = [
        SimpleNamespace(start=0.0, end=5.0, text="olá", words=[], avg_logprob=-0.2, no_speech_prob=0.1, compression_ratio=1.1, temperature=0.0),
        SimpleNamespace(start=5.0, end=10.0, text="tudo bem", words=[], avg_logprob=-0.2, no_speech_prob=0.1, compression_ratio=1.1, temperature=0.0),
    ]
    fake_info = SimpleNamespace(language="pt", language_probability=0.98, duration=10.0, duration_after_vad=10.0)
    fake_model = MagicMock()
    fake_model.transcribe.return_value = (iter(fake_segments), fake_info)
    monkeypatch.setattr(transcribe_mod, "_load_model", lambda *_a, **_kw: fake_model)

    events: list[tuple[float, str, dict]] = []

    class _Collector:
        def __call__(self, frac: float, msg: str) -> None:
            events.append((frac, msg, {}))

        def emit_stage(self, frac: float, msg: str, **meta) -> None:
            events.append((frac, msg, meta))

    out = transcribe_mod.transcribe_audio(wav, opt, media_duration=10.0, progress=_Collector())
    assert len(out.segments) == 2
    substages = [ev[2].get("substage") for ev in events]
    assert "loading_model" in substages
    assert "asr_vad" in substages
    assert "transcribing" in substages
    transcribing_msgs = [ev[1] for ev in events if ev[2].get("substage") == "transcribing"]
    assert transcribing_msgs
    assert all("%" not in msg for msg in transcribing_msgs), f"não deve haver % conflitante na mensagem: {transcribing_msgs}"
    assert any(ev[2].get("audio_pos") == pytest.approx(10.0) for ev in events)
    assert any("CPU" in (ev[2].get("engine_label") or "") for ev in events)


def test_pipeline_progresso_monotonico_e_continuo(silent_video: Path, tmp_path: Path, monkeypatch):
    # Simula vídeo com trilha de áudio para validar mapeamento proporcional de todas as etapas ativas
    events: list[dict] = []

    class _Reporter:
        def __call__(self, stage: str, fraction: float, message: str) -> None:
            self.emit_dict(stage, fraction, message)

        def emit_dict(self, stage: str, fraction: float, message: str, **meta) -> None:
            events.append({"stage": stage, "fraction": fraction, "message": message, **meta})

    from lauda.types import AudioStreamInfo, ProbeResult

    fake_probe = ProbeResult(
        format_name="mp4", duration=20.0,
        audio=[AudioStreamInfo(index=1, codec="aac", sample_rate=16000, channels=1)],
        video=[],
    )
    monkeypatch.setattr(pipeline, "probe_media", lambda _p: fake_probe)

    def fake_extract(_src, dst, **_kw):
        emit_stage_progress(_kw.get("progress"), 0.5, "Extraindo...", substage="extract", audio_pos=10.0, audio_total=20.0)
        Path(dst).write_bytes(b"RIFF" + b"\x00" * 100)
        return Path(dst)

    monkeypatch.setattr(pipeline, "extract_audio", fake_extract)
    monkeypatch.setattr(pipeline, "analyze_audio", lambda _w, **_kw: pipeline.AudioDiagnostics(analyzed=True))

    def fake_transcribe(_w, _opts, **kw):
        p = kw.get("progress")
        emit_stage_progress(p, 0.0, "Carregando modelo...", substage="loading_model", indeterminate=True)
        emit_stage_progress(p, 0.5, "Transcrevendo 00:10 / 00:20", substage="transcribing", indeterminate=False, audio_pos=10.0, audio_total=20.0)
        emit_stage_progress(p, 1.0, "Transcrevendo 00:20 / 00:20", substage="transcribing", indeterminate=False, audio_pos=20.0, audio_total=20.0)
        return transcribe_mod.TranscriptionOutput(
            segments=[SegmentInfo(id=0, start=0.0, end=20.0, text="oi")],
            text="oi",
            language=LanguageInfo(code="pt", probability=0.99, source="auto"),
            duration=20.0,
        )

    monkeypatch.setattr(pipeline, "transcribe_audio", fake_transcribe)
    monkeypatch.setattr(diarize_mod, "check_readiness", lambda _o: diarize_mod.DiarizationReadiness(False, "off"))

    opt = JobOptions(input_path=silent_video, output_dir=tmp_path / "out", diarize=False, summarize=False, auto_title=False)
    pipeline.process_media(opt, progress=_Reporter(), resume=False)

    fractions = [e["fraction"] for e in events]
    assert fractions == sorted(fractions), f"progresso não pode regredir: {fractions}"
    assert fractions[0] < 0.05
    assert fractions[-1] == pytest.approx(1.0)
    # Verifica que não houve salto de 0.20 -> 0.80 -> 1.00
    assert any(0.30 < f < 0.70 for f in fractions), f"ASR deve preencher região intermediária: {fractions}"
