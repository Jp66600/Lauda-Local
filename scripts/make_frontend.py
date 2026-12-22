"""Gera o guia do front-end (docs/Lauda-Local-Front-End.pdf).

    python scripts/make_frontend.py

Duas metades: como a interface foi construída (para entender o que existe) e
como pedir mudanças nela (para escrever um prompt que produza a alteração certa
sem quebrar o resto).
"""

from __future__ import annotations

import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from _pdf_common import (
    AMBER,
    AMBER_LIGHT,
    ARROW,
    FONT,
    INK,
    INK_SOFT,
    PAGE_MARGIN,
    ROOT,
    RULE,
    TEAL,
    S,
    code,
    grid,
    note,
    para,
)
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
)
from reportlab.platypus.tableofcontents import TableOfContents

from lauda import APP_NAME, APP_VERSION

OUTPUT = ROOT / "docs" / "Lauda-Local-Front-End.pdf"
W = 170 * mm


class Doc(BaseDocTemplate):
    """Capa escura + miolo com rodapé e sumário navegável."""

    def __init__(self, path: str) -> None:
        super().__init__(
            path, pagesize=A4,
            title=f"{APP_NAME} {ARROW} Front-end",
            author=APP_NAME,
            subject="Como a interface foi feita e como pedir mudanças nela",
            creator=f"{APP_NAME} {APP_VERSION}",
            leftMargin=PAGE_MARGIN, rightMargin=PAGE_MARGIN,
            topMargin=18 * mm, bottomMargin=18 * mm,
        )
        width, height = A4
        self.addPageTemplates([
            PageTemplate(
                id="cover",
                frames=[Frame(0, 0, width, height, id="c", leftPadding=0,
                              rightPadding=0, topPadding=0, bottomPadding=0)],
                onPage=self._cover,
            ),
            PageTemplate(
                id="body",
                frames=[Frame(self.leftMargin, self.bottomMargin,
                              width - 2 * PAGE_MARGIN, height - 36 * mm, id="b")],
                onPage=self._body,
            ),
        ])
        self._counter = 0

    def _cover(self, canvas, doc) -> None:
        width, height = A4
        canvas.saveState()
        canvas.setFillColor(INK)
        canvas.rect(0, 0, width, height, stroke=0, fill=1)
        canvas.setFillColor(AMBER_LIGHT)
        canvas.rect(0, height - 6 * mm, width, 6 * mm, stroke=0, fill=1)
        canvas.restoreState()

    def _body(self, canvas, doc) -> None:
        width, _ = A4
        canvas.saveState()
        canvas.setStrokeColor(RULE)
        canvas.setLineWidth(0.5)
        canvas.line(PAGE_MARGIN, 14 * mm, width - PAGE_MARGIN, 14 * mm)
        canvas.setFont(FONT, 8)
        canvas.setFillColor(INK_SOFT)
        canvas.drawString(PAGE_MARGIN, 10 * mm, f"{APP_NAME} {APP_VERSION} — front-end")
        canvas.drawRightString(width - PAGE_MARGIN, 10 * mm, str(canvas.getPageNumber() - 1))
        canvas.restoreState()

    def beforeDocument(self) -> None:
        self._counter = 0

    def afterFlowable(self, flowable) -> None:
        if not isinstance(flowable, Paragraph) or flowable.style.name not in ("h1", "h2"):
            return
        text = flowable.getPlainText()
        if text == "Sumário":
            return
        self._counter += 1
        key = f"f{self._counter}"
        self.canv.bookmarkPage(key)
        level = 0 if flowable.style.name == "h1" else 1
        self.notify("TOCEntry", (level, text, self.page - 1, key))
        self.canv.addOutlineEntry(text, key, level=level, closed=False)


def h(text: str, level: str = "h1") -> Paragraph:
    return Paragraph(text, S[level])


def build() -> Path:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    doc = Doc(str(OUTPUT))
    story: list = []

    # ------------------------------------------------------------------ capa --
    story += [
        Spacer(1, 80 * mm),
        para(APP_NAME, "cover_title"),
        para("Front-end", "cover_sub"),
        Spacer(1, 4 * mm),
        para(
            "Como a interface foi construída<br/>"
            "e como escrever um prompt para mudá-la.",
            "cover_sub",
        ),
        Spacer(1, 45 * mm),
        para(
            f"Versão {APP_VERSION}  |  {date.today().strftime('%d/%m/%Y')}<br/>"
            "Documento para quem vai alterar a tela",
            "cover_meta",
        ),
        NextPageTemplate("body"),
        PageBreak(),
    ]

    toc = TableOfContents()
    toc.levelStyles = [S["toc1"], S["toc2"]]
    toc.dotsMinLevel = 0
    story += [h("Sumário"), Spacer(1, 3 * mm), toc, PageBreak()]

    # =================================================================== 1 ====
    story += [
        h("1. O que é o front-end deste projeto"),
        para(
            "A interface desktop do Lauda Local é um aplicativo <b>Electron + React + "
            "TypeScript + Tailwind CSS</b>. Os arquivos compilados são carregados "
            "diretamente do disco em produção — sem servidor HTTP aberto para a rede — "
            "e o motor Python roda em processos separados via ponte JSON.",
            "lead",
        ),
        para(
            "Toda a camada visual mora em <font name='Mono' size='9'>src/</font> e a "
            "orquestração desktop (fila persistente, preload isolado, validação IPC, "
            "agendamento e logs) mora em <font name='Mono' size='9'>electron/</font>. "
            "A UI Tkinter legada foi descontinuada e removida; a camada compartilhada "
            "<font name='Mono' size='9'>src/lauda/theme.py</font> permanece apenas com "
            "paletas e persistência de preferências em "
            "<font name='Mono' size='9'>~/.lauda/ui.json</font>."
        ),
        h("Arquivos principais da interface", "h2"),
        grid(
            ["Caminho", "Papel", "Responsabilidade"],
            [
                ["src/App.tsx", "Shell e estado global",
                 "Roteamento entre telas, contexto Desktop, fila, tarefas de manutenção, "
                 "atalhos globais (Ctrl+K) e diálogo de fechamento com trabalho ativo."],
                ["src/desktop.tsx", "Sistema visual",
                 "Helpers de classe Tailwind, componentes base (&lt;Field&gt;, botões, "
                 "cartões) e acesso tipado ao preload."],
                ["src/index.css / tailwind.config.js", "Tokens de tema",
                 "Variáveis CSS semânticas para claro, escuro e alto contraste "
                 "(forced-colors), incluindo --lauda-media-name."],
                ["src/pages/* e src/components/*", "Telas e painéis",
                 "Novo trabalho, Hub de Resultados, Editor de Vídeo e Legendas, "
                 "Arquivos, Desempenho, Logs, Configurações e Ajuda."],
                ["electron/main.ts, preload.cts, contracts.ts, validation.ts", "Ponte IPC",
                 "Preload CommonJS isolado, validação estrita de contratos, fila serial "
                 "persistente (jobs.ts) e chamadas ao backend Python."],
            ],
            widths=[46 * mm, 32 * mm, W - 78 * mm],
        ),
        Spacer(1, 3 * mm),
        note(
            "Separação clara de camadas",
            "O renderer React não tem acesso direto ao Node nem ao sistema de arquivos. "
            "Qualquer nova ação precisa atravessar o contrato tipado em "
            "<b>electron/contracts.ts</b>, a validação em <b>electron/validation.ts</b> "
            "e o canal seguro em <b>electron/preload.cts</b>.",
            AMBER,
        ),
        h("A árvore de telas", "h2"),
        code([
            "BrowserWindow (Electron)",
            " +-- App.tsx (Sidebar + Header + modais/toasts)",
            "      +-- JobPage            Novo trabalho (DropZone, OutputPlanPicker, QueuePanel)",
            "      +-- ResultsPage        Hub de Resultados (Resumo, Transcricao, Legendas, Arquivos/Video, Chat)",
            "      +-- VideoEditorPage    Workstation NLE (explorador, monitor, inspetor, timeline)",
            "      +-- FilesPage          Historico, importacao/exportacao e checkpoints",
            "      +-- LimitsPage         Desempenho (Resumo, Limites, Diagnostico e GPU/Vulkan)",
            "      +-- SettingsPage       Configuracoes (Geral, Modelos/Ollama, Equipe/Vozes, Pastas monitoradas)",
            "      +-- LogPage            Logs ao vivo (worker e aplicativo, busca, paginacao e exportacao)",
            "      +-- HelpPage           Ajuda orientada a tarefas",
        ]),
        PageBreak(),
    ]

    # =================================================================== 2 ====
    story += [
        h("2. Tokens de tema e acessibilidade"),
        para(
            "Os temas claro e escuro usam tokens CSS semânticos definidos em "
            "<font name='Mono' size='9'>src/index.css</font> e mapeados no Tailwind em "
            "<font name='Mono' size='9'>tailwind.config.js</font>. A preferência do "
            "usuário continua salva em <font name='Mono' size='9'>~/.lauda/ui.json</font> "
            "com suporte a <b>auto</b>, <b>claro</b> e <b>escuro</b>.",
            "lead",
        ),
        grid(
            ["Token", "Para que serve", "Claro", "Escuro"],
            [
                ["canvas", "Fundo da janela", "#F4F6FA", "#0F1218"],
                ["paper", "Fundo dos painéis e cartões", "#FFFFFF", "#171B23"],
                ["surface", "Áreas internas (zona de soltar)", "#F7F9FC", "#1C222C"],
                ["sidebar", "Fundo da barra lateral", "#EDF0F5", "#12161D"],
                ["ink / inkSoft", "Texto principal e secundário", "#12151C / #4A5163", "#E8EAF0 / #9AA3B4"],
                ["line", "Bordas e divisórias", "#D9DEE7", "#2B313D"],
                ["accent", "Destaques e foco ativo", "#1F7A73", "#5ECDC3"],
                ["accentWarm", "Avisos", "#B26A00", "#FFB02E"],
                ["danger", "Erros", "#B3261E", "#FF6B60"],
                ["media", "Destaque de nome de mídia (--lauda-media-name)", "#1D4ED8", "#82B4FF"],
            ],
            widths=[36 * mm, W - 36 * mm - 56 * mm, 28 * mm, 28 * mm],
        ),
        Spacer(1, 3 * mm),
        note(
            "Contraste e teclado",
            "Todos os fluxos devem preservar razão de contraste WCAG AA nos dois temas, "
            "suporte a <b>forced-colors</b>, foco visível, skip link, alvos clicáveis "
            ">= 24×24 px e diálogos nativos (&lt;dialog&gt;) com retorno seguro no Esc.",
            TEAL,
        ),
        PageBreak(),
    ]

    # =================================================================== 3 ====
    story += [
        h("3. Fluxos principais e componentes compartilhados"),
        para(
            "Em <b>Novo trabalho</b>, <font name='Mono' size='9'>OutputPlanPicker</font> "
            "ocupa o topo abaixo da seleção de mídia: todos os formatos do catálogo são "
            "independentes, com contador, resumo, Limpar seleção, bloqueio de zero saídas "
            "e ZIP separado. Escolher saídas preserva modelo, resumo e tempos por palavra.",
        ),
        para(
            "<font name='Mono' size='9'>SpeakerHintsListEditor</font> é compartilhado "
            "entre <font name='Mono' size='9'>JobPage</font> e "
            "<font name='Mono' size='9'>QueuePanel</font>: cada falante ocupa uma linha "
            "com chaves estáveis, preservando pontuação e compartilhando os limites de "
            "128 entradas e 128 caracteres com a validação IPC.",
        ),
        para(
            "<font name='Mono' size='9'>OllamaServiceStatus</font> compartilha o "
            "diagnóstico acionável entre as abas de IA/Modelos: estado estruturado, "
            "detalhe técnico recolhido, inicialização local cancelável e atualização "
            "antes de liberar downloads. <font name='Mono' size='9'>AsrGpuHelp</font> "
            "compartilha a orientação para <font name='Mono' size='9'>whisper.cpp</font> "
            "Vulkan (pesos GGML gerenciados explicitamente e confirmação real nos logs).",
        ),
        para(
            "O <b>Editor de vídeo</b> ocupa a altura útil de main sem rolagem global. "
            "VideoExplorer contém abas de legendas/trabalhos/presets e miniaturas por streaming "
            "local; VideoDockDivider ajusta proporções com ponteiro ou teclado. O monitor "
            "central e o inspetor têm áreas próprias; VideoTimeline fica acoplada na base "
            "com snap, auto-scroll, modos de cursor e zoom ancorado em Ctrl + roda. "
            "O histórico de edição e os contratos IPC de salvamento/clipes são preservados. "
            "SpeakerSubtitlePreferences aplica max_words/target_cps por falante; a prévia "
            "e cues.py dividem pelas mesmas fronteiras de palavras, com estimativa proporcional "
            "quando os tempos não correspondem ao texto. Preferências opcionais sobrevivem "
            "a JSON, edição e snapshots de pessoas. voice_rhythm.py acumula estatísticas "
            "somente de amostras revisadas, com contribuição limitada ao desempate acústico.",
        ),
        para(
            "Em <font name='Mono' size='9'>LogPage</font>, os números originais por "
            "arquivo são preservados sob filtros, busca e paginação de 400 linhas, com "
            "contagem assíncrona em <font name='Mono' size='9'>electron/logs.ts</font> e "
            "exportação atômica da visão filtrada ou do arquivo completo via diálogo nativo.",
        ),
        para(
            "Em <font name='Mono' size='9'>SettingsPage</font>, as preferências são "
            "enviadas por IPC validado para <font name='Mono' size='9'>ui.json</font>, "
            "enquanto a fila captura um snapshot das opções por trabalho ao enfileirar.",
        ),
        PageBreak(),
    ]

    # =================================================================== 4 ====
    story += [
        h("4. Regras de qualidade e validação"),
        grid(
            ["Regra", "Por quê", "Como é verificada"],
            [
                ["Textos da interface em português do Brasil; identificadores em inglês",
                 "Consistência com o código e documentação",
                 "Revisão de componentes e testes de acessibilidade"],
                ["Tokens semânticos para claro, escuro e alto contraste",
                 "Evita regressão visual ao alternar temas",
                 "tests/media-filename.test.mjs e smokes em claro/escuro"],
                ["Contratos IPC e preload estritos",
                 "Isola o renderer do sistema operacional",
                 "electron/validation.ts e tests/contracts.test.mjs"],
                ["Acessibilidade por teclado e foco seguro",
                 "Navegação completa sem mouse e com leitores de tela",
                 "tests/accessibility.test.mjs e desktop-smoke.mjs --run24"],
                ["Build, testes Node/Python, ruff e mypy limpos",
                 "Barra única de qualidade em Linux e Windows",
                 "npm run build; npm test; pytest tests; ruff; mypy"],
            ],
            widths=[46 * mm, 44 * mm, W - 90 * mm],
            mono_columns=(),
            strong_columns=(0,),
        ),
        Spacer(1, 4 * mm),
        h("Comandos de verificação", "h2"),
        code([
            "npm run build                      compila React, Vite e Electron",
            "npm test                           testes Node, fila, contratos e acessibilidade",
            "npm run test:desktop               integracao Electron + Python isolada",
            "pytest tests -q                    suite Python completa",
            "ruff check src tests scripts       lint Python",
            "mypy src                           checagem de tipos",
            "python scripts/make_frontend.py    regera este PDF",
        ]),
        Spacer(1, 4 * mm),
        note(
            "Os outros documentos",
            "<b>Como usar e pra que serve</b> é o guia do usuário; <b>Manual</b> cobre "
            "a operação em detalhe; <b>Decisões técnicas</b> explica o porquê da "
            "arquitetura inteira, incluindo transcrição, diarização e desempenho. Este "
            "aqui trata do front-end Electron/React.",
            TEAL,
        ),
    ]

    doc.multiBuild(story)
    return OUTPUT


def main() -> int:
    path = build()
    print(f"guia do front-end: {path} ({path.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
