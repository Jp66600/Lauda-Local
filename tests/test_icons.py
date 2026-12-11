"""Ícones da 0.20: SVGs (fonte) → PNGs com transparência, pintados na cor do tema."""

from __future__ import annotations

import tkinter as tk
from pathlib import Path

import pytest
from PIL import Image

from lauda.widgets import ICON_DIR, draw_icon

NOMES = ("plus", "doc", "transcript", "folder", "chart", "gear", "globe",
         "sliders", "play", "check", "close", "film", "help", "cloud",
         "step-active", "step-done", "step-pending")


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


@pytest.mark.parametrize("nome", NOMES)
def test_cada_icone_tem_svg_e_png_transparente(nome):
    assert (ICON_DIR / "svg" / f"{nome}.svg").is_file()
    with Image.open(ICON_DIR / f"{nome}.png") as png:
        assert png.mode == "RGBA"
        alfa = png.getchannel("A")
        assert alfa.getpixel((0, 0)) == 0, "canto transparente de verdade"
        assert alfa.getextrema()[1] == 255, "o traço existe"


@pytest.mark.parametrize("nome", NOMES)
def test_icone_vira_uma_imagem_centrada(tela, nome):
    draw_icon(tela, nome, 50, 40, 20, "#123456", tags="icone")
    itens = tela.find_withtag("icone")
    assert len(itens) == 1 and tela.type(itens[0]) == "image"
    assert tela.coords(itens[0]) == [50.0, 40.0]


def test_icone_tem_a_cor_pedida(tela):
    draw_icon(tela, "plus", 50, 50, 20, "#123456", tags="icone")
    nome = tela.itemcget(tela.find_withtag("icone")[0], "image")
    largura = int(tela.tk.call("image", "width", nome))
    cores = {
        tuple(int(v) for v in tela.tk.call(nome, "get", x, largura // 2))
        for x in range(largura)
        if tela.tk.call(nome, "transparency", "get", x, largura // 2) == 0
    }
    assert (0x12, 0x34, 0x56) in cores


def test_mesma_cor_e_tamanho_reaproveitam_a_imagem(tela):
    draw_icon(tela, "gear", 50, 50, 20, "#123456", tags="a")
    draw_icon(tela, "gear", 20, 20, 20, "#123456", tags="b")
    draw_icon(tela, "gear", 20, 20, 20, "#654321", tags="c")
    a, b, c = (tela.itemcget(tela.find_withtag(t)[0], "image") for t in "abc")
    assert a == b and a != c


def test_nome_desconhecido_nao_quebra(tela):
    draw_icon(tela, "nao-existe", 50, 50, 20, "#123456", tags="x")
    assert tela.find_withtag("x")


def test_zona_de_soltar_usa_a_nuvem_nova():
    from lauda import widgets

    assert Path(widgets.CLOUD_PNG).name == "cloud.png"


def test_fechar_a_janela_libera_as_imagens_na_hora():
    # Se ficarem para o coletor de lixo, podem ser apagadas noutra thread e o
    # Tcl derruba o processo ("Illegal instruction" no meio da suíte).
    try:
        root = tk.Tk()
    except tk.TclError as exc:  # pragma: no cover - sem display
        pytest.skip(f"sem display: {exc}")
    root.withdraw()
    canvas = tk.Canvas(root)
    draw_icon(canvas, "plus", 10, 10, 20, "#123456")
    cache = root.__dict__["_lauda_icon_cache"]
    assert cache
    root.destroy()
    assert not cache


def test_etapas_usam_os_icones_de_estado(tela):
    from lauda.widgets import Stepper

    trilha = Stepper(tela.master, steps=["A", "B", "C"], accent="#1F7A73", muted="#BFC7D4")
    trilha.winfo_width = lambda: 400  # type: ignore[method-assign]
    trilha.set_current(1)
    assert all(trilha.type(i) != "oval" for i in trilha.find_all()), "círculos viram ícone"
    usados = {(nome, cor) for nome, _px, cor in tela.master.__dict__["_lauda_icon_cache"]}
    assert {("step-done", "#1F7A73"), ("step-active", "#1F7A73"),
            ("step-pending", "#BFC7D4")} <= usados
