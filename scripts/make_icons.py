"""Gera os PNGs dos ícones da interface a partir dos SVGs.

Fonte: `src/lauda/resources/icons/svg/*.svg` (24 × 24, traço em currentColor).
Saída: `src/lauda/resources/icons/<nome>.png`, 256 × 256, traço preto sobre
transparência de verdade. O app usa só o canal alfa e pinta com a cor do tema
(`widgets.tinted_icon`), então um PNG serve para o tema claro e o escuro.

O Tk não lê SVG, por isso os PNGs vão no repositório; rode este script de novo
depois de mudar um SVG. Precisa do `rsvg-convert` (librsvg) instalado.

    python scripts/make_icons.py
"""

from __future__ import annotations

import subprocess
from pathlib import Path

PASTA = Path(__file__).resolve().parents[1] / "src" / "lauda" / "resources" / "icons"
TAMANHO = 256


def main() -> None:
    for svg in sorted((PASTA / "svg").glob("*.svg")):
        png = PASTA / f"{svg.stem}.png"
        subprocess.run(
            ["rsvg-convert", "-w", str(TAMANHO), "-h", str(TAMANHO), "-o", str(png), str(svg)],
            check=True,
        )
        print(f"{svg.name} -> {png.name}")


if __name__ == "__main__":
    main()
