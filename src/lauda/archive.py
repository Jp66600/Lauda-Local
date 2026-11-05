"""Empacota a saída de um trabalho em um único .zip com o nome do arquivo."""

from __future__ import annotations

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
    temporario = destino.with_name(destino.name + ".tmp")
    try:
        with zipfile.ZipFile(temporario, "w", zipfile.ZIP_DEFLATED) as pacote:
            for caminho in arquivos:
                relativo = caminho.relative_to(paths.base_dir).as_posix()
                pacote.write(caminho, f"{paths.stem}/{relativo}")
        temporario.replace(destino)
    finally:
        temporario.unlink(missing_ok=True)
    return destino
