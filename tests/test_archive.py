"""A saída de cada trabalho é um .zip com o nome do arquivo de origem."""

from __future__ import annotations

import json
import shutil
import zipfile
from pathlib import Path

from conftest import ffmpeg_required

from lauda import pipeline
from lauda.archive import locate_job, write_archive
from lauda.config import WORK_DIRNAME, JobOptions, OutputPaths
from lauda.organize import JOB_ROOT_DIRNAME, job_folder_name
from lauda.serialize import read_json


def _paths(tmp_path: Path, stem: str = "aula") -> OutputPaths:
    base = tmp_path / WORK_DIRNAME
    base.mkdir(parents=True, exist_ok=True)
    return OutputPaths(base_dir=base, stem=stem)


def test_zip_fica_na_pasta_visivel_com_o_nome_do_arquivo(tmp_path: Path):
    assert _paths(tmp_path).archive == tmp_path / "aula.zip"


def test_zip_guarda_tudo_numa_pasta_com_o_nome_do_arquivo(tmp_path: Path):
    paths = _paths(tmp_path)
    paths.report_txt.write_text("laudo", encoding="utf-8")
    paths.srt.write_text("legenda", encoding="utf-8")
    paths.sidecar_dir.mkdir()
    (paths.sidecar_dir / "thumb_0001.jpg").write_bytes(b"jpg")

    destino = write_archive(paths)

    with zipfile.ZipFile(destino) as pacote:
        assert sorted(pacote.namelist()) == [
            "aula/aula.assets/thumb_0001.jpg",
            "aula/aula.report.txt",
            "aula/aula.srt",
        ]
        assert pacote.read("aula/aula.report.txt").decode("utf-8") == "laudo"


def test_zip_nao_mistura_trabalho_de_nome_parecido(tmp_path: Path):
    paths = _paths(tmp_path, "aula")
    paths.report_txt.write_text("meu", encoding="utf-8")
    (paths.base_dir / "aula.2.report.txt").write_text("do outro", encoding="utf-8")

    with zipfile.ZipFile(write_archive(paths)) as pacote:
        assert pacote.namelist() == ["aula/aula.report.txt"]


def test_refazer_o_zip_substitui_o_anterior_sem_deixar_temporario(tmp_path: Path):
    paths = _paths(tmp_path)
    paths.report_txt.write_text("primeira", encoding="utf-8")
    write_archive(paths)
    paths.report_txt.write_text("segunda", encoding="utf-8")
    destino = write_archive(paths)

    with zipfile.ZipFile(destino) as pacote:
        assert pacote.read("aula/aula.report.txt").decode("utf-8") == "segunda"
    assert [p.name for p in tmp_path.iterdir() if p.is_file()] == ["aula.zip"]


def _copia(video: Path, tmp_path: Path) -> Path:
    """O original vai ser movido: os testes trabalham numa cópia."""
    origem = tmp_path / "entrada" / video.name
    origem.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(video, origem)
    return origem


def _pasta(origem: Path, assunto: str | None = None) -> str:
    return job_folder_name(assunto, origem, None)


@ffmpeg_required
def test_pipeline_deixa_entregas_visiveis_diretamente_sem_zip_por_padrao(silent_video: Path, tmp_path: Path):
    origem = _copia(silent_video, tmp_path)
    saida = tmp_path / "saida"
    result = pipeline.process_media(JobOptions(input_path=origem, output_dir=saida))

    stem = origem.stem
    raiz = saida / JOB_ROOT_DIRNAME
    nome = _pasta(origem)
    pasta = raiz / nome
    assert [p.name for p in saida.iterdir()] == [JOB_ROOT_DIRNAME]
    assert [p.name for p in raiz.iterdir() if not p.name.startswith(".")] == [nome]
    assert "zip" not in result.outputs
    assert not (pasta / f"{nome}.zip").exists()
    assert (pasta / f"{stem}.report.txt").is_file()
    assert (pasta / f"{stem}.transcript.txt").is_file()
    assert (pasta / ".lauda" / f"{stem}.data.json").is_file()


@ffmpeg_required
def test_pipeline_deixa_so_a_pasta_do_trabalho_a_vista(silent_video: Path, tmp_path: Path):
    origem = _copia(silent_video, tmp_path)
    saida = tmp_path / "saida"
    result = pipeline.process_media(JobOptions(input_path=origem, output_dir=saida, create_zip=True))

    stem = origem.stem
    raiz = saida / JOB_ROOT_DIRNAME
    nome = _pasta(origem)
    assert [p.name for p in saida.iterdir()] == [JOB_ROOT_DIRNAME]
    assert [p.name for p in raiz.iterdir() if not p.name.startswith(".")] == [nome]
    assert result.outputs["zip"] == str(raiz / nome / f"{nome}.zip")
    assert (raiz / nome / f"{stem}.report.txt").exists()
    assert (raiz / nome / ".lauda" / f"{stem}.data.json").exists()
    assert origem.exists(), "sem move_original o original fica onde está"

    with zipfile.ZipFile(raiz / nome / f"{nome}.zip") as pacote:
        nomes = pacote.namelist()
        assert f"{nome}/{stem}.report.txt" in nomes
        assert f"{nome}/{stem}.dados.json" in nomes
        # O laudo dentro do zip é a versão final, que já cita o próprio zip.
        laudo = pacote.read(f"{nome}/{stem}.report.txt").decode("utf-8")
    assert f"{nome}.zip" in laudo
    assert "Pasta de saída" in laudo and str(raiz / nome) in laudo


@ffmpeg_required
def test_pipeline_move_o_original_para_a_pasta(silent_video: Path, tmp_path: Path):
    origem = _copia(silent_video, tmp_path)
    saida = tmp_path / "saida"
    pasta = saida / JOB_ROOT_DIRNAME / _pasta(origem)
    result = pipeline.process_media(
        JobOptions(input_path=origem, output_dir=saida, move_original=True)
    )

    assert not origem.exists()
    assert (pasta / origem.name).exists()
    assert result.outputs["original"] == str(pasta / origem.name)
    assert read_json(Path(result.outputs["data.json"])).outputs["original"] == result.outputs["original"]


@ffmpeg_required
def test_pipeline_nomeia_a_pasta_pelo_assunto(silent_video: Path, tmp_path: Path, monkeypatch):
    monkeypatch.setattr(pipeline, "suggest_title", lambda _t, _o: ("Teste de tom", "ok"))
    origem = _copia(silent_video, tmp_path)
    saida = tmp_path / "saida"
    pipeline.process_media(JobOptions(input_path=origem, output_dir=saida, auto_title=True))

    assert (saida / JOB_ROOT_DIRNAME / _pasta(origem, "Teste de tom")).is_dir()
    assert _pasta(origem, "Teste de tom").startswith("teste-de-tom_")


@ffmpeg_required
def test_sem_ollama_a_pasta_leva_o_nome_provisorio(silent_video: Path, tmp_path: Path, monkeypatch):
    monkeypatch.setattr(pipeline, "suggest_title", lambda _t, _o: (None, "Ollama fora"))
    origem = _copia(silent_video, tmp_path)
    saida = tmp_path / "saida"
    result = pipeline.process_media(
        JobOptions(input_path=origem, output_dir=saida, auto_title=True)
    )

    assert (saida / JOB_ROOT_DIRNAME / _pasta(origem)).is_dir()
    assert any("Nome da pasta" in f and "Ollama fora" in f for f in result.partial_failures)


@ffmpeg_required
def test_original_nao_sobrescreve_quem_ja_esta_na_pasta(silent_video: Path, tmp_path: Path, monkeypatch):
    origem = _copia(silent_video, tmp_path)
    saida = tmp_path / "saida"
    pasta = saida / JOB_ROOT_DIRNAME / _pasta(origem)
    # Pasta ocupada por outro trabalho: o novo vai para "-2" e move sem conflito.
    pasta.mkdir(parents=True)
    (pasta / origem.name).write_bytes(b"outro")

    def colide(_src: Path, job_dir: Path) -> Path:
        raise FileExistsError(f"já existe {job_dir}")

    monkeypatch.setattr(pipeline, "move_into", colide)
    result = pipeline.process_media(
        JobOptions(input_path=origem, output_dir=saida, move_original=True, create_zip=True)
    )

    assert origem.exists()
    assert (pasta / origem.name).read_bytes() == b"outro"
    assert "original" not in result.outputs
    assert any(f.startswith("Original") for f in result.partial_failures)
    assert result.outputs["zip"].endswith(f"{_pasta(origem)}-2.zip")


@ffmpeg_required
def test_falha_ao_zipar_nao_custa_o_trabalho(silent_video: Path, tmp_path: Path, monkeypatch):
    def quebra(_paths: OutputPaths, _members: object = None) -> Path:
        raise OSError("disco cheio")

    monkeypatch.setattr(pipeline, "write_archive", quebra)
    saida = tmp_path / "saida"
    origem = _copia(silent_video, tmp_path)
    result = pipeline.process_media(
        JobOptions(input_path=origem, output_dir=saida, move_original=True, create_zip=True)
    )

    assert "zip" not in result.outputs
    assert any("disco cheio" in falha for falha in result.partial_failures)
    assert (saida / JOB_ROOT_DIRNAME / _pasta(origem) / f"{origem.stem}.report.txt").exists()
    assert origem.exists(), "sem zip o original não sai do lugar"


# ------------------------------------------------ zip na pasta do trabalho --


def _job_paths(tmp_path: Path) -> OutputPaths:
    raiz = tmp_path / "Lauda-Transcrições"
    base = raiz / WORK_DIRNAME
    base.mkdir(parents=True)
    return OutputPaths(
        base_dir=base, stem="aula", job_dir=raiz / "x_03-12-2026", job_name="x_03-12-2026"
    )


def test_zip_nasce_na_pasta_do_trabalho_com_o_nome_dela(tmp_path: Path):
    paths = _job_paths(tmp_path)
    paths.report_txt.write_text("laudo", encoding="utf-8")

    destino = write_archive(paths)

    assert destino == tmp_path / "Lauda-Transcrições" / "x_03-12-2026" / "x_03-12-2026.zip"
    with zipfile.ZipFile(destino) as pacote:
        assert pacote.namelist() == ["x_03-12-2026/aula.report.txt"]


def test_localiza_o_trabalho_pelo_json(tmp_path: Path):
    paths = _job_paths(tmp_path)
    paths.data_json.write_text(
        json.dumps({"outputs": {"zip": str(paths.archive)}}), encoding="utf-8"
    )

    achado = locate_job(paths.base_dir, "aula")

    assert achado.archive == paths.archive
    assert achado.job_name == "x_03-12-2026"


def test_sem_json_o_trabalho_e_o_do_formato_antigo(tmp_path: Path):
    base = tmp_path / WORK_DIRNAME
    base.mkdir()
    assert locate_job(base, "aula").archive == tmp_path / "aula.zip"


def test_locate_job_nao_le_o_data_json_de_novo_se_ele_nao_mudou(tmp_path: Path, monkeypatch):
    from lauda import archive

    base = tmp_path / WORK_DIRNAME
    base.mkdir()
    pacote = tmp_path / "Lauda" / "aula_2026-12-05" / "aula_2026-12-05.zip"
    dados = base / "aula.data.json"
    dados.write_text(json.dumps({"outputs": {"zip": str(pacote)}}), encoding="utf-8")
    leituras = []
    original = archive.json.loads
    monkeypatch.setattr(archive.json, "loads", lambda t: leituras.append(1) or original(t))

    primeiro = locate_job(base, "aula")
    segundo = locate_job(base, "aula")
    assert primeiro == segundo and primeiro.job_dir == pacote.parent
    assert len(leituras) == 1, "o mesmo arquivo, sem mudança, não é lido de novo"

    dados.write_text(json.dumps({"outputs": {"zip": str(tmp_path / "aula.zip")}}) + " ",
                     encoding="utf-8")
    assert locate_job(base, "aula").job_dir is None, "mudou o arquivo: lê de novo"
