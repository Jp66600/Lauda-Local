"""RUN-28: seleção, hipóteses independentes, tempos e preservação do original."""

from __future__ import annotations

import copy
import wave
from dataclasses import replace

import pytest

from lauda import asr_review
from lauda.checkpoint import options_fingerprint
from lauda.config import JobOptions
from lauda.hardware import RuntimeChoice
from lauda.serialize import from_json_dict, to_json_dict
from lauda.transcribe import TranscriptionOutput
from lauda.types import (
    AudioDiagnostics,
    JobResult,
    LanguageInfo,
    ProbeResult,
    ProcessingInfo,
    SegmentInfo,
    SourceInfo,
)


@pytest.fixture
def review_setup(tmp_path, monkeypatch):
    audio = tmp_path / "normalized.wav"
    with wave.open(str(audio), "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        stream.writeframes(b"\0\0" * 16000 * 6)
    options = JobOptions(input_path=audio, output_dir=tmp_path, asr_second_pass=True,
                         initial_prompt="ASSEM", model="tiny")
    choice = RuntimeChoice(device="cpu", compute_type="int8", model="tiny", device_name="CPU", notes=[])
    loaded = []
    monkeypatch.setattr(asr_review, "detect_hardware", lambda: None)
    monkeypatch.setattr(asr_review, "select_runtime", lambda **kw: choice)
    monkeypatch.setattr(asr_review, "_load_model", lambda *args, **kw: loaded.append(kw) or object())
    segments = [
        SegmentInfo(id=0, start=0, end=2, text="Claro.", avg_logprob=-0.2),
        SegmentInfo(id=1, start=2, end=4, text="Hipótese anterior.", avg_logprob=-1.3),
        SegmentInfo(id=2, start=4, end=6, text="Ruído.", no_speech_prob=0.9),
    ]
    return audio, options, segments, loaded


def test_revisa_so_suspeitos_sem_prompt_da_hipotese_e_sem_duplicar(review_setup, monkeypatch):
    audio, options, segments, loaded = review_setup
    original = copy.deepcopy(segments)
    calls = []

    def infer(model, choice, clip, opts, **kwargs):
        with wave.open(str(clip), "rb") as stream:
            assert stream.getnframes() == 32000
        assert opts.initial_prompt == "ASSEM"
        assert not opts.vad and not opts.condition_on_previous_text and not opts.asr_second_pass
        assert opts.beam_size > options.beam_size and opts.temperature != options.temperature
        calls.append(opts)
        return TranscriptionOutput(text="Alternativa.", segments=[
            SegmentInfo(id=0, start=0, end=2, text="Alternativa.", avg_logprob=-0.4)
        ])

    monkeypatch.setattr(asr_review, "_run_transcription", infer)
    reviews = asr_review.review_segments(audio, segments, options, LanguageInfo(code="pt"))
    assert len(calls) == 2 and len(loaded) == 1 and loaded[0] == {"offline_only": True}
    assert segments == original
    assert [entry["segment_index"] for entry in reviews] == [1, 2]
    assert reviews[0]["pass1"]["text"] == "Hipótese anterior."
    assert reviews[0]["pass2"]["segments"][0]["start"] == 2
    assert reviews[1]["pass2"]["segments"][0]["end"] == 6
    assert reviews[0]["delta_avg_logprob"] == pytest.approx(0.9)
    assert all(not entry["automatically_applied"] for entry in reviews)


def test_desligado_ou_sem_suspeitos_nao_carrega_modelo(review_setup):
    audio, options, segments, loaded = review_setup
    assert not asr_review.review_segments(audio, segments, replace(options, asr_second_pass=False), LanguageInfo())
    assert not asr_review.review_segments(audio, segments[:1], options, LanguageInfo())
    assert not loaded


def test_falha_de_modelo_preserva_ambas_trilhas_e_indica_erro(review_setup, monkeypatch):
    audio, options, segments, _ = review_setup

    def fail(*args, **kw):
        raise OSError("Modelo não instalado")

    monkeypatch.setattr(asr_review, "_load_model", fail)
    reviews = asr_review.review_segments(audio, segments, options, LanguageInfo())
    assert len(reviews) == 2
    assert all(entry["status"] == "error" and entry["pass2"] is None for entry in reviews)
    assert segments[1].text == "Hipótese anterior."


def test_falha_em_um_trecho_nao_impede_o_seguinte(review_setup, monkeypatch):
    audio, options, segments, _ = review_setup
    calls = []

    def infer(*args, **kw):
        calls.append(True)
        if len(calls) == 1:
            raise RuntimeError("Falha de inferência")
        return TranscriptionOutput(text="", segments=[])

    monkeypatch.setattr(asr_review, "_run_transcription", infer)
    reviews = asr_review.review_segments(audio, segments, options, LanguageInfo())
    assert [entry["status"] for entry in reviews] == ["error", "empty"]
    assert reviews[1]["pass2"]["text"] == ""
    assert segments[1].text == "Hipótese anterior."


def test_limiares_exatos_nao_reprocessam_e_opcoes_desligadas_preservam_chave(review_setup):
    _, options, _, _ = review_setup
    segment = SegmentInfo(id=0, start=0, end=1, text="No limite.", avg_logprob=-1,
                          no_speech_prob=0.6, compression_ratio=2.4)
    assert not asr_review.review_reasons(segment, options)
    off = replace(options, asr_second_pass=False)
    assert options_fingerprint(off) == options_fingerprint(replace(off, asr_review_logprob=-0.5))


def test_limites_vazios_e_compressao_suspeita(review_setup):
    _, options, _, _ = review_setup
    assert not asr_review.review_reasons(SegmentInfo(id=0, start=0, end=1, text=""), options)
    assert asr_review.review_reasons(SegmentInfo(id=0, start=0, end=1, text="x", compression_ratio=3), options) == ["compression_ratio"]
    for key, value in (("asr_review_logprob", float("nan")), ("asr_review_no_speech", 2),
                       ("asr_review_compression", 0), ("asr_second_pass", "sim"),
                       ("asr_review_model", "inexistente")):
        with pytest.raises(ValueError):
            replace(options, **{key: value})


def test_json_checkpoint_e_opcoes_preservam_revisoes(review_setup):
    _, options, segments, _ = review_setup
    result = JobResult(source=SourceInfo(name="test", path="test.wav", size_bytes=0,
                                       size_human="0 B", sha256="abc", modified_at=""),
                       probe=ProbeResult(), processing=ProcessingInfo(),
                       language=LanguageInfo(), diagnostics=AudioDiagnostics(), segments=segments,
                       asr_reviews=[{"pass1": {"text": "Antes"}, "pass2": {"text": "Depois"}}])
    assert from_json_dict(to_json_dict(result)).asr_reviews == result.asr_reviews
    assert from_json_dict({key: value for key, value in to_json_dict(result).items() if key != "asr_reviews"}).asr_reviews == []
    assert JobOptions.from_dict(options.to_dict()).asr_second_pass
    assert options_fingerprint(options) != options_fingerprint(replace(options, asr_second_pass=False))
    assert options_fingerprint(options) != options_fingerprint(replace(options, asr_review_logprob=-0.8))


def test_retomada_pipeline_preserva_revisoes_sem_refazer_asr(review_setup, tmp_path, monkeypatch):
    from lauda import pipeline
    from lauda.checkpoint import CheckpointStore, job_key
    from lauda.ffmpeg_tools import FFmpegTools
    from lauda.utils import sha256_file

    audio, options, segments, _ = review_setup
    root = tmp_path / "checkpoints"
    reviews = [{"segment_index": 1, "pass1": {"text": "Antes"}, "pass2": {"text": "Depois"}}]
    result = JobResult(
        source=pipeline.build_source_info(audio), probe=ProbeResult(duration=6),
        processing=ProcessingInfo(model="tiny", device="cpu"), language=LanguageInfo(code="pt"),
        diagnostics=AudioDiagnostics(), text=" ".join(seg.text for seg in segments),
        segments=segments, asr_reviews=reviews,
    )
    store = CheckpointStore(job_key(sha256_file(audio), options), root=root)
    store.save("asr", result, wav=audio)
    monkeypatch.setattr(pipeline, "probe_media", lambda _: result.probe)
    monkeypatch.setattr(pipeline, "resolve_tools", lambda: FFmpegTools("test", "test", "fixture"))

    def forbidden(*args, **kw):
        raise AssertionError("ASR/revisão não devem ser reexecutados na retomada")

    monkeypatch.setattr(pipeline, "transcribe_audio", forbidden)
    monkeypatch.setattr(asr_review, "review_segments", forbidden)
    resumed = pipeline.process_media(options, checkpoint_root=root)
    assert resumed.asr_reviews == reviews
    from lauda.serialize import read_json

    assert read_json(resumed.outputs["data.json"]).asr_reviews == reviews
