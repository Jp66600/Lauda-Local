"""Página "Arquivos" (0.20): o histórico como tabela de verdade.

Era uma tabela desenhada com caracteres, 12 colunas, sem como clicar num
trabalho. Agora: 3 números no topo, busca + filtro Todos/Com avisos, uma linha
por trabalho (clique seleciona, duplo clique abre o laudo) e um painel com os
detalhes técnicos do selecionado — onde mora também o resumo do trabalho
recém-terminado nesta sessão (`text`).
"""

from __future__ import annotations

import tkinter as tk
from pathlib import Path
from typing import Any

from . import history
from .widgets import (
    RoundedButton,
    RoundedCard,
    RoundedField,
    RoundedScrollbar,
    SegmentedPill,
    TextPill,
    mix,
)

#: (título, largura mínima em px, alinhamento); a coluna 1 (Arquivo) estica.
COLUMNS = (
    ("Quando", 96, "w"), ("Arquivo", 160, "w"), ("Duração", 70, "e"),
    ("Qualidade", 120, "w"), ("Veloc.", 60, "e"), ("Situação", 120, "w"), ("", 70, "e"),
)
ROW_HEIGHT = 38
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


class HistoryRow(tk.Frame):
    """Uma linha da tabela. Clique seleciona; duplo clique abre o laudo."""

    def __init__(self, page: FilesPage, master: tk.Misc, entry: history.HistoryEntry) -> None:
        super().__init__(master, height=ROW_HEIGHT, highlightthickness=0, bd=0)
        self.page, self.entry = page, entry
        app = page.app
        self.grid_propagate(False)
        _configure_columns(self)
        self._cells: list[str] = []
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
                caixa.grid(row=0, column=coluna, sticky="ew", padx=6)
                self._holders.append(caixa)
                pilula = TextPill(caixa, text=valor, font=app.font_small)
                pilula.pack(side="left" if ancora == "w" else "right")
                if coluna == 3:
                    self.quality_pill = pilula
                else:
                    self.status_pill = pilula
                continue
            fonte = (app.font_mono if coluna in (2, 4)
                     else app.font_bold if coluna == 1 else app.font_body)
            rotulo = tk.Label(self, text=valor, font=fonte, anchor=ancora)
            rotulo.grid(row=0, column=coluna, sticky="ew", padx=6)
            self._labels.append(rotulo)
        self.button = RoundedButton(
            self, text="Laudo", command=lambda: page.app._reveal(Path(entry.report_path)),
            font=app.font_small, radius=999, padding=(12, 4),
        )
        self.button.grid(row=0, column=6, sticky="e", padx=(6, 8))
        if texto_sit in ("Erro", "Laudo sumiu") or not entry.report_path:
            self.button.configure(state="disabled")
        self._hover = False
        for widget in self._all():
            widget.bind("<Button-1>", lambda _e: self.select(), add="+")
            widget.bind("<Double-Button-1>", lambda _e: page.app.open_history_report(), add="+")
            widget.bind("<Enter>", lambda _e: self._set_hover(True), add="+")
            widget.bind("<Leave>", lambda _e: self._set_hover(False), add="+")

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

    def paint(self) -> None:
        tema = self.page.app.theme
        selecionada = self.page.selected == self.entry
        fundo = (mix(tema.paper, tema.accent, 0.14 if tema.dark else 0.10) if selecionada
                 else mix(tema.paper, tema.surface, 0.8) if self._hover else tema.paper)
        self.configure(background=fundo)
        for rotulo in self._labels:
            rotulo.configure(background=fundo, foreground=tema.ink)
        if len(self._labels) > 1:
            self._labels[0].configure(foreground=tema.ink_soft)
        for caixa in self._holders:
            caixa.configure(background=fundo)
        if hasattr(self, "quality_pill"):
            self.quality_pill.apply_theme(fill=tema.surface, outline=tema.line,
                                          foreground=tema.ink_soft, parent_bg=fundo)
        if hasattr(self, "status_pill"):
            cor = {"ok": tema.accent, "aviso": tema.accent_warm, "erro": tema.danger}[self.kind]
            self.status_pill.apply_theme(
                fill=mix(tema.paper, cor, 0.14), outline=mix(tema.line, cor, 0.5),
                foreground=cor, parent_bg=fundo,
            )
        self.button.apply_theme(
            fill=tema.button, hover=tema.button_active, foreground=tema.button_text,
            disabled_fg=tema.muted, parent_bg=fundo, border=tema.line,
        )


def _configure_columns(frame: tk.Frame) -> None:
    for coluna, (_t, largura, _a) in enumerate(COLUMNS):
        frame.columnconfigure(coluna, minsize=largura, weight=1 if coluna == 1 else 0)


class FilesPage:
    def __init__(self, app: Any) -> None:
        self.app = app
        self.rows: list[HistoryRow] = []
        self.selected: history.HistoryEntry | None = None
        self._newest: history.HistoryEntry | None = None
        self.detail_pills: list[TextPill] = []
        self._plain: list[tk.Misc] = []
        self.build()

    # ------------------------------------------------------------- montagem --
    def build(self) -> None:
        app = self.app
        tema = app.theme
        card = RoundedCard(app.content, padding=14, radius=16)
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
            bloco = RoundedCard(blocos, padding=10, radius=12)
            bloco.configure(height=62)
            bloco.grid(row=0, column=coluna, sticky="ew", padx=(0 if coluna == 0 else 8, 0))
            titulo = tk.Label(bloco.body, text=rotulo, font=app.font_small, anchor="w")
            titulo.pack(fill="x")
            valor = tk.Label(bloco.body, text="0", font=app.font_title_small, anchor="w")
            valor.pack(fill="x")
            self.tiles.append((bloco, titulo, valor))

        # busca + filtro
        topo = tk.Frame(corpo)
        topo.pack(fill="x", pady=(0, 8))
        self._plain.append(topo)
        self.search_var = tk.StringVar(value="")
        self.search_field = RoundedField(topo, height=34, parent_bg=tema.paper, icon="search",
                                         icon_color=tema.ink_soft)
        self.search_field.configure(width=260)
        self.search_field.pack(side="left")
        self.search_entry = tk.Entry(self.search_field, textvariable=self.search_var,
                                     font=app.font_body, bd=0, highlightthickness=0,
                                     relief="flat")
        self.search_field.attach(self.search_entry)
        app._fields.append(self.search_field)
        self.search_hint = tk.Label(self.search_field, text="Procurar por nome...",
                                    font=app.font_body, anchor="w")
        self.search_hint.bind("<Button-1>", lambda _e: self.search_entry.focus_set())
        self._place_hint()
        self.filter_var = tk.StringVar(value=FILTERS[0])
        self.filter = SegmentedPill(topo, options=list(FILTERS), values=list(FILTERS),
                                    variable=self.filter_var, font=app.font_bold,
                                    height=34, parent_bg=tema.paper)
        self.filter.configure(width=230)
        self.filter.pack(side="right")
        app._segmented.append(self.filter)
        self.search_var.trace_add("write", lambda *_a: (self._place_hint(), self.refresh()))
        self.filter_var.trace_add("write", lambda *_a: self.refresh())

        # tabela: cabeçalho + linhas roláveis
        self.header = tk.Frame(corpo, height=28)
        self.header.pack(fill="x")
        self.header.grid_propagate(False)
        _configure_columns(self.header)
        self._plain.append(self.header)
        self.header_labels = []
        for coluna, (titulo, _l, ancora) in enumerate(COLUMNS):
            rotulo = tk.Label(self.header, text=titulo, font=app.font_small, anchor=ancora)
            rotulo.grid(row=0, column=coluna, sticky="ew", padx=6)
            self.header_labels.append(rotulo)
        self.header_line = tk.Frame(corpo, height=1)
        self.header_line.pack(fill="x")
        app._dividers.append(self.header_line)

        moldura = tk.Frame(corpo)
        moldura.pack(fill="x")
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

        # detalhes do selecionado
        self.detail_card = RoundedCard(corpo, padding=12, radius=12)
        self.detail_card.pack(fill="both", expand=True, pady=(12, 0))
        dentro = self.detail_card.body
        linha = tk.Frame(dentro)
        linha.pack(fill="x")
        self._detail_frames = [linha]
        self.detail_name = tk.Label(linha, text="", font=app.font_step, anchor="w")
        self.detail_name.pack(side="left")
        self.detail_caption = tk.Label(linha, text="Detalhes do selecionado",
                                       font=app.font_small, anchor="e")
        self.detail_caption.pack(side="right")
        self.pills_frame = tk.Frame(dentro)
        self.pills_frame.pack(fill="x", pady=(8, 8))
        self._detail_frames.append(self.pills_frame)
        self.text_frame, self.text = app._text_area(dentro)
        self.text.configure(height=6)

        # rodapé
        fileira = tk.Frame(corpo)
        fileira.pack(fill="x", pady=(12, 0))
        self._plain.append(fileira)
        self.button_open = RoundedButton(fileira, text="Abrir o laudo",
                                         command=app.open_history_report, font=app.font_bold,
                                         icon="doc", radius=999)
        self.button_open.pack(side="left")
        self.button_clear = RoundedButton(fileira, text="Limpar o histórico",
                                          command=app.clear_history, font=app.font_bold,
                                          icon="trash", radius=999)
        self.button_clear.pack(side="left", padx=(8, 0))
        app._buttons += [self.button_open, self.button_clear]
        self.apply_theme()

    def _place_hint(self) -> None:
        if self.search_var.get():
            self.search_hint.place_forget()
        else:
            self.search_hint.place(x=34, rely=0.5, anchor="w")

    def _resize(self) -> None:
        self.canvas.configure(scrollregion=(0, 0, 0, self.table.winfo_reqheight()))
        altura = min(len(self.rows), VISIBLE_ROWS) * ROW_HEIGHT
        self.canvas.configure(height=max(ROW_HEIGHT, altura))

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
        app = self.app
        if entrada is None:
            self.detail_name.configure(text="")
            if not todas:
                texto = ("Nenhum trabalho ainda. Assim que o primeiro terminar, ele aparece "
                         "aqui, com duração, qualidade, velocidade, cobertura e confiança.")
            else:
                texto = "Nenhum trabalho com esse filtro."
            app._set_text(self.text, texto)
            self.button_open.configure(state="disabled" if not todas else "normal")
            return
        self.button_open.configure(state="normal")
        self.detail_name.configure(text=entrada.subject or entrada.file_name)
        tema = app.theme
        for texto in detail_pills(entrada):
            pilula = TextPill(self.pills_frame, text=texto, font=app.font_small,
                              parent_bg=tema.surface)
            pilula.apply_theme(fill=tema.paper, outline=tema.line, foreground=tema.ink_soft,
                               parent_bg=tema.surface)
            pilula.pack(side="left", padx=(0, 6))
            self.detail_pills.append(pilula)
        # O trabalho desta sessão traz o resumo completo (arquivos gerados etc.).
        if todas and entrada == todas[-1] and app._last_job_block:
            app._set_text(self.text, app._last_job_block)
            return
        partes = []
        if entrada.report_path:
            partes.append(f"Laudo: {entrada.report_path}")
        if entrada.output_dir:
            partes.append(f"Pasta: {entrada.output_dir}")
        if entrada.input_path:
            partes.append(f"Original: {entrada.input_path}")
        app._set_text(self.text, "\n".join(partes) or "-")

    def tile_values(self) -> list[tuple[str, str]]:
        return [(t.cget("text"), v.cget("text")) for _b, t, v in self.tiles]

    # ----------------------------------------------------------------- tema --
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
        self.search_hint.configure(background=tema.field, foreground=tema.ink_soft)
        self.search_entry.configure(
            background=tema.field, foreground=tema.ink, insertbackground=tema.accent,
            selectbackground=tema.selection, selectforeground=tema.selection_text,
        )
        self.detail_card.apply_theme(fill=tema.surface, outline=tema.line, parent_bg=tema.paper)
        for quadro in self._detail_frames:
            quadro.configure(background=tema.surface)
        self.detail_name.configure(background=tema.surface, foreground=tema.ink)
        self.detail_caption.configure(background=tema.surface, foreground=tema.ink_soft)
        self.text_frame.configure(background=tema.surface)
        self._paint_rows()
        for pilula in self.detail_pills:
            pilula.apply_theme(fill=tema.paper, outline=tema.line, foreground=tema.ink_soft,
                               parent_bg=tema.surface)
