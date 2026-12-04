"""Nome, data e pasta de cada trabalho em Lauda-Transcrições."""

from __future__ import annotations

import os
from datetime import date, datetime
from pathlib import Path

import pytest

from lauda.organize import (
    JOB_ROOT_DIRNAME,
    fallback_title,
    format_date,
    job_date,
    job_folder_name,
    move_into,
    resolve_job_dir,
    slugify_title,
)


def test_raiz_tem_o_nome_combinado():
    assert JOB_ROOT_DIRNAME == "Lauda-Transcrições"


def test_slug_sem_acento_minusculo_com_hifens():
    assert slugify_title("Reunião: Orçamento da Obra!") == "reuniao-orcamento-da-obra"


def test_slug_de_titulo_sem_letras_fica_vazio():
    assert slugify_title("🙂/ ") == ""


def test_slug_longo_corta_sem_hifen_no_fim():
    slug = slugify_title("palavra " * 10)
    assert len(slug) <= 50
    assert not slug.endswith("-")


def test_titulo_provisorio_vem_do_nome_do_arquivo():
    assert fallback_title(Path("2026-12-03 09-30-21.mp4")) == "2026-12-03-09-30-21"


def test_data_vem_primeiro_dos_metadados(tmp_path: Path):
    arquivo = tmp_path / "2020-01-01 10-00-00.mp4"
    arquivo.write_bytes(b"x")
    assert job_date(arquivo, {"creation_time": "2026-12-03T12:30:21.000000Z"}) == date(2026, 12, 3)


@pytest.mark.parametrize(
    ("nome", "esperado"),
    [
        ("2026-11-25 14-00-21.mp4", date(2026, 11, 25)),
        ("Gravação_de_tela_20261128_140237.webm", date(2026, 11, 28)),
        ("WhatsApp_Audio_2026-11-26_at_10.08.17.ogg", date(2026, 11, 26)),
    ],
)
def test_data_vem_do_nome_sem_metadados(tmp_path: Path, nome: str, esperado: date):
    arquivo = tmp_path / nome
    arquivo.write_bytes(b"x")
    assert job_date(arquivo, None) == esperado


def test_data_cai_na_modificacao_do_arquivo(tmp_path: Path):
    arquivo = tmp_path / "x.mp4"
    arquivo.write_bytes(b"x")
    quando = datetime(2025, 7, 9, 12, 0).timestamp()
    os.utime(arquivo, (quando, quando))
    assert job_date(arquivo, {}) == date(2025, 7, 9)


def test_data_no_formato_dia_mes_ano():
    assert format_date(date(2026, 12, 3)) == "03-12-2026"


def test_nome_da_pasta_junta_assunto_e_data():
    assert (
        job_folder_name("Orçamento obra", Path("2026-12-03 09-30-21.mp4"), None)
        == "orcamento-obra_03-12-2026"
    )


@pytest.mark.parametrize("titulo", [None, "", "🙂"])
def test_sem_titulo_usa_o_nome_provisorio(titulo: str | None):
    assert (
        job_folder_name(titulo, Path("2026-12-03 09-30-21.mp4"), None)
        == "2026-12-03-09-30-21_03-12-2026"
    )


def test_pasta_livre_usa_o_nome(tmp_path: Path):
    assert resolve_job_dir(tmp_path, "a_01-01-2026", tmp_path / "v.mp4") == tmp_path / "a_01-01-2026"


def test_pasta_ocupada_ganha_sufixo(tmp_path: Path):
    (tmp_path / "a_01-01-2026").mkdir()
    (tmp_path / "a_01-01-2026-2").mkdir()
    destino = resolve_job_dir(tmp_path, "a_01-01-2026", tmp_path / "v.mp4")
    assert destino == tmp_path / "a_01-01-2026-3"


def test_arquivo_ja_dentro_de_uma_pasta_do_trabalho_reusa_a_pasta(tmp_path: Path):
    pasta = tmp_path / "antigo_01-01-2026"
    pasta.mkdir()
    assert resolve_job_dir(tmp_path, "novo_02-02-2026", pasta / "v.mp4") == pasta


def test_mover_leva_o_original_para_a_pasta(tmp_path: Path):
    origem = tmp_path / "v.mp4"
    origem.write_bytes(b"video")
    pasta = tmp_path / "trabalho"
    destino = move_into(origem, pasta)
    assert destino == pasta / "v.mp4"
    assert destino.read_bytes() == b"video"
    assert not origem.exists()


def test_mover_nunca_sobrescreve(tmp_path: Path):
    origem = tmp_path / "v.mp4"
    origem.write_bytes(b"novo")
    pasta = tmp_path / "trabalho"
    pasta.mkdir()
    (pasta / "v.mp4").write_bytes(b"antigo")
    with pytest.raises(FileExistsError):
        move_into(origem, pasta)
    assert origem.read_bytes() == b"novo"
    assert (pasta / "v.mp4").read_bytes() == b"antigo"


def test_mover_o_que_ja_esta_na_pasta_nao_faz_nada(tmp_path: Path):
    pasta = tmp_path / "trabalho"
    pasta.mkdir()
    arquivo = pasta / "v.mp4"
    arquivo.write_bytes(b"x")
    assert move_into(arquivo, pasta) == arquivo
    assert arquivo.read_bytes() == b"x"


def test_video_alheio_dentro_da_pasta_de_outro_trabalho_nao_reusa_a_pasta(tmp_path: Path):
    pasta = tmp_path / "aula_01-01-2026"
    pasta.mkdir()
    (pasta / "aula_01-01-2026.zip").write_bytes(b"zip do outro trabalho")
    destino = resolve_job_dir(tmp_path, "novo_02-02-2026", pasta / "outro.mp4")
    assert destino == tmp_path / "novo_02-02-2026"


def test_video_do_proprio_trabalho_reusa_a_pasta_mesmo_com_zip(tmp_path: Path):
    import json

    pasta = tmp_path / "aula_01-01-2026"
    pasta.mkdir()
    (pasta / "aula_01-01-2026.zip").write_bytes(b"zip")
    (tmp_path / ".arquivos").mkdir()
    (tmp_path / ".arquivos" / "v.data.json").write_text(
        json.dumps({"outputs": {"zip": str(pasta / "aula_01-01-2026.zip")}}), encoding="utf-8"
    )
    assert resolve_job_dir(tmp_path, "novo_02-02-2026", pasta / "v.mp4") == pasta


@pytest.mark.parametrize(
    ("pasta", "assunto"),
    [
        ("reuniao-de-obra_25-11-2026", "reuniao de obra"),
        ("x_03-12-2026-2", "x"),
        ("2026-11-05-09-37-39_05-11-2026", "2026-11-05-09-37-39"),
        ("semdata", "semdata"),
    ],
)
def test_assunto_legivel_a_partir_do_nome_da_pasta(pasta: str, assunto: str):
    from lauda.organize import subject_from_job_name

    assert subject_from_job_name(pasta) == assunto
