"""Densidade das legendas (BACKLOG-034).

A regra que não pode quebrar em nenhum modo: **o texto é o mesmo**. Juntar e
partir mudam quando a legenda entra e sai, nunca o que está escrito.
"""

from __future__ import annotations

import sys
from copy import deepcopy
from itertools import pairwise
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from lauda.cues import (
    DENSITY_TARGETS,
    MAX_CHARS,
    MIN_CUE_SECONDS,
    build_cues,
    resolve_density,
)
from lauda.types import SegmentInfo, WordInfo


def _seg(id_, start, end, text, speaker=None, words=None):
    return SegmentInfo(
        id=id_, start=start, end=end, text=text, speaker=speaker, words=words or []
    )


def _palavras(texto: str, inicio: float, fim: float) -> list[WordInfo]:
    partes = texto.split()
    passo = (fim - inicio) / len(partes)
    return [
        WordInfo(start=inicio + i * passo, end=inicio + (i + 1) * passo, word=palavra)
        for i, palavra in enumerate(partes)
    ]


def _texto(cues) -> str:
    return " ".join(cue.text for cue in cues)


# ------------------------------------------------------------------ juntar --
def test_equilibrada_junta_trechos_curtos_seguidos():
    segmentos = [
        _seg(0, 0.0, 1.2, "Bom dia."),
        _seg(1, 1.3, 2.4, "Tudo bem?"),
        _seg(2, 2.5, 3.6, "Vamos começar."),
    ]
    cues = build_cues(segmentos, "equilibrada")

    assert len(cues) == 2, "combina trechos curtos sem transformar a fala em parágrafo"
    assert _texto(cues) == "Bom dia. Tudo bem? Vamos começar."
    assert (cues[0].start, cues[-1].end) == (0.0, 3.6)


def test_nao_junta_atravessando_pausa_longa():
    """Legenda que atravessa silêncio fica na tela sem ninguém falando."""
    segmentos = [
        _seg(0, 0.0, 1.0, "Primeira."),
        _seg(1, 9.0, 10.0, "Segunda, muito depois."),
    ]
    cues = build_cues(segmentos, "equilibrada")

    assert len(cues) == 2
    assert cues[0].end == 1.0 and cues[1].start == 9.0


def test_nao_junta_falantes_diferentes():
    segmentos = [
        _seg(0, 0.0, 1.0, "Pergunta?", speaker="SPEAKER_00"),
        _seg(1, 1.1, 2.0, "Resposta.", speaker="SPEAKER_01"),
    ]
    cues = build_cues(segmentos, "equilibrada")

    assert len(cues) == 2
    assert [c.speaker for c in cues] == ["SPEAKER_00", "SPEAKER_01"]


def test_leitura_calma_concede_mais_tempo_para_leitura():
    segmentos = [_seg(0, 0, 1.0, "Primeira frase de teste"), _seg(1, 2.0, 3.0, "Segunda", speaker="Ana")]

    longa = build_cues(segmentos, "longa")
    equilibrada = build_cues(segmentos, "equilibrada")

    assert longa[0].end > equilibrada[0].end
    assert longa[0].end <= longa[1].start
    assert max(c.duration for c in longa) <= DENSITY_TARGETS["longa"][1] + 0.01


# ------------------------------------------------------------------ partir --
def test_trecho_gigante_e_partido_sem_perder_texto():
    texto = " ".join(f"palavra{i}" for i in range(60))
    cues = build_cues([_seg(0, 0.0, 30.0, texto)], "equilibrada")

    assert len(cues) > 1
    assert max(c.duration for c in cues) <= DENSITY_TARGETS["equilibrada"][1] + 0.01
    assert _texto(cues).split() == texto.split(), "nenhuma palavra pode sumir"


def test_com_tempo_das_palavras_o_corte_cai_na_palavra():
    texto = "um dois três quatro cinco seis sete oito nove dez"
    segmento = _seg(0, 0.0, 20.0, texto, words=_palavras(texto, 0.0, 20.0))

    cues = build_cues([segmento], "equilibrada")

    assert len(cues) > 1
    assert _texto(cues).split() == texto.split()
    for cue in cues:
        assert cue.start >= 0.0 and cue.end <= 20.0
        # Começo e fim vêm de palavras reais, não de regra de três.
        assert cue.words and cue.start == cue.words[0].start


def test_hifen_com_tres_tokens_temporizados_nao_duplica_texto():
    words = [
        WordInfo(start=0.0, end=1.0, word="guarda"),
        WordInfo(start=3.0, end=4.0, word="-"),
        WordInfo(start=6.0, end=7.0, word="chuva"),
    ]
    cues = build_cues([_seg(0, 0.0, 7.0, "guarda-chuva", words=words)], "curta")

    assert _texto(cues) == "guarda-chuva"
    assert len(cues) == 1, "uma palavra indivisível pode exceder o alvo de duração"


def test_dinamico_respeita_teto_de_quatro_e_meio_segundos():
    texto = "um dois três quatro cinco seis sete oito nove dez onze doze"
    segmento = _seg(0, 0.0, 12.0, texto, words=_palavras(texto, 0.0, 12.0))

    cues = build_cues([segmento], "curta")

    assert len(cues) >= 3
    assert max(c.duration for c in cues) <= DENSITY_TARGETS["curta"][1] + 0.5
    assert _texto(cues).split() == texto.split()


def test_lasca_curta_demais_volta_para_a_vizinha():
    texto = "uma frase inteira aqui"
    segmentos = [
        _seg(0, 0.0, 1.5, texto),
        _seg(1, 1.6, 1.6 + MIN_CUE_SECONDS / 2, "sim"),
    ]
    cues = build_cues(segmentos, "curta")

    assert all(c.duration >= MIN_CUE_SECONDS for c in cues)
    assert "sim" in _texto(cues)


# ------------------------------------------------- invariantes de qualquer --
@pytest.mark.parametrize("densidade", ["curta", "equilibrada", "longa"])
def test_o_texto_sobrevive_em_qualquer_densidade(densidade):
    segmentos = [
        _seg(0, 0.0, 4.0, "Primeira fala mais longa do que parece."),
        _seg(1, 4.2, 6.0, "Segunda."),
        _seg(2, 12.0, 25.0, " ".join(f"p{i}" for i in range(40))),
    ]
    esperado = " ".join(s.text for s in segmentos).split()

    assert _texto(build_cues(segmentos, densidade)).split() == esperado


@pytest.mark.parametrize("densidade", ["curta", "equilibrada", "longa"])
def test_as_legendas_nao_se_sobrepoem_nem_saem_do_arquivo(densidade):
    segmentos = [
        _seg(0, 1.0, 9.0, " ".join(f"p{i}" for i in range(30))),
        _seg(1, 10.0, 14.0, "Outra fala aqui."),
    ]
    cues = build_cues(segmentos, densidade)

    assert cues[0].start >= 1.0
    assert cues[-1].end <= 14.0 + 0.01
    for anterior, seguinte in pairwise(cues):
        assert seguinte.start >= anterior.end - 0.01, "legenda não pode sobrepor legenda"


def test_densidade_desconhecida_cai_no_padrao():
    assert resolve_density("gigante") == "equilibrada"
    assert resolve_density(None) == "equilibrada"
    assert resolve_density("curta") == "curta"


def test_sem_fala_nao_ha_legenda():
    assert build_cues([], "equilibrada") == []
    assert build_cues([_seg(0, 0.0, 2.0, "   ")], "equilibrada") == []


# ------------------------------------------------------ orcamento de texto --
def test_fala_rapida_nao_estoura_a_tela():
    """Tempo não basta: cinco segundos de fala rápida enchem a legenda."""
    texto = " ".join(["palavra"] * 30)          # ~240 caracteres em 6 s
    cues = build_cues([_seg(0, 0.0, 6.0, texto)], "equilibrada")

    assert len(cues) > 1
    assert all(len(c.text) <= MAX_CHARS["equilibrada"] for c in cues)
    assert _texto(cues).split() == texto.split()


def test_juntar_respeita_o_limite_de_texto():
    segmentos = [
        _seg(0, 0.0, 1.0, "a" * 50),
        _seg(1, 1.1, 2.0, "b" * 50),
    ]
    cues = build_cues(segmentos, "equilibrada")

    assert len(cues) == 2, "juntas passariam de 84 caracteres"


@pytest.mark.parametrize("densidade", ["curta", "equilibrada"])
def test_cabe_em_duas_linhas_de_legenda(densidade):
    """A convenção é 2 linhas de ~42; acima disso o player corta ou some."""
    texto = " ".join(f"palavra{i}" for i in range(50))
    cues = build_cues([_seg(0, 0.0, 40.0, texto)], densidade)

    assert all(len(c.text) <= 2 * 42 for c in cues)


def test_leitura_calma_divide_paragrafo_sem_perder_texto():
    texto = " ".join(f"palavra{i}" for i in range(40))
    cues = build_cues([_seg(0, 0.0, 50.0, texto)], "longa")

    assert len(cues) > 1
    assert max(c.duration for c in cues) <= 6.0
    assert _texto(cues) == texto


def test_o_rotulo_do_falante_conta_no_orcamento():
    """`[SPEAKER_00] ` ocupa tela; ignorá-lo estourava a segunda linha."""
    from lauda.subtitles import render_srt

    texto = "uma frase de tamanho medio que sozinha ja quase enche a legenda toda"
    cues = build_cues([_seg(0, 0.0, 6.0, texto, speaker="SPEAKER_00")], "equilibrada")

    assert all(len(c.text) <= MAX_CHARS["equilibrada"] - len("SPEAKER_00") - 3
               for c in cues)
    srt = render_srt([_seg(0, 0.0, 6.0, texto, speaker="SPEAKER_00")])
    linhas = [
        linha for linha in srt.splitlines()
        if linha and "-->" not in linha and not linha.isdigit()
    ]
    assert max(len(linha) for linha in linhas) <= 42, "nenhuma linha estoura a largura"


def test_texto_1para1_paridade_legenda_e_texto_corrido():
    """BL-01: texto(srt) == texto(vtt) == texto(transcript.txt) == BLOCO A do laudo."""
    import re

    from tests_helpers import make_result

    from lauda.report import _paragraphs, render_plain_transcript
    from lauda.subtitles import render_srt, render_vtt

    segmentos = [
        _seg(0, 0.0, 3.5, "Olá, bem-vindo ao teste de transcrição!", speaker="SPEAKER_00", words=_palavras("Olá, bem-vindo ao teste de transcrição!", 0.0, 3.5)),
        _seg(1, 3.6, 8.0, "Este é o segundo segmento com uma frase mais longa contendo pontuação.", speaker="SPEAKER_01", words=_palavras("Este é o segundo segmento com uma frase mais longa contendo pontuação.", 3.6, 8.0)),
    ]

    srt_str = render_srt(segmentos)
    vtt_str = render_vtt(segmentos)

    res = make_result()
    res.segments = segmentos

    transcript_str = render_plain_transcript(res)
    bloco_a_str = " ".join(_paragraphs(segmentos))

    def _norm(txt: str) -> str:
        txt = re.sub(r"WEBVTT", "", txt)
        txt = re.sub(r"^\d+\s*$", "", txt, flags=re.MULTILINE)
        txt = re.sub(r"\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}", "", txt)
        txt = re.sub(r"\[SPEAKER_[^\]]+\]", "", txt)
        return " ".join(txt.split())

    norm_srt = _norm(srt_str)
    norm_vtt = _norm(vtt_str)
    norm_transcript = _norm(transcript_str)
    norm_bloco_a = _norm(bloco_a_str)

    assert norm_srt == norm_vtt
    assert norm_srt == norm_transcript
    assert norm_srt == norm_bloco_a


# GI-01: a tokenização temporal nunca é fonte alternativa de texto.
@pytest.mark.parametrize("density", DENSITY_TARGETS)
@pytest.mark.parametrize(
    ("text", "timed_tokens"),
    [
        pytest.param("guarda-chuva", ["guarda", "-", "chuva"], id="hifen"),
        pytest.param("Olá, mundo!", ["Olá", ",", "mundo", "!"], id="pontuacao"),
        pytest.param("Olá , mundo !", ["Olá,", "mundo!"], id="pontuacao-isolada"),
        pytest.param("d'água d’água", ["d", "'", "água", "d", "’", "água"], id="contracoes"),
        pytest.param("um dois três quatro", ["um dois", "três quatro"], id="menos-tokens"),
        pytest.param("um dois três", ["um", "três"], id="token-ausente"),
        pytest.param("um dois", ["um", "INVENTADO", "dois"], id="token-extra"),
        pytest.param("Olá, mundo!", ["ola", "mundo"], id="texto-divergente"),
        pytest.param("Cafe\u0301 ação 👩🏽‍💻!", ["Cafe\u0301", "ação", "👩", "🏽", "‍", "💻", "!"], id="unicode"),
        pytest.param("Cafe\u0301 ação", ["Café", "ação"], id="unicode-equivalente"),
        pytest.param("你好世界。", ["你", "好", "世界", "。"], id="sem-espacos"),
        pytest.param("Primeira frase.", [], id="sem-timestamps"),
        pytest.param("Primeira frase.", ["", " \t\n"], id="timestamps-vazios"),
        pytest.param("Primeira frase.", ["", "Primeira", " ", "frase.", ""], id="vazios-intercalados"),
        pytest.param("", ["INVENTADO"], id="texto-vazio"),
        pytest.param(" \t\n", ["INVENTADO"], id="texto-em-branco"),
        pytest.param("a" * 30 + "-" + "b" * 30, ["a" * 30, "-", "b" * 30], id="hifen-na-quebra-de-linha"),
    ],
)
def test_gi01_paridade_das_saidas_com_tokenizacoes_divergentes(density, text, timed_tokens):
    from tests_helpers import make_result

    from lauda.report import render_plain_transcript, render_report
    from lauda.subtitles import render_srt, render_vtt

    # > 60 s força o caminho de divisão até na densidade longa.
    step = 90.0 / max(1, len(timed_tokens))
    words = [
        WordInfo(start=1.0 + i * step, end=1.5 + i * step, word=token)
        for i, token in enumerate(timed_tokens)
    ]
    segments = [
        _seg(0, 0.0, 0.5, "  ", words=[WordInfo(0.0, 0.5, "IGNORAR")]),
        _seg(1, 1.0, 101.0, text, speaker="SPEAKER_00", words=words),
        _seg(2, 110.0, 112.0, "Final sem duplicação.", speaker="SPEAKER_01"),
    ]
    original = deepcopy(segments)
    expected = " ".join(s.text.strip() for s in segments if s.text.strip()).split()
    cues = build_cues(segments, density)

    assert _texto(cues).split() == expected
    assert all(c.text.strip() and 0 <= c.start < c.end <= 112.0 for c in cues)
    assert all(round(c.end * 1000) > round(c.start * 1000) for c in cues)
    assert all(a.end <= b.start for a, b in pairwise(cues))
    assert cues[-1].speaker == "SPEAKER_01"

    for rendered in (
        render_srt(segments, with_speaker=False, density=density),
        render_vtt(segments, with_speaker=False, density=density),
    ):
        # Lê a estrutura real em vez de apagar números/pontuação do conteúdo.
        blocks = rendered.removeprefix("WEBVTT\n\n").strip().split("\n\n")
        payload = []
        assert len(blocks) == len(cues)
        for number, (block, cue) in enumerate(zip(blocks, cues, strict=True), start=1):
            index, timing, *lines = block.splitlines()
            assert index == str(number)
            start, end = timing.split(" --> ")
            assert start < end
            assert " ".join(lines).split() == cue.text.split()
            payload.extend(" ".join(lines).split())
        assert payload == expected

    result = make_result()
    result.segments = segments
    result.coverage.analyzed = True
    transcript = render_plain_transcript(result)
    report = render_report(result)
    block_a = report.split("[BLOCO A] Texto corrido\n", 1)[1].split("[BLOCO A2]", 1)[0]
    assert transcript.split() == block_a.split() == expected
    assert segments == original, "construir/renderizar cues não altera a transcrição"


def test_alinhamento_usa_limites_comuns_sem_separar_pontuacao():
    words = [
        WordInfo(0.0, 0.5, "Olá"),
        WordInfo(0.5, 0.6, ","),
        WordInfo(3.0, 3.5, "mundo"),
        WordInfo(3.5, 3.6, "!"),
    ]
    cues = build_cues([_seg(0, 0.0, 4.0, "Olá, mundo!", words=words)], "curta")

    assert [(c.text, c.start, c.end) for c in cues] == [
        ("Olá,", 0.0, 0.95), ("mundo!", 3.0, 3.6),
    ]
    assert [w for c in cues for w in c.words] == words


def test_token_temporizado_com_varias_palavras_nao_e_reutilizado():
    words = [WordInfo(0.0, 1.0, "um dois"), WordInfo(3.0, 4.0, "três quatro")]
    cues = build_cues([_seg(0, 0.0, 4.0, "um dois três quatro", words=words)], "curta")

    assert [(c.text, c.start, c.end) for c in cues] == [
        ("um dois", 0.0, 1.0), ("três quatro", 3.0, 4.0),
    ]
    assert [w for c in cues for w in c.words] == words


@pytest.mark.parametrize(
    "words",
    [
        [WordInfo(0.0, 1.0, "um"), WordInfo(3.0, 4.0, "EXTRA")],
        [WordInfo(-1.0, 1.0, "um"), WordInfo(3.0, 4.0, "dois")],
        [WordInfo(0.0, 0.0, "um"), WordInfo(3.0, 4.0, "dois")],
        [WordInfo(0.0, 2.0, "um"), WordInfo(1.0, 4.0, "dois")],
        [WordInfo(0.0, 1.0, "um"), WordInfo(3.0, 9.0, "dois")],
        [WordInfo(float("nan"), 1.0, "um"), WordInfo(3.0, 4.0, "dois")],
        [WordInfo(0.0, 1.0, "um"), WordInfo(3.0, float("inf"), "dois")],
        [WordInfo(0.0, 0.0001, "um"), WordInfo(3.0, 4.0, "dois")],
    ],
)
def test_sem_alinhamento_seguro_usa_texto_original_e_tempos_estimados(words):
    segment = _seg(0, 0.0, 8.0, "um dois", words=words)
    cues = build_cues([segment], "curta")

    assert [(c.text, c.start, c.end) for c in cues] == [
        ("um", 0.0, 4.0), ("dois", 4.0, 8.0),
    ]
    assert all(not c.words for c in cues), "estimativa não deve sugerir alinhamento real"

