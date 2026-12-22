"""Histórico de trabalhos: gravação, leitura tolerante e apresentação."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from tests_helpers import make_result

from lauda import history
from lauda.types import CoverageInfo, SegmentInfo, SummaryInfo


def _resultado(**kwargs):
    resultado = make_result()
    for chave, valor in kwargs.items():
        setattr(resultado, chave, valor)
    return resultado


def test_historico_vazio_quando_nao_ha_arquivo():
    assert history.load() == []


def test_grava_e_le_de_volta():
    entrada = history.entry_from_result(_resultado(), "C:/saida")
    history.record(entrada)

    lidas = history.load()
    assert len(lidas) == 1
    assert lidas[0].file_name == "entrada.wav"
    assert lidas[0].model == "small"
    assert lidas[0].status == "ok"
    assert lidas[0].output_dir == "C:/saida"


def test_extrai_cobertura_avisos_e_resumo():
    resultado = _resultado(
        coverage=CoverageInfo(analyzed=True, ratio=0.92, gaps=[(1.0, 5.0)], gap_seconds=4.0),
        summary=SummaryInfo(available=True, model="qwen3:14b"),
        partial_failures=["diarização: sem modelo"],
    )
    entrada = history.entry_from_result(resultado)

    assert entrada.coverage == 0.92
    assert entrada.gaps == 1
    assert entrada.gap_seconds == 4.0
    assert entrada.failures == 1
    assert entrada.summarized is True


def test_confianca_e_media_dos_segmentos():
    resultado = _resultado(
        segments=[
            SegmentInfo(id=0, start=0.0, end=1.0, text="a", avg_logprob=-0.20),
            SegmentInfo(id=1, start=1.0, end=2.0, text="b", avg_logprob=-0.40),
        ]
    )
    assert history.entry_from_result(resultado).confidence == pytest.approx(-0.30)


def test_confianca_desconhecida_quando_o_motor_nao_informa():
    assert history.mean_confidence([SegmentInfo(id=0, start=0, end=1, text="a")]) is None
    assert "desconhec" in history.confidence_label(None)


def test_rotulo_de_confianca_por_faixa():
    assert history.confidence_label(-0.10).startswith("alta")
    assert history.confidence_label(-0.50).startswith("média")
    assert history.confidence_label(-0.90).startswith("baixa")


def test_erro_tambem_vira_linha():
    history.record(history.entry_from_failure("C:/videos/reuniao.mp4", "ffmpeg sumiu\nlinha 2"))
    entrada = history.load()[0]

    assert entrada.status == "erro"
    assert entrada.file_name == "reuniao.mp4"
    assert entrada.detail == "ffmpeg sumiu"      # só a primeira linha


def test_limite_de_entradas():
    for indice in range(history.MAX_ENTRIES + 5):
        history.record(history.HistoryEntry(file_name=f"{indice}.wav"))

    entradas = history.load()
    assert len(entradas) == history.MAX_ENTRIES
    assert entradas[-1].file_name == f"{history.MAX_ENTRIES + 4}.wav"  # o mais novo ficou


def test_arquivo_corrompido_nao_parece_historico_vazio():
    history.HISTORY_PATH.parent.mkdir(parents=True, exist_ok=True)
    history.HISTORY_PATH.write_text("{isso não é json", encoding="utf-8")
    with pytest.raises(OSError, match="corrompido"):
        history.load()


def test_campo_desconhecido_de_versao_mais_nova_e_ignorado():
    history.HISTORY_PATH.parent.mkdir(parents=True, exist_ok=True)
    history.HISTORY_PATH.write_text(
        json.dumps([{"file_name": "a.wav", "campo_do_futuro": 1}]), encoding="utf-8"
    )
    entradas = history.load()
    assert len(entradas) == 1
    assert entradas[0].file_name == "a.wav"


def test_limpar_apaga_tudo():
    history.record(history.HistoryEntry(file_name="a.wav"))
    history.clear()
    assert history.load() == []
    history.clear()  # apagar duas vezes não pode explodir


def test_tabela_vazia_convida_a_processar():
    texto = history.format_history([])
    assert "Nenhum trabalho ainda" in texto


def test_tabela_tem_cabecalho_e_a_linha_do_trabalho():
    history.record(history.entry_from_result(_resultado(), "C:/saida"))
    texto = history.format_history(history.load())

    assert "ARQUIVO" in texto and "COBERT" in texto and "CONFIANÇA" in texto
    assert "entrada.wav" in texto
    assert "small" in texto


def test_tabela_destaca_cobertura_baixa_e_erro():
    baixa = history.entry_from_result(
        _resultado(coverage=CoverageInfo(analyzed=True, ratio=0.70, gap_seconds=30.0))
    )
    falha = history.entry_from_failure("ruim.mp4", "arquivo sem trilha de áudio")
    texto = history.format_history([baixa, falha])

    assert "O QUE MERECE UM OLHAR" in texto
    assert "70.0%" in texto
    assert "arquivo sem trilha de áudio" in texto


def test_nome_comprido_e_cortado_pelo_meio():
    nome = "reuniao_do_conselho_administrativo_2026_parte_final.mp4"
    cortado = history._cut(nome, 30)
    assert len(cortado) == 30
    assert cortado.endswith(".mp4")      # a extensão sobrevive
    assert cortado.startswith("reuniao")


def test_totais_resumem_o_conjunto():
    entradas = [
        history.HistoryEntry(status="ok", coverage=1.0, realtime_factor=2.0),
        history.HistoryEntry(status="ok", coverage=0.9, realtime_factor=4.0),
        history.HistoryEntry(status="erro"),
    ]
    resumo = history._totals(entradas)
    assert "3 trabalho(s)" in resumo
    assert "1 com erro" in resumo
    assert "95.0%" in resumo
    assert "3.0x" in resumo


# --- guia de UX/UI: tabela legível -----------------------------------------

def test_corte_usa_reticencias_ascii():
    cortado = history._cut("reuniao_do_conselho_administrativo_2026_parte_final.mp4", 30)
    assert "..." in cortado and "…" not in cortado
    assert len(cortado) == 30


def test_tabela_separa_colunas_com_barra():
    history.record(history.entry_from_result(_resultado(), "C:/saida"))
    texto = history.format_history(history.load())
    assert "ARQUIVO / ASSUNTO" in texto
    assert " | " in texto
    assert "-+-" in texto


def test_tabela_mostra_o_assunto_quando_ha_pasta_do_trabalho():
    resultado = _resultado()
    resultado.outputs["zip"] = "/x/Lauda-Transcrições/reuniao-de-obra_25-11-2026/r.zip"
    entrada = history.entry_from_result(resultado, "C:/saida")
    assert entrada.subject == "reuniao de obra"
    assert "reuniao de obra" in history.format_history([entrada])


# ------------------------------------------------- situação (tela Arquivos) --
def test_situacao_de_cada_trabalho(tmp_path):
    from lauda.history import HistoryEntry, situation

    laudo = tmp_path / "x.report.txt"
    laudo.write_text("l", encoding="utf-8")
    ok = HistoryEntry(report_path=str(laudo), coverage=1.0)
    assert situation(ok) == ("OK", "ok")
    assert situation(HistoryEntry(status="erro", detail="x")) == ("Erro", "erro")
    assert situation(HistoryEntry(report_path=str(tmp_path / "sumiu.txt"))) == ("Laudo sumiu", "erro")
    dois = HistoryEntry(report_path=str(laudo), failures=1, coverage=0.5)
    assert situation(dois) == ("2 avisos", "aviso")
    um = HistoryEntry(report_path=str(laudo), failures=1)
    assert situation(um) == ("1 aviso", "aviso")


def test_numeros_do_topo_do_historico(tmp_path):
    from lauda.history import HistoryEntry, summary_numbers

    laudo = tmp_path / "x.report.txt"
    laudo.write_text("l", encoding="utf-8")
    entradas = [
        HistoryEntry(report_path=str(laudo), realtime_factor=6.0),
        HistoryEntry(report_path=str(laudo), realtime_factor=10.0, failures=2),
        HistoryEntry(status="erro"),
    ]
    assert summary_numbers(entradas) == ("3", "8,0x", "2")
    assert summary_numbers([]) == ("0", "-", "0")


# ------------------------------------------------ GI-17: retenção e export --
def test_retencao_configuravel_em_ui_json_e_sem_limite(tmp_path: Path):
    from lauda import theme

    assert history.retention_limit() == history.MAX_ENTRIES

    with pytest.raises(ValueError):
        history.set_retention_limit(-1)
    with pytest.raises(ValueError):
        history.set_retention_limit(True)  # type: ignore[arg-type]

    history.set_retention_limit(3)
    assert theme.load_value("history_max_entries") == 3
    for idx in range(5):
        history.record(history.HistoryEntry(file_name=f"{idx}.wav", finished_at=f"2026-12-17T10:0{idx}:00"))

    assert [e.file_name for e in history.load()] == ["2.wav", "3.wav", "4.wav"]

    # Reduzir o limite com apply_now=True corta só o histórico, preservando arquivos citados.
    laudo = tmp_path / "laudo.txt"
    laudo.write_text("conteudo preservado", encoding="utf-8")
    history.save([
        history.HistoryEntry(file_name="antigo.wav", report_path=str(laudo), finished_at="2026-12-17T09:00:00"),
        history.HistoryEntry(file_name="medio.wav", finished_at="2026-12-17T09:05:00"),
        history.HistoryEntry(file_name="novo.wav", finished_at="2026-12-17T09:10:00"),
    ])
    limite, removidos = history.set_retention_limit(2, apply_now=True)
    assert (limite, removidos) == (2, 1)
    assert [e.file_name for e in history.load()] == ["medio.wav", "novo.wav"]
    assert laudo.read_text(encoding="utf-8") == "conteudo preservado"

    # 0 = sem limite
    history.set_retention_limit(0)
    for idx in range(history.MAX_ENTRIES + 5):
        history.record(history.HistoryEntry(file_name=f"sem-limite-{idx}.wav"))
    assert len(history.load()) == history.MAX_ENTRIES + 7


def test_exportar_e_importar_preservam_campos_e_mesclam(tmp_path: Path):
    laudo = tmp_path / "out" / "r.report.txt"
    laudo.parent.mkdir(parents=True)
    laudo.write_text("ok", encoding="utf-8")

    e1 = history.HistoryEntry(
        finished_at="2026-12-17T10:00:00",
        file_name="reuniao1.mp4",
        subject="reuniao um",
        input_path="C:/midia/reuniao1.mp4",
        output_dir=str(laudo.parent),
        report_path=str(laudo),
        transcript_path=str(tmp_path / "out" / "r.transcript.txt"),
        status="ok",
        duration=123.4,
        model="small",
        device="cpu",
        realtime_factor=2.5,
        coverage=0.98,
        gaps=1,
        gap_seconds=1.5,
        failures=0,
        summarized=True,
        confidence=-0.22,
    )
    e2 = history.HistoryEntry(
        finished_at="2026-12-17T11:00:00",
        file_name="falha.wav",
        input_path="C:/midia/falha.wav",
        status="erro",
        detail="sem trilha",
    )
    history.save([e1, e2])

    destino = tmp_path / "export" / "historico.json"
    info_export = history.export_file(destino)
    assert info_export["count"] == 2
    pacote = json.loads(destino.read_text(encoding="utf-8"))
    assert pacote["format"] == "lauda-history"
    assert pacote["version"] == 1
    assert pacote["entries"][0]["confidence"] == pytest.approx(-0.22)
    assert pacote["entries"][0]["subject"] == "reuniao um"

    # Mesclar com 1 entrada nova + duplicata preserva tudo e ordena cronologicamente.
    e3 = history.HistoryEntry(
        finished_at="2026-12-17T10:30:00",
        file_name="meio.wav",
        input_path="C:/midia/meio.wav",
        status="ok",
    )
    history.save([e1, e3])
    res_merge = history.import_file(destino, mode="merge")
    assert res_merge["added"] == 1
    assert res_merge["duplicates"] == 1
    assert [e.file_name for e in history.load()] == ["reuniao1.mp4", "meio.wav", "falha.wav"]

    # Substituir restaura exatamente o exportado com todos os campos.
    history.clear()
    res_replace = history.import_file(destino, mode="replace")
    assert res_replace["total"] == 2
    lidas = history.load()
    assert lidas[0].to_dict() == e1.to_dict()
    assert lidas[1].to_dict() == e2.to_dict()

    # Lista crua de history.json também é aceita na importação.
    cru = tmp_path / "cru.json"
    cru.write_text(json.dumps([e3.to_dict()]), encoding="utf-8")
    history.clear()
    assert history.import_file(cru, mode="replace")["total"] == 1
    assert history.load()[0].file_name == "meio.wav"

    # Versão ou payload inválido são recusados.
    invalido = tmp_path / "invalido.json"
    invalido.write_text(json.dumps({"format": "lauda-history", "version": 99, "entries": []}), encoding="utf-8")
    with pytest.raises(ValueError, match="Versão"):
        history.import_file(invalido)
