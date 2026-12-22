"""RUN-30: explicit learning, stale revisions, sample limits, review provenance."""
from __future__ import annotations

import copy
import json
import wave

import numpy as np
import pytest
from tests_helpers import make_result

from lauda import voice_profiles, voice_tasks
from lauda.desktop_services import run_task
from lauda.serialize import read_json, write_json
from lauda.transcript_edit import edit_transcript
from lauda.types import SegmentInfo


@pytest.fixture
def sample(tmp_path, monkeypatch):
    monkeypatch.setenv("LAUDA_PROFILE_DIR", str(tmp_path / "profile"))
    media = tmp_path / "speech.wav"
    with wave.open(str(media), "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(b"\0\0" * 16000 * 4)
    library = run_task("voice-profiles", {"operation": "save-person", "name": "Ana"})["library"]
    person = library["people"][0]
    result = make_result("fala limpa")
    result.source.path = str(media)
    result.outputs = {"original": str(media)}
    result.segments = [SegmentInfo(id=0, start=0, end=2, text="fala limpa", speaker="Ana")]
    result.diarization.voice_matches = [{"speaker": "SPEAKER_00", "label": "Ana", "name": "Bia", "person_id": "bia", "similarity": .7, "status": "suggestion"}]
    data_path = tmp_path / "speech.data.json"
    write_json(data_path, result)
    payload = {"operation": "learn-result", "id": person["id"], "data_path": str(data_path), "confirmed": True,
               "expected_segments": [{"index": 0, "start": 0, "end": 2, "text": "fala limpa", "speaker": "Ana"}]}
    vector = np.zeros((1, 192), dtype=np.float32)
    vector[0, 0] = 1
    monkeypatch.setattr(voice_tasks, "encode_segments", lambda *a, **kw: (vector, [(0, 0, 2)]))
    return media, data_path, payload


def test_aprende_so_selecao_salva_e_preserva_resultado_original(sample):
    media, data, payload = sample
    before = data.read_bytes(), media.read_bytes()
    result = run_task("voice-profiles", payload)
    person = result["library"]["people"][0]
    assert result["ok"] and person["samples"] == 1 and person["embedding"][0] == 1
    assert person["speech_rhythm"] == {"mean_cps": 4.5, "m2": 0., "samples": 1}
    assert before == (data.read_bytes(), media.read_bytes())
    assert set(voice_profiles.load()) == {"version", "people", "presets"}


@pytest.mark.parametrize("patch", [
    {"confirmed": False}, {"expected_segments": []},
    {"expected_segments": [{"index": 0, "start": 0, "end": 2, "text": "não salvo", "speaker": "Ana"}]},
    {"expected_segments": [{"index": True, "start": 0, "end": 2, "text": "fala limpa", "speaker": "Ana"}]},
    {"embedding": [1]}, {"id": "ausente"},
])
def test_recusa_sem_aprender(sample, patch):
    _, _, payload = sample
    with pytest.raises(ValueError):
        run_task("voice-profiles", {**payload, **patch})
    assert voice_profiles.load()["people"][0]["samples"] == 0


def test_revisao_mudou_durante_inferencia_nao_contamina_banco(sample, monkeypatch):
    _, data, payload = sample
    real = voice_tasks.encode_segments

    def changed(*args, **kwargs):
        current = read_json(data)
        current.segments[0].text = "Outra revisão"
        write_json(data, current)
        return real(*args, **kwargs)

    monkeypatch.setattr(voice_tasks, "encode_segments", changed)
    with pytest.raises(ValueError, match="mudou durante"):
        run_task("voice-profiles", payload)
    assert voice_profiles.load()["people"][0]["samples"] == 0


def test_original_ausente_e_pesos_ausentes_nao_aprendem(sample, monkeypatch):
    media, _, payload = sample
    monkeypatch.setattr(voice_tasks, "encode_segments", lambda *a, **kw: (_ for _ in ()).throw(ValueError("pesos ausentes")))
    with pytest.raises(ValueError, match="pesos ausentes"):
        run_task("voice-profiles", payload)
    media.unlink()
    with pytest.raises(ValueError, match="Mídia original ausente"):
        run_task("voice-profiles", payload)
    assert voice_profiles.load()["people"][0]["samples"] == 0


def test_importacao_amostra_confirmada_sem_audio_retido(sample):
    media, _, payload = sample
    result = run_task("voice-profiles", {"operation": "learn-sample", "id": payload["id"], "source_path": str(media), "confirmed": True})
    assert result["library"]["people"][0]["samples"] == 1
    assert "speech_rhythm" not in result["library"]["people"][0]
    assert not list(voice_profiles.bank_path().parent.glob("*.wav"))


def test_aceitar_corrigir_sugestao_preserva_escore_e_proveniencia(sample):
    _, data, _ = sample
    original = read_json(data).diarization.voice_matches[0]
    result = edit_transcript({"data_path": str(data), "edits": [{"index": 0, "speaker": "Bia"}]})
    assert result["ok"]
    identity = read_json(data).diarization.voice_matches[0]
    assert identity["review_status"] == "accepted" and identity["reviewed_name"] == "Bia"
    assert all(identity[k] == original[k] for k in original)
    edit_transcript({"data_path": str(data), "speaker_renames": {"Bia": "Carla"}})
    assert read_json(data).diarization.voice_matches[0]["review_status"] == "corrected"
    # Restoring earlier content is explicit and keeps the original matching record.
    assert json.loads(data.read_text(encoding="utf-8"))["diarization"]["voice_matches"][0]["name"] == "Bia"


def test_exclusao_remove_referencias_mas_preserva_snapshot(sample):
    _, _, payload = sample
    library = run_task("voice-profiles", {"operation": "save-preset", "name": "Equipe", "person_ids": [payload["id"]]})["library"]
    captured = voice_profiles.snapshot(library, library["presets"][0]["id"])
    original = copy.deepcopy(captured)
    run_task("voice-profiles", {"operation": "delete-person", "id": payload["id"]})
    assert voice_profiles.load()["presets"] == [] and captured == original
