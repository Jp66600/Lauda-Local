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

from .config import LAUDA_META_DIRNAME, WORK_DIRNAME
from .utils import safe_stem

#: A pasta visível com um trabalho por subpasta, dentro da pasta de saída.
JOB_ROOT_DIRNAME = "Lauda-Transcrições"

#: Cabe numa linha do gerenciador de arquivos com a data ao lado.
_SLUG_MAX = 50
_READABLE_MAX_WORDS = 14
_READABLE_MAX_LEN = 96

_NON_WORD_RE = re.compile(r"[^a-z0-9]+")
#: AAAA-MM-DD, AAAA_MM_DD ou AAAAMMDD em qualquer lugar do nome.
_NAME_DATE_RE = re.compile(r"(?<!\d)(\d{4})[-_]?(\d{2})[-_]?(\d{2})(?!\d)")
_TRAILING_DATE_RE = re.compile(r"(?:\s*[-–—]\s*|\s+)(?:\d{2}[-/]\d{2}[-/]\d{4}|\d{4}[-/]\d{2}[-/]\d{2})$")
_WIN_INVALID_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WIN_RESERVED_NAMES = frozenset({
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
})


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
    """A pasta onde `source` está é do trabalho dele (e não de outro)?"""
    meta_dir = source.parent / LAUDA_META_DIRNAME
    if meta_dir.is_dir():
        own_data = meta_dir / f"{safe_stem(source.stem)}.data.json"
        if own_data.is_file():
            return True
        existing_data = list(meta_dir.glob("*.data.json"))
        if not existing_data:
            return True
        resolved_source = source.resolve()
        for candidate in existing_data:
            try:
                dados = json.loads(candidate.read_text(encoding="utf-8"))
                orig = (dados.get("outputs") or {}).get("original") or (dados.get("source") or {}).get("path")
                if orig and Path(str(orig)).resolve() == resolved_source:
                    return True
            except (OSError, ValueError, TypeError, AttributeError):
                continue
        return False

    pacote = source.parent / f"{source.parent.name}.zip"
    if not pacote.exists():
        return True
    dados_path = root / WORK_DIRNAME / f"{safe_stem(source.stem)}.data.json"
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


def readable_file_title(
    title: str,
    *,
    max_words: int = _READABLE_MAX_WORDS,
    max_len: int = _READABLE_MAX_LEN,
) -> str:
    """Sanitiza um título curto (< 15 palavras) para uso legível em nomes de arquivo Windows."""
    cleaned = unicodedata.normalize("NFC", str(title or ""))
    cleaned = cleaned.strip().strip('"\'“”`')
    cleaned = _WIN_INVALID_CHARS_RE.sub(" - ", cleaned)
    cleaned = re.sub(r"\s*-\s*-\s*", " - ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .-")
    if not cleaned:
        return ""
    words = cleaned.split()
    if max_words > 0 and len(words) > max_words:
        words = words[:max_words]
    truncated = " ".join(words).strip(" .-")
    if len(truncated) > max_len:
        parts: list[str] = []
        total = 0
        for word in words:
            added = len(word) + (1 if parts else 0)
            if total + added > max_len:
                break
            parts.append(word)
            total += added
        truncated = (" ".join(parts) if parts else truncated[:max_len]).strip(" .-")
    if truncated.upper() in _WIN_RESERVED_NAMES:
        truncated = f"{truncated} - trabalho"
    return truncated


def readable_file_stem(
    title: str,
    date_str: str | None = None,
    *,
    max_words: int = _READABLE_MAX_WORDS,
    max_len: int = _READABLE_MAX_LEN,
) -> str:
    """Gera o nome-base legível `<Título curto> - <DD-MM-AAAA>` para entregas na pasta."""
    base = readable_file_title(title, max_words=max_words, max_len=max_len)
    if not base:
        return ""
    if date_str:
        base = _TRAILING_DATE_RE.sub("", base).strip(" .-")
        if not base:
            return ""
        return f"{base} - {date_str}"
    return base
