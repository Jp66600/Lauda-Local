"""Página "Ajuda" (0.20): o passo a passo em cartões, não em texto corrido.

Era um texto longo em fonte de máquina de escrever, com numeração e recuos
feitos à mão. Agora: 4 cartões de passo (número em selo + ícone da etapa),
"O que você recebe" com a extensão em pílula mono e "Bom saber" em cartões
com um ponto colorido. Rola com a roda do mouse quando a janela é baixa.
"""

from __future__ import annotations

import tkinter as tk
from typing import Any

from .widgets import RoundedCard, RoundedScrollbar, StepBadge, TextPill, draw_icon, mix

#: (ícone, título, texto) de cada passo.
STEPS = (
    ("cloud", "Escolher o arquivo", "Arraste para a área tracejada ou clique nela."),
    ("folder", "Conferir a pasta", "Já vem preenchida; pode deixar assim."),
    ("sliders", "Ligar recursos", "Opcional: idioma, falantes, legendas."),
    ("check", "Processar", "Acompanhe nas etapas; o laudo abre no fim."),
)
OUTPUTS = (
    (".report.txt", "O laudo completo: dados do arquivo, qualidade, idioma e transcrição"),
    (".transcript.txt", "Só o texto corrido, para copiar e colar"),
    (".data.json", "Os mesmos dados em formato de programa"),
    (".srt", "A legenda pronta para o player"),
    (".vtt", "A mesma legenda no formato da web, se você ligar a opção"),
)
#: (campo do tema com a cor do ponto, texto)
TIPS = (
    ("accent", "Nada do seu arquivo sai do computador. Nunca."),
    ("accent_warm", "A primeira vez demora mais: o modelo está sendo baixado. "
                    "Da segunda em diante, funciona sem internet."),
    ("accent", "Suas escolhas ficam guardadas. Para zerar, use \"Restaurar padrões\" "
               "em Configurações."),
    ("accent", "Se algo não puder ser feito, o laudo escreve o motivo em vez de omitir. "
               "Procure por [INDISPONÍVEL]."),
)


class Dot(tk.Canvas):
    """Ponto colorido de 8 px (marcador do "Bom saber")."""

    def __init__(self, master: tk.Misc, color: str, background: str) -> None:
        super().__init__(master, width=8, height=8, highlightthickness=0, bd=0,
                         background=background)
        self.color = color
        self.paint(color, background)

    def paint(self, color: str, background: str) -> None:
        self.color = color
        self.configure(background=background)
        self.delete("all")
        self.create_oval(0, 0, 7, 7, fill=color, outline=color)


class StepCard(RoundedCard):
    def __init__(self, master: tk.Misc, app: Any, numero: int, icone: str, titulo: str,
                 texto: str) -> None:
        super().__init__(master, padding=12, radius=12, fit=True)
        self.title, self.icon = titulo, icone
        topo = tk.Frame(self.body)
        topo.pack(fill="x", padx=2)
        self.top = topo
        # Selo quadrado de cantos 8 (o .num do protótipo), não redondo.
        self.badge = StepBadge(topo, number=numero, size=26, font=app.font_badge)
        self.badge.set_surface(radius=8)
        self.badge.pack(side="left")
        self.icon_canvas = tk.Canvas(topo, width=16, height=16, highlightthickness=0, bd=0)
        self.icon_canvas.pack(side="left", padx=(8, 0))
        self.title_label = tk.Label(self.body, text=titulo, font=app.font_step, anchor="w",
                                    justify="left")
        self.title_label.pack(fill="x", padx=2, pady=(8, 0))
        self.text_label = tk.Label(self.body, text=texto, font=app.font_body, anchor="w",
                                   justify="left", wraplength=150)
        self.text_label.pack(fill="x", padx=2, pady=(8, 0))
        self.body.bind("<Configure>", self._wrap, add="+")

    def _wrap(self, e: tk.Event) -> None:
        for rotulo in (self.title_label, self.text_label):
            rotulo.configure(wraplength=max(80, e.width - 6))

    def paint(self, t: Any) -> None:
        self.apply_theme(fill=t.surface, outline=t.line, parent_bg=t.paper)
        self.top.configure(background=t.surface)
        # --veil do protótipo: papel com 11% (claro) ou 14% (escuro) de destaque.
        veu = 0.14 if t.dark else 0.11
        self.badge.apply_theme(fill=mix(t.paper, t.accent, veu), foreground=t.accent,
                               parent_bg=t.surface)
        self.icon_canvas.configure(background=t.surface)
        self.icon_canvas.delete("all")
        # 15 px de ícone, como o .ico do protótipo.
        draw_icon(self.icon_canvas, self.icon, 8, 8, 15 * 19 / 24, t.accent, width=1.75)
        self.title_label.configure(background=t.surface, foreground=t.ink)
        self.text_label.configure(background=t.surface, foreground=t.ink_soft)


class HelpPage:
    def __init__(self, app: Any) -> None:
        self.app = app
        self.steps: list[StepCard] = []
        self.output_pills: list[TextPill] = []
        self.tip_dots: list[Dot] = []
        self._rows: list[tuple[RoundedCard, list[tk.Label], list[tk.Frame]]] = []
        self._tips: list[tuple[RoundedCard, Dot, tk.Label, str]] = []
        self._titles: list[tk.Label] = []
        self.build()

    def build(self) -> None:
        app = self.app
        card = RoundedCard(app.content, padding=16, radius=16)
        app._cards.append(card)
        self.card = card
        card.body.columnconfigure(0, weight=1)
        card.body.rowconfigure(0, weight=1)

        self.canvas = tk.Canvas(card.body, highlightthickness=0, bd=0, yscrollincrement=1)
        self.canvas.grid(row=0, column=0, sticky="nsew")
        self.scroll = RoundedScrollbar(card.body, orient="vertical", command=self.canvas.yview,
                                       background=app.theme.paper)
        self.scroll.grid(row=0, column=1, sticky="ns")
        app._scrollbars.append(self.scroll)
        self.canvas.configure(yscrollcommand=self.scroll.set)
        self.inner = tk.Frame(self.canvas)
        janela = self.canvas.create_window((0, 0), window=self.inner, anchor="nw")
        self.inner.bind("<Configure>", lambda _e: self.canvas.configure(
            scrollregion=self.canvas.bbox("all")))
        self.canvas.bind("<Configure>", lambda e: self.canvas.itemconfigure(
            janela, width=e.width - 4))
        corpo = self.inner
        corpo.columnconfigure(0, weight=1)

        self.title_label = self._title(corpo, "Como usar em 4 passos", 0)
        passos = tk.Frame(corpo)
        passos.grid(row=1, column=0, sticky="ew")
        self._frames = [passos]
        for coluna, (icone, titulo, texto) in enumerate(STEPS):
            passos.columnconfigure(coluna, weight=1, uniform="passo")
            cartao = StepCard(passos, app, coluna + 1, icone, titulo, texto)
            cartao.grid(row=0, column=coluna, sticky="nsew", padx=(0 if coluna == 0 else 12, 0))
            self.steps.append(cartao)

        self._title(corpo, "O que você recebe", 2, top=16)
        linha = 3
        for extensao, texto in OUTPUTS:
            # .row.on do protótipo: 8 px em cima/embaixo, 12 dos lados, cantos 11.
            caixa = RoundedCard(corpo, padding=8, radius=11, fit=True)
            caixa.grid(row=linha, column=0, sticky="ew", pady=(0, 8))
            linha += 1
            pilula = TextPill(caixa.body, text=extensao, font=app.font_mono_small)
            # Pílula de 22 px de altura e 9 px de folga em cada lado.
            pilula.configure(width=app.font_mono_small.measure(extensao) + 18, height=22)
            pilula.pack(side="left", padx=(4, 0))
            rotulo = tk.Label(caixa.body, text=texto, font=app.font_body, anchor="w",
                              justify="left")
            rotulo.pack(side="left", padx=(8, 0), fill="x")
            self.output_pills.append(pilula)
            self._rows.append((caixa, [rotulo], []))

        self._title(corpo, "Bom saber", linha, top=8)
        linha += 1
        for campo, texto in TIPS:
            # .sub do protótipo: 12 px em cima/embaixo, 14 dos lados, cantos 12.
            caixa = RoundedCard(corpo, padding=12, radius=12, fit=True)
            caixa.grid(row=linha, column=0, sticky="ew", pady=(0, 8))
            linha += 1
            ponto = Dot(caixa.body, getattr(app.theme, campo), app.theme.surface)
            # 1 px abaixo do meio da caixa: o centro fica na altura das minúsculas.
            ponto.pack(side="left", padx=(2, 8), pady=(2, 0))
            rotulo = tk.Label(caixa.body, text=texto, font=app.font_body, anchor="w",
                              justify="left", wraplength=640, bd=0, pady=0)
            rotulo.pack(side="left", fill="x")
            def resize_tip(event: tk.Event, label: tk.Label = rotulo) -> None:
                label.configure(wraplength=max(120, event.width - 24))

            caixa.body.bind("<Configure>", resize_tip, add="+")
            self.tip_dots.append(ponto)
            self._tips.append((caixa, ponto, rotulo, campo))

        app.nav.add(card, "Ajuda", "help")
        self.apply_theme()

    def _title(self, corpo: tk.Frame, texto: str, linha: int, top: int = 0) -> tk.Label:
        rotulo = tk.Label(corpo, text=texto, font=self.app.font_step, anchor="w")
        rotulo.grid(row=linha, column=0, sticky="w", pady=(top, 8))
        self._titles.append(rotulo)
        return rotulo

    def scroll_wheel(self, unidades: int) -> None:
        self.canvas.yview_scroll(unidades * 16, "units")

    def all_texts(self) -> list[str]:
        textos = [r.cget("text") for r in self._titles]
        for cartao in self.steps:
            textos += [cartao.title_label.cget("text"), cartao.text_label.cget("text")]
        textos += [r.cget("text") for _c, rotulos, _f in self._rows for r in rotulos]
        textos += [r.cget("text") for _c, _p, r, _k in self._tips]
        return textos

    def apply_theme(self) -> None:
        t = self.app.theme
        # A trilha fica no papel do cartão (o laço geral do app a pinta com o
        # fundo das caixas de texto, que no escuro aparece como uma faixa).
        self.scroll.apply_theme(thumb=mix(t.paper, t.ink_soft, 0.55), background=t.paper)
        for widget in (self.canvas, self.inner, *self._frames, *self._titles):
            widget["background"] = t.paper
        for rotulo in self._titles:
            rotulo.configure(foreground=t.ink)
        for cartao in self.steps:
            cartao.paint(t)
        for (caixa, rotulos, _f), pilula in zip(self._rows, self.output_pills, strict=True):
            caixa.apply_theme(fill=t.surface, outline=t.line, parent_bg=t.paper)
            pilula.apply_theme(fill=t.surface, outline=t.line, foreground=t.ink_soft,
                               parent_bg=t.surface)
            for rotulo in rotulos:
                rotulo.configure(background=t.surface, foreground=t.ink)
        for indice, (caixa, ponto, rotulo, campo) in enumerate(self._tips):
            cor = getattr(t, campo)
            # Só o primeiro (a privacidade) ganha a borda tingida, como no protótipo.
            borda = mix(t.line, cor, 0.5) if indice == 0 else t.line
            caixa.apply_theme(fill=t.surface, outline=borda, parent_bg=t.paper)
            ponto.paint(cor, t.surface)
            rotulo.configure(background=t.surface, foreground=t.ink)
