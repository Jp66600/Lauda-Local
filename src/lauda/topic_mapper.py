"""Mapeamento temático local ("Onde foi falado de quê") com modelo de texto dedicado (GI-48)."""

from __future__ import annotations

import http.client
import json
import os
import re
import threading
import unicodedata
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import json_store, ollama_runtime, profile, search_index, summarize
from . import projects as project_store
from .config import JobOptions

_TOPIC_SYSTEM_PROMPT = (
    "Você é um analista que identifica temas e assuntos discutidos em trechos de "
    "transcrições em português do Brasil. Responda SOMENTE com um objeto JSON válido, "
    "sem texto antes ou depois."
)

_TOPIC_SCHEMA_HINT = (
    '{"temas": [{"tema": "Nome curto do assunto (2 a 5 palavras)", '
    '"ancora": "keyword âncora do projeto ou vazio", '
    '"inicio": "MM:SS", '
    '"fim": "MM:SS", '
    '"resumo": "1 frase objetiva sobre o que foi dito"}]}'
)

_CHUNK_MAX_CHARS = 2800
_REQUEST_TIMEOUT = 120.0
_EMBED_ONLY_PREFIXES = (
    "nomic-embed",
    "mxbai-embed",
    "bge-",
    "all-minilm",
    "snowflake-arctic-embed",
    "embeddinggemma",
)
_LIGHTWEIGHT_PREFERENCE = (
    "qwen3:0.6b",
    "qwen3:1.7b",
    "llama3.2:1b",
    "gemma3:1b",
    "qwen2.5:0.5b",
    "qwen2.5:1.5b",
    "qwen2.5:3b",
    "llama3.2:3b",
    "qwen3:4b",
    "gemma3:4b",
    "phi3",
    "qwen3:8b",
)


def topic_map_path() -> Path:
    """Caminho do mapa temático persistido no perfil ativo."""
    base = Path(os.environ.get("LAUDA_PROFILE_DIR", str(profile.DATA_DIR)))
    return base / "topic_map.json"


def _empty_map() -> dict[str, Any]:
    return {"version": 1, "model": "", "updated_at": "", "works": {}}


def _fold(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    without_marks = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", without_marks).strip().casefold()


def _normalize_topic_key(topic: str, anchor: str | None = None) -> str:
    base = anchor.strip() if anchor and anchor.strip() and _fold(anchor) in _fold(topic) else topic
    folded = _fold(base)
    cleaned = re.sub(r"[^\w\s]", " ", folded, flags=re.UNICODE)
    return re.sub(r"\s+", " ", cleaned).strip()


def _clock(seconds: float) -> str:
    total = max(0, round(seconds))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _parse_clock(value: Any, fallback: float) -> float:
    if isinstance(value, int | float):
        return max(0.0, float(value))
    if type(value) is not str:
        return fallback
    text = value.strip().strip("[]")
    if not text:
        return fallback
    if re.fullmatch(r"\d+(?:\.\d+)?", text):
        return max(0.0, float(text))
    parts = text.split(":")
    if len(parts) in (2, 3) and all(p.isdigit() for p in parts):
        nums = [int(p) for p in parts]
        if len(nums) == 2:
            return float(nums[0] * 60 + nums[1])
        return float(nums[0] * 3600 + nums[1] * 60 + nums[2])
    return fallback


def _is_chat_capable_model(name: str) -> bool:
    low = name.strip().lower().split("/")[-1]
    return not any(low.startswith(prefix) for prefix in _EMBED_ONLY_PREFIXES)


def pick_topic_model(
    options: JobOptions,
    names: list[str],
    requested_model: str | None = None,
) -> tuple[str | None, str]:
    """Escolhe modelo de texto dedicado já instalado, sem jamais baixar modelos."""
    chat_names = [n for n in names if _is_chat_capable_model(n)]
    explicit = (requested_model or options.ollama_topic_model or "").strip()
    if explicit:
        resolved = summarize._resolve_model(explicit, chat_names)
        if resolved:
            return resolved, "ok"
        if summarize._resolve_model(explicit, names):
            return None, (
                f"O modelo '{explicit}' é apenas de embeddings e não gera temas via chat. "
                "Escolha um modelo leve de texto instalado (ex.: qwen3:0.6b)."
            )
        return None, (
            f"O modelo dedicado de texto '{explicit}' não está instalado no Ollama "
            f"(disponíveis: {', '.join(chat_names) or 'nenhum'}). "
            "Instale-o em Configurações → Modelos ou escolha um modelo instalado."
        )

    for preferred in _LIGHTWEIGHT_PREFERENCE:
        if resolved := summarize._resolve_model(preferred, chat_names):
            return resolved, "ok"

    for fallback_attr in (options.ollama_fallback_model, options.ollama_model):
        if fallback_attr and (resolved := summarize._resolve_model(fallback_attr, chat_names)):
            return resolved, "ok"

    if chat_names:
        return chat_names[0], "ok"
    return None, (
        "Ollama está no ar, mas nenhum modelo de texto compatível está instalado "
        f"(disponíveis: {', '.join(names) or 'nenhum'})."
    )


def _chunk_segments(segments: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    if not segments:
        return []
    chunks: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    current_chars = 0
    for seg in segments:
        spk = f"{seg['speaker']}: " if seg.get("speaker") else ""
        line = f"[{_clock(seg['start'])}] {spk}{seg['text']}"
        line_len = len(line) + 1
        if current and current_chars + line_len > _CHUNK_MAX_CHARS:
            chunks.append(current)
            current = [seg]
            current_chars = line_len
        else:
            current.append(seg)
            current_chars += line_len
    if current:
        chunks.append(current)
    return chunks


def _chat_topics(
    options: JobOptions,
    model: str,
    prompt: str,
    *,
    timeout: float = _REQUEST_TIMEOUT,
) -> dict[str, Any]:
    url = summarize._safe_url(options.ollama_host, "/api/chat")
    think_val = summarize._think_value("off", model)
    body: dict[str, Any] = {
        "model": model,
        "stream": False,
        "format": "json",
        "think": think_val,
        "options": {
            "temperature": 0.1,
            "num_thread": options.effective_cpu_threads,
        },
        "messages": [
            {"role": "system", "content": _TOPIC_SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
        "keep_alive": "1m",
    }
    if options.ollama_num_ctx:
        body["options"]["num_ctx"] = options.ollama_num_ctx
    if options.effective_ollama_device == "cpu":
        body["options"]["num_gpu"] = 0

    request = urllib.request.Request(  # noqa: S310
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    req_timeout = float(options.ollama_timeout or timeout)
    req_timeout = max(5.0, min(req_timeout, 300.0))
    with urllib.request.urlopen(request, timeout=req_timeout) as response:  # noqa: S310
        raw_bytes = response.read(16 * 1024 * 1024)
    payload = json.loads(raw_bytes.decode("utf-8", errors="replace"))
    if not isinstance(payload, dict):
        raise ValueError("Resposta inválida do Ollama.")
    content = (payload.get("message") or {}).get("content", "")
    if not isinstance(content, str) or not content.strip():
        raise ValueError("O modelo devolveu resposta vazia.")
    return summarize._parse_json_block(content)


def _match_anchor_keyword(
    raw_anchor: str,
    topic_label: str,
    excerpt: str,
    keywords: list[str],
) -> str | None:
    if not keywords:
        return None
    by_fold = {_fold(kw): kw for kw in keywords if kw.strip()}
    if raw_anchor:
        folded_anchor = _fold(raw_anchor)
        if folded_anchor in by_fold:
            return by_fold[folded_anchor]
    combined = _fold(f"{topic_label} {excerpt}")
    for kw_fold, kw_orig in by_fold.items():
        if kw_fold and kw_fold in combined:
            return kw_orig
    return None


def _snap_to_segments(
    chunk_segments: list[dict[str, Any]],
    start_sec: float,
    end_sec: float,
) -> tuple[float, float, str | None, str]:
    if not chunk_segments:
        return start_sec, max(start_sec, end_sec), None, ""
    c_start = chunk_segments[0]["start"]
    c_end = chunk_segments[-1]["end"]
    clamped_start = max(c_start, min(c_end, start_sec))
    clamped_end = max(clamped_start, min(c_end, end_sec if end_sec >= clamped_start else clamped_start))
    overlapping = [
        seg
        for seg in chunk_segments
        if seg["end"] >= clamped_start - 0.5 and seg["start"] <= clamped_end + 0.5
    ]
    if not overlapping:
        nearest = min(chunk_segments, key=lambda seg: abs(seg["start"] - clamped_start))
        overlapping = [nearest]
    first_seg = overlapping[0]
    last_seg = overlapping[-1]
    speaker = next((s["speaker"] for s in overlapping if s.get("speaker")), None) or None
    excerpt = " ".join(s["text"] for s in overlapping[:3]).strip()
    if len(excerpt) > 240:
        excerpt = excerpt[:239].rstrip() + "…"
    return float(first_seg["start"]), float(max(first_seg["start"], last_seg["end"])), speaker, excerpt


def _load_project_keywords_by_id() -> dict[str, list[str]]:
    try:
        lib = project_store.load()
    except Exception:
        return {}
    out: dict[str, list[str]] = {}
    for proj in lib.get("projects", []):
        if isinstance(proj, dict) and type(proj.get("id")) is str:
            kws = [str(k).strip() for k in (proj.get("keywords") or []) if str(k).strip()]
            if kws:
                out[proj["id"]] = kws
    return out


def _extract_work_topics(
    rec: dict[str, Any],
    options: JobOptions,
    model: str,
    *,
    extra_keywords: list[str] | None = None,
    cancel: threading.Event | None = None,
) -> list[dict[str, Any]]:
    segments = rec.get("segments") or []
    if not segments:
        return []
    keywords: list[str] = []
    seen_kw: set[str] = set()
    for kw in [*(rec.get("keywords") or []), *(extra_keywords or [])]:
        clean = str(kw).strip()
        if clean and _fold(clean) not in seen_kw:
            seen_kw.add(_fold(clean))
            keywords.append(clean)
    project_name = rec.get("project_name") or ""
    chunks = _chunk_segments(segments)
    extracted: list[dict[str, Any]] = []
    seen_entries: set[tuple[str, int]] = set()

    for chunk in chunks:
        if cancel is not None and cancel.is_set():
            raise InterruptedError("Mapeamento cancelado.")
        chunk_lines = [
            f"[{_clock(seg['start'])}] {seg['speaker'] + ': ' if seg.get('speaker') else ''}{seg['text']}"
            for seg in chunk
        ]
        anchors_block = (
            f"Projeto: {project_name}. Keywords âncora: {', '.join(keywords[:30])}.\n"
            if keywords or project_name
            else ""
        )
        prompt = (
            f"Identifique os principais assuntos/temas falados neste trecho de '{rec['title']}'.\n"
            f"{anchors_block}"
            f"Use horários no formato MM:SS presentes no texto. Responda somente no formato {_TOPIC_SCHEMA_HINT}\n\n"
            "TRECHO:\n" + "\n".join(chunk_lines)
        )
        parsed = _chat_topics(options, model, prompt)
        raw_topics = parsed.get("temas") or parsed.get("topics") or []
        if not isinstance(raw_topics, list):
            continue
        c_start = float(chunk[0]["start"])
        c_end = float(chunk[-1]["end"])
        for item in raw_topics[:8]:
            if not isinstance(item, dict):
                continue
            topic_label = str(item.get("tema") or item.get("topic") or "").strip()
            if not topic_label:
                continue
            if len(topic_label) > 96:
                topic_label = topic_label[:95].rstrip() + "…"
            raw_anchor = str(item.get("ancora") or item.get("anchor") or "").strip()
            summary = str(item.get("resumo") or item.get("summary") or "").strip()
            if len(summary) > 260:
                summary = summary[:259].rstrip() + "…"
            raw_start = _parse_clock(item.get("inicio") if "inicio" in item else item.get("start"), c_start)
            raw_end = _parse_clock(item.get("fim") if "fim" in item else item.get("end"), max(raw_start, c_start))
            if raw_start > c_end + 5.0:
                raw_start = c_start
            if raw_end < raw_start:
                raw_end = raw_start
            start_s, end_s, speaker, excerpt = _snap_to_segments(chunk, raw_start, raw_end)
            anchor = _match_anchor_keyword(raw_anchor, topic_label, excerpt, keywords)
            dedupe_key = (_normalize_topic_key(topic_label, anchor), round(start_s))
            if dedupe_key in seen_entries or not dedupe_key[0]:
                continue
            seen_entries.add(dedupe_key)
            extracted.append(
                {
                    "topic": topic_label,
                    "anchor_keyword": anchor,
                    "start": start_s,
                    "end": end_s,
                    "speaker": speaker,
                    "excerpt": excerpt,
                    "summary": summary or excerpt,
                }
            )
    return extracted


def aggregate_topic_map(
    raw_map: dict[str, Any],
    *,
    project_id: str | None = None,
    query: str | None = None,
) -> dict[str, Any]:
    """Agrega menções temáticas entre múltiplos trabalhos ('onde foi falado de quê')."""
    raw_works = raw_map.get("works")
    works_dict: dict[str, Any] = raw_works if isinstance(raw_works, dict) else {}
    query_fold = _fold(query) if query and query.strip() else ""
    groups: dict[str, dict[str, Any]] = {}
    valid_works = 0

    for dp, work in works_dict.items():
        if not isinstance(work, dict):
            continue
        if not Path(dp).is_file():
            continue
        w_pid = str(work.get("project_id") or "")
        if project_id == "__none__" and w_pid:
            continue
        if project_id and project_id not in ("all", "__none__") and w_pid != project_id:
            continue
        valid_works += 1
        raw_topics = work.get("topics")
        topics_list: list[Any] = raw_topics if isinstance(raw_topics, list) else []
        for item in topics_list:
            if not isinstance(item, dict):
                continue
            topic_label = str(item.get("topic") or "").strip()
            if not topic_label:
                continue
            anchor = item.get("anchor_keyword") or None
            if query_fold:
                searchable = _fold(
                    f"{topic_label} {anchor or ''} {item.get('summary') or ''} {item.get('excerpt') or ''} {work.get('work_title') or ''}"
                )
                if query_fold not in searchable:
                    continue
            norm_key = _normalize_topic_key(topic_label, anchor)
            if not norm_key:
                continue
            grp = groups.setdefault(
                norm_key,
                {
                    "normalized_key": norm_key,
                    "labels": {},
                    "anchor_keyword": anchor,
                    "work_paths": set(),
                    "projects_by_id": {},
                    "mentions": [],
                },
            )
            grp["labels"][topic_label] = grp["labels"].get(topic_label, 0) + 1
            if not grp["anchor_keyword"] and anchor:
                grp["anchor_keyword"] = anchor
            grp["work_paths"].add(dp)
            if w_pid:
                grp["projects_by_id"][w_pid] = str(work.get("project_name") or w_pid)
            grp["mentions"].append(
                {
                    "data_path": dp,
                    "output_dir": str(work.get("output_dir") or ""),
                    "work_title": str(work.get("work_title") or Path(dp).stem),
                    "created_at": str(work.get("created_at") or ""),
                    "date_day": str(work.get("date_day") or ""),
                    "project_id": w_pid,
                    "project_name": str(work.get("project_name") or ""),
                    "start": float(item.get("start", 0.0) or 0.0),
                    "end": float(item.get("end", 0.0) or 0.0),
                    "speaker": item.get("speaker") or None,
                    "excerpt": str(item.get("excerpt") or ""),
                    "summary": str(item.get("summary") or ""),
                    "raw_topic": topic_label,
                }
            )

    topics_out: list[dict[str, Any]] = []
    for grp in groups.values():
        canonical = max(grp["labels"].items(), key=lambda pair: (pair[1], len(pair[0])))[0]
        if grp["anchor_keyword"] and _fold(grp["anchor_keyword"]) == grp["normalized_key"]:
            canonical = grp["anchor_keyword"]
        mentions = sorted(
            grp["mentions"],
            key=lambda m: (m["date_day"], m["work_title"], -m["start"]),
            reverse=True,
        )
        topics_out.append(
            {
                "topic": canonical,
                "normalized_key": grp["normalized_key"],
                "anchor_keyword": grp["anchor_keyword"],
                "work_count": len(grp["work_paths"]),
                "mention_count": len(mentions),
                "projects": [
                    {"id": pid, "name": pname}
                    for pid, pname in sorted(grp["projects_by_id"].items(), key=lambda x: x[1].casefold())
                ],
                "mentions": mentions,
            }
        )

    topics_out.sort(key=lambda t: (-t["work_count"], -t["mention_count"], t["topic"].casefold()))
    return {
        "ok": True,
        "model": str(raw_map.get("model") or ""),
        "updated_at": str(raw_map.get("updated_at") or ""),
        "works_count": valid_works,
        "topics_count": len(topics_out),
        "topics": topics_out,
    }


def get_topic_map(
    *,
    project_id: str | None = None,
    query: str | None = None,
    map_path: Path | None = None,
) -> dict[str, Any]:
    """Lê o mapa temático salvo em disco (100% offline, sem chamar o Ollama)."""
    target = map_path or topic_map_path()
    raw = json_store.read(target, _empty_map())
    if not isinstance(raw, dict) or raw.get("version") != 1:
        raw = _empty_map()
    return aggregate_topic_map(raw, project_id=project_id, query=query)


def build_topic_map(
    roots: list[Path] | None,
    options: JobOptions,
    *,
    topic_model: str | None = None,
    force: bool = False,
    cancel: threading.Event | None = None,
    progress: Callable[[float | None, str], None] | None = None,
    db_path: Path | None = None,
    map_path: Path | None = None,
    include_history: bool = True,
) -> dict[str, Any]:
    """Processa trabalhos já transcritos com modelo de texto dedicado no Ollama (opt-in)."""
    target_map = map_path or topic_map_path()
    data_files = search_index.discover_data_files(roots, include_history=include_history)
    if not data_files:
        return {
            **aggregate_topic_map(_empty_map()),
            "processed_works": 0,
            "skipped_works": 0,
            "message": "Nenhuma transcrição encontrada para mapear.",
        }

    saved = json_store.read(target_map, _empty_map())
    if not isinstance(saved, dict) or saved.get("version") != 1 or not isinstance(saved.get("works"), dict):
        saved = _empty_map()
    works_cache: dict[str, Any] = dict(saved["works"])

    records: list[dict[str, Any]] = []
    for df in data_files:
        try:
            raw_bytes = df.read_bytes()
        except OSError:
            continue
        rec = search_index._extract_work_record(df, raw_bytes)
        if rec is not None and rec["segments"]:
            records.append(rec)

    if not records:
        return {
            **aggregate_topic_map(saved),
            "processed_works": 0,
            "skipped_works": 0,
            "message": "Nenhum trabalho com trechos de transcrição disponíveis.",
        }

    requested_model = (topic_model or options.ollama_topic_model or "").strip()

    def _is_cached(rec: dict[str, Any], chosen_model: str | None) -> bool:
        entry = works_cache.get(rec["data_path"])
        if not isinstance(entry, dict):
            return False
        if entry.get("content_sha256") != rec["content_sha256"]:
            return False
        if chosen_model and entry.get("model_used") != chosen_model:
            return False
        return isinstance(entry.get("topics"), list)

    pending_unknown = [r for r in records if force or not _is_cached(r, requested_model or None)]
    if not pending_unknown and not force:
        # Todos os trabalhos já estão em cache atual: sincroniza índice e retorna offline.
        topics_by_work = _topics_lookup(works_cache)
        search_index.sync_index(roots, db_path=db_path, include_history=include_history, topics_by_work=topics_by_work)
        result = aggregate_topic_map(saved)
        result.update(
            {
                "processed_works": 0,
                "skipped_works": len(records),
                "message": "Mapa temático já está atualizado com todas as transcrições.",
            }
        )
        return result

    ok, proc = summarize.ensure_ollama(options, cancel=cancel) if cancel is not None else summarize.ensure_ollama(options)
    if cancel is not None and cancel.is_set():
        summarize.stop_ollama(proc)
        return {"ok": False, "cancelled": True, "message": "Mapeamento temático cancelado."}
    if not ok:
        reason = ollama_runtime.human_unavailable_reason(options)
        return {
            "ok": False,
            "available": False,
            "error": reason,
            "reason": reason,
        }
    chosen_model: str | None = None
    try:
        names, motivo = summarize.list_models(options)
        if names is None:
            return {
                "ok": False,
                "available": False,
                "error": motivo,
                "reason": motivo,
            }
        chosen_model, pick_reason = pick_topic_model(options, names, requested_model=requested_model)
        if chosen_model is None:
            return {
                "ok": False,
                "available": False,
                "error": pick_reason,
                "reason": pick_reason,
            }

        to_process = [r for r in records if force or not _is_cached(r, chosen_model)]
        skipped = len(records) - len(to_process)
        processed = 0
        errors: list[str] = []

        proj_keywords_by_id = _load_project_keywords_by_id()

        for idx, rec in enumerate(to_process):
            if cancel is not None and cancel.is_set():
                return {"ok": False, "cancelled": True, "message": "Mapeamento temático cancelado."}
            if progress is not None:
                progress(
                    idx / max(1, len(to_process)),
                    f"Mapeando temas ({idx + 1}/{len(to_process)}) com {chosen_model}: {rec['title']}",
                )
            try:
                topics = _extract_work_topics(
                    rec,
                    options,
                    chosen_model,
                    extra_keywords=proj_keywords_by_id.get(rec.get("project_id") or "", []),
                    cancel=cancel,
                )
            except InterruptedError:
                return {"ok": False, "cancelled": True, "message": "Mapeamento temático cancelado."}
            except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
                return {
                    "ok": False,
                    "available": False,
                    "error": f"Falha de comunicação com Ollama ({chosen_model}): {exc}",
                    "reason": str(exc),
                }
            except ValueError as exc:
                errors.append(f"{rec['title']}: {exc}")
                continue

            works_cache[rec["data_path"]] = {
                "data_path": rec["data_path"],
                "output_dir": rec["output_dir"],
                "content_sha256": rec["content_sha256"],
                "work_title": rec["title"],
                "created_at": rec["created_at"],
                "date_day": rec["date_day"],
                "project_id": rec["project_id"],
                "project_name": rec["project_name"],
                "model_used": chosen_model,
                "topics": topics,
            }
            processed += 1
            now_iso = datetime.now(UTC).isoformat()
            snapshot = {
                "version": 1,
                "model": chosen_model,
                "updated_at": now_iso,
                "works": works_cache,
            }

            def _save_snapshot(_old: Any, snap: dict[str, Any] = snapshot) -> dict[str, Any]:
                return snap

            json_store.update(target_map, _empty_map(), _save_snapshot)
    finally:
        if proc is not None:
            summarize.stop_ollama(proc)
        elif chosen_model and options.ollama_unload:
            ollama_runtime.unload(options, chosen_model)

    final_raw = json_store.read(target_map, _empty_map())
    if not isinstance(final_raw, dict):
        final_raw = _empty_map()
    if not to_process:
        final_raw = {
            "version": 1,
            "model": chosen_model,
            "updated_at": datetime.now(UTC).isoformat(),
            "works": works_cache,
        }

        def _save_final(_old: Any, snap: dict[str, Any] = final_raw) -> dict[str, Any]:
            return snap

        json_store.update(target_map, _empty_map(), _save_final)

    search_index.sync_index(
        roots,
        db_path=db_path,
        include_history=include_history,
        topics_by_work=_topics_lookup(works_cache),
    )

    if progress is not None:
        progress(1.0, f"Mapa temático atualizado ({processed} trabalho(s) analisado(s)).")

    aggregated = aggregate_topic_map(final_raw)
    aggregated.update(
        {
            "processed_works": processed,
            "skipped_works": skipped,
            "errors": errors,
            "message": (
                f"Mapa temático atualizado com {chosen_model}: "
                f"{aggregated['topics_count']} assunto(s) em {aggregated['works_count']} trabalho(s)."
            ),
        }
    )
    return aggregated


def _topics_lookup(works_cache: dict[str, Any]) -> dict[str, str]:
    out: dict[str, str] = {}
    for dp, entry in works_cache.items():
        if not isinstance(entry, dict) or not isinstance(entry.get("topics"), list):
            continue
        labels: list[str] = []
        for t in entry["topics"]:
            if not isinstance(t, dict):
                continue
            for key in ("topic", "anchor_keyword", "summary"):
                val = search_index._clean_text(t.get(key))
                if val:
                    labels.append(val)
        if labels:
            out[search_index._norm_key(Path(dp))] = " | ".join(labels)
    return out


def remove_works_from_topic_map(
    data_paths: list[str] | None = None,
    output_dirs: list[str] | None = None,
    *,
    map_path: Path | None = None,
) -> int:
    """Remove trabalhos excluídos do cache de mapa temático quando existir."""
    target_map = map_path or topic_map_path()
    if not target_map.is_file():
        return 0
    dp_keys = {search_index._loose_norm_key(p) for p in (data_paths or []) if type(p) is str and p.strip()}
    dir_keys = {search_index._loose_norm_key(d) for d in (output_dirs or []) if type(d) is str and d.strip()}
    if not dp_keys and not dir_keys:
        return 0

    removed = 0

    def _prune(raw: Any) -> Any:
        nonlocal removed
        if not isinstance(raw, dict) or not isinstance(raw.get("works"), dict):
            return raw
        kept: dict[str, Any] = {}
        for dp, entry in raw["works"].items():
            dp_norm = search_index._loose_norm_key(dp)
            work_dir_norm = search_index._loose_norm_key(search_index._resolve_work_dir(Path(dp)))
            if dp_norm in dp_keys or work_dir_norm in dir_keys:
                removed += 1
                continue
            kept[dp] = entry
        if removed == 0:
            return raw
        return {**raw, "works": kept}

    json_store.update(target_map, _empty_map(), _prune)
    return removed
