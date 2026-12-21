"""Página "Arquivos" (0.20): o histórico como tabela de verdade.

Era uma tabela desenhada com caracteres, 12 colunas, sem como clicar num
trabalho. Agora: 3 números no topo, busca + filtro Todos/Com avisos, uma linha
por trabalho (clique seleciona, duplo clique abre o laudo) e um painel com os
detalhes técnicos do selecionado em pílulas. Medidas do protótipo
(telas-0.20.html, seção 3), em pixels.
"""

from __future__ import annotations

import tkinter as tk
import tkinter.font as tkfont
from pathlib import Path
from typing import Any, Literal

from . import history
from .widgets import (
    RoundedButton,
    RoundedCard,
    RoundedField,
    RoundedScrollbar,
    RoundedSurface,
    SegmentedPill,
    TextPill,
    draw_icon,
    mix,
    trace_var,
)

#: (título, largura mínima em px com o respiro, alinhamento); a coluna 1 (Arquivo) estica.
COLUMNS: tuple[tuple[str, int, Literal["w", "e"]], ...] = (
    ("Quando", 86, "w"), ("Arquivo", 160, "w"), ("Duração", 72, "e"),
    ("Qualidade", 120, "w"), ("Veloc.", 60, "e"), ("Situação", 116, "w"), ("", 80, "e"),
)
#: Respiro de cada lado da célula (10 px no protótipo).
CELL_PAD = 10
#: 8 + botão de 28 + 8 + divisória de 1.
ROW_HEIGHT = 45
PILL_HEIGHT = 22
VISIBLE_ROWS = 6
FILTERS = ("Todos", "Com avisos")
TILE_LABELS = ("Trabalhos", "Velocidade média", "Merecem um olhar")


def _quality(model: str) -> str:
    from .desktop import MODEL_DISPLAY  # aqui para não importar em ciclo

    return MODEL_DISPLAY.get(model, (model or "-",))[0].split(" ")[0]


def _speed(entry: history.HistoryEntry) -> str:
    if entry.status != "ok" or not entry.realtime_factor:
        return "-"
    return f"{entry.realtime_factor:.1f}x".replace(".", ",")


def detail_pills(entry: history.HistoryEntry) -> list[str]:
    """O que era coluna técnica vira pílula no painel de detalhes."""
    if entry.status == "erro":
        return ["Erro: " + (entry.detail or "sem detalhe")]
    pilulas = []
    if entry.model:
        pilulas.append(entry.model)
    if entry.device:
        pilulas.append({"cuda": "GPU (cuda)", "cpu": "CPU"}.get(entry.device, entry.device))
    if entry.coverage is not None:
        pilulas.append(f"Cobertura {entry.coverage * 100:.0f}%")
        pilulas.append("Sem buracos" if not entry.gaps else
                       f"{entry.gaps} buraco{'s' if entry.gaps > 1 else ''} "
                       f"({entry.gap_seconds:.0f} s)")
    if entry.failures:
        pilulas.append(f"{entry.failures} bloco(s) indisponível(is)")
    pilulas.append("Resumo: sim" if entry.summarized else "Resumo: não")
    if entry.confidence is not None:
        palavra = history.confidence_label(entry.confidence).split(" ")[0]
        numero = f"{entry.confidence:.2f}".replace(".", ",")
        pilulas.append(f"Confiança {palavra} ({numero})")
    return pilulas


class StatusPill(TextPill):
    """Pílula da tabela (22 px, como no protótipo), com ícone opcional antes do texto."""

    ICON = 11
    GAP = 5

    def __init__(self, master: tk.Misc, *, text: str, font: Any, icon: str | None = None,
                 **kwargs: Any) -> None:
        self.icon = icon
        super().__init__(master, text=text, font=font, **kwargs)
        extra = self.ICON + self.GAP if icon else 0
        self.configure(width=font.measure(text) + 18 + extra, height=PILL_HEIGHT)

    def redraw(self) -> None:
        RoundedSurface.redraw(self)
        self.delete("texto")
        self.delete("icon")
        largura, altura = max(1, self.winfo_width()), max(1, self.winfo_height())
        if largura <= 1:
            return
        if not self.icon:
            self.create_text(largura / 2, altura / 2, text=self._text, font=self._font,
                             fill=self._fg, tags="texto")
            return
        total = self.ICON + self.GAP + self._font.measure(self._text)
        x0 = (largura - total) / 2
        draw_icon(self, self.icon, x0 + self.ICON / 2, altura / 2, self.ICON, self._fg,
                  width=1.2)
        self.create_text(x0 + self.ICON + self.GAP, altura / 2, text=self._text,
                         font=self._font, fill=self._fg, anchor="w", tags="texto")


class HistoryRow(RoundedSurface):
    """Uma linha da tabela. Clique seleciona; duplo clique abre o laudo.

    É um Canvas arredondado: selecionada, ganha o véu do acento com cantos de
    10 px (as células ficam por cima); embaixo, a divisória fina da tabela.
    """

    def __init__(self, page: FilesPage, master: tk.Misc, entry: history.HistoryEntry) -> None:
        tema = page.app.theme
        super().__init__(master, radius=10, fill=tema.paper, parent_bg=tema.paper,
                         height=ROW_HEIGHT)
        self.page, self.entry = page, entry
        self.grid_propagate(False)
        _configure_columns(self)
        self.rowconfigure(0, weight=1)
        self._labels: list[tk.Label] = []
        self._holders: list[tk.Frame] = []
        texto_sit, self.kind = history.situation(entry)
        valores = [
            history._when(entry.finished_at),
            entry.subject or entry.file_name or "-",
            history._clock(entry.duration) if entry.status == "ok" else "-",
            _quality(entry.model) if entry.status == "ok" else "-",
            _speed(entry),
            texto_sit,
        ]
        self._cells = valores
        for coluna, valor in enumerate(valores):
            _titulo, _largura, ancora = COLUMNS[coluna]
            if coluna in (3, 5) and valor != "-":
                caixa = tk.Frame(self, highlightthickness=0, bd=0)
                caixa.grid(row=0, column=coluna, sticky="ew", padx=CELL_PAD, pady=(0, 1))
                self._holders.append(caixa)
                pilula = StatusPill(
                    caixa, text=valor, font=page.font_pill,
                    icon="check" if coluna == 5 and self.kind == "ok" else None,
                )
                pilula.pack(side="left" if ancora == "w" else "right")
                if coluna == 3:
                    self.quality_pill = pilula
                else:
                    self.status_pill = pilula
                continue
            fonte = page.font_mono if coluna in (2, 4) else page.font_td
            rotulo = tk.Label(self, text=valor, font=fonte, anchor=ancora, bd=0, padx=0)
            rotulo.grid(row=0, column=coluna, sticky="ew", padx=CELL_PAD, pady=(0, 1))
            self._labels.append(rotulo)
            if coluna == 1:
                self.name_label = rotulo
        self.button = RoundedButton(
            self, text="Laudo", command=lambda: page.app._reveal(Path(entry.report_path)),
            font=page.font_button_small, radius=999, padding=(11, 5),
        )
        self.button.configure(height=28)
        self.button.grid(row=0, column=6, sticky="e", padx=CELL_PAD, pady=(0, 1))
        if texto_sit in ("Erro", "Laudo sumiu") or not entry.report_path:
            self.button.configure(state="disabled")
        self._hover = False
        for widget in self._all():
            widget.bind("<Button-1>", lambda _e: self.select(), add="+")
            widget.bind("<Double-Button-1>", lambda _e: page.app.open_history_report(), add="+")
            widget.bind("<Enter>", lambda _e: self._set_hover(True), add="+")
            widget.bind("<Leave>", lambda _e: self._set_hover(False), add="+")

    @property
    def fill(self) -> str:
        """Cor do fundo da linha (véu do acento quando selecionada)."""
        return self._fill

    def _all(self) -> list[tk.Misc]:
        filhos: list[tk.Misc] = [self, *self._labels, *self._holders]
        for caixa in self._holders:
            filhos += caixa.winfo_children()
        return filhos

    def cells(self) -> list[str]:
        return list(self._cells)

    def select(self) -> None:
        self.page.select(self.entry)

    def _set_hover(self, valor: bool) -> None:
        self._hover = valor
        self.paint()

    def redraw(self) -> None:
        super().redraw()
        self.delete("divisoria")
        largura, altura = self.winfo_width(), self.winfo_height()
        if largura > 1:
            tema = self.page.app.theme
            self.create_line(0, altura - 1, largura, altura - 1, tags="divisoria",
                             fill=mix(tema.paper, tema.line, 0.6))

    def paint(self) -> None:
        tema = self.page.app.theme
        selecionada = self.page.selected == self.entry
        fundo = (mix(tema.paper, tema.accent, 0.14 if tema.dark else 0.10) if selecionada
                 else mix(tema.paper, tema.surface, 0.8) if self._hover else tema.paper)
        for rotulo in self._labels:
            rotulo.configure(background=fundo, foreground=tema.ink)
        self.name_label.configure(
            font=self.page.font_name_bold if selecionada else self.page.font_td)
        for caixa in self._holders:
            caixa.configure(background=fundo)
        if hasattr(self, "quality_pill"):
            self.quality_pill.apply_theme(fill=tema.surface, outline=tema.line,
                                          foreground=tema.ink_soft, parent_bg=fundo)
        if hasattr(self, "status_pill"):
            cor, veu = {
                "ok": (tema.accent, 0.14 if tema.dark else 0.11),
                "aviso": (tema.accent_warm, 0.14 if tema.dark else 0.12),
                "erro": (tema.danger, 0.14 if tema.dark else 0.10),
            }[self.kind]
            self.status_pill.apply_theme(
                fill=mix(tema.paper, cor, veu), outline=mix(tema.line, cor, 0.5),
                foreground=cor, parent_bg=fundo,
            )
        self.button.apply_theme(
            fill=tema.button, hover=tema.button_active, foreground=tema.button_text,
            disabled_fg=tema.muted, parent_bg=fundo, border=tema.line,
        )
        self.set_surface(fill=fundo, parent_bg=tema.paper)


def _configure_columns(frame: tk.Misc) -> None:
    for coluna, (_t, largura, _a) in enumerate(COLUMNS):
        frame.columnconfigure(coluna, minsize=largura, weight=1 if coluna == 1 else 0)


class FilesPage:
    def __init__(self, app: Any) -> None:
        self.app = app
        self.rows: list[HistoryRow] = []
        self.selected: history.HistoryEntry | None = None
        self._newest: history.HistoryEntry | None = None
        self.detail_pills: list[StatusPill] = []
        self._plain: list[tk.Frame | tk.Canvas] = []
        #: Quantas linhas cabem antes de rolar (acompanha a altura da janela).
        self._max_rows = VISIBLE_ROWS
        self._build_fonts()
        self.build()

    def _build_fonts(self) -> None:
        """Os tamanhos do protótipo, em pixels (tamanho negativo no Tk)."""
        familia = self.app.font_body.actual("family")
        mono = self.app.font_mono.actual("family")
        self.font_soft = tkfont.Font(family=familia, size=-13)
        self.font_number = tkfont.Font(family=familia, size=-18, weight="bold")
        self.font_segment = tkfont.Font(family=familia, size=-12, weight="bold")
        self.font_th = tkfont.Font(family=familia, size=-11, weight="bold")
        self.font_td = tkfont.Font(family=familia, size=-12)
        self.font_name_bold = tkfont.Font(family=familia, size=-12, weight="bold")
        self.font_mono = tkfont.Font(family=mono, size=-12)
        self.font_pill = tkfont.Font(family=familia, size=-12)
        self.font_button_small = tkfont.Font(family=familia, size=-12, weight="bold")
        self.font_button = tkfont.Font(family=familia, size=-13, weight="bold")
        self.font_detail = tkfont.Font(family=familia, size=-14, weight="bold")

    # ------------------------------------------------------------- montagem --
    def build(self) -> None:
        app = self.app
        tema = app.theme
        card = RoundedCard(app.content, padding=16, radius=16)
        app._cards.append(card)
        self.card = card
        corpo = card.body

        # 3 números
        blocos = tk.Frame(corpo)
        blocos.pack(fill="x", pady=(0, 12))
        self._plain.append(blocos)
        self.tiles: list[tuple[RoundedCard, tk.Label, tk.Label]] = []
        for coluna, rotulo in enumerate(TILE_LABELS):
            blocos.columnconfigure(coluna, weight=1, uniform="tile")
            bloco = RoundedCard(blocos, padding=10, radius=12, fit=True)
            bloco.grid(row=0, column=coluna, sticky="ew", padx=((0, 8), (4, 4), (8, 0))[coluna])
            titulo = tk.Label(bloco.body, text=rotulo, font=self.font_soft, anchor="w",
                              bd=0, padx=2, pady=0)
            titulo.pack(fill="x")
            valor = tk.Label(bloco.body, text="0", font=self.font_number, anchor="w",
                             bd=0, padx=2, pady=0)
            valor.pack(fill="x", pady=(1, 0))
            self.tiles.append((bloco, titulo, valor))

        # busca + filtro
        topo = tk.Frame(corpo)
        topo.pack(fill="x", pady=(0, 8))
        self._plain.append(topo)
        self.search_var = tk.StringVar(value="")
        self.search_field = RoundedField(topo, height=32, radius=11, padding=(11, 4),
                                         parent_bg=tema.paper, icon="search",
                                         icon_color=tema.ink_soft)
        self.search_field._outline_width = 1.5
        self.search_field.configure(width=180)
        self.search_field.pack(side="left")
        self.search_entry = tk.Entry(self.search_field, textvariable=self.search_var,
                                     font=self.font_soft, bd=0, highlightthickness=0,
                                     relief="flat")
        self.search_field.attach(self.search_entry)
        self.search_hint = tk.Label(self.search_field, text="Procurar por nome...",
                                    font=self.font_soft, anchor="w", bd=0, padx=0)
        self.search_hint.bind("<Button-1>", lambda _e: self.search_entry.focus_set())
        self._place_hint()
        self.filter_var = tk.StringVar(value=FILTERS[0])
        self.filter = SegmentedPill(topo, options=list(FILTERS), values=list(FILTERS),
                                    variable=self.filter_var, font=self.font_segment,
                                    height=36, parent_bg=tema.paper, item_padx=14)
        self.filter.configure(width=round(self.filter.natural_width()))
        self.filter.pack(side="right")
        app._segmented.append(self.filter)
        trace_var(self.filter, self.search_var, self._search_changed)
        trace_var(self.filter, self.filter_var, lambda *_a: self.refresh())

        # tabela: cabeçalho + linhas roláveis
        self.header = tk.Frame(corpo, height=28)
        self.header.pack(fill="x")
        self.header.grid_propagate(False)
        _configure_columns(self.header)
        self.header.rowconfigure(0, weight=1)
        self._plain.append(self.header)
        self.header_labels = []
        for coluna, (header_title, _l, ancora) in enumerate(COLUMNS):
            header_label = tk.Label(self.header, text=header_title, font=self.font_th, anchor=ancora,
                                    bd=0, padx=0)
            header_label.grid(row=0, column=coluna, sticky="ew", padx=CELL_PAD)
            self.header_labels.append(header_label)
        self.header_line = tk.Frame(corpo, height=1)
        self.header_line.pack(fill="x")
        app._dividers.append(self.header_line)

        moldura = tk.Frame(corpo)
        moldura.pack(fill="x")
        self._table_frame = moldura
        corpo.bind("<Configure>", lambda _e: self._fit_rows(), add="+")
        moldura.columnconfigure(0, weight=1)
        self._plain.append(moldura)
        self.canvas = tk.Canvas(moldura, height=ROW_HEIGHT * VISIBLE_ROWS, highlightthickness=0,
                                bd=0, yscrollincrement=ROW_HEIGHT)
        self.canvas.grid(row=0, column=0, sticky="nsew")
        self._plain.append(self.canvas)
        self.table = tk.Frame(self.canvas)
        self._window = self.canvas.create_window((0, 0), window=self.table, anchor="nw")
        self._plain.append(self.table)
        self.table.bind("<Configure>", lambda _e: self._resize())
        self.canvas.bind("<Configure>", lambda e: self.canvas.itemconfigure(
            self._window, width=e.width))
        self.scroll = RoundedScrollbar(moldura, orient="vertical", command=self.canvas.yview,
                                       background=tema.paper)
        self.scroll.grid(row=0, column=1, sticky="ns")
        app._scrollbars.append(self.scroll)
        self.canvas.configure(yscrollcommand=self.scroll.set)

        # detalhes do selecionado: nome, legenda e as pílulas técnicas
        self.detail_card = RoundedCard(corpo, padding=12, radius=12, fit=True)
        self.detail_card.pack(fill="x", pady=(12, 0))
        dentro = self.detail_card.body
        self.detail_top = tk.Frame(dentro)
        self.detail_top.pack(fill="x", padx=2)
        self._detail_frames = [self.detail_top]
        self.detail_name = tk.Label(self.detail_top, text="", font=self.font_detail,
                                    anchor="w", bd=0, padx=0)
        self.detail_name.pack(side="left")
        self.detail_caption = tk.Label(self.detail_top, text="Detalhes do selecionado",
                                       font=self.font_soft, anchor="e", bd=0, padx=0)
        self.detail_caption.pack(side="right")
        self.pills_frame = tk.Frame(dentro)
        self.pills_frame.pack(fill="x", padx=2, pady=(8, 0))
        self._detail_frames.append(self.pills_frame)
        #: Convite / "nada com esse filtro", no lugar das pílulas.
        self.message = tk.Label(dentro, text="", font=self.font_soft, anchor="w",
                                justify="left", bd=0, padx=0)
        dentro.bind("<Configure>", lambda e: self.message.configure(
            wraplength=max(100, e.width - 4)), add="+")

        # rodapé
        fileira = tk.Frame(corpo)
        fileira.pack(fill="x", pady=(12, 0))
        self._plain.append(fileira)
        self.button_open = RoundedButton(fileira, text="Abrir o laudo",
                                         command=app.open_history_report,
                                         font=self.font_button, icon="doc", radius=999,
                                         padding=(14, 7))
        self.button_open.configure(height=32)
        self.button_open.pack(side="left")
        self.button_clear = RoundedButton(fileira, text="Limpar o histórico",
                                          command=app.clear_history, font=self.font_button,
                                          radius=999, padding=(14, 7))
        self.button_clear.configure(height=32)
        self.button_clear.pack(side="left", padx=(8, 0))
        app._buttons += [self.button_open, self.button_clear]
        self.apply_theme()

    def _place_hint(self) -> None:
        if self.search_var.get():
            self.search_hint.place_forget()
        else:
            # Onde o texto digitado começa (respiro de 11 + espaço do ícone).
            self.search_hint.place(x=37, rely=0.5, anchor="w")

    def _fit_rows(self) -> None:
        """A tabela cresce até onde o cartão deixa; o resto rola (o protótipo não tem sobra)."""
        corpo = self.card.body
        usado = 0
        for filho in corpo.pack_slaves():
            if filho is self._table_frame:
                continue
            pady = filho.pack_info().get("pady", 0)
            folga = sum(pady) if isinstance(pady, tuple) else int(pady) * 2
            usado += filho.winfo_reqheight() + folga
        cabem = max(VISIBLE_ROWS, (corpo.winfo_height() - usado) // ROW_HEIGHT)
        if cabem != self._max_rows:
            self._max_rows = cabem
            self._resize()

    def _resize(self) -> None:
        self.canvas.configure(scrollregion=(0, 0, 0, self.table.winfo_reqheight()))
        altura = min(len(self.rows), self._max_rows) * ROW_HEIGHT
        self.canvas.configure(height=max(ROW_HEIGHT, altura))
        # Sem o que rolar, a barra some e a tabela usa a largura toda.
        if len(self.rows) > self._max_rows:
            self.scroll.grid()
        else:
            self.scroll.grid_remove()

    def scroll_wheel(self, unidades: int) -> None:
        self.canvas.yview_scroll(1 if unidades > 0 else -1, "units")

    # ---------------------------------------------------------------- dados --
    def _filtered(self, entradas: list[history.HistoryEntry]) -> list[history.HistoryEntry]:
        busca = self.search_var.get().strip().casefold()
        so_avisos = self.filter_var.get() == FILTERS[1]
        saida = []
        for entrada in reversed(entradas):
            nome = (entrada.subject or entrada.file_name).casefold()
            if busca and busca not in nome and busca not in entrada.file_name.casefold():
                continue
            if so_avisos and history.situation(entrada)[1] == "ok":
                continue
            saida.append(entrada)
        return saida

    def refresh(self) -> None:
        todas = history.load()
        for (_b, _t, valor), texto in zip(self.tiles, history.summary_numbers(todas),
                                          strict=True):
            valor.configure(text=texto)
        for linha in self.rows:
            linha.destroy()
        self.rows = [HistoryRow(self, self.table, e) for e in self._filtered(todas)]
        for linha in self.rows:
            linha.pack(fill="x")
        self.canvas.yview_moveto(0)
        self._resize()
        visiveis = [r.entry for r in self.rows]
        # Trabalho novo chegou: ele vira o selecionado (é o que se quer ver).
        mais_novo = todas[-1] if todas else None
        if mais_novo != self._newest:
            self._newest = mais_novo
            self.selected = mais_novo
        if self.selected not in visiveis:
            self.selected = visiveis[0] if visiveis else None
        self._paint_rows()
        self._show_detail(todas)

    def select(self, entrada: history.HistoryEntry) -> None:
        self.selected = entrada
        self._paint_rows()
        self._show_detail(history.load())

    def _paint_rows(self) -> None:
        for linha in self.rows:
            linha.paint()

    def _show_detail(self, todas: list[history.HistoryEntry]) -> None:
        for pilula in self.detail_pills:
            pilula.destroy()
        self.detail_pills = []
        entrada = self.selected
        if entrada is None:
            self.detail_top.pack_forget()
            self.pills_frame.pack_forget()
            self.message.configure(text=(
                "Nenhum trabalho ainda. Assim que o primeiro terminar, ele aparece aqui, "
                "com duração, qualidade, velocidade, cobertura e confiança."
                if not todas else "Nenhum trabalho com esse filtro."))
            self.message.pack(fill="x", padx=2)
            self.button_open.configure(state="disabled" if not todas else "normal")
            self.detail_card.fit_now()
            return
        self.message.pack_forget()
        self.detail_top.pack(fill="x", padx=2)
        self.pills_frame.pack(fill="x", padx=2, pady=(8, 0))
        self.button_open.configure(state="normal")
        self.detail_name.configure(text=entrada.subject or entrada.file_name)
        for texto in detail_pills(entrada):
            pilula = StatusPill(self.pills_frame, text=texto, font=self.font_pill)
            pilula.pack(side="left", padx=(0, 8))
            self.detail_pills.append(pilula)
        self._paint_detail_pills()
        self.detail_card.fit_now()

    def _paint_detail_pills(self) -> None:
        tema = self.app.theme
        for pilula in self.detail_pills:
            if pilula._text.startswith("Confiança"):
                veu = 0.14 if tema.dark else 0.11
                pilula.apply_theme(fill=mix(tema.paper, tema.accent, veu),
                                   outline=mix(tema.line, tema.accent, 0.5),
                                   foreground=tema.accent, parent_bg=tema.surface)
            else:
                pilula.apply_theme(fill=tema.surface, outline=tema.line,
                                   foreground=tema.ink_soft, parent_bg=tema.surface)

    def tile_values(self) -> list[tuple[str, str]]:
        return [(t.cget("text"), v.cget("text")) for _b, t, v in self.tiles]

    # ----------------------------------------------------------------- tema --
    def _search_changed(self, *_args: str) -> None:
        self._place_hint()
        self.refresh()

    def apply_theme(self) -> None:
        tema = self.app.theme
        for widget in self._plain:
            widget.configure(background=tema.paper)
        for rotulo in self.header_labels:
            rotulo.configure(background=tema.paper, foreground=tema.ink_soft)
        for bloco, titulo, valor in self.tiles:
            bloco.apply_theme(fill=tema.surface, outline=tema.line, parent_bg=tema.paper)
            titulo.configure(background=tema.surface, foreground=tema.ink_soft)
            valor.configure(background=tema.surface, foreground=tema.ink)
        self.tiles[2][2].configure(foreground=tema.accent_warm)
        self.search_field.apply_theme(fill=tema.surface, outline=tema.line,
                                      parent_bg=tema.paper, icon_color=tema.ink_soft)
        self.search_hint.configure(background=tema.surface, foreground=tema.ink_soft)
        self.search_entry.configure(
            background=tema.surface, foreground=tema.ink, insertbackground=tema.accent,
            selectbackground=tema.selection, selectforeground=tema.selection_text,
        )
        self.detail_card.apply_theme(fill=tema.surface, outline=tema.line, parent_bg=tema.paper)
        for quadro in self._detail_frames:
            quadro.configure(background=tema.surface)
        self.detail_name.configure(background=tema.surface, foreground=tema.ink)
        self.detail_caption.configure(background=tema.surface, foreground=tema.ink_soft)
        self.message.configure(background=tema.surface, foreground=tema.ink_soft)
        self._paint_rows()
        self._paint_detail_pills()
