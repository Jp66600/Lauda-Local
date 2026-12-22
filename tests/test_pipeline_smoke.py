"""Smoke tests do pipeline: áudio sintético, vídeo mudo e arquivo inválido.

Os testes que carregam o modelo Whisper só rodam com LAUDA_TEST_ASR=1
(baixar o modelo leva minutos na primeira vez).
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from conftest import ffmpeg_required

from lauda.config import JobOptions
from lauda.errors import ProbeError
from lauda.extract import extract_audio, temp_wav_path
from lauda.pipeline import process_media
from lauda.probe import probe_media

asr_required = pytest.mark.skipif(
    os.environ.get("LAUDA_TEST_ASR") != "1",
    reason="defina LAUDA_TEST_ASR=1 para rodar a transcrição de verdade",
)

diarize_required = pytest.mark.skipif(
    os.environ.get("LAUDA_TEST_DIARIZE") != "1",
    reason="defina LAUDA_TEST_DIARIZE=1 para rodar a diarização de verdade",
)


@ffmpeg_required
def test_probe_audio_sintetico(tone_wav: Path):
    probe = probe_media(tone_wav)
    assert probe.has_audio and not probe.has_video
    assert probe.duration == pytest.approx(3.0, abs=0.2)
    assert probe.audio[0].sample_rate == 44100


@ffmpeg_required
def test_probe_video_mudo(silent_video: Path):
    probe = probe_media(silent_video)
    assert probe.has_video and not probe.has_audio
    assert probe.video[0].width == 320 and probe.video[0].height == 240


@ffmpeg_required
def test_probe_arquivo_invalido_falha_com_mensagem_clara(invalid_file: Path):
    with pytest.raises(ProbeError) as excinfo:
        probe_media(invalid_file)
    assert "não conseguiu ler" in str(excinfo.value)


@ffmpeg_required
def test_extract_normaliza_para_16k_mono(tone_wav: Path):
    with temp_wav_path() as wav:
        extract_audio(tone_wav, wav)
        probe = probe_media(wav)
        assert probe.audio[0].sample_rate == 16000
        assert probe.audio[0].channels == 1
        assert probe.audio[0].codec == "pcm_s16le"
    assert not wav.exists(), "o WAV temporário não foi removido"


@ffmpeg_required
def test_video_mudo_gera_relatorio_sem_transcricao(silent_video: Path, tmp_path: Path):
    options = JobOptions(input_path=silent_video, output_dir=tmp_path, write_srt=True)
    result = process_media(options)

    report = Path(result.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "[INDISPONÍVEL] Transcrição:" in report
    assert "não possui trilha de áudio" in " ".join(result.partial_failures)
    assert "srt" not in result.outputs, "não deve gerar legenda sem segmentos"

    data = json.loads(Path(result.outputs["data.json"]).read_text(encoding="utf-8"))
    assert data["segments"] == []
    assert data["source"]["sha256"]


@ffmpeg_required
@asr_required
def test_audio_sem_fala_produz_relatorio_com_aviso(tone_wav: Path, tmp_path: Path):
    options = JobOptions(input_path=tone_wav, output_dir=tmp_path, model="tiny", device="cpu")
    result = process_media(options)

    report = Path(result.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "3. QUALIDADE E DIAGNÓSTICO" in report
    assert result.diagnostics.analyzed
    assert result.diagnostics.mean_volume_db is not None
    # Um tom puro não é fala: o VAD deve descartar quase tudo.
    assert len(result.segments) <= 2


@ffmpeg_required
@asr_required
def test_saida_deterministica(tone_wav: Path, tmp_path: Path):
    """Mesmo arquivo + mesmos parâmetros = mesmo layout de TXT."""
    options_a = JobOptions(input_path=tone_wav, output_dir=tmp_path / "a", model="tiny", device="cpu")
    options_b = JobOptions(input_path=tone_wav, output_dir=tmp_path / "b", model="tiny", device="cpu")
    first = Path(process_media(options_a).outputs["report.txt"]).read_text(encoding="utf-8")
    second = Path(process_media(options_b).outputs["report.txt"]).read_text(encoding="utf-8")

    def strip_volatile(text: str) -> list[str]:
        """Remove o que muda entre execuções: relógio, tempos e caminhos."""
        skip = ("Processado em", "Tempo total", "Velocidade", "Caminho", "Pasta de saída")
        return [
            line
            for line in text.splitlines()
            if not any(marker in line for marker in skip)
            and " s   [" not in line
            and str(tmp_path) not in line
        ]

    assert strip_volatile(first) == strip_volatile(second)


@ffmpeg_required
@asr_required
@diarize_required
def test_diarizacao_separa_dois_locutores(dialogo_wav: Path, tmp_path: Path):
    """Áudio com dois timbres alternados deve virar dois falantes rotulados."""
    options = JobOptions(
        input_path=dialogo_wav,
        output_dir=tmp_path,
        model="small",
        language="pt",
        diarize=True,
        diarize_backend="ecapa",
        write_srt=True,
    )
    result = process_media(options)

    if not result.diarization.available:
        pytest.skip(f"diarização indisponível neste ambiente: {result.diarization.reason}")

    speakers = {segment.speaker for segment in result.segments if segment.speaker}
    assert speakers == {"SPEAKER_00", "SPEAKER_01"}, "esperava exatamente dois falantes"
    assert result.diarization.speaker_count == 2

    report = Path(result.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "SPEAKER_00:" in report
    assert "[INDISPONÍVEL] Diarização" not in report

    srt = Path(result.outputs["srt"]).read_text(encoding="utf-8")
    assert "[SPEAKER_00]" in srt


@ffmpeg_required
@asr_required
@diarize_required
def test_diarizacao_acusa_divergencia_com_99_falantes(dialogo_wav: Path, tmp_path: Path):
    """Informar 99 falantes num diálogo de 2 pessoas deve acusar divergência real."""
    options = JobOptions(
        input_path=dialogo_wav,
        output_dir=tmp_path,
        model="small",
        language="pt",
        diarize=True,
        diarize_backend="ecapa",
        num_speakers=99,
        force_num_speakers=False,
    )
    result = process_media(options)

    if not result.diarization.available:
        pytest.skip(f"diarização indisponível neste ambiente: {result.diarization.reason}")

    assert result.diarization.expected_speakers == 99
    assert result.diarization.detected_speakers == 2
    assert result.diarization.applied_speakers == 2
    assert result.diarization.speaker_count == 2
    assert result.diarization.divergence_detected is True
    assert result.diarization.divergence_reason
    report = Path(result.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "[DIVERGÊNCIA]" in report


# --------------------------------------------------------------------------- #
# Retomada
# --------------------------------------------------------------------------- #
@ffmpeg_required
def test_retoma_do_ponto_salvo_sem_transcrever_de_novo(tone_wav: Path, tmp_path: Path):
    """Com um ponto salvo na etapa `asr`, o pipeline NÃO carrega modelo nenhum.

    É a prova de que a retomada economiza o trabalho caro: este teste roda sem
    baixar nada, e falharia com timeout se a transcrição fosse refeita.
    """
    from lauda.checkpoint import CheckpointStore, job_key
    from lauda.pipeline import build_source_info
    from lauda.probe import probe_media
    from lauda.types import (
        AudioDiagnostics,
        JobResult,
        LanguageInfo,
        ProcessingInfo,
        SegmentInfo,
    )

    raiz = tmp_path / "checkpoints"
    options = JobOptions(input_path=tone_wav, output_dir=tmp_path / "saida", model="tiny")

    # Semeia um ponto como se a transcrição já tivesse terminado.
    parcial = JobResult(
        source=build_source_info(tone_wav),
        probe=probe_media(tone_wav),
        processing=ProcessingInfo(model="tiny", device="cpu", compute_type="int8"),
        language=LanguageInfo(code="pt", probability=0.9, source="auto"),
        diagnostics=AudioDiagnostics(analyzed=True, mean_volume_db=-18.0),
        text="fala recuperada do ponto salvo",
        segments=[SegmentInfo(id=0, start=0.0, end=2.0,
                              text="fala recuperada do ponto salvo")],
    )
    store = CheckpointStore(job_key(parcial.source.sha256, options), root=raiz)
    store.save("asr", parcial)

    # Se a transcrição fosse refeita, isto estouraria: não existe modelo aqui.
    import lauda.pipeline as pipeline_module

    def nao_deve_ser_chamado(*args, **kwargs):
        raise AssertionError("a transcrição foi refeita apesar do ponto salvo")

    original = pipeline_module.transcribe_audio
    pipeline_module.transcribe_audio = nao_deve_ser_chamado
    try:
        result = process_media(options, checkpoint_root=raiz)
    finally:
        pipeline_module.transcribe_audio = original

    assert result.text == "fala recuperada do ponto salvo"
    assert result.language.code == "pt"
    relatorio = Path(result.outputs["report.txt"]).read_text(encoding="utf-8")
    assert "fala recuperada do ponto salvo" in relatorio
    assert any("Retomado de um ponto salvo" in aviso for aviso in result.partial_failures)

    # Concluiu: o ponto sai do disco para não ressuscitar num processamento futuro.
    assert store.load() is None


@ffmpeg_required
def test_sem_ponto_salvo_o_pipeline_roda_normalmente(silent_video: Path, tmp_path: Path):
    options = JobOptions(input_path=silent_video, output_dir=tmp_path)
    result = process_media(options, checkpoint_root=tmp_path / "checkpoints")
    assert not any("Retomado" in aviso for aviso in result.partial_failures)


@ffmpeg_required
def test_resume_desligado_ignora_o_ponto(tone_wav: Path, tmp_path: Path):
    """Com resume=False nem sequer olhamos para o disco."""
    options = JobOptions(input_path=tone_wav, output_dir=tmp_path / "saida", model="tiny")
    result = process_media(
        options, resume=False, checkpoint_root=tmp_path / "checkpoints"
    )
    assert not any("Retomado" in aviso for aviso in result.partial_failures)


def test_resumo_da_sinal_de_vida_ate_terminar(monkeypatch):
    import time

    from lauda import pipeline

    monkeypatch.setattr(pipeline, '_SUMMARY_HEARTBEAT', 0.01)
    events = []
    with pipeline._summary_progress(lambda *args: events.append(args)):
        deadline = time.monotonic() + 2
        while len(events) < 2 and time.monotonic() < deadline:
            time.sleep(0.01)
    assert len(events) >= 2
    assert all(event[0] == 'summarize' for event in events)
    count = len(events)
    time.sleep(0.03)
    assert len(events) == count, 'não reporta mais depois que o resumo termina'


def _fake_asr(monkeypatch, *, error: Exception | None = None, notes: list[str] | None = None):
    from lauda import pipeline
    from lauda.hardware import RuntimeChoice
    from lauda.transcribe import TranscriptionOutput
    from lauda.types import LanguageInfo, SegmentInfo, WordInfo

    def transcribe(_wav, options, **_kwargs):
        if error is not None:
            raise error
        words = [WordInfo(start=0.1, end=0.9, word="Olá")]
        return TranscriptionOutput(
            segments=[SegmentInfo(id=0, start=0.0, end=1.0, text="Olá", words=words)],
            text="Olá", language=LanguageInfo(code="pt"),
            runtime=RuntimeChoice(model=options.model, device="cpu", compute_type="int8", device_name=None, notes=notes or []),
        )

    monkeypatch.setattr(pipeline, "transcribe_audio", transcribe)


@ffmpeg_required
def test_desfecho_integral_ignora_observacoes_do_motor(tone_wav: Path, tmp_path: Path, monkeypatch):
    from lauda import history
    from lauda.outcome import outcome_of, transcription_failure

    _fake_asr(monkeypatch, notes=["GPU desligada nos limites de uso: processando na CPU."])
    result = process_media(JobOptions(input_path=tone_wav, output_dir=tmp_path, write_srt=True), resume=False)

    assert result.partial_failures, "a observação do motor continua no laudo"
    assert outcome_of(result) == "ok" and transcription_failure(result) is None
    assert history.entry_from_result(result).status == "ok"


@ffmpeg_required
def test_desfecho_com_avisos_quando_so_o_resumo_falha(tone_wav: Path, tmp_path: Path, monkeypatch):
    from lauda import history, pipeline
    from lauda.outcome import outcome_of
    from lauda.types import SummaryInfo

    _fake_asr(monkeypatch)
    monkeypatch.setattr(pipeline, "summarize_transcript", lambda *_a: SummaryInfo(available=False, reason="Ollama fora"))
    options = JobOptions(input_path=tone_wav, output_dir=tmp_path, write_srt=True, summarize=True,
                         ollama_host="http://127.0.0.1:1")
    result = process_media(options, resume=False)

    assert result.text == "Olá"
    assert outcome_of(result) == "warnings"
    entry = history.entry_from_result(result)
    assert (entry.status, entry.outcome) == ("ok", "warnings")


@ffmpeg_required
@pytest.mark.parametrize("reason,advice", [
    ("Falha ao carregar o modelo 'large-v3'.", "reinstale o modelo"),
    ("O modelo 'small' não está em C:/m e o download está desabilitado (LAUDA_OFFLINE).", "Baixe o modelo"),
    ("Erro durante a transcrição.", "consulte a tela Logs"),
])
def test_falha_do_asr_nao_vira_conclusao(tone_wav: Path, tmp_path: Path, monkeypatch, reason, advice):
    from lauda import history
    from lauda.errors import TranscriptionError
    from lauda.outcome import outcome_of, transcription_failure
    from lauda.serialize import read_json

    _fake_asr(monkeypatch, error=TranscriptionError(reason))
    result = process_media(JobOptions(input_path=tone_wav, output_dir=tmp_path, write_srt=True), resume=False)

    assert transcription_failure(result) == reason
    assert outcome_of(result) == "transcription_failed"
    srt = next(item for item in result.deliveries if item["id"] == "subtitles.srt")
    assert srt["status"] == "failed" and "transcrição falhou" in srt["error"]
    entry = history.entry_from_result(result)
    assert (entry.status, entry.outcome) == ("erro", "transcription_failed")
    assert reason in entry.detail and advice in entry.detail
    # O desfecho precisa sobreviver à ida e volta pelo processo filho.
    assert outcome_of(read_json(Path(result.outputs["data.json"]))) == "transcription_failed"


@ffmpeg_required
def test_silencio_e_video_mudo_nao_sao_falha_do_motor(silent_video: Path, tmp_path: Path):
    from lauda.outcome import outcome_of, transcription_failure

    result = process_media(JobOptions(input_path=silent_video, output_dir=tmp_path), resume=False)
    assert transcription_failure(result) is None
    assert outcome_of(result) == "warnings"
