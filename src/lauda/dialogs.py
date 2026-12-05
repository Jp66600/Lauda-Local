"""Avisos no visual do Lauda, no lugar da caixa nativa do sistema.

A caixa do `tkinter.messagebox` ignora o tema (fica cinza no modo escuro),
desenha botões quadrados e, no Linux, escreve "Cancel" em inglês. Aqui a
janela segue a identidade da 0.20: cartão arredondado, selo de ícone na cor do
tipo, título curto + explicação, caminho numa caixa mono e botões em pílula.

As funções têm os mesmos nomes do `messagebox` (`showinfo`, `showwarning`,
`showerror`, `askokcancel`): o `desktop.py` só troca o import, e quem já
substituía essas funções em teste continua funcionando. O que é novo vem por
palavra-chave: `heading` (título em negrito), `detail` (caminho), `ok`,
`cancel` e `danger` (botão vermelho para ação que apaga coisa).

Antes de o app abrir (ou sem app ligado), cai na caixa do sistema.
"""

from __future__ import annotations

import contextlib
import tkinter as tk
from tkinter import messagebox as _native
from typing import Any

from . import APP_NAME
from .theme import apply_titlebar
from .widgets import IconBadge, RoundedButton, RoundedCard, mix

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

WIDTH = 440      # largura do texto dentro do cartão
_app: Any = None


def bind(app: Any) -> None:
    """Liga os avisos à janela do app (tema, fontes e janela-mãe)."""
    global _app
    _app = app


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
        self.result: bool | None = None
        self.title(APP_NAME)
        self.resizable(False, False)
        self.configure(background=theme.canvas)
        with contextlib.suppress(tk.TclError):
            self.transient(app.root)
        apply_titlebar(self, theme.dark)

        icone, campo = KINDS.get(kind, KINDS["info"])
        self.badge_icon = icone
        self.badge_color = getattr(theme, campo)

        self.card = RoundedCard(self, padding=18, radius=16)
        self.card.apply_theme(fill=theme.paper, outline=theme.line, parent_bg=theme.canvas)
        self.card.pack(fill="both", expand=True, padx=12, pady=12)
        corpo = self.card.body
        corpo.columnconfigure(1, weight=1)

        self.badge = IconBadge(
            corpo, icon=icone, color=self.badge_color, paper=theme.paper,
            line=theme.line, parent_bg=theme.paper,
        )
        self.badge.grid(row=0, column=0, rowspan=3, sticky="n", padx=(0, 14))

        self.heading_label = tk.Label(
            corpo, text=heading or DEFAULT_HEADINGS.get(kind, "Aviso"), font=app.font_step,
            background=theme.paper, foreground=theme.ink, anchor="w", justify="left",
            wraplength=WIDTH,
        )
        self.heading_label.grid(row=0, column=1, sticky="w")
        self.message_label = tk.Label(
            corpo, text=message, font=app.font_body, background=theme.paper,
            foreground=theme.ink_soft, anchor="w", justify="left", wraplength=WIDTH,
        )
        self.message_label.grid(row=1, column=1, sticky="w", pady=(4, 0))

        self.detail_label: tk.Label | None = None
        self._detail_box: RoundedCard | None = None
        if detail:
            caixa = RoundedCard(corpo, padding=8, radius=8)
            caixa.apply_theme(fill=theme.surface, outline=theme.line, parent_bg=theme.paper)
            caixa.grid(row=2, column=1, sticky="ew", pady=(10, 0))
            self.detail_label = tk.Label(
                caixa.body, text=detail, font=app.font_mono_small, background=theme.surface,
                foreground=theme.ink, anchor="w", justify="left", wraplength=WIDTH - 20,
            )
            self.detail_label.pack(fill="x")
            self._detail_box = caixa

        botoes = tk.Frame(corpo, background=theme.paper)
        botoes.grid(row=3, column=0, columnspan=2, sticky="e", pady=(18, 0))
        self.cancel_button: RoundedButton | None = None
        if cancel:
            self.cancel_button = RoundedButton(
                botoes, text=cancel, command=lambda: self._press(False), font=app.font_bold,
                radius=999, fill=theme.button, hover=theme.button_active,
                foreground=theme.button_text, disabled_fg=theme.muted,
                parent_bg=theme.paper, border=theme.line,
            )
            self.cancel_button.pack(side="left", padx=(0, 8))
        cor = theme.danger if danger else theme.primary
        self.ok_button = RoundedButton(
            botoes, text=ok or "Entendi", command=lambda: self._press(True),
            font=app.font_bold, radius=999, fill=cor,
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
                width=WIDTH, height=self.detail_label.winfo_reqheight() + 16
            )
            self.update_idletasks()
        corpo = self.card.body
        self.card.configure(
            width=corpo.winfo_reqwidth() + 2 * self.card._padding,
            height=corpo.winfo_reqheight() + 2 * self.card._padding,
        )

    # ------------------------------------------------------------ respostas --
    def _on_escape(self, _event: tk.Event | None) -> str:
        # Sem pergunta, Esc só fecha; com pergunta, é "não".
        self._press(self.cancel_button is None)
        return "break"

    def _on_return(self, _event: tk.Event | None) -> str:
        self._press(True)
        return "break"

    def _press(self, aceitou: bool) -> None:
        self.result = aceitou
        with contextlib.suppress(tk.TclError):
            self.grab_release()
        self.destroy()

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
