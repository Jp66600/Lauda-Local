"""Empacota a saída de um trabalho em um único .zip com o nome do arquivo."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from .config import OutputPaths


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
                relativo = caminho.relative_to(paths.base_dir).as_posix()
                pacote.write(caminho, f"{pasta_interna}/{relativo}")
        temporario.replace(destino)
    finally:
        temporario.unlink(missing_ok=True)
    return destino


#: .data.json -> ((mtime_ns, tamanho), zip). O arquivo traz a transcrição
#: inteira; as telas perguntam o zip dele várias vezes ao abrir o app.
_ZIPS: dict[str, tuple[tuple[int, int], Path | None]] = {}


def _zip_do_trabalho(data_json: Path) -> Path | None:
    try:
        info = data_json.stat()
    except OSError:
        return None
    marca = (info.st_mtime_ns, info.st_size)
    guardado = _ZIPS.get(str(data_json))
    if guardado is not None and guardado[0] == marca:
        return guardado[1]
    try:
        dados = json.loads(data_json.read_text(encoding="utf-8"))
        zip_path: Path | None = Path(str((dados.get("outputs") or {})["zip"]))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        zip_path = None
    _ZIPS[str(data_json)] = (marca, zip_path)
    return zip_path


def locate_job(work_dir: Path, stem: str) -> OutputPaths:
    """Os caminhos de um trabalho já feito, com a pasta dele se houver.

    O `.data.json` guarda onde o zip foi parar; sem ele (ou sem zip), vale o
    formato antigo, com o zip ao lado da pasta de trabalho.
    """
    legado = OutputPaths(base_dir=work_dir, stem=stem)
    zip_path = _zip_do_trabalho(legado.data_json)
    if zip_path is None:
        return legado
    if zip_path.parent == work_dir.parent:
        return legado
    return OutputPaths(
        base_dir=work_dir, stem=stem, job_dir=zip_path.parent, job_name=zip_path.stem
    )
