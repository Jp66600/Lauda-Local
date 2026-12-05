"""Páginas com uma aba por arquivo da pasta de saída.

Transcrição, Relatório e Legendas são a mesma página com outro sufixo: uma
faixa de abas com o nome do arquivo de origem, o conteúdo do arquivo escolhido
e três botões embaixo. Fazer três cópias disso era garantir que uma correção
fosse aplicada em duas.

A fonte é sempre **a pasta de saída**, nunca o histórico: a pasta é o que a
pessoa enxerga no Explorador, e é com ela que as abas têm de bater. O histórico
entra só para enfeitar — dele vêm o nome do arquivo de origem, a duração e o
modelo, quando aquele trabalho passou por aqui.
"""

from __future__ import annotations

import logging
import re
import tkinter as tk
import tkinter.font as tkfont
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import APP_NAME, history, serialize
from . import dialogs as messagebox
from .archive import locate_job, write_archive
from .config import WORK_DIRNAME
from .cues import DENSITY_LABELS
from .organize import JOB_ROOT_DIRNAME, subject_from_job_name
from .subtitles import write_srt, write_vtt
from .widgets import (
    RoundedButton,
    RoundedCard,
    RoundedField,
    RoundedScrollbar,
    SegmentedPill,
    TabButton,
    TextPill,
    mix,
    pill_cap,
)

log = logging.getLogger("lauda.pages")

#: Abas por linha, altura de cada linha e quantas linhas ficam visíveis antes
#: de a área começar a rolar. Nenhum arquivo é escondido: a pasta pode ter
#: dezenas, e todos viram aba.
COLUMNS = 3
ROW_HEIGHT = 40
MAX_ROWS = 3

#: Quanto do nome cabe numa aba antes de ser cortado pelo meio.
LABEL_WIDTH = 26

#: Os 4 números do topo do Relatório.
TILE_LABELS = ("Duração", "Qualidade", "Velocidade", "Confiança")

#: Cor de cada falante, pela ordem em que aparecem (campos do tema).
SPEAKER_COLORS = ("accent_warm", "accent", "danger", "ink_soft")
#: Sem falante, uma pausa maior que isto abre um bloco novo (segundos).
PAUSE_SPLIT = 4.0
#: Bloco sem troca de falante não passa disto (caracteres).
BLOCK_MAX = 700


_SPEAKER = re.compile(r"^\[(SPEAKER_[^\]]+)\]\s*")


def _cues(conteudo: str) -> list[tuple[str, str, str]]:
    """(número, tempo, texto) de cada fala de um .srt/.vtt; [] se não reconhecer."""
    falas = []
    for bloco in re.split(r"\n\s*\n", conteudo.replace("\r\n", "\n")):
        linhas = [x.strip() for x in bloco.strip().split("\n") if x.strip()]
        if linhas and linhas[0].startswith("WEBVTT"):
            linhas = linhas[1:]
        indice = next((i for i, x in enumerate(linhas) if _TEMPO.search(x)), None)
        if indice is None:
            continue
        numero = linhas[indice - 1] if indice and linhas[indice - 1].isdigit() else ""
        tempo = linhas[indice].split(" line:")[0].split(" align:")[0]
        falas.append((numero, tempo, " ".join(linhas[indice + 1:])))
    return falas


def _hms(segundos: float) -> str:
    total = int(segundos)
    return f"{total // 3600:02d}:{total % 3600 // 60:02d}:{total % 60:02d}"


def _speech_blocks(transcricao: Path) -> list[tuple[int | None, float, str]]:
    """(índice do falante, início, texto) por bloco, a partir do .data.json.

    O .transcript.txt é texto corrido sem tempo; quem tem falante e horário é o
    .data.json do mesmo trabalho, ao lado dele. Sem ele, devolve [].
    """
    from .serialize import read_json  # aqui: só a Transcrição precisa

    nome = transcricao.name
    if not nome.endswith(".transcript.txt"):
        return []
    dados = transcricao.with_name(nome[: -len(".transcript.txt")] + ".data.json")
    try:
        resultado = read_json(dados)
    except (OSError, ValueError, TypeError, KeyError):
        return []
    com_falante = any(s.speaker for s in resultado.segments)
    ordem: dict[str, int] = {}
    blocos: list[tuple[int | None, float, str]] = []
    atual: list[str] = []
    quem: int | None = None
    inicio = fim = 0.0
    for seg in resultado.segments:
        fala = " ".join(seg.text.split())
        if not fala:
            continue
        indice = None
        if seg.speaker:
            indice = ordem.setdefault(seg.speaker, len(ordem))
        novo = (not atual or indice != quem
                or (not com_falante and seg.start - fim > PAUSE_SPLIT)
                or sum(len(t) + 1 for t in atual) > BLOCK_MAX)
        if novo and atual:
            blocos.append((quem, inicio, " ".join(atual)))
            atual = []
        if not atual:
            quem, inicio = indice, seg.start
        atual.append(fala)
        fim = seg.end
    if atual:
        blocos.append((quem, inicio, " ".join(atual)))
    return blocos


_NUMERADA = re.compile(r"^\s*\d+\.\s+\S")


def _chevron_image(size: int, color: str, background: str, aberto: bool,
                   master: tk.Misc) -> Any:
    """Seta da barra de seção: para baixo (aberta) ou para a direita (fechada)."""
    from PIL import Image, ImageDraw, ImageTk

    from .widgets import _hex_to_rgb

    escala, lado = 4, size
    base = Image.new("RGB", (lado * escala, lado * escala), _hex_to_rgb(background))
    d = ImageDraw.Draw(base)
    c, r = lado * escala / 2, lado * escala * 0.18
    pontos = ([(c - r, c - r / 2), (c, c + r / 2), (c + r, c - r / 2)] if aberto
              else [(c - r / 2, c - r), (c + r / 2, c), (c - r / 2, c + r)])
    d.line(pontos, fill=_hex_to_rgb(color), width=int(1.75 * escala), joint="curve")
    return ImageTk.PhotoImage(base.resize((lado, lado), Image.LANCZOS), master=master)


_SECAO = re.compile(r"^\s*(\d+\.\s+\S.*|\[BLOCO [A-Z]\].*|[A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 /()-]{3,})$")
_REGUA = re.compile(r"^\s*([=\-_])\1{5,}\s*$")
_TEMPO = re.compile(r"\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->")


@dataclass(frozen=True)
class PageSpec:
    """O que muda de uma página para outra."""

    key: str
    title: str
    icon: str
    #: Sufixos que a página procura, na ordem em que devem aparecer.
    suffixes: tuple[str, ...]
    empty: str
    #: Rótulo do terceiro botão e o que ele abre: o laudo do trabalho, ou o
    #: próprio arquivo mostrado (na página que já É o laudo).
    third_button: str = "Abrir o laudo"
    third_opens: str = "report"          # "report" | "self"
    #: Acrescentar o formato ao rótulo da aba **quando ele for necessário para
    #: distinguir** — o mesmo trabalho com .srt e .vtt daria duas abas de nome
    #: igual. Quando só há um formato, o sufixo é repetição que rouba sete
    #: caracteres do nome do arquivo, que é o que a pessoa procura.
    label_suffix: bool = False
    #: Oferecer o botão que refaz o arquivo a partir do `.data.json`. Só a
    #: página de legendas: o laudo e o texto corrido sempre saem, mas a legenda
    #: pode faltar em trabalhos feitos quando ela ainda era opcional.
    backfill: bool = False


@dataclass
class FileEntry:
    """Um arquivo da pasta, já casado com o histórico quando dá."""

    path: Path
    suffix: str
    label: str
    report_path: str = ""
    details: list[str] = field(default_factory=list)
    #: O trabalho no histórico, quando casou (dá duração, modelo, velocidade).
    job: history.HistoryEntry | None = None


class FileTabsPage:
    """Monta e mantém uma dessas páginas. O `app` é a janela dona dela."""

    def __init__(self, app: Any, spec: PageSpec) -> None:
        self.app = app
        self.spec = spec
        self.buttons: dict[str, TabButton] = {}
        self.current: str | None = None
        self.card: RoundedCard | None = None

    # ------------------------------------------------------------- montagem --
    def build(self) -> None:
        app, spec = self.app, self.spec
        card = RoundedCard(app.content, padding=14, radius=16)
        app._cards.append(card)
        self.card = card
        corpo = card.body

        # --- busca + ações da lista -------------------------------------------
        topo = tk.Frame(corpo, background=app.theme.paper)
        topo.pack(fill="x", pady=(0, 10))
        app._panels.append(topo)
        self.search_var = tk.StringVar(value="")
        self.search_field = RoundedField(
            topo, height=34, parent_bg=app.theme.paper, icon="search",
            icon_color=app.theme.ink_soft,
        )
        self.search_field.configure(width=240)
        self.search_field.pack(side="left")
        self.search_entry = tk.Entry(
            self.search_field, textvariable=self.search_var, font=app.font_body,
            bd=0, highlightthickness=0, relief="flat",
        )
        self.search_field.attach(self.search_entry)
        app._fields.append(self.search_field)
        # Dica em cima do campo (não dentro dele: texto de dica no Entry viraria
        # filtro). Clicar nela é clicar no campo.
        self.search_hint = tk.Label(
            self.search_field, text="Procurar trabalho...", font=app.font_body, anchor="w",
        )
        self.search_hint.bind("<Button-1>", lambda _e: self.search_entry.focus_set())
        self._place_hint()
        self.search_var.trace_add("write", lambda *_a: (self._place_hint(), self.rebuild()))

        # Legendas: um chip por trabalho; o seletor escolhe o arquivo (.srt/.vtt).
        self._syncing = False
        self.format_var = tk.StringVar(value=spec.suffixes[0])
        if spec.key == "subtitles":
            self.format_select = SegmentedPill(
                topo, options=list(spec.suffixes), values=list(spec.suffixes),
                variable=self.format_var, font=app.font_mono, height=34,
                parent_bg=app.theme.paper,
            )
            self.format_select.configure(width=150)
            self.format_select.pack(side="left", padx=(10, 0))
            app._segmented.append(self.format_select)
            self.format_var.trace_add("write", lambda *_a: self._on_format())

        self.button_backfill: RoundedButton | None = None
        if spec.backfill:
            self.button_backfill = RoundedButton(
                topo, text="Gerar as que faltam", command=self.backfill,
                font=app.font_bold, radius=999,
            )
            self.button_backfill.pack(side="right", padx=(8, 0))
            app._primary_buttons.add(self.button_backfill)
            app._buttons.append(self.button_backfill)
        self.button_refresh = RoundedButton(
            topo, text="Atualizar", command=self.refresh, font=app.font_bold,
            radius=999, icon="refresh",
        )
        self.button_refresh.pack(side="right")
        app._buttons.append(self.button_refresh)

        # --- trabalhos em chips (rola depois de MAX_ROWS linhas) -------------
        moldura = tk.Frame(corpo, background=app.theme.paper)
        moldura.pack(fill="x", pady=(0, 12))
        moldura.columnconfigure(0, weight=1)
        app._panels.append(moldura)
        self.canvas = tk.Canvas(
            moldura, height=ROW_HEIGHT, highlightthickness=0, borderwidth=0,
            background=app.theme.paper,
        )
        self.canvas.grid(row=0, column=0, sticky="nsew")
        app._panels.append(self.canvas)
        self.strip = tk.Frame(self.canvas, background=app.theme.paper)
        self.canvas.create_window((0, 0), window=self.strip, anchor="nw", tags="abas")
        self.strip.bind("<Configure>", self._on_resized)
        app._panels.append(self.strip)
        self.scroll = RoundedScrollbar(
            moldura, orient="vertical", command=self.canvas.yview,
            background=app.theme.paper,
        )
        self.scroll.grid(row=0, column=1, sticky="ns")
        app._scrollbars.append(self.scroll)
        self.canvas.configure(yscrollcommand=self.scroll.set)

        # --- cabeçalho do arquivo -----------------------------------------------
        cabecalho = tk.Frame(corpo, background=app.theme.paper)
        cabecalho.pack(fill="x", pady=(0, 10))
        cabecalho.columnconfigure(0, weight=1)
        app._panels.append(cabecalho)
        self.name_label = tk.Label(
            cabecalho, text="", font=app.font_file, anchor="w", justify="left",
            background=app.theme.paper, foreground=app.theme.ink,
        )
        self.name_label.grid(row=0, column=0, sticky="w")
        self.path_label = tk.Label(
            cabecalho, text="", font=app.font_mono_small, anchor="w", justify="left",
            background=app.theme.paper, foreground=app.theme.ink_soft, wraplength=640,
        )
        self.path_label.grid(row=1, column=0, sticky="w")
        self.pills_frame = tk.Frame(cabecalho, background=app.theme.paper)
        self.pills_frame.grid(row=0, column=1, rowspan=2, sticky="e", padx=(10, 0))
        self.header_pills: list[TextPill] = []
        self._plain_labels = [self.name_label, self.path_label]
        self._plain_frames = [cabecalho, self.pills_frame]

        # --- 4 números (só no Relatório) ---------------------------------------
        self.tiles_frame = tk.Frame(corpo, background=app.theme.paper)
        self.tiles: list[tuple[RoundedCard, tk.Label, tk.Label]] = []
        if spec.key == "report":
            for coluna, rotulo in enumerate(TILE_LABELS):
                self.tiles_frame.columnconfigure(coluna, weight=1, uniform="tile")
                bloco = RoundedCard(self.tiles_frame, padding=10, radius=12)
                bloco.configure(height=62)
                bloco.grid(row=0, column=coluna, sticky="ew", padx=(0 if coluna == 0 else 8, 0))
                titulo = tk.Label(bloco.body, text=rotulo, font=app.font_small, anchor="w")
                titulo.pack(fill="x")
                valor = tk.Label(bloco.body, text="-", font=app.font_title_small, anchor="w")
                valor.pack(fill="x")
                self.tiles.append((bloco, titulo, valor))
        self._plain_frames.append(self.tiles_frame)

        # --- conteúdo ------------------------------------------------------------
        leitura = spec.key in ("transcript", "subtitles")
        self.text_frame, self.text = app._text_area(
            corpo, font=app.font_read if leitura else None,
            wrap="word" if leitura else "none",
        )
        self._raw = ""
        self._caps: tuple[Any, Any] = (None, None)
        self._cue_caps: tuple[Any, Any] = (None, None)
        self._chevrons: tuple[Any, Any] = (None, None)
        self.sections: list[str] = []
        self._open: list[bool] = []
        self._arrows: dict[int, str] = {}
        self._gap_font = tkfont.Font(size=-10)

        # --- rodapé --------------------------------------------------------------
        fileira = tk.Frame(corpo, background=app.theme.paper)
        fileira.pack(fill="x", pady=(12, 0))
        app._panels.append(fileira)
        self.button_folder = RoundedButton(
            fileira, text="Abrir a pasta", command=self.open_folder,
            font=app.font_bold, icon="folder", radius=999,
        )
        self.button_folder.pack(side="left")
        self.button_copy = RoundedButton(
            fileira, text="Copiar o texto", command=self.copy, font=app.font_bold,
            icon="copy", radius=999,
        )
        self.button_copy.pack(side="left", padx=(8, 0))
        self.button_third = RoundedButton(
            fileira, text=spec.third_button, command=self.open_third,
            font=app.font_bold, icon="doc", radius=999,
        )
        self.button_third.pack(side="left", padx=(8, 0))
        app._buttons += [self.button_folder, self.button_copy, self.button_third]

        app.nav.add(card, spec.title, spec.icon)
        self.apply_theme()

    # ---------------------------------------------------------------- dados --
    def entries(self) -> list[FileEntry]:
        """Os arquivos desta página na pasta de saída, do mais novo ao mais velho."""
        achados: list[tuple[float, Path, str]] = []
        try:
            for pasta in self._folders():
                for sufixo in self.spec.suffixes:
                    for arquivo in pasta.glob(f"*{sufixo}"):
                        achados.append((arquivo.stat().st_mtime, arquivo, sufixo))
        except OSError:  # pragma: no cover - pasta some entre o glob e o stat
            return []
        achados.sort(key=lambda item: item[0], reverse=True)

        # Duas abas do mesmo trabalho (o .srt e o .vtt) precisam do formato no
        # rótulo; uma sozinha, não.
        formatos: dict[str, int] = {}
        for _quando, arquivo, sufixo in achados:
            base = str(arquivo)[: -len(sufixo)]
            formatos[base] = formatos.get(base, 0) + 1

        por_base = self._history_index()
        entradas: list[FileEntry] = []
        vistos: dict[str, int] = {}
        for _quando, arquivo, sufixo in achados:
            base = str(arquivo)[: -len(sufixo)]
            conhecido = por_base.get(base)
            nome = (conhecido.file_name if conhecido else "") or Path(base).name
            if arquivo.parent.name == WORK_DIRNAME:
                pacote = locate_job(arquivo.parent, Path(base).name)
                if pacote.job_name:
                    nome = subject_from_job_name(pacote.job_name)
            rotulo = history._cut(nome, LABEL_WIDTH)
            if self.spec.label_suffix and formatos[base] > 1:
                rotulo = history._cut(nome, LABEL_WIDTH - len(sufixo) - 3) + f" ({sufixo})"

            detalhes = [nome]
            if conhecido is not None:
                if conhecido.duration:
                    detalhes.append(_clock(conhecido.duration))
                if conhecido.model:
                    detalhes.append(conhecido.model)
            laudo = base + ".report.txt"
            if self.spec.key == "subtitles":
                if base in vistos:
                    # Já há chip deste trabalho; troca o arquivo se este é o formato
                    # escolhido no seletor.
                    if sufixo == self.format_var.get():
                        anterior = entradas[vistos[base]]
                        anterior.path, anterior.suffix = arquivo, sufixo
                    continue
                vistos[base] = len(entradas)
            entradas.append(FileEntry(
                path=arquivo,
                suffix=sufixo,
                label=rotulo,
                report_path=laudo if Path(laudo).exists() else "",
                details=detalhes,
                job=conhecido,
            ))
        return entradas

    def _folders(self) -> list[Path]:
        """Onde há resultado: a de Lauda-Transcrições e, de versões antigas, as outras."""
        pasta = Path(self.app.folder_var.get().strip() or ".")
        return [pasta / JOB_ROOT_DIRNAME / WORK_DIRNAME, pasta / WORK_DIRNAME, pasta]

    def _history_index(self) -> dict[str, history.HistoryEntry]:
        """Casa arquivo com trabalho pela **base** do caminho de saída."""
        indice: dict[str, history.HistoryEntry] = {}
        for entrada in history.load():
            for caminho, sufixo in (
                (entrada.transcript_path, ".transcript.txt"),
                (entrada.report_path, ".report.txt"),
            ):
                if caminho and caminho.endswith(sufixo):
                    indice[caminho[: -len(sufixo)]] = entrada
        return indice

    # ------------------------------------------------------------- desenho --
    def rebuild(self, select: str | None = None) -> None:
        """Redesenha as abas. `select` é o caminho a mostrar."""
        for filho in self.strip.winfo_children():
            filho.destroy()
        self.buttons.clear()

        todas = self.entries()
        busca = self.search_var.get().strip().casefold() if hasattr(self, "search_var") else ""
        entradas = [e for e in todas if busca in e.label.casefold()
                    or busca in (e.details[0].casefold() if e.details else "")]
        if not entradas:
            self.current = None
            vazio = (f"Nenhum trabalho com \"{self.search_var.get().strip()}\"."
                     if todas and busca else self.spec.empty)
            self._raw = ""
            self.app._set_text(self.text, vazio)
            self.name_label.configure(text="")
            self.path_label.configure(text="")
            self._set_pills([])
            self._show_tiles(None)
            self._set_buttons("disabled")
            return

        atual = select or self.current
        if atual not in {str(e.path) for e in entradas}:
            atual = str(entradas[0].path)

        for indice, entrada in enumerate(entradas):
            botao = TabButton(
                self.strip, text=entrada.label, font=self.app.font_body,
                command=self._command(str(entrada.path)),
                parent_bg=self.app.theme.paper,
            )
            botao.grid(
                row=indice // COLUMNS, column=indice % COLUMNS,
                sticky="w", padx=(0, 6), pady=(0, 4),
            )
            tema = self.app.theme
            botao.apply_theme(
                fill_on=mix(tema.paper, tema.accent, 0.14 if tema.dark else 0.12),
                fill_off=tema.surface,
                fg_on=tema.accent,
                fg_off=tema.ink_soft,
                parent_bg=tema.paper,
                border_on=tema.accent,
                border_off=tema.line,
                border_hover=mix(tema.line, tema.accent, 0.5),
            )
            botao.set_selected(str(entrada.path) == atual)
            self.buttons[str(entrada.path)] = botao

        self.show(atual)

    def _on_format(self) -> None:
        """Trocou .srt/.vtt: mostra o outro arquivo do mesmo trabalho, se houver."""
        if self._syncing or not self.current:
            return
        atual = Path(self.current)
        sufixo = next((x for x in self.spec.suffixes if atual.name.endswith(x)), "")
        outro = Path(str(atual)[: -len(sufixo)] + self.format_var.get()) if sufixo else atual
        self.rebuild(select=str(outro) if outro.exists() else str(atual))

    def _command(self, caminho: str) -> Any:
        return lambda: self.show(caminho)

    def _on_resized(self, _event: tk.Event) -> None:
        """A área cresce até `MAX_ROWS` linhas; daí em diante ela rola."""
        self.canvas.configure(scrollregion=self.canvas.bbox("all"))
        pedido = self.strip.winfo_reqheight()
        altura = max(ROW_HEIGHT, min(pedido, ROW_HEIGHT * MAX_ROWS))
        self.canvas.configure(height=altura)
        # Cabe tudo? A barra sai da frente em vez de ficar de enfeite.
        if pedido <= altura:
            self.scroll.grid_remove()
        else:
            self.scroll.grid()

    def show(self, caminho: str) -> None:
        """Carrega na tela o conteúdo de um dos arquivos."""
        entrada = next((e for e in self.entries() if str(e.path) == caminho), None)
        if entrada is None:
            self.rebuild()
            return

        self.current = caminho
        if self.spec.key == "subtitles" and self.format_var.get() != entrada.suffix:
            self._syncing = True
            self.format_var.set(entrada.suffix)
            self._syncing = False
        for alvo, botao in self.buttons.items():
            botao.set_selected(alvo == caminho)

        try:
            conteudo = entrada.path.read_text(encoding="utf-8")
        except OSError as exc:
            conteudo = f"Não consegui ler o arquivo:\n{caminho}\n\n{exc}"
        self._raw = conteudo
        self._render(conteudo or "(Arquivo vazio)", entrada.suffix, entrada.path)
        self.name_label.configure(text=entrada.details[0] if entrada.details else entrada.label)
        self.path_label.configure(text=caminho)
        self._set_pills(entrada.details[1:])
        self._show_tiles(entrada)
        self._set_buttons("normal")

    # ------------------------------------------------------ texto formatado --
    def _render(self, conteudo: str, sufixo: str, caminho: Path | None = None) -> None:
        """Põe o arquivo na tela com destaque; o arquivo em disco não muda."""
        texto = self.text
        if self.spec.key == "transcript" and caminho is not None:
            blocos = _speech_blocks(caminho)
            if blocos:
                self._render_speech(blocos)
                return
        if self.spec.key == "transcript":
            # As quebras do .txt são de largura fixa (80 colunas); em fonte de
            # leitura elas picotam o parágrafo. Junta as linhas de cada um.
            paragrafos = [" ".join(p.split()) for p in re.split(r"\n\s*\n", conteudo)]
            self.app._set_text(texto, "\n\n".join(p for p in paragrafos if p))
            return
        if sufixo in (".srt", ".vtt"):
            falas = _cues(conteudo)
            if falas:
                self._render_cues(falas)
                return
        self.app._set_text(texto, conteudo)
        texto.configure(state="normal")
        for numero, linha in enumerate(conteudo.split("\n"), start=1):
            inicio, fim = f"{numero}.0", f"{numero}.end"
            if sufixo in (".srt", ".vtt"):
                if _TEMPO.search(linha):
                    texto.tag_add("tempo", inicio, fim)
                elif linha.strip().isdigit() or linha.strip() == "WEBVTT":
                    texto.tag_add("numero", inicio, fim)
            else:
                if _REGUA.match(linha):
                    texto.tag_add("regua", inicio, fim)
                elif _SECAO.match(linha):
                    texto.tag_add("secao", f"{numero}.0 + {len(linha) - len(linha.lstrip())}c",
                                  f"{numero}.0 + {len(linha.rstrip())}c")
        self._style_tags()
        if sufixo not in (".srt", ".vtt"):
            self._make_sections(conteudo.split("\n"))
        texto.configure(state="disabled")

    # ------------------------------------------- seções que abrem e fecham --
    def _make_sections(self, linhas: list[str]) -> None:
        """Cada "N. TÍTULO" vira uma barra com seta; o corpo some com `elide`.

        O topo do laudo (antes da seção 1) fica sempre à vista; a seção 1 vem
        aberta e as outras fechadas. O arquivo em disco não muda.
        """
        texto = self.text
        for nome in texto.tag_names():
            if nome.startswith(("corpo_", "secao_")) and nome != "secao_linha":
                texto.tag_delete(nome)
        titulos = [n for n, linha in enumerate(linhas, start=1) if _NUMERADA.match(linha)]
        self.sections = [linhas[n - 1].strip() for n in titulos]
        self._open = [k == 0 for k in range(len(titulos))]
        total = len(linhas)
        for k, linha in enumerate(titulos):
            proxima = titulos[k + 1] if k + 1 < len(titulos) else total + 1
            inicio = linha + 1
            if inicio <= total and _REGUA.match(linhas[inicio - 1]):
                texto.tag_add("regua_secao", f"{inicio}.0", f"{inicio + 1}.0")
                inicio += 1
            fim = proxima
            while fim - 1 >= inicio and not linhas[fim - 2].strip():
                fim -= 1   # linhas em branco do fim: respiro fino entre as barras
            if fim < proxima:
                texto.tag_add("gap_secao", f"{fim}.0", f"{proxima}.0")
            if inicio < fim:
                texto.tag_add(f"corpo_{k}", f"{inicio}.0", f"{fim}.0")
            texto.tag_add("secao_linha", f"{linha}.0", f"{linha + 1}.0")
            texto.tag_add(f"secao_{k}", f"{linha}.0", f"{linha + 1}.0")
            texto.tag_bind(f"secao_{k}", "<Button-1>",
                           lambda _e, k=k: self.toggle_section(k))
            texto.tag_bind(f"secao_{k}", "<Enter>",
                           lambda _e: texto.configure(cursor="hand2"))
            texto.tag_bind(f"secao_{k}", "<Leave>", lambda _e: texto.configure(cursor=""))
        # Setas de baixo para cima: inserir na linha não muda o número das outras.
        for k in reversed(range(len(titulos))):
            linha = titulos[k]
            nome = texto.image_create(f"{linha}.0", image=self._chevrons[self._open[k]],
                                      align="center", padx=4)
            texto.tag_add(f"secao_{k}", nome)
            texto.tag_add("secao_linha", nome)
            texto.insert(f"{linha}.1", " ", ("secao_linha", f"secao_{k}"))
            self._arrows[k] = nome
        for k in range(len(titulos)):
            texto.tag_configure(f"corpo_{k}", elide=not self._open[k])
        texto.tag_raise("secao_linha")
        texto.tag_raise("secao")

    def toggle_section(self, k: int) -> None:
        if not 0 <= k < len(self._open):
            return
        self._open[k] = not self._open[k]
        self.text.tag_configure(f"corpo_{k}", elide=not self._open[k])
        if k in self._arrows:
            self.text.image_configure(self._arrows[k], image=self._chevrons[self._open[k]])

    def _render_cues(self, falas: list[tuple[str, str, str]]) -> None:
        """Uma fala por linha: número e tempo em pílula, depois o texto."""
        texto = self.text
        self._style_tags()
        esquerda, direita = self._cue_caps
        ordem: dict[str, int] = {}
        texto.configure(state="normal")
        texto.delete("1.0", "end")
        for indice, (numero, tempo, fala) in enumerate(falas):
            if indice:
                texto.insert("end", "\n", "gap_fala")
            if numero:
                texto.image_create("end", image=esquerda, align="center")
                texto.insert("end", f" {numero} ", ("numero_pilula", "cue"))
                texto.image_create("end", image=direita, align="center")
            texto.insert("end", "\t", "cue")
            texto.image_create("end", image=esquerda, align="center")
            texto.insert("end", f" {tempo} ", ("tempo_pilula", "cue"))
            texto.image_create("end", image=direita, align="center")
            texto.insert("end", "\t", "cue")
            achado = _SPEAKER.match(fala)
            if achado:
                k = ordem.setdefault(achado.group(1), len(ordem))
                texto.insert("end", f"Falante {k + 1} ",
                             (f"falante_{k % len(SPEAKER_COLORS)}", "cue", "falante_cue"))
                fala = fala[achado.end():]
            texto.insert("end", fala + "\n", "cue")
        texto.configure(state="disabled")

    def _render_speech(self, blocos: list[tuple[int | None, float, str]]) -> None:
        """Um bloco por fala: "Falante N" + horário em pílula, depois o texto."""
        texto = self.text
        self._style_tags()
        esquerda, direita = self._caps
        texto.configure(state="normal")
        texto.delete("1.0", "end")
        for indice, (falante, inicio, fala) in enumerate(blocos):
            if indice:
                texto.insert("end", "\n", "gap_fala")
            if falante is not None:
                texto.insert("end", f"Falante {falante + 1}",
                             (f"falante_{falante % len(SPEAKER_COLORS)}", "cabeca"))
                texto.insert("end", "  ", "cabeca")
            texto.image_create("end", image=esquerda, align="center")
            texto.insert("end", f" {_hms(inicio)} ", ("tempo_pilula", "cabeca"))
            texto.image_create("end", image=direita, align="center")
            texto.insert("end", "\n", "cabeca")
            texto.insert("end", fala + "\n", "fala")
        texto.configure(state="disabled")

    def _style_tags(self) -> None:
        tema, app = self.app.theme, self.app
        # Pílula do horário: miolo é tag com fundo; as pontas, imagens.
        fundo = tema.preview_bg
        veu = mix(fundo, tema.accent, 0.14)
        altura = max(int(app.font_bold.metrics("linespace")),
                     int(app.font_mono_small.metrics("linespace")))
        self._caps = (pill_cap(altura, veu, fundo, True, self.text),
                      pill_cap(altura, veu, fundo, False, self.text))
        self.text.tag_configure("cabeca", font=app.font_bold, spacing1=0, spacing3=0)
        self.text.tag_configure("tempo_pilula", font=app.font_mono_small, background=veu,
                                foreground=tema.accent)
        for i, campo in enumerate(SPEAKER_COLORS):
            self.text.tag_configure(f"falante_{i}", foreground=getattr(tema, campo))
        self.text.tag_configure("fala", spacing1=4, spacing3=0, foreground=tema.preview_fg)
        self.text.tag_configure("gap_fala", font=self._gap_font)
        # Legendas: tabulações fixas para o tempo e o texto (o texto que quebra
        # linha continua alinhado embaixo dele).
        linha_cue = int(app.font_read.metrics("linespace"))
        self._cue_caps = (pill_cap(linha_cue, veu, fundo, True, self.text),
                          pill_cap(linha_cue, veu, fundo, False, self.text))
        numero_x = app.font_mono_small.measure(" 0000 ") + linha_cue + 10
        texto_x = numero_x + app.font_mono_small.measure(" 00:00:00,000 --> 00:00:00,000 ") \
            + linha_cue + 14
        self.text.tag_configure("cue", tabs=(numero_x, texto_x), lmargin2=texto_x,
                                spacing1=0, spacing3=0)
        self.text.tag_configure("falante_cue", font=app.font_bold)
        self.text.tag_configure("numero_pilula", font=app.font_mono_small, background=veu,
                                foreground=tema.ink_soft)
        barra = mix(fundo, tema.accent, 0.08)
        self.text.tag_configure("secao_linha", background=barra, spacing1=5, spacing3=5)
        self.text.tag_configure("regua_secao", elide=True)
        self.text.tag_configure("gap_secao", font=self._gap_font)
        alto_seta = int(app.font_mono.metrics("linespace"))
        self._chevrons = (_chevron_image(alto_seta, tema.accent, barra, False, self.text),
                          _chevron_image(alto_seta, tema.accent, barra, True, self.text))
        self.text.tag_configure("tempo", font=app.font_mono_small, foreground=tema.accent)
        self.text.tag_configure("numero", font=app.font_mono_small, foreground=tema.ink_soft,
                                spacing1=10)
        self.text.tag_configure("secao", font=app.font_bold, foreground=tema.accent)
        self.text.tag_configure("regua", foreground=tema.line)

    def _place_hint(self) -> None:
        if self.search_var.get():
            self.search_hint.place_forget()
        else:
            self.search_hint.place(x=34, rely=0.5, anchor="w")

    def _set_pills(self, textos: list[str]) -> None:
        for pilula in self.header_pills:
            pilula.destroy()
        self.header_pills = []
        tema = self.app.theme
        for texto in textos:
            pilula = TextPill(self.pills_frame, text=texto, font=self.app.font_small,
                              parent_bg=tema.paper)
            pilula.apply_theme(fill=tema.surface, outline=tema.line, foreground=tema.ink_soft,
                               parent_bg=tema.paper)
            pilula.pack(side="left", padx=(6, 0))
            self.header_pills.append(pilula)

    def tile_values(self) -> list[tuple[str, str]]:
        """(rótulo, valor) dos 4 números do Relatório para o arquivo mostrado."""
        return [(titulo.cget("text"), valor.cget("text")) for _b, titulo, valor in self.tiles]

    def _show_tiles(self, entrada: FileEntry | None) -> None:
        if not self.tiles:
            return
        trabalho = entrada.job if entrada is not None else None
        if trabalho is None:
            self.tiles_frame.pack_forget()
            return
        from .desktop import MODEL_DISPLAY  # aqui para não importar em ciclo

        valores = (
            _clock(trabalho.duration) if trabalho.duration else "-",
            MODEL_DISPLAY.get(trabalho.model, (trabalho.model or "-",))[0].split(" ")[0],
            f"{trabalho.realtime_factor:.1f}x".replace(".", ",")
            if trabalho.realtime_factor else "-",
            history.confidence_label(trabalho.confidence).split(" ")[0].capitalize()
            if trabalho.confidence is not None else "-",
        )
        for (_b, _t, valor), texto in zip(self.tiles, valores, strict=True):
            valor.configure(text=texto)
        self.tiles_frame.pack(fill="x", pady=(0, 10), before=self.text_frame)

    def apply_theme(self) -> None:
        """Cores do que não é widget registrado no app (rótulos, chips, números)."""
        tema = self.app.theme
        for rotulo in self._plain_labels:
            rotulo.configure(background=tema.paper)
        self.name_label.configure(foreground=tema.ink)
        self.path_label.configure(foreground=tema.ink_soft)
        for quadro in self._plain_frames:
            quadro.configure(background=tema.paper)
        self.search_hint.configure(background=tema.field, foreground=tema.ink_soft)
        self.search_entry.configure(
            background=tema.field, foreground=tema.ink, insertbackground=tema.accent,
            selectbackground=tema.selection, selectforeground=tema.selection_text,
        )
        for bloco, titulo, valor in self.tiles:
            bloco.apply_theme(fill=tema.surface, outline=tema.line, parent_bg=tema.paper)
            titulo.configure(background=tema.surface, foreground=tema.ink_soft)
            valor.configure(background=tema.surface, foreground=tema.ink)
        if self.tiles:
            self.tiles[-1][2].configure(foreground=tema.accent)
        self._style_tags()
        if self.current is not None:
            self.rebuild(self.current)

    def _set_buttons(self, state: str) -> None:
        for botao in (self.button_folder, self.button_copy, self.button_third):
            botao.configure(state=state)

    # ---------------------------------------------------------------- ações --
    def refresh(self, select: str | None = None) -> None:
        """Relê a pasta: entra o que apareceu, sai o que foi apagado."""
        antes = set(self.buttons)
        self.rebuild(select)
        depois = set(self.buttons)

        novos, sumiram = len(depois - antes), len(antes - depois)
        if novos or sumiram:
            partes = []
            if novos:
                partes.append(f"{novos} arquivo(s) novo(s)")
            if sumiram:
                partes.append(f"{sumiram} sumiu(ram) da pasta")
            self._say(f"{self.spec.title}: " + " e ".join(partes) + ".")

    def backfill(self) -> None:
        """Escreve as legendas dos trabalhos que já estão feitos.

        A legenda é o `[BLOCO B]` do laudo noutro formato: os mesmos trechos,
        os mesmos tempos, o mesmo falante — só que num arquivo que o player
        entende. Esses trechos ficam guardados no `.data.json` de cada
        trabalho, então não há nada para transcrever de novo: é ler o que já
        está em disco e escrever o arquivo que faltou.

        Vale para quem processou antes de a legenda sair por padrão, e para
        quem quiser trocar o tamanho das legendas sem refazer o trabalho — para
        isso, apague a legenda antiga primeiro; o que existe não é sobrescrito.
        """
        pastas = self._folders()
        formatos = [(".srt", write_srt)]
        if bool(self.app.var_vtt.get()):
            formatos.append((".vtt", write_vtt))
        densidade = self.app._selected(self.app.density_var, DENSITY_LABELS)

        feitos = 0
        sem_trechos: list[str] = []
        falharam: list[str] = []
        ultimo: str | None = None

        try:
            dados = sorted(item for pasta in pastas for item in pasta.glob("*.data.json"))
        except OSError as exc:
            self._say(f"Não consegui ler a pasta {pastas[1]}: {exc}", aviso=True)
            return

        for arquivo in dados:
            base = str(arquivo)[: -len(".data.json")]
            faltando = [par for par in formatos if not Path(base + par[0]).exists()]
            if not faltando:
                continue
            try:
                resultado = serialize.read_json(arquivo)
            except (OSError, ValueError, TypeError, KeyError) as exc:
                log.warning("Não consegui ler %s: %s", arquivo.name, exc)
                falharam.append(f"{arquivo.name}: {exc}")
                continue
            if not resultado.segments:
                # Trabalho que falhou antes de transcrever: tem .data.json, não
                # tem fala. Não é erro, e dizer isso é melhor que nada mudar.
                sem_trechos.append(Path(base).name)
                continue
            antes = feitos
            for sufixo, escrever in faltando:
                try:
                    ultimo = str(escrever(
                        Path(base + sufixo), resultado.segments, density=densidade
                    ))
                except OSError as exc:
                    log.warning("Não consegui escrever %s%s: %s", base, sufixo, exc)
                    falharam.append(f"{Path(base).name}{sufixo}: {exc}")
                    continue
                feitos += 1
                log.info("Legenda gerada de %s", arquivo.name)
            if feitos > antes and arquivo.parent.name == WORK_DIRNAME:
                try:
                    write_archive(locate_job(arquivo.parent, Path(base).name))
                except OSError as exc:
                    log.warning("Não consegui atualizar o zip de %s: %s", base, exc)
                    falharam.append(f"{Path(base).name}.zip: {exc}")

        partes: list[str] = []
        if feitos:
            partes.append(f"{feitos} legenda(s) criada(s) do que já estava processado")
        if sem_trechos:
            partes.append(f"{len(sem_trechos)} trabalho(s) sem fala guardada")
        if falharam:
            partes.append(f"{len(falharam)} não deu(deram) certo — veja o Registro")
        if not partes:
            partes.append("nada a fazer: todas as legendas já estão na pasta")
        self._say(f"{self.spec.title}: " + "; ".join(partes) + ".", aviso=bool(falharam))

        self.rebuild(ultimo)

    def _say(self, texto: str, *, aviso: bool = False) -> None:
        self.app.status_label.configure(
            text=texto,
            foreground=self.app.theme.accent_warm if aviso else self.app.theme.ink_soft,
        )

    def open_folder(self) -> None:
        if self.current:
            self.app._reveal_in_folder(self._visible_path(Path(self.current)))

    def _visible_path(self, arquivo: Path) -> Path:
        """O zip do trabalho, quando houver: a pasta de trabalho fica oculta."""
        if arquivo.parent.name == WORK_DIRNAME:
            sufixo = next(s for s in self.spec.suffixes if arquivo.name.endswith(s))
            pacote = locate_job(arquivo.parent, arquivo.name[: -len(sufixo)]).archive
            if pacote.exists():
                return pacote
        return arquivo

    def copy(self) -> None:
        # O arquivo como está em disco, não o que a tela reformatou.
        conteudo = self._raw or self.text.get("1.0", "end-1c")
        self.app.root.clipboard_clear()
        self.app.root.clipboard_append(conteudo)
        self.app.status_label.configure(
            text=f"{self.spec.title} copiada para a área de transferência."
        )

    def open_third(self) -> None:
        """Abre o laudo do trabalho — ou o próprio arquivo, conforme a página."""
        if not self.current:
            return
        if self.spec.third_opens == "self":
            self.app._reveal(Path(self.current))
            return
        entrada = next((e for e in self.entries() if str(e.path) == self.current), None)
        if entrada is not None and entrada.report_path:
            self.app._reveal(Path(entrada.report_path))
        else:
            messagebox.showinfo(
                APP_NAME, "O laudo deste trabalho não está na pasta de saída.",
                heading="Laudo não encontrado",
            )


def _clock(seconds: float) -> str:
    total = round(seconds)
    horas, resto = divmod(total, 3600)
    minutos, segundos = divmod(resto, 60)
    if horas:
        return f"{horas}:{minutos:02d}:{segundos:02d}"
    return f"{minutos}:{segundos:02d}"
