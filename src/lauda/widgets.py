"""Widgets arredondados para a janela do aplicativo.

O ttk não desenha cantos arredondados: `Frame`, `Button` e `Progressbar` são
retangulares em qualquer tema. Aqui eles são redesenhados sobre `tk.Canvas`,
que permite qualquer forma.

Sobre a suavização das bordas: o Canvas do Tk não faz antialiasing, então um
canto arredondado desenhado por polígono fica levemente serrilhado. Quando o
**Pillow** está disponível (ele vem junto com os extras `ui` e `docs`), as
superfícies são renderizadas como imagem em 4x e reduzidas — o resultado é liso.
Sem Pillow, cai para o polígono suavizado do próprio Tk: menos bonito, mas
funcional. Nenhuma dependência nova é obrigatória por causa disto.

Os widgets aceitam `configure(state=...)`, `cget("state")` e indexação
(`widget["state"]`) como os do ttk, para não exigir tratamento especial de quem
os usa — nem dos testes.
"""

from __future__ import annotations

import contextlib
import functools
import itertools
import math
import tkinter as tk
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from typing import Any

try:  # pragma: no cover - depende do ambiente
    from PIL import Image, ImageDraw, ImageTk

    _LANCZOS = Image.Resampling.LANCZOS
    _HAS_PIL = True
except Exception:  # pragma: no cover
    _HAS_PIL = False

#: Fator de superamostragem ao desenhar com Pillow.
_SUPERSAMPLE = 4

#: A nuvem da zona de soltar é um PNG; o resto dos ícones é desenhado a traço.
ICON_DIR = Path(__file__).parent / "resources" / "icons"
CLOUD_PNG = ICON_DIR / "cloud.png"

#: O desenho dos SVGs ocupa 19 dos 24 px (margem de 2,5): a imagem sai maior
#: que `size` para o traço ter o tamanho que os ícones de linha tinham.
_ICON_SCALE = 24 / 19


@lru_cache(maxsize=128)
def _icon_mask(path: str, size: int) -> Any:
    """A forma do ícone (canal alfa) já reduzida: só a cor muda com o tema."""
    with Image.open(path) as arquivo:
        origem = arquivo.convert("RGBA")
    return origem.resize((size, size), _LANCZOS).getchannel("A")


@lru_cache(maxsize=8)
def tinted_icon(path: str, size: int, color: str, master: Any = None) -> Any:
    """Carrega um PNG e o repinta com a cor pedida, preservando a transparência.

    O arquivo entra só como forma: a cor vem sempre do tema, senão o ícone
    ficaria com o tom errado num dos dois modos. O cache guarda uma imagem por
    (tamanho, cor) — são duas na prática, uma para cada tema.
    """
    if not _HAS_PIL:  # pragma: no cover - sem Pillow
        return None
    try:
        forma = _icon_mask(path, size)
        pintada = Image.new("RGBA", forma.size, (*_hex_to_rgb(color), 0))
        pintada.putalpha(forma)
        # Sem `master` a imagem nasce na primeira janela Tk aberta, que pode
        # não ser esta (ou já ter sido fechada).
        return ImageTk.PhotoImage(pintada, master=master)
    except Exception:  # pragma: no cover - arquivo ausente ou corrompido
        return None


def _hex_to_rgb(color: str) -> tuple[int, int, int]:
    color = color.lstrip("#")
    red, green, blue = (int(color[i : i + 2], 16) for i in (0, 2, 4))
    return red, green, blue


def trace_var(
    owner: tk.Misc, variable: tk.Variable, callback: Callable[..., Any]
) -> str:
    """Observa `variable` enquanto `owner` existir, removendo o trace ao destruir."""
    cb_id = variable.trace_add("write", callback)

    def _untrace(event: tk.Event) -> None:
        if event.widget is owner:
            with contextlib.suppress(tk.TclError):
                variable.trace_remove("write", cb_id)

    owner.bind("<Destroy>", _untrace, add="+")
    return cb_id


def mix(color_a: str, color_b: str, amount: float) -> str:
    """Mistura duas cores. `amount=0` devolve a primeira, `1` a segunda."""
    red_a, green_a, blue_a = _hex_to_rgb(color_a)
    red_b, green_b, blue_b = _hex_to_rgb(color_b)
    def blend(a: int, b: int) -> int:
        return round(a + (b - a) * amount)

    return f"#{blend(red_a, red_b):02x}{blend(green_a, green_b):02x}{blend(blue_a, blue_b):02x}"


def _draw_polygon_surface(
    canvas: tk.Canvas,
    width: int,
    height: int,
    radius: int,
    fill: str,
    outline: str | None,
) -> None:
    """Desenho de emergência, sem Pillow: polígono suavizado do próprio Tk."""
    r = max(1, min(radius, width // 2, height // 2))
    points = [
        r, 0, width - r, 0, width, 0, width, r,
        width, height - r, width, height, width - r, height,
        r, height, 0, height, 0, height - r, 0, r, 0, 0,
    ]
    canvas.create_polygon(
        points,
        smooth=True,
        splinesteps=32,
        fill=fill,
        outline=outline or fill,
        width=1 if outline else 0,
        tags="surface",
    )


def _render_full(w: int, h: int, radius: int, fill: str, outline: str | None,
                 outline_width: float, parent_bg: str) -> Any:
    """Superfície inteira em 4x, reduzida no fim (o jeito caro, para peças pequenas)."""
    k = _SUPERSAMPLE
    image = Image.new("RGBA", (w * k, h * k), (0, 0, 0, 0))
    ImageDraw.Draw(image).rounded_rectangle(
        (0, 0, w * k - 1, h * k - 1),
        radius=radius * k,
        fill=_hex_to_rgb(fill),
        outline=_hex_to_rgb(outline) if outline else None,
        width=round(k * outline_width) if outline else 0,
    )
    image = image.resize((w, h), _LANCZOS)
    # O Canvas não tem transparência: compomos sobre a cor do pai.
    base = Image.new("RGBA", (w, h), (*_hex_to_rgb(parent_bg), 255))
    base.alpha_composite(image)
    return base.convert("RGB")


@functools.lru_cache(maxsize=256)
def _rounded_image(w: int, h: int, radius: int, fill: str, outline: str | None,
                   outline_width: float, parent_bg: str) -> Any:
    """Imagem (RGB) de uma superfície arredondada, pronta para o Canvas.

    Só os cantos precisam do supersampling: desenhamos uma peça pequena com os
    quatro cantos e esticamos as bordas retas (que são iguais em todo o
    comprimento). O resultado bate com o desenho inteiro em 4x, e um cartão de
    1100x700 sai em milissegundos em vez de ~100 ms. O cache evita refazer o
    mesmo desenho (mesmo tamanho e cores) a cada <Configure>.
    """
    canto = min(radius, w // 2, h // 2) + 2
    if 2 * canto + 1 >= w or 2 * canto + 1 >= h:
        return _render_full(w, h, radius, fill, outline, outline_width, parent_bg)
    lado = 2 * canto + 1
    peca = _render_full(lado, lado, radius, fill, outline, outline_width, parent_bg)
    saida = Image.new("RGB", (w, h), _hex_to_rgb(fill))
    meio_w, meio_h = w - 2 * canto, h - 2 * canto
    near = Image.Resampling.NEAREST
    # cantos
    saida.paste(peca.crop((0, 0, canto, canto)), (0, 0))
    saida.paste(peca.crop((canto + 1, 0, lado, canto)), (w - canto, 0))
    saida.paste(peca.crop((0, canto + 1, canto, lado)), (0, h - canto))
    saida.paste(peca.crop((canto + 1, canto + 1, lado, lado)), (w - canto, h - canto))
    # bordas retas, esticadas
    saida.paste(peca.crop((canto, 0, canto + 1, canto)).resize((meio_w, canto), near), (canto, 0))
    saida.paste(peca.crop((canto, canto + 1, canto + 1, lado)).resize((meio_w, canto), near),
                (canto, h - canto))
    saida.paste(peca.crop((0, canto, canto, canto + 1)).resize((canto, meio_h), near), (0, canto))
    saida.paste(peca.crop((canto + 1, canto, lado, canto + 1)).resize((canto, meio_h), near),
                (w - canto, canto))
    return saida


class RoundedSurface(tk.Canvas):
    """Base dos widgets: uma superfície arredondada que se redesenha sozinha."""

    def __init__(
        self,
        master: tk.Misc,
        *,
        radius: int = 14,
        fill: str = "#FFFFFF",
        outline: str | None = None,
        parent_bg: str = "#FFFFFF",
        **kwargs: Any,
    ) -> None:
        super().__init__(
            master,
            highlightthickness=0,
            borderwidth=0,
            background=parent_bg,
            **kwargs,
        )
        self._radius = radius
        self._fill = fill
        self._outline = outline
        self._parent_bg = parent_bg
        self._outline_width = 1.0
        self._photo: Any = None  # a referência precisa sobreviver ao garbage collector
        self._drawn: tuple[Any, ...] | None = None  # o que está na tela agora
        self.bind("<Configure>", self._on_resize, add="+")

    # ------------------------------------------------------------- desenho --
    def _on_resize(self, _event: tk.Event) -> None:
        self.redraw()

    def set_surface(
        self, *, fill: str | None = None, outline: str | None = None,
        parent_bg: str | None = None, radius: int | None = None,
    ) -> None:
        if fill is not None:
            self._fill = fill
        if outline is not None or fill is not None:
            self._outline = outline
        if parent_bg is not None:
            self._parent_bg = parent_bg
            self.configure(background=parent_bg)
        if radius is not None:
            self._radius = radius
        self.redraw()

    def redraw(self) -> None:
        width = max(1, self.winfo_width())
        height = max(1, self.winfo_height())
        if width <= 1 or height <= 1:
            self.delete("surface")
            self._drawn = None
            return

        if not _HAS_PIL:
            self.delete("surface")
            _draw_polygon_surface(self, width, height, self._radius, self._fill, self._outline)
            self.tag_lower("surface")
            return

        chave = (width, height, self._radius, self._fill, self._outline,
                 self._outline_width, self._parent_bg)
        if chave == self._drawn and self.find_withtag("surface"):
            return  # o mesmo desenho já está na tela (montar a janela repete muito)
        self.delete("surface")
        image = _rounded_image(*chave)
        self._photo = ImageTk.PhotoImage(image, master=self)
        self.create_image(0, 0, image=self._photo, anchor="nw", tags="surface")
        self.tag_lower("surface")
        self._drawn = chave


class RoundedCard(RoundedSurface):
    """Painel arredondado. Coloque o conteúdo em `card.body`."""

    def __init__(
        self, master: tk.Misc, *, padding: int = 20, radius: int = 16, fit: bool = False,
        **kwargs: Any,
    ) -> None:
        super().__init__(master, radius=radius, **kwargs)
        self._padding = padding
        #: fit=True: a altura segue o conteúdo (o Canvas não faz isso sozinho).
        self._fit = fit
        self.body = tk.Frame(self, background=self._fill, highlightthickness=0, bd=0)
        self._window = self.create_window(
            padding, padding, window=self.body, anchor="nw", tags="body"
        )
        self.bind("<Configure>", self._resize_body, add="+")
        if fit:
            self.body.bind("<Configure>", self._follow_body, add="+")

    def _follow_body(self, _event: tk.Event | None) -> None:
        # O <Configure> do corpo já traz a geometria pronta: forçar o layout
        # aqui (update_idletasks) encadeava todos os cartões ao montar a janela.
        self._fit_height()

    def fit_now(self) -> None:
        """Acerta a altura agora (com a janela escondida o <Configure> não vem)."""
        self.update_idletasks()
        self._fit_height()

    def _fit_height(self) -> None:
        altura = self.body.winfo_reqheight() + 2 * self._padding
        if self.winfo_reqheight() != altura:
            self.configure(height=altura)

    def _resize_body(self, event: tk.Event) -> None:
        if self._fit:
            self.itemconfigure(self._window, width=max(1, event.width - 2 * self._padding))
            return
        self.itemconfigure(
            self._window,
            width=max(1, event.width - 2 * self._padding),
            height=max(1, event.height - 2 * self._padding),
        )

    def apply_theme(self, fill: str, outline: str | None, parent_bg: str) -> None:
        self.set_surface(fill=fill, outline=outline, parent_bg=parent_bg)
        self.body.configure(background=fill)


class RoundedButton(RoundedSurface):
    """Botão arredondado com estados de repouso, foco do mouse, clique e desabilitado."""

    def __init__(
        self,
        master: tk.Misc,
        *,
        text: str = "",
        command: Callable[[], None] | None = None,
        font: Any = None,
        padding: tuple[int, int] = (16, 9),
        radius: int = 11,
        fill: str = "#EDF0F5",
        hover: str = "#DFE4EC",
        foreground: str = "#12151C",
        disabled_fg: str = "#9AA3B4",
        parent_bg: str = "#FFFFFF",
        width: int | None = None,
        state: str = "normal",
        icon: str | None = None,
        border: str | None = None,
        **kwargs: Any,
    ) -> None:
        self._border = border
        # `state` precisa ser NOSSO estado, não o do Canvas: o Canvas também tem
        # uma opção com esse nome, e deixar passar fazia um botão criado como
        # "disabled" nascer clicável.
        self._icon = icon
        self._text = text
        self._command = command
        self._font = font
        self._pad = padding
        self._fill_rest = fill
        self._fill_hover = hover
        self._foreground = foreground
        self._disabled_fg = disabled_fg
        self._state = state
        self._hovering = False
        self._label_id: int | None = None

        super().__init__(master, radius=radius, fill=fill, parent_bg=parent_bg, **kwargs)
        self._measure(width)

        for sequence, handler in (
            ("<Enter>", self._on_enter),
            ("<Leave>", self._on_leave),
            ("<ButtonPress-1>", self._on_press),
            ("<ButtonRelease-1>", self._on_release),
        ):
            self.bind(sequence, handler, add="+")

    # ------------------------------------------------------------ tamanho --
    def _measure(self, width: int | None = None) -> None:
        if self._font is None:
            self.configure(width=width or 120, height=34)
            return
        text_width = self._font.measure(self._text) + (22 if self._icon else 0)
        text_height = self._font.metrics("linespace")
        self.configure(
            width=width or text_width + 2 * self._pad[0],
            height=text_height + 2 * self._pad[1],
        )

    # -------------------------------------------------------------- estado --
    def _current_fill(self) -> str:
        if self._state == "disabled":
            return mix(self._fill_rest, self._parent_bg, 0.55)
        return self._fill_hover if self._hovering else self._fill_rest

    def redraw(self) -> None:
        self._fill = self._current_fill()
        # Desligado, o fundo quase some no painel: o contorno mantém o botão
        # reconhecível como ação que existe, só não agora.
        self._outline = (
            mix(self._disabled_fg, self._parent_bg, 0.45) if self._state == "disabled"
            else self._border
        )
        super().redraw()
        self.delete("label")
        self.delete("icon")
        cor = self._disabled_fg if self._state == "disabled" else self._foreground
        largura, altura = self.winfo_width(), self.winfo_height()
        deslocamento = 11 if self._icon else 0
        self._label_id = self.create_text(
            largura / 2 + deslocamento,
            altura / 2,
            text=self._text,
            font=self._font,
            fill=cor,
            tags="label",
        )
        if self._icon:
            fim = self.bbox("label")
            esquerda = fim[0] if fim else largura / 2
            draw_icon(self, self._icon, esquerda - 13, altura / 2, 13, cor, width=1.6)

    def _on_enter(self, _event: tk.Event) -> None:
        if self._state == "normal":
            self._hovering = True
            self.configure(cursor="hand2")
            self.redraw()

    def _on_leave(self, _event: tk.Event) -> None:
        self._hovering = False
        self.configure(cursor="")
        self.redraw()

    def _on_press(self, _event: tk.Event) -> None:
        if self._state != "normal":
            return
        self._fill = mix(self._fill_rest, "#000000", 0.12)
        RoundedSurface.redraw(self)
        self.delete("label")
        self.create_text(
            self.winfo_width() / 2, self.winfo_height() / 2 + 1,
            text=self._text, font=self._font, fill=self._foreground, tags="label",
        )

    def _on_release(self, event: tk.Event) -> None:
        if self._state != "normal":
            return
        self.redraw()
        dentro = 0 <= event.x <= self.winfo_width() and 0 <= event.y <= self.winfo_height()
        if dentro and self._command is not None:
            self._command()

    # ------------------------------------------ compatibilidade com o ttk --
    def configure(self, **kwargs: Any) -> Any:  # type: ignore[override]
        redraw = False
        if "text" in kwargs:
            self._text = kwargs.pop("text")
            self._measure()
            redraw = True
        if "state" in kwargs:
            self._state = str(kwargs.pop("state"))
            self._hovering = False
            redraw = True
        if "command" in kwargs:
            self._command = kwargs.pop("command")
        result = super().configure(**kwargs) if kwargs else None
        if redraw:
            self.redraw()
        return result


    def cget(self, key: str) -> Any:
        if key == "text":
            return self._text
        if key == "state":
            return self._state
        return super().cget(key)

    def __getitem__(self, key: str) -> Any:
        return self.cget(key)

    def apply_theme(
        self, *, fill: str, hover: str, foreground: str, disabled_fg: str, parent_bg: str,
        border: str | None = None,
    ) -> None:
        if border is not None:
            self._border = border
        self._fill_rest = fill
        self._fill_hover = hover
        self._foreground = foreground
        self._disabled_fg = disabled_fg
        self._parent_bg = parent_bg
        super().configure(background=parent_bg)
        self.redraw()


class RoundedProgress(RoundedSurface):
    """Barra de progresso com trilha e preenchimento arredondados."""

    def __init__(
        self,
        master: tk.Misc,
        *,
        height: int = 10,
        track: str = "#E7EAF0",
        bar: str = "#1F7A73",
        parent_bg: str = "#FFFFFF",
        maximum: float = 100.0,
        **kwargs: Any,
    ) -> None:
        self._track = track
        self._bar = bar
        self._value = 0.0
        self._maximum = maximum
        super().__init__(
            master, radius=height // 2, fill=track, parent_bg=parent_bg,
            height=height, **kwargs,
        )

    def redraw(self) -> None:
        self._fill = self._track
        super().redraw()
        self.delete("bar")
        width = max(1, self.winfo_width())
        height = max(1, self.winfo_height())
        if width <= 1 or height <= 1:
            return
        fraction = 0.0 if self._maximum <= 0 else min(1.0, self._value / self._maximum)
        if fraction <= 0:
            return

        # Abaixo de uma bolinha o arredondamento não cabe: desenha o mínimo.
        largura = max(height, int(width * fraction))
        radius = height // 2
        if _HAS_PIL:
            scale = _SUPERSAMPLE
            image = Image.new("RGBA", (largura * scale, height * scale), (0, 0, 0, 0))
            ImageDraw.Draw(image).rounded_rectangle(
                (0, 0, largura * scale - 1, height * scale - 1),
                radius=radius * scale, fill=_hex_to_rgb(self._bar),
            )
            image = image.resize((largura, height), _LANCZOS)
            base = Image.new("RGBA", (largura, height), (*_hex_to_rgb(self._track), 255))
            base.alpha_composite(image)
            self._bar_photo = ImageTk.PhotoImage(base.convert("RGB"), master=self)
            self.create_image(0, 0, image=self._bar_photo, anchor="nw", tags="bar")
        else:  # pragma: no cover - sem Pillow
            self.create_oval(0, 0, height, height, fill=self._bar, outline=self._bar, tags="bar")
            self.create_oval(
                largura - height, 0, largura, height,
                fill=self._bar, outline=self._bar, tags="bar",
            )
            self.create_rectangle(
                radius, 0, largura - radius, height,
                fill=self._bar, outline=self._bar, tags="bar",
            )

    # ------------------------------------------ compatibilidade com o ttk --
    def configure(self, **kwargs: Any) -> Any:  # type: ignore[override]
        redraw = False
        if "value" in kwargs:
            self._value = float(kwargs.pop("value"))
            redraw = True
        if "maximum" in kwargs:
            self._maximum = float(kwargs.pop("maximum"))
            redraw = True
        result = super().configure(**kwargs) if kwargs else None
        if redraw:
            self.redraw()
        return result


    def cget(self, key: str) -> Any:
        if key == "value":
            return self._value
        if key == "maximum":
            return self._maximum
        return super().cget(key)

    def __getitem__(self, key: str) -> Any:
        return self.cget(key)

    def apply_theme(self, *, track: str, bar: str, parent_bg: str) -> None:
        self._track = track
        self._bar = bar
        self._parent_bg = parent_bg
        super().configure(background=parent_bg)
        self.redraw()


class StepBadge(RoundedSurface):
    """Selo redondo com o número do passo — o marcador visual da coluna esquerda."""

    def __init__(
        self,
        master: tk.Misc,
        *,
        number: int,
        size: int = 26,
        fill: str = "#1F7A73",
        foreground: str = "#FFFFFF",
        parent_bg: str = "#FFFFFF",
        font: Any = None,
    ) -> None:
        self._number = number
        self._foreground = foreground
        self._font = font
        super().__init__(
            master, radius=size // 2, fill=fill, parent_bg=parent_bg,
            width=size, height=size,
        )

    def redraw(self) -> None:
        super().redraw()
        self.delete("number")
        self.create_text(
            self.winfo_width() / 2,
            self.winfo_height() / 2,
            text=str(self._number),
            fill=self._foreground,
            font=self._font,
            tags="number",
        )

    def apply_theme(self, *, fill: str, foreground: str, parent_bg: str) -> None:
        self._foreground = foreground
        self.set_surface(fill=fill, parent_bg=parent_bg)


class TabButton(RoundedSurface):
    """Aba em forma de pílula. A selecionada ganha fundo de destaque."""

    def __init__(
        self,
        master: tk.Misc,
        *,
        text: str,
        command: Callable[[], None],
        font: Any = None,
        padding: tuple[int, int] = (16, 8),
        **kwargs: Any,
    ) -> None:
        self._text = text
        self._command = command
        self._font = font
        self._pad = padding
        self._selected = False
        self._hovering = False
        self._fill_on = "#E3F0EE"
        self._fill_off = "#FFFFFF"
        self._fg_on = "#1F7A73"
        self._fg_off = "#4A5163"
        # Borda opcional (chips de trabalho); None = pílula sem contorno.
        self._border_on: str | None = None
        self._border_off: str | None = None
        self._border_hover: str | None = None
        super().__init__(master, radius=999, fill=self._fill_off, **kwargs)
        self._measure()
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")
        self.bind("<Button-1>", lambda _e: self._command(), add="+")

    def _measure(self) -> None:
        if self._font is None:
            self.configure(width=110, height=32)
            return
        self.configure(
            width=self._font.measure(self._text) + 2 * self._pad[0],
            height=self._font.metrics("linespace") + 2 * self._pad[1],
        )

    def _enter(self, _event: tk.Event) -> None:
        self._hovering = True
        self.configure(cursor="hand2")
        self.redraw()

    def _leave(self, _event: tk.Event) -> None:
        self._hovering = False
        self.configure(cursor="")
        self.redraw()

    def redraw(self) -> None:
        if self._selected:
            self._fill = self._fill_on
        elif self._hovering:
            self._fill = mix(self._fill_off, self._fill_on, 0.45)
        else:
            self._fill = self._fill_off
        if self._selected:
            self._outline = self._border_on
        elif self._hovering and self._border_hover:
            self._outline = self._border_hover
        else:
            self._outline = self._border_off
        # Raio igual à metade da altura: pílula perfeita em qualquer tamanho.
        self._radius = max(1, self.winfo_height() // 2)
        super().redraw()
        self.delete("label")
        self.create_text(
            self.winfo_width() / 2,
            self.winfo_height() / 2,
            text=self._text,
            font=self._font,
            fill=self._fg_on if self._selected else self._fg_off,
            tags="label",
        )

    def set_selected(self, selected: bool) -> None:
        self._selected = selected
        self.redraw()

    def apply_theme(
        self, *, fill_on: str, fill_off: str, fg_on: str, fg_off: str, parent_bg: str,
        border_on: str | None = None, border_off: str | None = None,
        border_hover: str | None = None,
    ) -> None:
        self._border_on, self._border_off, self._border_hover = border_on, border_off, border_hover
        self._fill_on, self._fill_off = fill_on, fill_off
        self._fg_on, self._fg_off = fg_on, fg_off
        self._parent_bg = parent_bg
        RoundedSurface.configure(self, background=parent_bg)
        self.redraw()


class RoundedTabs(tk.Frame):
    """Abas em pílula — substitui o `ttk.Notebook`, que é sempre retangular.

    Reproduz a fatia da API do Notebook que o aplicativo usa: `add(frame, text)`
    e `select(frame)` / `select()`.
    """

    def __init__(
        self, master: tk.Misc, *, font: Any = None, background: str = "#FFFFFF"
    ) -> None:
        super().__init__(master, background=background, highlightthickness=0, bd=0)
        self._font = font
        self._background = background
        self._tabs: list[tuple[TabButton, tk.Widget]] = []
        self._current: tk.Widget | None = None

        self.bar = tk.Frame(self, background=background, highlightthickness=0)
        self.bar.pack(fill="x", padx=2, pady=(2, 10))
        self.container = tk.Frame(self, background=background, highlightthickness=0)
        self.container.pack(fill="both", expand=True)

    def add(self, frame: tk.Widget, text: str) -> None:
        botao = TabButton(
            self.bar,
            text=text.strip(),
            font=self._font,
            command=lambda: self._activate(frame),
            parent_bg=self._background,
        )
        botao.pack(side="left", padx=(0, 6))
        self._tabs.append((botao, frame))
        if self._current is None:
            self.select(frame)

    def _activate(self, frame: tk.Widget) -> None:
        """Clique numa aba. Existe para o callback não devolver valor."""
        self.select(frame)

    def select(self, frame: tk.Widget | None = None) -> str | None:
        """Sem argumento devolve o id da aba atual, como faz o Notebook."""
        if frame is None:
            return str(self._current) if self._current is not None else None
        for botao, alvo in self._tabs:
            selecionada = alvo is frame
            botao.set_selected(selecionada)
            if selecionada:
                alvo.pack(in_=self.container, fill="both", expand=True)
            else:
                alvo.pack_forget()
        self._current = frame
        return None

    def apply_theme(self, *, background: str, fill_on: str, fg_on: str, fg_off: str) -> None:
        self._background = background
        for widget in (self, self.bar, self.container):
            widget.configure(background=background)
        for botao, _ in self._tabs:
            botao.apply_theme(
                fill_on=fill_on,
                fill_off=background,
                fg_on=fg_on,
                fg_off=fg_off,
                parent_bg=background,
            )


class RoundedSlider(RoundedSurface):
    """Controle deslizante com trilha arredondada e botão redondo.

    Mantém `get()`, `set()` e o callback `command` do `ttk.Scale`, para poder
    substituí-lo sem mudar quem o usa — nem os testes.
    """

    def __init__(
        self,
        master: tk.Misc,
        *,
        from_: float = 0.0,
        to: float = 100.0,
        command: Callable[[str], None] | None = None,
        track: str = "#E7EAF0",
        fill_color: str = "#1F7A73",
        knob: str = "#FFFFFF",
        parent_bg: str = "#FFFFFF",
        height: int = 22,
        **kwargs: Any,
    ) -> None:
        self._from = float(from_)
        self._to = float(to)
        self._value = self._from
        self._command = command
        self._track = track
        self._fill_color = fill_color
        self._knob = knob
        self._bar_height = 6
        self._knob_radius = 8
        super().__init__(
            master, radius=0, fill=parent_bg, parent_bg=parent_bg, height=height, **kwargs
        )
        for sequence in ("<Button-1>", "<B1-Motion>"):
            self.bind(sequence, self._on_pointer, add="+")
        self.bind("<Enter>", lambda _e: self.configure(cursor="hand2"), add="+")
        self.bind("<Leave>", lambda _e: self.configure(cursor=""), add="+")

    # ------------------------------------------------------------- desenho --
    def redraw(self) -> None:
        self.delete("all")
        width, height = max(1, self.winfo_width()), max(1, self.winfo_height())
        if width <= 1:
            return

        margem = self._knob_radius
        util = max(1, width - 2 * margem)
        fracao = 0.0
        if self._to > self._from:
            fracao = (self._value - self._from) / (self._to - self._from)
        fracao = min(1.0, max(0.0, fracao))

        centro = height / 2
        topo, base = centro - self._bar_height / 2, centro + self._bar_height / 2
        raio = self._bar_height / 2

        self._pill(margem, topo, width - margem, base, raio, self._track)
        if fracao > 0:
            self._pill(margem, topo, margem + util * fracao, base, raio, self._fill_color)

        x = margem + util * fracao
        self.create_oval(
            x - self._knob_radius,
            centro - self._knob_radius,
            x + self._knob_radius,
            centro + self._knob_radius,
            fill=self._knob,
            outline=self._fill_color,
            width=2,
        )

    def _pill(self, x1: float, y1: float, x2: float, y2: float, raio: float, cor: str) -> None:
        """Retângulo de pontas redondas: dois círculos e um corpo."""
        if x2 - x1 <= 2 * raio:
            self.create_oval(x1, y1, x1 + 2 * raio, y2, fill=cor, outline=cor)
            return
        self.create_oval(x1, y1, x1 + 2 * raio, y2, fill=cor, outline=cor)
        self.create_oval(x2 - 2 * raio, y1, x2, y2, fill=cor, outline=cor)
        self.create_rectangle(x1 + raio, y1, x2 - raio, y2, fill=cor, outline=cor)

    # ------------------------------------------------------------ interação --
    def _value_from_x(self, x: float) -> float:
        margem = self._knob_radius
        util = max(1, self.winfo_width() - 2 * margem)
        fracao = min(1.0, max(0.0, (x - margem) / util))
        return self._from + fracao * (self._to - self._from)

    def _on_pointer(self, event: tk.Event) -> None:
        self.set(self._value_from_x(event.x))
        if self._command is not None:
            self._command(str(self._value))

    # ------------------------------------------ compatibilidade com o ttk --
    def get(self) -> float:
        return self._value

    def set(self, value: float) -> None:
        self._value = min(self._to, max(self._from, float(value)))
        self.redraw()

    def apply_theme(self, *, track: str, fill_color: str, knob: str, parent_bg: str) -> None:
        self._track = track
        self._fill_color = fill_color
        self._knob = knob
        self._parent_bg = parent_bg
        self._fill = parent_bg
        RoundedSurface.configure(self, background=parent_bg)
        self.redraw()


class RoundedField(RoundedSurface):
    """Moldura arredondada para campos do ttk (Entry, Combobox).

    Reimplementar um combobox — com lista suspensa, teclado e rolagem — só para
    arredondar a borda seria caro e frágil. Em vez disso, o campo do ttk fica
    sem borda dentro desta moldura, que é quem desenha o canto redondo.

    O widget hospedado é criado pelo chamador e passado em `attach`.
    """

    def __init__(
        self,
        master: tk.Misc,
        *,
        height: int = 32,
        radius: int = 10,
        padding: tuple[int, int] = (10, 4),
        fill: str = "#FFFFFF",
        outline: str | None = None,
        parent_bg: str = "#FFFFFF",
        icon: str | None = None,
        icon_color: str = "#4A5163",
        **kwargs: Any,
    ) -> None:
        self._pad = padding
        self._icon = icon
        self._icon_color = icon_color
        super().__init__(
            master, radius=radius, fill=fill, outline=outline,
            parent_bg=parent_bg, height=height, **kwargs,
        )
        self._inner: tk.Widget | None = None
        self._window: int | None = None
        self.bind("<Configure>", self._resize_inner, add="+")

    def attach(self, widget: tk.Widget) -> tk.Widget:
        """Coloca o campo dentro da moldura."""
        self._inner = widget
        self._window = self.create_window(
            self._pad[0] + self._icon_space(), self._pad[1], window=widget, anchor="nw"
        )
        return widget

    def _icon_space(self) -> int:
        return 26 if self._icon else 0

    def _resize_inner(self, event: tk.Event) -> None:
        if self._window is None:
            return
        self.itemconfigure(
            self._window,
            width=max(1, event.width - 2 * self._pad[0] - self._icon_space()),
            height=max(1, event.height - 2 * self._pad[1]),
        )

    def redraw(self) -> None:
        super().redraw()
        self.delete("icon")
        if self._icon:
            draw_icon(
                self, self._icon, self._pad[0] + 8, max(1, self.winfo_height()) / 2,
                15, self._icon_color, width=1.5,
            )

    def apply_theme(
        self, *, fill: str, outline: str | None, parent_bg: str,
        icon_color: str | None = None,
    ) -> None:
        if icon_color is not None:
            self._icon_color = icon_color
        self.set_surface(fill=fill, outline=outline, parent_bg=parent_bg)


class RoundedCheck(tk.Canvas):
    """Caixa de seleção com a caixinha arredondada.

    O indicador do `ttk.Checkbutton` é desenhado pelo tema e sai sempre
    quadrado — no `clam` ele vira um "x" dentro de um quadrado. Aqui a caixinha
    e o "v" são desenhados no Canvas, junto do texto.

    Mantém a fatia da API do ttk que o aplicativo usa: `variable`, `text` e
    `command`.
    """

    def __init__(
        self,
        master: tk.Misc,
        *,
        text: str,
        variable: tk.BooleanVar,
        command: Callable[[], None] | None = None,
        font: Any = None,
        box: int = 16,
        gap: int = 9,
        background: str = "#FFFFFF",
        fill_on: str = "#1F7A73",
        fill_off: str = "#FFFFFF",
        outline: str = "#D7DBE3",
        foreground: str = "#1B1F27",
        check: str = "#FFFFFF",
        **kwargs: Any,
    ) -> None:
        self._text = text
        self._variable = variable
        self._command = command
        self._font = font
        self._box = box
        self._gap = gap
        self._background = background
        self._fill_on = fill_on
        self._fill_off = fill_off
        self._outline = outline
        self._foreground = foreground
        self._check = check
        self._hovering = False
        self._photo: Any = None
        super().__init__(
            master,
            highlightthickness=0,
            borderwidth=0,
            background=background,
            **kwargs,
        )
        self._measure()
        self.bind("<Configure>", lambda _e: self.redraw(), add="+")
        self.bind("<Button-1>", self._toggle, add="+")
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")
        # Marcar por código repinta do mesmo jeito que o clique.
        trace_var(self, variable, lambda *_a: self.redraw())

    # ------------------------------------------------------------- desenho --
    def _measure(self) -> None:
        if self._font is None:
            self.configure(width=260, height=self._box + 6)
            return
        self.configure(
            width=self._box + self._gap + self._font.measure(self._text) + 4,
            height=max(self._box, self._font.metrics("linespace")) + 6,
        )

    def redraw(self) -> None:
        self.delete("all")
        height = max(1, self.winfo_height())
        if height <= 1:
            return
        topo = (height - self._box) / 2
        marcada = bool(self._variable.get())
        fill = self._fill_on if marcada else self._fill_off
        outline = self._fill_on if marcada else self._outline
        if self._hovering and not marcada:
            outline = mix(self._outline, self._fill_on, 0.6)

        self._draw_box(topo, fill, outline)
        if marcada:
            # Um "v" simples: duas linhas, mais leve que uma fonte de ícones.
            self.create_line(
                [
                    (self._box * 0.26, topo + self._box * 0.52),
                    (self._box * 0.44, topo + self._box * 0.70),
                    (self._box * 0.76, topo + self._box * 0.30),
                ],
                fill=self._check, width=2, capstyle="round", joinstyle="round",
            )
        self.create_text(
            self._box + self._gap,
            height / 2,
            text=self._text,
            font=self._font,
            fill=self._foreground,
            anchor="w",
        )

    def _draw_box(self, topo: float, fill: str, outline: str) -> None:
        radius = 5
        if not _HAS_PIL:  # pragma: no cover - sem Pillow
            self.create_rectangle(
                0, topo, self._box, topo + self._box,
                fill=fill, outline=outline, width=1,
            )
            return
        scale = _SUPERSAMPLE
        lado = self._box * scale
        image = Image.new("RGBA", (lado, lado), (*_hex_to_rgb(self._background), 255))
        ImageDraw.Draw(image).rounded_rectangle(
            (0, 0, lado - 1, lado - 1),
            radius=radius * scale,
            fill=_hex_to_rgb(fill),
            outline=_hex_to_rgb(outline),
            width=scale,
        )
        self._photo = ImageTk.PhotoImage(
            image.resize((self._box, self._box), _LANCZOS).convert("RGB")
        )
        self.create_image(0, topo, image=self._photo, anchor="nw")

    # ----------------------------------------------------------- interação --
    def _toggle(self, _event: tk.Event) -> None:
        self._variable.set(not self._variable.get())
        if self._command is not None:
            self._command()

    def _enter(self, _event: tk.Event) -> None:
        self._hovering = True
        self.configure(cursor="hand2")
        self.redraw()

    def _leave(self, _event: tk.Event) -> None:
        self._hovering = False
        self.configure(cursor="")
        self.redraw()

    def apply_theme(
        self, *, background: str, fill_on: str, fill_off: str, outline: str,
        foreground: str, check: str,
    ) -> None:
        self._background = background
        self._fill_on, self._fill_off = fill_on, fill_off
        self._outline, self._foreground, self._check = outline, foreground, check
        tk.Canvas.configure(self, background=background)
        self.redraw()


class RoundedScrollbar(tk.Canvas):
    """Barra de rolagem fina, com o cursor arredondado e sem setas.

    A `ttk.Scrollbar` traz setas e um cursor quadrado que o tema `clam` não
    arredonda. Esta versão implementa o protocolo do Tk (`set` como
    `yscrollcommand` e chamadas `moveto` no `command`), então entra no lugar da
    original sem mudar o `Text`.

    Quando tudo já cabe na tela o cursor some, e a barra fica invisível.
    """

    def __init__(
        self,
        master: tk.Misc,
        *,
        orient: str = "vertical",
        command: Callable[..., Any] | None = None,
        thickness: int = 10,
        thumb: str = "#C6CCD8",
        background: str = "#FFFFFF",
        **kwargs: Any,
    ) -> None:
        self._orient = orient
        self._command = command
        self._thumb_color = thumb
        self._background = background
        self._first, self._last = 0.0, 1.0
        self._hovering = False
        self._drag_offset: float | None = None
        super().__init__(
            master,
            highlightthickness=0,
            borderwidth=0,
            background=background,
            **kwargs,
        )
        # A espessura é fixa; o comprimento vem do `grid`. O outro lado precisa
        # pedir 1px: um `tk.Canvas` sem tamanho pede ~265px por padrão, e esse
        # pedido estica a linha (ou a coluna) inteira do grid — foi o que
        # abriu um vão acima e abaixo das abas de transcrição.
        if orient == "vertical":
            tk.Canvas.configure(self, width=thickness, height=1)
        else:
            tk.Canvas.configure(self, height=thickness, width=1)
        self.bind("<Configure>", lambda _e: self.redraw(), add="+")
        self.bind("<Button-1>", self._press, add="+")
        self.bind("<B1-Motion>", self._drag, add="+")
        self.bind("<ButtonRelease-1>", self._release, add="+")
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")

    # ------------------------------------------------ protocolo do scroll --
    def set(self, first: float | str, last: float | str) -> None:
        self._first, self._last = float(first), float(last)
        self.redraw()

    def get(self) -> tuple[float, float]:
        return self._first, self._last

    # ------------------------------------------------------------- desenho --
    def _extent(self) -> int:
        return max(1, self.winfo_height() if self._orient == "vertical" else self.winfo_width())

    def redraw(self) -> None:
        self.delete("all")
        comprimento = self._extent()
        if comprimento <= 1 or self._last - self._first >= 1.0:
            return

        espessura = max(
            1, self.winfo_width() if self._orient == "vertical" else self.winfo_height()
        )
        margem = 2.0
        raio = max(1.0, (espessura - 2 * margem) / 2)
        inicio = self._first * comprimento
        fim = max(inicio + 2 * raio + 1, self._last * comprimento)
        cor = mix(self._thumb_color, self._background, 0.0 if self._hovering else 0.35)

        if self._orient == "vertical":
            self._pill(margem, inicio, espessura - margem, fim, raio)
        else:
            self._pill(inicio, margem, fim, espessura - margem, raio)
        self.itemconfigure("thumb", fill=cor, outline=cor)

    def _pill(self, x1: float, y1: float, x2: float, y2: float, raio: float) -> None:
        """Retângulo de pontas redondas, no sentido da barra."""
        if self._orient == "vertical":
            self.create_oval(x1, y1, x2, y1 + 2 * raio, tags="thumb")
            self.create_oval(x1, y2 - 2 * raio, x2, y2, tags="thumb")
            self.create_rectangle(x1, y1 + raio, x2, y2 - raio, tags="thumb")
        else:
            self.create_oval(x1, y1, x1 + 2 * raio, y2, tags="thumb")
            self.create_oval(x2 - 2 * raio, y1, x2, y2, tags="thumb")
            self.create_rectangle(x1 + raio, y1, x2 - raio, y2, tags="thumb")

    # ----------------------------------------------------------- interação --
    def _position(self, event: tk.Event) -> float:
        return float(event.y if self._orient == "vertical" else event.x)

    def _moveto(self, fracao: float) -> None:
        if self._command is None:
            return
        janela = self._last - self._first
        limite = max(0.0, 1.0 - janela)
        self._command("moveto", min(limite, max(0.0, fracao)))

    def _press(self, event: tk.Event) -> None:
        posicao = self._position(event) / self._extent()
        if self._first <= posicao <= self._last:
            # Clique sobre o cursor: arrasta mantendo o ponto onde pegou.
            self._drag_offset = posicao - self._first
            return
        # Clique na trilha: leva o centro do cursor até ali.
        self._drag_offset = (self._last - self._first) / 2
        self._moveto(posicao - self._drag_offset)

    def _drag(self, event: tk.Event) -> None:
        if self._drag_offset is None:
            return
        self._moveto(self._position(event) / self._extent() - self._drag_offset)

    def _release(self, _event: tk.Event) -> None:
        self._drag_offset = None

    def _enter(self, _event: tk.Event) -> None:
        self._hovering = True
        self.redraw()

    def _leave(self, _event: tk.Event) -> None:
        self._hovering = False
        self.redraw()

    def apply_theme(self, *, thumb: str, background: str) -> None:
        self._thumb_color = thumb
        self._background = background
        tk.Canvas.configure(self, background=background)
        self.redraw()


# --------------------------------------------------------------------------- #
# Ícones
# --------------------------------------------------------------------------- #
def _icon_image(canvas: tk.Canvas, name: str, px: int, color: str) -> Any:
    """O PNG do ícone pintado em `color`, guardado na janela raiz.

    A imagem precisa de uma referência viva, senão o Tk a apaga; e vale só
    para o interpretador que a criou, por isso o cache mora na raiz e não no
    módulo.
    """
    caminho = ICON_DIR / f"{name}.png"
    if not caminho.is_file():
        return None
    raiz: Any = canvas
    while raiz.master is not None:
        raiz = raiz.master
    cache = raiz.__dict__.get("_lauda_icon_cache")
    if cache is None:
        cache = raiz.__dict__["_lauda_icon_cache"] = {}

        # Solta as imagens ao fechar a janela, na thread do Tk. Deixadas para o
        # coletor de lixo, podem ser apagadas noutra thread e o Tcl aborta.
        def _soltar(event: tk.Event, raiz: tk.Misc = raiz) -> None:
            if event.widget is raiz:
                cache.clear()

        raiz.bind("<Destroy>", _soltar, add="+")
    chave = (name, px, color)
    if chave not in cache:
        imagem = tinted_icon(str(caminho), px, color, master=raiz)
        if imagem is None:  # pragma: no cover - sem Pillow
            return None
        cache[chave] = imagem
    return cache[chave]


def draw_icon(
    canvas: tk.Canvas,
    name: str,
    cx: float,
    cy: float,
    size: float,
    color: str,
    *,
    width: float = 1.8,
    tags: str = "icon",
) -> None:
    """Desenha um ícone de traço centrado em (cx, cy), dentro de um quadrado `size`.

    São desenhados à mão, com linhas e arcos, em vez de virem de uma fonte de
    ícones ou de arquivos PNG: assim acompanham a cor do tema sem precisar de
    duas cópias de cada imagem, e não entra nenhum arquivo novo no pacote.
    """
    imagem = _icon_image(canvas, name, round(size * _ICON_SCALE), color)
    if imagem is not None:
        canvas.create_image(cx, cy, image=imagem, tags=tags)
        return

    # Sem Pillow ou sem o PNG: o desenho de linha de antes.
    r = size / 2
    left, top, right, bottom = cx - r, cy - r, cx + r, cy + r

    def line(*points: tuple[float, float], **kwargs: Any) -> None:
        kwargs.setdefault("width", width)
        canvas.create_line(
            list(points), fill=color, capstyle="round",
            joinstyle="round", tags=tags, **kwargs,
        )

    def oval(x1: float, y1: float, x2: float, y2: float, **kwargs: Any) -> None:
        canvas.create_oval(
            x1, y1, x2, y2, outline=color, width=width, tags=tags, **kwargs
        )

    if name == "plus":
        line((cx, top), (cx, bottom))
        line((left, cy), (right, cy))

    elif name == "doc":
        dobra = size * 0.34
        line(
            (left + r * 0.15, top), (right - r * 0.15 - dobra, top),
            (right - r * 0.15, top + dobra), (right - r * 0.15, bottom),
            (left + r * 0.15, bottom), (left + r * 0.15, top),
        )
        line((right - r * 0.15 - dobra, top), (right - r * 0.15 - dobra, top + dobra),
             (right - r * 0.15, top + dobra))

    elif name == "transcript":  # folha com linhas de texto
        dobra = size * 0.3
        x1, x2 = left + r * 0.15, right - r * 0.15
        line((x1, top), (x2 - dobra, top), (x2, top + dobra), (x2, bottom),
             (x1, bottom), (x1, top))
        line((x2 - dobra, top), (x2 - dobra, top + dobra), (x2, top + dobra))
        for fracao in (0.42, 0.58, 0.74):
            y = top + size * fracao
            line((x1 + r * 0.25, y), (x2 - r * 0.25, y))
        line((x1 + r * 0.25, top + size * 0.26), (cx, top + size * 0.26))

    elif name == "folder":  # aba à direita, como na referência
        aba = size * 0.22
        line(
            (left, bottom - size * 0.05), (left, top + aba * 1.5),
            (right - size * 0.5, top + aba * 1.5), (right - size * 0.38, top + aba * 0.6),
            (right, top + aba * 0.6), (right, bottom - size * 0.05),
            (left, bottom - size * 0.05),
        )

    elif name == "chart":  # eixos em L e três barras crescentes
        line((left, top), (left, bottom), (right, bottom))
        base = bottom - size * 0.14
        for indice, altura in enumerate((0.3, 0.5, 0.7)):
            x = left + size * (0.32 + indice * 0.26)
            line((x, base), (x, base - size * altura), width=width * 1.6)

    elif name == "gear":
        # Silhueta fechada com oito dentes. Raios soltos em volta de um círculo
        # viram um sol, não uma engrenagem.
        dentes, raio_interno = 8, r * 0.76
        pontos: list[tuple[float, float]] = []
        for indice in range(dentes):
            base = 2 * math.pi * indice / dentes
            for angulo, raio in (
                (base - 0.24, raio_interno), (base - 0.13, r),
                (base + 0.13, r), (base + 0.24, raio_interno),
            ):
                pontos.append((cx + math.cos(angulo) * raio, cy + math.sin(angulo) * raio))
        canvas.create_polygon(
            pontos, fill="", outline=color, width=width, joinstyle="round", tags=tags
        )
        oval(cx - r * 0.34, cy - r * 0.34, cx + r * 0.34, cy + r * 0.34)

    elif name == "globe":  # contorno, meridianos e três paralelos
        oval(left, top, right, bottom)
        line((left, cy), (right, cy))
        for dy in (-r * 0.5, r * 0.5):
            line((cx - r * 0.8, cy + dy), (cx + r * 0.8, cy + dy))
        line((cx, top), (cx, bottom))
        canvas.create_arc(
            cx - r * 0.5, top, cx + r * 0.5, bottom, start=90, extent=180,
            style="arc", outline=color, width=width, tags=tags,
        )
        canvas.create_arc(
            cx - r * 0.5, top, cx + r * 0.5, bottom, start=270, extent=180,
            style="arc", outline=color, width=width, tags=tags,
        )

    elif name == "sliders":  # trilhos com botões vazados
        botao = r * 0.24
        for indice, fracao in enumerate((0.35, 0.65)):
            y = top + size * (0.3 + indice * 0.4)
            x = left + size * fracao
            line((left, y), (x - botao, y))
            line((x + botao, y), (right, y))
            oval(x - botao, y - botao, x + botao, y + botao)

    elif name == "play":
        canvas.create_polygon(
            [(left + size * 0.22, top), (right, cy), (left + size * 0.22, bottom)],
            fill=color, outline=color, tags=tags,
        )

    elif name == "check":
        line((left + size * 0.12, cy), (cx - size * 0.04, bottom - size * 0.16),
             (right - size * 0.1, top + size * 0.18))

    elif name == "close":
        line((left, top), (right, bottom))
        line((right, top), (left, bottom))

    elif name == "film":  # claquete: corpo + barra com listras inclinadas
        barra_topo, barra_base = top + size * 0.12, top + size * 0.36
        line((left, barra_base), (left, bottom - size * 0.04),
             (right, bottom - size * 0.04), (right, barra_base), (left, barra_base))
        line((left, barra_base), (left, barra_topo), (right, barra_topo), (right, barra_base))
        for indice in range(3):
            x = left + size * (0.16 + indice * 0.28)
            line((x, barra_base), (x + size * 0.14, barra_topo))

    elif name == "help":
        oval(left, top, right, bottom)
        # Desenhado, não texto: no Linux deste PC o Tk só tem fonte bitmap.
        gancho = r * 0.3
        canvas.create_arc(
            cx - gancho, cy - r * 0.28 - gancho, cx + gancho, cy - r * 0.28 + gancho,
            start=180, extent=-250, style="arc", outline=color, width=width, tags=tags,
        )
        line((cx + gancho * 0.34, cy), (cx, cy + r * 0.12), (cx, cy + r * 0.24))
        ponto = max(1.2, width * 0.75)
        canvas.create_oval(
            cx - ponto, cy + r * 0.5 - ponto, cx + ponto, cy + r * 0.5 + ponto,
            fill=color, outline=color, tags=tags,
        )

    elif name == "cloud":
        # Contorno único e fechado: arcos sobrepostos deixariam riscos por dentro.
        contorno = [
            (-0.46, 0.26), (-0.46, 0.08), (-0.38, -0.04), (-0.24, -0.08),
            (-0.18, -0.24), (0.00, -0.30), (0.18, -0.22), (0.26, -0.06),
            (0.40, 0.00), (0.46, 0.14), (0.42, 0.26),
        ]
        canvas.create_polygon(
            [(cx + px * size, cy + py * size) for px, py in contorno],
            smooth=True, splinesteps=24, fill="", outline=color, width=width,
            dash=(5, 4), tags=tags,
        )

    else:  # pragma: no cover - nome desconhecido vira um ponto discreto
        canvas.create_oval(
            cx - 2, cy - 2, cx + 2, cy + 2, fill=color, outline=color, tags=tags
        )


# --------------------------------------------------------------------------- #
# Navegação lateral
# --------------------------------------------------------------------------- #
class NavItem(RoundedSurface):
    """Item da barra lateral: ícone em cima, rótulo embaixo."""

    def __init__(
        self,
        master: tk.Misc,
        *,
        text: str,
        icon: str,
        command: Callable[[], None],
        font: Any = None,
        width: int = 132,
        height: int = 74,
        parent_bg: str = "#F4F6FA",
        **kwargs: Any,
    ) -> None:
        self._text = text
        self._icon = icon
        self._command = command
        self._font = font
        self._selected = False
        self._hovering = False
        self._fill_on = "#FFFFFF"
        self._fg_on = "#1F7A73"
        self._fg_off = "#4A5163"
        super().__init__(
            master, radius=12, fill=parent_bg, parent_bg=parent_bg,
            width=width, height=height, **kwargs,
        )
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")
        self.bind("<Button-1>", lambda _e: self._command(), add="+")

    def _enter(self, _event: tk.Event) -> None:
        self._hovering = True
        self.configure(cursor="hand2")
        self.redraw()

    def _leave(self, _event: tk.Event) -> None:
        self._hovering = False
        self.configure(cursor="")
        self.redraw()

    def redraw(self) -> None:
        if self._selected:
            self._fill = self._fill_on
            self._outline = self._fg_on
        elif self._hovering:
            self._fill = mix(self._parent_bg, self._fill_on, 0.5)
            self._outline = None
        else:
            self._fill = self._parent_bg
            self._outline = None
        if self._selected or self._hovering:
            super().redraw()
        else:
            # Parado, o item é da cor do menu: desenhar a superfície só deixava
            # o anel claro dos cantos arredondados (as marcas na borda).
            self.delete("surface")

        self.delete("icon")
        self.delete("label")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        cor = self._fg_on if self._selected else self._fg_off
        draw_icon(self, self._icon, largura / 2, altura * 0.36, 20, cor)
        self.create_text(
            largura / 2, altura * 0.75, text=self._text, font=self._font,
            fill=cor, tags="label",
        )

    def set_selected(self, selected: bool) -> None:
        self._selected = selected
        self.redraw()

    def apply_theme(
        self, *, fill_on: str, fg_on: str, fg_off: str, parent_bg: str
    ) -> None:
        self._fill_on, self._fg_on, self._fg_off = fill_on, fg_on, fg_off
        self._parent_bg = parent_bg
        RoundedSurface.configure(self, background=parent_bg)
        self.redraw()


class SideNav(tk.Frame):
    """Barra lateral de navegação. Troca páginas como o `RoundedTabs` troca abas.

    Mantém a mesma API do `RoundedTabs` (`add` e `select`) para que a janela não
    precise saber qual dos dois está em uso.
    """

    def __init__(
        self,
        master: tk.Misc,
        *,
        font: Any = None,
        background: str = "#EDF0F5",
        width: int = 152,
    ) -> None:
        super().__init__(master, background=background, highlightthickness=0, bd=0,
                         width=width)
        self.pack_propagate(False)
        self._font = font
        self._background = background
        self._items: list[tuple[NavItem, tk.Widget]] = []
        self._current: tk.Widget | None = None
        #: Chamado com a página que acabou de aparecer.
        self.on_change: Callable[[tk.Widget], None] | None = None

        self.top = tk.Frame(self, background=background, highlightthickness=0)
        self.top.pack(side="top", fill="x", padx=10, pady=(12, 0))
        self.bottom = tk.Frame(self, background=background, highlightthickness=0)
        self.bottom.pack(side="bottom", fill="x", padx=10, pady=(0, 14))

    def _activate(self, frame: tk.Widget) -> None:
        """Clique num item. Existe para o callback não devolver valor."""
        self.select(frame)

    def add(self, frame: tk.Widget, text: str, icon: str = "doc") -> None:
        item = NavItem(
            self.top, text=text, icon=icon, font=self._font,
            command=lambda: self._activate(frame), parent_bg=self._background,
        )
        item.pack(fill="x", pady=(0, 4))
        self._items.append((item, frame))
        if self._current is None:
            self.select(frame)

    def select(self, frame: tk.Widget | None = None) -> str | None:
        """Sem argumento devolve o id da página atual."""
        if frame is None:
            return str(self._current) if self._current is not None else None
        for item, alvo in self._items:
            selecionado = alvo is frame
            item.set_selected(selecionado)
            if selecionado:
                alvo.pack(fill="both", expand=True)
            else:
                alvo.pack_forget()
        anterior, self._current = self._current, frame
        # Quem abre uma página espera vê-la atualizada. Sem este aviso, a
        # página só se atualizaria ao ser construída.
        if self.on_change is not None and anterior is not frame:
            self.on_change(frame)
        return None

    def apply_theme(
        self, *, background: str, fill_on: str, fg_on: str, fg_off: str
    ) -> None:
        self._background = background
        for widget in (self, self.top, self.bottom):
            widget.configure(background=background)
        for item, _ in self._items:
            item.apply_theme(
                fill_on=fill_on, fg_on=fg_on, fg_off=fg_off, parent_bg=background
            )


# --------------------------------------------------------------------------- #
# Controles
# --------------------------------------------------------------------------- #
class ToggleSwitch(tk.Canvas):
    """Linha inteira clicável com chave compacta à direita.

    O clique em qualquer ponto da linha (texto, vazio ou chave) alterna a
    variável; `Tab` foca e `Espaço`/`Enter` alternam. Parada, a linha some no
    painel; ligada, ganha fundo `surface` e borda `line`; com o mouse em cima,
    um véu do acento. Fundo e chave saem do Pillow (supersampling 4×), sem
    serrilhado. Aceita `variable`, `text` e `command`, como o `ttk.Checkbutton`.
    """

    PAD = (12, 8)
    RADIUS = 11
    TRACK = (36, 20)
    THUMB = 14
    THUMB_MARGIN = 3

    def __init__(
        self,
        master: tk.Misc,
        *,
        text: str,
        variable: tk.BooleanVar,
        command: Callable[[], None] | None = None,
        font: Any = None,
        height: int | None = None,
        background: str = "#FFFFFF",
        on_color: str = "#1F7A73",
        off_color: str = "#BFC7D4",
        knob: str = "#FFFFFF",
        foreground: str = "#12151C",
        row_on: str = "#F7F9FC",
        row_border: str = "#D9DEE7",
        row_hover: str | None = None,
        pad: tuple[int, int] | None = None,
        **kwargs: Any,
    ) -> None:
        if pad is not None:
            self.PAD = pad
        self._text = text
        self._variable = variable
        self._command = command
        self._font = font
        self._background = background
        self._on_color = on_color
        self._off_color = off_color
        self._knob = knob
        self._foreground = foreground
        self._row_on = row_on
        self._row_border = row_border
        self._row_hover = row_hover or mix(background, on_color, 0.06)
        self._hovering = False
        self._focused = False
        self._photo: Any = None
        if height is None:
            linha = font.metrics("linespace") if font is not None else 16
            height = max(self.TRACK[1], linha) + 2 * self.PAD[1]
        super().__init__(
            master, highlightthickness=0, borderwidth=0, background=background,
            height=height, takefocus=1, **kwargs,
        )
        self.bind("<Configure>", lambda _e: self.redraw(), add="+")
        self.bind("<Button-1>", self._toggle, add="+")
        self.bind("<space>", self._toggle, add="+")
        self.bind("<Return>", self._toggle, add="+")
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")
        self.bind("<FocusIn>", lambda _e: self._set_focus(True), add="+")
        self.bind("<FocusOut>", lambda _e: self._set_focus(False), add="+")
        trace_var(self, variable, lambda *_a: self.redraw())

    def _row_colors(self) -> tuple[str, str | None]:
        """(fundo, borda) da linha no estado atual."""
        ligado = bool(self._variable.get())
        fundo = self._row_on if ligado else self._background
        borda = self._row_border if ligado else None
        if self._hovering:
            fundo = self._row_hover
        if self._focused:
            borda = self._on_color
        return fundo, borda

    def redraw(self) -> None:
        self.delete("all")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if largura <= 1 or altura <= 1:
            return
        ligado = bool(self._variable.get())
        fundo, borda = self._row_colors()
        trilho = self._on_color if ligado else self._off_color
        tw, th = self.TRACK
        tx = largura - self.PAD[0] - tw
        ty = (altura - th) / 2
        px = tx + (tw - self.THUMB - self.THUMB_MARGIN if ligado else self.THUMB_MARGIN)
        py = ty + self.THUMB_MARGIN

        if _HAS_PIL:
            k = _SUPERSAMPLE
            camada = Image.new("RGBA", (largura * k, altura * k), (0, 0, 0, 0))
            d = ImageDraw.Draw(camada)
            d.rounded_rectangle(
                (0, 0, largura * k - 1, altura * k - 1), radius=self.RADIUS * k,
                fill=_hex_to_rgb(fundo),
                outline=_hex_to_rgb(borda) if borda else None, width=k if borda else 0,
            )
            d.rounded_rectangle(
                (tx * k, ty * k, (tx + tw) * k - 1, (ty + th) * k - 1),
                radius=th * k // 2, fill=_hex_to_rgb(trilho),
            )
            d.ellipse(
                (px * k, py * k, (px + self.THUMB) * k - 1, (py + self.THUMB) * k - 1),
                fill=_hex_to_rgb(self._knob),
            )
            camada = camada.resize((largura, altura), _LANCZOS)
            base = Image.new("RGBA", (largura, altura), (*_hex_to_rgb(self._background), 255))
            base.alpha_composite(camada)
            self._photo = ImageTk.PhotoImage(base.convert("RGB"), master=self)
            self.create_image(0, 0, image=self._photo, anchor="nw")
        else:  # pragma: no cover - sem Pillow
            self.create_rectangle(0, 0, largura, altura, fill=fundo, outline=borda or fundo)
            self.create_oval(tx, ty, tx + tw, ty + th, fill=trilho, outline=trilho)
            self.create_oval(px, py, px + self.THUMB, py + self.THUMB,
                             fill=self._knob, outline=self._knob)

        self.create_text(
            self.PAD[0], altura / 2, text=self._text, font=self._font,
            fill=self._foreground, anchor="w",
        )

    def _toggle(self, _event: tk.Event | None) -> str:
        self._variable.set(not self._variable.get())
        if self._command is not None:
            self._command()
        return "break"

    def _set_focus(self, focado: bool) -> None:
        self._focused = focado
        self.redraw()

    def _enter(self, _event: tk.Event | None) -> None:
        self._hovering = True
        self.configure(cursor="hand2")
        self.redraw()

    def _leave(self, _event: tk.Event | None) -> None:
        self._hovering = False
        self.configure(cursor="")
        self.redraw()

    def apply_theme(
        self, *, background: str, on_color: str, off_color: str, knob: str,
        foreground: str, row_on: str | None = None, row_border: str | None = None,
        row_hover: str | None = None,
    ) -> None:
        self._background = background
        self._on_color, self._off_color = on_color, off_color
        self._knob, self._foreground = knob, foreground
        if row_on is not None:
            self._row_on = row_on
        if row_border is not None:
            self._row_border = row_border
        self._row_hover = row_hover or mix(background, on_color, 0.06)
        tk.Canvas.configure(self, background=background)
        self.redraw()


class FormatChip(RoundedSurface):
    """Pílula de formato (".srt", ".vtt") que liga e desliga uma variável.

    Ligado: véu do acento, borda e texto no acento e o "v" à esquerda.
    Desligado: fundo `surface`, borda `line`, texto `ink_soft` e o lugar do "v"
    vazio (a largura não muda ao alternar). Mouse em cima: borda a meio caminho
    do acento. `Tab` foca, `Espaço`/`Enter` alternam.
    """

    HEIGHT = 30
    PAD_X = 12
    ICON = 14
    GAP = 6

    def __init__(
        self, master: tk.Misc, *, text: str, variable: tk.BooleanVar,
        font: Any = None, command: Callable[[], None] | None = None,
        **kwargs: Any,
    ) -> None:
        self._text = text
        self._variable = variable
        self._font = font
        self._command = command
        self._hovering = False
        self._focused = False
        self._fg = "#4A5163"
        self._colors = {
            "fill_off": "#F7F9FC", "fill_on": "#E3F0EE", "border_off": "#D9DEE7",
            "border_on": "#1F7A73", "border_hover": "#7BABAD",
            "fg_off": "#4A5163", "fg_on": "#1F7A73",
        }
        texto = font.measure(text) if font is not None else 8 * len(text)
        largura = 2 * self.PAD_X + self.ICON + self.GAP + texto
        super().__init__(
            master, radius=self.HEIGHT // 2, width=largura, height=self.HEIGHT,
            takefocus=1, **kwargs,
        )
        for evento in ("<Button-1>", "<space>", "<Return>"):
            self.bind(evento, self._toggle, add="+")
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")
        self.bind("<FocusIn>", lambda _e: self._set_focus(True), add="+")
        self.bind("<FocusOut>", lambda _e: self._set_focus(False), add="+")
        trace_var(self, variable, lambda *_a: self._restyle())
        self._restyle()

    def _restyle(self) -> None:
        c = self._colors
        ligado = bool(self._variable.get())
        self._fill = c["fill_on"] if ligado else c["fill_off"]
        self._fg = c["fg_on"] if ligado else c["fg_off"]
        borda = c["border_on"] if ligado else c["border_off"]
        if self._hovering or self._focused:
            borda = c["border_hover"]
        self._outline = borda
        self.redraw()

    def redraw(self) -> None:
        super().redraw()
        self.delete("conteudo")
        altura = max(1, self.winfo_height())
        if altura <= 1:
            return
        meio = altura / 2
        if self._variable.get():
            # O desenho do "v" ocupa 19 dos 24 px do SVG: compensa a margem.
            draw_icon(self, "check", self.PAD_X + self.ICON / 2, meio, self.ICON * 19 / 24,
                      self._fg, tags="conteudo")
        self.create_text(
            self.PAD_X + self.ICON + self.GAP, meio, text=self._text, font=self._font,
            fill=self._fg, anchor="w", tags="conteudo",
        )

    def _toggle(self, _event: tk.Event | None) -> str:
        self._variable.set(not self._variable.get())
        if self._command is not None:
            self._command()
        return "break"

    def _set_focus(self, focado: bool) -> None:
        self._focused = focado
        self._restyle()

    def _enter(self, _event: tk.Event | None) -> None:
        self._hovering = True
        self.configure(cursor="hand2")
        self._restyle()

    def _leave(self, _event: tk.Event | None) -> None:
        self._hovering = False
        self.configure(cursor="")
        self._restyle()

    def apply_theme(
        self, *, fill_off: str, fill_on: str, border_off: str, border_on: str,
        border_hover: str, fg_off: str, fg_on: str, parent_bg: str,
    ) -> None:
        self._colors = {
            "fill_off": fill_off, "fill_on": fill_on, "border_off": border_off,
            "border_on": border_on, "border_hover": border_hover,
            "fg_off": fg_off, "fg_on": fg_on,
        }
        self._parent_bg = parent_bg
        tk.Canvas.configure(self, background=parent_bg)
        self._restyle()


class SegmentedPill(tk.Canvas):
    """Seletor segmentado em pílula: N opções iguais, uma ativa.

    `variable` guarda `values[i]` da opção ativa (assim preferências salvas com
    os rótulos antigos continuam valendo). Clique escolhe; `Tab` foca e as
    setas andam. Desligado (`set_enabled(False)`), as cores puxam para `muted`
    e o clique não troca nada. Desenhado com Pillow (supersampling 4×).
    """

    PAD = 4
    GAP = 4

    def __init__(
        self, master: tk.Misc, *, options: list[str], values: list[str],
        variable: tk.StringVar, font: Any = None, height: int = 36,
        parent_bg: str = "#FFFFFF", item_padx: int | None = None, **kwargs: Any,
    ) -> None:
        self._labels = list(options)
        #: Com `item_padx`, cada opção tem a largura do rótulo + essa folga dos
        #: dois lados (e o seletor, a soma delas); sem ele, opções iguais.
        self._item_padx = item_padx
        self._values = list(values)
        self._variable = variable
        self._font = font
        self._parent_bg = parent_bg
        self._hover: int | None = None
        self._enabled = True
        self._focused = False
        self._photo: Any = None
        self._colors = {
            "track": "#F7F9FC", "border": "#D9DEE7", "active": "#1F7A73",
            "active_fg": "#FFFFFF", "fg": "#4A5163", "fg_hover": "#12151C",
            "hover": "#FBFCFE", "muted": "#BFC7D4",
        }
        super().__init__(
            master, highlightthickness=0, borderwidth=0, background=parent_bg,
            height=height, takefocus=1, **kwargs,
        )
        self.bind("<Configure>", lambda _e: self.redraw(), add="+")
        self.bind("<Button-1>", lambda e: self._click_index(self._index_at(e.x)), add="+")
        self.bind("<Motion>", self._motion, add="+")
        self.bind("<Leave>", self._leave, add="+")
        self.bind("<Key-Left>", lambda _e: self._step(-1), add="+")
        self.bind("<Key-Right>", lambda _e: self._step(1), add="+")
        self.bind("<FocusIn>", lambda _e: self._set_focus(True), add="+")
        self.bind("<FocusOut>", lambda _e: self._set_focus(False), add="+")
        trace_var(self, variable, lambda *_a: self.redraw())
        if item_padx is not None and "width" not in kwargs:
            self.configure(width=round(self.natural_width()))

    def _label_widths(self) -> list[float]:
        medir = (self._font.measure if self._font is not None
                 else lambda texto: 7 * len(texto))
        return [medir(texto) + 2 * (self._item_padx or 0) for texto in self._labels]

    def natural_width(self) -> float:
        """Largura para caber os rótulos (só faz sentido com `item_padx`)."""
        return sum(self._label_widths()) + 2 * self.PAD + (len(self._labels) - 1) * self.GAP

    @property
    def labels(self) -> list[str]:
        return list(self._labels)

    @property
    def index(self) -> int:  # type: ignore[override]  # índice da opção, não de item Canvas
        valor = self._variable.get()
        return self._values.index(valor) if valor in self._values else 0

    @property
    def enabled(self) -> bool:
        return self._enabled

    def select(self, index: int) -> None:
        self._variable.set(self._values[max(0, min(len(self._values) - 1, index))])

    def set_enabled(self, enabled: bool) -> None:
        self._enabled = enabled
        self.configure(takefocus=1 if enabled else 0, cursor="hand2" if enabled else "")
        self.redraw()

    def _click_index(self, index: int | None) -> None:
        if self._enabled and index is not None:
            self.select(index)

    def _step(self, delta: int) -> str:
        self._click_index(self.index + delta)
        return "break"

    def _segments(self) -> list[tuple[float, float, float, float]]:
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if self._item_padx is not None:
            segmentos: list[tuple[float, float, float, float]] = []
            x = float(self.PAD)
            for w in self._label_widths():
                segmentos.append((x, self.PAD, x + w, altura - self.PAD))
                x += w + self.GAP
            return segmentos
        n = len(self._labels)
        w = (largura - 2 * self.PAD - (n - 1) * self.GAP) / n
        return [
            (self.PAD + i * (w + self.GAP), self.PAD,
             self.PAD + i * (w + self.GAP) + w, altura - self.PAD)
            for i in range(n)
        ]

    def _index_at(self, x: float) -> int | None:
        for i, (x1, _y1, x2, _y2) in enumerate(self._segments()):
            if x1 - self.GAP / 2 <= x <= x2 + self.GAP / 2:
                return i
        return None

    def _motion(self, event: tk.Event) -> None:
        novo = self._index_at(event.x) if self._enabled else None
        if novo != self._hover:
            self._hover = novo
            self.redraw()

    def _leave(self, _event: tk.Event | None) -> None:
        self._hover = None
        self.redraw()

    def _set_focus(self, focado: bool) -> None:
        self._focused = focado
        self.redraw()

    def redraw(self) -> None:
        self.delete("all")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if largura <= 1 or altura <= 1:
            return
        c = dict(self._colors)
        if not self._enabled:
            for chave in ("active", "fg", "border"):
                c[chave] = mix(c[chave], c["muted"], 0.6)
            c["active_fg"] = mix(c["active_fg"], c["muted"], 0.4)
        borda = c["active"] if self._focused and self._enabled else c["border"]
        atual = self.index
        segmentos = self._segments()
        if _HAS_PIL:
            k = _SUPERSAMPLE
            camada = Image.new("RGBA", (largura * k, altura * k), (0, 0, 0, 0))
            d = ImageDraw.Draw(camada)
            d.rounded_rectangle(
                (0, 0, largura * k - 1, altura * k - 1), radius=altura * k // 2,
                fill=_hex_to_rgb(c["track"]), outline=_hex_to_rgb(borda), width=k,
            )
            for i, (x1, y1, x2, y2) in enumerate(segmentos):
                cor = c["active"] if i == atual else c["hover"] if i == self._hover else None
                if cor:
                    d.rounded_rectangle(
                        (x1 * k, y1 * k, x2 * k - 1, y2 * k - 1),
                        radius=int((y2 - y1) * k // 2), fill=_hex_to_rgb(cor),
                    )
            camada = camada.resize((largura, altura), _LANCZOS)
            base = Image.new("RGBA", (largura, altura), (*_hex_to_rgb(self._parent_bg), 255))
            base.alpha_composite(camada)
            self._photo = ImageTk.PhotoImage(base.convert("RGB"), master=self)
            self.create_image(0, 0, image=self._photo, anchor="nw")
        else:  # pragma: no cover - sem Pillow
            self.create_rectangle(0, 0, largura, altura, fill=c["track"], outline=borda)
            x1, y1, x2, y2 = segmentos[atual]
            self.create_rectangle(x1, y1, x2, y2, fill=c["active"], outline=c["active"])
        for i, (x1, y1, x2, y2) in enumerate(segmentos):
            cor = (c["active_fg"] if i == atual
                   else c["fg_hover"] if i == self._hover else c["fg"])
            self.create_text((x1 + x2) / 2, (y1 + y2) / 2, text=self._labels[i],
                             font=self._font, fill=cor)

    def apply_theme(
        self, *, track: str, border: str, active: str, active_fg: str, fg: str,
        fg_hover: str, hover: str, muted: str, parent_bg: str,
    ) -> None:
        self._colors = {
            "track": track, "border": border, "active": active, "active_fg": active_fg,
            "fg": fg, "fg_hover": fg_hover, "hover": hover, "muted": muted,
        }
        self._parent_bg = parent_bg
        tk.Canvas.configure(self, background=parent_bg)
        self.redraw()


class OptionCard(RoundedSurface):
    """Subcartão arredondado cuja altura acompanha o conteúdo de `card.body`.

    Serve para blocos que recolhem e expandem (ex.: o do Ollama): ao esconder ou
    mostrar algo dentro do corpo, o cartão encolhe ou cresce junto.
    """

    def __init__(
        self, master: tk.Misc, *, padding: tuple[int, int] = (14, 12), radius: int = 12,
        **kwargs: Any,
    ) -> None:
        super().__init__(master, radius=radius, height=2 * padding[1] + 1, **kwargs)
        self._pad = padding
        self.body = tk.Frame(self, background=self._fill, highlightthickness=0, bd=0)
        self._window = self.create_window(padding[0], padding[1], window=self.body,
                                          anchor="nw", tags="body")
        self.bind("<Configure>", self._fit_width, add="+")
        self.body.bind("<Configure>", self._fit_height, add="+")

    def _fit_width(self, event: tk.Event) -> None:
        self.itemconfigure(self._window, width=max(1, event.width - 2 * self._pad[0]))

    def _fit_height(self, _event: tk.Event | None = None) -> None:
        alto = self.body.winfo_reqheight() + 2 * self._pad[1]
        if int(self.cget("height")) != alto:
            self.configure(height=alto)

    def apply_theme(self, *, fill: str, outline: str | None, parent_bg: str) -> None:
        self.set_surface(fill=fill, outline=outline, parent_bg=parent_bg)
        self.body.configure(background=fill)


class PresetCard(OptionCard):
    """Cartão de opção clicável: título + uma linha. O escolhido ganha borda."""

    def __init__(
        self, master: tk.Misc, *, title: str, tagline: str, command: Callable[[], None],
        title_font: Any = None, font: Any = None, tagline_gap: int = 2, **kwargs: Any,
    ) -> None:
        super().__init__(master, padding=(12, 10), **kwargs)
        self.title, self.tagline = title, tagline
        self._command = command
        self._selected = False
        self._hovering = False
        self._colors: dict[str, str] = {}
        self.title_label = tk.Label(self.body, text=title, font=title_font, anchor="w",
                                    bd=0, padx=0, pady=0)
        self.title_label.pack(fill="x")
        self.tagline_label = tk.Label(self.body, text=tagline, font=font, anchor="w",
                                      justify="left", wraplength=150, bd=0, padx=0, pady=0)
        self.tagline_label.pack(fill="x", pady=(tagline_gap, 0))
        for widget in (self, self.body, self.title_label, self.tagline_label):
            widget.bind("<Button-1>", lambda _e: self.invoke(), add="+")
            widget.bind("<Enter>", lambda _e: self._hover(True), add="+")
            widget.bind("<Leave>", lambda _e: self._hover(False), add="+")
        self.body.bind("<Configure>", self._wrap, add="+")

    @property
    def selected(self) -> bool:
        return self._selected

    def invoke(self) -> None:
        self._command()

    def set_selected(self, selected: bool) -> None:
        self._selected = selected
        self._paint()

    def _wrap(self, event: tk.Event) -> None:
        self.tagline_label.configure(wraplength=max(60, event.width - 4))

    def _hover(self, valor: bool) -> None:
        self._hovering = valor
        self.configure(cursor="hand2" if valor else "")
        self._paint()

    def _paint(self) -> None:
        c = self._colors
        if not c:
            return
        fundo = c["fill_on"] if self._selected else c["fill_off"]
        borda = (c["border_on"] if self._selected
                 else c["border_hover"] if self._hovering else c["border_off"])
        OptionCard.apply_theme(self, fill=fundo, outline=borda, parent_bg=c["parent_bg"])
        self.title_label.configure(background=fundo,
                                   foreground=c["title_on"] if self._selected else c["title"])
        self.tagline_label.configure(background=fundo, foreground=c["tagline"])

    def apply_theme(  # type: ignore[override]
        self, *, fill_on: str, fill_off: str, border_on: str, border_off: str,
        border_hover: str, title: str, title_on: str, tagline: str, parent_bg: str,
    ) -> None:
        self._colors = {
            "fill_on": fill_on, "fill_off": fill_off, "border_on": border_on,
            "border_off": border_off, "border_hover": border_hover, "title": title,
            "title_on": title_on, "tagline": tagline, "parent_bg": parent_bg,
        }
        self._paint()


def pill_cap(height: int, fill: str, background: str, left: bool, master: tk.Misc) -> Any:
    """Meia-lua de uma ponta de pílula, na altura exata da linha de um `tk.Text`.

    O miolo da pílula é uma tag com fundo; as pontas são estas imagens (assim
    um texto longo não vira um widget por linha).
    """
    escala = 4
    largura = max(1, height // 2)
    base = Image.new("RGB", (largura * escala, height * escala), _hex_to_rgb(background))
    desenho = ImageDraw.Draw(base)
    x0 = 0 if left else -largura * escala
    desenho.ellipse((x0, 0, x0 + height * escala - 1, height * escala - 1),
                    fill=_hex_to_rgb(fill))
    return ImageTk.PhotoImage(base.resize((largura, height), _LANCZOS), master=master)


class TextPill(RoundedSurface):
    """Selo de texto em pílula, só para leitura (ex.: "Modelo: qwen3:14b")."""

    #: bolinha de status (opcional): diâmetro e espaço até o texto
    DOT = 8
    DOT_GAP = 5

    def __init__(self, master: tk.Misc, *, text: str, font: Any = None,
                 foreground: str = "#12151C", dot: bool = False, **kwargs: Any) -> None:
        self._text = text
        self._font = font
        self._fg = foreground
        self._dot = dot
        self._dot_photo: Any = None
        largura = self.width_for(text, font, dot)
        alto = (font.metrics("linespace") if font is not None else 14) + 8
        super().__init__(master, radius=999, width=largura, height=alto, **kwargs)

    @classmethod
    def width_for(cls, text: str, font: Any, dot: bool = False) -> int:
        largura = (font.measure(text) if font is not None else 7 * len(text)) + 20
        return largura + (cls.DOT + cls.DOT_GAP if dot else 0)

    def redraw(self) -> None:
        super().redraw()
        self.delete("texto")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if largura <= 1:
            return
        if not self._dot:
            self.create_text(largura / 2, altura / 2, text=self._text, font=self._font,
                             fill=self._fg, tags="texto")
            return
        # Bolinha + texto, o conjunto centrado (como .pill .dot do protótipo).
        x = 10
        if _HAS_PIL:
            k, d = _SUPERSAMPLE, self.DOT
            fundo = (*_hex_to_rgb(self._fill), 255)
            img = Image.new("RGBA", (d * k, d * k), fundo)
            ImageDraw.Draw(img).ellipse((0, 0, d * k - 1, d * k - 1),
                                        fill=_hex_to_rgb(self._fg))
            self._dot_photo = ImageTk.PhotoImage(
                img.resize((d, d), _LANCZOS).convert("RGB"), master=self)
            self.create_image(x, altura / 2, image=self._dot_photo, anchor="w", tags="texto")
        else:  # pragma: no cover - sem Pillow
            self.create_oval(x, altura / 2 - 4, x + 8, altura / 2 + 4, fill=self._fg,
                             outline="", tags="texto")
        self.create_text(x + self.DOT + self.DOT_GAP, altura / 2, text=self._text,
                         font=self._font, fill=self._fg, anchor="w", tags="texto")

    def apply_theme(self, *, fill: str, outline: str, foreground: str, parent_bg: str) -> None:
        self._fg = foreground
        self.set_surface(fill=fill, outline=outline, parent_bg=parent_bg)


def _round_rect_path(
    x1: float, y1: float, x2: float, y2: float, r: float, steps: int = 12
) -> list[tuple[float, float]]:
    """Contorno fechado de um retângulo de cantos redondos, em pontos."""
    r = min(r, (x2 - x1) / 2, (y2 - y1) / 2)
    cantos = ((x2 - r, y1 + r, -90), (x2 - r, y2 - r, 0),
              (x1 + r, y2 - r, 90), (x1 + r, y1 + r, 180))
    pontos: list[tuple[float, float]] = []
    for cx, cy, inicio in cantos:
        for k in range(steps + 1):
            a = math.radians(inicio + 90 * k / steps)
            pontos.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    pontos.append(pontos[0])
    return pontos


def _draw_dashed_path(
    drawer: Any, pontos: list[tuple[float, float]], dash: float, gap: float,
    color: tuple[int, int, int], width: int,
) -> None:
    """Tracejado ao longo de uma linha quebrada (o Pillow não tem `dash`)."""
    ligado, resta = True, dash
    for (ax, ay), (bx, by) in itertools.pairwise(pontos):
        trecho = math.hypot(bx - ax, by - ay)
        feito = 0.0
        while trecho - feito > 1e-6:
            passo = min(resta, trecho - feito)
            if ligado:
                t0, t1 = feito / trecho, (feito + passo) / trecho
                drawer.line(
                    [(ax + (bx - ax) * t0, ay + (by - ay) * t0),
                     (ax + (bx - ax) * t1, ay + (by - ay) * t1)],
                    fill=color, width=width,
                )
            feito += passo
            resta -= passo
            if resta <= 1e-6:
                ligado = not ligado
                resta = dash if ligado else gap


class DropZone(RoundedSurface):
    """Zona de soltar/escolher arquivo: ampla, tracejada, com selo e formatos.

    Fundo, contorno tracejado (raio 14), selo da nuvem (56 × 56) e as pílulas
    dos formatos saem numa única imagem do Pillow (supersampling 4×); só os
    textos são do Tk. Como tudo mora no mesmo Canvas, passar o mouse do selo
    para o texto não "pisca" o realce. O arrastar-e-soltar depende do
    `tkinterdnd2` (extra `ui`); sem ele a zona funciona pelo clique e o texto
    não promete o que não faz.
    """

    RADIUS = 14
    DASH = (6, 5)
    DASH_WIDTH = 1.75
    BADGE = 56
    BADGE_RADIUS = 14
    ICON = 28
    PILL_H = 24
    PILL_PAD_X = 8
    PILL_GAP = 6
    PAD = (20, 24)

    def __init__(
        self,
        master: tk.Misc,
        *,
        command: Callable[[], None],
        title: str,
        subtitle: str,
        formats: list[str],
        font_title: Any = None,
        font_body: Any = None,
        font_mono: Any = None,
        **kwargs: Any,
    ) -> None:
        kwargs.pop("fill", None)
        self._command = command
        self._title = title
        self._subtitle = subtitle
        self._formats = list(formats)
        self._font_title = font_title
        self._font_body = font_body
        self._font_mono = font_mono
        self._hovering = False
        self._active = False
        self._badge_lift = 0
        self._resize_pending: str | None = None
        self._colors = {
            "surface": "#F7F9FC", "paper": "#FFFFFF", "line": "#D9DEE7",
            "accent": "#1F7A73", "ink": "#12151C", "ink_soft": "#4A5163",
            "hover": "#E1EFED",
        }
        super().__init__(master, radius=self.RADIUS, **kwargs)
        self.bind("<Button-1>", self._on_click, add="+")
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")
        self.bind("<Map>", self._on_resize, add="+")

    # ------------------------------------------------------------- estado --
    def _on_resize(self, _event: tk.Event | None) -> None:
        # Abrir ou maximizar manda uma rajada de <Configure>; cada desenho
        # custa caro, então só o último tamanho é desenhado, quando o Tk folga.
        # Fora da tela (outra página, janela montando) não desenha: o <Map>
        # chama de novo quando ela aparecer.
        if self._resize_pending is None:
            self._resize_pending = self.after_idle(self._resize_now)

    def _resize_now(self) -> None:
        self._resize_pending = None
        if self.winfo_exists() and self.winfo_ismapped():
            self.redraw()

    def _on_click(self, _event: tk.Event | None) -> None:
        self._command()

    def _enter(self, _event: tk.Event | None) -> None:
        self._hovering = True
        self.configure(cursor="hand2")
        self.redraw()

    def _leave(self, _event: tk.Event | None) -> None:
        self._hovering = False
        self.configure(cursor="")
        self.redraw()

    def set_active(self, active: bool) -> None:
        """Realce enquanto um arquivo está sendo arrastado por cima."""
        self._active = active
        self._badge_lift = 2 if active else 0
        self.redraw()

    def _state_colors(self) -> dict[str, str]:
        c = self._colors
        realce = self._hovering or self._active
        return {
            "zone": c["hover"] if realce else c["surface"],
            "dash": c["accent"] if realce else mix(c["line"], c["accent"], 0.35),
            "badge": c["paper"],
            "badge_border": c["accent"] if realce else c["line"],
            "icon": c["accent"],
            "pill": c["paper"],
            "pill_border": mix(c["line"], c["accent"], 0.45) if realce else c["line"],
            "pill_fg": c["ink"] if realce else c["ink_soft"],
        }

    # ------------------------------------------------------------ desenho --
    def _pill_width(self, texto: str) -> float:
        medida = self._font_mono.measure(texto) if self._font_mono is not None else 8 * len(texto)
        return medida + 2 * self.PILL_PAD_X

    def _pill_rows(self, largura: float) -> list[list[str]]:
        """Formatos em linhas que cabem em `largura` (quebra quando estreita)."""
        linhas: list[list[str]] = [[]]
        usado = 0.0
        for fmt in self._formats:
            w = self._pill_width(fmt)
            extra = w if not linhas[-1] else w + self.PILL_GAP
            if linhas[-1] and usado + extra > largura:
                linhas.append([fmt])
                usado = w
            else:
                linhas[-1].append(fmt)
                usado += extra
        return linhas

    @staticmethod
    def _line_height(font: Any, fallback: int) -> int:
        return font.metrics("linespace") if font is not None else fallback

    def redraw(self) -> None:
        self.delete("all")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if largura <= 1 or altura <= 1:
            return
        c = self._state_colors()
        h_titulo = self._line_height(self._font_title, 24)
        h_sub = self._line_height(self._font_body, 16)
        linhas = self._pill_rows(largura - 2 * self.PAD[0])
        h_pilulas = len(linhas) * self.PILL_H + (len(linhas) - 1) * self.PILL_GAP
        bloco = self.BADGE + 14 + h_titulo + 6 + h_sub + 14 + h_pilulas
        topo = max(self.PAD[1], (altura - bloco) / 2)
        meio = largura / 2

        selo_y = topo - self._badge_lift
        titulo_y = topo + self.BADGE + 14 + h_titulo / 2
        sub_y = topo + self.BADGE + 14 + h_titulo + 6 + h_sub / 2
        pilulas_y = topo + self.BADGE + 14 + h_titulo + 6 + h_sub + 14
        caixas: list[tuple[str, float, float, float]] = []  # texto, x1, y1, largura
        for n, linha in enumerate(linhas):
            total = sum(self._pill_width(f) for f in linha) + self.PILL_GAP * (len(linha) - 1)
            x = meio - total / 2
            y = pilulas_y + n * (self.PILL_H + self.PILL_GAP)
            for fmt in linha:
                w = self._pill_width(fmt)
                caixas.append((fmt, x, y, w))
                x += w + self.PILL_GAP

        if _HAS_PIL:
            imagem = _drop_zone_image(
                largura, altura, tuple(sorted(c.items())), meio, selo_y,
                tuple((x, y, w) for _fmt, x, y, w in caixas), self._parent_bg,
            )
            self._photo = ImageTk.PhotoImage(imagem, master=self)
            self.create_image(0, 0, image=self._photo, anchor="nw")
        else:  # pragma: no cover - sem Pillow
            self.create_rectangle(0, 0, largura, altura, fill=c["zone"], outline=c["dash"],
                                  dash=self.DASH)

        self.create_text(meio, titulo_y, text=self._title, font=self._font_title,
                         fill=self._colors["ink"])
        self.create_text(meio, sub_y, text=self._subtitle, font=self._font_body,
                         fill=self._colors["ink_soft"])
        for fmt, x, y, w in caixas:
            self.create_text(x + w / 2, y + self.PILL_H / 2, text=fmt,
                             font=self._font_mono, fill=c["pill_fg"])

    def apply_theme(
        self, *, surface: str, paper: str, line: str, accent: str, ink: str,
        ink_soft: str, hover: str, parent_bg: str,
    ) -> None:
        self._colors = {
            "surface": surface, "paper": paper, "line": line, "accent": accent,
            "ink": ink, "ink_soft": ink_soft, "hover": hover,
        }
        self._parent_bg = parent_bg
        tk.Canvas.configure(self, background=parent_bg)
        self._on_resize(None)

    def set_texts(self, *, title: str, subtitle: str) -> None:
        self._title, self._subtitle = title, subtitle
        self.redraw()


def _chevron(
    drawer: Any, cx: float, cy: float, size: float, up: bool,
    color: tuple[int, int, int], width: int,
) -> None:
    """Chevron fino ("v" ou "^") centrado em (cx, cy), para desenho no Pillow."""
    meia, alto = size * 0.3, size * 0.15
    sinal = -1 if up else 1
    drawer.line(
        [(cx - meia, cy - sinal * alto), (cx, cy + sinal * alto), (cx + meia, cy - sinal * alto)],
        fill=color, width=width, joint="curve",
    )


class IconBadge(tk.Canvas):
    """Selo quadrado arredondado com um ícone no meio (avisos, estados vazios).

    Fundo = véu da cor sobre o papel, borda = meio caminho entre a linha e a
    cor, ícone na cor. Desenhado no Pillow 4×.
    """

    def __init__(
        self, master: tk.Misc, *, icon: str, color: str, paper: str, line: str,
        size: int = 40, radius: int = 12, icon_size: int = 22, veil: float = 0.12,
        parent_bg: str = "#FFFFFF", **kwargs: Any,
    ) -> None:
        self.icon = icon
        self.color = color
        self._paper, self._line, self._parent_bg = paper, line, parent_bg
        self._size, self._radius, self._icon_size, self._veil = size, radius, icon_size, veil
        self._photo: Any = None
        super().__init__(master, width=size, height=size, highlightthickness=0,
                         borderwidth=0, background=parent_bg, **kwargs)
        self.redraw()

    def colors(self) -> tuple[str, str]:
        """(fundo, borda) do selo."""
        return mix(self._paper, self.color, self._veil), mix(self._line, self.color, 0.5)

    def redraw(self) -> None:
        self.delete("all")
        n, k = self._size, _SUPERSAMPLE
        fundo, borda = self.colors()
        if _HAS_PIL:
            camada = Image.new("RGBA", (n * k, n * k), (0, 0, 0, 0))
            ImageDraw.Draw(camada).rounded_rectangle(
                (0, 0, n * k - 1, n * k - 1), radius=self._radius * k,
                fill=_hex_to_rgb(fundo), outline=_hex_to_rgb(borda), width=k,
            )
            camada = camada.resize((n, n), _LANCZOS)
            base = Image.new("RGBA", (n, n), (*_hex_to_rgb(self._parent_bg), 255))
            base.alpha_composite(camada)
            self._photo = ImageTk.PhotoImage(base.convert("RGB"), master=self)
            self.create_image(0, 0, image=self._photo, anchor="nw")
        else:  # pragma: no cover - sem Pillow
            self.create_rectangle(0, 0, n - 1, n - 1, fill=fundo, outline=borda)
        draw_icon(self, self.icon, n / 2, n / 2, self._icon_size * 19 / 24, self.color)

    def apply_theme(self, *, color: str, paper: str, line: str, parent_bg: str) -> None:
        self.color, self._paper, self._line, self._parent_bg = color, paper, line, parent_bg
        tk.Canvas.configure(self, background=parent_bg)
        self.redraw()


class CustomSelect(tk.Canvas):
    """Seletor arredondado com menu próprio, no lugar do `ttk.Combobox`.

    `variable` guarda o rótulo completo da opção (o mesmo de antes, para as
    preferências salvas valerem); a tela mostra `nome` e, se houver, o `selo`
    técnico numa pílula à direita. O menu é um `Toplevel` sem moldura, 6 px
    abaixo do campo e da mesma largura; fecha ao escolher, com `Escape` ou ao
    clicar fora, e anda com as setas e `Enter`.
    """

    HEIGHT = 38
    RADIUS = 11
    BORDER = 1.5
    PAD_X = 12
    ICON = 18
    MENU_RADIUS = 12
    MENU_PAD = 5
    ITEM_PAD = (10, 7)
    ITEM_RADIUS = 8
    ITEM_GAP = 2

    def __init__(
        self, master: tk.Misc, *, variable: tk.StringVar,
        items: list[tuple[str, str, str | None]], icon: str, font: Any = None,
        font_bold: Any = None, font_mono: Any = None, parent_bg: str = "#FFFFFF",
        **kwargs: Any,
    ) -> None:
        self._variable = variable
        self._items = list(items)
        self._icon = icon
        self._font = font
        self._font_bold = font_bold or font
        self._font_mono = font_mono or font
        self._parent_bg = parent_bg
        self._hovering = False
        self._menu: tk.Toplevel | None = None
        self._menu_canvas: tk.Canvas | None = None
        self._menu_items: list[dict[str, Any]] = []
        self._menu_hover: int | None = None
        self._photo: Any = None
        self._menu_photo: Any = None
        self._colors = {
            "surface": "#F7F9FC", "paper": "#FFFFFF", "line": "#D9DEE7",
            "accent": "#1F7A73", "ink": "#12151C", "ink_soft": "#4A5163",
            "nav_active": "#FFFFFF", "selected": "#E3F0EE",
        }
        super().__init__(master, highlightthickness=0, borderwidth=0, background=parent_bg,
                         height=self.HEIGHT, takefocus=1, **kwargs)
        self.bind("<Configure>", lambda _e: self.redraw(), add="+")
        self.bind("<Button-1>", lambda _e: self.toggle(), add="+")
        self.bind("<Enter>", self._enter, add="+")
        self.bind("<Leave>", self._leave, add="+")
        for tecla in ("<Key-Return>", "<Key-space>", "<Key-Down>"):
            self.bind(tecla, self._open_key, add="+")
        trace_var(self, variable, lambda *_a: self.redraw())

    # -------------------------------------------------------------- dados --
    @property
    def is_open(self) -> bool:
        return self._menu is not None

    def _index(self) -> int:
        valor = self._variable.get()
        for i, (rotulo, _nome, _selo) in enumerate(self._items):
            if rotulo == valor:
                return i
        return 0

    def display(self) -> tuple[str, str | None]:
        _rotulo, nome, selo = self._items[self._index()]
        return nome, selo

    # ------------------------------------------------------------- cores --
    def _field_colors(self) -> tuple[str, str, str]:
        """(fundo, borda, cor do ícone e do chevron) do campo fechado."""
        c = self._colors
        if self.is_open:
            return c["surface"], c["accent"], c["accent"]
        borda = mix(c["line"], c["accent"], 0.45) if self._hovering else c["line"]
        return c["surface"], borda, c["ink_soft"]

    def _item_colors(self, item: dict[str, Any], *, hover: bool) -> dict[str, str]:
        c = self._colors
        if item["selected"]:
            return {"fill": c["selected"], "fg": c["accent"]}
        if hover:
            return {"fill": c["nav_active"], "fg": c["ink"]}
        return {"fill": c["paper"], "fg": c["ink"]}

    def _badge_colors(self, selecionado: bool) -> tuple[str, str, str]:
        c = self._colors
        if selecionado:
            return c["selected"], mix(c["line"], c["accent"], 0.5), c["accent"]
        return c["surface"], c["line"], c["ink_soft"]

    def _badge_width(self, texto: str) -> float:
        fonte = self._font_mono
        return (fonte.measure(texto) if fonte is not None else 7 * len(texto)) + 16

    # ----------------------------------------------------------- desenho --
    def redraw(self) -> None:
        self.delete("all")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if largura <= 1 or altura <= 1:
            return
        fundo, borda, cor_icone = self._field_colors()
        nome, selo = self.display()
        chevron_x = largura - self.PAD_X - 8
        selo_w = self._badge_width(selo) if selo else 0
        selo_x2 = chevron_x - 8 - 6
        selo_x1 = selo_x2 - selo_w
        selo_h = (self._font_mono.metrics("linespace") if self._font_mono else 14) + 6
        if _HAS_PIL:
            k = _SUPERSAMPLE
            camada = Image.new("RGBA", (largura * k, altura * k), (0, 0, 0, 0))
            d = ImageDraw.Draw(camada)
            d.rounded_rectangle((0, 0, largura * k - 1, altura * k - 1), radius=self.RADIUS * k,
                                fill=_hex_to_rgb(fundo), outline=_hex_to_rgb(borda),
                                width=round(self.BORDER * k))
            if selo:
                f, b, _t = self._badge_colors(False)
                y1 = (altura - selo_h) / 2
                d.rounded_rectangle((selo_x1 * k, y1 * k, selo_x2 * k, (y1 + selo_h) * k),
                                    radius=selo_h * k // 2, fill=_hex_to_rgb(f),
                                    outline=_hex_to_rgb(b), width=k)
            _chevron(d, chevron_x * k, altura / 2 * k, 16 * k, self.is_open,
                     _hex_to_rgb(cor_icone), round(1.75 * k))
            camada = camada.resize((largura, altura), _LANCZOS)
            base = Image.new("RGBA", (largura, altura), (*_hex_to_rgb(self._parent_bg), 255))
            base.alpha_composite(camada)
            self._photo = ImageTk.PhotoImage(base.convert("RGB"), master=self)
            self.create_image(0, 0, image=self._photo, anchor="nw")
        else:  # pragma: no cover - sem Pillow
            self.create_rectangle(0, 0, largura, altura, fill=fundo, outline=borda)
        draw_icon(self, self._icon, self.PAD_X + self.ICON / 2, altura / 2,
                  self.ICON * 19 / 24, cor_icone)
        self.create_text(self.PAD_X + self.ICON + 10, altura / 2, text=nome, anchor="w",
                         font=self._font, fill=self._colors["ink"])
        if selo:
            self.create_text((selo_x1 + selo_x2) / 2, altura / 2, text=selo,
                             font=self._font_mono, fill=self._badge_colors(False)[2])

    def _enter(self, _event: tk.Event | None) -> None:
        self._hovering = True
        self.configure(cursor="hand2")
        self.redraw()

    def _leave(self, _event: tk.Event | None) -> None:
        self._hovering = False
        self.configure(cursor="")
        self.redraw()

    # --------------------------------------------------------------- menu --
    def _open_key(self, _event: tk.Event) -> str:
        self.open()
        return "break"

    def toggle(self) -> None:
        if self.is_open:
            self.close()
        else:
            self.open()

    def open(self) -> None:
        if self.is_open:
            return
        atual = self._index()
        self._menu_items = [
            {"label": rotulo, "name": nome, "badge": selo, "selected": i == atual}
            for i, (rotulo, nome, selo) in enumerate(self._items)
        ]
        self._menu_hover = atual
        linha = (self._font_bold.metrics("linespace") if self._font_bold else 16)
        self._item_h = linha + 2 * self.ITEM_PAD[1]
        largura = max(self.winfo_width(), 200)
        altura = (2 * self.MENU_PAD + len(self._items) * self._item_h
                  + (len(self._items) - 1) * self.ITEM_GAP)
        x = self.winfo_rootx()
        y = self.winfo_rooty() + max(self.winfo_height(), self.HEIGHT) + 6
        if y + altura > self.winfo_screenheight():  # sem espaço embaixo: abre em cima
            y = self.winfo_rooty() - altura - 6
        menu = tk.Toplevel(self)
        menu.overrideredirect(True)
        menu.configure(background=self._parent_bg)
        with contextlib.suppress(tk.TclError):
            menu.wm_attributes("-topmost", True)
        menu.geometry(f"{largura}x{altura}+{x}+{max(0, y)}")
        tela = tk.Canvas(menu, width=largura, height=altura, highlightthickness=0,
                         borderwidth=0, background=self._parent_bg)
        tela.pack(fill="both", expand=True)
        self._menu, self._menu_canvas = menu, tela
        self._menu_size = (largura, altura)
        tela.bind("<Motion>", self._menu_motion, add="+")
        tela.bind("<Leave>", lambda _e: self._set_menu_hover(None), add="+")
        menu.bind("<Button-1>", self._menu_click, add="+")
        menu.bind("<Key-Escape>", self._on_key_escape, add="+")
        menu.bind("<Key-Up>", lambda _e: self._move(-1), add="+")
        menu.bind("<Key-Down>", lambda _e: self._move(1), add="+")
        menu.bind("<Key-Return>", lambda _e: self._confirm(), add="+")
        menu.bind("<FocusOut>", lambda _e: self.after_idle(self._close_if_unfocused), add="+")
        self._draw_menu()
        self.redraw()
        with contextlib.suppress(tk.TclError):
            menu.focus_force()
            menu.grab_set()  # clique fora chega aqui com coordenadas de fora

    def close(self) -> None:
        if self._menu is None:
            return
        menu, self._menu, self._menu_canvas = self._menu, None, None
        with contextlib.suppress(tk.TclError):
            menu.grab_release()
            menu.destroy()
        self._menu_photo = None
        self.redraw()
        with contextlib.suppress(tk.TclError):
            self.focus_set()

    def _close_if_unfocused(self) -> None:
        if self._menu is None:
            return
        with contextlib.suppress(tk.TclError, KeyError):
            focado = self._menu.focus_get()
            if focado is not None and str(focado).startswith(str(self._menu)):
                return
        self.close()

    def _on_key_escape(self, _event: tk.Event | None) -> str:
        self.close()
        return "break"

    def _item_box(self, i: int) -> tuple[float, float, float, float]:
        largura = self._menu_size[0]
        y = self.MENU_PAD + i * (self._item_h + self.ITEM_GAP)
        return self.MENU_PAD, y, largura - self.MENU_PAD, y + self._item_h

    def _item_at(self, y: float) -> int | None:
        for i in range(len(self._menu_items)):
            _x1, y1, _x2, y2 = self._item_box(i)
            if y1 <= y <= y2:
                return i
        return None

    def _menu_motion(self, event: tk.Event) -> None:
        self._set_menu_hover(self._item_at(event.y))

    def _set_menu_hover(self, i: int | None) -> None:
        if i != self._menu_hover:
            self._menu_hover = i
            self._draw_menu()

    def _menu_click(self, event: tk.Event) -> None:
        largura, altura = self._menu_size
        if not (0 <= event.x <= largura and 0 <= event.y <= altura):
            self.close()  # clique fora do menu
            return
        i = self._item_at(event.y)
        if i is not None:
            self._choose(i)

    def _move(self, delta: int) -> str:
        atual = self._menu_hover if self._menu_hover is not None else self._index()
        self._set_menu_hover(max(0, min(len(self._menu_items) - 1, atual + delta)))
        return "break"

    def _confirm(self) -> str:
        if self._menu_hover is not None:
            self._choose(self._menu_hover)
        return "break"

    def _choose(self, i: int) -> None:
        self._variable.set(self._items[i][0])
        self.close()

    def _draw_menu(self) -> None:
        tela = self._menu_canvas
        if tela is None:
            return
        tela.delete("all")
        largura, altura = self._menu_size
        c = self._colors
        itens = [
            (i, item, self._item_colors(item, hover=i == self._menu_hover))
            for i, item in enumerate(self._menu_items)
        ]
        if _HAS_PIL:
            k = _SUPERSAMPLE
            camada = Image.new("RGBA", (largura * k, altura * k), (0, 0, 0, 0))
            d = ImageDraw.Draw(camada)
            d.rounded_rectangle((0, 0, largura * k - 1, altura * k - 1),
                                radius=self.MENU_RADIUS * k, fill=_hex_to_rgb(c["paper"]),
                                outline=_hex_to_rgb(c["line"]), width=k)
            for i, item, cores in itens:
                x1, y1, x2, y2 = self._item_box(i)
                if cores["fill"] != c["paper"]:
                    d.rounded_rectangle((x1 * k, y1 * k, x2 * k, y2 * k),
                                        radius=self.ITEM_RADIUS * k, fill=_hex_to_rgb(cores["fill"]))
                if item["badge"]:
                    f, b, _t = self._badge_colors(item["selected"])
                    bw = self._badge_width(item["badge"])
                    bh = (self._font_mono.metrics("linespace") if self._font_mono else 14) + 6
                    bx2 = x2 - self.ITEM_PAD[0]
                    by1 = (y1 + y2 - bh) / 2
                    d.rounded_rectangle(((bx2 - bw) * k, by1 * k, bx2 * k, (by1 + bh) * k),
                                        radius=bh * k // 2, fill=_hex_to_rgb(f),
                                        outline=_hex_to_rgb(b), width=k)
            camada = camada.resize((largura, altura), _LANCZOS)
            base = Image.new("RGBA", (largura, altura), (*_hex_to_rgb(self._parent_bg), 255))
            base.alpha_composite(camada)
            self._menu_photo = ImageTk.PhotoImage(base.convert("RGB"), master=tela)
            tela.create_image(0, 0, image=self._menu_photo, anchor="nw")
        for i, item, cores in itens:
            x1, y1, x2, y2 = self._item_box(i)
            meio = (y1 + y2) / 2
            tela.create_text(x1 + self.ITEM_PAD[0], meio, text=item["name"], anchor="w",
                             font=self._font_bold if item["selected"] else self._font,
                             fill=cores["fg"])
            if item["badge"]:
                bw = self._badge_width(item["badge"])
                tela.create_text(x2 - self.ITEM_PAD[0] - bw / 2, meio, text=item["badge"],
                                 font=self._font_mono, fill=self._badge_colors(item["selected"])[2])
            elif item["selected"]:
                draw_icon(tela, "check", x2 - self.ITEM_PAD[0] - 7, meio, 14 * 19 / 24,
                          c["accent"])

    def apply_theme(self, *, surface: str, paper: str, line: str, accent: str, ink: str,
                    ink_soft: str, nav_active: str, selected: str, parent_bg: str) -> None:
        self._colors = {
            "surface": surface, "paper": paper, "line": line, "accent": accent, "ink": ink,
            "ink_soft": ink_soft, "nav_active": nav_active, "selected": selected,
        }
        self._parent_bg = parent_bg
        tk.Canvas.configure(self, background=parent_bg)
        self.redraw()
        self._draw_menu()


class UnifiedPathField(RoundedSurface):
    """Barra única da pasta de saída: ícone, campo de texto sem borda e "Alterar".

    O `tk.Entry` não tem borda nem anel de foco próprios: quem mostra o foco é
    a borda da barra, que vai para o acento.
    """

    HEIGHT = 40
    RADIUS = 12
    PAD = (12, 4, 3)  # esquerda, direita, cima/baixo
    ICON = 18

    def __init__(
        self, master: tk.Misc, *, variable: tk.StringVar, command: Callable[[], None],
        font: Any = None, font_button: Any = None, parent_bg: str = "#FFFFFF",
        **kwargs: Any,
    ) -> None:
        self._focused = False
        self._icon_color = "#4A5163"
        self._colors = {"surface": "#F7F9FC", "line": "#D9DEE7", "accent": "#1F7A73",
                        "ink_soft": "#4A5163"}
        super().__init__(master, radius=self.RADIUS, fill="#F7F9FC", outline="#D9DEE7",
                         parent_bg=parent_bg, height=self.HEIGHT, **kwargs)
        self._outline_width = 1.5
        self.entry = tk.Entry(
            self, textvariable=variable, font=font, bd=0, highlightthickness=0,
            relief="flat",
        )
        linha = font_button.metrics("linespace") if font_button is not None else 16
        self.button = RoundedButton(
            self, text="Alterar", command=command, font=font_button, radius=9,
            padding=(12, max(2, (30 - linha) // 2)),
        )
        self._entry_win = self.create_window(0, 0, window=self.entry, anchor="w")
        self._button_win = self.create_window(0, 0, window=self.button, anchor="e")
        self.entry.bind("<FocusIn>", lambda _e: self._set_focus(True), add="+")
        self.entry.bind("<FocusOut>", lambda _e: self._set_focus(False), add="+")

    def _set_focus(self, focado: bool) -> None:
        self._focused = focado
        c = self._colors
        self._outline = c["accent"] if focado else c["line"]
        self._icon_color = c["accent"] if focado else c["ink_soft"]
        self.redraw()

    def redraw(self) -> None:
        super().redraw()
        self.delete("conteudo")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if largura <= 1:
            return
        esquerda, direita, _vertical = self.PAD
        draw_icon(self, "folder", esquerda + self.ICON / 2, altura / 2, self.ICON * 19 / 24,
                  self._icon_color, tags="conteudo")
        self.coords(self._button_win, largura - direita, altura / 2)
        inicio = esquerda + self.ICON + 10
        fim = largura - direita - self.button.winfo_reqwidth() - 8
        self.coords(self._entry_win, inicio, altura / 2)
        self.itemconfigure(self._entry_win, width=max(20, fim - inicio))

    def apply_theme(
        self, *, surface: str, line: str, accent: str, ink: str, ink_soft: str,
        selection: str, selection_text: str, button: str, button_active: str,
        button_text: str, parent_bg: str,
    ) -> None:
        self._colors = {"surface": surface, "line": line, "accent": accent, "ink_soft": ink_soft}
        self.entry.configure(bg=surface, fg=ink, insertbackground=accent,
                             selectbackground=selection, selectforeground=selection_text,
                             disabledbackground=surface, readonlybackground=surface)
        self.button.apply_theme(fill=button, hover=button_active, foreground=button_text,
                                disabled_fg=ink_soft, parent_bg=surface, border=line)
        self.set_surface(fill=surface, outline=accent if self._focused else line,
                         parent_bg=parent_bg)
        self._set_focus(self._focused)


class Stepper(tk.Canvas):
    """Trilha de etapas: círculos ligados por linhas, da esquerda para a direita.

    Etapa cumprida ganha anel com "v" e a linha cheia; a atual, anel com ponto
    no centro; as seguintes ficam apagadas com a linha tracejada. Os três estados
    são os ícones `step-done`, `step-active` e `step-pending`.
    """

    def __init__(
        self,
        master: tk.Misc,
        *,
        steps: list[str],
        font: Any = None,
        height: int = 66,
        background: str = "#FFFFFF",
        accent: str = "#1F7A73",
        muted: str = "#BFC7D4",
        ink: str = "#12151C",
        ink_soft: str = "#4A5163",
        on_check: str = "#FFFFFF",
        track_y: float = 16.0,
        **kwargs: Any,
    ) -> None:
        self._steps = steps
        self._track_y = track_y
        self._font = font
        self._background = background
        self._accent = accent
        self._muted = muted
        self._ink = ink
        self._ink_soft = ink_soft
        self._on_check = on_check
        self._current = 0
        self._note = ""
        super().__init__(
            master, highlightthickness=0, borderwidth=0, background=background,
            height=height, **kwargs,
        )
        self.bind("<Configure>", lambda _e: self.redraw(), add="+")

    @property
    def current(self) -> int:
        return self._current

    @property
    def track_y(self) -> float:
        """Altura (a partir do topo) da linha que passa pelo centro dos círculos."""
        return self._track_y

    def set_current(self, index: int) -> None:
        """`index` é a etapa em andamento; as anteriores contam como cumpridas."""
        self._current = max(0, min(len(self._steps), index))
        self.redraw()

    def set_note(self, note: str) -> None:
        """Texto pequeno sob a etapa atual: porcentagem, tempo restante."""
        if note == self._note:
            return
        self._note = note
        self.redraw()

    def redraw(self) -> None:
        self.delete("all")
        largura = max(1, self.winfo_width())
        if largura <= 1 or len(self._steps) < 2:
            return

        raio = 11.0
        topo = self._track_y
        # A margem cabe o rótulo mais largo: sem isso o primeiro e o último saem
        # cortados nas pontas.
        meia_etiqueta = 40.0
        if self._font is not None:
            meia_etiqueta = max(self._font.measure(t) for t in self._steps) / 2
        margem = max(raio + 6, meia_etiqueta)
        passo = max(1.0, (largura - 2 * margem) / (len(self._steps) - 1))
        centros = [margem + passo * indice for indice in range(len(self._steps))]

        for indice in range(len(self._steps) - 1):
            cumprida = indice < self._current
            self.create_line(
                [(centros[indice] + raio + 4, topo), (centros[indice + 1] - raio - 4, topo)],
                fill=self._accent if cumprida else self._muted,
                width=2,
                dash=() if cumprida else (4, 4),
            )

        for indice, rotulo in enumerate(self._steps):
            x = centros[indice]
            cumprida = indice < self._current
            atual = indice == self._current
            if cumprida:
                nome, cor = "step-done", self._accent
            elif atual:
                nome, cor = "step-active", self._accent
            else:
                nome, cor = "step-pending", self._muted
            draw_icon(self, nome, x, topo, 2 * raio, cor)
            self.create_text(
                x, topo + raio + 15, text=rotulo, font=self._font,
                fill=self._ink if (cumprida or atual) else self._ink_soft,
            )
            if atual and self._note:
                self.create_text(
                    x, topo + raio + 29, text=self._note, font=self._font,
                    fill=self._ink_soft,
                )

    def apply_theme(
        self, *, background: str, accent: str, muted: str, ink: str, ink_soft: str,
        on_check: str,
    ) -> None:
        self._background = background
        self._accent, self._muted = accent, muted
        self._ink, self._ink_soft, self._on_check = ink, ink_soft, on_check
        tk.Canvas.configure(self, background=background)
        self.redraw()


@lru_cache(maxsize=16)
def _drop_zone_image(
    largura: int, altura: int, cores: tuple[tuple[str, str], ...], meio: float,
    selo_y: float, caixas: tuple[tuple[float, float, float], ...], parent_bg: str,
) -> Any:
    """Fundo, tracejado, selo e pílulas da zona de soltar, prontos (sem os textos).

    O desenho em 4x custa ~100 ms: guardado, passar o mouse (que alterna dois
    estados) e voltar a um tema já visto não desenham de novo.
    """
    c = dict(cores)
    k = _SUPERSAMPLE
    camada = Image.new("RGBA", (largura * k, altura * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(camada)
    d.rounded_rectangle((0, 0, largura * k - 1, altura * k - 1),
                        radius=DropZone.RADIUS * k, fill=_hex_to_rgb(c["zone"]))
    margem = DropZone.DASH_WIDTH * k / 2 + k
    _draw_dashed_path(
        d,
        _round_rect_path(margem, margem, largura * k - margem, altura * k - margem,
                         DropZone.RADIUS * k - margem, steps=10 * k),
        DropZone.DASH[0] * k, DropZone.DASH[1] * k, _hex_to_rgb(c["dash"]),
        round(DropZone.DASH_WIDTH * k),
    )
    sx = meio - DropZone.BADGE / 2
    d.rounded_rectangle(
        (sx * k, selo_y * k, (sx + DropZone.BADGE) * k - 1, (selo_y + DropZone.BADGE) * k - 1),
        radius=DropZone.BADGE_RADIUS * k, fill=_hex_to_rgb(c["badge"]),
        outline=_hex_to_rgb(c["badge_border"]), width=k,
    )
    try:
        with Image.open(CLOUD_PNG) as arquivo:
            forma = arquivo.convert("RGBA").resize((DropZone.ICON * k, DropZone.ICON * k), _LANCZOS)
        nuvem = Image.new("RGBA", forma.size, (*_hex_to_rgb(c["icon"]), 0))
        nuvem.putalpha(forma.getchannel("A"))
        canto = (round((meio - DropZone.ICON / 2) * k),
                 round((selo_y + (DropZone.BADGE - DropZone.ICON) / 2) * k))
        camada.alpha_composite(nuvem, canto)
    except OSError:  # pragma: no cover - arquivo ausente
        pass
    for x, y, w in caixas:
        d.rounded_rectangle(
            (x * k, y * k, (x + w) * k - 1, (y + DropZone.PILL_H) * k - 1),
            radius=DropZone.PILL_H * k // 2, fill=_hex_to_rgb(c["pill"]),
            outline=_hex_to_rgb(c["pill_border"]), width=k,
        )
    # reducing_gap: metade do tempo, diferença de no máximo 8 tons na borda.
    camada = camada.resize((largura, altura), _LANCZOS, reducing_gap=2.0)
    base = Image.new("RGBA", (largura, altura), (*_hex_to_rgb(parent_bg), 255))
    base.alpha_composite(camada)
    return base.convert("RGB")
