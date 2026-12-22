"""Exportação consolidada por Projeto ("Dossiê do Projeto") em Markdown, DOCX e PDF (GI-79 / RUN-75)."""

from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from . import json_store, projects, search_index
from .pdf_writer import render_dossier_pdf
from .speech_export import (
    _docx_heading,
    _docx_run,
    _format_spoken_duration,
    _md_escape,
    human_clock,
    pack_docx,
)

DOSSIER_FORMATS = ("md", "docx", "pdf")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _validate_date_bound(value: Any, label: str) -> str | None:
    if value is None or value == "":
        return None
    if type(value) is not str:
        raise ValueError(f"{label} inválida (use AAAA-MM-DD).")
    cleaned = value.strip()
    if not cleaned:
        return None
    if not _DATE_RE.fullmatch(cleaned):
        raise ValueError(f"{label} inválida (use AAAA-MM-DD).")
    try:
        date.fromisoformat(cleaned)
    except ValueError as exc:
        raise ValueError(f"{label} inválida.") from exc
    return cleaned


def _format_day_br(day_iso: str) -> str:
    try:
        return date.fromisoformat(day_iso).strftime("%d/%m/%Y")
    except ValueError:
        return day_iso


def _parse_work_datetime(raw: dict[str, Any], data_path: Path) -> tuple[str, str, str, float]:
    """Extrai `(date_iso, date_day, date_display, sort_ts)` de um `.data.json`."""
    processing = raw.get("processing")
    source = raw.get("source")
    candidates: list[str] = []
    if isinstance(processing, dict) and type(processing.get("finished_at")) is str:
        candidates.append(processing["finished_at"].strip())
    if isinstance(source, dict) and type(source.get("modified_at")) is str:
        candidates.append(source["modified_at"].strip())

    for raw_dt in candidates:
        if not raw_dt:
            continue
        try:
            dt = datetime.fromisoformat(raw_dt)
            ts = dt.timestamp() if dt.tzinfo is not None else dt.replace(tzinfo=UTC).timestamp()
            day = dt.date().isoformat()
            display = dt.strftime("%d/%m/%Y") if (dt.hour, dt.minute, dt.second) == (0, 0, 0) else dt.strftime("%d/%m/%Y %H:%M")
            return raw_dt, day, display, ts
        except ValueError:
            if _DATE_RE.match(raw_dt[:10]):
                day = raw_dt[:10]
                try:
                    dt_day = datetime.fromisoformat(day)
                    return raw_dt, day, dt_day.strftime("%d/%m/%Y"), dt_day.replace(tzinfo=UTC).timestamp()
                except ValueError:
                    continue

    stat_mtime = data_path.stat().st_mtime
    dt_fallback = datetime.fromtimestamp(stat_mtime, tz=UTC)
    return dt_fallback.isoformat(), dt_fallback.date().isoformat(), dt_fallback.strftime("%d/%m/%Y"), stat_mtime


def _clean_str_list(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for item in raw:
        if type(item) is str and item.strip():
            out.append(item.strip())
    return out


def _work_title(raw: dict[str, Any], data_path: Path) -> str:
    subject = raw.get("subject")
    if type(subject) is str and subject.strip():
        return subject.strip()
    file_stem = raw.get("file_stem")
    if type(file_stem) is str and file_stem.strip():
        return file_stem.strip()
    source = raw.get("source")
    if isinstance(source, dict) and type(source.get("name")) is str and source["name"].strip():
        stem = Path(source["name"].strip()).stem.strip()
        return stem or source["name"].strip()
    return data_path.name[:-len(".data.json")]


def _work_speakers(raw: dict[str, Any], speaker_map: dict[str, str]) -> list[dict[str, Any]]:
    raw_segments = raw.get("segments")
    if not isinstance(raw_segments, list):
        return []
    totals: dict[str, float] = {}
    order: list[str] = []
    for seg in raw_segments:
        if not isinstance(seg, dict):
            continue
        raw_spk = seg.get("speaker")
        if type(raw_spk) is not str or not raw_spk.strip():
            continue
        display = speaker_map.get(raw_spk.strip(), raw_spk.strip())
        start = float(seg.get("start", 0.0) or 0.0)
        end = float(seg.get("end", start) or start)
        dur = max(0.0, end - start)
        if display not in totals:
            totals[display] = 0.0
            order.append(display)
        totals[display] += dur

    total_spoken = sum(totals.values())
    return [
        {
            "display": disp,
            "seconds": round(totals[disp], 3),
            "ratio": round(totals[disp] / total_spoken, 4) if total_spoken > 0 else 0.0,
        }
        for disp in order
    ]


def _work_mentions(
    raw: dict[str, Any],
    effective_project: dict[str, Any],
    speaker_map: dict[str, str],
) -> list[dict[str, Any]]:
    raw_mentions = raw.get("project_mentions")
    if isinstance(raw_mentions, list):
        parsed: list[dict[str, Any]] = []
        for item in raw_mentions:
            if not isinstance(item, dict):
                continue
            kw = item.get("keyword")
            count = item.get("count")
            if type(kw) is not str or not kw.strip() or type(count) is not int or count <= 0:
                continue
            raw_ts = item.get("timestamps")
            timestamps = [
                round(float(ts), 3)
                for ts in (raw_ts if isinstance(raw_ts, list) else [])
                if isinstance(ts, (int, float))
            ]
            raw_occs = item.get("occurrences")
            occurrences: list[dict[str, Any]] = []
            for occ in raw_occs if isinstance(raw_occs, list) else []:
                if not isinstance(occ, dict):
                    continue
                spk = occ.get("speaker")
                spk_clean = speaker_map.get(spk.strip(), spk.strip()) if type(spk) is str and spk.strip() else None
                occurrences.append(
                    {
                        "start": round(float(occ.get("start", 0.0) or 0.0), 3),
                        "end": round(float(occ.get("end", 0.0) or 0.0), 3),
                        "speaker": spk_clean,
                        "count": int(occ.get("count", 1)) if type(occ.get("count")) is int else 1,
                        "excerpt": str(occ.get("excerpt") or "").strip(),
                    }
                )
            parsed.append(
                {
                    "keyword": kw.strip(),
                    "count": count,
                    "timestamps": timestamps,
                    "occurrences": occurrences,
                }
            )
        return parsed

    raw_segments = raw.get("segments")
    if isinstance(raw_segments, list) and raw_segments and effective_project.get("keywords"):
        detected = projects.detect_keyword_mentions(raw_segments, effective_project)
        for item in detected:
            for occ in item.get("occurrences") or []:
                spk = occ.get("speaker")
                if type(spk) is str and spk.strip():
                    occ["speaker"] = speaker_map.get(spk.strip(), spk.strip())
        return detected
    return []


def _extract_summary_block(raw: dict[str, Any]) -> dict[str, Any]:
    raw_sum = raw.get("summary")
    if not isinstance(raw_sum, dict) or not raw_sum.get("available"):
        return {
            "available": False,
            "style": None,
            "template_name": None,
            "summary": "",
            "topics": [],
            "action_items": [],
            "decisions": [],
            "quotes": [],
        }
    text = raw_sum.get("summary")
    summary_text = text.strip() if type(text) is str else ""
    topics = _clean_str_list(raw_sum.get("topics"))
    action_items = _clean_str_list(raw_sum.get("action_items"))
    decisions = _clean_str_list(raw_sum.get("decisions"))
    quotes = _clean_str_list(raw_sum.get("quotes"))
    style_raw = raw_sum.get("style")
    template_raw = raw_sum.get("template_name")
    style = style_raw.strip() if isinstance(style_raw, str) and style_raw.strip() else None
    template_name = template_raw.strip() if isinstance(template_raw, str) and template_raw.strip() else None
    available = bool(summary_text or topics or action_items or decisions or quotes)
    return {
        "available": available,
        "style": style,
        "template_name": template_name,
        "summary": summary_text,
        "topics": topics,
        "action_items": action_items,
        "decisions": decisions,
        "quotes": quotes,
    }


def build_project_dossier(
    project_id: str,
    *,
    roots: list[Path] | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    projects_file: Path | None = None,
    include_history: bool = True,
) -> dict[str, Any]:
    """Coleta e agrega dados dos trabalhos vinculados a um Projeto para o Dossiê."""
    if type(project_id) is not str or not project_id.strip() or any(ord(c) < 32 for c in project_id):
        raise ValueError("ID do projeto inválido.")
    pid = project_id.strip()

    bound_from = _validate_date_bound(date_from, "Data inicial")
    bound_to = _validate_date_bound(date_to, "Data final")
    if bound_from and bound_to and bound_from > bound_to:
        raise ValueError("A data inicial não pode ser posterior à data final.")

    library = projects.load(projects_file)
    registered_project = next((p for p in library["projects"] if p["id"] == pid), None)

    matched_records: list[tuple[dict[str, Any], Path, dict[str, Any], tuple[str, str, str, float]]] = []
    for data_path in search_index.discover_data_files(roots, include_history=include_history):
        try:
            raw = json.loads(data_path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            continue
        if not isinstance(raw, dict) or raw.get("schema_version") != 1:
            continue
        raw_project = raw.get("project")
        if not isinstance(raw_project, dict) or raw_project.get("id") != pid:
            continue
        dt_info = _parse_work_datetime(raw, data_path)
        matched_records.append((raw, data_path, raw_project, dt_info))

    if registered_project is None and not matched_records:
        raise ValueError("Projeto não encontrado.")

    if registered_project is not None:
        effective_project = dict(registered_project)
    else:
        latest_snap = max(matched_records, key=lambda rec: rec[3][3])[2]
        effective_project = {
            "id": pid,
            "name": str(latest_snap.get("name") or pid),
            "description": str(latest_snap.get("description") or "").strip(),
            "keywords": _clean_str_list(latest_snap.get("keywords")),
            "replacements": [],
            "meeting_preset_id": latest_snap.get("meeting_preset_id"),
        }

    included_works: list[dict[str, Any]] = []
    for raw, data_path, raw_project, (date_iso, date_day, date_display, sort_ts) in matched_records:
        if bound_from or bound_to:
            if not date_day:
                continue
            if bound_from and date_day < bound_from:
                continue
            if bound_to and date_day > bound_to:
                continue

        probe = raw.get("probe")
        source = raw.get("source")
        language = raw.get("language")
        duration_val: float | None = None
        if isinstance(probe, dict) and isinstance(probe.get("duration"), (int, float)) and probe["duration"] >= 0:
            duration_val = float(probe["duration"])
        elif isinstance(source, dict) and isinstance(source.get("duration_seconds"), (int, float)) and source["duration_seconds"] >= 0:
            duration_val = float(source["duration_seconds"])

        raw_lang_code = language.get("code") if isinstance(language, dict) else None
        lang_code = raw_lang_code.strip() if isinstance(raw_lang_code, str) and raw_lang_code.strip() else None
        raw_src_name = source.get("name") if isinstance(source, dict) else None
        source_name = raw_src_name.strip() if isinstance(raw_src_name, str) and raw_src_name.strip() else ""

        speaker_map = search_index._speaker_display_map(raw)
        speakers = _work_speakers(raw, speaker_map)
        summary = _extract_summary_block(raw)
        work_proj_ctx = {
            "id": pid,
            "name": str(raw_project.get("name") or effective_project["name"]),
            "description": str(raw_project.get("description") or effective_project.get("description") or ""),
            "keywords": effective_project.get("keywords") or _clean_str_list(raw_project.get("keywords")),
            "replacements": [],
            "meeting_preset_id": None,
        }
        mentions = _work_mentions(raw, work_proj_ctx, speaker_map)

        included_works.append(
            {
                "title": _work_title(raw, data_path),
                "data_path": str(data_path),
                "source_name": source_name,
                "date_iso": date_iso,
                "date_day": date_day,
                "date_display": date_display,
                "sort_ts": sort_ts,
                "duration_seconds": duration_val,
                "language": lang_code,
                "speakers": speakers,
                "summary": summary,
                "mentions": mentions,
            }
        )

    included_works.sort(key=lambda w: (w["sort_ts"], w["title"].casefold(), w["data_path"]))

    durations = [w["duration_seconds"] for w in included_works if isinstance(w["duration_seconds"], (int, float))]
    total_duration = round(sum(durations), 3) if durations else None

    days = [w["date_day"] for w in included_works if w["date_day"]]
    if bound_from and bound_to:
        period_label = f"{_format_day_br(bound_from)} a {_format_day_br(bound_to)}"
    elif bound_from:
        period_label = f"A partir de {_format_day_br(bound_from)}"
    elif bound_to:
        period_label = f"Até {_format_day_br(bound_to)}"
    elif days:
        first_day, last_day = min(days), max(days)
        period_label = _format_day_br(first_day) if first_day == last_day else f"{_format_day_br(first_day)} a {_format_day_br(last_day)}"
    else:
        period_label = "Todo o período"

    consolidated_actions: list[dict[str, Any]] = []
    for work in included_works:
        summary = work["summary"]
        if summary["available"] and (summary["action_items"] or summary["decisions"]):
            consolidated_actions.append(
                {
                    "work_title": work["title"],
                    "date": work["date_display"],
                    "source_name": work["source_name"],
                    "action_items": list(summary["action_items"]),
                    "decisions": list(summary["decisions"]),
                }
            )

    kw_buckets: dict[str, dict[str, Any]] = {}
    for kw in effective_project.get("keywords") or []:
        key = str(kw).casefold()
        if key not in kw_buckets:
            kw_buckets[key] = {
                "keyword": str(kw),
                "total_count": 0,
                "work_count": 0,
                "works": [],
            }

    for work in included_works:
        for m in work["mentions"]:
            key = m["keyword"].casefold()
            bucket = kw_buckets.setdefault(
                key,
                {
                    "keyword": m["keyword"],
                    "total_count": 0,
                    "work_count": 0,
                    "works": [],
                },
            )
            bucket["total_count"] += m["count"]
            bucket["work_count"] += 1
            bucket["works"].append(
                {
                    "work_title": work["title"],
                    "date": work["date_display"],
                    "count": m["count"],
                    "timestamps": list(m["timestamps"]),
                    "occurrences": list(m["occurrences"]),
                }
            )

    keyword_map = sorted(
        kw_buckets.values(),
        key=lambda item: (-item["total_count"], item["keyword"].casefold()),
    )

    now_local = datetime.now().astimezone()
    return {
        "schema": "lauda.project_dossier",
        "version": 1,
        "generated_at": now_local.isoformat(timespec="seconds"),
        "generated_at_display": now_local.strftime("%d/%m/%Y %H:%M"),
        "date_from": bound_from,
        "date_to": bound_to,
        "period_label": period_label,
        "project": effective_project,
        "total_works": len(included_works),
        "works_with_summary": sum(1 for w in included_works if w["summary"]["available"]),
        "total_duration_seconds": total_duration,
        "total_actions": sum(len(g["action_items"]) + len(g["decisions"]) for g in consolidated_actions),
        "total_mentions": sum(item["total_count"] for item in keyword_map),
        "consolidated_actions": consolidated_actions,
        "keyword_map": keyword_map,
        "works": included_works,
    }


def render_dossier_md(dossier: dict[str, Any]) -> str:
    """Renderiza o Dossiê do Projeto em Markdown legível."""
    project = dossier.get("project") or {}
    project_name = str(project.get("name") or "Projeto")
    description = str(project.get("description") or "").strip()
    keywords = [str(kw) for kw in (project.get("keywords") or []) if str(kw).strip()]
    total_dur = dossier.get("total_duration_seconds")
    dur_label = _format_spoken_duration(float(total_dur)) if isinstance(total_dur, (int, float)) and total_dur > 0 else "Não registrada"

    lines: list[str] = [f"# Dossiê do Projeto: {_md_escape(project_name)}", ""]
    if description:
        lines += [_md_escape(description), ""]

    lines += [
        f"- **Período coberto:** {_md_escape(str(dossier.get('period_label') or 'Todo o período'))}",
        f"- **Total de gravações:** {int(dossier.get('total_works', 0))}",
        f"- **Duração acumulada:** {_md_escape(dur_label)}",
        f"- **Gerado em:** {_md_escape(str(dossier.get('generated_at_display') or ''))}",
        f"- **Keywords do glossário:** {', '.join(_md_escape(kw) for kw in keywords) if keywords else 'Nenhuma keyword cadastrada'}",
        "",
    ]

    lines += ["## Síntese de itens de ação e decisões", ""]
    actions_groups = dossier.get("consolidated_actions") or []
    if not actions_groups:
        lines += ["Nenhum item de ação ou decisão registrado nos trabalhos deste período.", ""]
    else:
        for group in actions_groups:
            meta = [part for part in (group.get("date"), group.get("source_name")) if part]
            heading = _md_escape(str(group.get("work_title") or "Trabalho"))
            if meta:
                heading += f" ({_md_escape(' · '.join(str(p) for p in meta))})"
            lines += [f"### {heading}", ""]
            for decision in group.get("decisions") or []:
                lines.append(f"- **Decisão:** {_md_escape(str(decision))}")
            for action in group.get("action_items") or []:
                lines.append(f"- [ ] {_md_escape(str(action))}")
            lines.append("")

    lines += ["## Mapa de menções de keywords", ""]
    keyword_map = dossier.get("keyword_map") or []
    mentioned = [entry for entry in keyword_map if int(entry.get("total_count", 0)) > 0]
    unmentioned = [str(entry.get("keyword", "")) for entry in keyword_map if int(entry.get("total_count", 0)) == 0]
    if not mentioned and not unmentioned:
        lines += ["Nenhuma keyword ou menção registrada.", ""]
    else:
        if not mentioned:
            lines += ["Nenhuma menção de keyword detectada nos trabalhos incluídos.", ""]
        for entry in mentioned:
            lines.append(
                f"### {_md_escape(str(entry['keyword']))} — {entry['total_count']} menção(ões) em {entry['work_count']} trabalho(s)"
            )
            lines.append("")
            for wref in entry.get("works") or []:
                clocks = ", ".join(f"`{human_clock(float(t))}`" for t in (wref.get("timestamps") or [])[:12])
                extra_ts = " …" if len(wref.get("timestamps") or []) > 12 else ""
                date_str = f" ({_md_escape(str(wref['date']))})" if wref.get("date") else ""
                bullet = f"- **{_md_escape(str(wref['work_title']))}**{date_str}: {wref['count']}×"
                if clocks:
                    bullet += f" — {clocks}{extra_ts}"
                lines.append(bullet)
            lines.append("")
        if unmentioned:
            lines += [
                f"**Keywords sem menções no período:** {', '.join(_md_escape(kw) for kw in unmentioned)}",
                "",
            ]

    lines += ["## Trabalhos incluídos (ordem cronológica)", ""]
    works = dossier.get("works") or []
    if not works:
        lines += ["Nenhum trabalho encontrado para este projeto no período selecionado.", ""]
    else:
        for idx, work in enumerate(works, start=1):
            lines += [f"### {idx}. {_md_escape(str(work.get('title') or 'Trabalho'))}", ""]
            meta_bits: list[str] = []
            if work.get("date_display"):
                meta_bits.append(f"Data: {work['date_display']}")
            w_dur = work.get("duration_seconds")
            if isinstance(w_dur, (int, float)) and w_dur > 0:
                meta_bits.append(f"Duração: {_format_spoken_duration(float(w_dur))}")
            if work.get("language"):
                meta_bits.append(f"Idioma: {work['language']}")
            if work.get("source_name"):
                meta_bits.append(f"Arquivo: {work['source_name']}")
            if meta_bits:
                lines += [" · ".join(_md_escape(bit) for bit in meta_bits), ""]

            speakers = work.get("speakers") or []
            if speakers:
                spk_items = []
                for spk in speakers:
                    disp = str(spk.get("display", ""))
                    secs = spk.get("seconds")
                    ratio = spk.get("ratio")
                    if isinstance(secs, (int, float)) and secs > 0:
                        pct = f"{float(ratio or 0.0) * 100:.1f}%".replace(".", ",")
                        spk_items.append(f"{disp} ({_format_spoken_duration(float(secs))}, {pct})")
                    else:
                        spk_items.append(disp)
                lines += [f"**Participantes:** {', '.join(_md_escape(s) for s in spk_items)}", ""]
            else:
                lines += ["**Participantes:** sem falantes atribuídos.", ""]

            summary = work.get("summary")
            if isinstance(summary, dict) and summary.get("available"):
                lbl = str(summary.get("template_name") or "Resumo")
                lines += [f"#### {_md_escape(lbl)}", ""]
                if summary.get("summary"):
                    lines += [_md_escape(str(summary["summary"])), ""]
                if summary.get("topics"):
                    lines += ["**Tópicos principais:**", ""] + [f"- {_md_escape(str(t))}" for t in summary["topics"]] + [""]
                if summary.get("decisions"):
                    lines += ["**Decisões:**", ""] + [f"- {_md_escape(str(d))}" for d in summary["decisions"]] + [""]
                if summary.get("action_items"):
                    lines += ["**Itens de ação:**", ""] + [f"- [ ] {_md_escape(str(a))}" for a in summary["action_items"]] + [""]
                if summary.get("quotes"):
                    lines += ["**Destaques e citações:**", ""] + [f"> {_md_escape(str(q))}" for q in summary["quotes"]] + [""]
            else:
                lines += ["*Sem resumo disponível para este trabalho.*", ""]

            w_mentions = work.get("mentions") or []
            if w_mentions:
                m_txt = ", ".join(f"{_md_escape(m['keyword'])} ({m['count']}×)" for m in w_mentions)
                lines += [f"**Keywords mencionadas:** {m_txt}", ""]

    return "\n".join(lines).rstrip() + "\n"


def _docx_kv_table(rows_data: list[tuple[str, str]]) -> str:
    border = 'w:val="single" w:sz="4" w:space="0" w:color="D6DAE3"'
    tbl_pr = (
        '<w:tblPr><w:tblW w:w="9638" w:type="dxa"/>'
        f'<w:tblBorders><w:top {border}/><w:bottom {border}/><w:insideH {border}/>'
        '<w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders>'
        '<w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/>'
        '<w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>'
    )
    grid = '<w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="6638"/></w:tblGrid>'
    rows: list[str] = []
    for key, val in rows_data:
        rows.append(
            "<w:tr>"
            f'<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr>'
            f"<w:p>{_docx_run(key, bold=True, color='12151C', size_half_pt=20)}</w:p></w:tc>"
            f'<w:tc><w:tcPr><w:tcW w:w="6638" w:type="dxa"/></w:tcPr>'
            f"<w:p>{_docx_run(val, color='4B5563', size_half_pt=20)}</w:p></w:tc>"
            "</w:tr>"
        )
    return f"<w:tbl>{tbl_pr}{grid}{''.join(rows)}</w:tbl>"


def render_dossier_docx(dossier: dict[str, Any]) -> bytes:
    """Renderiza o Dossiê do Projeto em DOCX OOXML válido."""
    project = dossier.get("project") or {}
    project_name = str(project.get("name") or "Projeto")
    description = str(project.get("description") or "").strip()
    keywords = [str(kw) for kw in (project.get("keywords") or []) if str(kw).strip()]
    total_dur = dossier.get("total_duration_seconds")
    dur_label = _format_spoken_duration(float(total_dur)) if isinstance(total_dur, (int, float)) and total_dur > 0 else "Não registrada"

    blocks: list[str] = [
        f'<w:p><w:pPr><w:pStyle w:val="Title"/><w:spacing w:after="60"/></w:pPr>{_docx_run(f"Dossiê do Projeto: {project_name}")}</w:p>'
    ]
    if description:
        blocks.append(
            f'<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>{_docx_run(description, color="4B5563")}</w:p>'
        )

    blocks.append(
        _docx_kv_table(
            [
                ("Período coberto", str(dossier.get("period_label") or "Todo o período")),
                ("Total de gravações", str(int(dossier.get("total_works", 0)))),
                ("Duração acumulada", dur_label),
                ("Gerado em", str(dossier.get("generated_at_display") or "")),
                ("Keywords do glossário", ", ".join(keywords) if keywords else "Nenhuma keyword cadastrada"),
            ]
        )
    )
    blocks.append('<w:p><w:pPr><w:spacing w:after="100"/></w:pPr></w:p>')

    blocks.append(_docx_heading("Síntese de itens de ação e decisões", "Heading1"))
    actions_groups = dossier.get("consolidated_actions") or []
    if not actions_groups:
        blocks.append(
            f'<w:p><w:pPr><w:spacing w:after="100"/></w:pPr>{_docx_run("Nenhum item de ação ou decisão registrado nos trabalhos deste período.", italic=True, color="4B5563")}</w:p>'
        )
    else:
        for group in actions_groups:
            meta = [part for part in (group.get("date"), group.get("source_name")) if part]
            heading = str(group.get("work_title") or "Trabalho")
            if meta:
                heading += f" ({' · '.join(str(p) for p in meta)})"
            blocks.append(_docx_heading(heading, "Heading2"))
            for decision in group.get("decisions") or []:
                blocks.append(
                    f'<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:after="80"/></w:pPr>{_docx_run("•  [Decisão] " + str(decision), color="12151C")}</w:p>'
                )
            for action in group.get("action_items") or []:
                blocks.append(
                    f'<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:after="80"/></w:pPr>{_docx_run("☐  " + str(action), color="12151C")}</w:p>'
                )

    blocks.append(_docx_heading("Mapa de menções de keywords", "Heading1"))
    keyword_map = dossier.get("keyword_map") or []
    mentioned = [entry for entry in keyword_map if int(entry.get("total_count", 0)) > 0]
    unmentioned = [str(entry.get("keyword", "")) for entry in keyword_map if int(entry.get("total_count", 0)) == 0]
    if not mentioned and not unmentioned:
        blocks.append(
            f'<w:p><w:pPr><w:spacing w:after="100"/></w:pPr>{_docx_run("Nenhuma keyword ou menção registrada.", italic=True, color="4B5563")}</w:p>'
        )
    else:
        if not mentioned:
            blocks.append(
                f'<w:p><w:pPr><w:spacing w:after="80"/></w:pPr>{_docx_run("Nenhuma menção de keyword detectada nos trabalhos incluídos.", italic=True, color="4B5563")}</w:p>'
            )
        for entry in mentioned:
            blocks.append(
                _docx_heading(
                    f"{entry['keyword']} — {entry['total_count']} menção(ões) em {entry['work_count']} trabalho(s)",
                    "Heading2",
                )
            )
            for wref in entry.get("works") or []:
                clocks = ", ".join(human_clock(float(t)) for t in (wref.get("timestamps") or [])[:12])
                extra_ts = " …" if len(wref.get("timestamps") or []) > 12 else ""
                date_str = f" ({wref['date']})" if wref.get("date") else ""
                line = f"•  {wref['work_title']}{date_str}: {wref['count']}×"
                if clocks:
                    line += f" [{clocks}{extra_ts}]"
                blocks.append(
                    f'<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:after="70"/></w:pPr>{_docx_run(line, color="12151C")}</w:p>'
                )
        if unmentioned:
            blocks.append(
                f'<w:p><w:pPr><w:spacing w:before="80" w:after="100"/></w:pPr>{_docx_run("Keywords sem menções no período: " + ", ".join(unmentioned), color="4B5563")}</w:p>'
            )

    blocks.append(_docx_heading("Trabalhos incluídos (ordem cronológica)", "Heading1"))
    works = dossier.get("works") or []
    if not works:
        blocks.append(
            f'<w:p><w:pPr><w:spacing w:after="100"/></w:pPr>{_docx_run("Nenhum trabalho encontrado para este projeto no período selecionado.", italic=True, color="4B5563")}</w:p>'
        )
    else:
        for idx, work in enumerate(works, start=1):
            blocks.append(_docx_heading(f"{idx}. {work.get('title') or 'Trabalho'}", "Heading2"))
            meta_bits: list[str] = []
            if work.get("date_display"):
                meta_bits.append(f"Data: {work['date_display']}")
            w_dur = work.get("duration_seconds")
            if isinstance(w_dur, (int, float)) and w_dur > 0:
                meta_bits.append(f"Duração: {_format_spoken_duration(float(w_dur))}")
            if work.get("language"):
                meta_bits.append(f"Idioma: {work['language']}")
            if work.get("source_name"):
                meta_bits.append(f"Arquivo: {work['source_name']}")
            if meta_bits:
                blocks.append(
                    f'<w:p><w:pPr><w:spacing w:after="80"/></w:pPr>{_docx_run("  ·  ".join(meta_bits), color="4B5563", size_half_pt=18)}</w:p>'
                )

            speakers = work.get("speakers") or []
            if speakers:
                spk_items = []
                for spk in speakers:
                    disp = str(spk.get("display", ""))
                    secs = spk.get("seconds")
                    ratio = spk.get("ratio")
                    if isinstance(secs, (int, float)) and secs > 0:
                        pct = f"{float(ratio or 0.0) * 100:.1f}%".replace(".", ",")
                        spk_items.append(f"{disp} ({_format_spoken_duration(float(secs))}, {pct})")
                    else:
                        spk_items.append(disp)
                blocks.append(
                    f'<w:p><w:pPr><w:spacing w:after="80"/></w:pPr>{_docx_run("Participantes: ", bold=True, color="1E6B65")}{_docx_run(", ".join(spk_items), color="12151C")}</w:p>'
                )
            else:
                blocks.append(
                    f'<w:p><w:pPr><w:spacing w:after="80"/></w:pPr>{_docx_run("Participantes: sem falantes atribuídos.", italic=True, color="4B5563")}</w:p>'
                )

            summary = work.get("summary")
            if isinstance(summary, dict) and summary.get("available"):
                lbl = str(summary.get("template_name") or "Resumo")
                blocks.append(
                    f'<w:p><w:pPr><w:spacing w:before="60" w:after="60"/></w:pPr>{_docx_run(lbl, bold=True, color="1E6B65")}</w:p>'
                )
                if summary.get("summary"):
                    for para in str(summary["summary"]).split("\n"):
                        if para.strip():
                            blocks.append(
                                f'<w:p><w:pPr><w:spacing w:after="90" w:line="276" w:lineRule="auto"/></w:pPr>{_docx_run(para.strip(), color="12151C")}</w:p>'
                            )
                for lbl_sub, key, prefix in (
                    ("Tópicos principais", "topics", "•  "),
                    ("Decisões", "decisions", "•  "),
                    ("Itens de ação", "action_items", "☐  "),
                ):
                    items = summary.get(key) or []
                    if not items:
                        continue
                    blocks.append(
                        f'<w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>{_docx_run(lbl_sub, bold=True, color="12151C")}</w:p>'
                    )
                    for item in items:
                        blocks.append(
                            f'<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:after="60"/></w:pPr>{_docx_run(prefix + str(item), color="12151C")}</w:p>'
                        )
                if summary.get("quotes"):
                    blocks.append(
                        f'<w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>{_docx_run("Destaques e citações", bold=True, color="12151C")}</w:p>'
                    )
                    for quote in summary["quotes"]:
                        blocks.append(
                            f'<w:p><w:pPr><w:ind w:left="360"/><w:spacing w:after="60"/></w:pPr>{_docx_run(f"“{quote}”", italic=True, color="4B5563")}</w:p>'
                        )
            else:
                blocks.append(
                    f'<w:p><w:pPr><w:spacing w:after="80"/></w:pPr>{_docx_run("Sem resumo disponível para este trabalho.", italic=True, color="4B5563")}</w:p>'
                )

            w_mentions = work.get("mentions") or []
            if w_mentions:
                m_txt = ", ".join(f"{m['keyword']} ({m['count']}×)" for m in w_mentions)
                blocks.append(
                    f'<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>{_docx_run("Keywords mencionadas: ", bold=True, color="4B5563")}{_docx_run(m_txt, color="4B5563")}</w:p>'
                )

    return pack_docx(blocks)


def write_project_dossier(target_path: Path, dossier: dict[str, Any], fmt: str) -> Path:
    """Renderiza e grava atomicamente o Dossiê do Projeto no formato solicitado."""
    if fmt not in DOSSIER_FORMATS:
        raise ValueError(f"Formato de dossiê não suportado: {fmt!r}")
    candidate = target_path.expanduser()
    if candidate.is_symlink():
        raise ValueError("Links simbólicos não são permitidos como destino.")
    resolved = candidate.resolve()
    if resolved.is_symlink():
        raise ValueError("Links simbólicos não são permitidos como destino.")

    if fmt == "md":
        payload = render_dossier_md(dossier).encode("utf-8")
    elif fmt == "docx":
        payload = render_dossier_docx(dossier)
    else:
        payload = render_dossier_pdf(dossier)

    resolved.parent.mkdir(parents=True, exist_ok=True)
    json_store.atomic_write_bytes(resolved, payload)
    return resolved


def export_project_dossier_task(payload: dict[str, Any], *, projects_file: Path | None = None) -> dict[str, Any]:
    """Ponto de entrada da ponte Electron para exportar o Dossiê do Projeto."""
    if not isinstance(payload, dict):
        raise ValueError("Payload inválido para Dossiê do Projeto.")

    raw_project_id = payload.get("project_id")
    raw_fmt = payload.get("format")
    raw_target = payload.get("target_path")
    check_only = payload.get("check_only", False)
    if type(check_only) is not bool:
        raise ValueError("check_only deve ser booleano.")
    if check_only:
        raw_target = "-"
    if type(raw_target) is not str or not raw_target.strip() or "\0" in raw_target:
        raise ValueError("Caminho de destino obrigatório para exportar o dossiê.")
    if type(raw_fmt) is not str or raw_fmt not in DOSSIER_FORMATS:
        raise ValueError("Formato inválido (use md, docx ou pdf).")

    raw_roots = payload.get("roots") or []
    if not isinstance(raw_roots, list) or any(type(r) is not str or not r.strip() for r in raw_roots):
        raise ValueError("Pastas de trabalhos inválidas para exportar o dossiê.")

    include_history = payload.get("include_history", True)
    if type(include_history) is not bool:
        raise ValueError("include_history deve ser booleano.")

    dossier = build_project_dossier(
        str(raw_project_id or ""),
        roots=[Path(r) for r in raw_roots],
        date_from=payload.get("date_from"),
        date_to=payload.get("date_to"),
        projects_file=projects_file,
        include_history=include_history,
    )
    # Sem trabalhos não há o que entregar: nada é gravado e a interface explica o motivo.
    if check_only or not dossier["total_works"]:
        return {"ok": True, "empty": not dossier["total_works"], "work_count": dossier["total_works"]}
    saved_path = write_project_dossier(Path(raw_target), dossier, raw_fmt)
    return {
        "ok": True,
        "file_path": str(saved_path),
        "format": raw_fmt,
        "project_id": dossier["project"]["id"],
        "project_name": dossier["project"]["name"],
        "work_count": dossier["total_works"],
        "action_count": dossier["total_actions"],
        "mention_count": dossier["total_mentions"],
        "message": (
            f"Dossiê de \"{dossier['project']['name']}\" exportado em {raw_fmt.upper()} "
            f"({dossier['total_works']} trabalho(s))."
        ),
    }
