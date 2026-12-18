"""Empacota a saída de um trabalho em um único .zip com o nome do arquivo."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from .config import LAUDA_META_DIRNAME, OutputPaths


def _archive_member_relpath(paths: OutputPaths, caminho: Path) -> str:
    if paths.job_dir is not None and caminho.is_relative_to(paths.job_dir):
        return caminho.relative_to(paths.job_dir).as_posix()
    if caminho.is_relative_to(paths.base_dir):
        return caminho.relative_to(paths.base_dir).as_posix()
    return caminho.name


def write_archive(paths: OutputPaths, members: list[Path] | None = None) -> Path:
    """Grava `<stem>.zip` com os arquivos do trabalho dentro da pasta `<stem>/`.

    A escrita passa por um temporário: um zip anterior só é trocado quando o
    novo está completo. Os nomes vêm de `OutputPaths`, nunca de um glob, para
    `aula` não levar junto os arquivos de `aula.2`. Com `members`, leva só
    esses arquivos finais (as entregas escolhidas no plano de saídas).
    """
    candidatos = members if members is not None else (
        paths.report_txt, paths.transcript_txt, paths.data_json, paths.srt, paths.vtt
    )
    arquivos = [caminho for caminho in candidatos if caminho.is_file()]
    if paths.sidecar_dir.is_dir():
        arquivos += sorted(item for item in paths.sidecar_dir.rglob("*") if item.is_file())

    destino = paths.archive
    destino.parent.mkdir(parents=True, exist_ok=True)
    pasta_interna = paths.job_name or paths.stem
    temporario = destino.with_name(destino.name + ".tmp")
    try:
        with zipfile.ZipFile(temporario, "w", zipfile.ZIP_DEFLATED) as pacote:
            for caminho in arquivos:
                relativo = _archive_member_relpath(paths, caminho)
                pacote.write(caminho, f"{pasta_interna}/{relativo}")
        temporario.replace(destino)
    finally:
        temporario.unlink(missing_ok=True)
    return destino


#: .data.json -> ((mtime_ns, tamanho), (zip, file_stem)). O arquivo traz a transcrição
#: inteira; as telas perguntam o zip dele várias vezes ao abrir o app.
_ZIPS: dict[str, tuple[tuple[int, int], tuple[Path | None, str]]] = {}


def _meta_do_trabalho(data_json: Path) -> tuple[Path | None, str]:
    try:
        info = data_json.stat()
    except OSError:
        return None, ""
    marca = (info.st_mtime_ns, info.st_size)
    guardado = _ZIPS.get(str(data_json))
    if guardado is not None and guardado[0] == marca:
        return guardado[1]
    zip_path: Path | None = None
    file_stem = ""
    try:
        dados = json.loads(data_json.read_text(encoding="utf-8"))
        raw_zip = (dados.get("outputs") or {}).get("zip")
        if isinstance(raw_zip, str) and raw_zip:
            zip_path = Path(raw_zip)
        raw_stem = dados.get("file_stem")
        if isinstance(raw_stem, str) and raw_stem.strip():
            file_stem = raw_stem.strip()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        zip_path = None
        file_stem = ""
    resultado = (zip_path, file_stem)
    _ZIPS[str(data_json)] = (marca, resultado)
    return resultado


def _zip_do_trabalho(data_json: Path) -> Path | None:
    return _meta_do_trabalho(data_json)[0]


def locate_job(work_dir: Path, stem: str) -> OutputPaths:
    """Os caminhos de um trabalho já feito (layout direto `.lauda/` ou legado `.arquivos/`)."""
    if work_dir.name == LAUDA_META_DIRNAME:
        job_dir = work_dir.parent
        _zip_path, file_stem = _meta_do_trabalho(work_dir / f"{stem}.data.json")
        return OutputPaths(
            base_dir=work_dir,
            stem=stem,
            job_dir=job_dir,
            job_name=job_dir.name,
            visible_dir=job_dir,
            file_stem=file_stem or stem,
        )
    legado = OutputPaths(base_dir=work_dir, stem=stem)
    zip_path = _zip_do_trabalho(legado.data_json)
    if zip_path is None:
        return legado
    if zip_path.parent == work_dir.parent:
        return legado
    return OutputPaths(
        base_dir=work_dir, stem=stem, job_dir=zip_path.parent, job_name=zip_path.stem
    )
