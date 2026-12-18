"""Testes do aplicativo de janela (Tkinter).

Não abrem janela visível: a raiz é criada e escondida com `withdraw()`. O laço
de eventos é bombeado à mão com `update()` para não travar o pytest.

Usa o vídeo mudo de propósito: o pipeline roda inteiro sem precisar carregar
nenhum modelo de transcrição, então o teste é rápido e não depende de download.
"""

from __future__ import annotations

import time
import types
from pathlib import Path

import pytest
from conftest import ffmpeg_required

tkinter = pytest.importorskip("tkinter", reason="Tkinter não disponível neste Python")


@pytest.fixture(scope="session")
def tk_root():
    """Uma única raiz Tcl para toda a sessão.

    Criar e destruir vários `Tk()` no mesmo processo corrompe o interpretador
    Tcl ("invalid command name tcl_findLibrary"), então cada teste ganha uma
    Toplevel filha em vez de uma raiz nova.
    """
    try:
        root = tkinter.Tk()
    except tkinter.TclError as exc:  # pragma: no cover - sem ambiente gráfico
        pytest.skip(f"sem servidor gráfico: {exc}")
    root.withdraw()
    yield root
    root.destroy()


@pytest.fixture()
def app(tk_root, tmp_path: Path, monkeypatch):
    """Cria o aplicativo com a janela escondida e o encerra ao final."""
    from lauda import desktop, theme

    # A preferência de tema não pode vazar para o perfil real do usuário.
    monkeypatch.setattr(theme, "PREFS_PATH", tmp_path / "ui.json")

    window = tkinter.Toplevel(tk_root)
    window.withdraw()
    instance = desktop.LaudaApp(window)
    instance.folder_var.set(str(tmp_path))
    # Teste não pode abrir janela do Explorador na máquina de quem roda a suíte.
    instance.var_open_folder.set(False)
    # Os vídeos de teste são compartilhados: mover o original só onde o teste
    # trabalha numa cópia.
    instance.var_move_original.set(False)
    try:
        yield instance
    finally:
        instance.shutdown()
        window.destroy()


def _drenar(app, ciclos: int = 12) -> None:
    """Roda o laço só o bastante para a fila chegar aos widgets.

    Diferente do `_pump`, não espera worker nenhum: serve para o que a própria
    janela põe na fila, como as linhas do registro.
    """
    for _ in range(ciclos):
        app.root.update()
        time.sleep(0.02)


def _pump(app, seconds: float = 120.0) -> None:
    """Roda o laço de eventos até o worker terminar (ou estourar o tempo)."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        app.root.update()
        if app.worker is not None and not app.worker.is_alive():
            for _ in range(20):  # deixa a fila de progresso ser drenada
                app.root.update()
                time.sleep(0.02)
            return
        time.sleep(0.02)
    raise AssertionError("o processamento não terminou no tempo esperado")


def test_janela_abre_com_o_passo_a_passo(app):
    assert app.root.title().startswith("Lauda Local")
    ajuda = app.page_help
    assert ajuda.title_label.cget("text") == "Como usar em 4 passos"
    assert [c.title for c in ajuda.steps] == [
        "Escolher o arquivo", "Conferir a pasta", "Ligar recursos", "Processar"]
    # Os botões de cada página só liberam quando há arquivo para mostrar.
    assert str(app.page_report.button_folder["state"]) == "disabled"


def test_pasta_de_saida_ja_vem_preenchida(app, tmp_path: Path):
    assert app.folder_var.get() == str(tmp_path)


def test_processar_sem_arquivo_avisa_e_nao_roda(app, monkeypatch):
    avisos: list[str] = []
    monkeypatch.setattr(
        "lauda.desktop.messagebox.showwarning",
        lambda title, message, **k: avisos.append(message),
    )
    app.start()
    assert avisos and "Escolha primeiro um arquivo" in avisos[0]
    assert app.worker is None


def test_selecao_de_modelo_e_idioma_viram_valores_reais(app):
    from lauda.desktop import LANGUAGES, MODEL_LABELS

    app.language_var.set("Português")
    app.model_var.set("Rascunho — bem rápido (tiny)")
    assert app._selected(app.language_var, LANGUAGES) == "pt"
    assert app._selected(app.model_var, MODEL_LABELS) == "tiny"


@ffmpeg_required
def test_processa_e_mostra_a_previa_na_janela(app, silent_video: Path, tmp_path: Path):
    """Fluxo completo: escolher arquivo, processar, ver o relatório na aba."""
    import shutil

    from lauda.organize import JOB_ROOT_DIRNAME, job_folder_name

    origem = tmp_path / "entrada" / silent_video.name
    origem.parent.mkdir()
    shutil.copy(silent_video, origem)
    nome = job_folder_name(None, origem, None)
    app.var_move_original.set(True)
    app.input_path = origem
    app.start()
    _pump(app)

    assert app.result is not None, "o resultado não chegou à interface"

    previa = app.page_report.text.get("1.0", "end-1c")
    # Na tela o laudo começa direto nas seções (o topo repete o cabeçalho).
    assert "1. Identidade do arquivo" in previa, "o relatório não foi carregado na prévia"
    assert silent_video.name in previa

    # 0.20: os arquivos gerados ficam no laudo; a página Arquivos mostra o trabalho na tabela.
    assert len(app.files_rows) == 1 and app.files_selected is app.files_rows[0].entry

    # Os arquivos existem mesmo, na pasta do trabalho dentro da escolhida.
    raiz = tmp_path / JOB_ROOT_DIRNAME
    assert (raiz / nome / f"{nome}.zip").exists()
    assert (raiz / nome / origem.name).exists(), "o original foi para a pasta"
    assert not origem.exists()
    gerado = raiz / ".arquivos" / f"{silent_video.stem}.report.txt"
    assert gerado.exists()

    for button in (app.page_report.button_folder, app.page_report.button_copy,
                   app.page_report.button_third):
        assert str(button["state"]) == "normal", "botões de resultado continuaram travados"

    assert app.progress["value"] == 100


@ffmpeg_required
def test_erro_do_pipeline_vira_mensagem_amigavel(app, invalid_file: Path, monkeypatch):
    erros: list[str] = []
    monkeypatch.setattr(
        "lauda.desktop.messagebox.showerror",
        lambda title, message, **k: erros.append(message),
    )
    app.input_path = invalid_file
    app.start()
    _pump(app, seconds=60.0)

    assert erros, "o erro não chegou ao usuário"
    assert "não conseguiu ler" in erros[0]
    # A janela volta a ficar utilizável.
    assert str(app.go_button["state"]) == "normal"


# --------------------------------------------------------------------------- #
# Tema
# --------------------------------------------------------------------------- #
def test_alterna_para_o_modo_escuro(app):
    from lauda.theme import DARK, LIGHT

    app.set_theme("claro")
    assert app.theme is LIGHT
    assert app.theme_segments.labels == ["Claro", "Escuro"]
    assert app.theme_segments.index == 0

    app.theme_segments.select(1)
    assert app.theme is DARK
    assert app.theme_choice == "escuro"
    assert app.theme_segments.index == 1

    app.toggle_theme()
    assert app.theme is LIGHT and app.theme_segments.index == 0


def test_o_modo_escuro_repinta_a_previa(app):
    from lauda.theme import DARK, LIGHT

    app.set_theme("claro")
    claro = app.page_report.text.cget("background")

    app.set_theme("escuro")
    escuro = app.page_report.text.cget("background")

    # As páginas de resultado leem no papel, como no protótipo da 0.20.
    assert claro.lower() == LIGHT.paper.lower()
    assert escuro.lower() == DARK.paper.lower()
    assert app.page_report.text.cget("foreground").lower() == DARK.ink.lower()
    # Todas as abas, não só a que estava visível.
    escuros = {DARK.paper.lower(), DARK.preview_bg.lower()}
    for widget in app._texts:
        assert widget.cget("background").lower() in escuros


def test_a_escolha_de_tema_fica_guardada(app, tmp_path: Path):
    from lauda.theme import load_choice

    app.set_theme("escuro")
    assert load_choice() == "escuro"
    assert (tmp_path / "ui.json").exists()


def test_tema_invalido_e_recusado(app):
    with pytest.raises(ValueError):
        app.set_theme("roxo")


def test_troca_de_tema_nao_apaga_o_relatorio(app, silent_video: Path):
    """Repintar não pode limpar o que já está na tela."""
    conteudo = "== RELATORIO DE TESTE =="
    app._set_text(app.page_report.text, conteudo)
    app.set_theme("escuro")
    assert app.page_report.text.get("1.0", "end-1c") == conteudo
    assert str(app.page_report.text["state"]) == "disabled", "a prévia continua só de leitura"


# --------------------------------------------------------------------------- #
# Limites de uso (os sliders)
# --------------------------------------------------------------------------- #
def test_sliders_comecam_no_padrao(app):
    from lauda.limits import DEFAULT

    assert app.limits == DEFAULT
    assert app.limit_vars["cpu_percent"].get() == DEFAULT.cpu_percent
    assert app.limit_value_labels["cpu_percent"]["text"] == "100%"


def test_slider_arredonda_para_multiplos_de_cinco(app):
    app._on_slider("cpu_percent", "37.4")
    assert app.limit_vars["cpu_percent"].get() == 35
    assert app.limits.cpu_percent == 35
    assert app.limit_value_labels["cpu_percent"]["text"] == "35%"


def test_o_cursor_acompanha_o_arredondamento(app):
    """O desenho e o número precisam concordar."""
    app._on_slider("cpu_percent", "37.4")
    assert app.limit_scales["cpu_percent"].get() == pytest.approx(35, abs=0.01)


def test_gpu_em_zero_mostra_desligada(app):
    app._on_slider("gpu_percent", "0")
    assert app.limit_value_labels["gpu_percent"]["text"] == "desligada"
    assert app.limits.use_gpu is False


def test_slider_respeita_o_minimo(app):
    """CPU não pode ir a zero: o app ficaria inutilizável."""
    app._on_slider("cpu_percent", "0")
    assert app.limit_vars["cpu_percent"].get() == 10


def test_limites_ficam_salvos_no_perfil(app):
    from lauda.limits import load

    app._on_slider("ram_percent", "30")
    assert load().ram_percent == 30


def test_voltar_ao_padrao(app):
    from lauda.limits import DEFAULT

    app._on_slider("cpu_percent", "20")
    app._on_slider("gpu_percent", "0")
    assert app.limits != DEFAULT

    app.reset_limits()
    assert app.limits == DEFAULT
    assert app.limit_value_labels["gpu_percent"]["text"] == "100%"


def test_resumo_explica_o_efeito(app):
    app._on_slider("gpu_percent", "0")
    texto = app.limits_summary["text"]
    assert "GPU desligada" in texto
    assert "rodaria em cpu" in texto, "o resumo precisa dizer onde vai rodar"


def test_os_limites_chegam_ao_processamento(app, silent_video: Path, monkeypatch):
    """O slider só vale se o valor realmente atravessar até o job."""
    capturado: dict = {}

    def fake_run(options, progress=None, on_event=None, cancel=None, **kwargs):
        capturado["limits"] = options.limits
        raise LaudaErrorForTest("parando aqui de propósito")

    from lauda import runner

    class LaudaErrorForTest(Exception):
        pass

    monkeypatch.setattr(runner, "run_with_recovery", fake_run)
    monkeypatch.setattr(
        "lauda.desktop.messagebox.showerror", lambda title, message, **k: None
    )

    app._on_slider("cpu_percent", "40")
    app._on_slider("gpu_percent", "0")
    app.input_path = silent_video
    app.start()
    _pump(app, seconds=30.0)

    assert capturado["limits"].cpu_percent == 40
    assert capturado["limits"].use_gpu is False


def test_aviso_de_recuperacao_aparece_no_status(app):
    app._on_recovery("travou", "O processamento parou de responder.")
    assert "parou de responder" in app.status_label["text"]
    assert app.recovery_messages == ["O processamento parou de responder."]


# --------------------------------------------------------------------------- #
# Modo rápido
# --------------------------------------------------------------------------- #
def test_modo_rapido_comeca_desligado(app):
    assert app.var_fast.get() is False


def test_o_resumo_diz_o_modo(app):
    assert "sequencial" in app.limits_summary["text"]
    app.var_fast.set(True)
    app._refresh_limits_summary()
    assert "em lotes" in app.limits_summary["text"]


def test_o_modo_rapido_chega_ao_processamento(app, silent_video, monkeypatch):
    from lauda import runner
    from lauda.desktop import BATCH_SIZE

    capturado: dict = {}

    def fake_run(options, progress=None, on_event=None, cancel=None, **kwargs):
        capturado["batch_size"] = options.batch_size
        raise RuntimeError("parando aqui")

    monkeypatch.setattr(runner, "run_with_recovery", fake_run)
    monkeypatch.setattr(
        "lauda.desktop.messagebox.showerror", lambda title, message, **k: None
    )

    app.var_fast.set(True)
    app.input_path = silent_video
    app.start()
    _pump(app, seconds=30.0)

    assert capturado["batch_size"] == BATCH_SIZE


def test_a_janela_volta_se_tiver_sido_minimizada(app, monkeypatch):
    """O usuário sai, o Windows minimiza, ele volta — o resultado tem de estar lá."""
    chamadas: list[str] = []
    monkeypatch.setattr(app.root, "wm_state", lambda: "iconic")
    monkeypatch.setattr(app.root, "deiconify", lambda: chamadas.append("deiconify"))

    app._restore_if_minimized()
    assert chamadas == ["deiconify"]


def test_janela_normal_nao_e_mexida(app, monkeypatch):
    chamadas: list[str] = []
    monkeypatch.setattr(app.root, "wm_state", lambda: "normal")
    monkeypatch.setattr(app.root, "deiconify", lambda: chamadas.append("deiconify"))

    app._restore_if_minimized()
    assert chamadas == [], "não devemos mexer numa janela que está visível"


def _clique(widget, x: int = 8, y: int = 8) -> None:
    """Dispara o tratador de clique do widget.

    A janela dos testes fica escondida (`withdraw`), e o Tk não entrega eventos
    de mouse a widgets não mapeados. Então checamos que o vínculo existe e
    chamamos o tratador com um evento montado à mão.
    """
    evento = tkinter.Event()
    evento.x, evento.y = x, y
    if hasattr(widget, "_toggle"):                      # ToggleSwitch
        assert "<Button-1>" in widget.bind()
        widget._toggle(evento)
    elif hasattr(widget, "_on_release"):                # RoundedButton
        assert "<Button-1>" in widget.bind()
        # O botão só dispara se a soltura cair dentro dele — e, com a janela
        # escondida, "dentro" é 1x1. O clique tem de respeitar essa caixa.
        evento.x = min(x, widget.winfo_width())
        evento.y = min(y, widget.winfo_height())
        widget._on_press(evento)
        widget._on_release(evento)
    else:                                               # RoundedScrollbar
        assert "<Button-1>" in widget.bind()
        widget._press(evento)


def _com_tamanho(widget, width: int, height: int, monkeypatch) -> None:
    """Finge a geometria: numa janela escondida o Tk devolve 1x1."""
    monkeypatch.setattr(widget, "winfo_width", lambda: width)
    monkeypatch.setattr(widget, "winfo_height", lambda: height)


def test_o_interruptor_liga_e_desliga_no_clique(app):
    """O interruptor é desenhado no Canvas: o clique tem de continuar valendo."""
    from lauda.widgets import ToggleSwitch

    switch = next(s for s in app._switches if s._variable is app.var_diarize)
    assert isinstance(switch, ToggleSwitch)

    assert app.var_diarize.get() is False
    _clique(switch)
    assert app.var_diarize.get() is True, "clicar tem de ligar"
    _clique(switch)
    assert app.var_diarize.get() is False, "clicar de novo tem de desligar"


def test_o_interruptor_acompanha_a_variavel(app, monkeypatch):
    """Ligar por código (ex.: perfil salvo) tem de repintar o interruptor."""
    switch = next(s for s in app._switches if s._variable is app.var_diarize)
    _com_tamanho(switch, 300, 34, monkeypatch)

    app.var_diarize.set(True)
    app.root.update_idletasks()
    switch.redraw()
    assert switch.find_all(), "o interruptor ligado tem de estar desenhado"


def test_a_barra_de_rolagem_some_quando_tudo_cabe(app, monkeypatch):
    """Sem conteúdo para rolar não há cursor desenhado — a barra fica limpa."""
    barra = app._scrollbars[0]
    _com_tamanho(barra, 10, 300, monkeypatch)

    barra.set(0.0, 1.0)
    assert barra.find_all() == (), "tudo visível: nada a desenhar"

    barra.set(0.0, 0.25)
    assert barra.find_all() != (), "com conteúdo maior que a tela o cursor aparece"


def test_a_barra_de_rolagem_pede_moveto_ao_arrastar(app, monkeypatch):
    """Ela substitui a ttk.Scrollbar: tem de falar o mesmo protocolo do Tk."""
    from lauda.widgets import RoundedScrollbar

    pedidos: list[tuple] = []
    barra = RoundedScrollbar(
        app.root, orient="vertical", command=lambda *args: pedidos.append(args)
    )
    _com_tamanho(barra, 10, 200, monkeypatch)
    barra.set(0.0, 0.5)

    _clique(barra, x=5, y=180)
    assert pedidos, "o clique na trilha tem de mover a visão"
    acao, fracao = pedidos[-1]
    assert acao == "moveto"
    assert 0.0 <= fracao <= 0.5, "não pode passar do fim do conteúdo"
    barra.destroy()


def test_nenhum_widget_retangular_do_ttk_sobrou(app):
    """Guarda o visual arredondado: quem voltar ao ttk quebra este teste."""
    import tkinter.ttk as ttk

    def varrer(widget):
        yield widget
        for filho in widget.winfo_children():
            yield from varrer(filho)

    proibidos = (ttk.Checkbutton, ttk.Scrollbar, ttk.Notebook, ttk.Scale, ttk.Progressbar)
    encontrados = [w for w in varrer(app.root) if isinstance(w, proibidos)]
    assert encontrados == [], f"widgets quadrados do ttk na tela: {encontrados}"


# --------------------------------------------------------------------------- #
# Tela nova: barra lateral, zona de soltar e trilha de etapas
# --------------------------------------------------------------------------- #
def test_a_barra_lateral_troca_de_pagina(app):
    """Clicar num item da lateral mostra a página dele e esconde as outras."""
    app.nav.select(app.tab_limits)
    assert app.tab_limits.winfo_manager() == "pack"
    assert app.tab_job.winfo_manager() == "", "a página anterior tem de sair"

    app.nav.select(app.tab_job)
    assert app.tab_job.winfo_manager() == "pack"


def test_a_tela_abre_na_pagina_do_trabalho(app):
    assert app.nav.select() == str(app.tab_job)


def test_o_arquivo_escolhido_aparece_no_cartao(app, silent_video: Path):
    app._accept_file(silent_video)

    assert app.input_path == silent_video
    assert app.file_label.cget("text") == silent_video.name
    assert app.file_meta.cget("text"), "o cartão mostra tamanho e duração"
    assert app.file_row.winfo_manager() == "grid", "a linha do arquivo tem de aparecer"


def test_tirar_o_arquivo_volta_ao_estado_inicial(app, silent_video: Path):
    app._accept_file(silent_video)
    app.clear_file()

    assert app.input_path is None
    assert app.file_row.winfo_manager() == "", "a linha do arquivo tem de sumir"
    assert app.stepper.current == 0


def test_soltar_um_arquivo_equivale_a_escolher(app, silent_video: Path):
    """O caminho chega do gerenciador de janelas como lista do Tcl."""
    # É assim que o gerenciador de janelas manda o caminho: entre chaves.
    evento = types.SimpleNamespace(data="{" + str(silent_video) + "}")
    app._on_drop(evento)

    assert app.input_path == silent_video


def test_soltar_uma_pasta_avisa_em_vez_de_aceitar(app, tmp_path: Path, monkeypatch):
    avisos: list[str] = []
    monkeypatch.setattr(
        "lauda.desktop.messagebox.showwarning",
        lambda title, message, **k: avisos.append(message),
    )
    evento = types.SimpleNamespace(data="{" + str(tmp_path) + "}")
    app._on_drop(evento)

    assert app.input_path is None
    assert avisos, "soltar algo que não é arquivo tem de avisar"


def test_a_trilha_de_etapas_acompanha_o_processamento(app):
    from lauda.desktop import PIPELINE_STEPS, Progress

    app._on_progress(Progress(stage="extract", fraction=0.2, message=""))
    assert app.stepper.current == 1, "extrair áudio é pré-processamento"

    app._on_progress(Progress(stage="asr", fraction=0.5, message=""))
    assert app.stepper.current == 2

    app._on_progress(Progress(stage="render", fraction=0.9, message=""))
    assert app.stepper.current == 4
    assert app.stepper.current < len(PIPELINE_STEPS), "só conclui quando terminar"


def test_o_estado_na_lateral_segue_o_progresso(app):
    from lauda.desktop import Progress

    app._on_progress(Progress(stage="asr", fraction=0.42, message=""))
    assert "Transcrevendo" in app.state_label.cget("text")
    assert "42" in app.state_label.cget("text")


def test_erro_pinta_o_estado_de_vermelho(app, monkeypatch):
    monkeypatch.setattr(
        "lauda.desktop.messagebox.showerror", lambda title, message, **k: None
    )
    app._on_error("deu ruim")

    assert app.state_label.cget("text") == "Erro"
    assert app._state_color == app.theme.danger


# --------------------------------------------------------------------------- #
# Diagnóstico da máquina na abertura
# --------------------------------------------------------------------------- #
def _check(level: str = "ruim"):
    """Uma avaliação de mentira, para não depender do hardware da máquina de teste."""
    from lauda.hardware import Finding, MachineCheck

    return MachineCheck(
        level=level,
        headline="Esta máquina provavelmente não vai dar conta.",
        findings=[
            Finding("Processador", "2 threads", "apertada", "Poucos núcleos."),
            Finding("Memória (RAM)", "3,4 GB", level, "Abaixo de 4 GB."),
            Finding("ffmpeg", "instalado", "boa"),
        ],
        advice=["Na página Desempenho existem controles de processador e memória."],
    )


def test_maquina_boa_nao_abre_dialogo(app):
    app._on_machine(_check("boa"))

    assert app._machine_dialog is None
    assert app.machine is not None
    assert app.machine.level == "boa"


def test_maquina_ruim_abre_o_dialogo(app):
    app._on_machine(_check("ruim"))

    assert app._machine_dialog is not None, "máquina ruim tem de avisar"
    app._machine_dialog.destroy()
    app._machine_dialog = None


def test_o_veredito_aparece_na_pagina_desempenho(app):
    app._on_machine(_check("ruim"))
    app._machine_dialog.destroy()
    app._machine_dialog = None

    texto = app.machine_label.cget("text")
    assert "não vai dar conta" in texto
    assert "Processador: 2 threads" in texto


def test_quem_pediu_para_nao_avisar_nao_e_incomodado(app, tmp_path: Path, monkeypatch):
    from lauda import theme

    monkeypatch.setattr(theme, "PREFS_PATH", tmp_path / "ui.json")
    theme.save_flag("skip_machine_warning", True)

    app._on_machine(_check("ruim"))
    assert app._machine_dialog is None


def test_continuar_fecha_so_o_dialogo(app):
    saiu: list[str] = []
    app._on_close = lambda: saiu.append("fechou")  # type: ignore[method-assign]

    app._on_machine(_check("ruim"))
    janela = app._machine_dialog
    botao = _botao_por_texto(janela, "Continuar mesmo assim")
    _clique(botao, x=5, y=5)

    assert saiu == [], "continuar não pode encerrar o aplicativo"
    assert app._machine_dialog is None


def test_fechar_o_aplicativo_encerra(app):
    saiu: list[str] = []
    app._on_close = lambda: saiu.append("fechou")  # type: ignore[method-assign]

    app._on_machine(_check("ruim"))
    botao = _botao_por_texto(app._machine_dialog, "Fechar o aplicativo")
    _clique(botao, x=5, y=5)

    assert saiu == ["fechou"]


def test_a_escolha_de_nao_avisar_fica_salva(app, tmp_path: Path, monkeypatch):
    from lauda import theme

    monkeypatch.setattr(theme, "PREFS_PATH", tmp_path / "ui.json")
    app._on_close = lambda: None  # type: ignore[method-assign]

    app._on_machine(_check("ruim"))
    app.var_skip_warning.set(True)
    _clique(_botao_por_texto(app._machine_dialog, "Continuar mesmo assim"), x=5, y=5)

    assert theme.load_flag("skip_machine_warning") is True


def test_o_dialogo_da_pagina_desempenho_nao_oferece_fechar(app):
    app.machine = _check("apertada")
    janela = app.show_machine_dialog()

    assert _botao_por_texto(janela, "Fechar o aplicativo") is None
    assert _botao_por_texto(janela, "Entendi") is not None
    janela.destroy()
    app._machine_dialog = None


def test_sem_avaliacao_nao_ha_dialogo(app):
    assert app.machine is None
    assert app.show_machine_dialog() is None


def _botao_por_texto(janela, texto: str):
    """Acha um RoundedButton pelo rótulo, varrendo a árvore da janela."""
    from lauda.widgets import RoundedButton

    def varrer(widget):
        yield widget
        for filho in widget.winfo_children():
            yield from varrer(filho)

    for widget in varrer(janela):
        if isinstance(widget, RoundedButton) and widget.cget("text") == texto:
            return widget
    return None


def test_a_nuvem_vem_do_png_e_ganha_a_cor_do_tema(app):
    """O arquivo entra como forma; a cor tem de sair sempre do tema."""
    from lauda.widgets import CLOUD_PNG, tinted_icon

    assert CLOUD_PNG.exists(), "o ícone precisa viajar junto com o pacote"
    escuro = tinted_icon(str(CLOUD_PNG), 74, app.theme.accent)
    assert escuro is not None and escuro.width() == 74

    outra_cor = tinted_icon(str(CLOUD_PNG), 74, "#B3261E")
    assert outra_cor is not escuro, "cada cor gera a sua imagem"
    assert tinted_icon(str(CLOUD_PNG), 74, app.theme.accent) is escuro, "e o cache guarda"


def test_arquivo_de_icone_ausente_nao_derruba_a_tela(app):
    from lauda.widgets import tinted_icon

    assert tinted_icon("C:/nao/existe.png", 32, "#000000") is None


def test_a_zona_de_soltar_desenha_a_nuvem(app, monkeypatch):
    _com_tamanho(app.drop, 520, 420, monkeypatch)
    app.drop.redraw()

    imagens = [
        item for item in app.drop.find_all() if app.drop.type(item) == "image"
    ]
    assert imagens, "a nuvem tem de estar desenhada na zona de soltar"


# --------------------------------------------------------------------------- #
# Preferências da tela de trabalho (BACKLOG-016)
# --------------------------------------------------------------------------- #
def test_as_escolhas_da_tela_vao_para_o_disco(app):
    from lauda.theme import load_value

    app.language_var.set("Português")
    app.var_diarize.set(True)
    app.var_srt.set(True)
    app.folder_var.set(r"D:\meus videos")
    app._save_prefs()

    guardado = load_value("job", {})
    assert guardado["language"] == "Português"
    assert guardado["diarize"] is True
    assert guardado["srt"] is True
    assert guardado["output_dir"] == r"D:\meus videos"


def test_a_proxima_abertura_encontra_as_mesmas_escolhas(app, tk_root, tmp_path: Path):
    """É o teste que importa: fechar e abrir tem de devolver a mesma tela."""
    from lauda import desktop

    app.model_var.set("Máxima qualidade — lento (large-v3)")
    app.var_vtt.set(True)
    app.var_fast.set(True)
    app._save_prefs()

    janela = tkinter.Toplevel(tk_root)
    janela.withdraw()
    outra = desktop.LaudaApp(janela)
    try:
        assert outra.model_var.get() == "Máxima qualidade — lento (large-v3)"
        assert outra.var_vtt.get() is True
        assert outra.var_fast.get() is True
    finally:
        outra.shutdown()
        janela.destroy()


def test_valor_que_nao_existe_mais_volta_ao_padrao(app, tk_root):
    """Se um rótulo sumir entre versões, o combobox não pode mostrar fantasma."""
    from lauda import desktop
    from lauda.theme import save_value

    save_value("job", {"quality": "Modelo que foi removido", "language": "Klingon"})

    janela = tkinter.Toplevel(tk_root)
    janela.withdraw()
    outra = desktop.LaudaApp(janela)
    try:
        assert outra.model_var.get() in [rotulo for rotulo, _ in desktop.MODEL_LABELS]
        assert outra.language_var.get() in [rotulo for rotulo, _ in desktop.LANGUAGES]
    finally:
        outra.shutdown()
        janela.destroy()


def test_perfil_corrompido_nao_impede_a_abertura(app, tk_root):
    from lauda import desktop
    from lauda.theme import save_value

    save_value("job", "isto deveria ser um dicionário")

    janela = tkinter.Toplevel(tk_root)
    janela.withdraw()
    outra = desktop.LaudaApp(janela)
    try:
        assert outra.var_srt.get() is True, "sem preferências válidas, valem os padrões"
        assert outra.var_vtt.get() is False
    finally:
        outra.shutdown()
        janela.destroy()


def test_mudar_uma_opcao_agenda_a_gravacao(app):
    """A gravação é adiada: digitar um caminho não pode escrever a cada tecla."""
    app._save_prefs()  # zera o agendamento que a montagem da tela deixou
    assert app._prefs_after is None

    app.var_visual.set(True)
    assert app._prefs_after is not None, "a mudança tem de agendar a gravação"


def test_fechar_logo_apos_mudar_nao_perde_a_escolha(app):
    from lauda.theme import load_value

    app.var_words.set(True)
    assert app._prefs_after is not None
    app.shutdown()

    assert load_value("job", {})["words"] is True


# --------------------------------------------------------------------------- #
# Configurações são preferências; o manual mora em Ajuda (BACKLOG-045)
# --------------------------------------------------------------------------- #
def test_o_passo_a_passo_saiu_de_configuracoes(app):
    """Quem abre Configurações quer mudar algo, não ler um tutorial."""

    def textos(widget):
        for filho in widget.winfo_children():
            try:
                rotulo = filho.cget("text")
            except Exception:
                rotulo = ""
            if rotulo:
                yield str(rotulo)
            yield from textos(filho)

    em_configuracoes = " ".join(textos(app.tab_settings))
    assert "Como usar" not in em_configuracoes
    assert "Opções salvas do \"Novo trabalho\"" in em_configuracoes


def test_a_ajuda_tem_a_sua_propria_pagina(app):
    app.nav.select(app.tab_help)
    assert app.nav.select() == str(app.tab_help)
    assert app.page_help.card is app.tab_help


def test_configuracoes_resume_o_que_esta_guardado(app):
    app.var_diarize.set(True)
    app.var_srt.set(True)
    app._save_prefs()

    pilulas = app.prefs_pill_texts()
    assert "Falantes" in pilulas
    assert ".srt" in pilulas
    assert all(p[0].isupper() or p.startswith(".") for p in pilulas), pilulas
    # 0.20: como no protótipo, embaixo das pílulas só onde as opções ficam salvas.
    assert app.prefs_summary.cget("text").startswith("Salvas em ")


def test_restaurar_padroes_volta_ao_padrao(app):
    """Sem caminho de volta, uma opção esquecida ligada vira mistério.

    "Padrão" não é "tudo desligado": a legenda .srt sai por padrão, e restaurar
    tem de devolver exatamente o que uma instalação nova faria.
    """
    from lauda.theme import load_value

    app.var_diarize.set(True)
    app.var_fast.set(True)
    app.var_srt.set(False)
    app.model_var.set("Máxima qualidade — lento (large-v3)")

    app.reset_job_prefs()

    assert app.var_diarize.get() is False
    assert app.var_fast.get() is False
    assert app.var_srt.get() is True
    assert app.model_var.get() == "Recomendado — equilibrado (small)"
    assert load_value("job", {})["diarize"] is False
    assert load_value("job", {})["srt"] is True
    assert app.prefs_pill_texts().count(".srt") == 1
    assert ".vtt" not in app.prefs_pill_texts()
    assert "Recomendado" in app.prefs_pill_texts()


# --------------------------------------------------------------------------- #
# Registro ao vivo, na página Registro
# --------------------------------------------------------------------------- #
def test_o_log_do_app_chega_a_tela(app):
    """Sem esperar o fim: o que o app registra aparece na página Registro."""
    import logging

    logging.getLogger("lauda.teste").info("carregando o modelo")
    _drenar(app)

    assert any("carregando o modelo" in linha for linha in app._log_lines)
    assert "carregando o modelo" in app.text_log.get("1.0", "end")


def test_cada_etapa_vira_uma_linha_so(app):
    """O ASR reporta a cada segmento; o registro não pode repetir a etapa."""
    from lauda.desktop import Progress

    for fracao in (0.30, 0.45, 0.60):
        app._on_progress(Progress(stage="asr", fraction=fracao, message=""))
    _drenar(app)

    transcrevendo = [linha for linha in app._log_lines if "Transcrevendo" in linha]
    assert len(transcrevendo) == 1, f"uma linha por etapa, não por evento: {transcrevendo}"


def test_o_registro_nao_cresce_sem_limite(app):
    from lauda.desktop import LOG_VIEW_LINES

    for indice in range(LOG_VIEW_LINES + 120):
        app._append_log(f"linha {indice}")

    assert len(app._log_lines) == LOG_VIEW_LINES
    assert app._log_lines[-1] == f"linha {LOG_VIEW_LINES + 119}", "guarda as mais novas"


def test_registro_e_relatorio_sao_paginas_separadas(app):
    """Antes eram a mesma página com um botão alternando; achar o laudo durante
    o trabalho virava caça ao tesouro."""
    app._append_log("uma linha do registro")
    _drenar(app)

    assert "uma linha do registro" in app.text_log.get("1.0", "end")
    assert "uma linha do registro" not in app.page_report.text.get("1.0", "end")
    assert app.tab_log is not app.page_report.card


def test_o_fim_do_trabalho_volta_para_o_laudo(app, silent_video: Path, tmp_path: Path):
    app.input_path = silent_video
    app.folder_var.set(str(tmp_path))
    app.start()
    _pump(app, seconds=90.0)

    assert app.result is not None, "o trabalho precisa terminar para este teste valer"
    assert app.nav.select() == str(app.page_report.card), "ao terminar, o laudo na frente"
    assert "1. Identidade do arquivo" in app.page_report.text.get("1.0", "end")
    assert app._log_lines, "e o registro do que aconteceu continua guardado"


def test_o_handler_sai_do_logger_ao_fechar(app, tk_root):
    """Handler esquecido no logger global empurraria linhas para uma fila morta."""
    import logging

    from lauda import desktop

    janela = tkinter.Toplevel(tk_root)
    janela.withdraw()
    outra = desktop.LaudaApp(janela)
    handler = outra.log_handler
    assert handler in logging.getLogger("lauda").handlers

    outra.shutdown()
    janela.destroy()
    assert handler not in logging.getLogger("lauda").handlers


# --------------------------------------------------------------------------- #
# O que acontece quando o trabalho termina (BACKLOG-032)
# --------------------------------------------------------------------------- #
def _resultado_falso(app, tmp_path: Path, com_srt: bool = True):
    """Um JobResult com os arquivos existindo em disco, para o pós-trabalho."""
    from tests_helpers import make_result

    saida = tmp_path / "saida"
    saida.mkdir(exist_ok=True)
    outputs = {"report.txt": str(saida / "video.report.txt")}
    Path(outputs["report.txt"]).write_text("laudo", encoding="utf-8")
    if com_srt:
        for tipo in ("srt", "vtt"):
            caminho = saida / f"video.{tipo}"
            caminho.write_text("1\n00:00:00,000 --> 00:00:01,000\noi\n", encoding="utf-8")
            outputs[tipo] = str(caminho)

    resultado = make_result()
    resultado.outputs = outputs
    return resultado


def test_a_legenda_fica_junto_do_video(app, tmp_path: Path):
    """É a cópia ao lado do arquivo que faz o player achar a legenda sozinho."""
    origem = tmp_path / "filmes"
    origem.mkdir()
    app.input_path = origem / "video.mp4"
    app.input_path.write_bytes(b"nao importa")
    app.var_subs_beside.set(True)

    copiados = app._copy_subtitles_beside_source(_resultado_falso(app, tmp_path))

    assert (origem / "video.srt").exists()
    assert (origem / "video.vtt").exists()
    assert len(copiados) == 2
    assert (tmp_path / "saida" / "video.srt").exists(), "a cópia original continua lá"


def test_origem_sem_permissao_nao_derruba_o_trabalho(app, tmp_path: Path, monkeypatch):
    origem = tmp_path / "somente-leitura"
    origem.mkdir()
    app.input_path = origem / "video.mp4"
    app.input_path.write_bytes(b"nao importa")

    def sem_permissao(*_args, **_kwargs):
        raise OSError("acesso negado")

    monkeypatch.setattr("lauda.desktop.shutil.copy2", sem_permissao)
    assert app._copy_subtitles_beside_source(_resultado_falso(app, tmp_path)) == []


def test_desligado_nao_copia_nada(app, tmp_path: Path):
    origem = tmp_path / "filmes"
    origem.mkdir()
    app.input_path = origem / "video.mp4"
    app.input_path.write_bytes(b"nao importa")
    app.var_subs_beside.set(False)
    app.var_open_folder.set(False)

    app._after_job(_resultado_falso(app, tmp_path))

    assert not (origem / "video.srt").exists()
    assert app._extra_outputs == []


def test_abrir_a_pasta_ao_terminar_respeita_a_escolha(app, tmp_path: Path, monkeypatch):
    abertos: list[Path] = []
    monkeypatch.setattr(app, "_reveal", lambda caminho: abertos.append(caminho))
    app.input_path = tmp_path / "video.mp4"
    app.input_path.write_bytes(b"x")
    app.var_subs_beside.set(False)

    app.var_open_folder.set(False)
    app._after_job(_resultado_falso(app, tmp_path, com_srt=False))
    assert abertos == []

    app.var_open_folder.set(True)
    app._after_job(_resultado_falso(app, tmp_path, com_srt=False))
    assert abertos == [Path(app.folder_var.get())]


def test_as_copias_aparecem_na_lista_de_arquivos(app, tmp_path: Path):
    origem = tmp_path / "filmes"
    origem.mkdir()
    app.input_path = origem / "video.mp4"
    app.input_path.write_bytes(b"x")
    app.var_open_folder.set(False)

    resultado = _resultado_falso(app, tmp_path)
    app._after_job(resultado)
    app._on_done(resultado)

    # A cópia fica registrada (e no Registro); a página Arquivos mostra só o histórico (0.20).
    assert str(origem / "video.srt") in app._extra_outputs


# --------------------------------------------------------------------------- #
# Cobertura visível na janela (BACKLOG-015)
# --------------------------------------------------------------------------- #
def test_a_cobertura_aparece_no_resumo(app, tmp_path: Path):
    from lauda.coverage import analyze_coverage
    from lauda.types import SegmentInfo

    resultado = _resultado_falso(app, tmp_path, com_srt=False)
    resultado.segments = [SegmentInfo(id=0, start=0, end=30, text="oi")]
    resultado.coverage = analyze_coverage(resultado.segments, 30.0)
    app.var_open_folder.set(False)
    app._on_done(resultado)

    assert "Cobertura 100%" in [p._text for p in app.files_detail_pills]


def test_cobertura_baixa_vira_aviso_na_tela(app, tmp_path: Path):
    """O texto pode estar certo e ainda faltar metade do arquivo."""
    from lauda.coverage import analyze_coverage
    from lauda.types import SegmentInfo

    resultado = _resultado_falso(app, tmp_path, com_srt=False)
    resultado.segments = [
        SegmentInfo(id=0, start=0, end=10, text="oi"),
        SegmentInfo(id=1, start=80, end=90, text="tchau"),
    ]
    resultado.coverage = analyze_coverage(resultado.segments, 90.0)
    app.var_open_folder.set(False)
    app._on_done(resultado)

    status = app.status_label.cget("text")
    assert "não viraram texto" in status
    # O Tk devolve um objeto Tcl aqui, não uma string Python.
    assert str(app.status_label.cget("foreground")) == app.theme.accent_warm


def test_o_interruptor_do_ollama_explica_o_que_faz(app):
    """A pergunta do QA: "quando eu desligo isso?" tem de estar respondida na tela."""
    def textos(widget):
        for filho in widget.winfo_children():
            try:
                rotulo = filho.cget("text")
            except Exception:
                rotulo = ""
            if rotulo:
                yield str(rotulo)
            yield from textos(filho)

    # O rótulo do interruptor é desenhado no Canvas, não é um `text` de widget.
    rotulos = [switch._text for switch in app._switches]
    assert "Integrar com Ollama" in rotulos

    tela = " ".join(textos(app.tab_job))
    assert "Não interfere na legenda" in tela, "a transcrição não depende dele"
    assert "sem IA de texto" in tela, "e o que acontece desligado"
    assert app.ollama_model_pill._text == "Modelo: qwen3:14b", "e qual modelo ele quer"


# --------------------------------------------------------------------------- #
# Tempo restante e subtexto da etapa (BACKLOG-019 e 020)
# --------------------------------------------------------------------------- #
def test_duracao_em_linguagem_de_gente():
    from lauda.desktop import _duration_pt

    assert _duration_pt(None) == "—"
    assert _duration_pt(0.2) == "1 s", "nunca prometer zero"
    assert _duration_pt(45) == "45 s"
    assert _duration_pt(150) == "2 min"
    assert _duration_pt(3600) == "1 h"
    assert _duration_pt(4800) == "1 h 20 min"


def test_o_comeco_do_trabalho_nao_chuta_tempo(app):
    """Nos primeiros instantes a conta é dominada por carregar o modelo."""
    import time as _time

    app._job_started = _time.monotonic() - 5
    assert app._estimate_remaining(0.02) is None, "cedo demais para estimar"
    assert app._estimate_remaining(1.0) is None, "acabou, não há o que estimar"


def test_a_estimativa_usa_o_ritmo_medido(app):
    import time as _time

    app._job_started = _time.monotonic() - 30  # 30 s para fazer 25%
    restante = app._estimate_remaining(0.25)

    assert restante is not None
    assert 85 <= restante <= 95, f"90 s é o que falta nesse ritmo, veio {restante}"


def test_o_restante_aparece_no_status_e_na_trilha(app):
    import time as _time

    from lauda.desktop import Progress

    app._job_started = _time.monotonic() - 60
    app._on_progress(Progress(stage="asr", fraction=0.50, message=""))

    assert "faltam" in app.status_label.cget("text")
    assert "faltam" in app.stepper._note
    assert "50%" in app.stepper._note


def test_o_fim_limpa_a_estimativa(app, tmp_path: Path):
    import time as _time

    from lauda.desktop import Progress

    app._job_started = _time.monotonic() - 60
    app._on_progress(Progress(stage="asr", fraction=0.50, message=""))
    assert app.stepper._note

    app.var_open_folder.set(False)
    app._on_done(_resultado_falso(app, tmp_path, com_srt=False))
    assert app.stepper._note == ""
    assert app._eta_seconds is None


# --------------------------------------------------------------------------- #
# Seção do Ollama em Configurações (BACKLOG-027)
# --------------------------------------------------------------------------- #
def test_ollama_fora_do_ar_explica_que_nada_quebra(app):
    app._on_ollama((None, "Ollama não respondeu em http://127.0.0.1:11434 (URLError)."))

    texto = app.ollama_status.cget("text")
    assert "não respondeu" in texto
    assert "funciona igual" in texto, "a ausência do Ollama não pode parecer defeito"
    assert str(app.button_ollama_pull["state"]) == "disabled"


def test_modelo_ausente_libera_o_botao_de_baixar(app):
    app._on_ollama((["mistral:7b"], "ok"))

    assert "nenhum modelo compatível" in app.ollama_status.cget("text")
    assert str(app.button_ollama_pull["state"]) == "normal"


def test_modelo_certo_deixa_o_botao_travado(app):
    from lauda.desktop import DEFAULT_OLLAMA_MODEL

    app._on_ollama(([DEFAULT_OLLAMA_MODEL], "ok"))

    assert "Tudo pronto" in app.ollama_status.cget("text")
    assert str(app.button_ollama_pull["state"]) == "disabled", "não há o que baixar"


def test_o_andamento_do_download_aparece(app):
    app._on_pull((0.42, "downloading — 3,8 / 9,0 GB (42%)"))

    assert app.ollama_progress["value"] == pytest.approx(42.0)
    assert "3,8 / 9,0 GB" in app.ollama_status.cget("text")


def test_download_com_erro_nao_deixa_o_botao_preso(app):
    app._pulling = True
    app._on_pull_done((False, "falha ao baixar 'qwen3:14b': URLError"))

    assert app._pulling is False
    assert str(app.button_ollama_pull["state"]) == "normal", "tem de dar para tentar de novo"
    assert "Não deu certo" in app.ollama_status.cget("text")


# ------------------------------------------------------- fila e histórico --
def test_soltar_varios_arquivos_enfileira_o_resto(app, silent_video: Path, tone_wav: Path):
    evento = types.SimpleNamespace(
        data="{" + str(silent_video) + "} {" + str(tone_wav) + "}"
    )
    app._on_drop(evento)

    assert app.input_path == silent_video, "o primeiro vai para o cartão"
    assert app.pending == [tone_wav], "o resto espera a vez"
    assert app.queue_row.winfo_manager() == "grid"
    assert "1 arquivo" in app.queue_label.cget("text")


def test_um_arquivo_so_nao_mostra_a_fila(app, silent_video: Path):
    app._accept_files([silent_video])

    assert app.pending == []
    assert app.queue_row.winfo_manager() == "", "sem fila, sem linha de fila"


def test_soltar_com_trabalho_rodando_manda_tudo_para_a_fila(
    app, silent_video: Path, tone_wav: Path
):
    app._accept_file(silent_video)
    app.worker = types.SimpleNamespace(is_alive=lambda: True)

    app._accept_files([tone_wav])

    assert app.input_path == silent_video, "o trabalho em curso não é trocado"
    assert app.pending == [tone_wav]
    app.worker = None


def test_esvaziar_a_fila_descarta_quem_nao_comecou(app, silent_video: Path, tone_wav: Path):
    app._accept_files([silent_video, tone_wav])
    app.clear_queue()

    assert app.pending == []
    assert app.input_path == silent_video, "o arquivo do cartão continua"


def test_tirar_o_arquivo_tambem_limpa_a_fila(app, silent_video: Path, tone_wav: Path):
    app._accept_files([silent_video, tone_wav])
    app.clear_file()

    assert app.pending == []
    assert app.queue_row.winfo_manager() == ""


def test_a_fila_chama_o_proximo_ao_terminar(app, silent_video: Path, tone_wav: Path):
    chamadas: list[Path] = []
    app._accept_files([silent_video, tone_wav])
    app.start = lambda: chamadas.append(app.input_path)  # type: ignore[method-assign]

    app._advance_queue()

    assert app.input_path == tone_wav, "o próximo entrou no cartão"
    assert chamadas == [tone_wav], "e começou sozinho"
    assert app.pending == []


def test_arquivo_da_fila_que_sumiu_e_pulado(app, silent_video: Path, tmp_path: Path):
    sumido = tmp_path / "nao_existe.mp4"
    chamadas: list[Path] = []
    app.pending = [sumido, silent_video]
    app.start = lambda: chamadas.append(app.input_path)  # type: ignore[method-assign]

    app._advance_queue()

    assert chamadas == [silent_video], "pula o que não existe e segue"


def test_fila_vazia_nao_comeca_nada(app, silent_video: Path):
    chamadas: list[int] = []
    app.start = lambda: chamadas.append(1)  # type: ignore[method-assign]

    app._advance_queue()

    assert chamadas == []


def test_a_fila_espera_a_thread_anterior_encerrar(app, silent_video: Path):
    chamadas: list[int] = []
    app.start = lambda: chamadas.append(1)  # type: ignore[method-assign]
    app.worker = types.SimpleNamespace(is_alive=lambda: True)

    app._queue_wait = 0
    app._start_next()

    assert chamadas == [], "não pode começar com a anterior viva"
    app.worker = None
    app.root.update()


def test_a_fila_desiste_se_a_anterior_nunca_encerra(app):
    app.worker = types.SimpleNamespace(is_alive=lambda: True)
    app._queue_wait = 41

    app._start_next()

    assert "interrompida" in app.status_label.cget("text")
    app.worker = None


def test_a_pagina_arquivos_comeca_com_o_convite(app):
    conteudo = app.page_files.message.cget("text")

    assert "Nenhum trabalho ainda" in conteudo


def test_o_trabalho_terminado_entra_no_historico(app, tmp_path: Path):
    from tests_helpers import make_result

    from lauda import history

    app._on_done(make_result())

    entradas = history.load()
    assert len(entradas) == 1
    assert entradas[0].file_name == "entrada.wav"
    assert app.files_detail_name.cget("text") == "entrada.wav", "o recém-feito nos detalhes"
    assert [r.entry.file_name for r in app.files_rows] == ["entrada.wav"]


def test_o_erro_tambem_entra_no_historico(app, silent_video: Path, monkeypatch):
    from lauda import history

    monkeypatch.setattr("lauda.desktop.messagebox.showerror", lambda *a, **k: None)
    app._accept_file(silent_video)

    app._on_error("ffprobe não encontrado")

    entradas = history.load()
    assert len(entradas) == 1
    assert entradas[0].status == "erro"
    assert entradas[0].detail == "ffprobe não encontrado"


def test_erro_no_meio_da_fila_nao_para_os_outros(
    app, silent_video: Path, tone_wav: Path, monkeypatch
):
    monkeypatch.setattr("lauda.desktop.messagebox.showerror", lambda *a, **k: None)
    chamadas: list[Path] = []
    app._accept_files([silent_video, tone_wav])
    app.start = lambda: chamadas.append(app.input_path)  # type: ignore[method-assign]

    app._on_error("esse arquivo não tem áudio")

    assert chamadas == [tone_wav], "o próximo da fila roda mesmo assim"


def test_limpar_o_historico_esvazia_a_pagina(app, monkeypatch):
    from tests_helpers import make_result

    from lauda import history

    app._on_done(make_result())
    monkeypatch.setattr("lauda.desktop.messagebox.askokcancel", lambda *a, **k: True)

    app.clear_history()

    assert history.load() == []
    assert "Nenhum trabalho ainda" in app.page_files.message.cget("text")
    assert app.files_detail_pills == []


def test_limpar_o_historico_respeita_o_cancelar(app, monkeypatch):
    from tests_helpers import make_result

    from lauda import history

    app._on_done(make_result())
    monkeypatch.setattr("lauda.desktop.messagebox.askokcancel", lambda *a, **k: False)

    app.clear_history()

    assert len(history.load()) == 1, "quem cancelou não perde nada"


def test_abrir_o_laudo_do_historico_avisa_quando_nao_ha(app, monkeypatch):
    avisos: list[str] = []
    monkeypatch.setattr(
        "lauda.desktop.messagebox.showinfo",
        lambda title, message, **k: avisos.append(message),
    )
    app.open_history_report()

    assert avisos, "sem laudo em disco, o usuário precisa saber por quê"


def test_abrir_o_laudo_do_historico_usa_o_mais_recente(app, tmp_path: Path, monkeypatch):
    from lauda import history

    laudo = tmp_path / "laudo.report.txt"
    laudo.write_text("conteúdo", encoding="utf-8")
    history.record(history.HistoryEntry(file_name="a.wav", report_path=str(laudo)))
    abertos: list[Path] = []
    monkeypatch.setattr(app, "_reveal", abertos.append)

    app.open_history_report()

    assert abertos == [laudo]


def test_a_pasta_so_abre_quando_a_fila_acaba(app, tmp_path: Path, monkeypatch):
    from tests_helpers import make_result

    abertos: list[Path] = []
    monkeypatch.setattr(app, "_reveal", abertos.append)
    app.var_open_folder.set(True)
    app.pending = [tmp_path / "proximo.wav"]

    app._after_job(make_result())
    assert abertos == [], "no meio da fila, nada de janela do Explorador"

    app.pending.clear()
    app._after_job(make_result())
    assert abertos == [tmp_path], "no fim, abre uma vez só"


def test_a_fila_inteira_usa_as_escolhas_do_comeco(app, silent_video: Path, tone_wav: Path):
    """Mexer num interruptor no meio da fila não muda quem ainda não começou."""
    opcoes: list[object] = []
    app._accept_files([silent_video, tone_wav])
    app.var_srt.set(True)
    app._work = lambda options: opcoes.append(options)  # type: ignore[method-assign]

    app.start()
    app.worker.join(5)
    app.var_srt.set(False)          # o usuário muda de ideia no meio
    app.var_diarize.set(True)
    app._advance_queue()
    app.worker.join(5)

    assert len(opcoes) == 2
    assert opcoes[0].write_srt is True and opcoes[1].write_srt is True
    assert opcoes[1].diarize is False, "a fila não pega opção nova no meio"


def test_a_rodada_seguinte_le_a_tela_de_novo(app, silent_video: Path):
    opcoes: list[object] = []
    app._accept_file(silent_video)
    app._work = lambda options: opcoes.append(options)  # type: ignore[method-assign]

    app.start()
    app.worker.join(5)
    app._advance_queue()            # fila vazia: solta o congelamento
    app.var_srt.set(False)
    app.start()
    app.worker.join(5)

    assert opcoes[0].write_srt is True
    assert opcoes[1].write_srt is False, "sem fila, a próxima rodada usa a tela atual"


# --------------------------------------------- página Desempenho (028/029) --
def _placa(vendor: str, nome: str, vram=None, integrada=None):
    from lauda.gpus import Gpu

    return Gpu(vendor=vendor, name=nome, vram_gb=vram, integrated=integrada)


def _maquina(app, *, cuda: bool, vram=4.0, ram=16.0, nucleos=16, placas=None):
    from lauda.hardware import Finding, HardwareInfo, MachineCheck

    if placas is None:
        placas = [_placa("nvidia", "RTX 3050", vram)] if cuda else []
    hardware = HardwareInfo(
        has_cuda=cuda, cuda_device_count=1 if cuda else 0,
        gpu_name="RTX 3050" if cuda else None, gpu_vram_gb=vram if cuda else None,
        cpu_count=nucleos, ram_gb=ram, platform="teste",
        gpus=tuple(placas), physical_cores=nucleos,
    )
    check = MachineCheck(
        level="ok", headline="Esta máquina dá conta.",
        findings=[
            Finding("Processador", f"{nucleos} threads", "boa"),
            Finding("Memória (RAM)", f"{ram:.1f} GB", "ok"),
            Finding("ffmpeg", "instalado", "boa"),
        ],
        advice=["Comece com arquivos curtos."],
        hardware=hardware,
    )
    app._on_machine(check)
    return check


def test_desempenho_tem_tres_abas(app):
    assert app.perf_segments.labels == ["Resumo", "Limites", "Diagnóstico"]
    assert [p.winfo_manager() for p in app.perf_pages] == ["pack", "", ""]
    app.perf_segments.select(2)
    assert [p.winfo_manager() for p in app.perf_pages] == ["", "", "pack"]


def test_o_preset_muda_os_quatro_controles(app):
    from lauda.limits import preset_by_key

    app.apply_preset("leve")

    leve = preset_by_key("leve")
    assert app.limits == leve.limits
    assert app.limit_vars["cpu_percent"].get() == leve.limits.cpu_percent
    assert app.limit_scales["gpu_percent"].get() == leve.limits.gpu_percent


def test_o_preset_em_vigor_fica_aceso(app):
    app.apply_preset("equilibrado")

    acesos = [k for k, c in app.preset_buttons.items() if c.selected]
    assert acesos == ["equilibrado"]


def test_mexer_no_slider_apaga_os_presets(app):
    app.apply_preset("equilibrado")
    app._on_slider("cpu_percent", "35")

    assert not [k for k, c in app.preset_buttons.items() if c.selected]
    assert "Ajuste manual" in app.preset_blurb.cget("text")


def test_o_resumo_nao_fala_em_porcentagem_de_nucleo(app):
    app.apply_preset("leve")

    assert "1/4 dos núcleos" not in app.preset_blurb.cget("text")
    assert "%" not in app.preset_blurb.cget("text")


def test_com_gpu_o_resumo_avisa_que_a_cpu_fica_parada(app):
    """BACKLOG-029: CPU em 0% durante um trabalho em CUDA não é bug silencioso."""
    _maquina(app, cuda=True)
    app.apply_preset("rapido")

    plano = app.perf_plan.cget("text")
    assert "placa de vídeo" in plano
    assert "quase parado" in plano, "sem isso, o usuário acha que travou"


def test_gpu_em_zero_manda_para_a_cpu_e_a_tela_diz(app):
    _maquina(app, cuda=True)
    app.apply_preset("leve")          # leve = GPU 0%

    plano = app.perf_plan.cget("text")
    assert "no processador" in plano
    assert "desligada nos Limites" in plano


def test_maquina_sem_gpu_explica_o_motivo(app):
    _maquina(app, cuda=False)
    app.apply_preset("rapido")

    assert "Nenhuma placa de vídeo dedicada" in app.perf_plan.cget("text")


def test_limite_abaixo_do_recomendado_vira_aviso(app):
    _maquina(app, cuda=False, ram=8.0, nucleos=4)
    app.model_var.set("Máxima qualidade — lento (large-v3)")
    app.var_diarize.set(True)
    app.apply_preset("leve")          # RAM 40% de 8 GB = 3,2 GB

    texto = app.perf_need.cget("text")
    assert texto.startswith("Atenção")
    assert "rebaixado" in texto
    assert str(app.perf_need.cget("foreground")) == app.theme.accent_warm


def test_limite_folgado_nao_alarma(app):
    _maquina(app, cuda=False, ram=32.0)
    app.model_var.set("Recomendado — equilibrado (small)")
    app.var_diarize.set(False)
    app.apply_preset("rapido")

    texto = app.perf_need.cget("text")
    assert not texto.startswith("Atenção")
    assert "liberam" in texto


def test_trocar_a_qualidade_reavalia_o_que_o_trabalho_pede(app):
    _maquina(app, cuda=False, ram=16.0)
    app.model_var.set("Rascunho — bem rápido (tiny)")
    leve = app.perf_need.cget("text")
    app.model_var.set("Máxima qualidade — lento (large-v3)")
    pesado = app.perf_need.cget("text")

    assert leve != pesado, "mudar a qualidade tem de mudar a conta"


def test_o_ollama_aparece_como_custo_separado(app):
    _maquina(app, cuda=False)
    app.var_summarize.set(True)

    assert "Ollama" in app.perf_need.cget("text")


def test_o_diagnostico_fica_na_tela_sem_dialogo(app):
    _maquina(app, cuda=True)

    linhas = app.diag_rows.winfo_children()
    assert linhas, "o diagnóstico não pode viver só dentro de um diálogo"
    textos = [w.cget("text") for w in linhas]
    assert "Processador" in textos and "ffmpeg" in textos
    assert "Comece com arquivos curtos." in app.diag_advice.cget("text")


def test_o_diagnostico_e_redesenhado_e_nao_acumulado(app):
    _maquina(app, cuda=True)
    antes = len(app.diag_rows.winfo_children())
    _maquina(app, cuda=True)

    assert len(app.diag_rows.winfo_children()) == antes, "redesenhar, não empilhar"


def test_o_modo_escuro_repinta_os_presets(app):
    app.apply_preset("leve")
    app.set_theme("escuro")

    aceso = app.preset_buttons["leve"]
    assert aceso.selected
    assert aceso._outline == app.theme.accent
    assert app.preset_buttons["rapido"]._outline == app.theme.line


# --------------------------------------------- tamanho das legendas (034) --
def test_o_tamanho_da_legenda_chega_ao_processamento(app, silent_video: Path):
    opcoes: list[object] = []
    app._accept_file(silent_video)
    app.density_var.set("Dinâmico / Redes (19 CPS)")
    app._work = lambda options: opcoes.append(options)  # type: ignore[method-assign]

    app.start()
    app.worker.join(5)

    assert opcoes[0].subtitle_density == "curta"


def test_o_tamanho_da_legenda_comeca_no_equilibrado(app):
    from lauda.cues import DEFAULT_DENSITY, DENSITY_LABELS

    assert app._selected(app.density_var, DENSITY_LABELS) == DEFAULT_DENSITY


def test_o_tamanho_da_legenda_fica_guardado(app, tmp_path: Path):
    import json

    app.density_var.set("Leitura Calma (13 CPS)")
    app._save_prefs()

    salvo = json.loads((tmp_path / "ui.json").read_text(encoding="utf-8"))
    assert salvo["job"]["subtitle_density"] == "Leitura Calma (13 CPS)"


# ------------------------------------------- página Transcrição (abas) ----
def _trabalho(app, tmp_path: Path, nome: str, texto: str = "conteudo"):
    """Simula um trabalho terminado, com o .transcript.txt de verdade em disco.

    Grava na pasta de saída do app, que é de onde as abas saem.
    """
    from tests_helpers import make_result

    saida = Path(app.folder_var.get())
    saida.mkdir(parents=True, exist_ok=True)
    resultado = make_result(texto)
    resultado.source.path = f"C:/videos/{nome}"
    resultado.source.name = nome
    transcricao = saida / f"{Path(nome).stem}.transcript.txt"
    transcricao.write_text(texto, encoding="utf-8")
    laudo = saida / f"{Path(nome).stem}.report.txt"
    laudo.write_text("laudo", encoding="utf-8")
    resultado.outputs = {"transcript.txt": str(transcricao), "report.txt": str(laudo)}
    app._on_done(resultado)
    return transcricao


def test_pasta_sem_transcricao_convida_e_trava_os_botoes(app, tmp_path: Path):
    vazia = tmp_path / "vazia"
    vazia.mkdir()
    app.folder_var.set(str(vazia))
    app.page_transcript.rebuild()

    assert "aparece aqui depois de processar" in app.page_transcript.text.get("1.0", "end-1c")
    assert app.page_transcript.buttons == {}
    assert str(app.page_transcript.button_folder["state"]) == "disabled"


def test_cada_arquivo_transcrito_vira_uma_aba(app, tmp_path: Path):
    _trabalho(app, tmp_path, "entrevista.mp4", "texto da entrevista")
    _trabalho(app, tmp_path, "reuniao.mp4", "texto da reuniao")
    _trabalho(app, tmp_path, "aula.mp3", "texto da aula")

    assert len(app.page_transcript.buttons) == 3
    rotulos = [b._text for b in app.page_transcript.buttons.values()]
    assert rotulos == ["aula.mp3", "reuniao.mp4", "entrevista.mp4"], "do mais novo ao mais velho"


def test_o_recem_terminado_fica_selecionado(app, tmp_path: Path):
    _trabalho(app, tmp_path, "primeiro.mp4", "texto do primeiro")
    caminho = _trabalho(app, tmp_path, "segundo.mp4", "texto do segundo")

    assert app.page_transcript.current == str(caminho)
    assert "texto do segundo" in app.page_transcript.text.get("1.0", "end-1c")
    selecionadas = [b._text for b in app.page_transcript.buttons.values() if b._selected]
    assert selecionadas == ["segundo.mp4"]


def test_clicar_na_aba_troca_o_texto(app, tmp_path: Path):
    primeiro = _trabalho(app, tmp_path, "primeiro.mp4", "texto do primeiro")
    _trabalho(app, tmp_path, "segundo.mp4", "texto do segundo")

    app.page_transcript.show(str(primeiro))

    assert "texto do primeiro" in app.page_transcript.text.get("1.0", "end-1c")
    assert app.page_transcript.current == str(primeiro)
    selecionadas = [b._text for b in app.page_transcript.buttons.values() if b._selected]
    assert selecionadas == ["primeiro.mp4"]


def test_a_aba_diz_o_nome_do_arquivo_e_onde_ele_esta(app, tmp_path: Path):
    caminho = _trabalho(app, tmp_path, "entrevista_do_diretor.mp4", "texto")

    pagina = app.page_transcript
    assert pagina.name_label.cget("text") == "entrevista_do_diretor.mp4"
    assert pagina.path_label.cget("text") == str(caminho), "o caminho completo evita caçar na pasta"


def test_nenhuma_transcricao_fica_escondida(app, tmp_path: Path):
    """A pasta pode ter dezenas; todas viram aba, e a área rola."""
    from lauda.pages import MAX_ROWS as TAB_MAX_ROWS
    from lauda.pages import ROW_HEIGHT as TAB_ROW_HEIGHT

    for indice in range(11):
        _trabalho(app, tmp_path, f"arquivo{indice}.mp4", f"texto {indice}")

    assert len(app.page_transcript.buttons) == 11
    app.root.update_idletasks()
    altura = int(app.page_transcript.canvas.cget("height"))
    assert altura <= TAB_ROW_HEIGHT * TAB_MAX_ROWS, "a área não cresce sem limite"


def test_transcricao_que_ja_estava_na_pasta_vira_aba(app, tmp_path: Path):
    """O caso do usuário: cinco transcrições na pasta, nenhuma feita nesta sessão."""
    saida = Path(app.folder_var.get())
    saida.mkdir(parents=True, exist_ok=True)
    for nome in ("Reuniao-11-09-26-Ditel", "Gravacao_de_Tela_2026-09-11"):
        (saida / f"{nome}.transcript.txt").write_text(f"texto de {nome}", encoding="utf-8")

    app.page_transcript.rebuild()

    rotulos = sorted(b._text for b in app.page_transcript.buttons.values())
    assert len(rotulos) == 2
    assert any("Ditel" in r for r in rotulos), "o nome sai do próprio arquivo"
    assert "texto de " in app.page_transcript.text.get("1.0", "end-1c")


def test_trocar_a_pasta_de_saida_troca_as_abas(app, tmp_path: Path):
    _trabalho(app, tmp_path, "antigo.mp4", "texto antigo")
    outra = tmp_path / "outra-pasta"
    outra.mkdir()
    (outra / "novo.transcript.txt").write_text("texto novo", encoding="utf-8")

    app.folder_var.set(str(outra))
    app.page_transcript.rebuild()

    assert [b._text for b in app.page_transcript.buttons.values()] == ["novo"]
    assert "texto novo" in app.page_transcript.text.get("1.0", "end-1c")


def test_transcricao_apagada_do_disco_perde_a_aba(app, tmp_path: Path):
    """Aba que abre o vazio é pior que aba nenhuma."""
    sumido = _trabalho(app, tmp_path, "sumido.mp4", "texto")
    _trabalho(app, tmp_path, "presente.mp4", "texto")
    sumido.unlink()

    app.page_transcript.rebuild()

    assert [b._text for b in app.page_transcript.buttons.values()] == ["presente.mp4"]


def test_o_botao_abre_a_pasta_com_o_arquivo_selecionado(app, tmp_path: Path, monkeypatch):
    caminho = _trabalho(app, tmp_path, "entrevista.mp4", "texto")
    revelados = []
    monkeypatch.setattr(app, "_reveal_in_folder", revelados.append)

    app.page_transcript.open_folder()

    assert revelados == [Path(str(caminho))]


def test_no_windows_o_explorer_recebe_select(monkeypatch, tmp_path: Path):
    """`explorer /select,"<caminho>"` é o que seleciona o arquivo na pasta.

    As aspas vão **por dentro** da opção. Mandando a lista de argumentos, o
    Python envolveria `/select,<caminho>` inteiro em aspas assim que o caminho
    tivesse espaço; o explorer não reconheceria a opção e abriria Documentos.
    Era o que acontecia com a pasta de saída padrão, dentro de "Lauda Local".
    """
    from lauda import desktop

    chamadas = []
    monkeypatch.setattr(desktop.sys, "platform", "win32")
    monkeypatch.setattr(desktop.subprocess, "Popen", lambda args: chamadas.append(args))

    pasta = tmp_path / "com espaco no nome"
    pasta.mkdir()
    alvo = pasta / "a.txt"
    desktop.LaudaApp._reveal_in_folder(None, alvo)

    assert len(chamadas) == 1
    linha = chamadas[0]
    assert isinstance(linha, str)          # linha de comando, não lista
    assert linha.endswith(f'/select,"{alvo}"')
    assert linha.lower().startswith('"')   # o explorer.exe também vem entre aspas
    assert "explorer.exe" in linha.lower()


def test_copiar_leva_a_transcricao_mostrada(app, tmp_path: Path):
    _trabalho(app, tmp_path, "primeiro.mp4", "texto do primeiro")
    _trabalho(app, tmp_path, "segundo.mp4", "texto do segundo")

    app.page_transcript.copy()

    assert "texto do segundo" in app.root.clipboard_get()


# ------------------------------------------------------ pausar e retomar --
def test_sem_trabalho_o_botao_de_pausa_fica_travado(app):
    assert str(app.pause_button["state"]) == "disabled"
    assert app.pause_button._text == "Pausar"


def test_pausar_liga_o_evento_e_troca_o_rotulo(app, silent_video: Path):
    app._accept_file(silent_video)
    app.worker = types.SimpleNamespace(is_alive=lambda: True)
    app.pause_button.configure(state="normal")

    app.toggle_pause()

    assert app.pause_event.is_set()
    assert app.pause_button._text == "Retomar"
    assert "Pausado" in app.state_label.cget("text")
    assert "retoma do mesmo" in app.status_label.cget("text")
    app.worker = None


def test_retomar_desliga_o_evento(app, silent_video: Path):
    app._accept_file(silent_video)
    app.worker = types.SimpleNamespace(is_alive=lambda: True)
    app.pause_button.configure(state="normal")

    app.toggle_pause()
    app.toggle_pause()

    assert not app.pause_event.is_set()
    assert app.pause_button._text == "Pausar"
    assert "Retomado" in app.status_label.cget("text")
    app.worker = None


def test_sem_trabalho_rodando_o_botao_nao_faz_nada(app):
    app.toggle_pause()

    assert not app.pause_event.is_set(), "pausar o nada não pode armar o evento"


def test_o_tempo_parado_nao_entra_na_estimativa(app, monkeypatch):
    """Pausar dez minutos não pode dobrar o tempo que falta."""
    import time as _time

    agora = [1000.0]
    monkeypatch.setattr(_time, "monotonic", lambda: agora[0])
    app._job_started = agora[0]

    agora[0] += 100.0                      # 100 s de trabalho de verdade
    sem_pausa = app._estimate_remaining(0.5)

    app._paused_seconds = 600.0            # e dez minutos parado
    agora[0] += 600.0
    com_pausa = app._estimate_remaining(0.5)

    assert sem_pausa == pytest.approx(100.0)
    assert com_pausa == pytest.approx(sem_pausa), "o tempo parado é descontado"


def test_terminar_devolve_o_botao_ao_repouso(app, tmp_path: Path):
    from tests_helpers import make_result

    app.worker = types.SimpleNamespace(is_alive=lambda: True)
    app.pause_button.configure(state="normal")
    app.toggle_pause()
    app.worker = None

    app._on_done(make_result())

    assert not app.pause_event.is_set()
    assert str(app.pause_button["state"]) == "disabled"
    assert app.pause_button._text == "Pausar"


def test_quando_a_maquina_nao_deixa_pausar_o_botao_volta_atras(app, silent_video: Path):
    """A tela não pode dizer "Pausado" com a máquina a todo vapor."""
    app._accept_file(silent_video)
    app.worker = types.SimpleNamespace(is_alive=lambda: True)
    app.pause_button.configure(state="normal")
    app.toggle_pause()
    assert app.pause_event.is_set()

    app._on_recovery("pausa_falhou", "Não consegui pausar nesta máquina.")

    assert not app.pause_event.is_set()
    assert app.pause_button._text == "Pausar"
    assert "Não consegui pausar" in app.status_label.cget("text")
    assert "Trabalhando" in app.state_label.cget("text")
    app.worker = None


# -------------------------------------------------- atualizar as abas ------
def test_transcricao_nova_na_pasta_aparece_ao_atualizar(app, tmp_path: Path):
    """O caso relatado: o arquivo chega na pasta e a tela não sabia."""
    _trabalho(app, tmp_path, "primeiro.mp4", "texto do primeiro")
    saida = Path(app.folder_var.get())
    (saida / "chegou_depois.transcript.txt").write_text("texto novo", encoding="utf-8")

    assert len(app.page_transcript.buttons) == 1, "a tela ainda não sabe"

    app.page_transcript.refresh()

    assert len(app.page_transcript.buttons) == 2
    assert "Transcrição:" in app.status_label.cget("text")
    assert "1 arquivo(s) novo(s)" in app.status_label.cget("text")


def test_transcricao_apagada_some_ao_atualizar(app, tmp_path: Path):
    caminho = _trabalho(app, tmp_path, "some.mp4", "texto")
    _trabalho(app, tmp_path, "fica.mp4", "texto")
    caminho.unlink()

    app.page_transcript.refresh()

    assert [b._text for b in app.page_transcript.buttons.values()] == ["fica.mp4"]
    assert "sumiu(ram) da pasta" in app.status_label.cget("text")


def test_atualizar_mantem_a_aba_aberta(app, tmp_path: Path):
    """Quem clica em Atualizar quer ver o que mudou, não perder o lugar."""
    primeiro = _trabalho(app, tmp_path, "primeiro.mp4", "texto do primeiro")
    _trabalho(app, tmp_path, "segundo.mp4", "texto do segundo")
    app.page_transcript.show(str(primeiro))

    app.page_transcript.refresh()

    assert app.page_transcript.current == str(primeiro)
    assert "texto do primeiro" in app.page_transcript.text.get("1.0", "end-1c")


def test_sem_novidade_o_status_nao_e_poluido(app, tmp_path: Path):
    _trabalho(app, tmp_path, "unico.mp4", "texto")
    app.status_label.configure(text="mensagem anterior")

    app.page_transcript.refresh()

    assert app.status_label.cget("text") == "mensagem anterior"


def test_abrir_a_pagina_transcricao_atualiza(app, tmp_path: Path):
    _trabalho(app, tmp_path, "primeiro.mp4", "texto")
    saida = Path(app.folder_var.get())
    (saida / "apareceu.transcript.txt").write_text("novo", encoding="utf-8")

    app.nav.select(app.tab_job)          # sai da página
    app.nav.select(app.page_transcript.card)        # e volta para ela

    assert len(app.page_transcript.buttons) == 2, "abrir a página relê a pasta"


def test_a_area_das_abas_nao_sobra_espaco(app, tmp_path: Path):
    """A barra de rolagem pedia ~265 px de altura e esticava a linha inteira,
    deixando um vão acima e abaixo das abas."""
    for indice in range(4):
        _trabalho(app, tmp_path, f"arquivo{indice}.mp4", "texto")
    app.root.update_idletasks()

    pedido = app.page_transcript.strip.winfo_reqheight()
    assert int(app.page_transcript.canvas.cget("height")) == pedido, "nada de vão"
    assert app.page_transcript.scroll.winfo_manager() == "", "cabe tudo: a barra sai da frente"


def test_com_abas_demais_a_barra_aparece_e_a_altura_para_no_teto(app, tmp_path: Path):
    from lauda.pages import MAX_ROWS as TAB_MAX_ROWS
    from lauda.pages import ROW_HEIGHT as TAB_ROW_HEIGHT

    # Os chips correm lado a lado: 24 nomes passam de 3 linhas em qualquer largura.
    for indice in range(24):
        _trabalho(app, tmp_path, f"arquivo{indice}.mp4", "texto")
    app.root.update_idletasks()

    assert int(app.page_transcript.canvas.cget("height")) == TAB_ROW_HEIGHT * TAB_MAX_ROWS
    assert app.page_transcript.scroll.winfo_manager() == "grid", "agora ela serve para algo"


def test_a_barra_de_rolagem_nao_pede_altura_de_canvas(app):
    """`tk.Canvas` sem tamanho pede ~265 px — e isso estica quem estiver junto."""
    from lauda.widgets import RoundedScrollbar

    vertical = RoundedScrollbar(app.root, orient="vertical")
    horizontal = RoundedScrollbar(app.root, orient="horizontal")

    assert vertical.winfo_reqheight() == 1
    assert horizontal.winfo_reqwidth() == 1
    assert vertical.winfo_reqwidth() > 1, "a espessura continua fixa"
    vertical.destroy()
    horizontal.destroy()


# ------------------------------------------ Relatório, Registro, Legendas --
def _saida(app, nome: str, sufixo: str, texto: str) -> Path:
    pasta = Path(app.folder_var.get())
    pasta.mkdir(parents=True, exist_ok=True)
    arquivo = pasta / f"{nome}{sufixo}"
    arquivo.write_text(texto, encoding="utf-8")
    return arquivo


def test_as_tres_paginas_de_arquivo_existem(app):
    titulos = [p.spec.title for p in app.file_pages]
    assert titulos == ["Relatório", "Transcrição", "Legendas"]


def test_a_barra_lateral_tem_registro_e_legendas(app):
    nomes = [item._text for item, _ in app.nav._items]
    assert nomes == [
        "Novo trabalho", "Relatório", "Registro", "Transcrição", "Legendas",
        "Arquivos", "Desempenho", "Ajuda", "Configurações",
    ]


def test_cada_pagina_so_enxerga_os_arquivos_dela(app, tmp_path: Path):
    _saida(app, "reuniao", ".report.txt", "LAUDA LOCAL — RELATÓRIO")
    _saida(app, "reuniao", ".transcript.txt", "texto corrido")
    _saida(app, "reuniao", ".srt", "1\n00:00:00,000 --> 00:00:02,000\nfala\n")

    for pagina in app.file_pages:
        pagina.rebuild()

    assert len(app.page_report.buttons) == 1
    assert len(app.page_transcript.buttons) == 1
    assert len(app.page_subtitles.buttons) == 1
    assert "RELATÓRIO" in app.page_report.text.get("1.0", "end-1c")
    assert "texto corrido" in app.page_transcript.text.get("1.0", "end-1c")
    assert "00:00:00,000 -->" in app.page_subtitles.text.get("1.0", "end-1c")


def test_legenda_mostra_srt_e_vtt_do_mesmo_trabalho(app, tmp_path: Path):
    _saida(app, "aula", ".srt", "1\n00:00:01,000 --> 00:00:02,000\nolá\n")
    _saida(app, "aula", ".vtt", "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nolá\n")

    pagina = app.page_subtitles
    pagina.rebuild()

    assert [b._text for b in pagina.buttons.values()] == ["aula"], "um chip por trabalho"
    assert pagina.format_var.get() == ".srt"
    assert pagina.current.endswith("aula.srt")
    pagina.format_var.set(".vtt")
    assert pagina.current.endswith("aula.vtt"), "o seletor troca o arquivo mostrado"
    assert "00:00:01.000 --> 00:00:02.000" in pagina.text.get("1.0", "end")


def test_legenda_sozinha_nao_carrega_o_formato_no_rotulo(app, tmp_path: Path):
    """Com um formato só, o `(.srt)` é repetição que come o nome do arquivo."""
    _saida(app, "aula-de-quinta-feira-turma-B", ".srt", "1\n00:00:01,000 --> 00:00:02,000\noi\n")

    app.page_subtitles.rebuild()

    rotulo = next(iter(app.page_subtitles.buttons.values()))._text
    assert ".srt" not in rotulo
    # O corte é pelo meio, para manter as duas pontas do nome.
    assert rotulo.startswith("aula-de-qui") and rotulo.endswith("turma-B")


def test_a_legenda_mantem_os_tempos_como_no_arquivo(app, tmp_path: Path):
    conteudo = "1\n00:00:03,120 --> 00:00:05,900\n[SPEAKER_00] Boa noite.\n"
    _saida(app, "entrevista", ".srt", conteudo)

    app.page_subtitles.rebuild()

    mostrado = app.page_subtitles.text.get("1.0", "end-1c")
    assert "00:00:03,120 --> 00:00:05,900" in mostrado
    assert "Falante 1 Boa noite." in mostrado, "na tela o SPEAKER_00 vira Falante 1"
    app.page_subtitles.copy()
    assert app.root.clipboard_get() == conteudo, "copiar leva o arquivo como está"


def test_o_nome_do_trabalho_vem_do_historico(app, tmp_path: Path):
    from lauda import history

    laudo = _saida(app, "2026-09-23_13-48-07", ".report.txt", "laudo")
    history.record(history.HistoryEntry(
        file_name="2026-09-23 13-48-07.mp4", report_path=str(laudo),
        duration=3600.0, model="large-v3",
    ))

    app.page_report.rebuild()

    assert any("13-48-07.mp4" in b._text for b in app.page_report.buttons.values())
    pilulas = [p._text for p in app.page_report.header_pills]
    assert pilulas == ["1:00:00", "large-v3"]
    assert app.page_report.tile_values()[0] == ("Duração", "1:00:00")
    assert app.page_report.tile_values()[1] == ("Qualidade", "Máxima")


def test_o_registro_tem_pagina_e_botoes_proprios(app):
    app._append_log("primeira linha")
    _drenar(app)

    assert "primeira linha" in app.text_log.get("1.0", "end-1c")
    assert str(app.button_log_copy["state"]) == "normal"


def test_copiar_o_registro(app):
    app._append_log("linha do registro")
    _drenar(app)

    app.copy_log()

    assert "linha do registro" in app.root.clipboard_get()


def test_abrir_a_pasta_dos_logs(app, tmp_path: Path, monkeypatch):
    """É a pasta que eu peço quando alguém relata um problema."""
    from lauda import desktop

    pasta = tmp_path / "logs"
    pasta.mkdir()
    monkeypatch.setattr(desktop, "LOG_DIR", pasta)
    abertos: list[Path] = []
    monkeypatch.setattr(app, "_reveal", abertos.append)

    app.open_log_folder()

    assert abertos == [pasta]


def test_o_laudo_da_propria_pagina_abre_ele_mesmo(app, tmp_path: Path, monkeypatch):
    laudo = _saida(app, "reuniao", ".report.txt", "laudo")
    app.page_report.rebuild()
    abertos: list[Path] = []
    monkeypatch.setattr(app, "_reveal", abertos.append)

    app.page_report.open_third()

    assert abertos == [laudo], "na página do laudo, o botão abre o próprio arquivo"


def test_da_legenda_o_botao_abre_o_laudo_do_trabalho(app, tmp_path: Path, monkeypatch):
    laudo = _saida(app, "reuniao", ".report.txt", "laudo")
    _saida(app, "reuniao", ".srt", "1\n00:00:00,000 --> 00:00:01,000\noi\n")
    app.page_subtitles.rebuild()
    abertos: list[Path] = []
    monkeypatch.setattr(app, "_reveal", abertos.append)

    app.page_subtitles.open_third()

    assert abertos == [laudo]


# ------------------------------------- legendas a partir do que já foi feito --
def _dados(app, nome: str, *, trechos=True) -> Path:
    """Grava um .data.json de verdade na pasta de saída, como um trabalho deixa."""
    from tests_helpers import make_result

    from lauda.serialize import write_json
    from lauda.types import SegmentInfo

    pasta = Path(app.folder_var.get())
    pasta.mkdir(parents=True, exist_ok=True)
    resultado = make_result("Boa noite a todos.")
    if trechos:
        resultado.segments = [
            SegmentInfo(id=0, start=0.0, end=2.0, text="Boa noite a todos.",
                        speaker="SPEAKER_00"),
            SegmentInfo(id=1, start=9.0, end=12.0, text="Vamos começar.",
                        speaker="SPEAKER_01"),
        ]
    else:
        resultado.segments = []
    return write_json(pasta / f"{nome}.data.json", resultado)


def test_so_a_pagina_de_legendas_oferece_gerar_as_que_faltam(app):
    """O laudo e o texto corrido sempre saem; só a legenda pode ter faltado."""
    assert app.page_subtitles.button_backfill is not None
    assert app.page_report.button_backfill is None
    assert app.page_transcript.button_backfill is None


def test_gerar_as_que_faltam_cria_a_legenda_do_que_ja_foi_processado(app):
    """A legenda é o [BLOCO B] noutro formato: nada precisa ser transcrito."""
    _dados(app, "reuniao")
    app.page_subtitles.rebuild()
    assert app.page_subtitles.buttons == {}

    app.page_subtitles.backfill()

    legenda = Path(app.folder_var.get()) / "reuniao.srt"
    assert legenda.exists()
    conteudo = legenda.read_text(encoding="utf-8")
    assert "00:00:00,000 --> 00:00:02,000" in conteudo
    assert "[SPEAKER_00] Boa noite a todos." in conteudo
    assert "Vamos começar." in conteudo, "nenhum trecho pode se perder"
    # E a aba aparece sem precisar de mais um clique.
    assert len(app.page_subtitles.buttons) == 1
    assert "1 legenda(s) criada(s)" in app.status_label.cget("text")


def test_gerar_as_que_faltam_respeita_a_legenda_que_ja_existe(app):
    """Refazer por cima apagaria ajuste manual. O que existe fica como está."""
    _dados(app, "aula")
    antiga = _saida(app, "aula", ".srt", "1\n00:00:00,000 --> 00:00:01,000\nà mão\n")

    app.page_subtitles.backfill()

    assert antiga.read_text(encoding="utf-8") == "1\n00:00:00,000 --> 00:00:01,000\nà mão\n"
    assert "todas as legendas já estão na pasta" in app.status_label.cget("text")


def test_gerar_as_que_faltam_faz_o_vtt_quando_ele_esta_ligado(app):
    _dados(app, "podcast")
    app.var_vtt.set(True)

    app.page_subtitles.backfill()

    pasta = Path(app.folder_var.get())
    assert (pasta / "podcast.srt").exists()
    assert (pasta / "podcast.vtt").read_text(encoding="utf-8").startswith("WEBVTT")
    assert len(app.page_subtitles.buttons) == 1, "um chip; o seletor escolhe o formato"


def test_gerar_as_que_faltam_usa_o_tamanho_escolhido(app):
    """Trechos separados por 7 s de pausa não podem virar uma legenda só."""
    from lauda.cues import DENSITY_LABELS

    _dados(app, "debate")
    app.density_var.set(DENSITY_LABELS[0][0])   # curta (1-2 s)

    app.page_subtitles.backfill()

    conteudo = (Path(app.folder_var.get()) / "debate.srt").read_text(encoding="utf-8")
    assert conteudo.count(" --> ") >= 2


def test_trabalho_sem_fala_guardada_nao_vira_legenda_vazia(app):
    """Falhou antes de transcrever: tem .data.json, não tem o que legendar."""
    _dados(app, "mudo", trechos=False)

    app.page_subtitles.backfill()

    assert not (Path(app.folder_var.get()) / "mudo.srt").exists()
    assert "1 trabalho(s) sem fala guardada" in app.status_label.cget("text")


def test_data_json_estragado_avisa_em_vez_de_sumir(app):
    """A regra do laudo vale aqui: bloco que falha aparece, não some."""
    _dados(app, "bom")
    pasta = Path(app.folder_var.get())
    (pasta / "quebrado.data.json").write_text("{isto não é json", encoding="utf-8")

    app.page_subtitles.backfill()

    assert (pasta / "bom.srt").exists(), "um arquivo ruim não pode parar os outros"
    texto = app.status_label.cget("text")
    assert "1 legenda(s) criada(s)" in texto
    assert "não deu(deram) certo" in texto


# ------------------------------------------------- o padrão novo da legenda --
def test_a_legenda_srt_sai_por_padrao(app):
    assert app.var_srt.get() is True
    assert app._options_snapshot()["write_srt"] is True
    assert app.var_vtt.get() is False, "o .vtt é para vídeo na web; continua opcional"


def test_quem_ja_usava_recebe_a_legenda_ligada_uma_vez(app, tk_root):
    """Restaurar "srt": false gravado pela versão antiga manteria o defeito."""
    import tkinter

    from lauda import desktop
    from lauda.theme import load_value, save_value

    save_value("job", {"srt": False, "vtt": False, "diarize": True})

    janela = tkinter.Toplevel(tk_root)
    janela.withdraw()
    outra = desktop.LaudaApp(janela)
    try:
        assert outra.var_srt.get() is True, "a virada de padrão tem de chegar"
        assert outra.var_diarize.get() is True, "o resto da escolha continua valendo"
        outra._save_prefs()
        assert load_value("job", {})["prefs_version"] == desktop.PREFS_VERSION
    finally:
        outra.shutdown()
        janela.destroy()


def test_depois_da_virada_desligar_a_legenda_continua_valendo(app, tk_root):
    """A virada é uma vez só: quem desligar de propósito não é contrariado."""
    import tkinter

    from lauda import desktop
    from lauda.theme import save_value

    save_value("job", {"prefs_version": desktop.PREFS_VERSION, "srt": False})

    janela = tkinter.Toplevel(tk_root)
    janela.withdraw()
    outra = desktop.LaudaApp(janela)
    try:
        assert outra.var_srt.get() is False
    finally:
        outra.shutdown()
        janela.destroy()


# --- saída em .zip: os arquivos de trabalho ficam em `.arquivos` -------------

def _saida_zipada(app, nome: str, sufixo: str, texto: str) -> Path:
    pasta = Path(app.folder_var.get()) / ".arquivos"
    pasta.mkdir(parents=True, exist_ok=True)
    arquivo = pasta / f"{nome}{sufixo}"
    arquivo.write_text(texto, encoding="utf-8")
    return arquivo


def test_abas_leem_os_arquivos_de_trabalho_e_os_antigos_soltos(app):
    novo = _saida_zipada(app, "novo", ".transcript.txt", "texto novo")
    antigo = _saida(app, "antigo", ".transcript.txt", "texto antigo")

    caminhos = {entrada.path for entrada in app.page_transcript.entries()}

    assert caminhos == {novo, antigo}


def test_botao_da_pasta_mostra_o_zip_e_nao_a_pasta_oculta(app, monkeypatch):
    revelados: list[Path] = []
    monkeypatch.setattr(app, "_reveal_in_folder", revelados.append)
    _saida_zipada(app, "aula", ".transcript.txt", "texto")
    pacote = Path(app.folder_var.get()) / "aula.zip"
    pacote.write_bytes(b"zip")
    app.page_transcript.rebuild()

    app.page_transcript.open_folder()

    assert revelados == [pacote]


def test_gerar_legenda_que_faltava_atualiza_o_zip(app):
    import zipfile

    from tests_helpers import make_result

    from lauda.serialize import write_json
    from lauda.types import SegmentInfo

    pasta = Path(app.folder_var.get()) / ".arquivos"
    pasta.mkdir(parents=True, exist_ok=True)
    resultado = make_result("Boa noite.")
    resultado.segments = [SegmentInfo(id=0, start=0.0, end=2.0, text="Boa noite.")]
    write_json(pasta / "aula.data.json", resultado)

    app.page_subtitles.backfill()

    assert (pasta / "aula.srt").exists()
    with zipfile.ZipFile(pasta.parent / "aula.zip") as pacote:
        assert "aula/aula.srt" in pacote.namelist()


# --- pasta por trabalho em Lauda-Transcrições -------------------------------

def _trabalho_novo(app, stem: str, nome: str) -> tuple[Path, Path]:
    """Um trabalho no formato novo: soltos em .arquivos, zip na pasta dele."""
    import json

    raiz = Path(app.folder_var.get()) / "Lauda-Transcrições"
    soltos = raiz / ".arquivos"
    soltos.mkdir(parents=True, exist_ok=True)
    pacote = raiz / nome / f"{nome}.zip"
    pacote.parent.mkdir()
    pacote.write_bytes(b"zip")
    (soltos / f"{stem}.transcript.txt").write_text("texto", encoding="utf-8")
    (soltos / f"{stem}.data.json").write_text(
        json.dumps({"outputs": {"zip": str(pacote)}}), encoding="utf-8"
    )
    return soltos, pacote


def test_abas_leem_a_pasta_lauda_transcricoes(app):
    soltos, _ = _trabalho_novo(app, "aula", "aula-de-tom_03-12-2026")
    caminhos = {entrada.path for entrada in app.page_transcript.entries()}
    assert soltos / "aula.transcript.txt" in caminhos


def test_botao_da_pasta_mostra_o_zip_da_pasta_do_trabalho(app, monkeypatch):
    revelados: list[Path] = []
    monkeypatch.setattr(app, "_reveal_in_folder", revelados.append)
    _, pacote = _trabalho_novo(app, "aula", "aula-de-tom_03-12-2026")
    app.page_transcript.rebuild()

    app.page_transcript.open_folder()

    assert revelados == [pacote]


def test_opcoes_do_app_ligam_titulo_e_mover_original(app):
    app.var_move_original.set(True)
    opcoes = app._options_snapshot()
    assert opcoes["auto_title"] is True
    assert opcoes["move_original"] is True
    app.var_move_original.set(False)
    assert app._options_snapshot()["move_original"] is False
    assert "move_original" in app._prefs_vars


def test_original_movido_nao_deixa_legenda_para_tras(app, tmp_path: Path):
    from tests_helpers import make_result

    legenda = tmp_path / "x.srt"
    legenda.write_text("1", encoding="utf-8")
    resultado = make_result("Oi.")
    resultado.outputs = {"srt": str(legenda), "original": str(tmp_path / "p" / "v.mp4")}
    app.input_path = tmp_path / "fora" / "v.mp4"
    app.var_subs_beside.set(True)

    app._after_job(resultado)

    assert app._extra_outputs == []
    assert not (tmp_path / "fora").exists()


def test_cli_tem_as_opcoes_novas():
    from typer.testing import CliRunner

    from lauda.cli import app as cli_app

    ajuda = CliRunner().invoke(cli_app, ["run", "--help"], env={"COLUMNS": "200"}).output
    assert "--mover-original" in ajuda
    assert "--titulo-auto" in ajuda


# --- guia de UX/UI ------------------------------------------------------------

def test_fonte_escolhe_a_primeira_familia_instalada():
    from lauda.desktop import _resolve_family

    assert _resolve_family({"Cantarell", "Noto Sans"}, ("Segoe UI", "Noto Sans"), "x") == "Noto Sans"
    assert _resolve_family(set(), ("Segoe UI",), "sans-serif") == "sans-serif"


def test_fonte_do_app_e_uma_familia_que_existe(app):
    from tkinter import font as tkfont

    familias = set(tkfont.families(app.root))
    if familias <= {"fixed"}:
        pytest.skip("este Tk não tem Xft: só enxerga a fonte bitmap 'fixed'")
    assert app.font_body.cget("family") in familias
    assert app.font_mono.cget("family") in familias


def test_aviso_do_ollama_quebra_pela_largura_do_painel(app):
    assert "\n" not in str(app.ollama_hint.cget("text"))
    assert int(str(app.ollama_hint.cget("wraplength"))) > 0


def test_faixa_de_abas_acompanha_a_troca_de_tema(app):
    app.set_theme("escuro")
    for pagina in app.file_pages:
        assert str(pagina.canvas.cget("background")).lower() == app.theme.paper.lower()
    app.set_theme("claro")
    for pagina in app.file_pages:
        assert str(pagina.canvas.cget("background")).lower() == app.theme.paper.lower()


def test_aba_mostra_o_assunto_da_pasta(app):
    _trabalho_novo(app, "aula", "aula-de-tom_03-12-2026")
    rotulos = [entrada.label for entrada in app.page_transcript.entries()]
    assert rotulos == ["aula de tom"]


def test_item_parado_do_menu_nao_desenha_cantos(app):
    app.root.update()
    parados = [item for item, _f in app.nav._items if not item._selected]
    assert parados
    for item in parados:
        # Janela escondida: o item mede 1 px e nem desenharia. Simula o real.
        item.winfo_width = lambda: 132  # type: ignore[method-assign]
        item.winfo_height = lambda: 74  # type: ignore[method-assign]
        item.redraw()
        assert item.find_withtag("surface") == ()
    selecionado = next(item for item, _f in app.nav._items if item._selected)
    selecionado.winfo_width = lambda: 132  # type: ignore[method-assign]
    selecionado.winfo_height = lambda: 74  # type: ignore[method-assign]
    selecionado.redraw()
    assert selecionado.find_withtag("surface") != (), "o item ativo continua com fundo"


def test_botao_desligado_tem_contorno(tk_root):
    from lauda.widgets import RoundedButton

    janela = tkinter.Toplevel(tk_root)
    try:
        botao = RoundedButton(janela, text="Pausar", state="disabled")
        botao.redraw()
        assert botao._outline is not None
        botao.configure(state="normal")
        botao.redraw()
        assert botao._outline is None
    finally:
        janela.destroy()


def test_botoes_de_acao_sao_pilulas(app):
    # Processar e Pausar com pontas totalmente redondas (btn-*-pill.svg);
    # os demais botões mantêm os cantos de raio 11.
    for botao in (app.go_button, app.pause_button):
        assert botao._radius * 2 >= botao.winfo_reqheight()
    assert app.button_clear._radius < app.button_clear.winfo_reqheight() / 2


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_botoes_de_acao_pintam_os_cantos_na_cor_da_barra(app, tema):
    # A barra de baixo tem a cor da janela (canvas), não a dos painéis: com o
    # fundo errado aparecia um retângulo atrás da pílula.
    app.set_theme(tema)
    for botao in (app.go_button, app.pause_button):
        assert botao._parent_bg == app.theme.canvas


def test_botoes_de_acao_alinhados_com_os_circulos_das_etapas(app):
    app.root.update()
    for botao in (app.go_button, app.pause_button):
        centro_botao = botao.winfo_y() + botao.winfo_height() / 2
        centro_circulos = app.stepper.winfo_y() + app.stepper.track_y
        assert abs(centro_botao - centro_circulos) <= 1


# --------------------------------------------- Recursos: chips + linhas (op. 4)
def test_formatos_de_legenda_sao_chips(app):
    from lauda.widgets import FormatChip

    assert [(c._text, c._variable) for c in app._chips] == [
        ("Legenda .srt", app.var_srt), ("Legenda .vtt", app.var_vtt),
    ]
    assert all(isinstance(c, FormatChip) for c in app._chips)
    assert all(s._variable not in (app.var_srt, app.var_vtt) for s in app._switches)

    vtt = app._chips[1]
    _clique(vtt)
    assert app.var_vtt.get() is True
    _clique(vtt)
    assert app.var_vtt.get() is False


def test_linhas_de_processamento_na_ordem(app):
    no_trabalho = [s for s in app._switches if str(s).startswith(str(app.tab_job))]
    assert [s._text for s in no_trabalho] == [
        "Diarização de falantes",
        "Marcar o tempo das palavras",
        "Extrair miniaturas (só vídeo)",
        "Mover o original para a pasta do trabalho",
        "Integrar com Ollama",
    ]


def test_titulos_dos_subgrupos(app):
    def textos(widget):
        for filho in widget.winfo_children():
            opcoes = filho.keys()  # opções do widget Tk (lista), não um dict
            if "text" in opcoes:
                yield str(filho.cget("text"))
            yield from textos(filho)

    tela = list(textos(app.tab_job))
    assert "Formatos de legenda" in tela and "Processamento e arquivo" in tela
    assert tela.index("Formatos de legenda") < tela.index("Processamento e arquivo")


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_cores_do_chip_seguem_o_tema(app, tema):
    from lauda.widgets import mix

    app.set_theme(tema)
    t = app.theme
    srt = next(c for c in app._chips if c._variable is app.var_srt)
    app.var_srt.set(False)
    assert (srt._fill, srt._outline, srt._fg) == (t.surface, t.line, t.ink_soft)
    app.var_srt.set(True)
    quanto = 0.14 if t.dark else 0.12
    assert (srt._fill, srt._outline, srt._fg) == (mix(t.paper, t.accent, quanto), t.accent, t.accent)
    assert srt._parent_bg == t.paper
    srt._enter(None)
    assert srt._outline == mix(t.line, t.accent, 0.5)
    srt._leave(None)


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_cores_da_linha_seguem_o_tema(app, tema):
    app.set_theme(tema)
    t = app.theme
    linha = next(s for s in app._switches if s._variable is app.var_diarize)
    app.var_diarize.set(False)
    assert linha._row_colors() == (t.paper, None)
    app.var_diarize.set(True)
    assert linha._row_colors() == (t.surface, t.line)
    linha._enter(None)
    assert linha._row_colors()[0] == linha._row_hover != t.paper
    linha._leave(None)


def test_linha_e_desenhada_lisa_com_chave_compacta(app, monkeypatch):
    linha = next(s for s in app._switches if s._variable is app.var_diarize)
    _com_tamanho(linha, 320, 36, monkeypatch)
    linha.redraw()
    tipos = {linha.type(i) for i in linha.find_all()}
    assert tipos == {"image", "text"}, "fundo e chave vêm do Pillow, sem ovais serrilhadas"
    assert linha.TRACK == (36, 20) and linha.THUMB == 14


@pytest.mark.parametrize("qual", ["chip", "linha"])
def test_teclado_foca_e_alterna(app, qual):
    widget = (app._chips[0] if qual == "chip" else app._switches[0])
    variavel = widget._variable
    assert str(widget.cget("takefocus")) == "1"
    antes = variavel.get()
    for tecla in ("<Key-space>", "<Key-Return>"):
        assert tecla in widget.bind()
    widget._toggle(None)
    assert variavel.get() is (not antes)


# ------------------------------ tamanho das legendas (segmentado) + Ollama
DICAS_TAMANHO = [
    "Dinâmico / Redes (19 CPS) - até 4,5 segundos por legenda.",
    "Padrão Vídeo (16 CPS) - até 5,5 segundos por legenda.",
    "Leitura Calma (13 CPS) - até 6 segundos por legenda.",
]


def test_tamanho_das_legendas_e_um_segmentado(app):
    from lauda.cues import DENSITY_LABELS
    from lauda.widgets import SegmentedPill

    seg = app.density_segments
    assert isinstance(seg, SegmentedPill)
    assert seg.labels == ["Curta", "Equilibrada", "Longa"]
    assert seg.index == 1 and app.density_var.get() == DENSITY_LABELS[1][0]
    assert app.density_hint.cget("text") == DICAS_TAMANHO[1]


def test_clicar_no_segmento_troca_tamanho_e_dica(app):
    from lauda.cues import DENSITY_LABELS

    for i in (0, 2, 1):
        app.density_segments.select(i)
        assert app.density_var.get() == DENSITY_LABELS[i][0]
        assert app.density_hint.cget("text") == DICAS_TAMANHO[i]


def test_preferencia_salva_move_o_segmento(app):
    from lauda.cues import DENSITY_LABELS

    app.density_var.set(DENSITY_LABELS[2][0])
    assert app.density_segments.index == 2
    assert app.density_hint.cget("text") == DICAS_TAMANHO[2]


def test_dicas_sem_caracteres_que_a_fonte_bitmap_nao_tem():
    for dica in [*DICAS_TAMANHO, "Desligado - gera transcrição e legenda sem IA de texto."]:
        assert "—" not in dica and "–" not in dica and "…" not in dica


def test_teclado_move_o_segmento(app):
    seg = app.density_segments
    assert str(seg.cget("takefocus")) == "1"
    assert "<Key-Left>" in seg.bind() and "<Key-Right>" in seg.bind()
    seg._step(-1)
    assert seg.index == 0
    seg._step(-1)
    assert seg.index == 0, "não dá a volta"
    seg._step(1)
    assert seg.index == 1


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_cores_do_segmentado(app, tema):
    app.set_theme(tema)
    t, seg = app.theme, app.density_segments
    assert seg._colors["track"] == t.surface and seg._colors["border"] == t.line
    assert seg._colors["active"] == t.accent
    assert seg._colors["active_fg"] == (t.canvas if t.dark else t.primary_text)
    assert seg._colors["fg"] == t.ink_soft and seg._parent_bg == t.paper


def test_segmentado_desliga_sem_formato_de_legenda(app):
    seg = app.density_segments
    app.var_srt.set(False)
    app.var_vtt.set(False)
    assert seg.enabled is False
    seg._click_index(0)
    assert seg.index == 1, "desligado não troca"
    app.var_vtt.set(True)
    assert seg.enabled is True


def test_cartao_do_ollama_recolhe_e_expande(app):
    from lauda.widgets import ToggleSwitch

    cab = app.ollama_header
    assert isinstance(cab, ToggleSwitch) and cab._text == "Integrar com Ollama"
    app.var_summarize.set(False)
    assert app.ollama_off_hint.winfo_manager() and not app.ollama_body.winfo_manager()
    assert app.ollama_off_hint.cget("text") == (
        "Desligado - gera transcrição e legenda sem IA de texto."
    )
    _clique(cab)
    assert app.var_summarize.get() is True
    assert app.ollama_body.winfo_manager() and not app.ollama_off_hint.winfo_manager()
    assert app.ollama_hint.cget("text") == (
        "Acrescenta resumo, tópicos e itens de ação ao laudo. Não interfere na legenda."
    )


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_cores_do_cartao_do_ollama(app, tema):
    from lauda.widgets import mix

    app.set_theme(tema)
    t, card = app.theme, app.ollama_card
    app.var_summarize.set(False)
    assert (card._fill, card._outline, card._parent_bg) == (t.surface, t.line, t.paper)
    app.var_summarize.set(True)
    assert card._outline == mix(t.line, t.accent, 0.45)
    assert app.ollama_header._background == t.surface
    pill = app.ollama_model_pill
    assert (pill._fill, pill._outline, pill._parent_bg) == (t.nav_active, t.line, t.surface)


# ----------------------------------------- zona de soltar (opção 3, pílulas)
FORMATOS_ZONA = ["MP4", "MKV", "MOV", "AVI", "MP3", "WAV", "M4A", "+ outros"]


def test_zona_de_soltar_textos_e_formatos(app):
    from lauda import desktop

    assert app.drop._formats == FORMATOS_ZONA
    if desktop._HAS_DND:
        assert app.drop._title == "Solte seu arquivo de mídia aqui"
        assert app.drop._subtitle == "ou clique para procurar no computador"


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_zona_de_soltar_cores_parada_e_com_mouse(app, tema):
    from lauda.widgets import mix

    app.set_theme(tema)
    t, zona = app.theme, app.drop
    zona._leave(None)
    assert zona._state_colors() == {
        "zone": t.surface, "dash": mix(t.line, t.accent, 0.35), "badge": t.paper,
        "badge_border": t.line, "icon": t.accent, "pill": t.paper,
        "pill_border": t.line, "pill_fg": t.ink_soft,
    }
    assert zona._parent_bg == t.paper
    zona._enter(None)
    assert zona._state_colors() == {
        "zone": mix(t.paper, t.accent, 0.14 if t.dark else 0.11), "dash": t.accent,
        "badge": t.paper, "badge_border": t.accent, "icon": t.accent, "pill": t.paper,
        "pill_border": mix(t.line, t.accent, 0.45), "pill_fg": t.ink,
    }
    zona._leave(None)


def test_arrastar_por_cima_realca_e_levanta_o_selo(app):
    zona = app.drop
    zona.set_active(True)
    assert zona._state_colors()["dash"] == app.theme.accent
    assert zona._badge_lift == 2
    zona.set_active(False)
    assert zona._badge_lift == 0
    assert zona._state_colors()["dash"] != app.theme.accent


def test_zona_de_soltar_desenhada_lisa(app, monkeypatch):
    _com_tamanho(app.drop, 520, 420, monkeypatch)
    app.drop.redraw()
    tipos = {app.drop.type(i) for i in app.drop.find_all()}
    assert tipos == {"image", "text"}, "tracejado, selo e pílulas vêm do Pillow"
    textos = {app.drop.itemcget(i, "text") for i in app.drop.find_all()
              if app.drop.type(i) == "text"}
    assert set(FORMATOS_ZONA) <= textos


def test_pilulas_de_formato_quebram_linha_quando_estreita(app):
    zona = app.drop
    assert len(zona._pill_rows(900)) == 1
    estreita = zona._pill_rows(180)
    assert len(estreita) > 1
    assert [p for linha in estreita for p in linha] == FORMATOS_ZONA


def test_clicar_em_qualquer_ponto_da_zona_abre_o_seletor(app):
    chamadas = []
    app.drop._command = lambda: chamadas.append(1)
    assert "<Button-1>" in app.drop.bind()
    app.drop.event_generate("<Button-1>", x=5, y=5)
    app.drop._on_click(None)
    assert chamadas


# ---------------------- painel com rolagem, seletores próprios e pasta unificada
def _todos(widget):
    for filho in widget.winfo_children():
        yield filho
        yield from _todos(filho)


def test_painel_de_opcoes_rola_ate_a_pasta_de_saida(app, monkeypatch):
    # Janela escondida (withdraw): o Tk não dá altura real ao painel, então a
    # rolagem de verdade é conferida por foto; aqui, a ligação e a lógica.
    from lauda.widgets import RoundedScrollbar

    app.root.update_idletasks()
    tela = app.options_canvas
    assert app.options_body.winfo_parent() == str(tela), "conteúdo mora num Canvas rolável"
    assert isinstance(app.options_scrollbar, RoundedScrollbar)
    assert app.options_scrollbar in app._scrollbars
    assert str(tela.cget("yscrollcommand"))
    fundo_da_pasta = app.folder_field.winfo_y() + app.folder_field.winfo_reqheight()
    assert float(tela.bbox("all")[3]) >= fundo_da_pasta > 600, "não cabe em 800 px de janela"

    pedidos = []
    monkeypatch.setattr(tela, "yview_scroll", lambda n, what: pedidos.append((n, what)))
    monkeypatch.setattr(app.root, "after", lambda _ms, _fn: None)  # passos chamados à mão
    monkeypatch.setattr(tela, "yview", lambda *a: (0.0, 1.0))
    app._scroll_options(3)
    assert pedidos == [] and app._options_scroll_pending == 0, "se tudo cabe, não rola"
    monkeypatch.setattr(tela, "yview", lambda *a: (0.0, 0.6))
    app._scroll_options(3)
    while app._options_scroll_pending:
        app._animate_options_scroll()
    assert all(what == "units" for _n, what in pedidos)
    assert int(float(tela.cget("yscrollincrement"))) == 1, "unidade = 1 px, não 1/10 da tela"
    passos = [n for n, _w in pedidos]
    assert sum(passos) == 3 * app.OPTIONS_SCROLL_STEP, "um clique da roda desce um pouco"
    assert app.OPTIONS_SCROLL_STEP * 3 <= 72
    assert len(passos) > 3 and max(passos) < sum(passos), "desce em vários quadros (suave)"


def test_roda_do_painel_nao_acumula_ligacoes(app):
    linhas = [ln for ln in app.root.bind_all("<Button-5>").splitlines() if ln.strip()]
    assert len(linhas) == 1, "uma ligação só, feita na abertura, sem depender de <Enter>"


def _roda(widget, num=5):
    return type("E", (), {"num": num, "delta": 0, "widget": widget})()


def test_roda_rola_o_painel_mesmo_em_cima_de_botoes(app, monkeypatch):
    tela = app.options_canvas
    monkeypatch.setattr(tela, "yview", lambda *a: (0.0, 0.6))
    monkeypatch.setattr(app.root, "after", lambda _ms, _fn: None)
    monkeypatch.setattr(tela, "yview_scroll", lambda n, what: None)
    alvos = [app.folder_field.button, app.folder_field.entry, app.language_select,
             app.model_select, app.density_segments, app.ollama_header, app.options_body, tela]
    alvos += list(_todos(app.options_body))[:40]
    for alvo in alvos:
        app._options_scroll_pending = 0
        app._on_wheel(_roda(alvo))
        assert app._options_scroll_pending > 0, f"a roda parou sobre {alvo}"


def test_roda_fora_do_painel_ou_no_menu_aberto_nao_rola_o_painel(app, monkeypatch):
    tela = app.options_canvas
    monkeypatch.setattr(tela, "yview", lambda *a: (0.0, 0.6))
    monkeypatch.setattr(app.root, "after", lambda _ms, _fn: None)
    app._options_scroll_pending = 0
    app._on_wheel(_roda(app.go_button))
    app._on_wheel(_roda(app.root))
    assert app._options_scroll_pending == 0
    app.language_select.open()
    app._on_wheel(_roda(app.language_select._menu_canvas))
    assert app._options_scroll_pending == 0, "rolar o painel com o menu aberto o deixaria solto"
    app.language_select.close()


def test_painel_rola_com_a_roda_em_qualquer_controle(app):
    assert app._wheel_delta(type("E", (), {"num": 5, "delta": 0})()) > 0
    assert app._wheel_delta(type("E", (), {"num": 4, "delta": 0})()) < 0
    assert app._wheel_delta(type("E", (), {"num": 0, "delta": -120})()) > 0


def test_idioma_e_qualidade_sao_seletores_proprios(app):
    from tkinter import ttk

    from lauda.widgets import CustomSelect

    assert isinstance(app.language_select, CustomSelect)
    assert isinstance(app.model_select, CustomSelect)
    assert not [w for w in _todos(app.options_body) if isinstance(w, ttk.Combobox)]
    assert not [w for w in _todos(app.options_body) if isinstance(w, ttk.Entry)]


def test_menu_do_idioma_abre_escolhe_e_fecha(app):
    from lauda.desktop import LANGUAGES

    sel = app.language_select
    sel.open()
    assert sel.is_open and len(sel._menu_items) == len(LANGUAGES)
    sel._choose(1)
    assert not sel.is_open
    assert app.language_var.get() == "Português"
    sel.open()
    sel._on_key_escape(None)
    assert not sel.is_open


def test_menu_anda_com_as_setas_e_confirma_com_enter(app):
    sel = app.language_select
    app.language_var.set("Detectar automaticamente")
    sel.open()
    sel._move(1)
    sel._move(1)
    sel._confirm()
    assert app.language_var.get() == "Inglês"
    assert not sel.is_open


def test_qualidade_separa_nome_e_selo_tecnico(app):
    app.model_var.set("Máxima qualidade — lento (large-v3)")
    sel = app.model_select
    assert sel.display() == ("Máxima qualidade", "large-v3 · lento")
    for _rotulo, nome, selo in sel._items:
        assert "  " not in nome and "—" not in nome and "–" not in nome
        assert selo and "—" not in selo
    sel.open()
    assert all(item["badge"] for item in sel._menu_items)
    sel.close()


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_cores_do_seletor(app, tema):
    from lauda.widgets import mix

    app.set_theme(tema)
    t, sel = app.theme, app.language_select
    assert sel._field_colors() == (t.surface, t.line, t.ink_soft)
    sel._enter(None)
    assert sel._field_colors() == (t.surface, mix(t.line, t.accent, 0.45), t.ink_soft)
    sel._leave(None)
    sel.open()
    assert sel._field_colors() == (t.surface, t.accent, t.accent)
    selecionado = next(i for i in sel._menu_items if i["selected"])
    cores = sel._item_colors(selecionado, hover=False)
    assert cores["fill"] == mix(t.paper, t.accent, 0.14 if t.dark else 0.11)
    assert cores["fg"] == t.accent
    outro = next(i for i in sel._menu_items if not i["selected"])
    assert sel._item_colors(outro, hover=True)["fill"] == t.nav_active
    assert sel._item_colors(outro, hover=False) == {"fill": t.paper, "fg": t.ink}
    sel.close()


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_pasta_de_saida_e_uma_barra_unica(app, tema):
    from lauda.widgets import UnifiedPathField

    app.set_theme(tema)
    t, campo = app.theme, app.folder_field
    assert isinstance(campo, UnifiedPathField)
    e = campo.entry
    assert (int(e.cget("bd")), int(e.cget("highlightthickness")), e.cget("relief")) == (0, 0, "flat")
    assert (e.cget("bg"), e.cget("fg"), e.cget("insertbackground")) == (t.surface, t.ink, t.accent)
    assert e.cget("textvariable") == str(app.folder_var)
    assert (campo._fill, campo._outline) == (t.surface, t.line)
    campo._set_focus(True)
    assert campo._outline == t.accent
    campo._set_focus(False)
    botao = campo.button
    assert botao._text == "Alterar" and botao._radius == 9 and botao._border == t.line
    assert botao._parent_bg == t.surface


# ------------------------------------------------- avisos no visual da 0.20 --
def test_avisos_usam_a_janela_propria_do_lauda():
    from lauda import desktop, dialogs, pages

    assert desktop.messagebox is dialogs
    assert pages.messagebox is dialogs


def _dialogo(app, **kw):
    from lauda import dialogs

    padrao = {"kind": "question", "message": "O processamento ainda está rodando.",
              "heading": "Fechar o Lauda agora?"}
    padrao.update(kw)
    return dialogs.create(app, **padrao)


def test_dialogo_nasce_escondido_e_confirma(app):
    d = _dialogo(app, ok="Fechar mesmo assim", cancel="Continuar processando")
    try:
        assert d.state() == "withdrawn", "teste nunca mostra janela; run() é quem mostra"
        assert d.heading_label.cget("text") == "Fechar o Lauda agora?"
        assert d.ok_button.cget("text") == "Fechar mesmo assim"
        assert d.cancel_button.cget("text") == "Continuar processando"
        assert d.ok_button._radius >= 999 and d.cancel_button._radius >= 999, "botões em pílula"
        d._press(True)
        assert d.result is True
        assert not d.winfo_exists()
    finally:
        if d.winfo_exists():
            d.destroy()


def test_dialogo_esc_cancela_e_enter_confirma(app):
    d = _dialogo(app, ok="Sim", cancel="Não")
    d._on_escape(None)
    assert d.result is False
    d = _dialogo(app, ok="Sim", cancel="Não")
    d._on_return(None)
    assert d.result is True


def test_aviso_sem_pergunta_tem_um_botao_so(app):
    d = _dialogo(app, kind="warning", heading="Falta escolher o arquivo",
                 message="Solte um áudio ou vídeo.")
    try:
        assert d.cancel_button is None
        assert d.ok_button.cget("text") == "Entendi"
    finally:
        d.destroy()


@pytest.mark.parametrize("tema", ["claro", "escuro"])
@pytest.mark.parametrize(("tipo", "icone", "cor"), [
    ("question", "help", "accent"), ("info", "info", "accent"),
    ("warning", "alert", "accent_warm"), ("error", "close", "danger"),
])
def test_selo_do_dialogo_tem_a_cor_do_tipo(app, tema, tipo, icone, cor):
    app.set_theme(tema)
    d = _dialogo(app, kind=tipo)
    try:
        assert d.badge_icon == icone
        assert d.badge_color == getattr(app.theme, cor)
        assert d.card._fill == app.theme.paper
        assert d.heading_label.cget("foreground") == app.theme.ink
        assert d.message_label.cget("foreground") == app.theme.ink_soft
    finally:
        d.destroy()


def test_acao_perigosa_tem_botao_vermelho(app):
    d = _dialogo(app, ok="Apagar o histórico", cancel="Cancelar", danger=True)
    try:
        assert d.ok_button._fill_rest == app.theme.danger
    finally:
        d.destroy()
    d = _dialogo(app, ok="Fechar", cancel="Cancelar")
    try:
        assert d.ok_button._fill_rest == app.theme.primary
    finally:
        d.destroy()


def test_dialogo_mostra_o_caminho_em_mono(app):
    caminho = "/home/voce/Documentos/Lauda-Transcrições/reuniao"
    d = _dialogo(app, kind="error", heading="Não consegui abrir a pasta",
                 message="A pasta pode ter sido movida.", detail=caminho)
    try:
        assert d.detail_label.cget("text") == caminho
        assert str(d.detail_label.cget("font")) == str(app.font_mono_small)
    finally:
        d.destroy()


def test_sem_app_ligado_cai_no_aviso_do_sistema(monkeypatch):
    from lauda import dialogs

    chamadas = []
    monkeypatch.setattr(dialogs, "_app", None)
    monkeypatch.setattr(dialogs._native, "showerror", lambda t, m, **k: chamadas.append(m))
    dialogs.showerror("Lauda Local", "falhou", heading="Algo deu errado")
    assert chamadas == ["falhou"]


def test_titulos_dos_avisos_comecam_com_maiuscula(app, monkeypatch):
    from lauda import dialogs

    pedidos = []
    monkeypatch.setattr(dialogs, "_ask", lambda *a, **k: (pedidos.append(k), True)[1])
    app.clear_history()
    assert pedidos[-1]["heading"] == "Apagar o histórico?"
    assert pedidos[-1]["danger"] is True
    assert pedidos[-1]["ok"] == "Apagar o histórico"
    app.input_path = None
    app.start()
    assert pedidos[-1]["heading"] == "Falta escolher o arquivo"
    for pedido in pedidos:
        assert pedido["heading"][0].isupper()


def test_cartao_do_aviso_cabe_o_texto_inteiro(app):
    d = _dialogo(app, kind="error", heading="Não consegui abrir a pasta",
                 message="A pasta pode ter sido movida ou apagada. " * 3,
                 detail="/home/voce/Documentos/Lauda-Transcrições/reuniao-equipe_2026-12-03")
    try:
        d.update_idletasks()
        corpo = d.card.body
        pad = d.card._padding
        assert int(d.card.cget("width")) >= corpo.winfo_reqwidth() + 2 * pad
        assert int(d.card.cget("height")) == corpo.winfo_reqheight() + 2 * pad, "sem sobra embaixo"
    finally:
        d.destroy()


def test_erro_do_aviso_oferece_copiar_detalhes_e_fechar(app):
    caminho = "/home/voce/Documentos/Lauda-Transcrições/reuniao"
    d = _dialogo(app, kind="error", heading="Não consegui abrir a pasta",
                 message="A pasta pode ter sido movida ou apagada.", detail=caminho)
    try:
        assert d.ok_button.cget("text") == "Fechar", "erro fecha com 'Fechar', como no protótipo"
        assert d.copy_button is not None and d.copy_button.cget("text") == "Copiar detalhes"
        assert d.copy_button._radius >= 999
        d.copy_button._command()
        copiado = app.root.clipboard_get()
        assert "Não consegui abrir a pasta" in copiado and caminho in copiado
        assert d.winfo_exists(), "copiar não fecha o aviso"
        assert d.result is None
    finally:
        d.destroy()
    d = _dialogo(app, kind="warning", heading="Falta escolher o arquivo", message="x")
    try:
        assert d.copy_button is None, "só erro tem o que copiar"
    finally:
        d.destroy()


def test_cartao_do_aviso_tem_a_largura_do_prototipo(app):
    from lauda import dialogs

    d = _dialogo(app, message="O processamento ainda está rodando. " * 4)
    try:
        d.update_idletasks()
        assert int(d.card.cget("width")) <= 440, "cartão de no máximo 440 px, como o protótipo"
        assert d.message_label.cget("wraplength") == dialogs.WIDTH
    finally:
        d.destroy()
    d = _dialogo(app, kind="warning", message="Curto.")
    try:
        d.update_idletasks()
        assert int(d.card.cget("width")) == 440, "aviso curto tem a mesma largura (max-width)"
    finally:
        d.destroy()


@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_aviso_flutua_sobre_o_app_escurecido(app, tema):
    from lauda import dialogs
    from lauda.widgets import mix

    app.set_theme(tema)
    d = _dialogo(app)
    try:
        palco = mix(app.theme.canvas, "#000000", 0.45 if app.theme.dark else 0.2)
        assert d.stage.cget("background") == palco, "em volta do cartão: o app escurecido"
        assert d.card._parent_bg == palco
        assert d.stage.find_withtag("shadow"), "cartão com sombra"
        assert dialogs.stage_color(app.theme) == palco
    finally:
        d.destroy()


def test_aviso_escurece_o_app_e_desfaz_ao_fechar(app, monkeypatch):
    from PIL import Image

    from lauda import dialogs

    monkeypatch.setattr(dialogs, "_grab_window", lambda w: Image.new("RGB", (60, 40), "#FFFFFF"))
    d = _dialogo(app, ok="Sim", cancel="Não")
    assert d._dim_app() is True
    veu = d._veil
    assert veu is not None and veu.winfo_exists()
    d._press(False)
    assert not veu.winfo_exists(), "ao fechar, o app volta ao normal"


def test_sem_captura_da_tela_o_aviso_abre_sem_escurecer(app, monkeypatch):
    from lauda import dialogs

    monkeypatch.setattr(dialogs, "_grab_window", lambda w: None)
    d = _dialogo(app)
    try:
        assert d._dim_app() is False
        assert d._veil is None
    finally:
        d._press(True)

# ----------------------------------- Relatório / Transcrição / Legendas 0.20 --
@pytest.mark.parametrize("tema", ["claro", "escuro"])
def test_trabalhos_viram_chips_com_borda(app, tmp_path: Path, tema):
    from lauda.widgets import mix

    _trabalho(app, tmp_path, "primeiro.mp4", "um")
    _trabalho(app, tmp_path, "segundo.mp4", "dois")
    app.set_theme(tema)
    t = app.theme
    pagina = app.page_transcript
    pagina.rebuild()
    ligado = next(b for b in pagina.buttons.values() if b._selected)
    desligado = next(b for b in pagina.buttons.values() if not b._selected)
    assert (desligado._fill, desligado._outline) == (t.surface, t.line)
    assert ligado._fill == mix(t.paper, t.accent, 0.14 if t.dark else 0.12)
    assert ligado._outline == t.accent


def test_busca_filtra_os_trabalhos(app, tmp_path: Path):
    for nome in ("reuniao.mp4", "entrevista.mp4", "aula.mp4"):
        _trabalho(app, tmp_path, nome, nome)
    pagina = app.page_transcript
    pagina.search_var.set("ENTRE")
    assert [b._text for b in pagina.buttons.values()] == ["entrevista.mp4"]
    assert pagina.current.endswith("entrevista.transcript.txt"), "mostra o que sobrou"
    pagina.search_var.set("")
    assert len(pagina.buttons) == 3


def test_cabecalho_do_arquivo_tem_nome_pasta_e_pilulas(app, tmp_path: Path):
    _trabalho(app, tmp_path, "reuniao.mp4", "texto")
    pagina = app.page_transcript
    assert str(pagina.name_label.cget("font")) == str(app.font_file)
    assert str(pagina.path_label.cget("font")) == str(app.font_mono_small)
    textos = [p._text for p in pagina.header_pills]
    trabalho = pagina.entries()[0].job
    assert textos == [textos[0], trabalho.model], "duração e o nome técnico do modelo"
    assert textos[0][0].isdigit()


def test_rodape_com_botoes_em_pilula_e_icone(app):
    for pagina, terceiro in ((app.page_transcript, "Abrir o laudo"),
                             (app.page_report, "Abrir este laudo")):
        assert pagina.button_folder.cget("text") == "Abrir a pasta"
        assert pagina.button_copy.cget("text") == "Copiar o texto"
        assert pagina.button_third.cget("text") == terceiro
        assert [b._icon for b in (pagina.button_folder, pagina.button_copy, pagina.button_third)] \
            == ["folder", "copy", "doc"]
        assert pagina.button_folder._radius >= 999
        assert pagina.button_refresh._icon == "refresh" and pagina.button_refresh._radius >= 999


def test_transcricao_em_fonte_de_leitura(app, tmp_path: Path):
    _trabalho(app, tmp_path, "reuniao.mp4", "linha um\nlinha dois\n\noutro paragrafo\n")
    texto = app.page_transcript.text
    assert str(texto.cget("font")) == str(app.font_read)
    assert texto.cget("wrap") == "word"
    mostrado = texto.get("1.0", "end-1c")
    assert "linha um linha dois" in mostrado, "as quebras do arquivo não picotam o parágrafo"
    app.page_transcript.copy()
    assert app.root.clipboard_get() == "linha um\nlinha dois\n\noutro paragrafo\n", \
        "copiar leva o arquivo como está"


def test_legenda_destaca_numero_e_tempo(app):
    pagina = app.page_subtitles
    srt = "1\n00:00:01,000 --> 00:00:02,500\nOlá a todos.\n\n2\n00:00:03,000 --> 00:00:04,000\nTudo bem?\n"
    pagina._render(srt, ".srt")
    texto = pagina.text
    assert _faixas(texto, "tempo_pilula")[0].strip() == "00:00:01,000 --> 00:00:02,500"
    assert [n.strip() for n in _faixas(texto, "numero_pilula")] == ["1", "2"]
    assert str(texto.tag_cget("tempo_pilula", "font")) == str(app.font_mono_small)
    assert "Olá a todos." in texto.get("1.0", "end")
    assert len(texto.window_names()) == 4, "duas pílulas (com borda) por fala"


def test_relatorio_mostra_quatro_numeros(app, tmp_path: Path):
    _trabalho(app, tmp_path, "reuniao.mp4", "texto")
    pagina = app.page_report
    pagina.refresh()
    rotulos = [r for r, _v in pagina.tile_values()]
    assert rotulos == ["Duração", "Qualidade", "Velocidade", "Confiança"]
    for _rotulo, valor in pagina.tile_values():
        assert valor and (valor[0].isupper() or valor[0].isdigit() or valor == "-")


def test_titulos_do_relatorio_ganham_destaque(app):
    pagina = app.page_report
    pagina._render("LAUDA\n==========\n\n1. IDENTIDADE DO ARQUIVO\n----------\nNome : x\n", ".report.txt")
    faixas = pagina.text.tag_ranges("secao")
    trechos = [pagina.text.get(faixas[i], faixas[i + 1]) for i in range(0, len(faixas), 2)]
    assert "1. Identidade do arquivo" in trechos, "título do cartão, sem caixa alta"
    assert pagina.sections == ["1. IDENTIDADE DO ARQUIVO"], "o nome da seção é o do arquivo"
    assert "Nome : x" not in trechos
    assert "=====" not in pagina.text.get("1.0", "end"), "as réguas do .txt viram o cartão"


def test_busca_mostra_dica_quando_vazia(app):
    pagina = app.page_transcript
    assert pagina.search_hint.cget("text") == "Procurar trabalho..."
    assert pagina.search_hint.winfo_manager(), "vazia: a dica aparece"
    pagina.search_var.set("x")
    assert not pagina.search_hint.winfo_manager(), "com texto: some"
    pagina.search_var.set("")
    assert pagina.search_hint.winfo_manager()


# -------------------------------------------------------- Arquivos 0.20 --
def _historico(tmp_path, n=3):
    from lauda import history

    laudo = tmp_path / "a.report.txt"
    laudo.write_text("l", encoding="utf-8")
    for i in range(n):
        history.record(history.HistoryEntry(
            finished_at=f"2026-12-0{i + 1}T10:00:00", file_name=f"video{i}.mp4",
            report_path=str(laudo), duration=600.0 + i, model="large-v3",
            realtime_factor=5.0, failures=1 if i == 1 else 0, device="cuda",
            coverage=1.0, confidence=-0.2,
        ))
    return laudo


def test_arquivos_vira_tabela_com_o_mais_recente_no_topo(app, tmp_path: Path):
    _historico(tmp_path)
    app._refresh_files_page()
    linhas = app.files_rows
    assert [r.entry.file_name for r in linhas] == ["video2.mp4", "video1.mp4", "video0.mp4"]
    assert linhas[0].cells() == ["03/12 10:00", "video2.mp4", "10:02",
                                 "Máxima", "5,0x", "OK"]
    assert linhas[1].cells()[-1] == "1 aviso"
    assert app.files_selected is linhas[0].entry, "o mais recente já vem selecionado"


def test_arquivos_tem_tres_numeros_no_topo(app, tmp_path: Path):
    _historico(tmp_path)
    app._refresh_files_page()
    assert list(app.files_tiles()) == [
        ("Trabalhos", "3"), ("Velocidade média", "5,0x"), ("Merecem um olhar", "1")]


def test_filtro_com_avisos_e_busca(app, tmp_path: Path):
    _historico(tmp_path)
    app._refresh_files_page()
    app.files_filter_var.set("Com avisos")
    assert [r.entry.file_name for r in app.files_rows] == ["video1.mp4"]
    app.files_filter_var.set("Todos")
    app.files_search_var.set("VIDEO0")
    assert [r.entry.file_name for r in app.files_rows] == ["video0.mp4"]


def test_clicar_seleciona_e_mostra_detalhes(app, tmp_path: Path):
    _historico(tmp_path)
    app._refresh_files_page()
    linha = app.files_rows[2]
    linha.select()
    assert app.files_selected is linha.entry
    assert app.files_detail_name.cget("text") == "video0.mp4"
    pilulas = [p._text for p in app.files_detail_pills]
    assert "large-v3" in pilulas and "GPU (cuda)" in pilulas
    assert "Cobertura 100%" in pilulas
    assert all(p[0].isupper() or p[0].isdigit() or p == "large-v3" for p in pilulas)


def test_abrir_o_laudo_abre_o_selecionado(app, tmp_path: Path, monkeypatch):
    laudo = _historico(tmp_path)
    app._refresh_files_page()
    abertos = []
    monkeypatch.setattr(app, "_reveal", lambda p: abertos.append(p))
    app.files_rows[1].select()
    app.open_history_report()
    assert abertos == [laudo]


def test_historico_vazio_mostra_convite_sem_tabela(app):
    app._refresh_files_page()
    assert app.files_rows == []
    assert "Nenhum trabalho ainda" in app.page_files.message.cget("text")
    assert app.page_files.message.winfo_manager(), "o convite aparece no painel"


def test_linha_selecionada_ganha_veu_e_novo_trabalho_vira_o_selecionado(app, tmp_path: Path):
    from lauda import history
    from lauda.widgets import mix

    _historico(tmp_path)
    app._refresh_files_page()
    app.files_rows[2].select()
    app._refresh_files_page()
    t = app.theme
    veu = mix(t.paper, t.accent, 0.14 if t.dark else 0.10)
    assert [r.fill for r in app.files_rows].count(veu) == 1
    assert app.files_rows[2].fill == veu, "a escolha resiste a um refresh"
    history.record(history.HistoryEntry(finished_at="2026-12-09T10:00:00", file_name="novo.mp4"))
    app._refresh_files_page()
    assert app.files_selected.file_name == "novo.mp4", "trabalho novo vem selecionado"
    assert app.files_rows[0].fill == veu


def test_arquivos_segue_o_prototipo(app, tmp_path: Path):
    """0.20: painel só com pílulas (sem caixa de texto), linha de 45 px com divisória,
    nome em negrito só no selecionado e filtro com opções do tamanho do texto."""
    from lauda.files_page import ROW_HEIGHT

    _historico(tmp_path)
    app._refresh_files_page()
    pagina = app.page_files
    assert not hasattr(pagina, "text"), "o painel de detalhes não tem caixa de texto"
    assert not pagina.message.winfo_manager(), "com selecionado, sem convite"
    assert ROW_HEIGHT == 45
    nomes = [r.name_label.cget("font") for r in app.files_rows]
    assert nomes[0] == str(pagina.font_name_bold) and nomes[1] == str(pagina.font_td)
    assert app.files_rows[0].status_pill.icon == "check", "OK leva o visto"
    assert app.files_rows[1].status_pill.icon is None
    pagina.filter.update_idletasks()
    (a1, _, a2, _), (b1, _, b2, _) = pagina.filter._segments()
    assert (a2 - a1) < (b2 - b1), "Todos é mais estreito que Com avisos"


# ----------------------------------------------------- Configurações 0.20 --
def test_ollama_tem_status_em_pilula(app):
    from lauda.desktop import DEFAULT_OLLAMA_MODEL

    app._on_ollama((None, "Ollama não respondeu."))
    assert app.ollama_pill._text == "Sem Ollama"
    app._on_ollama((["mistral:7b"], "ok"))
    assert app.ollama_pill._text == "Falta o modelo"
    app._on_ollama(([DEFAULT_OLLAMA_MODEL], "ok"))
    assert app.ollama_pill._text == "Pronto"
    assert app.ollama_pill._fg == app.theme.accent
    app._on_pull((0.4, "40%"))
    assert app.ollama_pill._text == "Baixando"


def test_ollama_fica_num_subcartao(app):
    from lauda.widgets import RoundedCard

    assert isinstance(app.ollama_settings_card, RoundedCard)
    assert app.ollama_settings_card._fill == app.theme.surface
    assert app.button_ollama_check.cget("text") == "Verificar de novo"


def test_status_do_ollama_tem_bolinha_na_pilula(app):
    assert app.ollama_pill._dot is True


def test_texto_do_ollama_some_quando_a_pilula_ja_diz_tudo(app):
    """Pronto/verificando: a pílula basta. Sem Ollama, falta ou erro: o texto explica."""
    from lauda.desktop import DEFAULT_OLLAMA_MODEL

    app._on_ollama(([DEFAULT_OLLAMA_MODEL], "ok"))
    assert app.ollama_status.winfo_manager() == ""
    app._on_ollama((None, "Ollama não respondeu."))
    assert app.ollama_status.winfo_manager() == "grid"
    app.check_ollama()
    assert app.ollama_status.winfo_manager() == ""


def test_legendas_salvas_numa_pilula_so(app):
    app.var_srt.set(True)
    app.var_vtt.set(True)
    app._save_prefs()
    pilulas = app.prefs_pill_texts()
    assert ".srt + .vtt" in pilulas
    assert ".srt" not in pilulas and ".vtt" not in pilulas


def test_textos_da_configuracao_sem_caracteres_que_a_fonte_nao_tem(app):
    app._on_ollama((None, "Ollama não respondeu."))
    app._on_pull((0.4, "40%"))
    for texto in (app.ollama_status.cget("text"), app.button_ollama_pull.cget("text")):
        assert not set(texto) & set("–—…"), texto


def test_cartao_com_fit_acompanha_a_altura_do_conteudo(app):
    import tkinter as tk

    from lauda.widgets import RoundedCard

    cartao = RoundedCard(app.root, padding=12, radius=12, fit=True)
    rotulo = tk.Label(cartao.body, text="uma linha")
    rotulo.pack()
    cartao.pack()
    cartao.fit_now()
    assert int(cartao.cget("height")) == rotulo.winfo_reqheight() + 24
    tk.Label(cartao.body, text="outra linha").pack()
    cartao.fit_now()
    assert int(cartao.cget("height")) == 2 * rotulo.winfo_reqheight() + 24
    cartao.destroy()


def test_subcartao_do_ollama_nao_sobra_espaco(app):
    cartao = app.ollama_settings_card
    cartao.fit_now()
    assert int(cartao.cget("height")) == cartao.body.winfo_reqheight() + 2 * cartao._padding


# ------------------------------------------------------- Desempenho 0.20 --
def test_jeitos_de_trabalhar_viram_cartoes_de_opcao(app):
    cartoes = app.preset_buttons
    assert [c.title for c in cartoes.values()] == ["Leve", "Equilibrado", "Rápido", "Máximo"]
    for cartao in cartoes.values():
        assert cartao.tagline[0].isupper() and not set(cartao.tagline) & set("–—…")
    cartoes["rapido"].invoke()
    assert cartoes["rapido"].selected


def test_resumo_do_desempenho_em_tres_blocos_com_barra(app):
    _maquina(app, cuda=True, nucleos=16)
    app.apply_preset("rapido")
    blocos = app.perf_tile_values()
    assert [b[0] for b in blocos] == ["Processador", "Memória deste trabalho", "Placa de vídeo"]
    assert blocos[0][1] == f"{app.limits.cpu_threads(16)} de 16"
    assert blocos[2][1] == "RTX 3050"
    assert all(0.0 <= b[2] <= 1.0 for b in blocos)
    assert blocos[0][2] > 0


def test_desempenho_abas_do_tamanho_do_texto(app):
    """Protótipo 0.20 (t5): cada aba do seletor tem a largura do próprio rótulo."""
    larguras = [x2 - x1 for x1, _y1, x2, _y2 in app.perf_segments._segments()]
    assert larguras[2] > larguras[0], "Diagnóstico é mais largo que Resumo"
    assert int(app.perf_segments.cget("width")) == round(app.perf_segments.natural_width())


def test_desempenho_texto_do_prototipo(app):
    from tkinter import ttk

    from lauda.desktop import PRESET_TAGLINES

    assert PRESET_TAGLINES["equilibrado"] == "Metade da máquina."
    textos = [w.cget("text") for w in app.perf_pages[0].winfo_children()
              if isinstance(w, ttk.Label)]
    assert "Como o Lauda vai usar este computador" in textos


def test_desempenho_frase_do_preset_so_no_ajuste_manual(app):
    """Com um jeito aceso, o cartão já explica; a frase só aparece no ajuste manual."""
    app.apply_preset("rapido")
    app.root.update_idletasks()
    assert not app.preset_blurb.winfo_ismapped() and app.preset_blurb.winfo_manager() == ""
    app._on_slider("cpu_percent", "35")
    assert app.preset_blurb.winfo_manager() == "grid"


def test_desempenho_blocos_com_barra_de_8px(app):
    import tkinter.font as tkfont

    for _bloco, _titulo, valor, barra in app.perf_tiles:
        assert int(barra.cget("height")) == 8
        assert abs(tkfont.Font(font=valor.cget("font")).metrics("linespace")
                   - tkfont.Font(family=app.font_body.cget("family"), size=-18,
                                 weight="bold").metrics("linespace")) <= 2


def test_janela_da_maquina_pilulas_de_22px(app):
    app.machine = _check("ruim")
    janela = app.show_machine_dialog()
    assert all(int(p.cget("height")) == 22 for p in janela.level_pills)
    janela.destroy()
    app._machine_dialog = None


def test_sem_placa_o_bloco_diz_isso(app):
    _maquina(app, cuda=False)
    assert app.perf_tile_values()[2][1] == "Sem placa"
    assert app.perf_tile_values()[2][2] == 0.0


def test_janela_da_maquina_no_padrao_dos_avisos(app):
    from lauda.widgets import IconBadge

    app.machine = _check("ruim")
    janela = app.show_machine_dialog()
    assert isinstance(janela.badge, IconBadge)
    assert janela.badge_color == app.theme.danger
    assert [p._text for p in janela.level_pills] == ["Apertada", "Ruim", "Boa"]
    assert "3 itens conferidos agora." in janela.subtitle.cget("text")
    botao = _botao_por_texto(janela, "Entendi")
    assert botao._radius >= 999
    janela.destroy()
    app._machine_dialog = None


# ------------------------------------------------------------- Ajuda 0.20 --
def test_ajuda_mostra_o_que_voce_recebe_com_extensao_em_pilula(app):
    ajuda = app.page_help
    assert [p._text for p in ajuda.output_pills] == [
        ".report.txt", ".transcript.txt", ".data.json", ".srt", ".vtt"]
    assert all(str(p._font) == str(app.font_mono_small) for p in ajuda.output_pills)


def test_ajuda_bom_saber_com_ponto_colorido(app):
    ajuda = app.page_help
    cores = [d.color for d in ajuda.tip_dots]
    assert len(cores) == 4
    assert app.theme.accent_warm in cores and app.theme.accent in cores
    app.set_theme("escuro")
    assert app.theme.accent in [d.color for d in ajuda.tip_dots], "repinta com o tema"


def test_ajuda_selo_do_passo_quadrado_e_so_a_primeira_dica_com_borda_tingida(app):
    from lauda.widgets import mix
    ajuda, t = app.page_help, app.theme
    assert all(c.badge._radius == 8 for c in ajuda.steps), "selo .num: cantos 8, não círculo"
    assert all(int(c.icon_canvas.cget("width")) == 16 for c in ajuda.steps), "ícone de 15 px"
    bordas = [caixa._outline for caixa, _p, _r, _k in ajuda._tips]
    assert bordas[0] == mix(t.line, t.accent, 0.5)
    assert bordas[1:] == [t.line] * (len(bordas) - 1)
    assert all(p._fill == t.surface for p in ajuda.output_pills), "pílula na cor da linha"


def test_textos_da_ajuda_maiusculos_e_sem_caracteres_ausentes(app):
    for texto in app.page_help.all_texts():
        assert texto[0].isupper() or texto[0].isdigit(), texto
        assert not set(texto) & set("–—…"), texto


# ---------------------------------------------------------- Registro 0.20 --
def _faixas(texto, tag):
    r = texto.tag_ranges(tag)
    return [texto.get(r[i], r[i + 1]) for i in range(0, len(r), 2)]


def test_linha_do_registro_tem_hora_discreta_e_nivel_em_pilula(app):
    import logging

    logging.getLogger("lauda.teste").warning("trecho sem fala")
    _drenar(app)
    linha = app._log_lines[-1]
    assert linha.split("  ")[1] == "Aviso" and linha.endswith("trecho sem fala")
    texto = app.text_log
    assert [s.strip() for s in _faixas(texto, "nivel_aviso")] == ["Aviso"]
    assert _faixas(texto, "hora")[-1].count(":") == 2
    # A pílula (com contorno) é uma imagem só por linha; o nome do nível fica
    # numa tag escondida, para busca.
    assert texto.image_names(), "a pílula arredondada do nível"
    assert texto.tag_cget("nivel", "elide") in (True, 1, "1")


def test_filtro_do_registro(app):
    import logging

    app._log_lines.clear()
    registro = logging.getLogger("lauda.teste")
    registro.info("so info")
    registro.warning("um aviso")
    registro.error("um erro")
    _drenar(app)
    texto = app.text_log
    app.log_filter_var.set("Avisos")
    visivel = texto.get("1.0", "end")
    assert "um aviso" in visivel and "so info" not in visivel and "um erro" not in visivel
    app.log_filter_var.set("Erros")
    assert "um erro" in texto.get("1.0", "end") and "um aviso" not in texto.get("1.0", "end")
    app.log_filter_var.set("Tudo")
    assert "so info" in texto.get("1.0", "end")


def test_registro_vazio_mostra_selo_e_frase(app):
    app._log_lines.clear()
    app.log_view.render()
    assert app.log_view.empty_title.cget("text") == "Nada rodando agora"
    assert app.log_view.empty.winfo_manager() == "place"
    app._append_log("10:00:00  Info  começou")
    assert app.log_view.empty.winfo_manager() == ""


def test_registro_mostra_a_etapa_atual_em_pilula(app):
    from lauda.desktop import STAGE_LABELS, Progress

    app._on_progress(Progress(stage="asr", fraction=0.42, message=""))
    pilula = app.log_view.stage_pill
    assert pilula._text == f"{STAGE_LABELS['asr']} 42%"
    assert pilula.winfo_manager() == "pack"
    app._set_state("Pronto", app.theme.ink_soft)
    assert pilula.winfo_manager() == ""


def test_botoes_do_registro_em_pilula_com_icone(app):
    assert app.button_log_copy._icon == "copy" and app.button_log_copy._radius >= 999
    assert app.button_log_folder._icon == "folder"


def test_pilula_do_nivel_e_uma_imagem_com_contorno(app):
    """Protótipo 0.20: pílula de 20 px com contorno (meio caminho entre a linha
    e a cor do nível). A tag não desenha borda; por isso a pílula inteira é uma
    imagem só, reaproveitada em todas as linhas do mesmo nível."""
    import logging

    from lauda.widgets import mix

    app._log_lines.clear()
    logging.getLogger("lauda.teste").warning("x")
    _drenar(app)
    texto = app.text_log
    nomes = texto.image_names()
    assert len(nomes) == 1, "uma imagem por linha (a pílula inteira)"
    imagem = texto.image_cget(nomes[0], "image")
    assert int(app.root.tk.call("image", "height", imagem)) == 20
    t = app.theme
    borda = mix(t.line, t.accent_warm, 0.5)
    meio = app.log_view.PILL_X + app.log_view.PILL_W // 2
    r, g, b = (int(v) for v in app.root.tk.splitlist(app.root.tk.call(imagem, "get", meio, 0)))
    esperado = tuple(int(borda[i:i + 2], 16) for i in (1, 3, 5))
    assert max(abs(a - e) for a, e in zip((r, g, b), esperado, strict=True)) <= 12


def test_linhas_do_registro_tem_28_px_de_altura(app):
    import logging

    app._log_lines.clear()
    app.log_view.render()
    registro = logging.getLogger("lauda.teste")
    registro.info("um")
    registro.info("dois")
    _drenar(app)
    texto = app.text_log
    linha = max(20, app.font_mono_small.metrics("linespace"))   # a pílula manda
    passo = int(texto.cget("spacing1")) + linha + int(texto.cget("spacing3"))
    assert passo == 30, "28 px de linha + 2 px entre elas, como no protótipo"
    assert "gap" not in texto.get("1.0", "end"), "sem linha fina de respiro"


def test_registro_vazio_esconde_filtro_e_caixa(app):
    """Vazio de verdade: só selo, frase e botões. Com linhas, filtro e caixa voltam."""
    app._log_lines.clear()
    app.log_view.render()
    assert app.log_view.filter.winfo_manager() == ""
    app._append_log("10:00:00  Info  começou")
    assert app.log_view.filter.winfo_manager() == "pack"
    assert app.log_view.box._outline == app.theme.line


def test_etapa_do_registro_tem_ponto(app):
    from lauda.desktop import Progress

    app._on_progress(Progress(stage="asr", fraction=0.42, message=""))
    assert app.log_view.stage_pill._dot is True


# ------------------------------------- Transcrição com falante e horário --
def _transcricao_com_dados(app, tmp_path, falantes=True):
    from tests_helpers import make_result

    from lauda.serialize import write_json
    from lauda.types import SegmentInfo

    caminho = _trabalho(app, tmp_path, "reuniao.mp4", "texto corrido do arquivo")
    resultado = make_result("x")
    quem = ["SPEAKER_00", "SPEAKER_00", "SPEAKER_01", None] if falantes else [None] * 4
    resultado.segments = [
        SegmentInfo(id=0, start=10.0, end=12.0, text="Bom dia a todos.", speaker=quem[0]),
        SegmentInfo(id=1, start=12.5, end=14.0, text="Vamos começar.", speaker=quem[1]),
        SegmentInfo(id=2, start=24.0, end=26.0, text="Perfeito.", speaker=quem[2]),
        SegmentInfo(id=3, start=80.0, end=82.0, text="Fim.", speaker=quem[3]),
    ]
    write_json(caminho.with_name("reuniao.data.json"), resultado)
    app.page_transcript.rebuild()
    return caminho


def test_transcricao_mostra_falante_e_horario(app, tmp_path: Path):
    _transcricao_com_dados(app, tmp_path)
    texto = app.page_transcript.text
    assert _faixas(texto, "falante_0") == ["Falante 1"]
    assert _faixas(texto, "falante_1") == ["Falante 2"]
    horas = [h.strip() for h in _faixas(texto, "tempo_pilula")]
    assert horas[:2] == ["00:00:10", "00:00:24"]
    assert "Bom dia a todos. Vamos começar." in texto.get("1.0", "end")
    assert len(texto.window_names()) >= 2, "o horário é uma pílula com borda"


def test_transcricao_sem_falante_mostra_so_o_horario(app, tmp_path: Path):
    _transcricao_com_dados(app, tmp_path, falantes=False)
    texto = app.page_transcript.text
    assert not _faixas(texto, "falante_0")
    assert _faixas(texto, "tempo_pilula")[0].strip() == "00:00:10"
    assert "01:20" in texto.get("1.0", "end"), "pausa longa abre um bloco novo"


def test_transcricao_sem_dados_continua_em_paragrafos(app, tmp_path: Path):
    _trabalho(app, tmp_path, "solto.mp4", "linha um\nlinha dois\n")
    assert "linha um linha dois" in app.page_transcript.text.get("1.0", "end")


def test_copiar_transcricao_com_dados_leva_o_arquivo(app, tmp_path: Path):
    _transcricao_com_dados(app, tmp_path)
    app.page_transcript.copy()
    assert app.root.clipboard_get() == "texto corrido do arquivo"


# ------------------------------------------- Relatório com seções que fecham --
LAUDO_TESTE = (
    "LAUDA LOCAL  RELATÓRIO DE MÍDIA\n==========\n\nArquivo : x.mp4\n\n"
    "1. IDENTIDADE DO ARQUIVO\n----------\nNome : x.mp4\n\n"
    "2. METADADOS TÉCNICOS\n----------\nContainer : mp4\n\n"
    "3. QUALIDADE DO ÁUDIO\n----------\nRuído : baixo\n"
)


def _escondido(texto, trecho):
    indice = texto.search(trecho, "1.0", elide=True)  # o search pula texto escondido
    return any(texto.tag_cget(t, "elide") in (1, "1", True) for t in texto.tag_names(indice))


def test_secoes_do_laudo_abrem_e_fecham(app):
    pagina = app.page_report
    pagina._render(LAUDO_TESTE, ".report.txt")
    texto = pagina.text
    assert pagina.sections == ["1. IDENTIDADE DO ARQUIVO", "2. METADADOS TÉCNICOS",
                               "3. QUALIDADE DO ÁUDIO"]
    assert not _escondido(texto, "Nome\tx.mp4"), "a primeira vem aberta"
    assert _escondido(texto, "Container\tmp4")
    assert "Arquivo" not in texto.get("1.0", "end"), \
        "o topo do laudo repete o cabeçalho e a seção 1: fica só no arquivo"
    pagina.toggle_section(1)
    assert not _escondido(texto, "Container\tmp4")
    pagina.toggle_section(0)
    assert _escondido(texto, "Nome\tx.mp4")
    assert len(texto.image_names()) >= 6, "tampa de cima e de baixo em cada cartão"


def test_secao_fechada_diz_abrir_a_direita(app):
    pagina = app.page_report
    pagina._render(LAUDO_TESTE, ".report.txt")
    texto = pagina.text
    assert not _escondido(texto, "1. Identidade do arquivo")
    abrir = [texto.tag_cget(f"abrir_{k}", "elide") in (1, "1", True) for k in range(3)]
    assert abrir == [True, False, False], "a aberta não diz Abrir; as fechadas dizem"
    pagina.toggle_section(1)
    assert texto.tag_cget("abrir_1", "elide") in (1, "1", True)


def test_cabecalho_conta_os_falantes_e_destaca_o_modelo(app, tmp_path: Path):
    _transcricao_com_dados(app, tmp_path)
    pagina = app.page_transcript
    textos = [p._text for p in pagina.header_pills]
    trabalho = pagina.entries()[0].job
    assert textos[1:] == ["2 falantes", trabalho.model]
    assert pagina.header_pills[-1]._fg == app.theme.accent, "o modelo vai em acento"
    assert pagina.header_pills[0]._fg == app.theme.ink_soft


def test_o_texto_nao_empurra_o_rodape_para_fora(app, tmp_path: Path):
    """O tk.Text pede 24 linhas por padrão: numa janela de 800 px o rodapé sumia."""
    _transcricao_com_dados(app, tmp_path)
    for pagina in app.file_pages:
        pagina.rebuild()
        app.root.update_idletasks()
        assert pagina.card.body.winfo_reqheight() < 560, pagina.spec.title


def test_clicar_no_titulo_abre_a_secao(app):
    pagina = app.page_report
    pagina._render(LAUDO_TESTE, ".report.txt")
    ligacoes = pagina.text.tk.call(pagina.text._w, "tag", "bind", "secao_2")
    assert "<Button-1>" in str(ligacoes)
    pagina.toggle_section(2)
    assert not _escondido(pagina.text, "Ruído\tbaixo")


def test_copiar_o_laudo_leva_tudo_mesmo_fechado(app, tmp_path: Path):
    caminho = _trabalho(app, tmp_path, "reuniao.mp4", "t")
    laudo = caminho.with_name("reuniao.report.txt")
    laudo.write_text(LAUDO_TESTE, encoding="utf-8")
    app.page_report.refresh()
    app.page_report.copy()
    assert "Ruído : baixo" in app.root.clipboard_get()


def test_trabalho_so_com_vtt_mostra_o_vtt(app, tmp_path: Path):
    _saida(app, "palestra", ".vtt", "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\noi\n")
    pagina = app.page_subtitles
    pagina.rebuild()
    assert pagina.current.endswith("palestra.vtt")
    assert pagina.format_var.get() == ".vtt"
    pagina.format_var.set(".srt")
    assert pagina.current.endswith("palestra.vtt"), "sem .srt, continua no que existe"
    assert pagina.format_var.get() == ".vtt"


def test_legenda_troca_speaker_por_falante_colorido(app):
    pagina = app.page_subtitles
    srt = ("1\n00:00:01,000 --> 00:00:02,000\n[SPEAKER_03] Oi.\n\n"
           "2\n00:00:03,000 --> 00:00:04,000\n[SPEAKER_01] Tudo?\n\n"
           "3\n00:00:05,000 --> 00:00:06,000\n[SPEAKER_03] Sim.\n")
    pagina._render(srt, ".srt")
    texto = pagina.text
    assert "SPEAKER" not in texto.get("1.0", "end")
    assert [f.strip() for f in _faixas(texto, "falante_0")] == ["Falante 1", "Falante 1"]
    assert [f.strip() for f in _faixas(texto, "falante_1")] == ["Falante 2"]


def test_ollama_mostra_o_modelo_em_pilula_mono(app):
    from lauda.desktop import DEFAULT_OLLAMA_MODEL

    app._on_ollama(([DEFAULT_OLLAMA_MODEL], "ok"))
    pilula = app.ollama_settings_model_pill
    assert pilula._text == DEFAULT_OLLAMA_MODEL
    assert str(pilula._font) == str(app.font_mono_small)
    assert pilula.winfo_manager() == "pack"
    app._on_ollama((None, "fora do ar"))
    assert pilula.winfo_manager() == ""


def test_mostrar_de_novo_o_mesmo_arquivo_nao_redesenha(app, monkeypatch):
    _saida(app, "aula", ".report.txt", LAUDO_TESTE)
    pagina = app.page_report
    pagina.rebuild()
    desenhos = []
    original = pagina._render
    monkeypatch.setattr(pagina, "_render", lambda *a, **k: desenhos.append(1) or original(*a, **k))

    pagina.rebuild()
    assert desenhos == [], "mesmo arquivo, mesmo conteúdo, mesmo tema: nada a redesenhar"
    app.set_theme("claro" if app.theme.dark else "escuro")
    assert desenhos, "trocou o tema: redesenha"


def test_chip_que_deixa_de_ser_escolhido_perde_o_icone(app):
    _saida(app, "aula", ".transcript.txt", "Primeira.\n")
    _saida(app, "reuniao", ".transcript.txt", "Segunda.\n")
    pagina = app.page_transcript
    pagina.rebuild()
    primeiro, segundo = list(pagina.buttons)
    pagina.show(primeiro)
    pagina.show(segundo)
    app.root.update_idletasks()
    antigo = pagina.buttons[primeiro]
    antigo.redraw()
    assert not antigo.find_withtag("icon"), "o ícone do chip antigo fica por baixo do nome"
    assert pagina.buttons[segundo].find_withtag("icon")


def test_zona_de_soltar_reaproveita_o_desenho_ao_passar_o_mouse(app, monkeypatch):
    """Entrar e sair com o mouse alterna dois desenhos: do segundo em diante, sem custo."""
    from lauda import widgets

    _com_tamanho(app.drop, 900, 320, monkeypatch)
    app.drop._enter(None)
    app.drop._leave(None)
    antes = widgets._drop_zone_image.cache_info().misses
    for _ in range(3):
        app.drop._enter(None)
        app.drop._leave(None)
    assert widgets._drop_zone_image.cache_info().misses == antes


def test_zona_de_soltar_redesenha_uma_vez_por_rajada_de_redimensionamento(app, monkeypatch):
    """Vários <Configure> seguidos (abrir, maximizar) viram um desenho só, no tamanho final."""
    desenhos = []
    monkeypatch.setattr(app.drop, "redraw", lambda: desenhos.append(1))
    monkeypatch.setattr(app.drop, "winfo_ismapped", lambda: True)
    for _ in range(5):
        app.drop._on_resize(None)
    assert desenhos == []
    app.root.update_idletasks()
    assert desenhos == [1]


def test_zona_de_soltar_fora_da_tela_so_desenha_quando_aparece(app, monkeypatch):
    """Abrir o app e trocar de tema não pagam o desenho de uma zona que ninguém vê."""
    desenhos = []
    monkeypatch.setattr(app.drop, "redraw", lambda: desenhos.append(1))
    app.set_theme("claro")
    app.set_theme("escuro")
    app.root.update_idletasks()
    assert desenhos == [], "escondida: nada de desenho"
    monkeypatch.setattr(app.drop, "winfo_ismapped", lambda: True)
    app.drop.event_generate("<Map>")
    app.root.update_idletasks()
    assert desenhos == [1], "ao aparecer, um desenho só, já no tema certo"


def test_avaliar_a_maquina_le_a_pasta_na_thread_da_interface(app, monkeypatch):
    """Variável do Tk lida de outra thread trava esperando a interface (ou quebra)."""
    import threading

    from lauda import desktop

    lidas = []
    original = app.folder_var.get

    def get():
        lidas.append(threading.current_thread() is threading.main_thread())
        return original()

    monkeypatch.setattr(app.folder_var, "get", get)
    feito = threading.Event()
    monkeypatch.setattr(desktop, "assess_machine", lambda **_k: feito.set())
    app.check_machine()
    assert feito.wait(5)
    assert lidas and all(lidas)


def test_trocar_o_tema_repinta_os_chips_sem_recria_los(app):
    """Recriar os chips relia a pasta e refazia tudo: só as cores mudam."""
    from lauda.widgets import mix

    _saida(app, "aula", ".transcript.txt", "Primeira.\n")
    _saida(app, "reuniao", ".transcript.txt", "Segunda.\n")
    pagina = app.page_transcript
    pagina.rebuild()
    antes = dict(pagina.buttons)
    atual = pagina.current
    app.set_theme("claro" if app.theme.dark else "escuro")
    assert pagina.buttons == antes
    assert all(b.winfo_exists() for b in pagina.buttons.values())
    assert pagina.current == atual
    t = app.theme
    for botao in pagina.buttons.values():
        assert botao._fill_off == t.surface
        assert botao._fill_on == mix(t.paper, t.accent, 0.14 if t.dark else 0.12)
        assert botao._parent_bg == t.paper


def test_recolorir_um_icone_nao_le_o_png_de_novo(app, monkeypatch):
    """Na troca de tema cada ícone muda só de cor: a forma reduzida é a mesma."""
    from lauda import widgets

    caminho = str(widgets.ICON_DIR / "folder.png")
    widgets.tinted_icon.cache_clear()
    widgets._icon_mask.cache_clear()
    abertos = []
    original = widgets.Image.open
    monkeypatch.setattr(widgets.Image, "open", lambda *a, **k: (abertos.append(1), original(*a, **k))[1])
    assert widgets.tinted_icon(caminho, 20, "#101010", master=app.root) is not None
    assert widgets.tinted_icon(caminho, 20, "#F0F0F0", master=app.root) is not None
    assert abertos == [1]


def test_superficie_nao_refaz_o_mesmo_desenho(app, monkeypatch):
    """Vários <Configure> no mesmo tamanho (montar a janela) não recriam a imagem."""
    from lauda import widgets

    cartao = widgets.RoundedCard(app.root, fill="#FFFFFF", outline="#D0D5DD",
                                 parent_bg="#F0F0F0")
    _com_tamanho(cartao, 300, 120, monkeypatch)
    cartao.redraw()
    criadas = []
    original = widgets.ImageTk.PhotoImage
    monkeypatch.setattr(widgets.ImageTk, "PhotoImage",
                        lambda *a, **k: (criadas.append(1), original(*a, **k))[1])
    cartao.redraw()
    cartao.redraw()
    assert criadas == []
    assert cartao.find_withtag("surface")
    cartao.set_surface(fill="#000000")
    assert criadas == [1], "cor nova: desenha de novo"
    cartao.destroy()


def test_cartao_que_segue_o_conteudo_nao_forca_o_layout_a_cada_configure(app, monkeypatch):
    """O <Configure> do corpo já traz a geometria pronta: forçar o layout ali encadeava tudo."""
    from lauda import widgets

    cartao = widgets.RoundedCard(app.root, fit=True)
    chamadas = []
    monkeypatch.setattr(cartao, "update_idletasks", lambda: chamadas.append(1))
    cartao._follow_body(None)
    assert chamadas == []
    cartao.destroy()
