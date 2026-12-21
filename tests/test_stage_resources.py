"""RUN-16 model lifetimes, including cyclic native wrapper references."""
import gc

import pytest

from lauda import transcribe
from lauda.config import JobOptions
from lauda.hardware import RuntimeChoice


@pytest.mark.parametrize("engine", ["onnx", "ctranslate2"])
def test_failed_gpu_cycles_released_before_cpu_load(tmp_path, monkeypatch, engine):
    released = []

    class Model:
        def __init__(self):
            self.cycle = self

        def __del__(self):
            released.append(True)

    choice = RuntimeChoice("dml" if engine == "onnx" else "cuda", "float16", "tiny", "GPU", [], engine=engine)
    monkeypatch.setattr(transcribe, "select_runtime", lambda **_: choice)
    monkeypatch.setattr(transcribe, "detect_hardware", lambda: None)

    def failed_onnx(*_):
        retained = Model()
        assert retained.cycle is retained
        raise RuntimeError("out of memory")

    def cpu_load(*_a, **_kw):
        assert released, "ASR GPU model still alive at CPU load"
        return object(), RuntimeChoice("cpu", "int8", "tiny", "CPU", [])

    def run(model, runtime, *_a, **_kw):
        if runtime.device == "cuda":
            raise transcribe._GpuRuntimeFailure("out of memory")
        return transcribe.TranscriptionOutput(runtime=runtime)

    monkeypatch.setattr(transcribe, "_run_onnx", failed_onnx)
    monkeypatch.setattr(transcribe, "load_model_with_fallback", cpu_load if engine == "onnx" else lambda *_a, **_kw: (Model(), choice))
    monkeypatch.setattr(transcribe, "_load_model", lambda *_: cpu_load()[0])
    monkeypatch.setattr(transcribe, "_run_transcription", run)
    try:
        output = transcribe.transcribe_audio(tmp_path / "a.wav", JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out"))
        assert output.runtime.device == "cpu"
        if engine == "onnx":
            assert "DirectML" in " ".join(output.runtime.notes)
    finally:
        gc.collect()


@pytest.mark.parametrize("engine", ["onnx", "fallback"])
def test_checkpoint_and_subtitles_survive_ollama_failure(tmp_path, monkeypatch, tone_wav, engine):
    from pathlib import Path

    from lauda import checkpoint, pipeline
    from lauda.types import SegmentInfo, SummaryInfo

    monkeypatch.setattr(checkpoint, "CHECKPOINT_ROOT", tmp_path / "checkpoints")
    notes = [] if engine == "onnx" else ["ASR DirectML falhou (out of memory); usando CPU."]
    choice = RuntimeChoice("dml" if engine == "onnx" else "cpu", "float16" if engine == "onnx" else "int8", "tiny", "test", notes, engine="onnx" if engine == "onnx" else "ctranslate2")
    output = transcribe.TranscriptionOutput(segments=[SegmentInfo(id=0, start=0, end=2, text="Olá mundo preservado.")], text="Olá mundo preservado.", runtime=choice)
    monkeypatch.setattr(pipeline, "transcribe_audio", lambda *_a, **_kw: output)
    monkeypatch.setattr(pipeline, "summarize_transcript", lambda *_: SummaryInfo(available=False, reason="out of memory"))
    options = JobOptions(input_path=tone_wav, output_dir=tmp_path / "out", summarize=True, auto_title=False, word_timestamps=True, write_vtt=True)
    failed = pipeline.process_media(options)
    assert failed.processing.engine == choice.engine and failed.processing.device == choice.device
    assert "out of memory" in " ".join(failed.partial_failures)
    if engine == "onnx":
        assert "divisão do texto não tem precisão por palavra" in " ".join(failed.partial_failures)
    for key in ("srt", "vtt"):
        assert "Olá mundo preservado." in Path(failed.outputs[key]).read_text(encoding="utf-8")
    assert list((tmp_path / "checkpoints").glob("*/state.json"))
    monkeypatch.setattr(pipeline, "transcribe_audio", lambda *_a, **_kw: pytest.fail("checkpoint discarded"))
    monkeypatch.setattr(pipeline, "summarize_transcript", lambda *_: SummaryInfo(available=True, summary="Resumo recuperado"))
    resumed = pipeline.process_media(options)
    assert resumed.text == failed.text and resumed.summary.available
    assert resumed.processing.engine == choice.engine


def test_successful_asr_cycles_released_before_return(tmp_path, monkeypatch):
    released = []

    class Model:
        def __init__(self):
            self.cycle = self

        def __del__(self):
            released.append(True)

    choice = RuntimeChoice("cpu", "int8", "tiny", "CPU", [])
    monkeypatch.setattr(transcribe, "select_runtime", lambda **_: choice)
    monkeypatch.setattr(transcribe, "detect_hardware", lambda: None)
    monkeypatch.setattr(transcribe, "load_model_with_fallback", lambda *_a, **_kw: (Model(), choice))
    monkeypatch.setattr(transcribe, "_run_transcription", lambda *_a, **_kw: transcribe.TranscriptionOutput(runtime=choice))
    try:
        transcribe.transcribe_audio(tmp_path / "a.wav", JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out"))
        assert released, "ASR model retained until a later pipeline stage/window"
    finally:
        gc.collect()


def test_failed_cuda_load_releases_traceback_before_cpu_load(tmp_path, monkeypatch):
    released = []

    class Model:
        def __init__(self):
            self.cycle = self

        def __del__(self):
            released.append(True)

    choice = RuntimeChoice("cuda", "float16", "tiny", "GPU", [])
    monkeypatch.setattr(transcribe, "select_runtime", lambda **_: choice)
    monkeypatch.setattr(transcribe, "detect_hardware", lambda: None)

    def load(runtime, _):
        if runtime.device == "cuda":
            retained = Model()
            assert retained.cycle is retained
            raise RuntimeError("CUDA out of memory")
        assert released, "Failed CUDA load traceback retained at CPU load"
        return object()

    monkeypatch.setattr(transcribe, "_load_model", load)
    try:
        _, runtime = transcribe.load_model_with_fallback(JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path / "out"))
        assert runtime.device == "cpu"
    finally:
        gc.collect()

