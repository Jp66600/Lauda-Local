"""Ícones redesenhados a partir das referências de dez/2026 (icones-lauda-novos)."""

from __future__ import annotations

import tkinter as tk

import pytest

from lauda.widgets import draw_icon

NOMES = ("plus", "doc", "transcript", "folder", "chart", "gear", "globe",
         "sliders", "play", "check", "close", "film", "help", "cloud")


@pytest.fixture
def tela():
    try:
        root = tk.Tk()
    except tk.TclError as exc:  # pragma: no cover - sem display
        pytest.skip(f"sem display: {exc}")
    root.withdraw()
    canvas = tk.Canvas(root, width=100, height=100)
    yield canvas
    root.destroy()


def _desenha(canvas, nome, tamanho=40):
    canvas.delete("all")
    draw_icon(canvas, nome, 50, 50, tamanho, "#123456")
    return canvas.find_all()


def _linhas_horizontais(canvas, itens):
    total = 0
    for item in itens:
        if canvas.type(item) != "line":
            continue
        c = canvas.coords(item)
        if len(c) == 4 and abs(c[1] - c[3]) < 0.01 and abs(c[0] - c[2]) > 4:
            total += 1
    return total


@pytest.mark.parametrize("nome", NOMES)
def test_icone_cabe_no_quadrado(tela, nome):
    itens = _desenha(tela, nome)
    assert itens
    x1, y1, x2, y2 = tela.bbox(*itens)
    # 40 px centrados em 50 + espessura do traço.
    assert x1 >= 27 and y1 >= 27 and x2 <= 73 and y2 <= 73


@pytest.mark.parametrize("nome", NOMES)
def test_icone_nao_depende_de_fonte(tela, nome):
    # Texto num ícone sai na fonte que o Tk tiver (bitmap no Linux deste PC).
    assert all(tela.type(i) != "text" for i in _desenha(tela, nome))


def test_transcricao_e_folha_com_linhas_de_texto(tela):
    itens = _desenha(tela, "transcript")
    assert all(tela.type(i) != "oval" for i in itens)
    assert _linhas_horizontais(tela, itens) >= 3


def test_grafico_tem_eixos_e_barras_crescentes(tela):
    itens = [i for i in _desenha(tela, "chart") if tela.type(i) == "line"]
    eixo = [i for i in itens if len(tela.coords(i)) == 6]
    assert eixo, "eixo em L (três pontos)"
    barras = sorted(
        (tela.coords(i) for i in itens if i not in eixo), key=lambda c: c[0]
    )
    alturas = [max(c[1::2]) - min(c[1::2]) for c in barras]
    assert len(alturas) == 3 and alturas == sorted(alturas)


def test_engrenagem_tem_oito_dentes(tela):
    poligonos = [i for i in _desenha(tela, "gear") if tela.type(i) == "polygon"]
    assert len(poligonos) == 1 and len(tela.coords(poligonos[0])) == 8 * 4 * 2


def test_globo_tem_meridiano_e_paralelos(tela):
    itens = _desenha(tela, "globe")
    assert _linhas_horizontais(tela, itens) >= 3
    verticais = [
        i for i in itens if tela.type(i) == "line"
        and abs(tela.coords(i)[0] - tela.coords(i)[2]) < 0.01
    ]
    assert verticais


def test_controles_tem_botoes_vazados(tela):
    ovais = [i for i in _desenha(tela, "sliders") if tela.type(i) == "oval"]
    assert len(ovais) == 2
    assert all(tela.itemcget(i, "fill") == "" for i in ovais)


def test_legendas_e_uma_claquete(tela):
    itens = _desenha(tela, "film")
    diagonais = [
        i for i in itens if tela.type(i) == "line" and len(tela.coords(i)) == 4
        and abs(tela.coords(i)[0] - tela.coords(i)[2]) > 0.5
        and abs(tela.coords(i)[1] - tela.coords(i)[3]) > 0.5
    ]
    assert len(diagonais) >= 2, "listras inclinadas da claquete"
