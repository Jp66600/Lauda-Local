"""Uma pasta por trabalho em `Lauda-Transcrições/`: `<assunto>_<DD-MM-AAAA>`.

Aqui mora tudo o que decide o nome e o lugar de um trabalho — o pipeline e a
reorganização do material antigo usam as mesmas funções, para o antigo e o
novo ficarem idênticos.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import unicodedata
from datetime import date, datetime
from pathlib import Path

from .utils import safe_stem

#: A pasta visível com um trabalho por subpasta, dentro da pasta de saída.
JOB_ROOT_DIRNAME = "Lauda-Transcrições"

#: Cabe numa linha do gerenciador de arquivos com a data ao lado.
_SLUG_MAX = 50

_NON_WORD_RE = re.compile(r"[^a-z0-9]+")
#: AAAA-MM-DD, AAAA_MM_DD ou AAAAMMDD em qualquer lugar do nome.
_NAME_DATE_RE = re.compile(r"(?<!\d)(\d{4})[-_]?(\d{2})[-_]?(\d{2})(?!\d)")


def slugify_title(text: str, max_len: int = _SLUG_MAX) -> str:
    """`"Reunião: Orçamento!"` → `"reuniao-orcamento"`. Vazio se nada sobra."""
    ascii_only = (
        unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    )
    slug = _NON_WORD_RE.sub("-", ascii_only.lower()).strip("-")
    if len(slug) > max_len:
        slug = slug[:max_len].rstrip("-")
    return slug


def fallback_title(source: Path) -> str:
    """O nome provisório: o próprio nome do arquivo, em slug."""
    return slugify_title(Path(source).stem) or "midia"


def _date_from_tags(tags: dict[str, str] | None) -> date | None:
    valor = (tags or {}).get("creation_time")
    if not valor:
        return None
    try:
        quando = datetime.fromisoformat(valor.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if quando.tzinfo is not None:
        quando = quando.astimezone()
    return quando.date()


def _date_from_name(name: str) -> date | None:
    for ano, mes, dia in _NAME_DATE_RE.findall(name):
        try:
            return date(int(ano), int(mes), int(dia))
        except ValueError:
            continue
    return None


def job_date(source: Path, tags: dict[str, str] | None = None) -> date:
    """Data do original: metadados → nome do arquivo → modificação."""
    return (
        _date_from_tags(tags)
        or _date_from_name(Path(source).name)
        or datetime.fromtimestamp(Path(source).stat().st_mtime).date()
    )


def format_date(d: date) -> str:
    return d.strftime("%d-%m-%Y")


def job_folder_name(title: str | None, source: Path, tags: dict[str, str] | None) -> str:
    """`<assunto>_<DD-MM-AAAA>`; sem assunto aproveitável, o nome provisório."""
    assunto = slugify_title(title or "") or fallback_title(source)
    return f"{assunto}_{format_date(job_date(source, tags))}"


def _belongs_to(source: Path, root: Path) -> bool:
    """A pasta onde `source` está é do trabalho dele (e não de outro)?

    Sem zip, a pasta não é de ninguém. Com zip, só é dele se o `.data.json`
    deste arquivo aponta esse zip — senão um vídeo largado ali trocaria o zip
    de outro trabalho.
    """
    pacote = source.parent / f"{source.parent.name}.zip"
    if not pacote.exists():
        return True
    dados_path = root / ".arquivos" / f"{safe_stem(source.stem)}.data.json"
    try:
        dados = json.loads(dados_path.read_text(encoding="utf-8"))
        return Path(str(dados["outputs"]["zip"])).resolve() == pacote
    except (OSError, ValueError, KeyError, TypeError):
        return False


def resolve_job_dir(root: Path, name: str, source: Path) -> Path:
    """A pasta do trabalho, sem pisar em outra.

    Um arquivo que já mora numa pasta de trabalho (transcrito de novo) fica na
    pasta dele. Fora isso, `name`, `name-2`, `name-3`…
    """
    root = Path(root).resolve()
    source = Path(source).resolve()
    if source.parent.parent == root and _belongs_to(source, root):
        return source.parent
    candidato = root / name
    n = 2
    while candidato.exists():
        candidato = root / f"{name}-{n}"
        n += 1
    return candidato


def move_into(source: Path, job_dir: Path) -> Path:
    """Move `source` para `job_dir` sem nunca sobrescrever.

    Mesmo disco: `rename`. Outro disco: copia, confere o tamanho e só então
    apaga a origem.
    """
    source = Path(source)
    job_dir = Path(job_dir)
    alvo = job_dir / source.name
    if source.parent == job_dir:
        return source
    if alvo.exists():
        raise FileExistsError(f"já existe {alvo}")
    job_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.rename(source, alvo)
    except OSError:
        shutil.copy2(source, alvo)
        if alvo.stat().st_size != source.stat().st_size:
            alvo.unlink(missing_ok=True)
            raise OSError(f"cópia incompleta de {source.name}") from None
        source.unlink()
    return alvo


_JOB_SUFFIX_RE = re.compile(r"_\d{2}-\d{2}-\d{4}(?:-\d+)?$")


def subject_from_job_name(name: str) -> str:
    """`"reuniao-de-obra_25-11-2026-2"` → `"reuniao de obra"`, para mostrar na tela.

    O nome provisório (só números) fica como está: virar "2026 11 05" leria pior.
    """
    assunto = _JOB_SUFFIX_RE.sub("", name)
    if re.fullmatch(r"[\d-]+", assunto):
        return assunto
    return assunto.replace("-", " ")
