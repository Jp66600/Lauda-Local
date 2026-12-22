"""RUN-74 / GI-78: tradução de legendas preservando horários, 1:1 com o original."""

from __future__ import annotations

import json
import re
import threading
import zipfile
from pathlib import Path

import pytest
from conftest import ffmpeg_required

from lauda import inference, ollama_runtime, summarize, translate
from lauda.config import JobOptions
from lauda.serialize import from_json_dict, to_json_dict
from lauda.subtitles import render_srt

TIMES = re.compile(r"^\d.* --> .*$", re.M)


def _segments(count: int = 6) -> list[dict]:
    return [
        {"id": i, "start": i * 4.0, "end": i * 4.0 + 3.217, "speaker": "Ana" if i % 2 else "Beto", "text": f"Esta é a fala número {i} da reunião."}
        for i in range(count)
    ]


def _work(tmp_path: Path, *, segments: list[dict] | None = None, language: str = "pt", zipped: bool = False, effective: dict | None = None) -> Path:
    job = tmp_path / "Reunião"
    meta = job / ".lauda"
    meta.mkdir(parents=True)
    media = tmp_path / "Reunião.mp4"
    media.write_bytes(b"midia original")
    data = meta / "Reunião.data.json"
    payload = {
        "schema_version": 1, "subject": "Reunião", "file_stem": "Reunião",
        "source": {"name": media.name, "path": str(media), "size_bytes": 14, "size_human": "14 B", "sha256": "a" * 64, "modified_at": "2026-12-21T10:00:00-03:00"},
        "probe": {}, "language": {"code": language, "probability": 0.9},
        "processing": {"model": "tiny", "device": "cpu", "effective_options": {
            "subtitle_density": "equilibrada",
            "output_plan": [{"content": "subtitles", "format": "srt", "options": {"density": "equilibrada"}}, {"content": "transcript", "format": "txt"}],
            **(effective or {}),
        }},
        "segments": segments if segments is not None else _segments(),
        "summary": {"available": False},
    }
    result = from_json_dict(payload)
    srt = job / "Reunião.srt"
    srt.write_text(render_srt(result.segments, density="equilibrada"), encoding="utf-8", newline="\n")
    transcript = job / "Reunião.transcript.txt"
    transcript.write_text("original", encoding="utf-8")
    payload["outputs"] = {"data.json": str(data), "srt": str(srt), "transcript.txt": str(transcript)}
    payload["deliveries"] = [
        {"id": "subtitles.srt", "status": "done", "path": str(srt)},
        {"id": "transcript.txt", "status": "done", "path": str(transcript)},
    ]
    if zipped:
        payload["outputs"]["zip"] = str(job / "Reunião.zip")
        (job / "Reunião.zip").write_bytes(b"")
    data.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return data


def _items(prompt: str) -> list[dict]:
    return json.loads(prompt.split("LEGENDAS:\n", 1)[1])


@pytest.fixture
def model(monkeypatch):
    """Ollama simulado: `answer(items)` devolve o JSON da resposta."""
    state = {"calls": [], "answer": lambda items: [{"id": i["id"], "texto": f"EN {i['texto']}"} for i in items], "unloads": 0}

    def chat(options, prompt, model=None, **kwargs):
        assert kwargs["system"] == translate._SYSTEM
        assert kwargs["think"] is False
        cancel = inference.state.get()["cancel"]
        if cancel is not None and cancel.is_set():
            raise InterruptedError
        items = _items(prompt)
        state["calls"].append(items)
        answer = state["answer"](items)
        return answer if isinstance(answer, str) else json.dumps({"traducoes": answer}, ensure_ascii=False)

    monkeypatch.setattr(summarize, "_chat", chat)
    monkeypatch.setattr(summarize, "ensure_ollama", lambda *a, **k: (True, None))
    monkeypatch.setattr(summarize, "list_models", lambda options: (["qwen3:0.6b"], "ok"))
    monkeypatch.setattr(summarize, "pick_model", lambda options, names: ("qwen3:0.6b", "ok"))
    monkeypatch.setattr(ollama_runtime, "unload", lambda *a: state.__setitem__("unloads", state["unloads"] + 1) or (True, ""))
    return state


def _saved(data: Path) -> dict:
    return json.loads(data.read_text(encoding="utf-8"))


def test_translated_srt_and_vtt_keep_index_times_and_speakers(tmp_path, model):
    data = _work(tmp_path)
    job = data.parent.parent
    before = {path: path.read_bytes() for path in (job / "Reunião.srt", job / "Reunião.transcript.txt", tmp_path / "Reunião.mp4")}
    segments = _saved(data)["segments"]

    seen: list[tuple[str, float]] = []
    out = translate.translate_work({"data_path": str(data), "language": "en", "formats": ["srt", "vtt", "txt"]}, progress=lambda m, f: seen.append((m, f)))

    assert out["ok"], out
    assert [Path(f).name for f in out["files"]] == ["Reunião.en.srt", "Reunião.en.vtt", "Reunião.en.transcript.txt"]
    original = (job / "Reunião.srt").read_text(encoding="utf-8")
    translated = (job / "Reunião.en.srt").read_text(encoding="utf-8")
    assert TIMES.findall(translated) == TIMES.findall(original)
    assert re.findall(r"^\d+$", translated, re.M) == re.findall(r"^\d+$", original, re.M)
    assert re.findall(r"\[(?:Ana|Beto)\]", translated) == re.findall(r"\[(?:Ana|Beto)\]", original)
    assert translated.count("EN ") == len(out and _saved(data)["translations"][0]["cues"])
    assert (job / "Reunião.en.vtt").read_text(encoding="utf-8").startswith("WEBVTT\n")
    assert all(path.read_bytes() == content for path, content in before.items())
    assert _saved(data)["segments"] == to_json_dict(from_json_dict({**_saved(data), "segments": segments}))["segments"]
    assert _saved(data)["outputs"]["translation.en.srt"].endswith("Reunião.en.srt")
    assert seen and 0 <= seen[0][1] < 1 and "lote 1 de" in seen[0][0]
    assert model["unloads"] == 1


def test_bilingual_keeps_both_languages_and_reuses_the_translation(tmp_path, model):
    data = _work(tmp_path)
    job = data.parent.parent
    translate.translate_work({"data_path": str(data), "language": "en"})
    calls = len(model["calls"])
    out = translate.translate_work({"data_path": str(data), "language": "en", "mode": "bilingual"})
    assert out["ok"]
    assert len(model["calls"]) == calls, "a tradução pronta não volta ao modelo"
    text = (job / "Reunião.pt-en.srt").read_text(encoding="utf-8")
    assert TIMES.findall(text) == TIMES.findall((job / "Reunião.srt").read_text(encoding="utf-8"))
    first = text.split("\n\n")[0].splitlines()
    assert first[2].startswith("[Beto] Esta é a fala")
    assert first[-1].startswith("EN Esta") or any(line.startswith("EN ") for line in first[3:])
    assert (job / "Reunião.en.srt").is_file()


def test_long_segments_follow_the_cues_already_on_disk(tmp_path, model):
    long = [{"id": 0, "start": 0.0, "end": 24.0, "speaker": None, "text": "Primeiro ponto da pauta, " * 12 + "fim."}]
    data = _work(tmp_path, segments=long)
    original = (data.parent.parent / "Reunião.srt").read_text(encoding="utf-8")
    assert len(TIMES.findall(original)) > 1
    assert translate.translate_work({"data_path": str(data), "language": "es"})["ok"]
    assert TIMES.findall((data.parent.parent / "Reunião.es.srt").read_text(encoding="utf-8")) == TIMES.findall(original)


@pytest.mark.parametrize("answer", [
    "sem json", {"outra": 1}, [{"id": 1, "texto": "a"}], [{"id": 1, "texto": "a"}, {"id": 1, "texto": "b"}],
    [{"id": 1, "texto": "a"}, {"id": 9, "texto": "b"}], [{"id": 1, "texto": "a"}, {"id": 2, "texto": " "}],
    [{"id": 1, "texto": "a"}, {"id": 2, "texto": "0 --> 1"}], [{"id": "1", "texto": "a"}, {"id": 2, "texto": "b"}],
])
def test_batch_answer_is_all_or_nothing(answer):
    raw = answer if isinstance(answer, str) else json.dumps({"traducoes": answer} if isinstance(answer, list) else answer)
    with pytest.raises(ValueError):
        translate.parse_batch(raw, [1, 2])


def test_batch_answer_is_matched_by_id_not_by_order():
    raw = json.dumps({"traducoes": [{"id": 2, "texto": "b\nb"}, {"id": 1, "texto": "a"}]})
    assert translate.parse_batch(raw, [1, 2]) == {1: "a", 2: "b b"}


def test_merged_answers_split_the_batch_until_it_aligns(tmp_path, model):
    good = model["answer"]
    model["answer"] = lambda items: good(items)[:-1] if len(items) > 2 else good(items)
    data = _work(tmp_path, segments=_segments(9))
    assert translate.translate_work({"data_path": str(data), "language": "en"})["ok"]
    for cue in _saved(data)["translations"][0]["cues"]:
        assert cue["text"] == f"EN {cue['source']}"


def test_partial_failure_writes_nothing_and_resumes_only_what_is_missing(tmp_path, model):
    data = _work(tmp_path, segments=_segments(45))
    job = data.parent.parent
    good = model["answer"]
    total = len(TIMES.findall((job / "Reunião.srt").read_text(encoding="utf-8")))
    assert total > 20
    model["answer"] = lambda items: "quebrado" if any(i["id"] == 25 for i in items) else good(items)
    out = translate.translate_work({"data_path": str(data), "language": "en"})
    assert out["ok"] is False
    assert out["translated"] == total - 1
    assert "continuar" in out["error"]
    assert not (job / "Reunião.en.srt").exists()
    assert "translation.en.srt" not in _saved(data)["outputs"]

    model["answer"] = good
    model["calls"].clear()
    assert translate.translate_work({"data_path": str(data), "language": "en"})["ok"]
    assert [[i["id"] for i in call] for call in model["calls"]] == [[25]]


def test_hopeless_model_stops_early(tmp_path, model):
    model["answer"] = lambda items: "nada"
    data = _work(tmp_path, segments=_segments(45))
    before = data.read_bytes()
    out = translate.translate_work({"data_path": str(data), "language": "en"})
    assert out["ok"] is False
    assert out["translated"] == 0
    assert len(model["calls"]) < 20
    assert data.read_bytes() == before


def test_cancel_keeps_finished_batches_and_writes_no_file(tmp_path, model):
    data = _work(tmp_path, segments=_segments(45))
    cancel = threading.Event()
    good = model["answer"]

    def answer(items):
        if model["calls"][1:]:
            cancel.set()
            raise InterruptedError
        return good(items)

    model["answer"] = answer
    out = translate.translate_work({"data_path": str(data), "language": "en"}, cancel=cancel)
    assert out["cancelled"] is True
    assert out["translated"] == 20
    assert not list(data.parent.parent.glob("*.en.*"))


def test_server_failure_is_explained(tmp_path, model):
    def answer(items):
        raise ConnectionResetError("caiu")

    model["answer"] = answer
    out = translate.translate_work({"data_path": str(_work(tmp_path)), "language": "en"})
    assert out["ok"] is False
    assert "parou de responder" in out["error"]
    assert len(model["calls"]) == 1


def test_transcript_edited_during_translation_is_refused(tmp_path, model):
    data = _work(tmp_path)
    good = model["answer"]

    def answer(items):
        raw = _saved(data)
        raw["segments"][0]["text"] = "Texto corrigido."
        data.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
        return good(items)

    model["answer"] = answer
    with pytest.raises(ValueError, match="mudou durante"):
        translate.translate_work({"data_path": str(data), "language": "en"})
    assert not list(data.parent.parent.glob("*.en.*"))


def test_later_edit_marks_the_translation_stale_and_forces_a_new_one(tmp_path, model):
    data = _work(tmp_path)
    translate.translate_work({"data_path": str(data), "language": "en"})
    result = from_json_dict(_saved(data))
    assert to_json_dict(result)["translations"][0]["stale"] is False
    result.segments[0].text = "Outra fala."
    edited = to_json_dict(result)
    assert edited["translations"][0]["stale"] is True
    data.write_text(json.dumps(edited, ensure_ascii=False), encoding="utf-8")
    model["calls"].clear()
    assert translate.translate_work({"data_path": str(data), "language": "en"})["ok"]
    assert sum(len(call) for call in model["calls"]) == len(edited["translations"][0]["cues"])


def test_user_file_with_the_same_name_is_never_overwritten(tmp_path, model):
    data = _work(tmp_path)
    mine = data.parent.parent / "Reunião.en.srt"
    mine.write_text("minha tradução", encoding="utf-8")
    with pytest.raises(ValueError, match="não foi criado"):
        translate.translate_work({"data_path": str(data), "language": "en"})
    assert mine.read_text(encoding="utf-8") == "minha tradução"
    assert model["calls"] == []


@pytest.mark.parametrize("payload", [
    {"language": "pt"}, {"language": "ja"}, {"language": "en", "mode": "x"}, {"language": "en", "formats": []},
    {"language": "en", "formats": ["srt", "srt"]}, {"language": "en", "formats": ["exe"]}, {"language": "en", "formats": ["mp4"]},
])
def test_invalid_requests_are_refused_before_the_model(tmp_path, model, payload):
    with pytest.raises(ValueError):
        translate.translate_work({"data_path": str(_work(tmp_path)), **payload})
    assert model["calls"] == []


def test_archive_and_rename_follow_translated_files(tmp_path, model):
    from lauda.desktop_services import rename_job

    data = _work(tmp_path, zipped=True)
    job = data.parent.parent
    translate.translate_work({"data_path": str(data), "language": "en"})
    with zipfile.ZipFile(job / "Reunião.zip") as pack:
        assert any(name.endswith("Reunião.en.srt") for name in pack.namelist())
    out = rename_job({"data_path": str(data), "title": "Plano novo"})
    moved = Path(out["outputs"]["translation.en.srt"])
    assert moved.is_file()
    assert moved.name == f"{out['file_stem']}.en.srt"
    assert not (job / "Reunião.en.srt").exists()


def test_video_uses_translated_cues_and_more_lines_when_bilingual(tmp_path, model, monkeypatch):
    from lauda import video_subtitle

    data = _work(tmp_path)
    raw = _saved(data)
    raw["probe"] = {"video": [{"index": 0, "codec": "h264", "width": 640, "height": 360}]}
    data.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    seen = {}
    steps: list = []

    def render(source, target, result, style, **kwargs):
        seen.update(source=source, texts=[s.text for s in result.segments], times=[(s.start, s.end) for s in result.segments], style=style)
        kwargs["progress"].report_stage("video", 0.5, "Gravando", substage="video", indeterminate=False)
        target.write_bytes(b"video")
        return target

    monkeypatch.setattr(video_subtitle, "render_subtitled_video", render)
    out = translate.translate_work({"data_path": str(data), "language": "en", "mode": "bilingual", "formats": ["srt", "mp4"]}, progress=lambda m, f: steps.append((m, f)))
    assert out["ok"], out
    assert Path(out["files"][-1]).name == "Reunião.pt-en.legendado.mp4"
    assert seen["source"].name == "Reunião.mp4"
    assert all("\nEN " in text for text in seen["texts"])
    assert seen["times"] == [(c["start"], c["end"]) for c in _saved(data)["translations"][0]["cues"]]
    assert seen["style"]["max_lines"] >= 4
    assert steps[-1] == ("Gravando", 0.75)

    def broken(*args, **kwargs):
        raise RuntimeError("sem libass")

    monkeypatch.setattr(video_subtitle, "render_subtitled_video", broken)
    out = translate.translate_work({"data_path": str(data), "language": "es", "formats": ["srt", "mp4"]})
    assert out["ok"] is False
    assert "sem libass" in out["error"]
    assert (data.parent.parent / "Reunião.es.srt").is_file()


def test_malformed_saved_translations_never_block_opening_the_work():
    assert translate.from_json("x") == []
    assert translate.from_json([{"language": "en"}, {"language": "xx", "source_hash": "a", "cues": []}, None]) == []


def _options(tmp_path, **extra) -> JobOptions:
    return JobOptions(input_path=tmp_path / "a.wav", output_dir=tmp_path, **extra)


def test_after_transcription_translates_and_writes_with_the_final_name(tmp_path, model):
    from lauda import archive

    data = _work(tmp_path)
    result = from_json_dict(_saved(data))
    options = _options(tmp_path, subtitle_translation={"language": "en", "mode": "bilingual"}, output_plan=[{"content": "subtitles", "format": "vtt"}])
    assert translate.translate_after_transcription(result, options) is None
    files = translate.write_after_transcription(archive.locate_job(data.parent, "Reunião"), result, options)
    assert [Path(f).name for f in files] == ["Reunião.pt-en.vtt"]

    model["answer"] = lambda items: "x"
    result.translations = []
    reason = translate.translate_after_transcription(result, options)
    assert "Traduzir legendas" in reason
    assert translate.write_after_transcription(archive.locate_job(data.parent, "Reunião"), result, options) == []

    same = from_json_dict({**_saved(data), "language": {"code": "en", "probability": 1}})
    assert "já está em inglês" in translate.translate_after_transcription(same, options)


def test_whisper_translate_is_opt_in(tmp_path):
    from lauda.checkpoint import options_fingerprint
    from lauda.transcribe import can_translate_audio

    plain = _options(tmp_path)
    on = _options(tmp_path, asr_translate=True)
    assert plain.asr_translate is False
    assert options_fingerprint(plain) != options_fingerprint(on)
    assert [m for m in ("tiny", "small", "large-v3", "large-v3-turbo", "distil-large-v3", "small.en") if can_translate_audio(m)] == ["tiny", "small", "large-v3"]
    with pytest.raises(ValueError):
        _options(tmp_path, asr_translate="sim")
    with pytest.raises(ValueError):
        _options(tmp_path, subtitle_translation={"language": "xx", "mode": "translated"})


def test_whisper_translate_reaches_the_engine_only_when_asked(tmp_path):
    from types import SimpleNamespace

    from lauda import transcribe
    from lauda.errors import TranscriptionError

    seen: list[dict] = []

    class Engine:
        def transcribe(self, _path, **kwargs):
            seen.append(kwargs)
            return iter([SimpleNamespace(id=0, start=0.0, end=1.0, text=" Hello.", words=None, avg_logprob=-0.1, no_speech_prob=0.0, compression_ratio=1.0, temperature=0.0)]), SimpleNamespace(language="pt", language_probability=0.9, duration=1.0)

    choice = SimpleNamespace(device="cpu", model="small", engine="ctranslate2", compute_type="int8", device_name="", notes=[])

    def run(options, model="small"):
        choice.model = model
        return transcribe._run_transcription(Engine(), choice, tmp_path / "a.wav", options, progress=None, media_duration=1.0)

    run(_options(tmp_path))
    assert "task" not in seen[0]
    assert run(_options(tmp_path, asr_translate=True)).text.strip() == "Hello."
    assert seen[1]["task"] == "translate"
    with pytest.raises(TranscriptionError):
        run(_options(tmp_path, asr_translate=True), "large-v3-turbo")


@ffmpeg_required
def test_job_translates_after_transcription_inside_the_same_run(tone_wav, tmp_path, model, monkeypatch):
    """Pipeline inteiro com ASR e Ollama simulados: arquivos, JSON, ZIP e motivo da falha."""
    from lauda import pipeline
    from lauda.hardware import RuntimeChoice
    from lauda.transcribe import TranscriptionOutput
    from lauda.types import LanguageInfo, SegmentInfo

    monkeypatch.setattr(pipeline, "transcribe_audio", lambda _wav, options, **_k: TranscriptionOutput(
        segments=[SegmentInfo(id=0, start=0.0, end=1.0, text="Olá"), SegmentInfo(id=1, start=2.0, end=3.0, text="Tchau")],
        text="Olá Tchau", language=LanguageInfo(code="pt"),
        runtime=RuntimeChoice(model=options.model, device="cpu", compute_type="int8", device_name=None, notes=[]),
    ))
    request = {"subtitle_translation": {"language": "en", "mode": "translated"}, "output_plan": [{"content": "subtitles", "format": "srt"}], "create_zip": True}
    stages: list[str] = []
    result = pipeline.process_media(_options_for(tone_wav, tmp_path / "ok", **request), resume=False, progress=lambda stage, *_a, **_k: stages.append(stage))
    english = Path(result.outputs["translation.en.srt"])
    assert TIMES.findall(english.read_text(encoding="utf-8")) == TIMES.findall(Path(result.outputs["srt"]).read_text(encoding="utf-8"))
    assert "EN Olá" in english.read_text(encoding="utf-8")
    assert "translation" in stages
    assert _saved(Path(result.outputs["data.json"]))["outputs"]["translation.en.srt"] == str(english)
    with zipfile.ZipFile(result.outputs["zip"]) as pack:
        assert any(name.endswith(english.name) for name in pack.namelist())

    model["answer"] = lambda items: "x"
    failed = pipeline.process_media(_options_for(tone_wav, tmp_path / "falha", **request), resume=False)
    assert Path(failed.outputs["srt"]).is_file()
    assert "translation.en.srt" not in failed.outputs
    assert any(item.startswith("Tradução das legendas:") for item in failed.partial_failures)


def _options_for(media: Path, output: Path, **extra) -> JobOptions:
    return JobOptions(input_path=media, output_dir=output, **extra)
