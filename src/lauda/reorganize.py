"""Reorganização única do material antigo para `Lauda-Transcrições/`.

Usa as mesmas funções de nome e data do pipeline: o antigo e o novo ficam
idênticos. `plan` só olha o disco; `apply` executa. Cópia repetida só vai para
a lixeira se for igual byte a byte ao que fica; diferente, fica onde está e é
listada como "mantido".
"""

from __future__ import annotations

import json
import logging
import re
import shutil
import subprocess
import zipfile
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path

from .archive import write_archive
from .config import LAUDA_META_DIRNAME, WORK_DIRNAME, OutputPaths
from .organize import job_folder_name, move_into
from .utils import safe_stem

log = logging.getLogger("lauda.reorganize")

MEDIA_SUFFIXES = {
    ".mp4", ".mkv", ".webm", ".mov", ".avi", ".mp3", ".wav", ".ogg", ".opus",
    ".m4a", ".flac", ".aac",
}
#: O que o Lauda grava por trabalho (fora a pasta `.assets`).
_OUTPUT_SUFFIXES = (".report.txt", ".transcript.txt", ".data.json", ".srt", ".vtt")
_OBS_STEM_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})_(\d{2}-\d{2}-\d{2})$")


@dataclass
class Move:
    """Um passo: `solto` (vai para .arquivos), `zip`, `original`, `lixeira`, `mantido`."""

    kind: str
    source: Path
    target: Path | None = None


@dataclass
class Job:
    stem: str
    name: str
    job_dir: Path
    work_dir: Path
    moves: list[Move] = field(default_factory=list)


def _outputs_of(folder: Path, stem: str) -> list[Path]:
    arquivos = [folder / f"{stem}{s}" for s in _OUTPUT_SUFFIXES]
    achados = [a for a in arquivos if a.is_file()]
    assets = folder / f"{stem}.assets"
    if assets.is_dir():
        achados.append(assets)
    return achados


def _same_tree(a: Path, b: Path) -> bool:
    """Arquivo ou pasta com o mesmo conteúdo, byte a byte."""
    if a.is_file():
        return b.is_file() and a.read_bytes() == b.read_bytes()
    if not (a.is_dir() and b.is_dir()):
        return False
    nomes_a = sorted(p.relative_to(a) for p in a.rglob("*") if p.is_file())
    nomes_b = sorted(p.relative_to(b) for p in b.rglob("*") if p.is_file())
    return nomes_a == nomes_b and all(_same_tree(a / n, b / n) for n in nomes_a)


def _zip_matches(pacote: Path, folder: Path) -> bool:
    """Todo membro do zip (sem a pasta de cima) é igual ao arquivo em `folder`."""
    try:
        with zipfile.ZipFile(pacote) as z:
            for membro in z.infolist():
                if membro.is_dir():
                    continue
                relativo = membro.filename.split("/", 1)[-1]
                alvo = folder / relativo
                if not alvo.is_file() or alvo.read_bytes() != z.read(membro):
                    return False
    except (OSError, zipfile.BadZipFile):
        return False
    return True


def _original_names(stem: str) -> set[str]:
    nomes = {stem}
    m = _OBS_STEM_RE.match(stem)
    if m:
        nomes.add(f"{m.group(1)} {m.group(2)}")
    return nomes


def _walk(roots: Iterable[Path], skip: set[Path]) -> list[Path]:
    vistos: list[Path] = []
    for raiz in roots:
        if not raiz.is_dir():
            continue
        for p in raiz.rglob("*"):
            if any(p == s or s in p.parents for s in skip):
                continue
            vistos.append(p)
    return vistos


def _find_stems(old_root: Path) -> list[str]:
    stems: set[str] = set()
    soltos = old_root / WORK_DIRNAME
    if soltos.is_dir():
        for p in soltos.iterdir():
            for sufixo in (".transcript.txt", ".report.txt", ".data.json"):
                if p.name.endswith(sufixo):
                    stems.add(p.name[: -len(sufixo)])
    for p in old_root.rglob("*"):
        if WORK_DIRNAME in p.parts or LAUDA_META_DIRNAME in p.parts:
            continue
        if p.is_dir() and (p / f"{p.name}.transcript.txt").is_file():
            stems.add(p.name)
        elif p.suffix == ".zip" and p.is_file():
            stems.add(p.stem)
    return sorted(stems)


def _text_for(stem: str, folder: Path | None, zips: list[Path]) -> str:
    if folder is not None:
        alvo = folder / f"{stem}.transcript.txt"
        if alvo.is_file():
            return alvo.read_text(encoding="utf-8", errors="replace")
    for pacote in zips:
        try:
            with zipfile.ZipFile(pacote) as z:
                for nome in z.namelist():
                    if nome.endswith(f"{stem}.transcript.txt"):
                        return z.read(nome).decode("utf-8", errors="replace")
        except (OSError, zipfile.BadZipFile):
            continue
    return ""


def plan(
    old_root: Path,
    media_dirs: list[Path],
    new_root: Path,
    title_for: Callable[[str], str | None],
) -> list[Job]:
    """O que seria feito, trabalho por trabalho. Não altera nada no disco."""
    old_root, new_root = Path(old_root), Path(new_root)
    work_dir = new_root / WORK_DIRNAME
    todos = _walk([old_root, *media_dirs], skip={old_root / WORK_DIRNAME, old_root / LAUDA_META_DIRNAME, new_root})
    usados: set[str] = {p.name for p in new_root.iterdir()} if new_root.is_dir() else set()
    trabalhos: list[Job] = []

    for stem in _find_stems(old_root):
        if _already_migrated(work_dir, stem):
            continue
        extraidas = [p for p in todos if p.is_dir() and p.name == stem]
        zips = [p for p in todos if p.is_file() and p.name == f"{stem}.zip"]
        nomes_originais = _original_names(stem)
        originais = [
            p for p in todos
            if p.is_file() and p.suffix.lower() in MEDIA_SUFFIXES
            and (p.stem in nomes_originais or safe_stem(p.stem) == stem)
        ]
        original = originais[0] if originais else None

        legacy_source = old_root / WORK_DIRNAME
        fonte: Path | None = legacy_source
        if not _outputs_of(legacy_source, stem):
            fonte = next((d for d in extraidas if _outputs_of(d, stem)), None)
        if fonte is None:
            log.warning("Sem arquivos de %s fora de zip; ficou de fora.", stem)
            continue

        texto = _text_for(stem, fonte, zips)
        base = job_folder_name(title_for(texto), original or _outputs_of(fonte, stem)[0], None)
        nome, n = base, 2
        while nome in usados:
            nome, n = f"{base}-{n}", n + 1
        usados.add(nome)
        job = Job(stem=stem, name=nome, job_dir=new_root / nome, work_dir=work_dir)

        for item in _outputs_of(fonte, stem):
            job.moves.append(Move("solto", item, work_dir / item.name))
        job.moves.append(Move("zip", work_dir, job.job_dir / f"{nome}.zip"))
        if original is not None:
            job.moves.append(Move("original", original, job.job_dir / original.name))

        # Cópias repetidas: zips antigos, pastas extraídas e soltos fora da fonte.
        for pacote in zips:
            igual = _zip_matches(pacote, fonte)
            job.moves.append(Move("lixeira" if igual else "mantido", pacote))
        for pasta in extraidas:
            if pasta == fonte:
                continue
            conteudo = [p for p in pasta.iterdir() if p != original]
            igual = all(_same_tree(p, fonte / p.name) for p in conteudo)
            job.moves.append(Move("lixeira" if igual else "mantido", pasta))
        dentro_de = [fonte, *extraidas]
        for p in todos:
            if not p.is_file() or any(d in p.parents for d in dentro_de):
                continue
            if p.name in {f"{stem}{s}" for s in _OUTPUT_SUFFIXES}:
                igual = _same_tree(p, fonte / p.name)
                job.moves.append(Move("lixeira" if igual else "mantido", p))

        trabalhos.append(job)
    return trabalhos


def _already_migrated(work_dir: Path, stem: str) -> bool:
    """Já passou por aqui: o JSON na pasta nova aponta um zip que existe."""
    try:
        dados = json.loads((work_dir / f"{stem}.data.json").read_text(encoding="utf-8"))
        return Path(str(dados["outputs"]["zip"])).is_file()
    except (OSError, ValueError, KeyError, TypeError):
        return False


def _has_media(path: Path) -> bool:
    if path.is_file():
        return path.suffix.lower() in MEDIA_SUFFIXES
    return any(p.is_file() and p.suffix.lower() in MEDIA_SUFFIXES for p in path.rglob("*"))


def _gio_trash(path: Path) -> None:
    subprocess.run(["gio", "trash", str(path)], check=True, capture_output=True)


def _point_json_at(work_dir: Path, stem: str, zip_path: Path) -> None:
    dados_path = work_dir / f"{stem}.data.json"
    try:
        dados = json.loads(dados_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if isinstance(dados, dict):
        dados.setdefault("outputs", {})["zip"] = str(zip_path)
        dados_path.write_text(json.dumps(dados, ensure_ascii=False, indent=2), encoding="utf-8")


def apply(jobs: list[Job], trash: Callable[[Path], None] | None = None) -> list[str]:
    """Executa o plano. Devolve uma linha por passo, para o relatório."""
    trash = trash or _gio_trash
    linhas: list[str] = []
    for job in jobs:
        try:
            linhas += _apply_job(job, trash)
        except Exception as exc:  # um trabalho com problema não para os outros
            log.warning("Falhou em %s: %s", job.name, exc)
            linhas.append(f"{job.name}: ERRO, parou neste trabalho ({exc})")
    return linhas


def _apply_job(job: Job, trash: Callable[[Path], None]) -> list[str]:
    linhas: list[str] = []
    job.work_dir.mkdir(parents=True, exist_ok=True)
    for m in job.moves:
        if m.kind == "solto" and m.target is not None and not m.target.exists():
            shutil.move(str(m.source), str(m.target))
    _point_json_at(job.work_dir, job.stem, job.job_dir / f"{job.name}.zip")
    write_archive(OutputPaths(
        base_dir=job.work_dir, stem=job.stem, job_dir=job.job_dir, job_name=job.name
    ))
    linhas.append(f"{job.name}: zip criado")
    for m in job.moves:
        if m.kind == "original":
            try:
                move_into(m.source, job.job_dir)
                linhas.append(f"{job.name}: original movido ({m.source.name})")
            except OSError as exc:
                linhas.append(f"{job.name}: original NÃO movido ({exc})")
    for m in job.moves:
        if m.kind == "lixeira" and m.source.exists():
            # Nunca leva mídia para a lixeira: se o original não saiu (ou
            # há outra versão dele), a pasta fica onde está.
            if m.source.is_dir() and _has_media(m.source):
                linhas.append(f"{job.name}: mantido (tem vídeo/áudio dentro) {m.source}")
                continue
            trash(m.source)
            linhas.append(f"{job.name}: lixeira {m.source}")
        elif m.kind == "mantido":
            linhas.append(f"{job.name}: mantido (diferente) {m.source}")
    return linhas


def describe(jobs: list[Job]) -> list[str]:
    """O plano em texto, para o modo de teste."""
    linhas: list[str] = []
    for job in jobs:
        linhas.append(f"{job.name}/   (de {job.stem})")
        for m in job.moves:
            if m.kind == "original":
                linhas.append(f"    original  {m.source}")
            elif m.kind in ("lixeira", "mantido"):
                linhas.append(f"    {m.kind:<9} {m.source}")
        if not any(m.kind == "original" for m in job.moves):
            linhas.append("    (sem original: só o zip)")
    return linhas


def remove_empty_dirs(root: Path, trash: Callable[[Path], None] | None = None) -> bool:
    """Leva `root` para a lixeira se não sobrou arquivo nenhum dentro."""
    trash = trash or _gio_trash
    if root.is_dir() and not any(p.is_file() for p in root.rglob("*")):
        trash(root)
        return True
    return False
