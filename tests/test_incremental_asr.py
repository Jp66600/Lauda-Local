"""RUN-13: committed windows, timestamp bounds and pipeline recovery."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
import wave
from dataclasses import asdict, replace
from pathlib import Path

import pytest

from lauda import incremental_asr, pipeline, transcribe
from lauda.config import JobOptions
from lauda.errors import TranscriptionError
from lauda.hardware import RuntimeChoice
from lauda.types import LanguageInfo, SegmentInfo, WordInfo


@pytest.fixture
def wav(tmp_path):
    path = tmp_path / "speech.wav"
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        stream.writeframes(b"\0\0" * 16000 * 65)
    return path


@pytest.fixture
def opts(tmp_path, wav):
    return JobOptions(input_path=wav, output_dir=tmp_path / "out", model="tiny",
                      asr_chunk_seconds=30, processing_profile="cpu_only")


def output(duration=30):
    return transcribe.TranscriptionOutput(
        segments=[SegmentInfo(id=0, start=0, end=duration, text="Olá mundo",
                              words=[WordInfo(start=0, end=duration, word="Olá mundo")])],
        language=LanguageInfo(code="pt", probability=0.9), duration=duration,
        duration_after_vad=duration / 2, batch_size=4,
        runtime=RuntimeChoice("cpu", "int8", "tiny", None, []),
        engine_version="test",
    )


def test_windows_without_persistence_keep_same_transcription_mode(wav, opts, monkeypatch):
    calls = []

    def infer(_path, _opts, **kw):
        calls.append(kw["media_duration"])
        return output(kw["media_duration"])

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    result = incremental_asr.transcribe_windows(wav, opts, None)
    assert calls == [30, 30, 5]
    assert result.duration_after_vad == 32.5
    assert result.batch_size == 4


def test_overshooting_timestamps_are_bounded_to_each_window(wav, opts, tmp_path, monkeypatch):
    monkeypatch.setattr(transcribe, "transcribe_audio", lambda *_a, **_kw: output(30.5))
    result = incremental_asr.transcribe_windows(wav, opts, tmp_path / "state.json")
    assert [s.end for s in result.segments] == [30, 60, 65]
    assert [s.words[0].end for s in result.segments] == [30, 60, 65]
    assert [s.id for s in result.segments] == [0, 1, 2]


def test_final_window_duration_need_not_be_a_whole_millisecond(wav, opts, tmp_path, monkeypatch):
    with wave.open(str(wav), "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        stream.writeframes(b"\0\0" * 1040009)  # 65.0005625 seconds
    monkeypatch.setattr(transcribe, "transcribe_audio", lambda *_a, **kw: output(kw["media_duration"]))
    result = incremental_asr.transcribe_windows(wav, opts, tmp_path / "state.json")
    assert result.segments[-1].end <= result.duration
    assert result.segments[-1].words[-1].end <= result.duration


def test_real_writer_death_before_replace_keeps_readable_snapshot(wav, opts, tmp_path, monkeypatch):
    state = tmp_path / "state.json"
    ready = tmp_path / "replace-ready"
    monkeypatch.setattr(transcribe, "transcribe_audio", lambda *_a, **kw: output(kw["media_duration"]))
    baseline = incremental_asr.transcribe_windows(wav, opts, state)
    before = state.read_bytes()
    script = Path(__file__).parent / "fixtures" / "incremental_snapshot_writer.py"
    env = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src")}
    child = subprocess.Popen([sys.executable, str(script), str(state), str(ready)], env=env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 10
        while not ready.exists() and time.monotonic() < deadline:
            assert child.poll() is None
            time.sleep(0.02)
        assert ready.exists()
        child.kill()
        child.wait(timeout=10)
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(timeout=10)
    assert state.read_bytes() == before
    assert not state.with_name(state.name + ".lock").exists()
    monkeypatch.setattr(transcribe, "transcribe_audio", lambda *_a, **_kw: pytest.fail("committed window repeated"))
    resumed = incremental_asr.transcribe_windows(wav, opts, state)
    assert asdict(baseline) == asdict(resumed)


def test_progress_within_window_does_not_claim_it_is_saved(wav, opts, tmp_path, monkeypatch):
    state = tmp_path / "state.json"
    events = []

    def infer(_path, _opts, **kw):
        kw["progress"](0.5, "transcrevendo")
        assert not state.exists()
        raise InterruptedError("killed during first window")

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    with pytest.raises(InterruptedError):
        incremental_asr.transcribe_windows(wav, opts, state, lambda *args: events.append(args))
    assert events and 0 < events[-1][0] < 1 / 3
    assert "salva" not in events[-1][1]


def test_snapshot_does_not_leave_persistent_lock_on_process_death(wav, opts, tmp_path, monkeypatch):
    state = tmp_path / "state.json"
    original = incremental_asr.json_store._atomic

    def interrupted(path, value):
        if path == state:
            raise InterruptedError("process died inside writer")
        return original(path, value)

    monkeypatch.setattr(transcribe, "transcribe_audio", lambda *_a, **_kw: output(5))
    # BaseException simulates hard death: the existing directory-lock protocol
    # cannot release a lock on that path, so this snapshot must not acquire one.
    def observe(path, value):
        assert not state.with_name(state.name + ".lock").exists()
        return interrupted(path, value)

    monkeypatch.setattr(incremental_asr.json_store, "_atomic", observe)
    with pytest.raises(InterruptedError):
        incremental_asr.transcribe_windows(wav, opts, state)
    assert not state.with_name(state.name + ".lock").exists()


@pytest.mark.parametrize("corrupt", [lambda s: s.pop("windows"),
                                   lambda s: s.update(windows={}),
                                   lambda s: s["windows"][0]["segments"][0].update(end=float("nan")),
                                   lambda s: s["windows"][0]["segments"][0].update(text=42)])
def test_invalid_snapshot_refused_before_inference(wav, opts, tmp_path, monkeypatch, corrupt):
    state = tmp_path / "state.json"
    monkeypatch.setattr(transcribe, "transcribe_audio", lambda *_a, **kw: output(kw["media_duration"]))
    incremental_asr.transcribe_windows(wav, opts, state)
    saved = json.loads(state.read_text(encoding="utf-8"))
    corrupt(saved)
    state.write_text(json.dumps(saved), encoding="utf-8")
    before = state.read_bytes()
    monkeypatch.setattr(transcribe, "transcribe_audio", lambda *_a, **_kw: pytest.fail("invalid snapshot consumed"))
    with pytest.raises(OSError, match="Checkpoint incremental ASR"):
        incremental_asr.transcribe_windows(wav, opts, state)
    assert state.read_bytes() == before


def test_wav_content_change_invalidates_snapshot(wav, opts, tmp_path, monkeypatch):
    state = tmp_path / "state.json"
    calls = []

    def infer(_path, _opts, **kw):
        calls.append(1)
        return output(kw["media_duration"])

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    incremental_asr.transcribe_windows(wav, opts, state)
    with wav.open("r+b") as stream:
        stream.seek(-2, 2)
        stream.write(b"\1\0")
    incremental_asr.transcribe_windows(wav, opts, state)
    assert len(calls) == 6


@pytest.mark.parametrize("operation", ["fsync", "replace"])
def test_write_failure_preserves_last_committed_window(wav, opts, tmp_path, monkeypatch, operation):
    state = tmp_path / "state.json"
    original = getattr(incremental_asr.json_store.os, operation)
    writes = []
    calls = []

    def infer(_path, _opts, **kw):
        calls.append(1)
        return output(kw["media_duration"])

    def fail(*args):
        writes.append(1)
        if len(writes) == 2:
            raise OSError("disco indisponível")
        return original(*args)

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    with monkeypatch.context() as patch:
        patch.setattr(incremental_asr.json_store.os, operation, fail)
        with pytest.raises(OSError, match="disco indisponível"):
            incremental_asr.transcribe_windows(wav, opts, state)
    assert len(json.loads(state.read_text(encoding="utf-8"))["windows"]) == 1
    assert not list(tmp_path.glob("*.tmp"))
    resumed = incremental_asr.transcribe_windows(wav, opts, state)
    assert len(calls) == 4 and len(resumed.segments) == 3


@pytest.mark.parametrize("change", ["language", "seconds", "models_dir"])
def test_changed_options_do_not_reuse_saved_windows(wav, opts, tmp_path, monkeypatch, change):
    calls = []

    def infer(_path, _opts, **kw):
        calls.append(1)
        return output(kw["media_duration"])

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    state = tmp_path / "state.json"
    incremental_asr.transcribe_windows(wav, opts, state)
    changed = {"language": {"language": "en"}, "seconds": {"asr_chunk_seconds": 60},
               "models_dir": {"models_dir": tmp_path / "other-models"}}[change]
    incremental_asr.transcribe_windows(wav, replace(opts, **changed), state)
    assert len(calls) == (5 if change == "seconds" else 6)


def test_failure_keeps_committed_windows_and_original_for_retry(wav, opts, tmp_path, monkeypatch):
    from lauda.types import AudioDiagnostics, AudioStreamInfo, ProbeResult

    root = tmp_path / "checkpoints"
    calls = []
    monkeypatch.setattr(pipeline, "probe_media", lambda _: ProbeResult(duration=65, audio=[AudioStreamInfo(index=0)]))
    monkeypatch.setattr(pipeline, "extract_audio", lambda source, target, **_: shutil.copyfile(source, target))
    monkeypatch.setattr(pipeline, "analyze_audio", lambda *_a, **_kw: AudioDiagnostics())
    monkeypatch.setattr(pipeline, "move_into", lambda *_a, **_kw: pytest.fail("unfinished original moved"))

    def infer(_path, _opts, **kw):
        calls.append(1)
        if len(calls) == 2:
            raise TranscriptionError("falha na segunda janela")
        return output(kw["media_duration"])

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    failed = pipeline.process_media(replace(opts, move_original=True), checkpoint_root=root)
    assert any("Transcrição:" in reason for reason in failed.partial_failures)
    assert list(root.glob("*/asr-windows.json")), "partial ASR was erased on optional failure"
    assert wav.exists()
    resumed = pipeline.process_media(opts, checkpoint_root=root)
    assert len(calls) == 4, "only the unfinished second and third windows should run"
    assert len(resumed.segments) == 3
    assert not list(root.glob("*/asr-windows.json"))


def test_pipeline_resume_false_honors_window_option(wav, opts, tmp_path, monkeypatch):
    from lauda.types import AudioDiagnostics, AudioStreamInfo, ProbeResult

    calls = []
    monkeypatch.setattr(pipeline, "probe_media", lambda _: ProbeResult(duration=65, audio=[AudioStreamInfo(index=0)]))
    monkeypatch.setattr(pipeline, "extract_audio", lambda source, target, **_: shutil.copyfile(source, target))
    monkeypatch.setattr(pipeline, "analyze_audio", lambda *_a, **_kw: AudioDiagnostics())
    monkeypatch.setattr(pipeline, "transcribe_audio", lambda *_a, **_kw: pytest.fail("continuous mode selected"))

    def infer(_path, _opts, **kw):
        calls.append(kw["media_duration"])
        return output(kw["media_duration"])

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    result = pipeline.process_media(opts, resume=False, checkpoint_root=tmp_path / "unused")
    assert calls == [30, 30, 5] and len(result.segments) == 3
    assert not (tmp_path / "unused").exists()


def test_silent_final_window_preserves_detected_language_and_runtime_notes(wav, opts, tmp_path, monkeypatch):
    calls = []

    def infer(*_a, **kw):
        calls.append(1)
        value = output(kw["media_duration"])
        if len(calls) == 1:
            value.runtime.notes.append("fallback da primeira janela")
        if len(calls) == 3:
            value.segments = []
            value.language = LanguageInfo(code="en", probability=0.1)
        return value

    monkeypatch.setattr(transcribe, "transcribe_audio", infer)
    first = incremental_asr.transcribe_windows(wav, opts, tmp_path / "state.json")
    restored = incremental_asr.transcribe_windows(wav, opts, tmp_path / "state.json")
    assert asdict(first) == asdict(restored)
    assert first.language.code == "pt"
    assert "fallback da primeira janela" in first.runtime.notes
