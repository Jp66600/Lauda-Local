"""Página "Registro" (0.20): hora discreta, nível em pílula, filtro e estado vazio.

Era uma caixa de texto vazia com uma frase no canto. Cada linha do log chega
como "HH:MM:SS  Nível  mensagem" (ver `QueueLogHandler`); aqui ela vira hora
apagada + pílula Info/Aviso/Erro + mensagem. A pílula é desenhada no próprio
`tk.Text`: o miolo é uma tag com fundo e as duas pontas são imagens de meia-lua
(Pillow 4×), assim 2000 linhas não viram 2000 widgets.
"""

from __future__ import annotations

import re
import tkinter as tk
import tkinter.font as tkfont
from typing import Any

from PIL import Image, ImageDraw, ImageTk

from .widgets import IconBadge, RoundedButton, SegmentedPill, TextPill, _hex_to_rgb, mix

LINE = re.compile(r"^(\d{2}:\d{2}:\d{2})  (Info|Aviso|Erro)  (.*)$", re.S)
#: nível -> (tag, campo do tema com a cor)
LEVELS = {"Info": ("nivel_info", "ink_soft"), "Aviso": ("nivel_aviso", "accent_warm"),
          "Erro": ("nivel_erro", "danger")}
FILTERS = ("Tudo", "Avisos", "Erros")
FILTER_LEVELS = {"Tudo": None, "Avisos": "Aviso", "Erros": "Erro"}


def _cap(height: int, fill: str, background: str, left: bool, master: tk.Misc) -> Any:
    """Meia-lua de uma ponta da pílula, na altura exata da linha."""
    escala = 4
    largura = max(1, height // 2)
    base = Image.new("RGB", (largura * escala, height * escala), _hex_to_rgb(background))
    desenho = ImageDraw.Draw(base)
    x0 = 0 if left else -largura * escala
    desenho.ellipse((x0, 0, x0 + height * escala - 1, height * escala - 1),
                    fill=_hex_to_rgb(fill))
    return ImageTk.PhotoImage(base.resize((largura, height), Image.LANCZOS), master=master)


class LogView:
    def __init__(self, app: Any, parent: tk.Misc) -> None:
        self.app = app
        self._images: dict[str, tuple[Any, Any]] = {}
        topo = tk.Frame(parent)
        topo.pack(fill="x", pady=(0, 10))
        self.top = topo
        self.filter_var = tk.StringVar(value=FILTERS[0])
        self.filter = SegmentedPill(topo, options=list(FILTERS), values=list(FILTERS),
                                    variable=self.filter_var, font=app.font_bold, height=34,
                                    parent_bg=app.theme.paper)
        self.filter.configure(width=270)
        self.filter.pack(side="left")
        app._segmented.append(self.filter)
        self.filter_var.trace_add("write", lambda *_a: self.render())
        self.stage_pill = TextPill(topo, text="", font=app.font_small)

        self.frame, self.text = app._text_area(parent)
        # Sem espaçamento: o fundo da tag cobriria o respiro e a pílula ficaria
        # mais alta que as pontas. O respiro vem de uma linha fina ("gap").
        self.text.configure(spacing1=0, spacing3=0, wrap="none")
        self.text.tag_configure("gap", font=tkfont.Font(size=-5))
        self._tabs()

        # Estado vazio: selo + frase, por cima da área de texto.
        self.empty = tk.Frame(self.frame)
        self.badge = IconBadge(self.empty, icon="sliders", color=app.theme.accent,
                               paper=app.theme.preview_bg, line=app.theme.line,
                               parent_bg=app.theme.preview_bg)
        self.badge.pack()
        self.empty_title = tk.Label(self.empty, text="Nada rodando agora", font=app.font_step)
        self.empty_title.pack(pady=(10, 2))
        self.empty_text = tk.Label(
            self.empty, text="Durante um trabalho, cada etapa aparece aqui na hora "
                             "em que acontece.", font=app.font_body)
        self.empty_text.pack()

        fileira = tk.Frame(parent)
        fileira.pack(fill="x", pady=(12, 0))
        self.row = fileira
        self.button_folder = RoundedButton(fileira, text="Abrir a pasta dos logs",
                                           command=app.open_log_folder, font=app.font_bold,
                                           icon="folder", radius=999)
        self.button_folder.pack(side="left")
        self.button_copy = RoundedButton(fileira, text="Copiar o registro",
                                         command=app.copy_log, font=app.font_bold,
                                         icon="copy", radius=999)
        self.button_copy.pack(side="left", padx=(8, 0))
        app._buttons += [self.button_folder, self.button_copy]
        app._panels += [topo, fileira]

    def _tabs(self) -> None:
        fonte = self.app.font_mono_small
        hora = fonte.measure("00:00:00") + 14
        pilula = self._height() + fonte.measure(" Aviso ") + 14
        self.text.configure(tabs=(hora, hora + pilula))

    def _height(self) -> int:
        return int(self.app.font_mono.metrics("linespace"))

    # ------------------------------------------------------------- conteúdo --
    def _visible(self, linha: str) -> bool:
        alvo = FILTER_LEVELS.get(self.filter_var.get())
        if alvo is None:
            return True
        achado = LINE.match(linha)
        return achado is not None and achado.group(2) == alvo

    def _insert(self, linha: str) -> None:
        texto = self.text
        achado = LINE.match(linha)
        if achado is None:
            texto.insert("end", linha + "\n")
            return
        hora, nivel, mensagem = achado.groups()
        tag = LEVELS[nivel][0]
        esquerda, direita = self._images[nivel]
        texto.insert("end", hora, "hora")
        texto.insert("end", "\t")
        texto.image_create("end", image=esquerda, align="center")
        texto.insert("end", f" {nivel} ", tag)
        texto.image_create("end", image=direita, align="center")
        texto.insert("end", "\t" + mensagem + "\n")
        texto.insert("end", "\n", "gap")

    def append(self, linha: str) -> None:
        if not self._visible(linha):
            return
        texto = self.text
        no_fim = texto.yview()[1] > 0.999
        texto.configure(state="normal")
        self._insert(linha)
        texto.configure(state="disabled")
        if no_fim:
            texto.see("end")
        self._paint_empty()

    def render(self) -> None:
        texto = self.text
        texto.configure(state="normal")
        texto.delete("1.0", "end")
        for linha in self.app._log_lines:
            if self._visible(linha):
                self._insert(linha)
        texto.configure(state="disabled")
        texto.see("end")
        self._paint_empty()

    def _paint_empty(self) -> None:
        vazio = not self.text.get("1.0", "end-1c").strip()
        if vazio:
            filtrado = bool(self.app._log_lines)
            self.empty_title.configure(
                text="Nada com esse filtro" if filtrado else "Nada rodando agora")
            self.empty_text.configure(
                text="Troque para \"Tudo\" para ver todas as linhas." if filtrado else
                "Durante um trabalho, cada etapa aparece aqui na hora em que acontece.")
            self.empty.place(relx=0.5, rely=0.45, anchor="center")
        else:
            self.empty.place_forget()

    def set_stage(self, texto: str | None) -> None:
        if not texto:
            self.stage_pill.pack_forget()
            return
        pilula = self.stage_pill
        pilula._text = texto
        pilula.configure(width=self.app.font_small.measure(texto) + 20)
        pilula.redraw()
        if not pilula.winfo_manager():
            pilula.pack(side="right")

    # ----------------------------------------------------------------- tema --
    def apply_theme(self) -> None:
        app, t = self.app, self.app.theme
        fundo = t.preview_bg
        for nivel, (tag, campo) in LEVELS.items():
            cor = getattr(t, campo)
            veu = mix(fundo, cor, 0.16)
            self.text.tag_configure(tag, background=veu, foreground=cor,
                                    font=app.font_mono_small)
            altura = self._height()
            self._images[nivel] = (_cap(altura, veu, fundo, True, self.text),
                                   _cap(altura, veu, fundo, False, self.text))
        self.text.tag_configure("hora", foreground=mix(t.preview_fg, fundo, 0.45),
                                font=app.font_mono_small)
        for widget in (self.top, self.row):
            widget.configure(background=t.paper)
        self.stage_pill.apply_theme(fill=mix(t.paper, t.accent, 0.14),
                                    outline=mix(t.line, t.accent, 0.5), foreground=t.accent,
                                    parent_bg=t.paper)
        self.empty.configure(background=fundo)
        self.badge.apply_theme(color=t.accent, paper=fundo, line=t.line, parent_bg=fundo)
        self.empty_title.configure(background=fundo, foreground=t.ink)
        self.empty_text.configure(background=fundo, foreground=t.ink_soft)
        self.render()
