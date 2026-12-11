"""Reorganização única do material antigo para Lauda-Transcrições."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from lauda.reorganize import apply, plan

STEM = "2026-11-25_14-00-21"


def _soltos(pasta: Path, stem: str, texto: str = "fala " * 30) -> None:
    pasta.mkdir(parents=True, exist_ok=True)
    (pasta / f"{stem}.transcript.txt").write_text(texto, encoding="utf-8")
    (pasta / f"{stem}.report.txt").write_text("laudo", encoding="utf-8")
    (pasta / f"{stem}.srt").write_text("legenda", encoding="utf-8")
    (pasta / f"{stem}.data.json").write_text(
        json.dumps({"outputs": {"zip": "velho.zip"}}), encoding="utf-8"
    )


def _zip_antigo(destino: Path, origem: Path, stem: str) -> None:
    destino.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(destino, "w") as pacote:
        for arquivo in sorted(origem.glob(f"{stem}.*")):
            pacote.write(arquivo, f"{stem}/{arquivo.name}")


def _cenario(tmp_path: Path) -> dict[str, Path]:
    antigo = tmp_path / "transcrições LAUDA"
    videos = tmp_path / "Vídeos"
    videos.mkdir()
    _soltos(antigo / ".arquivos", STEM)
    _zip_antigo(antigo / "Trancrições" / f"{STEM}.zip", antigo / ".arquivos", STEM)
    original = antigo / "faltando transcrever" / "2026-11-25 14-00-21.mp4"
    original.parent.mkdir()
    original.write_bytes(b"video")
    (original.parent / f"{STEM}.srt").write_text("legenda", encoding="utf-8")
    (videos / f"{STEM}.srt").write_text("editada à mão", encoding="utf-8")
    # Um trabalho sem original (áudio de WhatsApp apagado).
    _soltos(antigo / ".arquivos", "WhatsApp_Audio_2026-11-26_at_10.08.17")
    return {"antigo": antigo, "videos": videos, "novo": tmp_path / "Lauda-Transcrições",
            "original": original}


def _titulo(texto: str) -> str | None:
    return "Reunião de obra" if texto.strip() else None


def test_plano_nao_mexe_no_disco(tmp_path: Path):
    c = _cenario(tmp_path)
    antes = sorted(str(p) for p in tmp_path.rglob("*"))

    trabalhos = plan(c["antigo"], [c["videos"]], c["novo"], _titulo)

    assert sorted(str(p) for p in tmp_path.rglob("*")) == antes
    assert {t.name for t in trabalhos} == {
        "reuniao-de-obra_25-11-2026", "reuniao-de-obra_26-11-2026",
    }


def test_aplicar_monta_a_pasta_com_original_e_zip(tmp_path: Path):
    c = _cenario(tmp_path)
    lixeira: list[Path] = []

    apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lixeira.append)

    pasta = c["novo"] / "reuniao-de-obra_25-11-2026"
    assert sorted(p.name for p in pasta.iterdir()) == [
        "2026-11-25 14-00-21.mp4", "reuniao-de-obra_25-11-2026.zip",
    ]
    assert not c["original"].exists()
    with zipfile.ZipFile(pasta / "reuniao-de-obra_25-11-2026.zip") as pacote:
        assert f"reuniao-de-obra_25-11-2026/{STEM}.report.txt" in pacote.namelist()
    # As abas do app continuam achando o trabalho, e o JSON aponta o zip novo.
    dados = json.loads((c["novo"] / ".arquivos" / f"{STEM}.data.json").read_text("utf-8"))
    assert dados["outputs"]["zip"] == str(pasta / "reuniao-de-obra_25-11-2026.zip")


def test_trabalho_sem_original_fica_numa_pasta_so_com_o_zip(tmp_path: Path):
    c = _cenario(tmp_path)
    apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lambda _p: None)

    pasta = c["novo"] / "reuniao-de-obra_26-11-2026"
    assert [p.name for p in pasta.iterdir()] == ["reuniao-de-obra_26-11-2026.zip"]


def test_copias_iguais_vao_para_a_lixeira_e_diferentes_ficam(tmp_path: Path):
    c = _cenario(tmp_path)
    lixeira: list[Path] = []

    trabalhos = plan(c["antigo"], [c["videos"]], c["novo"], _titulo)
    apply(trabalhos, trash=lixeira.append)

    assert c["antigo"] / "faltando transcrever" / f"{STEM}.srt" in lixeira
    assert c["antigo"] / "Trancrições" / f"{STEM}.zip" in lixeira
    assert c["videos"] / f"{STEM}.srt" not in lixeira
    assert (c["videos"] / f"{STEM}.srt").exists()
    mantidos = [m.source for t in trabalhos for m in t.moves if m.kind == "mantido"]
    assert c["videos"] / f"{STEM}.srt" in mantidos


def test_sem_titulo_usa_o_nome_provisorio(tmp_path: Path):
    c = _cenario(tmp_path)
    trabalhos = plan(c["antigo"], [c["videos"]], c["novo"], lambda _t: None)
    assert "2026-11-25-14-00-21_25-11-2026" in {t.name for t in trabalhos}


def test_pasta_extraida_igual_ao_zip_vai_para_a_lixeira(tmp_path: Path):
    c = _cenario(tmp_path)
    extraida = c["antigo"] / "Trancrições" / STEM
    extraida.mkdir()
    for arquivo in (c["antigo"] / ".arquivos").glob(f"{STEM}.*"):
        (extraida / arquivo.name).write_bytes(arquivo.read_bytes())
    c["original"].rename(extraida / c["original"].name)
    lixeira: list[Path] = []

    apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lixeira.append)

    assert extraida in lixeira
    pasta = c["novo"] / "reuniao-de-obra_25-11-2026"
    assert (pasta / "2026-11-25 14-00-21.mp4").read_bytes() == b"video"


def test_cli_reorganizar_sem_aplicar_so_mostra(tmp_path: Path, monkeypatch):
    from typer.testing import CliRunner

    from lauda import cli

    c = _cenario(tmp_path)
    monkeypatch.setattr(cli, "TITLE_CACHE", tmp_path / "titulos.json")
    monkeypatch.setattr("lauda.summarize.suggest_title", lambda _t, _o: ("Reunião de obra", "ok"))
    monkeypatch.setattr("lauda.summarize.ensure_ollama", lambda _o: (True, None))
    antes = sorted(str(p) for p in tmp_path.rglob("*"))

    saida = CliRunner().invoke(cli.app, [
        "reorganizar", "--de", str(c["antigo"]), "--midia", str(c["videos"]),
        "--para", str(c["novo"]),
    ], env={"COLUMNS": "200"})

    assert saida.exit_code == 0, saida.output
    assert "reuniao-de-obra_25-11-2026" in saida.output
    depois = sorted(str(p) for p in tmp_path.rglob("*") if p.name != "titulos.json")
    assert depois == antes


def test_aplicar_usa_os_titulos_que_o_teste_mostrou(tmp_path: Path, monkeypatch):
    from typer.testing import CliRunner

    from lauda import cli

    c = _cenario(tmp_path)
    monkeypatch.setattr(cli, "TITLE_CACHE", tmp_path / "titulos.json")
    monkeypatch.setattr("lauda.reorganize._gio_trash", lambda _p: None)
    monkeypatch.setattr("lauda.summarize.ensure_ollama", lambda _o: (True, None))
    args = ["reorganizar", "--de", str(c["antigo"]), "--midia", str(c["videos"]),
            "--para", str(c["novo"])]

    monkeypatch.setattr("lauda.summarize.suggest_title", lambda _t, _o: ("Primeira ideia", "ok"))
    CliRunner().invoke(cli.app, args)
    monkeypatch.setattr("lauda.summarize.suggest_title", lambda _t, _o: ("Outra ideia", "ok"))
    saida = CliRunner().invoke(cli.app, [*args, "--aplicar"])

    assert saida.exit_code == 0, saida.output
    assert (c["novo"] / "primeira-ideia_25-11-2026").is_dir()


def test_pasta_com_o_original_nao_vai_para_a_lixeira_se_ele_nao_saiu(tmp_path: Path, monkeypatch):
    c = _cenario(tmp_path)
    extraida = c["antigo"] / "Trancrições" / STEM
    extraida.mkdir()
    for arquivo in (c["antigo"] / ".arquivos").glob(f"{STEM}.*"):
        (extraida / arquivo.name).write_bytes(arquivo.read_bytes())
    c["original"].rename(extraida / c["original"].name)

    def falha(_src: Path, _dst: Path) -> Path:
        raise FileExistsError("já existe")

    monkeypatch.setattr("lauda.reorganize.move_into", falha)
    lixeira: list[Path] = []
    apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lixeira.append)

    assert extraida not in lixeira
    assert (extraida / c["original"].name).exists()


def test_segunda_copia_do_video_nao_some_junto_com_a_pasta(tmp_path: Path):
    c = _cenario(tmp_path)
    extraida = c["antigo"] / "Trancrições" / STEM
    extraida.mkdir()
    for arquivo in (c["antigo"] / ".arquivos").glob(f"{STEM}.*"):
        (extraida / arquivo.name).write_bytes(arquivo.read_bytes())
    (extraida / "2026-11-25 14-00-21.mkv").write_bytes(b"outra versao")
    lixeira: list[Path] = []

    apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lixeira.append)

    assert extraida not in lixeira


def test_aplicar_de_novo_nao_duplica_o_que_ja_foi_migrado(tmp_path: Path):
    c = _cenario(tmp_path)
    extraida = c["antigo"] / "Trancrições" / STEM
    extraida.mkdir()
    for arquivo in (c["antigo"] / ".arquivos").glob(f"{STEM}.*"):
        (extraida / arquivo.name).write_bytes(arquivo.read_bytes())
    apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lambda _p: None)

    de_novo = plan(c["antigo"], [c["videos"]], c["novo"], _titulo)

    assert [t.stem for t in de_novo] == []


def test_erro_num_trabalho_nao_para_os_outros(tmp_path: Path):
    c = _cenario(tmp_path)

    def lixeira_quebrada(_p: Path) -> None:
        raise RuntimeError("gio falhou")

    linhas = apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lixeira_quebrada)

    assert (c["novo"] / "reuniao-de-obra_26-11-2026" / "reuniao-de-obra_26-11-2026.zip").exists()
    assert any("gio falhou" in linha for linha in linhas)


def test_acha_original_com_espacos_no_nome(tmp_path: Path):
    c = _cenario(tmp_path)
    audio = c["videos"] / "WhatsApp Audio 2026-11-26 at 10.08.17.ogg"
    audio.write_bytes(b"ogg")

    apply(plan(c["antigo"], [c["videos"]], c["novo"], _titulo), trash=lambda _p: None)

    assert (c["novo"] / "reuniao-de-obra_26-11-2026" / audio.name).exists()
