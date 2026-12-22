"""RUN-29: isolation, assignment, atomic learning and immutable snapshots."""
from __future__ import annotations

import copy
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import pytest

from lauda import voice_profiles as voices
from lauda.checkpoint import options_fingerprint
from lauda.config import JobOptions


def vector(index, value=1.0):
    result = [0.0] * voices.DIMENSION
    result[index] = value
    return result


@pytest.fixture
def bank(tmp_path):
    path = tmp_path / "profile" / "voice_profiles.json"
    for name in ("Ana", "Bia", "Externa"):
        voices.change("save-person", {"name": name}, path=path)
    people = voices.load(path)["people"]
    for index, person in enumerate(people):
        voices.change("learn", {"id": person["id"], "embedding": vector(index), "confirmed": True}, path=path)
    bank = voices.change("save-preset", {"name": "Equipe", "person_ids": [p["id"] for p in people[:2]]}, path=path)
    return path, bank, voices.snapshot(bank, bank["presets"][0]["id"])


def test_matching_restrito_confirmado_sugestao_convidado(bank):
    _, _, preset = bank
    ambiguous = vector(0, 0.7)
    ambiguous[3] = 0.71414284285
    matches = voices.match({"S0": vector(0), "S1": vector(1), "S2": vector(2)}, preset)
    assert [m["status"] for m in matches] == ["confirmed", "confirmed", "guest"]
    assert matches[2]["name"] is None and matches[2]["label"].startswith("Convidado")
    suggestion = voices.match({"S0": ambiguous}, preset)[0]
    assert suggestion["status"] == "suggestion" and suggestion["label"].startswith("Convidado")
    assert suggestion["name"] == "Ana"


def test_um_para_um_e_empate_nao_forca_identidade(bank):
    _, _, preset = bank
    matches = voices.match({"S0": vector(0), "S1": vector(0)}, preset)
    ids = [m["person_id"] for m in matches if m["person_id"]]
    assert len(ids) == len(set(ids)) == 1
    assert all(m["status"] != "confirmed" for m in matches)
    equal = vector(0)
    equal[1] = 1
    assert voices.match({"S": equal}, preset)[0]["status"] == "guest"


def test_snapshot_capturado_reinicio_sem_audio_e_fingerprint(bank, tmp_path):
    path, library, preset = bank
    options = JobOptions(input_path=tmp_path / "audio.wav", output_dir=tmp_path, meeting_preset=preset, initial_prompt="SIGLA")
    before = options.to_dict()
    original_key = options_fingerprint(options)
    voices.change("save-person", {"id": library["people"][0]["id"], "name": "Ana nova"}, path=path)
    voices.change("delete-person", {"id": library["people"][1]["id"]}, path=path)
    assert options.to_dict() == before
    restored = JobOptions.from_dict(before)
    assert "Ana nova" not in restored.effective_initial_prompt
    assert "SIGLA" in restored.effective_initial_prompt and "Ana" in restored.effective_initial_prompt
    assert options_fingerprint(restored) == original_key
    assert options_fingerprint(replace(restored, meeting_preset=None)) != original_key
    assert not list(path.parent.rglob("*.wav"))
    assert all(p["model"] == voices.MODEL for p in voices.load(path)["people"])


def test_validacao_recusa_sem_mutacao_e_recupera_backup(bank):
    path, library, preset = bank
    before = path.read_bytes()
    with pytest.raises(ValueError):
        voices.change("learn", {"id": library["people"][0]["id"], "embedding": vector(1), "confirmed": False}, path=path)
    with pytest.raises(ValueError):
        voices.change("save-preset", {"name": "Invalido", "person_ids": ["fora"]}, path=path)
    with pytest.raises(ValueError):
        voices.change("save-person", {"name": "Ana"}, path=path)
    assert path.read_bytes() == before
    invalid = copy.deepcopy(preset)
    invalid["participants"][0]["embedding"][0] = float("nan")
    with pytest.raises(ValueError):
        voices.validate_snapshot(invalid)
    path.write_text("{", encoding="utf-8")
    assert voices.load(path)["version"] == 1
    assert list(path.parent.glob("*.corrupt-*"))


def test_aprendizado_concorrente_sem_perder_atualizacoes(bank):
    path, library, _ = bank
    pid = library["people"][0]["id"]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda _: voices.change("learn", {"id": pid, "embedding": vector(0), "confirmed": True}, path=path), range(8)))
    person = next(p for p in voices.load(path)["people"] if p["id"] == pid)
    assert person["samples"] == 9
    assert sum(v*v for v in person["embedding"]) == pytest.approx(1)


def test_perfis_isolados_e_versao_incompativel(bank, tmp_path):
    path, _, _ = bank
    assert voices.load(tmp_path / "other" / "voice_profiles.json")["people"] == []
    path.write_text('{"version": 99, "people": [], "presets": []}', encoding="utf-8")
    with pytest.raises(ValueError):
        voices.load(path)
    with pytest.raises(ValueError):
        voices.change("save-person", {"name": "Nova"}, path=path)


def test_diarizacao_integra_rotulos_estatisticas_e_fallback(bank, tmp_path, monkeypatch):
    from lauda import diarize
    from lauda.types import SegmentInfo

    _, _, preset = bank
    preset["participants"][0]["subtitle_preferences"] = {"max_words": 3}
    options = JobOptions(input_path=tmp_path / "audio.wav", output_dir=tmp_path, diarize=True, meeting_preset=preset)
    monkeypatch.setattr(diarize, "check_readiness", lambda _: diarize.DiarizationReadiness(True, "ok", "ecapa"))

    def infer(*args, centroids=None):
        centroids.update(SPEAKER_00=vector(0), SPEAKER_01=vector(2))
        return [diarize.SpeakerTurn(0, 2, "SPEAKER_00"), diarize.SpeakerTurn(2, 4, "SPEAKER_01")], 2

    monkeypatch.setattr(diarize, "_run_ecapa_with_diagnostics", infer)
    segments = [SegmentInfo(id=i, start=i*2, end=i*2+2, text="fala") for i in range(2)]
    info = diarize.diarize(options.input_path, options, segments=segments)
    assert info.available and info.speaker_count == 2
    assert [s.speaker for s in segments] == ["Ana", "Convidado / SPEAKER_01"]
    assert info.voice_matches[0]["status"] == "confirmed"
    assert segments[0].subtitle_preferences == {"max_words": 3}
    assert segments[1].subtitle_preferences == {}
    monkeypatch.setattr(voices, "match", lambda *a, **kwargs: (_ for _ in ()).throw(ValueError("indisponível")))
    info = diarize.diarize(options.input_path, options, segments=segments)
    assert info.available and "indisponível" in info.reason
    assert all(s.speaker.startswith("Convidado") for s in segments)


def test_matching_funciona_sem_scipy_com_hungarian_puro(bank, monkeypatch):
    import sys

    _, _, preset = bank
    monkeypatch.setitem(sys.modules, "scipy", None)
    monkeypatch.setitem(sys.modules, "scipy.optimize", None)
    matches = voices.match({"S0": vector(0), "S1": vector(1), "S2": vector(2)}, preset)
    assert [m["status"] for m in matches] == ["confirmed", "confirmed", "guest"]
    assert [m["name"] for m in matches] == ["Ana", "Bia", None]
    # Empate 1:1 com vetor idêntico mantém a mesma política conservadora sem scipy.
    tied = voices.match({"S0": vector(0), "S1": vector(0)}, preset)
    assert sum(1 for m in tied if m["person_id"]) == 1
    assert all(m["status"] != "confirmed" for m in tied)
