"""Testes da lógica pura de diarização e alinhamento (sem modelos)."""

from __future__ import annotations

from pathlib import Path

import pytest

from lauda.align import refine_segment_boundaries
from lauda.config import JobOptions
from lauda.diarize import (
    SpeakerTurn,
    _agglomerative,
    _chunks_from_segments,
    _merge_turns,
    assign_speakers,
    check_readiness,
    renumber_speakers,
    speaker_stats,
)
from lauda.types import SegmentInfo, WordInfo

numpy = pytest.importorskip("numpy")


# --------------------------------------------------------------------------- #
# alinhamento
# --------------------------------------------------------------------------- #
def test_alinhamento_encolhe_segmento_ate_a_primeira_e_ultima_palavra():
    segment = SegmentInfo(
        id=0,
        start=0.0,
        end=3.0,
        text="olá mundo",
        words=[WordInfo(1.2, 1.6, " olá"), WordInfo(1.6, 2.4, " mundo")],
    )
    assert refine_segment_boundaries([segment]) == 1
    assert (segment.start, segment.end) == (1.2, 2.4)


def test_alinhamento_nao_encolhe_alem_do_limite_de_seguranca():
    """Folga maior que 2 s vira suspeita de timestamp ruim: não encolhe."""
    segment = SegmentInfo(
        id=0,
        start=0.0,
        end=6.0,
        text="olá mundo",
        words=[WordInfo(1.2, 1.6, " olá"), WordInfo(1.6, 2.4, " mundo")],
    )
    refine_segment_boundaries([segment])
    assert (segment.start, segment.end) == (1.2, 6.0), "só o início cabia no limite"


def test_alinhamento_ignora_palavra_com_timestamp_absurdo():
    segment = SegmentInfo(
        id=0,
        start=0.0,
        end=30.0,
        text="olá",
        words=[WordInfo(20.0, 20.4, " olá")],  # 20 s de folga: suspeito demais
    )
    refine_segment_boundaries([segment])
    assert (segment.start, segment.end) == (0.0, 30.0)


def test_alinhamento_remove_sobreposicao_entre_segmentos():
    first = SegmentInfo(id=0, start=0.0, end=5.0, text="a")
    second = SegmentInfo(id=1, start=4.0, end=9.0, text="b")
    refine_segment_boundaries([first, second])
    assert second.start == 5.0


def test_alinhamento_sem_palavras_nao_faz_nada():
    segment = SegmentInfo(id=0, start=1.0, end=2.0, text="a")
    assert refine_segment_boundaries([segment]) == 0
    assert (segment.start, segment.end) == (1.0, 2.0)


# --------------------------------------------------------------------------- #
# atribuição de falantes
# --------------------------------------------------------------------------- #
def _dialogue() -> list[SegmentInfo]:
    return [
        SegmentInfo(id=0, start=0.0, end=4.0, text="primeira"),
        SegmentInfo(id=1, start=4.0, end=8.0, text="segunda"),
        SegmentInfo(id=2, start=8.0, end=12.0, text="terceira"),
    ]


def test_assign_speakers_usa_maior_sobreposicao():
    segments = _dialogue()
    turns = [
        SpeakerTurn(0.0, 3.9, "A"),
        SpeakerTurn(3.9, 7.5, "B"),
        SpeakerTurn(7.5, 12.0, "A"),
    ]
    assert assign_speakers(segments, turns) == 3
    assert [segment.speaker for segment in segments] == ["A", "B", "A"]


def test_assign_speakers_sem_turnos_nao_marca_nada():
    segments = _dialogue()
    assert assign_speakers(segments, []) == 0
    assert all(segment.speaker is None for segment in segments)


def test_renumber_speakers_fica_contiguo_na_ordem_de_aparicao():
    segments = _dialogue()
    segments[0].speaker = "SPEAKER_02"
    segments[1].speaker = "SPEAKER_07"
    segments[2].speaker = "SPEAKER_02"
    renumber_speakers(segments)
    assert [segment.speaker for segment in segments] == [
        "SPEAKER_00",
        "SPEAKER_01",
        "SPEAKER_00",
    ]


def test_speaker_stats_ordena_por_tempo():
    segments = _dialogue()
    segments[0].speaker = "SPEAKER_01"
    segments[1].speaker = "SPEAKER_00"
    segments[2].speaker = "SPEAKER_00"
    stats = speaker_stats(segments, duration=12.0)
    assert [stat.speaker for stat in stats] == ["SPEAKER_00", "SPEAKER_01"]
    assert stats[0].seconds == 8.0
    assert stats[0].ratio == pytest.approx(0.6667, abs=1e-3)


def test_merge_turns_junta_vizinhos_do_mesmo_falante():
    turns = [
        SpeakerTurn(0.0, 2.0, "A"),
        SpeakerTurn(2.1, 4.0, "A"),
        SpeakerTurn(4.0, 6.0, "B"),
    ]
    merged = _merge_turns(turns)
    assert len(merged) == 2
    assert (merged[0].start, merged[0].end, merged[0].speaker) == (0.0, 4.0, "A")


# --------------------------------------------------------------------------- #
# clusterização
# --------------------------------------------------------------------------- #
def _two_clusters():
    """Dois grupos bem separados no espaço de embeddings."""
    base_a = numpy.array([1.0, 0.0, 0.0], dtype=numpy.float32)
    base_b = numpy.array([0.0, 1.0, 0.0], dtype=numpy.float32)
    noise = numpy.array([0.02, 0.01, 0.0], dtype=numpy.float32)
    return numpy.vstack([base_a, base_a + noise, base_b, base_b + noise, base_a - noise])


def test_agglomerative_separa_dois_falantes():
    labels = _agglomerative(
        _two_clusters(), threshold=0.30, num_speakers=None, min_speakers=1, max_speakers=10
    )
    assert len(set(labels)) == 2
    assert labels[0] == labels[1] == labels[4]
    assert labels[2] == labels[3]


def test_agglomerative_respeita_num_speakers():
    labels = _agglomerative(
        _two_clusters(),
        threshold=0.01,
        num_speakers=1,
        min_speakers=1,
        max_speakers=10,
        force_speakers=True,
    )
    assert len(set(labels)) == 1


def test_agglomerative_ignora_dica_99_quando_nao_forcada():
    labels = _agglomerative(
        _two_clusters(),
        threshold=0.30,
        num_speakers=99,
        min_speakers=1,
        max_speakers=10,
    )
    assert len(set(labels)) == 2
    assert labels[0] == labels[1] == labels[4]
    assert labels[2] == labels[3]


def test_agglomerative_nao_colapsa_ou_quebra_por_faixa_sem_forcar():
    labels_min = _agglomerative(
        _two_clusters(), threshold=0.30, num_speakers=None, min_speakers=4, max_speakers=8
    )
    labels_max = _agglomerative(
        _two_clusters(), threshold=0.30, num_speakers=None, min_speakers=1, max_speakers=1
    )
    assert len(set(labels_min)) == 2
    assert len(set(labels_max)) == 2


def test_agglomerative_forca_faixa_somente_quando_opt_in():
    labels_min = _agglomerative(
        _two_clusters(),
        threshold=0.30,
        num_speakers=None,
        min_speakers=4,
        max_speakers=8,
        force_speakers=True,
    )
    labels_max = _agglomerative(
        _two_clusters(),
        threshold=0.30,
        num_speakers=None,
        min_speakers=1,
        max_speakers=1,
        force_speakers=True,
    )
    assert len(set(labels_min)) == 4
    assert len(set(labels_max)) == 1


def test_agglomerative_rotulos_seguem_ordem_de_aparicao():
    labels = _agglomerative(
        _two_clusters(), threshold=0.30, num_speakers=None, min_speakers=1, max_speakers=10
    )
    assert labels[0] == 0, "o primeiro trecho sempre recebe o rótulo 0"


def test_agglomerative_com_um_unico_trecho():
    single = numpy.array([[1.0, 0.0, 0.0]], dtype=numpy.float32)
    assert _agglomerative(
        single, threshold=0.3, num_speakers=None, min_speakers=1, max_speakers=10
    ) == [0]


def test_chunks_ignoram_segmentos_curtos_e_dividem_longos():
    segments = [
        SegmentInfo(id=0, start=0.0, end=0.3, text="curto"),
        SegmentInfo(id=1, start=1.0, end=13.0, text="longo"),
    ]
    chunks = _chunks_from_segments(segments)
    assert all(index == 1 for index, _, _ in chunks), "o segmento curto deve sair fora"
    assert len(chunks) == 3, "12 s viram 3 trechos de 4 s"
    assert chunks[0][1] == 1.0 and chunks[-1][2] == 13.0


# --------------------------------------------------------------------------- #
# disponibilidade
# --------------------------------------------------------------------------- #
def test_check_readiness_explica_backend_escolhido(tmp_path: Path):
    options = JobOptions(input_path=tmp_path, output_dir=tmp_path, models_dir=tmp_path)
    readiness = check_readiness(options)
    # O ambiente pode ou não ter torch; o contrato é a mensagem sempre existir.
    assert readiness.reason
    if readiness.ready:
        assert readiness.backend in ("pyannote", "ecapa")


# --------------------------------------------------------------------------- #
# divergência de falantes (GI-30 / RUN-26)
# --------------------------------------------------------------------------- #
def _write_silence_wav(path: Path, seconds: float = 12.0, rate: int = 16000) -> Path:
    import wave

    frames = b"\x00\x00" * int(seconds * rate)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(frames)
    return path


def _fake_ecapa_env(monkeypatch: pytest.MonkeyPatch, vectors: list[list[float]]):
    import contextlib
    import sys
    from types import SimpleNamespace

    from lauda import diarize

    class FakeTensor:
        def __init__(self, values: list[float]):
            self._values = values

        def unsqueeze(self, _dim: int):
            return self

        def to(self, _device: str):
            return self

        def squeeze(self):
            return self

        def cpu(self):
            return self

        def numpy(self):
            return numpy.array(self._values, dtype=numpy.float32)

    class FakeEncoder:
        def __init__(self):
            self.index = 0

        def encode_batch(self, _tensor):
            vec = vectors[self.index % len(vectors)]
            self.index += 1
            return FakeTensor(vec)

    fake_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        device=lambda value: value,
        set_num_threads=lambda _n: None,
        from_numpy=lambda _arr: FakeTensor([0.0]),
        no_grad=contextlib.nullcontext,
    )
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(
        sys.modules,
        "speechbrain.inference.speaker",
        SimpleNamespace(EncoderClassifier=SimpleNamespace(from_hparams=lambda **_: FakeEncoder())),
    )
    monkeypatch.setattr(diarize, "check_readiness", lambda _opts: diarize.DiarizationReadiness(True, "mock ecapa", backend="ecapa"))


def _six_segments() -> list[SegmentInfo]:
    return [
        SegmentInfo(id=i, start=i * 2.0, end=(i + 1) * 2.0, text=f"fala {i}")
        for i in range(6)
    ]


def test_diarize_acusa_divergencia_quando_informa_99_em_dialogo_de_2(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from tests_helpers import make_result

    from lauda.diarize import diarize
    from lauda.report import render_report
    from lauda.serialize import from_json_dict, to_json_dict

    wav = _write_silence_wav(tmp_path / "dialogo.wav", seconds=12.0)
    # Duas vozes bem separadas alternando ao longo de 6 segmentos.
    vectors = [
        [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.99, 0.02, 0.0],
        [0.02, 0.99, 0.0],
        [0.98, 0.01, 0.0],
        [0.01, 0.98, 0.0],
    ]
    _fake_ecapa_env(monkeypatch, vectors)

    segments = _six_segments()
    options = JobOptions(
        input_path=wav,
        output_dir=tmp_path,
        models_dir=tmp_path,
        diarize=True,
        diarize_backend="ecapa",
        num_speakers=99,
        force_num_speakers=False,
    )
    info = diarize(wav, options, segments=segments)

    assert info.available is True
    assert info.speaker_count == 2
    assert info.expected_speakers == 99
    assert info.detected_speakers == 2
    assert info.applied_speakers == 2
    assert info.forced_speakers is False
    assert info.divergence_detected is True
    assert info.divergence_reason is not None
    assert "99" in info.divergence_reason and "2" in info.divergence_reason
    assert {seg.speaker for seg in segments} == {"SPEAKER_00", "SPEAKER_01"}

    result = make_result("dialogo")
    result.segments = segments
    result.diarization = info
    payload = to_json_dict(result)
    assert payload["diarization"]["expected_speakers"] == 99
    assert payload["diarization"]["detected_speakers"] == 2
    assert payload["diarization"]["applied_speakers"] == 2
    assert payload["diarization"]["forced_speakers"] is False
    assert payload["diarization"]["divergence_detected"] is True
    assert payload["diarization"]["divergence_reason"] == info.divergence_reason

    restored = from_json_dict(payload)
    assert restored.diarization == info

    report = render_report(result)
    assert "Esperados       : 99 (dica esperada)" in report
    assert "Detectados (voz): 2" in report
    assert "Aplicados       : 2" in report
    assert "[DIVERGÊNCIA]" in report


def test_diarize_forca_contagem_somente_quando_opt_in_e_mantem_diagnostico(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from lauda.diarize import diarize

    wav = _write_silence_wav(tmp_path / "dialogo.wav", seconds=12.0)
    vectors = [
        [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.99, 0.02, 0.0],
        [0.02, 0.99, 0.0],
        [0.98, 0.01, 0.0],
        [0.01, 0.98, 0.0],
    ]
    _fake_ecapa_env(monkeypatch, vectors)

    segments = _six_segments()
    options = JobOptions(
        input_path=wav,
        output_dir=tmp_path,
        models_dir=tmp_path,
        diarize=True,
        diarize_backend="ecapa",
        num_speakers=99,
        force_num_speakers=True,
    )
    info = diarize(wav, options, segments=segments)

    assert info.available is True
    assert info.forced_speakers is True
    assert info.expected_speakers == 99
    assert info.detected_speakers == 2
    assert info.applied_speakers == 6
    assert info.speaker_count == 6
    assert info.divergence_detected is True
    assert info.divergence_reason is not None and "forçada" in info.divergence_reason


def test_diarize_faixa_esperada_divergente_e_compativel(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from lauda.diarize import diarize

    wav = _write_silence_wav(tmp_path / "dialogo.wav", seconds=12.0)
    vectors = [
        [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.99, 0.02, 0.0],
        [0.02, 0.99, 0.0],
        [0.98, 0.01, 0.0],
        [0.01, 0.98, 0.0],
    ]

    _fake_ecapa_env(monkeypatch, vectors)
    info_div = diarize(
        wav,
        JobOptions(
            input_path=wav,
            output_dir=tmp_path,
            models_dir=tmp_path,
            diarize=True,
            diarize_backend="ecapa",
            min_speakers=4,
            max_speakers=6,
        ),
        segments=_six_segments(),
    )
    assert info_div.expected_min_speakers == 4
    assert info_div.expected_max_speakers == 6
    assert info_div.detected_speakers == 2
    assert info_div.applied_speakers == 2
    assert info_div.divergence_detected is True

    _fake_ecapa_env(monkeypatch, vectors)
    info_ok = diarize(
        wav,
        JobOptions(
            input_path=wav,
            output_dir=tmp_path,
            models_dir=tmp_path,
            diarize=True,
            diarize_backend="ecapa",
            num_speakers=2,
        ),
        segments=_six_segments(),
    )
    assert info_ok.expected_speakers == 2
    assert info_ok.detected_speakers == 2
    assert info_ok.applied_speakers == 2
    assert info_ok.divergence_detected is False
    assert info_ok.divergence_reason is None


def test_pyannote_nao_forca_num_speakers_sem_opt_in_e_acusa_divergencia(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import sys
    from types import SimpleNamespace

    from lauda import diarize

    seen_kwargs: list[dict[str, object]] = []

    class FakeAnnotation:
        def itertracks(self, yield_label: bool = True):
            assert yield_label is True
            return [
                (SimpleNamespace(start=0.0, end=4.0), None, "SPEAKER_00"),
                (SimpleNamespace(start=4.0, end=8.0), None, "SPEAKER_01"),
            ]

    class FakePipeline:
        @staticmethod
        def from_pretrained(*_, **__):
            return FakePipeline()

        def __call__(self, _path: str, **kwargs):
            seen_kwargs.append(kwargs)
            return FakeAnnotation()

    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: False)))
    monkeypatch.setitem(sys.modules, "pyannote.audio", SimpleNamespace(Pipeline=FakePipeline))
    monkeypatch.setattr(
        diarize,
        "check_readiness",
        lambda _opts: diarize.DiarizationReadiness(True, "mock pyannote", backend="pyannote"),
    )

    wav = tmp_path / "a.wav"
    wav.write_bytes(b"")
    segments = [
        SegmentInfo(id=0, start=0.0, end=4.0, text="oi"),
        SegmentInfo(id=1, start=4.0, end=8.0, text="ola"),
    ]
    info = diarize.diarize(
        wav,
        JobOptions(
            input_path=wav,
            output_dir=tmp_path,
            models_dir=tmp_path,
            diarize=True,
            diarize_backend="pyannote",
            num_speakers=99,
            force_num_speakers=False,
        ),
        segments=segments,
    )
    assert seen_kwargs[-1] == {}
    assert info.detected_speakers == 2
    assert info.applied_speakers == 2
    assert info.divergence_detected is True

    diarize.diarize(
        wav,
        JobOptions(
            input_path=wav,
            output_dir=tmp_path,
            models_dir=tmp_path,
            diarize=True,
            diarize_backend="pyannote",
            num_speakers=99,
            force_num_speakers=True,
        ),
        segments=segments,
    )
    assert seen_kwargs[-1] == {"num_speakers": 99}


def test_ecapa_sem_forcar_alinha_detectados_aos_falantes_aplicados_nos_segmentos(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """Sub-trecho ruidoso descartado na atribuição não deve gerar falsa divergência."""
    from lauda.diarize import diarize

    wav = _write_silence_wav(tmp_path / "dialogo.wav", seconds=12.0)
    # Segmento 0 (8 s) vira 2 sub-trechos: um forte da voz A e um menor/ruidoso;
    # após assign_speakers, sobram apenas 2 falantes reais nos segmentos.
    vectors = [
        [1.0, 0.0, 0.0],
        [0.4, 0.4, 0.82],
        [0.0, 1.0, 0.0],
    ]
    _fake_ecapa_env(monkeypatch, vectors)

    segments = [
        SegmentInfo(id=0, start=0.0, end=8.0, text="fala A"),
        SegmentInfo(id=1, start=8.0, end=12.0, text="fala B"),
    ]
    info_ok = diarize(
        wav,
        JobOptions(
            input_path=wav,
            output_dir=tmp_path,
            models_dir=tmp_path,
            diarize=True,
            diarize_backend="ecapa",
            num_speakers=2,
            force_num_speakers=False,
        ),
        segments=segments,
    )
    assert info_ok.detected_speakers == 2
    assert info_ok.applied_speakers == 2
    assert info_ok.divergence_detected is False
    assert info_ok.divergence_reason is None

    _fake_ecapa_env(monkeypatch, vectors)
    info_div = diarize(
        wav,
        JobOptions(
            input_path=wav,
            output_dir=tmp_path,
            models_dir=tmp_path,
            diarize=True,
            diarize_backend="ecapa",
            num_speakers=99,
            force_num_speakers=False,
        ),
        segments=[
            SegmentInfo(id=0, start=0.0, end=8.0, text="fala A"),
            SegmentInfo(id=1, start=8.0, end=12.0, text="fala B"),
        ],
    )
    assert info_div.detected_speakers == 2
    assert info_div.applied_speakers == 2
    assert info_div.divergence_detected is True
    assert info_div.divergence_reason is not None
    assert "detectou 2 voz(es)" in info_div.divergence_reason
