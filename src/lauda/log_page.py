"""Página "Registro" (0.20): hora discreta, nível em pílula, filtro e estado vazio.

Era uma caixa de texto vazia com uma frase no canto. Cada linha do log chega
como "HH:MM:SS  Nível  mensagem" (ver `QueueLogHandler`); aqui ela vira hora
apagada + pílula Info/Aviso/Erro + mensagem. A pílula tem contorno, e tag do
`tk.Text` não desenha borda: por isso ela é UMA imagem (Pillow 4×, texto na
mesma fonte mono), uma por nível, reaproveitada em todas as linhas. Assim
2000 linhas não viram 2000 widgets. O nome do nível continua no texto, numa
tag escondida, para busca e testes.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import tkinter as tk
from functools import lru_cache
from typing import Any

from PIL import Image, ImageDraw, ImageFont, ImageTk

from .widgets import (
    IconBadge,
    RoundedButton,
    RoundedCard,
    RoundedScrollbar,
    SegmentedPill,
    TextPill,
    mix,
    trace_var,
)

LINE = re.compile(r"^(\d{2}:\d{2}:\d{2})  (Info|Aviso|Erro)  (.*)$", re.S)
#: nível -> (tag, campo do tema com a cor; None = pílula neutra)
LEVELS = {"Info": ("nivel_info", None), "Aviso": ("nivel_aviso", "accent_warm"),
          "Erro": ("nivel_erro", "danger")}
FILTERS = ("Tudo", "Avisos", "Erros")
FILTER_LEVELS = {"Tudo": None, "Avisos": "Aviso", "Erros": "Erro"}


@lru_cache(maxsize=8)
def _font_file(family: str) -> str | None:
    """Arquivo da fonte (para o Pillow escrever na pílula com a mesma letra)."""
    if shutil.which("fc-match") is None:
        return None
    try:
        saida = subprocess.run(["fc-match", "-f", "%{file}", family], capture_output=True,
                               text=True, timeout=5, check=False).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None
    return saida or None


def _pil_font(family: str, px: int) -> Any:
    for caminho in (_font_file(family), "consola.ttf", "DejaVuSansMono.ttf"):
        if caminho:
            try:
                return ImageFont.truetype(caminho, px)
            except OSError:
                continue
    return ImageFont.load_default()


class LogView:
    # Medidas do protótipo (.log > div e .lvl): linha de 28 px, 2 px entre
    # linhas, pílula de 20 px de altura e 58 de largura, 8 px depois da hora
    # e 10 px antes da mensagem.
    ROW = 28
    ROW_GAP = 2
    PILL_H = 20
    PILL_W = 58
    PILL_X = 8           # respiro à esquerda, dentro da imagem
    PILL_AFTER = 10      # respiro à direita, dentro da imagem

    def __init__(self, app: Any, parent: tk.Misc) -> None:
        self.app = app
        self._images: dict[str, tuple[Any, Any]] = {}
        topo = tk.Frame(parent)
        topo.pack(fill="x", pady=(0, 10))
        self.top = topo
        self.filter_var = tk.StringVar(value=FILTERS[0])
        self.filter = SegmentedPill(topo, options=list(FILTERS), values=list(FILTERS),
                                    variable=self.filter_var, font=app.font_bold, height=36,
                                    parent_bg=app.theme.paper)
        # .seg do protótipo: 4 px de borda interna e entre opções, 14 px de
        # cada lado do rótulo.
        maior = max(app.font_bold.measure(o) for o in FILTERS)
        self.filter.configure(width=2 * SegmentedPill.PAD
                              + (len(FILTERS) - 1) * SegmentedPill.GAP
                              + len(FILTERS) * (maior + 28))
        self.filter.pack(side="left")
        app._segmented.append(self.filter)
        trace_var(self.filter, self.filter_var, lambda *_a: self.render())
        self.stage_pill = TextPill(topo, text="", font=app.font_small, dot=True)

        # .leitura do protótipo: caixa com contorno fino e raio 12 dentro do cartão.
        self.box = RoundedCard(parent, padding=6, radius=12, fill=app.theme.paper,
                               outline=app.theme.line, parent_bg=app.theme.paper)
        self.box.pack(fill="both", expand=True)
        self.frame, self.text = app._text_area(self.box.body)
        linha = max(self.PILL_H, int(app.font_mono_small.metrics("linespace")))
        respiro = self.ROW + self.ROW_GAP - linha
        self.text.configure(spacing1=respiro // 2, spacing3=respiro - respiro // 2,
                            wrap="none", font=app.font_mono_small, padx=10, pady=4)
        self.text.tag_configure("nivel", elide=True)

        # Estado vazio: selo + frase, por cima da área de texto.
        self.empty = tk.Frame(self.frame)
        self.badge = IconBadge(self.empty, icon="sliders", color=app.theme.accent,
                               paper=app.theme.paper, line=app.theme.line,
                               size=56, radius=14, parent_bg=app.theme.paper)
        self.badge.pack()
        self.empty_title = tk.Label(self.empty, text="Nada rodando agora", font=app.font_step)
        self.empty_title.pack(pady=(10, 6))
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

    def _pill_image(self, nivel: str, fundo: str, veu: str, borda: str, cor: str) -> Any:
        """Pílula inteira (contorno + nível) já com os respiros dos lados."""
        k = 4
        w, h = self.PILL_X + self.PILL_W + self.PILL_AFTER, self.PILL_H
        camada = Image.new("RGB", (w * k, h * k), fundo)
        ImageDraw.Draw(camada).rounded_rectangle(
            (self.PILL_X * k, 0, (self.PILL_X + self.PILL_W) * k - 1, h * k - 1),
            radius=h * k // 2, fill=veu, outline=borda, width=k)
        imagem = camada.resize((w, h), Image.Resampling.LANCZOS)
        fonte = self.app.font_mono_small
        tamanho = int(fonte.actual("size"))
        px = -tamanho if tamanho < 0 else tamanho * self.text.winfo_fpixels("1p")
        ImageDraw.Draw(imagem).text(
            (self.PILL_X + self.PILL_W / 2, h / 2), nivel, fill=cor, anchor="mm",
            font=_pil_font(fonte.actual("family"), round(px * 11 / 11.5)))
        return ImageTk.PhotoImage(imagem, master=self.text)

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
        texto.insert("end", hora, "hora")
        texto.image_create("end", image=self._images[nivel], align="center")
        texto.insert("end", nivel, ("nivel", tag))
        texto.insert("end", mensagem + "\n")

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
        # Sem linha nenhuma: nem filtro nem caixa, só selo e frase (protótipo).
        nada = not self.app._log_lines
        if nada:
            self.filter.pack_forget()
        elif not self.filter.winfo_manager():
            self.filter.pack(side="left")
        t = self.app.theme
        contorno = t.paper if nada else t.line
        if self.box._outline != contorno:
            self.box.set_surface(fill=t.paper, outline=contorno)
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
        pilula.configure(width=pilula.width_for(texto, self.app.font_small, dot=True))
        pilula.redraw()
        if not pilula.winfo_manager():
            pilula.pack(side="right")

    # ----------------------------------------------------------------- tema --
    def apply_theme(self) -> None:
        t = self.app.theme
        fundo = t.paper
        for nivel, (_tag, campo) in LEVELS.items():
            if campo is None:   # Info: pílula neutra, como .pill
                veu, borda, cor = t.surface, t.line, t.ink_soft
            else:
                cor = getattr(t, campo)
                veu = mix(fundo, cor, 0.14 if t.dark else 0.11)
                borda = mix(t.line, cor, 0.5)
            self._images[nivel] = self._pill_image(nivel, fundo, veu, borda, cor)
        self.text.tag_configure("hora", foreground=t.ink_soft)
        # A caixa é papel no claro e no escuro (no escuro o preview_bg é mais fundo).
        self.text.configure(background=fundo, foreground=t.ink)
        self.box.apply_theme(fill=fundo, outline=t.line if self.app._log_lines else fundo,
                             parent_bg=t.paper)
        for barra in self.frame.grid_slaves():
            if isinstance(barra, RoundedScrollbar):
                barra.apply_theme(thumb=mix(fundo, t.ink_soft, 0.55), background=fundo)
        for widget in (self.top, self.row, self.frame):
            widget.configure(background=t.paper)
        self.stage_pill.apply_theme(fill=mix(t.paper, t.accent, 0.14 if t.dark else 0.11),
                                    outline=mix(t.line, t.accent, 0.5), foreground=t.accent,
                                    parent_bg=t.paper)
        self.empty.configure(background=fundo)
        self.badge.apply_theme(color=t.accent, paper=fundo, line=t.line, parent_bg=fundo)
        self.empty_title.configure(background=fundo, foreground=t.ink)
        self.empty_text.configure(background=fundo, foreground=t.ink_soft)
        self.render()
