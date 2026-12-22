"""Segmentação de legendas por tempo, largura e velocidade de leitura.

Os identificadores históricos curta/equilibrada/longa correspondem a
Dinâmico (19 CPS), Padrão Vídeo (16 CPS) e Leitura Calma (13 CPS).
O texto é preservado mesmo quando a fala é rápida demais para o alvo.
"""

from __future__ import annotations

import logging
import math
import textwrap
from dataclasses import dataclass, field
from itertools import groupby, pairwise

from .subtitle_preferences import normalize_subtitle_preferences
from .types import SegmentInfo, WordInfo

log = logging.getLogger("lauda.cues")

#: Alvo de duração (mínimo desejável, máximo aceitável) em segundos.
DENSITY_TARGETS: dict[str, tuple[float, float]] = {
    "longa": (1.6, 6.0),
    "equilibrada": (1.3, 5.5),
    "curta": (1.0, 4.5),
}

# Uma pausa maior deve separar as legendas, mesmo se houver espaço na tela.
JOIN_GAP: dict[str, float] = {"longa": 0.8, "equilibrada": 0.55, "curta": 0.35}
TARGET_CPS = {"longa": 13, "equilibrada": 16, "curta": 19}
MAX_CHARS: dict[str, int] = {"longa": 78, "equilibrada": 84, "curta": 84}
MAX_LINES: dict[str, int] = {"longa": 2, "equilibrada": 2, "curta": 2}

DEFAULT_DENSITY = "equilibrada"

#: Rótulos para a interface e para a CLI.
DENSITY_LABELS: list[tuple[str, str]] = [
    ("Dinâmico / Redes (19 CPS)", "curta"),
    ("Padrão Vídeo (16 CPS)", "equilibrada"),
    ("Leitura Calma (13 CPS)", "longa"),
]

#: Piso de duração de uma legenda. Abaixo disso ninguém lê.
MIN_CUE_SECONDS = 0.4

LEGACY_DENSITY_LABELS = {
    "Legendas curtas (1–2 s)": "curta",
    "Equilibrada (5–8 s)": "equilibrada",
    "Blocos longos (até 1 min)": "longa",
}


@dataclass
class Cue:
    """Uma legenda pronta: quando entra, quando sai e o que está escrito."""

    start: float
    end: float
    text: str
    speaker: str | None = None
    words: list[WordInfo] = field(default_factory=list)

    @property
    def duration(self) -> float:
        return max(0.0, self.end - self.start)


def resolve_density(name: str | None) -> str:
    """Aceita o que reconhece; qualquer outra coisa cai no padrão."""
    if name in DENSITY_TARGETS:
        return name
    if name:
        log.debug("Densidade de legenda desconhecida (%r); usando o padrão.", name)
    return DEFAULT_DENSITY


def _budget(cue: Cue, max_chars: int) -> int:
    """Orçamento de texto desta legenda, já descontado o rótulo do falante.

    `[SPEAKER_00] ` ocupa treze caracteres da tela como qualquer outro texto.
    Ignorá-lo era o que fazia a segunda linha estourar a largura.
    """
    if not cue.speaker:
        return max_chars
    return max(20, max_chars - (len(cue.speaker) + 3))


def _phrase_boundary(text: str, duration: float, max_duration: float) -> bool:
    return duration >= max_duration * 0.65 and text.endswith((".", "?", "!", ";", ":", "…"))


def _fits_text(text: str, max_chars: int) -> bool:
    return len(text) <= max_chars and len(textwrap.wrap(text, width=42, break_long_words=False, break_on_hyphens=False)) <= 2


def _from_segment(segment: SegmentInfo) -> Cue:
    return Cue(
        start=segment.start,
        end=segment.end,
        text=segment.text.strip(),
        speaker=segment.speaker,
        words=[palavra for palavra in segment.words if palavra.word.strip()],
    )


def _join(
    cues: list[Cue], minimo: float, maximo: float, gap: float, max_chars: int
) -> list[Cue]:
    """Junta legendas curtas demais, sem atravessar pausa nem trocar de falante."""
    resultado: list[Cue] = []
    for cue in cues:
        if not resultado:
            resultado.append(cue)
            continue
        anterior = resultado[-1]
        pausa = cue.start - anterior.end
        juntas = cue.end - anterior.start
        cabe = _fits_text(f"{anterior.text} {cue.text}", _budget(anterior, max_chars))
        if (
            anterior.duration < minimo
            and pausa <= gap
            and juntas <= maximo
            and cabe
            and anterior.speaker == cue.speaker
        ):
            anterior.end = cue.end
            anterior.text = f"{anterior.text} {cue.text}".strip()
            anterior.words = [*anterior.words, *cue.words]
        else:
            resultado.append(cue)
    return resultado


def _timed_text_units(cue: Cue) -> list[Cue]:
    """Alinha limites comuns das duas tokenizações, sem reescrever o texto.

    Compara os caracteres sem espaços, de forma exata (inclusive Unicode e
    pontuação). Só corta onde terminam tanto um token do texto quanto um
    WordInfo. Assim `guarda`, `-`, `chuva` ficam juntos em `guarda-chuva`, e
    um WordInfo que cobre várias palavras nunca ganha timestamps duplicados.
    Sem correspondência ou com tempos inválidos, o chamador usa a estimativa
    por texto; não tenta adivinhar palavras, pontuação ou contrações.
    """
    tokens = cue.text.split()
    timed_tokens = ["".join(word.word.split()) for word in cue.words]
    if not tokens or "".join(tokens) != "".join(timed_tokens):
        return []

    previous_end = cue.start
    for word in cue.words:
        if (
            not math.isfinite(word.start)
            or not math.isfinite(word.end)
            or word.start < previous_end
            or word.start < 0
            or word.end > cue.end
            or round(word.end * 1000) <= round(word.start * 1000)
        ):
            return []
        previous_end = word.end

    # Offset no texto sem espaços -> número de tokens originais consumidos.
    boundaries: dict[int, int] = {}
    offset = 0
    for index, token in enumerate(tokens, start=1):
        offset += len(token)
        boundaries[offset] = index

    units: list[Cue] = []
    offset = token_start = word_start = 0
    for index, token in enumerate(timed_tokens, start=1):
        offset += len(token)
        token_end = boundaries.get(offset)
        if token_end is None:
            continue
        words = cue.words[word_start:index]
        units.append(Cue(
            start=words[0].start,
            end=words[-1].end,
            text=" ".join(tokens[token_start:token_end]),
            speaker=cue.speaker,
            words=list(words),
        ))
        token_start = token_end
        word_start = index
    return units


def _split_by_words(cue: Cue, maximo: float, max_chars: int, gap: float) -> list[Cue]:
    """Agrupa texto original pelos tempos alinhados, com fallback sem invenção."""
    units = _timed_text_units(cue)
    if not units:
        return _split_evenly(cue, maximo, max_chars)

    chunks: list[Cue] = []
    for unit in units:
        if chunks and (
            unit.end - chunks[-1].start <= maximo
            and not _phrase_boundary(chunks[-1].text, chunks[-1].duration, maximo)
            and unit.start - chunks[-1].end <= gap
            and _fits_text(f"{chunks[-1].text} {unit.text}", max_chars)
        ):
            previous = chunks[-1]
            previous.end = unit.end
            previous.text += " " + unit.text
            previous.words.extend(unit.words)
        else:
            # Uma unidade indivisível pode exceder o alvo, como no caminho
            # sem timestamps: preservar a palavra tem prioridade.
            chunks.append(unit)
    return chunks


def _split_evenly(cue: Cue, maximo: float, max_chars: int) -> list[Cue]:
    """Sem tempo por palavra, reparte o texto em partes iguais no tempo.

    É aproximação, e assumida como tal: ninguém fala em ritmo constante. Ainda
    assim é melhor que uma legenda de meio minuto na tela — e quem precisa de
    precisão liga "marcar o tempo das palavras".
    """
    palavras = cue.text.split()
    if len(palavras) < 2:
        return [cue]

    # Quantas palavras cabem no tempo de uma legenda, no ritmo deste trecho.
    por_segundo = len(palavras) / cue.duration if cue.duration > 0 else 0.0
    por_tempo = max(1, int(maximo * por_segundo)) if por_segundo else len(palavras)

    grupos: list[list[str]] = []
    atual: list[str] = []
    for palavra in palavras:
        if atual and (
            not _fits_text(" ".join([*atual, palavra]), max_chars)
            or len(atual) >= por_tempo
            or _phrase_boundary(atual[-1], len(atual) / por_segundo if por_segundo else 0, maximo)
        ):
            grupos.append(atual)
            atual = []
        atual.append(palavra)
    if atual:
        grupos.append(atual)
    if len(grupos) == 1:
        return [cue]

    # O tempo de cada pedaço é proporcional a quantas palavras ele levou.
    pedacos: list[Cue] = []
    inicio = cue.start
    consumidas = 0
    for indice, grupo in enumerate(grupos):
        consumidas += len(grupo)
        fim = (
            cue.end if indice == len(grupos) - 1
            else cue.start + cue.duration * consumidas / len(palavras)
        )
        pedacos.append(
            Cue(start=inicio, end=fim, text=" ".join(grupo), speaker=cue.speaker)
        )
        inicio = fim
    return pedacos


def _merge_slivers(cues: list[Cue], maximo: float, max_chars: int, gap: float) -> list[Cue]:
    """Devolve ao vizinho as lascas curtas demais para serem lidas."""
    resultado: list[Cue] = []
    for cue in cues:
        if (resultado and cue.duration < MIN_CUE_SECONDS
                and cue.start - resultado[-1].end <= gap
                and resultado[-1].speaker == cue.speaker
                and cue.end - resultado[-1].start <= maximo
                and _fits_text(f"{resultado[-1].text} {cue.text}", _budget(cue, max_chars))):
            anterior = resultado[-1]
            anterior.end = max(anterior.end, cue.end)
            anterior.text = f"{anterior.text} {cue.text}".strip()
            anterior.words = [*anterior.words, *cue.words]
        else:
            resultado.append(cue)
    return resultado


def _build_default_cues(segments: list[SegmentInfo], density: str | None = None, target_cps: float | None = None) -> list[Cue]:
    """Transforma os trechos da transcrição em legendas do tamanho pedido."""
    alvo = resolve_density(density)
    minimo, maximo = DENSITY_TARGETS[alvo]
    gap = JOIN_GAP[alvo]
    max_chars = MAX_CHARS[alvo]

    if any(segment.subtitle_locked for segment in segments):
        return [_from_segment(segment) for segment in segments if segment.text.strip()]
    cues = [_from_segment(s) for s in segments if s.text.strip()]
    if not cues:
        return []

    cues = _join(cues, minimo, maximo, gap, max_chars)

    partidas: list[Cue] = []
    for cue in cues:
        cabe = _budget(cue, max_chars)
        # Tempo não basta: fala rápida enche a tela antes de o relógio virar.
        temporal_pause = any(b.start - a.end > gap for a, b in pairwise(cue.words))
        fits = cue.duration <= maximo and _fits_text(cue.text, cabe)
        if cue.words and (not fits or temporal_pause):
            partidas.extend(_split_by_words(cue, maximo, cabe, gap))
        elif fits:
            partidas.append(cue)
        else:
            partidas.extend(_split_evenly(cue, maximo, cabe))
    partidas = _merge_slivers(partidas, maximo, max_chars, gap)

    readable: list[Cue] = []
    for index, cue in enumerate(partidas):
        if not cue.text.strip():
            continue
        # Use a little silence after a cue without covering the next speaker.
        if index + 1 < len(partidas):
            next_start = partidas[index + 1].start
            desired = min(maximo, max(1.0, len(cue.text) / (target_cps or TARGET_CPS[alvo])))
            cue.end = max(cue.end, min(cue.start + desired, cue.end + gap, next_start))
        readable.append(cue)
    return readable


def split_preferred_cue(cue: Cue, max_words: int) -> list[Cue]:
    """Hard word cap, preserving text and outer timing; use aligned word times when safe."""
    tokens = cue.text.split()
    if len(tokens) <= max_words:
        return [cue]
    words = [word for word in cue.words if word.word.strip()]
    timed = len(words) == len(tokens) and all(word.word.strip() == token for word, token in zip(words, tokens, strict=True))
    previous = cue.start
    for word in words:
        if not (math.isfinite(word.start) and math.isfinite(word.end) and previous <= word.start < word.end <= cue.end):
            timed = False
        previous = word.end
    boundaries = [cue.start]
    for index in range(max_words, len(tokens), max_words):
        boundaries.append((words[index - 1].end + words[index].start) / 2 if timed else cue.start + cue.duration * index / len(tokens))
    boundaries.append(cue.end)
    return [Cue(boundaries[index], boundaries[index + 1], " ".join(tokens[offset:offset + max_words]), cue.speaker,
                words[offset:offset + max_words] if timed else [])
            for index, offset in enumerate(range(0, len(tokens), max_words))]


def build_cues(segments: list[SegmentInfo], density: str | None = None) -> list[Cue]:
    if not any(segment.subtitle_preferences for segment in segments):
        return _build_default_cues(segments, density)
    locked = any(segment.subtitle_locked for segment in segments)
    result: list[Cue] = []
    def settings(segment: SegmentInfo) -> tuple:
        return tuple(sorted(normalize_subtitle_preferences(segment.subtitle_preferences).items()))
    for key, run in groupby(segments, key=settings):
        group = list(run)
        preferences = dict(key)
        cues = [_from_segment(s) for s in group if s.text.strip()] if locked else _build_default_cues(group, density, preferences.get("target_cps"))
        maximum = preferences.get("max_words")
        for cue in cues:
            result.extend(split_preferred_cue(cue, maximum) if maximum else [cue])
    return result
