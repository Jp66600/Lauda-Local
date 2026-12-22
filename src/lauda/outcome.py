"""Desfecho de um trabalho: íntegro, com avisos ou sem transcrição por falha.

As etapas opcionais nunca derrubam o job — viram linhas em `partial_failures`.
Isso não pode mascarar a etapa principal: sem ASR não existe trabalho concluído,
mesmo que o laudo e o JSON tenham sido gravados.

`electron/job-outcome.ts` repete só a detecção da falha principal, para filas,
históricos e JSONs gravados antes de este módulo existir.
"""

from __future__ import annotations

from typing import Literal

from .types import JobResult

Outcome = Literal["ok", "warnings", "transcription_failed"]

#: Linhas de `partial_failures` que são falha de verdade em etapa secundária.
#: As demais (motor escolhido, retomada, limites do motor, vídeo pulado em
#: entrada só de áudio) são observações: não tiram o "Concluído" do trabalho.
#: Entregas com falha são reconhecidas pelo próprio estado em `deliveries`.
_WARNING_PREFIXES = (
    "Transcrição:",
    "Extração de áudio:",
    "Diagnóstico de áudio:",
    "Segunda passada:",
    "Diarização",
    "Camada visual:",
    "Resumo:",
    "Resumo local:",
    "Repetição do resumo:",
    "Nome da pasta:",
    "Nome dos arquivos:",
    "Zip:",
    "Original:",
)


def transcription_failure(result: JobResult) -> str | None:
    """Motivo pelo qual não há transcrição, ou `None` se o ASR não falhou.

    Silêncio e arquivo sem trilha de áudio não são falha do motor.
    """
    if result.segments or result.text.strip():
        return None
    prefixes = ["Transcrição:"]
    if result.probe.has_audio:
        prefixes.append("Extração de áudio:")
    for failure in result.partial_failures:
        for prefix in prefixes:
            if failure.startswith(prefix):
                return failure[len(prefix):].strip() or "motivo não informado"
    return None


def outcome_of(result: JobResult) -> Outcome:
    if transcription_failure(result) is not None:
        return "transcription_failed"
    if any(item.get("status") in ("failed", "cancelled") for item in result.deliveries):
        return "warnings"
    if any(failure.startswith(_WARNING_PREFIXES) for failure in result.partial_failures):
        return "warnings"
    return "ok"


def failure_message(reason: str) -> str:
    """Causa curta seguida do que fazer a respeito."""
    lowered = reason.lower()
    if "não está em" in lowered:
        advice = "Baixe o modelo em Modelos e Downloads e tente novamente."
    elif any(word in lowered for word in ("out of memory", "memória", "bad_alloc", "alloc")):
        advice = "Escolha um modelo menor ou libere memória e tente novamente."
    elif "carregar o modelo" in lowered:
        advice = (
            "Os arquivos podem estar corrompidos ou ser incompatíveis: reinstale o modelo em "
            "Modelos e Downloads ou escolha outro e tente novamente."
        )
    else:
        advice = "Tente novamente; se persistir, consulte a tela Logs."
    cause = reason if reason.endswith((".", "!", "?", ")")) else f"{reason}."
    return f"{cause} {advice}"
