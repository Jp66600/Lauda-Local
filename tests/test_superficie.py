"""Desenho das superfícies arredondadas: igual ao de antes, só que barato."""

from __future__ import annotations

import time

import pytest
from PIL import Image, ImageChops, ImageDraw

from lauda import widgets


def _referencia(w, h, raio, fill, outline, largura_borda, fundo):
    """O desenho antigo: a imagem inteira em 4x, reduzida no fim."""
    k = 4
    img = Image.new("RGBA", (w * k, h * k), (0, 0, 0, 0))
    ImageDraw.Draw(img).rounded_rectangle(
        (0, 0, w * k - 1, h * k - 1), radius=raio * k,
        fill=widgets._hex_to_rgb(fill),
        outline=widgets._hex_to_rgb(outline) if outline else None,
        width=round(k * largura_borda) if outline else 0,
    )
    img = img.resize((w, h), widgets._LANCZOS)
    base = Image.new("RGBA", (w, h), (*widgets._hex_to_rgb(fundo), 255))
    base.alpha_composite(img)
    return base.convert("RGB")


@pytest.mark.parametrize(("w", "h", "raio", "outline"), [
    (300, 120, 14, "#D0D5DD"),
    (1100, 700, 16, "#D0D5DD"),
    (90, 32, 16, None),
    (40, 40, 999, "#1F7A6D"),
    (24, 300, 8, "#D0D5DD"),
])
def test_superficie_igual_ao_desenho_antigo(w, h, raio, outline):
    nova = widgets._rounded_image(w, h, raio, "#F7F8FA", outline, 1.0, "#FFFFFF")
    antiga = _referencia(w, h, raio, "#F7F8FA", outline, 1.0, "#FFFFFF")
    assert nova.size == antiga.size
    maior = max(max(banda) for banda in ImageChops.difference(nova, antiga).getextrema())
    assert maior <= 6, "diferença visível em relação ao desenho antigo"


def test_cartao_grande_desenha_rapido():
    widgets._rounded_image.cache_clear()
    inicio = time.perf_counter()
    widgets._rounded_image(1180, 760, 16, "#F7F8FA", "#D0D5DD", 1.0, "#FFFFFF")
    assert time.perf_counter() - inicio < 0.05


def test_mesmo_desenho_vem_do_cache():
    widgets._rounded_image.cache_clear()
    a = widgets._rounded_image(200, 80, 12, "#F7F8FA", "#D0D5DD", 1.0, "#FFFFFF")
    b = widgets._rounded_image(200, 80, 12, "#F7F8FA", "#D0D5DD", 1.0, "#FFFFFF")
    assert a is b
