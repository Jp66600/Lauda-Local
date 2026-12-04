"""A saída de cada trabalho é um .zip com o nome do arquivo de origem."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from conftest import ffmpeg_required

from lauda import pipeline
from lauda.archive import locate_job, write_archive
from lauda.config import WORK_DIRNAME, JobOptions, OutputPaths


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


@ffmpeg_required
def test_pipeline_deixa_so_o_zip_a_vista(silent_video: Path, tmp_path: Path):
    saida = tmp_path / "saida"
    result = pipeline.process_media(JobOptions(input_path=silent_video, output_dir=saida))

    stem = silent_video.stem
    assert [p.name for p in saida.iterdir() if not p.name.startswith(".")] == [f"{stem}.zip"]
    assert result.outputs["zip"] == str(saida / f"{stem}.zip")
    assert (saida / WORK_DIRNAME / f"{stem}.report.txt").exists(), "as abas leem daqui"

    with zipfile.ZipFile(saida / f"{stem}.zip") as pacote:
        nomes = pacote.namelist()
        assert f"{stem}/{stem}.report.txt" in nomes
        assert f"{stem}/{stem}.data.json" in nomes
        # O laudo dentro do zip é a versão final, que já cita o próprio zip.
        laudo = pacote.read(f"{stem}/{stem}.report.txt").decode("utf-8")
    assert f"{stem}.zip" in laudo
    assert "Pasta de saída" in laudo and str(saida) in laudo


@ffmpeg_required
def test_falha_ao_zipar_nao_custa_o_trabalho(silent_video: Path, tmp_path: Path, monkeypatch):
    def quebra(_paths: OutputPaths) -> Path:
        raise OSError("disco cheio")

    monkeypatch.setattr(pipeline, "write_archive", quebra)
    saida = tmp_path / "saida"
    result = pipeline.process_media(JobOptions(input_path=silent_video, output_dir=saida))

    assert "zip" not in result.outputs
    assert any("disco cheio" in falha for falha in result.partial_failures)
    assert (saida / WORK_DIRNAME / f"{silent_video.stem}.report.txt").exists()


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
