"""Histórico dos trabalhos já processados (a página "Arquivos").

Antes disto a página mostrava só o trabalho recém-terminado e esquecia tudo ao
fechar a janela. Quem processa dez arquivos precisa comparar: qual saiu com
cobertura baixa, qual ficou lento, qual caiu na CPU quando devia ter usado a
GPU. Sem isso, "o programa está mais lento hoje" é impossível de verificar.

Fica em `~/.lauda/history.json`, ao lado das preferências. Nada de banco de
dados: são dezenas de linhas, e um arquivo de texto o usuário consegue abrir,
inspecionar e apagar sozinho.

Trabalho que falhou também entra. O histórico serve para ver o que aconteceu,
e um erro é exatamente o que se quer rever depois.
"""

from __future__ import annotations

import json
import logging
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from . import json_store
from .types import JobResult, SegmentInfo

log = logging.getLogger("lauda.history")

#: Onde o histórico mora. Os testes trocam este valor (fixture do conftest).
HISTORY_PATH = Path.home() / ".lauda" / "history.json"

#: Quantos trabalhos ficam guardados por padrão. Passou disso, o mais antigo sai.
MAX_ENTRIES = 60
RETENTION_MIN = 1
RETENTION_MAX = 5000
EXPORT_FORMAT = "lauda-history"
EXPORT_VERSION = 1

_KNOWN_ENTRY_FIELDS = frozenset({
    "finished_at", "file_name", "subject", "input_path", "output_dir",
    "report_path", "transcript_path", "data_path", "status", "detail", "duration",
    "model", "device", "realtime_factor", "coverage", "gaps",
    "gap_seconds", "failures", "summarized", "confidence",
    "project_id", "project_name",
    # Aliases que podem vir de exportações/objetos do Electron
    "name", "path", "processed_at", "duration_seconds",
})

#: Acima deste `avg_logprob` médio a transcrição é considerada confiável.
CONFIDENCE_HIGH = -0.35
CONFIDENCE_LOW = -0.60


@dataclass
class HistoryEntry:
    """Uma linha do histórico. Tudo opcional: entrada velha não quebra a tela."""

    finished_at: str = ""
    file_name: str = ""
    #: O assunto da pasta em Lauda-Transcrições (vazio em trabalhos antigos).
    subject: str = ""
    input_path: str = ""
    output_dir: str = ""
    report_path: str = ""
    #: O texto corrido. E o que a pagina Transcricao abre ao trocar de arquivo.
    transcript_path: str = ""
    data_path: str = ""
    status: str = "ok"            # ok | erro
    detail: str = ""              # motivo, quando status == "erro"
    duration: float | None = None
    model: str = ""
    device: str = ""
    realtime_factor: float | None = None
    coverage: float | None = None
    gaps: int = 0
    gap_seconds: float = 0.0
    failures: int = 0
    #: ok | warnings | transcription_failed (vazio em registros antigos).
    outcome: str = ""
    summarized: bool = False
    confidence: float | None = None   # média de avg_logprob; None = desconhecida
    project_id: str = ""
    project_name: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> HistoryEntry:
        """Aceita o que reconhece e ignora o resto.

        O formato pode ganhar campos com o tempo; um histórico gravado por uma
        versão mais nova não pode derrubar a janela de uma versão mais velha.
        """
        conhecidos = set(cls.__dataclass_fields__)
        return cls(**{k: v for k, v in raw.items() if k in conhecidos})


def mean_confidence(segments: list[SegmentInfo]) -> float | None:
    """Média do `avg_logprob` dos trechos. `None` se o motor não informou."""
    valores = [s.avg_logprob for s in segments if s.avg_logprob is not None]
    if not valores:
        return None
    return sum(valores) / len(valores)


def confidence_label(value: float | None) -> str:
    """Traduz o `avg_logprob` para uma palavra.

    O número sozinho não diz nada a quem não conhece o Whisper: -0.28 parece
    ruim e é ótimo. A palavra vem primeiro; o número fica para quem sabe ler.
    """
    if value is None:
        return "desconhec."
    if value >= CONFIDENCE_HIGH:
        return f"alta {value:.2f}"
    if value >= CONFIDENCE_LOW:
        return f"média {value:.2f}"
    return f"baixa {value:.2f}"


def _subject_of(result: JobResult) -> str:
    """O assunto vem do resultado, da pasta do zip ou da pasta `.lauda`."""
    if result.subject:
        return result.subject
    from .config import LAUDA_META_DIRNAME
    from .organize import JOB_ROOT_DIRNAME, subject_from_job_name

    zip_path = result.outputs.get("zip", "")
    if zip_path:
        pasta = Path(zip_path).parent
        if pasta.parent.name == JOB_ROOT_DIRNAME:
            return subject_from_job_name(pasta.name)
    data_path = result.outputs.get("data.json", "")
    if data_path:
        meta = Path(data_path).parent
        if meta.name == LAUDA_META_DIRNAME and meta.parent.parent.name == JOB_ROOT_DIRNAME:
            return subject_from_job_name(meta.parent.name)
    return ""


def entry_from_result(result: JobResult, output_dir: Path | str = "") -> HistoryEntry:
    """Extrai do resultado só o que a página "Arquivos" mostra."""
    from .outcome import failure_message, outcome_of, transcription_failure

    failure = transcription_failure(result)
    return HistoryEntry(
        finished_at=datetime.now().isoformat(timespec="seconds"),
        file_name=Path(result.source.path).name if result.source.path else "",
        subject=_subject_of(result),
        input_path=str(result.source.path or ""),
        output_dir=str(output_dir),
        report_path=result.outputs.get("report.txt", ""),
        transcript_path=result.outputs.get("transcript.txt") or result.outputs.get("speech.txt") or "",
        data_path=result.outputs.get("data.json", ""),
        status="ok" if failure is None else "erro",
        detail="" if failure is None else failure_message(failure),
        outcome=outcome_of(result),
        duration=result.probe.duration,
        model=result.processing.model,
        device=result.processing.device,
        realtime_factor=result.processing.realtime_factor,
        coverage=result.coverage.ratio if result.coverage.analyzed else None,
        gaps=len(result.coverage.gaps),
        gap_seconds=result.coverage.gap_seconds,
        failures=len(result.partial_failures),
        summarized=result.summary.available,
        confidence=mean_confidence(result.segments),
        project_id=str((result.project or {}).get("id") or ""),
        project_name=str((result.project or {}).get("name") or ""),
    )


def entry_from_failure(path: Path | str, detail: str) -> HistoryEntry:
    """O trabalho que não chegou ao fim também vira linha."""
    return HistoryEntry(
        finished_at=datetime.now().isoformat(timespec="seconds"),
        file_name=Path(path).name if path else "",
        input_path=str(path or ""),
        status="erro",
        detail=detail.strip().splitlines()[0] if detail.strip() else "motivo não informado",
    )


def load() -> list[HistoryEntry]:
    """Lê o histórico; somente arquivo ausente representa histórico vazio."""
    bruto = json_store.read(HISTORY_PATH, [])
    if not isinstance(bruto, list):
        raise ValueError(f"Histórico inválido: {HISTORY_PATH}")
    entradas: list[HistoryEntry] = []
    for item in bruto:
        if isinstance(item, dict):
            try:
                entradas.append(HistoryEntry.from_dict(item))
            except TypeError:  # pragma: no cover - dado muito estranho
                continue
    return entradas


def validate_retention_limit(value: Any) -> int:
    """Valida a política de retenção: 0 = sem limite ou inteiro entre 1 e 5000."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("Limite de retenção deve ser um número inteiro.")
    if value != 0 and not (RETENTION_MIN <= value <= RETENTION_MAX):
        raise ValueError(
            f"Limite de retenção inválido ({value}): use 0 (sem limite) "
            f"ou entre {RETENTION_MIN} e {RETENTION_MAX}."
        )
    return value


def retention_limit() -> int:
    """Retorna o limite de retenção salvo em `ui.json`, ou `MAX_ENTRIES` por padrão."""
    from . import theme

    raw = theme.load_value("history_max_entries", MAX_ENTRIES)
    if raw is None:
        return MAX_ENTRIES
    try:
        return validate_retention_limit(raw)
    except ValueError:
        log.warning("Limite de retenção inválido em ui.json (%r); usando padrão %d.", raw, MAX_ENTRIES)
        return MAX_ENTRIES


def apply_retention(entries: list[Any], limit: int) -> list[Any]:
    """Aplica o limite de retenção mantendo os registros mais recentes."""
    valid = validate_retention_limit(limit)
    if valid == 0:
        return list(entries)
    return list(entries)[-valid:]


def save(entries: list[HistoryEntry]) -> None:
    """Substitui o histórico explicitamente; falhas chegam ao chamador."""
    json_store.write(HISTORY_PATH, [e.to_dict() for e in entries])


def record(entry: HistoryEntry) -> list[HistoryEntry]:
    """Acrescenta uma linha e devolve o histórico já cortado no limite."""
    limit = retention_limit()

    def append(raw: Any) -> list[dict[str, Any]]:
        if not isinstance(raw, list):
            raise ValueError("Histórico inválido")
        return apply_retention([*raw, entry.to_dict()], limit)

    raw = json_store.update(HISTORY_PATH, [], append)
    return [HistoryEntry.from_dict(item) for item in raw]


def trim_to_retention(limit: int | None = None) -> tuple[list[HistoryEntry], int]:
    """Aplica o limite de retenção ao histórico salvo sem tocar em arquivos de saída."""
    effective = retention_limit() if limit is None else validate_retention_limit(limit)
    removed = 0

    def trim(raw: Any) -> list[Any]:
        nonlocal removed
        if not isinstance(raw, list):
            raise ValueError("Histórico inválido")
        kept = apply_retention(raw, effective)
        removed = max(0, len(raw) - len(kept))
        return kept

    updated = json_store.update(HISTORY_PATH, [], trim)
    return [HistoryEntry.from_dict(item) for item in updated if isinstance(item, dict)], removed


def set_retention_limit(limit: int, *, apply_now: bool = False) -> tuple[int, int]:
    """Salva o limite de retenção em `ui.json` e opcionalmente aplica ao histórico atual."""
    from . import theme

    valid = validate_retention_limit(limit)
    theme.save_value("history_max_entries", valid)
    removed = 0
    if apply_now:
        _, removed = trim_to_retention(valid)
    return valid, removed


def _raw_entries() -> list[dict[str, Any]]:
    raw = json_store.read(HISTORY_PATH, [])
    if not isinstance(raw, list):
        raise ValueError(f"Histórico inválido: {HISTORY_PATH}")
    return [dict(item) for item in raw if isinstance(item, dict)]


def _normalize_imported_entry(raw: dict[str, Any]) -> dict[str, Any]:
    if not any(key in _KNOWN_ENTRY_FIELDS for key in raw):
        raise ValueError("Entrada do histórico sem campos reconhecíveis.")
    entry = dict(raw)
    if not entry.get("file_name") and isinstance(entry.get("name"), str):
        entry["file_name"] = entry["name"]
    if not entry.get("input_path") and isinstance(entry.get("path"), str):
        entry["input_path"] = entry["path"]
    if not entry.get("finished_at") and isinstance(entry.get("processed_at"), str):
        entry["finished_at"] = entry["processed_at"]
    if entry.get("duration") is None and isinstance(entry.get("duration_seconds"), (int, float)):
        entry["duration"] = entry["duration_seconds"]
    # Valida que cria HistoryEntry sem erro de tipo em campos conhecidos.
    HistoryEntry.from_dict(entry)
    return entry


def _entry_identity(entry: dict[str, Any]) -> tuple[str, str, str, str, str]:
    return (
        str(entry.get("finished_at") or entry.get("processed_at") or ""),
        str(entry.get("file_name") or entry.get("name") or ""),
        str(entry.get("input_path") or entry.get("path") or ""),
        str(entry.get("status") or ""),
        str(entry.get("detail") or ""),
    )


def export_payload(
    raw_entries: list[dict[str, Any]] | None = None,
    *,
    retention: int | None = None,
) -> dict[str, Any]:
    """Monta o pacote JSON de exportação preservando todas as informações das entradas."""
    entries = _raw_entries() if raw_entries is None else [dict(item) for item in raw_entries]
    effective_retention = retention_limit() if retention is None else validate_retention_limit(retention)
    return {
        "format": EXPORT_FORMAT,
        "version": EXPORT_VERSION,
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "retention_limit": effective_retention,
        "entries": entries,
    }


def export_file(destination: Path | str) -> dict[str, Any]:
    """Exporta o histórico atual para um arquivo JSON de forma atômica."""
    target = Path(destination).expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = export_payload()
    json_store._atomic(target, payload)
    return {"path": str(target), "count": len(payload["entries"]), "retention_limit": payload["retention_limit"]}


def parse_import_payload(raw: Any) -> dict[str, Any]:
    """Valida um JSON exportado (pacote v1 ou lista direta de `history.json`)."""
    if isinstance(raw, list):
        source_format = "raw-array"
        exported_at = None
        source_retention = None
        raw_entries = raw
    elif isinstance(raw, dict):
        if raw.get("format") not in (None, EXPORT_FORMAT):
            raise ValueError(f"Formato de exportação não suportado: {raw.get('format')!r}")
        if raw.get("format") == EXPORT_FORMAT and raw.get("version") != EXPORT_VERSION:
            raise ValueError(f"Versão de exportação não suportada: {raw.get('version')!r}")
        if not isinstance(raw.get("entries"), list):
            raise ValueError("Arquivo de histórico sem lista 'entries'.")
        source_format = f"{EXPORT_FORMAT}-v{EXPORT_VERSION}"
        exported_at = raw.get("exported_at") if isinstance(raw.get("exported_at"), str) else None
        raw_ret = raw.get("retention_limit")
        source_retention = raw_ret if isinstance(raw_ret, int) and not isinstance(raw_ret, bool) else None
        raw_entries = raw["entries"]
    else:
        raise ValueError("Arquivo de histórico inválido: esperado objeto ou lista JSON.")

    normalized: list[dict[str, Any]] = []
    for item in raw_entries:
        if not isinstance(item, dict):
            raise ValueError("Entrada inválida no arquivo de histórico.")
        normalized.append(_normalize_imported_entry(item))

    return {
        "format": source_format,
        "exported_at": exported_at,
        "retention_limit": source_retention,
        "entries": normalized,
    }


def import_file(
    source: Path | str,
    *,
    mode: str = "merge",
    apply_retention_limit: bool = True,
) -> dict[str, Any]:
    """Importa um arquivo JSON de histórico mesclando ou substituindo sem afetar mídias/saídas."""
    if mode not in ("merge", "replace"):
        raise ValueError(f"Modo de importação inválido: {mode!r}")
    src = Path(source).expanduser().resolve()
    parsed = parse_import_payload(json.loads(src.read_text(encoding="utf-8")))
    incoming: list[dict[str, Any]] = parsed["entries"]
    limit = retention_limit() if apply_retention_limit else 0
    added = 0
    duplicates = 0
    trimmed = 0

    def apply(raw: Any) -> list[dict[str, Any]]:
        nonlocal added, duplicates, trimmed
        if not isinstance(raw, list):
            raise ValueError("Histórico inválido")
        current = [dict(item) for item in raw if isinstance(item, dict)]
        if mode == "replace":
            combined = list(incoming)
            added = len(incoming)
            duplicates = 0
        else:
            seen = {_entry_identity(item) for item in current}
            combined = list(current)
            added = 0
            duplicates = 0
            for item in incoming:
                key = _entry_identity(item)
                if key in seen:
                    duplicates += 1
                else:
                    seen.add(key)
                    combined.append(item)
                    added += 1
            combined.sort(key=lambda item: str(item.get("finished_at") or item.get("processed_at") or ""))
        kept = apply_retention(combined, limit)
        trimmed = max(0, len(combined) - len(kept))
        return kept

    final_raw = json_store.update(HISTORY_PATH, [], apply)
    return {
        "mode": mode,
        "total_in_file": len(incoming),
        "added": added,
        "duplicates": duplicates,
        "trimmed": trimmed,
        "total": len(final_raw),
        "retention_limit": limit,
    }



def clear() -> None:
    """Apaga o histórico inteiro (botão da página "Arquivos")."""
    json_store.write(HISTORY_PATH, [])


# --------------------------------------------------------------------------- #
# Apresentação
# --------------------------------------------------------------------------- #
_COLUNAS = (
    ("QUANDO", 12),
    ("ARQUIVO / ASSUNTO", 30),
    ("DURAÇÃO", 9),
    ("QUALIDADE", 16),
    ("ONDE", 6),
    ("VELOC", 7),
    ("COBERT", 7),
    ("BURACOS", 8),
    ("AVISOS", 7),
    ("RESUMO", 7),
    ("CONFIANÇA", 11),
)


def _cut(text: str, width: int) -> str:
    """Corta pelo meio, não pelo fim: o final do nome costuma distinguir."""
    if len(text) <= width:
        return text
    # "..." e não "…": nem toda fonte monoespaçada tem o caractere, e sem ele
    # o corte vira um nome colado ("Screen_Recor350_Instagram").
    metade = (width - 3) // 2
    return f"{text[:metade]}...{text[-(width - metade - 3):]}"


def _when(iso: str) -> str:
    try:
        return datetime.fromisoformat(iso).strftime("%d/%m %H:%M")
    except (ValueError, TypeError):
        return "-"


def _clock(seconds: float | None) -> str:
    if seconds is None:
        return "-"
    total = round(seconds)
    horas, resto = divmod(total, 3600)
    minutos, segundos = divmod(resto, 60)
    if horas:
        return f"{horas}:{minutos:02d}:{segundos:02d}"
    return f"{minutos}:{segundos:02d}"


def _row(entry: HistoryEntry) -> list[str]:
    if entry.status == "erro":
        return [
            _when(entry.finished_at), _cut(entry.subject or entry.file_name, 30),
            "-", "-", "-", "-", "-", "-", "ERRO", "-", "-",
        ]
    return [
        _when(entry.finished_at),
        _cut(entry.subject or entry.file_name, 30),
        _clock(entry.duration),
        _cut(entry.model or "-", 16),
        (entry.device or "-")[:6],
        "-" if entry.realtime_factor is None else f"{entry.realtime_factor:.1f}x",
        "-" if entry.coverage is None else f"{entry.coverage * 100:.1f}%",
        "-" if entry.coverage is None
        else ("nenhum" if not entry.gaps else f"{entry.gaps} ({entry.gap_seconds:.0f}s)"),
        "-" if not entry.failures else str(entry.failures),
        "sim" if entry.summarized else "não",
        confidence_label(entry.confidence),
    ]


def situation(entry: HistoryEntry) -> tuple[str, str]:
    """(texto da pílula, tipo) da coluna Situação: tipo é ok, aviso ou erro."""
    if entry.status == "erro":
        return "Erro", "erro"
    if entry.report_path and not Path(entry.report_path).exists():
        return "Laudo sumiu", "erro"
    avisos = entry.failures + (1 if entry.coverage is not None and entry.coverage < 0.95 else 0)
    if avisos:
        return f"{avisos} aviso{'s' if avisos > 1 else ''}", "aviso"
    return "OK", "ok"


def summary_numbers(entries: list[HistoryEntry]) -> tuple[str, str, str]:
    """Os 3 números do topo: trabalhos, velocidade média e quantos merecem um olhar."""
    velocidades = [e.realtime_factor for e in entries if e.status == "ok" and e.realtime_factor]
    media = (f"{sum(velocidades) / len(velocidades):.1f}x".replace(".", ",")
             if velocidades else "-")
    olhar = sum(1 for e in entries if situation(e)[1] != "ok")
    return str(len(entries)), media, str(olhar)


def _totals(entries: list[HistoryEntry]) -> str:
    concluidos = [e for e in entries if e.status == "ok"]
    erros = len(entries) - len(concluidos)
    partes = [f"{len(entries)} trabalho(s)"]
    if erros:
        partes.append(f"{erros} com erro")
    coberturas = [e.coverage for e in concluidos if e.coverage is not None]
    if coberturas:
        partes.append(f"cobertura média {sum(coberturas) / len(coberturas) * 100:.1f}%")
    velocidades = [e.realtime_factor for e in concluidos if e.realtime_factor]
    if velocidades:
        partes.append(f"velocidade média {sum(velocidades) / len(velocidades):.1f}x")
    return "  •  ".join(partes)


def format_history(entries: list[HistoryEntry]) -> str:
    """A tabela do histórico, do mais recente para o mais antigo."""
    if not entries:
        return (
            "HISTÓRICO\n\n"
            "  Nenhum trabalho ainda. Assim que o primeiro terminar, ele aparece\n"
            "  aqui — com duração, qualidade, velocidade, cobertura e confiança."
        )

    recentes = list(reversed(entries))
    linhas = ["HISTÓRICO", "", f"  {_totals(entries)}", ""]
    linhas.append(
        ("  " + " | ".join(nome.ljust(largura) for nome, largura in _COLUNAS)).rstrip()
    )
    linhas.append("  " + "-+-".join("-" * largura for _nome, largura in _COLUNAS))
    for entrada in recentes:
        celulas = _row(entrada)
        linhas.append(
            "  " + " | ".join(
                valor.ljust(largura)
                for valor, (_nome, largura) in zip(celulas, _COLUNAS, strict=True)
            ).rstrip()
        )

    problemas = [e for e in recentes if e.status == "erro" or e.failures or (
        e.coverage is not None and e.coverage < 0.95
    )]
    if problemas:
        linhas += ["", "O QUE MERECE UM OLHAR", ""]
        for entrada in problemas:
            if entrada.status == "erro":
                linhas.append(f"  {entrada.file_name}: {entrada.detail}")
            elif entrada.coverage is not None and entrada.coverage < 0.95:
                linhas.append(
                    f"  {entrada.file_name}: só {entrada.coverage * 100:.1f}% do arquivo "
                    f"virou texto ({entrada.gap_seconds:.0f} s fora do silêncio)."
                )
            else:
                linhas.append(
                    f"  {entrada.file_name}: {entrada.failures} bloco(s) indisponível(is) "
                    "no laudo."
                )
    return "\n".join(linhas)
