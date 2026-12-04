"""Empacota a saída de um trabalho em um único .zip com o nome do arquivo."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from .config import OutputPaths


def write_archive(paths: OutputPaths) -> Path:
    """Grava `<stem>.zip` com os arquivos do trabalho dentro da pasta `<stem>/`.

    A escrita passa por um temporário: um zip anterior só é trocado quando o
    novo está completo. Os nomes vêm de `OutputPaths`, nunca de um glob, para
    `aula` não levar junto os arquivos de `aula.2`.
    """
    arquivos = [
        caminho
        for caminho in (
            paths.report_txt, paths.transcript_txt, paths.data_json, paths.srt, paths.vtt
        )
        if caminho.is_file()
    ]
    if paths.sidecar_dir.is_dir():
        arquivos += sorted(item for item in paths.sidecar_dir.rglob("*") if item.is_file())

    destino = paths.archive
    destino.parent.mkdir(parents=True, exist_ok=True)
    pasta_interna = paths.job_name or paths.stem
    temporario = destino.with_name(destino.name + ".tmp")
    try:
        with zipfile.ZipFile(temporario, "w", zipfile.ZIP_DEFLATED) as pacote:
            for caminho in arquivos:
                relativo = caminho.relative_to(paths.base_dir).as_posix()
                pacote.write(caminho, f"{pasta_interna}/{relativo}")
        temporario.replace(destino)
    finally:
        temporario.unlink(missing_ok=True)
    return destino


def locate_job(work_dir: Path, stem: str) -> OutputPaths:
    """Os caminhos de um trabalho já feito, com a pasta dele se houver.

    O `.data.json` guarda onde o zip foi parar; sem ele (ou sem zip), vale o
    formato antigo, com o zip ao lado da pasta de trabalho.
    """
    legado = OutputPaths(base_dir=work_dir, stem=stem)
    try:
        dados = json.loads(legado.data_json.read_text(encoding="utf-8"))
        zip_path = Path(str((dados.get("outputs") or {})["zip"]))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return legado
    if zip_path.parent == work_dir.parent:
        return legado
    return OutputPaths(
        base_dir=work_dir, stem=stem, job_dir=zip_path.parent, job_name=zip_path.stem
    )
