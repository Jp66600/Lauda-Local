"""Per-person word caps: exact text, isolated profiles and compatible exports."""
from __future__ import annotations

import copy
import hashlib
import math
from dataclasses import asdict
from itertools import pairwise
from pathlib import Path

import pytest
from tests_helpers import make_result

from lauda import voice_profiles
from lauda.cues import build_cues
from lauda.serialize import from_json_dict, read_json, to_json_dict, write_json
from lauda.subtitle_preferences import normalize_subtitle_preferences
from lauda.subtitles import render_srt, render_vtt
from lauda.transcript_edit import edit_transcript
from lauda.types import SegmentInfo, WordInfo
from lauda.video_subtitle import DEFAULT_VIDEO_STYLE, DisplayGeometry, compose_styled_subtitles


@pytest.mark.parametrize("invalid", [None, [], {"max_words": True}, {"max_words": 0}, {"max_words": 61}, {"max_words": 1.5}, {"target_cps": float("nan")}, {"target_cps": 41}, {"unknown": 1}])
def test_preferencias_recusam_valores_invalidos(invalid):
    with pytest.raises(ValueError):
        normalize_subtitle_preferences(invalid)


def test_limite_por_pessoa_nao_rejunta_lascas_nem_perde_texto():
    segments = [SegmentInfo(1, 0, .6, "Um dois três quatro cinco", "Ana", subtitle_locked=True, subtitle_preferences={"max_words": 2}),
                SegmentInfo(2, 1, 3, "Outra pessoa sem limite", "Bia", subtitle_locked=True)]
    before = copy.deepcopy(segments)
    cues = build_cues(segments)
    ana = [cue for cue in cues if cue.speaker == "Ana"]
    assert [cue.text for cue in ana] == ["Um dois", "três quatro", "cinco"]
    assert ana[0].start == 0 and ana[-1].end == .6
    assert all(a.end == b.start for a, b in pairwise(ana))
    assert cues[-1].text == "Outra pessoa sem limite"
    assert segments == before
    for render in (render_srt, render_vtt):
        text = render(segments)
        assert "três quatro" in text and "cinco" in text and "Outra pessoa sem limite" in text
    compositions = compose_styled_subtitles(segments, DisplayGeometry(640, 360, 640, 360, 0, 1, 640/360), DEFAULT_VIDEO_STYLE)
    assert all(comp.fits for comp in compositions)
    assert len(compositions[0].cues) >= len(cues)


def test_limite_em_segmentos_nao_bloqueados_nao_vaza_para_outro_preset():
    segments = [SegmentInfo(1, 0, .2, "um dois", "Ana", subtitle_preferences={"max_words": 1}),
                SegmentInfo(2, .21, .5, "três quatro", "Ana", subtitle_preferences={"max_words": 2})]
    cues = build_cues(segments)
    assert [cue.text for cue in cues] == ["um", "dois", "três quatro"]
    assert cues[1].end <= cues[2].start


def test_limite_usa_tempos_de_palavras_compativeis_e_estima_se_texto_mudou():
    segment = SegmentInfo(1, 0, 4, "um dois três", "Ana", subtitle_locked=True, subtitle_preferences={"max_words": 1},
                          words=[WordInfo(0, .2, "um"), WordInfo(.6, .8, "dois"), WordInfo(2, 3, "três")])
    cues = build_cues([segment])
    assert [cue.end for cue in cues] == [.4, 1.4, 4]
    segment.text = "texto novo aqui"
    cues = build_cues([segment])
    assert cues[0].end == pytest.approx(4 / 3)
    assert " ".join(cue.text for cue in cues) == segment.text


def test_cadastro_antigo_preserva_vetor_e_snapshot_de_preferencias(tmp_path):
    path = tmp_path / "voices.json"
    bank = voice_profiles.change("save-person", {"name": "Ana"}, path=path)
    person = bank["people"][0]
    voice_profiles.change("learn", {"id": person["id"], "confirmed": True, "embedding": [1.] + [0.] * 191}, path=path)
    bank = voice_profiles.change("save-person", {"id": person["id"], "name": "Ana", "subtitle_preferences": {"max_words": 4, "target_cps": 17}}, path=path)
    bank = voice_profiles.change("save-preset", {"name": "Equipe", "person_ids": [person["id"]]}, path=path)
    snapshot = voice_profiles.snapshot(bank, bank["presets"][0]["id"])
    voice_profiles.change("save-person", {"id": person["id"], "name": "Ana nova"}, path=path)
    assert voice_profiles.load(path)["people"][0]["subtitle_preferences"]["max_words"] == 4
    voice_profiles.change("save-person", {"id": person["id"], "name": "Ana nova", "subtitle_preferences": {}}, path=path)
    assert snapshot["participants"][0]["subtitle_preferences"] == {"max_words": 4, "target_cps": 17}
    assert voice_profiles.load(path)["people"][0]["samples"] == 1
    assert voice_profiles.load(path)["people"][0]["embedding"][0] == 1
    # The reading preference cannot change voice identity scores.
    without = copy.deepcopy(snapshot)
    without["participants"][0].pop("subtitle_preferences")
    assert voice_profiles.match({"S0": [1.] + [0.] * 191}, snapshot) == voice_profiles.match({"S0": [1.] + [0.] * 191}, without)


def test_edicao_salva_preferencia_sem_reescrever_transcricao_e_regera_legendas(tmp_path):
    path = tmp_path / "sessao.data.json"
    result = make_result("um dois três quatro")
    result.probe.duration = 4
    result.processing.effective_options = {"write_srt": True, "write_vtt": True, "create_zip": False}
    result.segments = [SegmentInfo(1, 0, 4, result.text, "Ana", words=[WordInfo(i, i + 1, word) for i, word in enumerate(result.text.split())])]
    result.outputs = {"data.json": str(path)}
    write_json(path, result)
    cues = [{key: value for key, value in asdict(result.segments[0]).items() if key in {"id", "start", "end", "text", "speaker", "style_override"}}]
    cues[0]["subtitle_preferences"] = {"max_words": 2}
    revision = hashlib.sha256(path.read_bytes()).hexdigest()
    response = edit_transcript({"data_path": str(path), "expected_revision": revision, "subtitle_cues": cues, "include_vtt": True})
    assert response["ok"]
    saved = read_json(path)
    assert len(saved.segments) == 1 and saved.segments[0].text == result.text
    assert saved.segments[0].words == result.segments[0].words
    assert saved.segments[0].subtitle_preferences == {"max_words": 2}
    assert [cue.text for cue in build_cues(saved.segments)] == ["um dois", "três quatro"]
    assert from_json_dict(to_json_dict(saved)).segments[0].subtitle_preferences == {"max_words": 2}
    for key in ("srt", "vtt"):
        assert "um dois" in Path(response["outputs"][key]).read_text(encoding="utf-8")
    with pytest.raises(ValueError, match="mudou"):
        edit_transcript({"data_path": str(path), "expected_revision": revision, "subtitle_cues": cues})


def test_ritmo_acumula_variancia_revisada_sem_alterar_preferencia_de_tela(tmp_path):
    from lauda.voice_rhythm import observe_rhythm, rhythm_support

    stats = None
    for value in (10, 20, 15):
        stats = observe_rhythm(stats, value)
    assert stats == {"mean_cps": 15, "m2": 50, "samples": 3}
    assert rhythm_support({"speech_rhythm": stats}, 15) == 1
    assert 0 < rhythm_support({"speech_rhythm": stats}, 20) < 1
    assert rhythm_support({"speech_rhythm": {**stats, "samples": 2}}, 15) == 0
    path = tmp_path / "voices.json"
    bank = voice_profiles.change("save-person", {"name": "Ana", "subtitle_preferences": {"max_words": 3}}, path=path)
    pid = bank["people"][0]["id"]
    for cps in (10, 20, 15):
        bank = voice_profiles.change("learn", {"id": pid, "confirmed": True, "embedding": [1.] + [0.] * 191, "observed_cps": cps}, path=path)
    assert bank["people"][0]["speech_rhythm"] == stats
    assert bank["people"][0]["subtitle_preferences"] == {"max_words": 3}
    renamed = voice_profiles.change("save-person", {"id": pid, "name": "Ana nova"}, path=path)
    assert renamed["people"][0]["speech_rhythm"] == stats
    snapshot = {"id": "team", "name": "Equipe", "participants": renamed["people"]}
    before = copy.deepcopy(snapshot)
    # Matching is read-only. Rhythm cannot promote an acoustically incompatible voice.
    assert voice_profiles.match({"S0": [0., 1.] + [0.] * 190}, snapshot, observed_rates={"S0": 15})[0]["status"] == "guest"
    assert voice_profiles.match({"S0": [1.] + [0.] * 191}, snapshot, observed_rates={"S0": 80})[0]["status"] == "confirmed"
    almost = [.795, math.sqrt(1 - .795**2)] + [0.] * 190
    candidate = voice_profiles.match({"S0": almost}, snapshot, observed_rates={"S0": 15})[0]
    assert candidate["status"] == "suggestion" and candidate["similarity"] == .795
    assert snapshot == before
