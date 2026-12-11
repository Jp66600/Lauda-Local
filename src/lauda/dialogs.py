"""Avisos no visual do Lauda, no lugar da caixa nativa do sistema.

A caixa do `tkinter.messagebox` ignora o tema (fica cinza no modo escuro),
desenha botões quadrados e, no Linux, escreve "Cancel" em inglês. Aqui a
janela segue a identidade da 0.20: cartão arredondado com sombra sobre o app
escurecido, selo de ícone na cor do tipo, título curto + explicação, caminho
numa caixa mono e botões em pílula (erro ganha "Copiar detalhes").

As funções têm os mesmos nomes do `messagebox` (`showinfo`, `showwarning`,
`showerror`, `askokcancel`): o `desktop.py` só troca o import, e quem já
substituía essas funções em teste continua funcionando. O que é novo vem por
palavra-chave: `heading` (título em negrito), `detail` (caminho), `ok`,
`cancel` e `danger` (botão vermelho para ação que apaga coisa).

Antes de o app abrir (ou sem app ligado), cai na caixa do sistema.
"""

from __future__ import annotations

import contextlib
import os
import sys
import tkinter as tk
from tkinter import font as tkfont
from tkinter import messagebox as _native
from typing import Any, cast

from . import APP_NAME
from .theme import apply_titlebar
from .widgets import IconBadge, RoundedButton, RoundedCard, mix

try:  # pragma: no cover - o Pillow vem com o app; sem ele, fica sem sombra
    from PIL import Image, ImageDraw, ImageFilter, ImageGrab, ImageTk
    _HAS_PIL = True
except ImportError:  # pragma: no cover
    _HAS_PIL = False

__all__ = ["askokcancel", "bind", "create", "showerror", "showinfo", "showwarning"]

#: tipo -> (ícone, campo do tema com a cor)
KINDS: dict[str, tuple[str, str]] = {
    "question": ("help", "accent"),
    "info": ("info", "accent"),
    "warning": ("alert", "accent_warm"),
    "error": ("close", "danger"),
}

#: Título usado quando a chamada não traz um.
DEFAULT_HEADINGS = {
    "question": "Confirmar",
    "info": "Aviso",
    "warning": "Atenção",
    "error": "Algo deu errado",
}

#: Medidas do protótipo (telas-0.20.html, seção 1): cartão de no máximo 440 px,
#: padding 18/18/14, selo de 40 + 12 de vão; o resto é do texto.
CARD_MAX = 440
PAD_TOP, PAD_SIDE, PAD_BOTTOM = 18, 18, 14
BADGE_GAP = 12
WIDTH = CARD_MAX - 2 * PAD_SIDE - 40 - BADGE_GAP   # largura do texto
#: Margem da janela em volta do cartão (onde a sombra cai) e a sombra.
STAGE_X, STAGE_TOP, STAGE_BOTTOM = 20, 14, 28
SHADOW_DY, SHADOW_BLUR, SHADOW_ALPHA = 8, 10, 0.28
_SS = 4  # supersampling do cartão
_app: Any = None


def bind(app: Any) -> None:
    """Liga os avisos à janela do app (tema, fontes e janela-mãe)."""
    global _app
    _app = app


def stage_color(theme: Any) -> str:
    """O app escurecido atrás do aviso (o "palco" do protótipo)."""
    return mix(theme.canvas, "#000000", 0.45 if theme.dark else 0.2)


def _grab_window(window: tk.Misc) -> Any:
    """Foto do que a janela mostra agora, ou None se o sistema não deixa.

    No Wayland (XWayland não deixa ler a tela) a captura falha: o aviso abre
    sem escurecer o app, o que é melhor do que um véu preto.
    """
    if not _HAS_PIL:  # pragma: no cover
        return None
    try:
        x, y = window.winfo_rootx(), window.winfo_rooty()
        w, h = window.winfo_width(), window.winfo_height()
        if w <= 1 or h <= 1 or not window.winfo_viewable():
            return None
        opcoes: dict[str, Any] = {}
        if sys.platform not in ("win32", "darwin"):
            if not os.environ.get("DISPLAY"):
                return None
            opcoes["xdisplay"] = os.environ["DISPLAY"]
        foto = ImageGrab.grab(bbox=(x, y, x + w, y + h), **opcoes).convert("RGB")
    except Exception:  # qualquer falha = sem véu
        return None
    extrema = cast(tuple[tuple[int, int], ...], foto.getextrema())
    if max(banda[1] for banda in extrema) < 30:
        return None  # tela preta: a captura não enxergou a janela
    return foto.resize((w, h))


class _StageCard(RoundedCard):
    """Cartão que se desenha sobre o palco com a sombra (não sobre cor lisa).

    O Canvas não tem transparência: os cantos do cartão precisam mostrar o
    mesmo pedaço de sombra que o palco em volta, senão fica um "dente".
    """

    backdrop: Any = None

    def redraw(self) -> None:
        if self.backdrop is None or not _HAS_PIL:
            super().redraw()
            return
        self.delete("surface")
        self._drawn = None  # desenho próprio: a base não pode achar que é o dela
        w, h = max(1, self.winfo_width()), max(1, self.winfo_height())
        if w <= 1 or h <= 1:
            return
        forma = Image.new("RGBA", (w * _SS, h * _SS), (0, 0, 0, 0))
        ImageDraw.Draw(forma).rounded_rectangle(
            (0, 0, w * _SS - 1, h * _SS - 1), radius=self._radius * _SS,
            fill=self._fill, outline=self._outline, width=_SS,
        )
        base = self.backdrop.resize((w, h)).convert("RGBA")
        base.alpha_composite(forma.resize((w, h), Image.Resampling.LANCZOS))
        self._photo = ImageTk.PhotoImage(base.convert("RGB"), master=self)
        self.create_image(0, 0, image=self._photo, anchor="nw", tags="surface")
        self.tag_lower("surface")


class ThemedDialog(tk.Toplevel):
    """A janela de aviso. Nasce escondida; `run()` mostra e espera a resposta."""

    def __init__(
        self, app: Any, *, kind: str, message: str, heading: str | None = None,
        detail: str | None = None, ok: str | None = None, cancel: str | None = None,
        danger: bool = False,
    ) -> None:
        super().__init__(app.root)
        self.withdraw()
        theme = app.theme
        self.app = app
        self.result: bool | None = None
        self._veil: tk.Canvas | None = None
        self._veil_photo: Any = None
        self._shadow_photo: Any = None
        self.title(APP_NAME)
        self.resizable(False, False)
        palco = stage_color(theme)
        self.configure(background=palco)
        with contextlib.suppress(tk.TclError):
            self.transient(app.root)
        apply_titlebar(self, theme.dark)

        icone, campo = KINDS.get(kind, KINDS["info"])
        self.badge_icon = icone
        self.badge_color = getattr(theme, campo)
        titulo = heading or DEFAULT_HEADINGS.get(kind, "Aviso")
        self._copy_text = "\n".join(p for p in (titulo, message, detail) if p)

        # O palco: o app escurecido em volta, onde a sombra do cartão cai.
        self.stage = tk.Canvas(self, background=palco, bd=0, highlightthickness=0)
        self.stage.pack(fill="both", expand=True)
        # Padding do protótipo é 18/18/14: o cartão usa 14 e o resto vem no grid.
        self.card = _StageCard(self.stage, padding=PAD_BOTTOM, radius=16)
        self.card.apply_theme(fill=theme.paper, outline=theme.line, parent_bg=palco)
        self.stage.create_window(STAGE_X, STAGE_TOP, window=self.card, anchor="nw")
        corpo = self.card.body
        corpo.columnconfigure(1, weight=1, minsize=WIDTH + PAD_SIDE - PAD_BOTTOM)
        topo, lado = PAD_TOP - PAD_BOTTOM, PAD_SIDE - PAD_BOTTOM

        self.badge = IconBadge(
            corpo, icon=icone, color=self.badge_color, paper=theme.paper,
            line=theme.line, parent_bg=theme.paper,
        )
        self.badge.grid(row=0, column=0, rowspan=3, sticky="n",
                        padx=(lado, BADGE_GAP), pady=(topo, 0))

        # Título de 14 px, como o h4 do protótipo (a fonte de etapa tem 11 pt).
        self._font_heading = tkfont.Font(
            family=app.font_step.actual("family"), size=-14, weight="bold"
        )
        self.heading_label = tk.Label(
            corpo, text=titulo, font=self._font_heading,
            background=theme.paper, foreground=theme.ink, anchor="w", justify="left",
            wraplength=WIDTH, bd=0, padx=0, pady=0,
        )
        self.heading_label.grid(row=0, column=1, sticky="w", padx=(0, lado), pady=(topo, 0))
        self.message_label = tk.Label(
            corpo, text=message, font=app.font_body, background=theme.paper,
            foreground=theme.ink_soft, anchor="w", justify="left", wraplength=WIDTH,
            bd=0, padx=0, pady=0,
        )
        self.message_label.grid(row=1, column=1, sticky="w", padx=(0, lado), pady=(4, 0))

        self.detail_label: tk.Label | None = None
        self._detail_box: RoundedCard | None = None
        if detail:
            # Caixa .cam do protótipo: raio 8, padding 6/9, 8 abaixo da explicação.
            caixa = RoundedCard(corpo, padding=6, radius=8)
            caixa.apply_theme(fill=theme.surface, outline=theme.line, parent_bg=theme.paper)
            caixa.grid(row=2, column=1, sticky="ew", padx=(0, lado), pady=(8, 0))
            self.detail_label = tk.Label(
                caixa.body, text=detail, font=app.font_mono_small, background=theme.surface,
                foreground=theme.ink, anchor="w", justify="left", wraplength=WIDTH - 18,
                bd=0, padx=0, pady=0,
            )
            self.detail_label.pack(fill="x", padx=3)
            self._detail_box = caixa

        botoes = tk.Frame(corpo, background=theme.paper)
        botoes.grid(row=3, column=0, columnspan=2, sticky="e", padx=(0, lado), pady=(16, 0))
        # Botão .btn do protótipo: 32 px de alto, 14 de cada lado.
        secundario: dict[str, Any] = {
            "font": app.font_bold, "radius": 999, "padding": (14, 7), "fill": theme.button,
            "hover": theme.button_active, "foreground": theme.button_text,
            "disabled_fg": theme.muted, "parent_bg": theme.paper, "border": theme.line,
        }
        self.copy_button: RoundedButton | None = None
        if kind == "error":
            self.copy_button = RoundedButton(
                botoes, text="Copiar detalhes", command=self._copy, **secundario
            )
            self.copy_button.pack(side="left", padx=(0, 8))
        self.cancel_button: RoundedButton | None = None
        if cancel:
            self.cancel_button = RoundedButton(
                botoes, text=cancel, command=lambda: self._press(False), **secundario
            )
            self.cancel_button.pack(side="left", padx=(0, 8))
        cor = theme.danger if danger else theme.primary
        self.ok_button = RoundedButton(
            botoes, text=ok or ("Fechar" if kind == "error" else "Entendi"),
            command=lambda: self._press(True),
            font=app.font_bold, radius=999, padding=(14, 7), fill=cor,
            hover=mix(cor, "#000000", 0.12) if danger else theme.primary_active,
            foreground=theme.primary_text, disabled_fg=theme.muted, parent_bg=theme.paper,
        )
        self.ok_button.pack(side="left")

        self.bind("<Key-Escape>", self._on_escape)
        self.bind("<Key-Return>", self._on_return)
        self.bind("<Key-KP_Enter>", self._on_return)
        self.protocol("WM_DELETE_WINDOW", lambda: self._press(False))
        self._fit()

    def _fit(self) -> None:
        """O cartão é um Canvas: o tamanho dele não segue o conteúdo sozinho."""
        self.update_idletasks()
        if self._detail_box is not None and self.detail_label is not None:
            self._detail_box.configure(
                width=WIDTH, height=self.detail_label.winfo_reqheight() + 12
            )
            self.update_idletasks()
        corpo = self.card.body
        largura = corpo.winfo_reqwidth() + 2 * self.card._padding
        altura = corpo.winfo_reqheight() + 2 * self.card._padding
        self.card.configure(width=largura, height=altura)
        total_w, total_h = largura + 2 * STAGE_X, altura + STAGE_TOP + STAGE_BOTTOM
        self.stage.configure(width=total_w, height=total_h)
        self._draw_shadow(total_w, total_h, largura, altura)

    def _draw_shadow(self, total_w: int, total_h: int, largura: int, altura: int) -> None:
        """Sombra do cartão (0 18px 40px rgba(0,0,0,.28) no protótipo, encolhida)."""
        self.stage.delete("shadow")
        if not _HAS_PIL:  # pragma: no cover
            return
        img = Image.new("RGB", (total_w, total_h), self.stage.cget("background"))
        mascara = Image.new("L", (total_w, total_h), 0)
        ImageDraw.Draw(mascara).rounded_rectangle(
            (STAGE_X, STAGE_TOP + SHADOW_DY, STAGE_X + largura - 1,
             STAGE_TOP + SHADOW_DY + altura - 1),
            radius=16, fill=round(255 * SHADOW_ALPHA),
        )
        mascara = mascara.filter(ImageFilter.GaussianBlur(SHADOW_BLUR))
        img.paste(Image.new("RGB", img.size, "#000000"), (0, 0), mascara)
        self._shadow_photo = ImageTk.PhotoImage(img, master=self.stage)
        self.stage.create_image(0, 0, image=self._shadow_photo, anchor="nw", tags="shadow")
        self.stage.tag_lower("shadow")
        self.card.backdrop = img.crop(
            (STAGE_X, STAGE_TOP, STAGE_X + largura, STAGE_TOP + altura)
        )
        self.card.redraw()

    # ------------------------------------------------------------ respostas --
    def _on_escape(self, _event: tk.Event | None) -> str:
        # Sem pergunta, Esc só fecha; com pergunta, é "não".
        self._press(self.cancel_button is None)
        return "break"

    def _on_return(self, _event: tk.Event | None) -> str:
        self._press(True)
        return "break"

    def _copy(self) -> None:
        """Copia título, explicação e caminho (para mandar a quem ajuda)."""
        with contextlib.suppress(tk.TclError):
            self.clipboard_clear()
            self.clipboard_append(self._copy_text)
        if self.copy_button is not None:
            self.copy_button.configure(text="Copiado")

    def _press(self, aceitou: bool) -> None:
        self.result = aceitou
        with contextlib.suppress(tk.TclError):
            self.grab_release()
        self._undim_app()
        self.destroy()

    # ------------------------------------------------------ app escurecido --
    def _dim_app(self) -> bool:
        """Cobre o app com uma foto dele escurecida, como o palco do protótipo.

        O Tk não tem transparência entre janelas: o "escurecer" é uma foto do
        app misturada com preto, posta por cima dele até o aviso fechar.
        """
        raiz = self.app.root
        foto = _grab_window(raiz)
        if foto is None:
            return False
        quanto = 0.45 if self.app.theme.dark else 0.2
        escura = Image.blend(foto, Image.new("RGB", foto.size, "#000000"), quanto)
        self._veil_photo = ImageTk.PhotoImage(escura, master=raiz)
        veu = tk.Canvas(raiz, bd=0, highlightthickness=0,
                        background=stage_color(self.app.theme))
        veu.create_image(0, 0, image=self._veil_photo, anchor="nw")
        veu.place(x=0, y=0, relwidth=1, relheight=1)
        self._veil = veu
        return True

    def _undim_app(self) -> None:
        if self._veil is not None:
            with contextlib.suppress(tk.TclError):
                self._veil.destroy()
        self._veil = None
        self._veil_photo = None

    # ---------------------------------------------------------------- mostrar --
    def _center(self) -> None:
        self.update_idletasks()
        mae = self.master
        largura, altura = self.winfo_reqwidth(), self.winfo_reqheight()
        try:
            x = mae.winfo_rootx() + (mae.winfo_width() - largura) // 2
            y = mae.winfo_rooty() + (mae.winfo_height() - altura) // 3
        except tk.TclError:  # pragma: no cover
            x = y = 100
        self.geometry(f"+{max(0, x)}+{max(0, y)}")

    def run(self) -> bool:
        """Mostra, prende o foco e espera. Devolve True no botão principal."""
        self._center()
        self._dim_app()
        self.deiconify()
        with contextlib.suppress(tk.TclError):
            self.grab_set()
        self.ok_button.focus_set()
        self.wait_window()
        return bool(self.result)


def create(app: Any, **kwargs: Any) -> ThemedDialog:
    """Monta o aviso sem mostrar (os testes usam isto)."""
    return ThemedDialog(app, **kwargs)


def _ask(kind: str, title: str, message: str, **kwargs: Any) -> bool:
    app = _app
    vivo = False
    if app is not None:
        with contextlib.suppress(tk.TclError, AttributeError):
            vivo = bool(app.root.winfo_exists())
    if not vivo:
        nativo = {"question": _native.askokcancel, "info": _native.showinfo,
                  "warning": _native.showwarning, "error": _native.showerror}[kind]
        resposta = nativo(title, message)
        return bool(resposta) if kind == "question" else True
    return ThemedDialog(app, kind=kind, message=message, **kwargs).run()


def showinfo(title: str = APP_NAME, message: str = "", **kwargs: Any) -> str:
    _ask("info", title, message, **kwargs)
    return "ok"


def showwarning(title: str = APP_NAME, message: str = "", **kwargs: Any) -> str:
    _ask("warning", title, message, **kwargs)
    return "ok"


def showerror(title: str = APP_NAME, message: str = "", **kwargs: Any) -> str:
    _ask("error", title, message, **kwargs)
    return "ok"


def askokcancel(title: str = APP_NAME, message: str = "", **kwargs: Any) -> bool:
    return _ask("question", title, message, **kwargs)
