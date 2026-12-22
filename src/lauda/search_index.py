"""Índice local instantâneo (SQLite FTS5) sobre todas as transcrições e trabalhos (GI-48)."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import time
import unicodedata
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import json_store, profile

SCHEMA_VERSION = "1"
_HL_START = "\ue000"
_HL_END = "\ue001"
_TOKEN_RE = re.compile(r'"([^"]+)"|([^\W_]+)', re.UNICODE)
_DATE_PREFIX_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})")
_SKIP_DIR_NAMES = {".git", "node_modules", ".venv", "__pycache__"}


def index_path() -> Path:
    """Caminho do banco SQLite FTS5 no perfil ativo."""
    base = Path(os.environ.get("LAUDA_PROFILE_DIR", str(profile.DATA_DIR)))
    return base / "search_index.sqlite3"


def _history_path() -> Path:
    env_dir = os.environ.get("LAUDA_PROFILE_DIR")
    if env_dir:
        return Path(env_dir) / "history.json"
    from . import history

    return history.HISTORY_PATH


def _norm_key(path: Path) -> str:
    return os.path.normcase(str(path.resolve()))


def _clean_text(value: Any) -> str:
    if type(value) is not str:
        return ""
    return value.replace(_HL_START, " ").replace(_HL_END, " ").strip()


def _fold(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    without_marks = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return without_marks.casefold()


def _extract_date_day(created_at: str) -> str:
    match = _DATE_PREFIX_RE.match(created_at.strip())
    return match.group(1) if match else ""


def _resolve_work_dir(data_path: Path) -> str:
    parent = data_path.parent
    if parent.name in (".lauda", ".arquivos"):
        return str(parent.parent)
    return str(parent)


def _speaker_display_map(raw: dict[str, Any]) -> dict[str, str]:
    diar = raw.get("diarization")
    if not isinstance(diar, dict):
        return {}
    matches = diar.get("voice_matches")
    if not isinstance(matches, list):
        return {}
    mapping: dict[str, str] = {}
    for item in matches:
        if not isinstance(item, dict):
            continue
        spk = item.get("speaker")
        if type(spk) is not str or not spk.strip():
            continue
        reviewed = item.get("reviewed_name")
        if type(reviewed) is str and reviewed.strip():
            mapping[spk] = reviewed.strip()
            continue
        status = item.get("status")
        name = item.get("name")
        if status == "confirmed" and type(name) is str and name.strip():
            mapping[spk] = name.strip()
        elif status == "suggestion" and type(name) is str and name.strip():
            mapping[spk] = f"{spk} (possível: {name.strip()})"
        else:
            mapping[spk] = spk
    return mapping


def _extract_work_record(data_path: Path, raw_bytes: bytes, topics_text: str = "") -> dict[str, Any] | None:
    try:
        raw = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(raw, dict) or raw.get("schema_version") != 1:
        return None

    raw_source = raw.get("source")
    source: dict[str, Any] = raw_source if isinstance(raw_source, dict) else {}
    subject = _clean_text(raw.get("subject"))
    file_stem = _clean_text(raw.get("file_stem"))
    source_name = _clean_text(source.get("name")) or data_path.name[:-len(".data.json")]
    title = subject or file_stem or source_name

    created_at = _clean_text(source.get("modified_at"))
    if not created_at:
        try:
            mtime = data_path.stat().st_mtime
            created_at = datetime.fromtimestamp(mtime, tz=UTC).isoformat()
        except OSError:
            created_at = ""
    date_day = _extract_date_day(created_at)

    raw_duration = source.get("duration_seconds")
    duration_seconds = float(raw_duration) if isinstance(raw_duration, int | float) else None

    raw_project = raw.get("project")
    project: dict[str, Any] | None = raw_project if isinstance(raw_project, dict) else None
    project_id = _clean_text(project.get("id")) if project is not None else ""
    project_name = _clean_text(project.get("name")) if project is not None else ""

    keywords: list[str] = []
    seen_kw: set[str] = set()
    if project is not None and isinstance(project.get("keywords"), list):
        for kw in project["keywords"]:
            cleaned = _clean_text(kw)
            if cleaned and cleaned.casefold() not in seen_kw:
                seen_kw.add(cleaned.casefold())
                keywords.append(cleaned)
    raw_mentions = raw.get("project_mentions")
    mentions: list[Any] = raw_mentions if isinstance(raw_mentions, list) else []
    mention_first_ts: dict[str, float] = {}
    for item in mentions:
        if not isinstance(item, dict):
            continue
        kw = _clean_text(item.get("keyword"))
        if not kw:
            continue
        if kw.casefold() not in seen_kw:
            seen_kw.add(kw.casefold())
            keywords.append(kw)
        ts_list = item.get("timestamps")
        if isinstance(ts_list, list) and ts_list and isinstance(ts_list[0], int | float):
            mention_first_ts[kw.casefold()] = float(ts_list[0])

    raw_summary = raw.get("summary")
    summary_obj: dict[str, Any] = raw_summary if isinstance(raw_summary, dict) else {}
    summary_parts: list[str] = []
    if summary_obj.get("available"):
        for field in ("summary",):
            val = _clean_text(summary_obj.get(field))
            if val:
                summary_parts.append(val)
        for list_field in ("topics", "action_items", "quotes"):
            vals = summary_obj.get(list_field)
            if isinstance(vals, list):
                summary_parts.extend(_clean_text(v) for v in vals if _clean_text(v))
    summary_text = "\n".join(summary_parts)

    speaker_map = _speaker_display_map(raw)
    raw_segs_val = raw.get("segments")
    raw_segments: list[Any] = raw_segs_val if isinstance(raw_segs_val, list) else []
    segments: list[dict[str, Any]] = []
    speakers: list[str] = []
    seen_speakers: set[str] = set()

    for idx, seg in enumerate(raw_segments):
        if not isinstance(seg, dict):
            continue
        text = _clean_text(seg.get("text"))
        if not text:
            continue
        raw_spk = _clean_text(seg.get("speaker"))
        spk = speaker_map.get(raw_spk, raw_spk) if raw_spk else ""
        if spk and spk.casefold() not in seen_speakers:
            seen_speakers.add(spk.casefold())
            speakers.append(spk)
        start = float(seg.get("start", 0.0) or 0.0)
        end = float(seg.get("end", start) or start)
        segments.append(
            {
                "segment_index": idx,
                "start": start,
                "end": max(start, end),
                "speaker": spk,
                "text": text,
            }
        )

    if not segments:
        full_text = _clean_text(raw.get("text"))
        if full_text:
            segments.append(
                {
                    "segment_index": 0,
                    "start": 0.0,
                    "end": duration_seconds or 0.0,
                    "speaker": "",
                    "text": full_text,
                }
            )

    stat = data_path.stat()
    return {
        "data_path": str(data_path),
        "output_dir": _resolve_work_dir(data_path),
        "mtime_ns": int(stat.st_mtime_ns),
        "size_bytes": int(stat.st_size),
        "content_sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "title": title,
        "created_at": created_at,
        "date_day": date_day,
        "duration_seconds": duration_seconds,
        "project_id": project_id,
        "project_name": project_name,
        "keywords": keywords,
        "mention_first_ts": mention_first_ts,
        "speakers": speakers,
        "summary_text": summary_text,
        "topics_text": _clean_text(topics_text),
        "segments": segments,
    }


def discover_data_files(roots: list[Path] | None = None, *, include_history: bool = True) -> list[Path]:
    """Localiza todos os arquivos `.data.json` nas pastas conhecidas e no histórico."""
    found: dict[str, Path] = {}
    dir_roots: list[Path] = []

    def add_file(candidate: Path) -> None:
        try:
            if candidate.is_symlink() or not candidate.is_file():
                return
            if not candidate.name.lower().endswith(".data.json"):
                return
            resolved = candidate.resolve()
            if resolved.is_symlink():
                return
            found.setdefault(_norm_key(resolved), resolved)
        except OSError:
            return

    def add_root(candidate: Path) -> None:
        try:
            if candidate.is_symlink():
                return
            resolved = candidate.resolve()
            if resolved.is_symlink():
                return
            if resolved.is_file():
                add_file(resolved)
            elif resolved.is_dir():
                dir_roots.append(resolved)
        except OSError:
            return

    for item in roots or []:
        add_root(Path(item))

    if include_history:
        hist_file = _history_path()
        if hist_file.is_file():
            raw_hist = json_store._read(hist_file, [])
            if isinstance(raw_hist, list):
                for entry in raw_hist:
                    if not isinstance(entry, dict):
                        continue
                    if type(entry.get("data_path")) is str and entry["data_path"].strip():
                        add_file(Path(entry["data_path"]))
                    if type(entry.get("output_dir")) is str and entry["output_dir"].strip():
                        add_root(Path(entry["output_dir"]))

    seen_dirs: set[str] = set()
    for root in dir_roots:
        key = _norm_key(root)
        if key in seen_dirs:
            continue
        seen_dirs.add(key)
        for current_root, dir_names, file_names in os.walk(root, followlinks=False):
            dir_names[:] = [
                d
                for d in dir_names
                if d not in _SKIP_DIR_NAMES and not Path(current_root, d).is_symlink()
            ]
            for fname in file_names:
                if fname.lower().endswith(".data.json"):
                    add_file(Path(current_root, fname))

    return sorted(found.values(), key=lambda p: str(p).casefold())


def _connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def _ensure_schema(conn: sqlite3.Connection) -> None:
    existing = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='meta'"
    ).fetchone()
    if existing:
        row = conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
        if row and row["value"] == SCHEMA_VERSION:
            return
        conn.executescript(
            """
            DROP TABLE IF EXISTS meta;
            DROP TABLE IF EXISTS works;
            DROP TABLE IF EXISTS work_speakers;
            DROP TABLE IF EXISTS works_fts;
            DROP TABLE IF EXISTS segments_fts;
            """
        )

    conn.executescript(
        """
        CREATE TABLE meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE works (
            data_path TEXT PRIMARY KEY,
            output_dir TEXT NOT NULL,
            mtime_ns INTEGER NOT NULL,
            size_bytes INTEGER NOT NULL,
            content_sha256 TEXT NOT NULL,
            topics_hash TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            date_day TEXT NOT NULL,
            duration_seconds REAL,
            project_id TEXT NOT NULL,
            project_name TEXT NOT NULL,
            keywords_json TEXT NOT NULL,
            mention_first_ts_json TEXT NOT NULL DEFAULT '{}',
            speakers_json TEXT NOT NULL,
            summary_text TEXT NOT NULL,
            topics_text TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE work_speakers (
            data_path TEXT NOT NULL,
            speaker TEXT NOT NULL,
            speaker_fold TEXT NOT NULL,
            PRIMARY KEY (data_path, speaker)
        );
        CREATE VIRTUAL TABLE works_fts USING fts5(
            data_path UNINDEXED,
            title,
            project_name,
            keywords_text,
            speakers_text,
            summary_text,
            topics_text,
            tokenize='unicode61 remove_diacritics 2'
        );
        CREATE VIRTUAL TABLE segments_fts USING fts5(
            data_path UNINDEXED,
            segment_index UNINDEXED,
            start_sec UNINDEXED,
            end_sec UNINDEXED,
            speaker,
            text,
            tokenize='unicode61 remove_diacritics 2'
        );
        """
    )
    conn.execute("INSERT INTO meta (key, value) VALUES ('schema_version', ?)", (SCHEMA_VERSION,))


def _delete_work(conn: sqlite3.Connection, data_path: str) -> None:
    conn.execute("DELETE FROM works WHERE data_path = ?", (data_path,))
    conn.execute("DELETE FROM work_speakers WHERE data_path = ?", (data_path,))
    conn.execute("DELETE FROM works_fts WHERE data_path = ?", (data_path,))
    conn.execute("DELETE FROM segments_fts WHERE data_path = ?", (data_path,))


def _upsert_work(conn: sqlite3.Connection, rec: dict[str, Any], topics_hash: str) -> None:
    dp = rec["data_path"]
    _delete_work(conn, dp)
    conn.execute(
        """
        INSERT INTO works (
            data_path, output_dir, mtime_ns, size_bytes, content_sha256, topics_hash,
            title, created_at, date_day, duration_seconds,
            project_id, project_name, keywords_json, mention_first_ts_json,
            speakers_json, summary_text, topics_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            dp,
            rec["output_dir"],
            rec["mtime_ns"],
            rec["size_bytes"],
            rec["content_sha256"],
            topics_hash,
            rec["title"],
            rec["created_at"],
            rec["date_day"],
            rec["duration_seconds"],
            rec["project_id"],
            rec["project_name"],
            json.dumps(rec["keywords"], ensure_ascii=False),
            json.dumps(rec["mention_first_ts"], ensure_ascii=False),
            json.dumps(rec["speakers"], ensure_ascii=False),
            rec["summary_text"],
            rec["topics_text"],
        ),
    )
    for spk in rec["speakers"]:
        conn.execute(
            "INSERT OR IGNORE INTO work_speakers (data_path, speaker, speaker_fold) VALUES (?, ?, ?)",
            (dp, spk, _fold(spk)),
        )
    conn.execute(
        """
        INSERT INTO works_fts (
            data_path, title, project_name, keywords_text, speakers_text, summary_text, topics_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            dp,
            rec["title"],
            rec["project_name"],
            " ".join(rec["keywords"]),
            " ".join(rec["speakers"]),
            rec["summary_text"],
            rec["topics_text"],
        ),
    )
    if rec["segments"]:
        conn.executemany(
            """
            INSERT INTO segments_fts (
                data_path, segment_index, start_sec, end_sec, speaker, text
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    dp,
                    seg["segment_index"],
                    seg["start"],
                    seg["end"],
                    seg["speaker"],
                    seg["text"],
                )
                for seg in rec["segments"]
            ],
        )


def _load_topics_by_work() -> dict[str, str]:
    from .topic_mapper import topic_map_path

    map_file = topic_map_path()
    if not map_file.is_file():
        return {}
    raw = json_store._read(map_file, None)
    if not isinstance(raw, dict) or not isinstance(raw.get("works"), dict):
        return {}
    out: dict[str, str] = {}
    for dp, entry in raw["works"].items():
        if not isinstance(entry, dict) or not isinstance(entry.get("topics"), list):
            continue
        labels: list[str] = []
        for t in entry["topics"]:
            if not isinstance(t, dict):
                continue
            for key in ("topic", "anchor_keyword", "summary"):
                val = _clean_text(t.get(key))
                if val:
                    labels.append(val)
        if labels:
            out[_norm_key(Path(dp))] = " | ".join(labels)
    return out


def _loose_norm_key(raw: str) -> str:
    try:
        return os.path.normcase(str(Path(raw).resolve()))
    except OSError:
        return os.path.normcase(os.path.abspath(raw))


def remove_works_from_index(
    data_paths: list[str] | None = None,
    output_dirs: list[str] | None = None,
    *,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Remove trabalhos excluídos do índice SQLite FTS5 imediatamente."""
    dp_keys = {_loose_norm_key(p) for p in (data_paths or []) if type(p) is str and p.strip()}
    dp_keys.update(os.path.normcase(os.path.abspath(p)) for p in (data_paths or []) if type(p) is str and p.strip())
    dir_keys = {_loose_norm_key(d) for d in (output_dirs or []) if type(d) is str and d.strip()}
    dir_keys.update(os.path.normcase(os.path.abspath(d)) for d in (output_dirs or []) if type(d) is str and d.strip())
    if not dp_keys and not dir_keys:
        return {"ok": True, "removed": 0}

    resolved_db = db_path or index_path()
    if not resolved_db.is_file():
        return {"ok": True, "removed": 0}

    removed = 0
    with json_store.locked(resolved_db), closing(_connect(resolved_db)) as conn:
        _ensure_schema(conn)
        rows = conn.execute("SELECT data_path, output_dir FROM works").fetchall()
        with conn:
            for row in rows:
                row_dp = row["data_path"]
                row_dir = row["output_dir"]
                dp_norm = _loose_norm_key(row_dp)
                dir_norm = _loose_norm_key(row_dir)
                if dp_norm in dp_keys or dir_norm in dir_keys:
                    _delete_work(conn, row_dp)
                    removed += 1
    return {"ok": True, "removed": removed}


def sync_index(
    roots: list[Path] | None = None,
    *,
    db_path: Path | None = None,
    include_history: bool = True,
    topics_by_work: dict[str, str] | None = None,
) -> dict[str, int]:
    """Sincroniza incrementalmente o índice SQLite FTS5 a partir dos `.data.json`."""
    resolved_db = db_path or index_path()
    data_files = discover_data_files(roots, include_history=include_history)
    topic_lookup = topics_by_work if topics_by_work is not None else _load_topics_by_work()

    with json_store.locked(resolved_db), closing(_connect(resolved_db)) as conn:
        _ensure_schema(conn)
        existing_rows = {
            _norm_key(Path(row["data_path"])): dict(row)
            for row in conn.execute(
                "SELECT data_path, mtime_ns, size_bytes, content_sha256, topics_hash FROM works"
            ).fetchall()
        }

        discovered_keys: set[str] = set()
        indexed = 0
        skipped = 0
        removed = 0
        invalid = 0

        with conn:
            for data_file in data_files:
                key = _norm_key(data_file)
                discovered_keys.add(key)
                topics_text = topic_lookup.get(key, "")
                topics_hash = hashlib.sha256(topics_text.encode("utf-8")).hexdigest() if topics_text else ""
                try:
                    stat = data_file.stat()
                except OSError:
                    continue
                prev = existing_rows.get(key)
                if (
                    prev is not None
                    and prev["mtime_ns"] == int(stat.st_mtime_ns)
                    and prev["size_bytes"] == int(stat.st_size)
                    and prev["topics_hash"] == topics_hash
                ):
                    skipped += 1
                    continue

                try:
                    raw_bytes = data_file.read_bytes()
                except OSError:
                    continue
                sha = hashlib.sha256(raw_bytes).hexdigest()
                if (
                    prev is not None
                    and prev["content_sha256"] == sha
                    and prev["topics_hash"] == topics_hash
                ):
                    conn.execute(
                        "UPDATE works SET mtime_ns = ?, size_bytes = ? WHERE data_path = ?",
                        (int(stat.st_mtime_ns), int(stat.st_size), prev["data_path"]),
                    )
                    skipped += 1
                    continue

                rec = _extract_work_record(data_file, raw_bytes, topics_text=topics_text)
                if rec is None:
                    invalid += 1
                    continue
                _upsert_work(conn, rec, topics_hash)
                indexed += 1

            for key, prev in existing_rows.items():
                if key not in discovered_keys:
                    _delete_work(conn, prev["data_path"])
                    removed += 1

            total_works = conn.execute("SELECT COUNT(*) FROM works").fetchone()[0]

    return {
        "total_works": int(total_works),
        "indexed": indexed,
        "skipped": skipped,
        "removed": removed,
        "invalid": invalid,
    }


def build_fts_query(raw_query: str) -> str:
    """Converte entrada livre em consulta FTS5 segura (sem erro de sintaxe)."""
    cleaned = _clean_text(raw_query)
    if not cleaned:
        return ""
    tokens: list[str] = []
    for match in _TOKEN_RE.finditer(cleaned):
        phrase, word = match.groups()
        if phrase is not None:
            words = re.findall(r"[^\W_]+", phrase, flags=re.UNICODE)
            if words:
                escaped = " ".join(w.replace('"', "") for w in words)
                tokens.append(f'"{escaped}"')
        elif word is not None:
            escaped = word.replace('"', "")
            if escaped:
                tokens.append(f'"{escaped}"*')
    return " AND ".join(tokens)


def _split_highlight_parts(marked: str) -> list[dict[str, Any]]:
    if not marked:
        return []
    parts: list[dict[str, Any]] = []
    pos = 0
    while pos < len(marked):
        start = marked.find(_HL_START, pos)
        if start < 0:
            tail = marked[pos:]
            if tail:
                parts.append({"text": tail, "match": False})
            break
        if start > pos:
            parts.append({"text": marked[pos:start], "match": False})
        end = marked.find(_HL_END, start + 1)
        if end < 0:
            tail = marked[start + 1 :]
            if tail:
                parts.append({"text": tail, "match": True})
            break
        hit = marked[start + 1 : end]
        if hit:
            parts.append({"text": hit, "match": True})
        pos = end + 1
    return parts


def _plain_parts(text: str, limit: int = 220) -> list[dict[str, Any]]:
    trimmed = text.strip()
    if len(trimmed) > limit:
        trimmed = trimmed[: limit - 1].rstrip() + "…"
    return [{"text": trimmed, "match": False}] if trimmed else []


def _work_filter_params(
    *,
    project_id: str | None,
    speaker: str | None,
    date_from: str | None,
    date_to: str | None,
) -> tuple[Any, ...]:
    pid = project_id if project_id else "all"
    spk = _fold(speaker.strip()) if speaker and speaker.strip() else ""
    d_from = date_from.strip() if date_from and date_from.strip() else ""
    d_to = date_to.strip() if date_to and date_to.strip() else ""
    return (pid, pid, pid, pid, spk, f"%{spk}%", d_from, d_from, d_to, d_to)


_WORK_FILTER_SQL = """
    (? = 'all' OR (? = '__none__' AND w.project_id = '') OR (? NOT IN ('all', '__none__') AND w.project_id = ?))
    AND (? = '' OR EXISTS (SELECT 1 FROM work_speakers ws WHERE ws.data_path = w.data_path AND ws.speaker_fold LIKE ?))
    AND (? = '' OR (w.date_day != '' AND w.date_day >= ?))
    AND (? = '' OR (w.date_day != '' AND w.date_day <= ?))
"""


def search_works(
    query: str = "",
    *,
    roots: list[Path] | None = None,
    project_id: str | None = None,
    speaker: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 50,
    refresh: bool = True,
    db_path: Path | None = None,
    include_history: bool = True,
) -> dict[str, Any]:
    """Pesquisa instantânea FTS5 com filtros de Projeto, falante e período."""
    resolved_db = db_path or index_path()
    if refresh:
        sync_index(roots, db_path=resolved_db, include_history=include_history)

    t0 = time.perf_counter()
    safe_limit = max(1, min(int(limit), 200))
    fts_query = build_fts_query(query)
    speaker_filter = speaker.strip() if isinstance(speaker, str) else ""

    with closing(_connect(resolved_db)) as conn:
        _ensure_schema(conn)
        indexed_works = int(conn.execute("SELECT COUNT(*) FROM works").fetchone()[0])

        project_rows = conn.execute(
            "SELECT DISTINCT project_id, project_name FROM works WHERE project_id != '' ORDER BY project_name COLLATE NOCASE"
        ).fetchall()
        speaker_rows = conn.execute(
            "SELECT DISTINCT speaker FROM work_speakers WHERE speaker != '' ORDER BY speaker COLLATE NOCASE"
        ).fetchall()
        facets = {
            "projects": [{"id": r["project_id"], "name": r["project_name"] or r["project_id"]} for r in project_rows],
            "speakers": [r["speaker"] for r in speaker_rows],
        }

        where_params = _work_filter_params(
            project_id=project_id,
            speaker=speaker_filter,
            date_from=date_from,
            date_to=date_to,
        )

        hits: list[dict[str, Any]] = []
        matched_works_with_segments: set[str] = set()

        if fts_query:
            seg_sql = (
                """
                SELECT
                    s.data_path,
                    s.segment_index,
                    s.start_sec,
                    s.end_sec,
                    s.speaker,
                    snippet(segments_fts, 5, ?, ?, '…', 20) AS snippet_marked,
                    bm25(segments_fts) AS rank,
                    w.output_dir,
                    w.title,
                    w.created_at,
                    w.date_day,
                    w.duration_seconds,
                    w.project_id,
                    w.project_name,
                    w.keywords_json
                FROM segments_fts AS s
                JOIN works AS w ON w.data_path = s.data_path
                WHERE segments_fts MATCH ?
                  AND (? = '' OR s.speaker != '')
                  AND """
                + _WORK_FILTER_SQL
                + """
                ORDER BY rank ASC, w.date_day DESC, s.segment_index ASC
                LIMIT ?
                """
            )
            rows = conn.execute(
                seg_sql,
                (_HL_START, _HL_END, fts_query, speaker_filter, *where_params, safe_limit),
            ).fetchall()
            speaker_fold = _fold(speaker_filter) if speaker_filter else ""
            for row in rows:
                row_speaker = row["speaker"] or ""
                if speaker_fold and speaker_fold not in _fold(row_speaker):
                    continue
                matched_works_with_segments.add(row["data_path"])
                hits.append(
                    {
                        "kind": "segment",
                        "data_path": row["data_path"],
                        "output_dir": row["output_dir"],
                        "work_title": row["title"],
                        "created_at": row["created_at"],
                        "date_day": row["date_day"],
                        "duration_seconds": row["duration_seconds"],
                        "project_id": row["project_id"],
                        "project_name": row["project_name"],
                        "keywords": json.loads(row["keywords_json"]),
                        "segment_index": int(row["segment_index"]),
                        "start": float(row["start_sec"]),
                        "end": float(row["end_sec"]),
                        "speaker": row_speaker or None,
                        "snippet_parts": _split_highlight_parts(row["snippet_marked"] or ""),
                        "score": float(row["rank"]),
                    }
                )

            if len(hits) < safe_limit:
                work_sql = (
                    """
                    SELECT
                        wf.data_path,
                        snippet(works_fts, 5, ?, ?, '…', 20) AS summary_marked,
                        snippet(works_fts, 1, ?, ?, '…', 16) AS title_marked,
                        snippet(works_fts, 6, ?, ?, '…', 20) AS topics_marked,
                        bm25(works_fts) AS rank,
                        w.output_dir,
                        w.title,
                        w.created_at,
                        w.date_day,
                        w.duration_seconds,
                        w.project_id,
                        w.project_name,
                        w.keywords_json,
                        w.mention_first_ts_json,
                        w.summary_text,
                        w.topics_text
                    FROM works_fts AS wf
                    JOIN works AS w ON w.data_path = wf.data_path
                    WHERE works_fts MATCH ?
                      AND """
                    + _WORK_FILTER_SQL
                    + """
                    ORDER BY rank ASC, w.date_day DESC
                    LIMIT ?
                    """
                )
                rem = safe_limit - len(hits)
                work_rows = conn.execute(
                    work_sql,
                    (_HL_START, _HL_END, _HL_START, _HL_END, _HL_START, _HL_END, fts_query, *where_params, safe_limit),
                ).fetchall()
                folded_terms = [_fold(t.strip('"*')) for t in fts_query.split(" AND ")]
                for row in work_rows:
                    if len(hits) >= safe_limit or rem <= 0:
                        break
                    if row["data_path"] in matched_works_with_segments:
                        continue
                    mention_ts: dict[str, float] = json.loads(row["mention_first_ts_json"] or "{}")
                    jump_start = 0.0
                    for term in folded_terms:
                        for kw_lower, ts in mention_ts.items():
                            if term and term in _fold(kw_lower):
                                jump_start = float(ts)
                                break
                        if jump_start > 0.0:
                            break
                    parts = _split_highlight_parts(row["summary_marked"] or "")
                    if not any(p["match"] for p in parts):
                        parts = _split_highlight_parts(row["topics_marked"] or "")
                    if not any(p["match"] for p in parts):
                        parts = _split_highlight_parts(row["title_marked"] or "")
                    if not any(p["match"] for p in parts):
                        fallback_src = row["topics_text"] or row["summary_text"] or row["title"]
                        parts = _plain_parts(fallback_src)
                    hits.append(
                        {
                            "kind": "work",
                            "data_path": row["data_path"],
                            "output_dir": row["output_dir"],
                            "work_title": row["title"],
                            "created_at": row["created_at"],
                            "date_day": row["date_day"],
                            "duration_seconds": row["duration_seconds"],
                            "project_id": row["project_id"],
                            "project_name": row["project_name"],
                            "keywords": json.loads(row["keywords_json"]),
                            "segment_index": 0,
                            "start": jump_start,
                            "end": jump_start,
                            "speaker": None,
                            "snippet_parts": parts,
                            "score": float(row["rank"]),
                        }
                    )
                    rem -= 1
        else:
            # Sem termo textual: lista trabalhos/trechos pelos filtros ativos.
            filter_sql = (
                """
                SELECT
                    w.data_path, w.output_dir, w.title, w.created_at, w.date_day,
                    w.duration_seconds, w.project_id, w.project_name, w.keywords_json,
                    w.summary_text, w.speakers_json
                FROM works AS w
                WHERE """
                + _WORK_FILTER_SQL
                + """
                ORDER BY w.date_day DESC, w.title COLLATE NOCASE ASC
                LIMIT ?
                """
            )
            rows = conn.execute(filter_sql, (*where_params, safe_limit)).fetchall()
            for row in rows:
                seg_row = None
                if speaker_filter:
                    seg_candidates = conn.execute(
                        "SELECT segment_index, start_sec, end_sec, speaker, text FROM segments_fts WHERE data_path = ? ORDER BY segment_index ASC",
                        (row["data_path"],),
                    ).fetchall()
                    sf = _fold(speaker_filter)
                    seg_row = next((c for c in seg_candidates if sf in _fold(c["speaker"] or "")), None)
                if seg_row is None:
                    seg_row = conn.execute(
                        "SELECT segment_index, start_sec, end_sec, speaker, text FROM segments_fts WHERE data_path = ? ORDER BY segment_index ASC LIMIT 1",
                        (row["data_path"],),
                    ).fetchone()
                snippet_src = (
                    seg_row["text"]
                    if seg_row is not None
                    else (row["summary_text"] or row["title"])
                )
                hits.append(
                    {
                        "kind": "segment" if seg_row is not None else "work",
                        "data_path": row["data_path"],
                        "output_dir": row["output_dir"],
                        "work_title": row["title"],
                        "created_at": row["created_at"],
                        "date_day": row["date_day"],
                        "duration_seconds": row["duration_seconds"],
                        "project_id": row["project_id"],
                        "project_name": row["project_name"],
                        "keywords": json.loads(row["keywords_json"]),
                        "segment_index": int(seg_row["segment_index"]) if seg_row is not None else 0,
                        "start": float(seg_row["start_sec"]) if seg_row is not None else 0.0,
                        "end": float(seg_row["end_sec"]) if seg_row is not None else 0.0,
                        "speaker": (seg_row["speaker"] or None) if seg_row is not None else None,
                        "snippet_parts": _plain_parts(snippet_src),
                        "score": 0.0,
                    }
                )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "ok": True,
        "query": query,
        "elapsed_ms": elapsed_ms,
        "indexed_works": indexed_works,
        "facets": facets,
        "hits": hits,
        "total_hits": len(hits),
    }
