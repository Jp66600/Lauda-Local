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
from .config import LAUDA_META_DIRNAME, WORK_DIRNAME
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
    draw_icon,
    mix,
    trace_var,
)

log = logging.getLogger("lauda.pages")

#: Chips de trabalho: altura de cada linha (chip de 30 px + 6 de vão) e
#: quantas linhas ficam visíveis antes de a área começar a rolar. Nenhum
#: arquivo é escondido: a pasta pode ter dezenas, e todos viram chip.
CHIP_HEIGHT = 30
CHIP_GAP = 6
ROW_HEIGHT = CHIP_HEIGHT + CHIP_GAP
MAX_ROWS = 3

#: Cartões das seções do Relatório (medidas do protótipo): tampa de cima e de
#: baixo, recuo do texto (1 px de borda + 14) e a coluna das chaves.
CAP_HEIGHT = 10
CARD_PAD_X = 15
KEY_WIDTH = 140

#: Quanto do nome cabe numa aba antes de ser cortado pelo meio.
LABEL_WIDTH = 26

#: Os 4 números do topo do Relatório.
TILE_LABELS = ("Duração", "Qualidade", "Velocidade", "Confiança")

#: Cor de cada falante, pela ordem em que aparecem (campos do tema).
SPEAKER_COLORS = ("accent", "accent_warm", "danger", "ink_soft")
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


def _data_mark(arquivo: Path, sufixo: str) -> tuple[int, int] | None:
    """Data e tamanho do .data.json ao lado (falantes e horários vêm dele)."""
    try:
        info = Path(str(arquivo)[: -len(sufixo)] + ".data.json").stat()
    except OSError:
        return None
    return (info.st_mtime_ns, info.st_size)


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


def _speaker_count(arquivo: Path, sufixo: str) -> int:
    """Quantos falantes o trabalho tem, pelo .data.json ao lado; 0 se não souber."""
    from .serialize import read_json

    dados = Path(str(arquivo)[: -len(sufixo)] + ".data.json") if sufixo else arquivo
    try:
        resultado = read_json(dados)
    except (OSError, ValueError, TypeError, KeyError):
        return 0
    return len({s.speaker for s in resultado.segments if s.speaker})


_NUMERADA = re.compile(r"^\s*\d+\.\s+\S")
#: "Chave     : valor" do laudo (dois ou mais espaços antes do ":" ou um só).
_KV = re.compile(r"^(\s*)(\S[^:]*?)\s+:\s?(.*)$")


def _round_image(largura: int, altura: int, *, fill: str, outline: str, fundo: str,
                 raio: int, master: tk.Misc, topo: bool = True, base: bool = True) -> Any:
    """Retângulo arredondado com contorno de 1 px (Pillow, supersampling 4x).

    `topo=False`/`base=False` cortam aquele lado: a imagem vira a tampa de
    baixo/de cima de um cartão desenhado linha a linha dentro do `tk.Text`.
    """
    from PIL import Image, ImageDraw, ImageTk

    from .widgets import _hex_to_rgb

    k = 4
    largura, altura = max(1, largura), max(1, altura)
    imagem = Image.new("RGB", (largura * k, altura * k), _hex_to_rgb(fundo))
    desenho = ImageDraw.Draw(imagem)
    sobra = (raio + 2) * k * 2
    desenho.rounded_rectangle(
        (0, 0 if topo else -sobra, largura * k - 1, altura * k - 1 if base else altura * k + sobra),
        radius=raio * k, fill=_hex_to_rgb(fill), outline=_hex_to_rgb(outline), width=k,
    )
    return ImageTk.PhotoImage(imagem.resize((largura, altura), Image.Resampling.LANCZOS), master=master)


def _edge_image(largura: int, altura: int, *, fill: str, outline: str, master: tk.Misc) -> Any:
    """Começo de uma linha de cartão: 1 px de borda e o resto do recuo no fundo."""
    from PIL import Image, ImageDraw, ImageTk

    from .widgets import _hex_to_rgb

    imagem = Image.new("RGB", (largura, max(1, altura)), _hex_to_rgb(fill))
    ImageDraw.Draw(imagem).line((0, 0, 0, altura), fill=_hex_to_rgb(outline))
    return ImageTk.PhotoImage(imagem, master=master)


def _sentence(titulo: str) -> str:
    """'1. IDENTIDADE DO ARQUIVO' vira '1. Identidade do arquivo' (só na tela)."""
    achado = re.match(r"^\s*(\d+\.\s+)(.*?)\s*$", titulo)
    if not achado:
        return titulo.strip()
    return achado.group(1) + achado.group(2).capitalize()


class _JobChip(TabButton):
    """Chip de trabalho: o escolhido fica em negrito e ganha o ícone da página."""

    ICON_SPACE = 20

    def __init__(self, master: tk.Misc, *, font_on: Any, icon: str, **kwargs: Any) -> None:
        self._font_on = font_on
        self._chip_icon = icon
        super().__init__(master, **kwargs)

    def _measure(self) -> None:
        if self._font is None:
            super()._measure()
            return
        selecionado = getattr(self, "_selected", False)
        fonte = self._font_on if selecionado else self._font
        largura = fonte.measure(self._text) + 2 * self._pad[0]
        self.configure(width=largura + (self.ICON_SPACE if selecionado else 0),
                       height=CHIP_HEIGHT)

    def set_selected(self, selected: bool) -> None:
        self._selected = selected
        self._measure()
        self.redraw()

    def redraw(self) -> None:
        super().redraw()
        self.delete("icon")
        if not self._selected:
            return
        self.delete("label")
        largura, altura = self.winfo_width(), self.winfo_height()
        self.create_text(largura / 2 + self.ICON_SPACE / 2, altura / 2, text=self._text,
                         font=self._font_on, fill=self._fg_on, tags="label")
        caixa = self.bbox("label")
        esquerda = caixa[0] if caixa else largura / 2
        draw_icon(self, self._chip_icon, esquerda - 11, altura / 2, 13, self._fg_on, width=1.5)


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
        self.buttons: dict[str, _JobChip] = {}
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
        topo.pack(fill="x", pady=(0, 12))
        app._panels.append(topo)
        self.search_var = tk.StringVar(value="")
        # Campo do protótipo: fundo surface, borda de 1,5 px, raio 11. Pintado
        # aqui (não em app._fields, que usa o fundo dos campos de formulário).
        self.search_field = RoundedField(
            topo, height=32, radius=11, parent_bg=app.theme.paper, icon="search",
            icon_color=app.theme.ink_soft,
        )
        self.search_field._outline_width = 1.5
        self.search_field.configure(width=240)
        self.search_field.pack(side="left")
        self.search_entry = tk.Entry(
            self.search_field, textvariable=self.search_var, font=app.font_body,
            bd=0, highlightthickness=0, relief="flat",
        )
        self.search_field.attach(self.search_entry)
        # Dica em cima do campo (não dentro dele: texto de dica no Entry viraria
        # filtro). Clicar nela é clicar no campo.
        self.search_hint = tk.Label(
            self.search_field, text="Procurar trabalho...", font=app.font_body, anchor="w",
        )
        self.search_hint.bind("<Button-1>", lambda _e: self.search_entry.focus_set())
        self._place_hint()
        trace_var(card, self.search_var, self._search_changed)

        # Legendas: um chip por trabalho; o seletor escolhe o arquivo (.srt/.vtt).
        self._syncing = False
        self.format_var = tk.StringVar(value=spec.suffixes[0])
        if spec.key == "subtitles":
            self.format_select = SegmentedPill(
                topo, options=list(spec.suffixes), values=list(spec.suffixes),
                variable=self.format_var, font=app.font_bold, height=34,
                parent_bg=app.theme.paper,
            )
            self.format_select.configure(width=116)
            self.format_select.pack(side="left", padx=(10, 0))
            app._segmented.append(self.format_select)
            trace_var(card, self.format_var, lambda *_a: self._on_format())

        # Botões pequenos do topo (.btn.peq do protótipo: 28 px de altura).
        self.button_backfill: RoundedButton | None = None
        if spec.backfill:
            self.button_backfill = RoundedButton(
                topo, text="Gerar as que faltam", command=self.backfill,
                font=app.font_bold, radius=999, padding=(12, 5),
            )
            self.button_backfill.pack(side="right", padx=(8, 0))
            app._primary_buttons.add(self.button_backfill)
            app._buttons.append(self.button_backfill)
        self.button_refresh = RoundedButton(
            topo, text="Atualizar", command=self.refresh, font=app.font_bold,
            radius=999, icon="refresh", padding=(12, 5),
        )
        self.button_refresh.pack(side="right")
        app._buttons.append(self.button_refresh)

        # --- trabalhos em chips (rola depois de MAX_ROWS linhas) -------------
        moldura = tk.Frame(corpo, background=app.theme.paper)
        moldura.pack(fill="x", pady=(0, 14))
        moldura.columnconfigure(0, weight=1)
        app._panels.append(moldura)
        self.canvas = tk.Canvas(
            moldura, height=ROW_HEIGHT, highlightthickness=0, borderwidth=0,
            background=app.theme.paper,
        )
        self.canvas.grid(row=0, column=0, sticky="nsew")
        app._panels.append(self.canvas)
        self.strip = tk.Frame(self.canvas, background=app.theme.paper, width=1, height=1)
        self.canvas.create_window((0, 0), window=self.strip, anchor="nw", tags="abas")
        self.strip.bind("<Configure>", self._on_resized)
        self.canvas.bind("<Configure>", lambda _e: self._flow(), add="+")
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
        cabecalho.pack(fill="x", pady=(0, 12))
        cabecalho.columnconfigure(0, weight=1)
        app._panels.append(cabecalho)
        self.name_label = tk.Label(
            cabecalho, text="", font=app.font_file, anchor="w", justify="left",
            background=app.theme.paper, foreground=app.theme.ink, bd=0, pady=0,
        )
        self.name_label.grid(row=0, column=0, sticky="w")
        self.path_label = tk.Label(
            cabecalho, text="", font=app.font_mono_small, anchor="w", justify="left",
            background=app.theme.paper, foreground=app.theme.ink_soft, wraplength=640,
            bd=0, pady=0,
        )
        self.path_label.grid(row=1, column=0, sticky="w")
        self.pills_frame = tk.Frame(cabecalho, background=app.theme.paper)
        self.pills_frame.grid(row=0, column=1, rowspan=2, sticky="e", padx=(10, 0))
        cabecalho.bind("<Configure>", lambda _e: self._wrap_path(), add="+")
        self._header = cabecalho
        self.header_pills: list[TextPill] = []
        self._plain_labels = [self.name_label, self.path_label]
        self._plain_frames = [cabecalho, self.pills_frame]

        # --- 4 números (só no Relatório) ---------------------------------------
        self.tiles_frame = tk.Frame(corpo, background=app.theme.paper)
        self.tiles: list[tuple[RoundedCard, tk.Label, tk.Label]] = []
        if spec.key == "report":
            for coluna, rotulo in enumerate(TILE_LABELS):
                self.tiles_frame.columnconfigure(coluna, weight=1, uniform="tile")
                bloco = RoundedCard(self.tiles_frame, padding=11, radius=12)
                bloco.configure(height=64)
                bloco.grid(row=0, column=coluna, sticky="ew",
                           padx=(0 if coluna == 0 else 12, 0))
                titulo = tk.Label(bloco.body, text=rotulo, font=app.font_body, anchor="w",
                                  bd=0, pady=0)
                titulo.pack(fill="x")
                valor = tk.Label(bloco.body, text="-", font=app.font_title_small, anchor="w",
                                 bd=0, pady=0)
                valor.pack(fill="x", pady=(2, 0))
                self.tiles.append((bloco, titulo, valor))
        self._plain_frames.append(self.tiles_frame)

        # --- conteúdo ------------------------------------------------------------
        # Transcrição e Legendas: o texto numa caixa de leitura (borda de 1 px,
        # raio 12) com a barra de rolagem dentro. Relatório: as seções já são
        # cartões, então o texto fica solto no painel.
        leitura = spec.key in ("transcript", "subtitles")
        self.box: RoundedCard | None = None
        hospedeiro: tk.Misc = corpo
        if leitura:
            self.box = RoundedCard(corpo, padding=4, radius=12)
            self.box.pack(fill="both", expand=True)
            hospedeiro = self.box.body
        self.text_frame = tk.Frame(hospedeiro, background=app.theme.paper, highlightthickness=0)
        self.text_frame.pack(fill="both", expand=True)
        self.text_frame.rowconfigure(0, weight=1)
        self.text_frame.columnconfigure(0, weight=1)
        self._plain_frames.append(self.text_frame)
        # height/width=1: o Text não pede 24 linhas e empurra o rodapé para fora.
        self.text = tk.Text(
            self.text_frame, wrap="word", font=app.font_read if leitura else app.font_mono_small,
            relief="flat", borderwidth=0, highlightthickness=0, insertwidth=0,
            padx=12 if leitura else 0, pady=10 if leitura else 0, spacing1=0,
            height=1, width=1,
        )
        self.text.grid(row=0, column=0, sticky="nsew")
        self.text_scroll = RoundedScrollbar(
            self.text_frame, orient="vertical", command=self.text.yview, thickness=9,
            background=app.theme.paper,
        )
        self.text_scroll.grid(row=0, column=1, sticky="ns", padx=(0 if leitura else 4, 0))
        self.text.configure(yscrollcommand=self.text_scroll.set)
        self.text.bind("<Configure>", self._on_text_resized, add="+")
        self._raw = ""
        self._drawn: tuple[Any, ...] | None = None
        self._windows: list[tk.Canvas] = []
        self._pill_cache: dict[tuple[int, int], Any] = {}
        self._images: dict[str, Any] = {}
        self._wide: list[tuple[str, str]] = []
        self._wide_width = 0
        self.sections: list[str] = []
        self._open: list[bool] = []
        self._gap_font = tkfont.Font(size=-1)
        fonte = tkfont.Font(font=app.font_bold)
        fonte.configure(size=max(7, int(fonte.cget("size")) - 1))
        self._font_speaker = fonte

        # --- rodapé --------------------------------------------------------------
        fileira = tk.Frame(corpo, background=app.theme.paper)
        fileira.pack(fill="x", pady=(12, 0))
        app._panels.append(fileira)
        self.button_folder = RoundedButton(
            fileira, text="Abrir a pasta", command=self.open_folder,
            font=app.font_bold, icon="folder", radius=999, padding=(14, 7),
        )
        self.button_folder.pack(side="left")
        self.button_copy = RoundedButton(
            fileira, text="Copiar o texto", command=self.copy, font=app.font_bold,
            icon="copy", radius=999, padding=(14, 7),
        )
        self.button_copy.pack(side="left", padx=(8, 0))
        self.button_third = RoundedButton(
            fileira, text=spec.third_button, command=self.open_third,
            font=app.font_bold, icon="doc", radius=999, padding=(14, 7),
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
            elif conhecido is None and arquivo.parent.parent.name == JOB_ROOT_DIRNAME:
                nome = subject_from_job_name(arquivo.parent.name)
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
        """Onde há resultado: pastas de trabalho de Lauda-Transcrições e legadas."""
        pasta = Path(self.app.folder_var.get().strip() or ".")
        job_root = pasta / JOB_ROOT_DIRNAME
        pastas: list[Path] = []
        if job_root.is_dir():
            try:
                pastas.extend(
                    sorted(
                        (
                            p
                            for p in job_root.iterdir()
                            if p.is_dir() and p.name not in (WORK_DIRNAME, LAUDA_META_DIRNAME)
                        ),
                        key=lambda p: p.stat().st_mtime,
                        reverse=True,
                    )
                )
            except OSError:  # pragma: no cover - pasta inacessível durante varredura
                pass
        pastas.extend([job_root / WORK_DIRNAME, pasta / WORK_DIRNAME, pasta])
        return pastas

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
        """Redesenha os chips. `select` é o caminho a mostrar."""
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
            self._clear()
            self.app._set_text(self.text, vazio)
            self.name_label.configure(text="")
            self.path_label.configure(text="")
            self._set_pills([])
            self._show_tiles(None)
            self._set_buttons("disabled")
            self._flow()
            return

        atual = select or self.current
        if atual not in {str(e.path) for e in entradas}:
            atual = str(entradas[0].path)

        tema = self.app.theme
        for entrada in entradas:
            botao = _JobChip(
                self.strip, text=entrada.label, font=self.app.font_small,
                font_on=self._font_chip_on(), icon=self.spec.icon,
                command=self._command(str(entrada.path)), padding=(12, 7),
                parent_bg=tema.paper,
            )
            self._paint_chip(botao)
            botao.set_selected(str(entrada.path) == atual)
            self.buttons[str(entrada.path)] = botao

        self.show(atual)

    def _search_changed(self, *_args: str) -> None:
        self._place_hint()
        self.rebuild()

    def _paint_chip(self, botao: _JobChip) -> None:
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

    def _font_chip_on(self) -> Any:
        if not hasattr(self, "_chip_bold"):
            self._chip_bold = tkfont.Font(font=self.app.font_small)
            self._chip_bold.configure(weight="bold")
        return self._chip_bold

    def _flow(self) -> None:
        """Chips lado a lado na largura que houver; o que não cabe desce de linha."""
        largura = self.canvas.winfo_width()
        if largura <= 1:  # ainda não desenhado (janela escondida): uma largura típica
            largura = 800
        x = y = 0
        for botao in self.buttons.values():
            w = int(botao.cget("width"))
            if x and x + w > largura:
                x, y = 0, y + ROW_HEIGHT
            botao.place(x=x, y=y)
            x += w + CHIP_GAP
        altura = y + CHIP_HEIGHT if self.buttons else 1
        self.strip.configure(width=largura, height=altura)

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
        altura = max(CHIP_HEIGHT, min(pedido, ROW_HEIGHT * MAX_ROWS))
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
        self._flow()

        try:
            conteudo = entrada.path.read_text(encoding="utf-8")
        except OSError as exc:
            conteudo = f"Não consegui ler o arquivo:\n{caminho}\n\n{exc}"
        self._raw = conteudo
        # Desenhar o laudo custa caro (milhares de imagens no Text); se nada
        # mudou desde o último desenho, o que está na tela já está certo.
        chave = (caminho, conteudo, self.app.theme, _data_mark(entrada.path, entrada.suffix))
        if chave != self._drawn:
            self._render(conteudo or "(Arquivo vazio)", entrada.suffix, entrada.path)
            self._drawn = chave
        self.name_label.configure(text=entrada.details[0] if entrada.details else entrada.label)
        self.path_label.configure(text=caminho)
        pilulas = list(entrada.details[1:])
        falantes = _speaker_count(entrada.path, entrada.suffix)
        if falantes > 1:
            pilulas.insert(1 if len(pilulas) > 1 else len(pilulas), f"{falantes} falantes")
        destaque = entrada.job is not None and bool(entrada.job.model)
        self._set_pills(pilulas, destaque=destaque)
        self._show_tiles(entrada)
        self._set_buttons("normal")

    # ------------------------------------------------------ texto formatado --
    def _clear(self) -> None:
        """Esvazia o texto e solta as pílulas e imagens da renderização anterior."""
        self._drawn = None
        for janela in self._windows:
            janela.destroy()
        self._windows = []
        self._wide = []
        self.text.configure(state="normal")
        self.text.delete("1.0", "end")
        for nome in self.text.tag_names():
            if nome.startswith(("corpo_", "secao_", "abrir_")):
                self.text.tag_delete(nome)

    def _render(self, conteudo: str, sufixo: str, caminho: Path | None = None) -> None:
        """Põe o arquivo na tela com destaque; o arquivo em disco não muda."""
        self._style_tags()
        self._clear()
        if self.spec.key == "transcript" and caminho is not None:
            blocos = _speech_blocks(caminho)
            if blocos:
                self._render_speech(blocos)
                return
        if self.spec.key == "transcript":
            # As quebras do .txt são de largura fixa (80 colunas); em fonte de
            # leitura elas picotam o parágrafo. Junta as linhas de cada um.
            paragrafos = [" ".join(p.split()) for p in re.split(r"\n\s*\n", conteudo)]
            self.app._set_text(self.text, "\n\n".join(p for p in paragrafos if p))
            return
        if sufixo in (".srt", ".vtt"):
            falas = _cues(conteudo)
            if falas:
                self._render_cues(falas)
                return
            self.app._set_text(self.text, conteudo)
            return
        self._render_report(conteudo)

    # ------------------------------------------------------------ pílulas --
    def _pill(self, texto: str, fonte: Any, altura: int, largura: int | None = None) -> tk.Canvas:
        """Pílula do protótipo (.pill): fundo surface, borda line, texto soft.

        No `tk.Text` a borda não tem como ser tag; a pílula é um Canvas
        embutido, com o fundo desenhado uma vez por tamanho.
        """
        tema = self.app.theme
        largura = largura or fonte.measure(texto) + 18
        janela = tk.Canvas(self.text, width=largura, height=altura, bd=0,
                           highlightthickness=0, background=tema.paper)
        janela.create_image(0, 0, image=self._pill_image(largura, altura), anchor="nw")
        janela.create_text(largura / 2, altura / 2, text=texto, font=fonte, fill=tema.ink_soft)
        for evento in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
            janela.bind(evento, self._wheel_text)
        self._windows.append(janela)
        return janela

    #: Vão entre a pílula e o que vem antes/depois dela na linha.
    PILL_PADX = 0

    def _wheel_text(self, event: tk.Event) -> str:
        self.text.yview_scroll(self.app._wheel_delta(event), "units")
        return "break"

    def _put_pill(self, texto: str, tag: str, fonte: Any, altura: int, *tags: str) -> None:
        """Pílula na tela + o texto dela escondido (elide), para busca e testes."""
        self.text.window_create("end", window=self._pill(texto, fonte, altura), align="center",
                                padx=self.PILL_PADX)
        # A janela também leva as tags: espaçamento e tabulação de uma linha vêm
        # das tags do primeiro caractere dela.
        for nome in tags:
            self.text.tag_add(nome, "end-2c")
        self.text.insert("end", texto, (tag, *tags))

    def _render_cues(self, falas: list[tuple[str, str, str]]) -> None:
        """Uma fala por linha: número e tempo em pílula, o texto; linha fina entre elas."""
        texto, app = self.text, self.app
        fonte = app.font_mono_small
        altura = int(fonte.metrics("linespace")) + 6
        digitos = max((len(n) for n, _t, _f in falas), default=1)
        numero_w = fonte.measure("0" * digitos) + 18
        tempo_w = max(fonte.measure(t) for _n, t, _f in falas) + 18
        texto_x = numero_w + 10 + tempo_w + 12
        texto.tag_configure("cue", tabs=(numero_w + 10, texto_x), lmargin2=texto_x,
                            spacing1=7, spacing3=7)
        ordem: dict[str, int] = {}
        for indice, (numero, tempo, fala) in enumerate(falas):
            if indice:
                self._wide_line("sep", "divisoria")
            if numero:
                janela = self._pill(numero, fonte, altura, numero_w)
                texto.window_create("end", window=janela, align="center")
                texto.tag_add("cue", "end-2c")
                texto.insert("end", numero, ("numero_pilula", "cue"))
            texto.insert("end", "\t", "cue")
            self._put_pill(tempo, "tempo_pilula", fonte, altura, "cue")
            texto.insert("end", "\t", "cue")
            achado = _SPEAKER.match(fala)
            if achado:
                k = ordem.setdefault(achado.group(1), len(ordem))
                texto.insert("end", f"Falante {k + 1} ",
                             (f"falante_{k % len(SPEAKER_COLORS)}", "cue", "falante_cue"))
                fala = fala[achado.end():]
            texto.insert("end", fala + "\n", "cue")
        texto.configure(state="disabled")
        self._fit_wide(force=True)

    def _pill_image(self, largura: int, altura: int) -> Any:
        tema = self.app.theme
        chave = (largura, altura)
        if chave not in self._pill_cache:
            self._pill_cache[chave] = _round_image(
                largura, altura, fill=tema.surface, outline=tema.line, fundo=tema.paper,
                raio=altura // 2, master=self.text,
            )
        return self._pill_cache[chave]

    def _render_speech(self, blocos: list[tuple[int | None, float, str]]) -> None:
        """Um bloco por fala: "Falante N" + horário em pílula, depois o texto."""
        texto, app = self.text, self.app
        altura = int(app.font_mono_small.metrics("linespace")) + 4
        for indice, (falante, inicio, fala) in enumerate(blocos):
            if indice:
                texto.insert("end", "\n", "gap_fala")
            if falante is not None:
                texto.insert("end", f"Falante {falante + 1}",
                             (f"falante_{falante % len(SPEAKER_COLORS)}", "falante", "cabeca"))
                texto.insert("end", "  ", ("falante", "cabeca"))
            self._put_pill(_hms(inicio), "tempo_pilula", app.font_mono_small, altura, "cabeca")
            texto.insert("end", "\n", "cabeca")
            texto.insert("end", fala + "\n", "fala")
        texto.configure(state="disabled")

    # ------------------------------------------- seções que abrem e fecham --
    def _render_report(self, conteudo: str) -> None:
        """Cada "N. TÍTULO" vira um cartão (surface, borda, raio 12) que abre e fecha.

        O cartão é desenhado no próprio `tk.Text`: tampa de cima e de baixo
        são imagens da largura do texto, as linhas do meio têm fundo surface,
        uma imagem de 1 px de borda + recuo no começo e a margem direita na cor
        da borda. A seção 1 vem aberta, as outras fechadas, com "Abrir" à
        direita. O topo do laudo (antes da seção 1) repete o cabeçalho e a
        seção 1 e não aparece; o arquivo em disco e o "Copiar" não mudam.
        """
        texto = self.text
        linhas = conteudo.split("\n")
        titulos = [n for n, linha in enumerate(linhas) if _NUMERADA.match(linha)]
        self.sections = [linhas[n].strip() for n in titulos]
        self._open = [k == 0 for k in range(len(titulos))]
        if not titulos:
            texto.insert("end", conteudo, "kv_valor")
            texto.configure(state="disabled")
            return
        img = self._images
        for k, n in enumerate(titulos):
            fim = titulos[k + 1] if k + 1 < len(titulos) else len(linhas)
            corpo = linhas[n + 1:fim]
            if corpo and _REGUA.match(corpo[0]):
                corpo = corpo[1:]
            while corpo and not corpo[-1].strip():
                corpo.pop()
            while corpo and not corpo[0].strip():
                corpo.pop(0)
            sk, ck = f"secao_{k}", f"corpo_{k}"
            if k:
                texto.insert("end", "\n", "entre_cartoes")
            self._wide_line("topo", "tampa", sk)
            self._image(img["titulo"], "cartao", "titulo_linha", sk)
            texto.insert("end", _sentence(linhas[n]), ("secao", "cartao", "titulo_linha", sk))
            texto.insert("end", "\t", ("cartao", "titulo_linha", sk))
            texto.insert("end", "Abrir", ("abrir", f"abrir_{k}", "cartao", "titulo_linha", sk))
            texto.insert("end", "\n", ("cartao", "titulo_linha", sk))
            if corpo:
                self._image(img["vao"], "cartao", ck)
                texto.insert("end", "\n", ("cartao", "tampa", ck))
                for linha in corpo:
                    if _REGUA.match(linha):
                        continue  # réguas de "=" e "-" são do .txt; o cartão já separa
                    if not linha.strip():
                        self._image(img["vao"], "cartao", ck)
                        texto.insert("end", "\n", ("cartao", "tampa", ck))
                        continue
                    self._image(img["linha"], "cartao", ck)
                    achado = _KV.match(linha)
                    if achado:
                        recuo, chave, valor = achado.groups()
                        texto.insert("end", recuo + chave, ("kv_chave", "cartao", ck))
                        texto.insert("end", "\t" + valor, ("kv_valor", "cartao", ck))
                    else:
                        estilo = "subtitulo" if _SECAO.match(linha) else "kv_valor"
                        texto.insert("end", linha.rstrip(), (estilo, "cartao", ck))
                    texto.insert("end", "\n", ("cartao", ck))
            self._wide_line("base", "tampa", sk)
            def toggle(_event: tk.Event, section: int = k) -> None:
                self.toggle_section(section)

            for tag in (sk,):
                texto.tag_bind(tag, "<Button-1>", toggle)
                texto.tag_bind(tag, "<Enter>", lambda _e: texto.configure(cursor="hand2"))
                texto.tag_bind(tag, "<Leave>", lambda _e: texto.configure(cursor=""))
        for k in range(len(titulos)):
            texto.tag_configure(f"corpo_{k}", elide=not self._open[k])
            texto.tag_configure(f"abrir_{k}", elide=self._open[k])
        for tag in ("cartao", "titulo_linha", "abrir", "secao"):
            texto.tag_raise(tag)
        texto.configure(state="disabled")
        self._fit_wide(force=True)

    def _image(self, imagem: Any, *tags: str) -> None:
        nome = self.text.image_create("end", image=imagem, align="center")
        for tag in tags:
            self.text.tag_add(tag, nome)

    def _wide_line(self, tipo: str, *tags: str) -> None:
        """Linha só com uma imagem da largura do texto (tampa ou divisória)."""
        nome = self.text.image_create("end", image=self._wide_image(tipo), align="top")
        for tag in tags:
            self.text.tag_add(tag, nome)
        self.text.insert("end", "\n", ("tampa", *tags))
        self._wide.append((nome, tipo))

    def _text_width(self) -> int:
        return max(60, self.text.winfo_width() - 2 * int(self.text.cget("padx")))

    def _wide_image(self, tipo: str) -> Any:
        largura = self._text_width()
        chave = f"{tipo}:{largura}"
        if chave not in self._images:
            tema = self.app.theme
            if tipo == "sep":
                self._images[chave] = _edge_image(
                    largura, 1, fill=mix(tema.line, tema.paper, 0.4), outline=mix(
                        tema.line, tema.paper, 0.4), master=self.text)
            else:
                self._images[chave] = _round_image(
                    largura, CAP_HEIGHT, fill=tema.surface, outline=tema.line,
                    fundo=tema.paper, raio=12, master=self.text,
                    topo=tipo == "topo", base=tipo == "base",
                )
        return self._images[chave]

    def _fit_wide(self, *, force: bool = False) -> None:
        """Acompanha a largura do texto: tampas, divisórias e o "Abrir" à direita."""
        largura = self._text_width()
        if largura == self._wide_width and not force:
            return
        self._wide_width = largura
        for chave in [c for c in self._images if ":" in c and not c.endswith(f":{largura}")]:
            del self._images[chave]
        for nome, tipo in self._wide:
            self.text.image_configure(nome, image=self._wide_image(tipo))
        self.text.tag_configure("titulo_linha", tabs=(largura - CARD_PAD_X - 1, "right"))

    def _on_text_resized(self, _event: tk.Event) -> None:
        self._fit_wide()

    def toggle_section(self, k: int) -> None:
        if not 0 <= k < len(self._open):
            return
        self._open[k] = not self._open[k]
        self.text.tag_configure(f"corpo_{k}", elide=not self._open[k])
        self.text.tag_configure(f"abrir_{k}", elide=self._open[k])

    def _style_tags(self) -> None:
        tema, app, texto = self.app.theme, self.app, self.text
        self._pill_cache.clear()
        self._images.clear()
        # Transcrição: "Falante N" pequeno e em negrito, horário em pílula.
        texto.tag_configure("cabeca", spacing1=0, spacing3=3)
        texto.tag_configure("falante", font=self._font_speaker)
        texto.tag_configure("tempo_pilula", font=app.font_mono_small, elide=True)
        texto.tag_configure("numero_pilula", font=app.font_mono_small, elide=True)
        for i, campo in enumerate(SPEAKER_COLORS):
            texto.tag_configure(f"falante_{i}", foreground=getattr(tema, campo))
        texto.tag_configure("fala", spacing1=0, spacing2=4, spacing3=0, foreground=tema.ink)
        texto.tag_configure("gap_fala", font=self._gap_font, spacing1=6)
        # Legendas.
        texto.tag_configure("falante_cue", font=app.font_bold)
        texto.tag_configure("divisoria", spacing1=0, spacing3=0)
        # Relatório: cartões das seções.
        alto = int(app.font_mono_small.metrics("linespace"))
        self._images["titulo"] = _edge_image(CARD_PAD_X, int(app.font_bold.metrics(
            "linespace")) + 4, fill=tema.surface, outline=tema.line, master=texto)
        self._images["linha"] = _edge_image(CARD_PAD_X, alto + 2, fill=tema.surface,
                                            outline=tema.line, master=texto)
        self._images["vao"] = _edge_image(CARD_PAD_X, 6, fill=tema.surface,
                                          outline=tema.line, master=texto)
        texto.tag_configure("cartao", background=tema.surface, rmargin=1,
                            rmargincolor=tema.line, lmargin2=CARD_PAD_X + KEY_WIDTH,
                            tabs=(CARD_PAD_X + KEY_WIDTH,), spacing1=0, spacing3=0)
        texto.tag_configure("tampa", font=self._gap_font, spacing1=0, spacing3=0)
        texto.tag_configure("entre_cartoes", font=self._gap_font, spacing1=5)
        texto.tag_configure("secao", font=app.font_bold, foreground=tema.ink)
        texto.tag_configure("abrir", font=app.font_body, foreground=tema.ink_soft)
        texto.tag_configure("kv_chave", font=app.font_mono_small, foreground=tema.ink_soft)
        texto.tag_configure("kv_valor", font=app.font_mono_small, foreground=tema.ink)
        texto.tag_configure("subtitulo", font=app.font_bold, foreground=tema.ink)
        self._wide_width = 0

    def _place_hint(self) -> None:
        if self.search_var.get():
            self.search_hint.place_forget()
        else:
            self.search_hint.place(x=36, rely=0.5, anchor="w")

    def _wrap_path(self) -> None:
        largura = self._header.winfo_width() - self.pills_frame.winfo_reqwidth() - 24
        self.path_label.configure(wraplength=max(200, largura))

    def _set_pills(self, textos: list[str], *, destaque: bool = False) -> None:
        """Pílulas do cabeçalho; com `destaque`, a última (o modelo) vai em acento."""
        for pilula in self.header_pills:
            pilula.destroy()
        self.header_pills = []
        tema = self.app.theme
        for indice, texto in enumerate(textos):
            pilula = TextPill(self.pills_frame, text=texto, font=self.app.font_small,
                              parent_bg=tema.paper)
            pilula.configure(height=int(self.app.font_small.metrics("linespace")) + 6)
            if destaque and indice == len(textos) - 1:
                pilula.apply_theme(
                    fill=mix(tema.paper, tema.accent, 0.14 if tema.dark else 0.11),
                    outline=mix(tema.line, tema.accent, 0.5), foreground=tema.accent,
                    parent_bg=tema.paper,
                )
            else:
                pilula.apply_theme(fill=tema.surface, outline=tema.line,
                                   foreground=tema.ink_soft, parent_bg=tema.paper)
            pilula.pack(side="left", padx=(6, 0))
            self.header_pills.append(pilula)
        self._wrap_path()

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
        self.tiles_frame.pack(fill="x", pady=(0, 12), before=self.box or self.text_frame)

    def apply_theme(self) -> None:
        """Cores do que não é widget registrado no app (rótulos, chips, números)."""
        tema = self.app.theme
        for rotulo in self._plain_labels:
            rotulo.configure(background=tema.paper)
        self.name_label.configure(foreground=tema.ink)
        self.path_label.configure(foreground=tema.ink_soft)
        for quadro in self._plain_frames:
            quadro.configure(background=tema.paper)
        self.search_field.apply_theme(fill=tema.surface, outline=tema.line,
                                      parent_bg=tema.paper, icon_color=tema.ink_soft)
        self.search_hint.configure(background=tema.surface, foreground=tema.ink_soft)
        self.search_entry.configure(
            background=tema.surface, foreground=tema.ink, insertbackground=tema.accent,
            selectbackground=tema.selection, selectforeground=tema.selection_text,
        )
        if self.box is not None:
            self.box.apply_theme(fill=tema.paper, outline=tema.line, parent_bg=tema.paper)
        self.text.configure(background=tema.paper, foreground=tema.ink,
                            selectbackground=tema.selection,
                            selectforeground=tema.selection_text)
        self.text_scroll.apply_theme(thumb=mix(tema.paper, tema.ink_soft, 0.55),
                                     background=tema.paper)
        for bloco, titulo, valor in self.tiles:
            bloco.apply_theme(fill=tema.surface, outline=tema.line, parent_bg=tema.paper)
            titulo.configure(background=tema.surface, foreground=tema.ink_soft)
            valor.configure(background=tema.surface, foreground=tema.ink)
        if self.tiles:
            self.tiles[-1][2].configure(foreground=tema.accent)
        self._style_tags()
        # Só as cores mudam: recriar os chips relia a pasta e refazia tudo.
        for botao in self.buttons.values():
            self._paint_chip(botao)
        if self.current is not None:
            self.show(self.current)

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
