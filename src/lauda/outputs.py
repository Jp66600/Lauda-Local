"""Plano de saídas esperadas: o que um processamento entrega ao usuário.

Um plano é uma lista de 1 a N entregas. Cada entrega separa o **conteúdo**
(laudo, texto corrido, legendas, falas, vídeo legendado, dados estruturados)
do **formato** de arquivo (txt, srt, vtt, json, mp4, mkv...), com opções
próprias daquela entrega. O mesmo par conteúdo+formato não pode aparecer duas
vezes.

O `.data.json` da pasta de trabalho é sempre gravado: é o resultado canônico
usado para retomar, repetir resumo/título, editar a transcrição e regenerar
saídas sem transcrever de novo. Ele só conta como entrega — e só entra no ZIP —
quando o usuário escolhe "Dados estruturados (JSON)".

Entregas de vídeo (`video.mp4`, `video.mkv`) ficam diretamente na pasta visível
do trabalho (fora do ZIP) para evitar compactação redundante de mídia já
comprimida.
"""

from __future__ import annotations

import inspect
import logging
import threading
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .config import LAUDA_META_DIRNAME, WORK_DIRNAME
from .cues import DEFAULT_DENSITY
from .video_subtitle import KNOWN_VIDEO_PROFILE_IDS

if TYPE_CHECKING:
    from .config import JobOptions, OutputPaths
    from .types import JobResult

log = logging.getLogger(__name__)

DENSITIES: tuple[str, ...] = ("curta", "equilibrada", "longa")
SPEECH_GROUPINGS: tuple[str, ...] = ("grouped", "exact")

#: Conteúdos disponíveis nesta versão, com seus formatos e as opções aceitas.
CATALOG: dict[str, dict[str, Any]] = {
    "report": {
        "label": "Laudo técnico",
        "description": "Relatório completo: fonte, processamento, diagnóstico, resumo e transcrição com tempos.",
        "formats": ("txt",),
        "options": (),
        "requires": (),
    },
    "transcript": {
        "label": "Texto corrido",
        "description": "Só o texto transcrito, sem tempos nem cabeçalhos.",
        "formats": ("txt",),
        "options": (),
        "requires": (),
    },
    "subtitles": {
        "label": "Legendas",
        "description": "Legenda sincronizada para players (SRT) ou páginas web (VTT).",
        "formats": ("srt", "vtt"),
        "options": ("density",),
        "requires": ("speech",),
    },
    "data": {
        "label": "Dados estruturados",
        "description": "Resultado completo em JSON, para outras ferramentas.",
        "formats": ("json",),
        "options": (),
        "requires": (),
    },
    "speech": {
        "label": "Falas com horários e falantes",
        "description": "Reunião fala a fala: horário, falante e texto de cada trecho (sem inventar identidades).",
        "formats": ("txt", "md", "json", "csv", "docx", "pdf"),
        "options": ("times", "speakers", "grouping", "include_summary"),
        "requires": ("speech",),
    },
    "video": {
        "label": "Vídeo com legenda gravada",
        "description": "Cópia do vídeo original com legendas gravadas na imagem, preservando áudio, proporção e o original.",
        "formats": ("mp4", "mkv"),
        "options": ("density", "profile"),
        "requires": ("speech", "video"),
    },
}

#: Formatos ainda não entregues de um conteúdo disponível.
PLANNED_FORMATS: dict[str, dict[str, str]] = {}

#: Conteúdos planejados: vazio após entrega da RUN-33 (GI-37).
PLANNED: dict[str, dict[str, Any]] = {}

#: Entrega -> campo legado e chave no mapa `outputs`.
LEGACY_FLAGS: dict[str, str] = {
    "report.txt": "write_txt",
    "transcript.txt": "write_transcript",
    "data.json": "write_json",
    "subtitles.srt": "write_srt",
    "subtitles.vtt": "write_vtt",
}
OUTPUT_KEYS: dict[str, str] = {
    "report.txt": "report.txt",
    "transcript.txt": "transcript.txt",
    "data.json": "data.json",
    "subtitles.srt": "srt",
    "subtitles.vtt": "vtt",
}
#: Ordem estável de gravação: vídeo e JSON por último.
SPEECH_FORMATS = ("txt", "md", "json", "csv", "docx", "pdf")
VIDEO_FORMATS = ("mp4", "mkv")
for _fmt in SPEECH_FORMATS:
    OUTPUT_KEYS[f"speech.{_fmt}"] = f"speech.{_fmt}"
for _fmt in VIDEO_FORMATS:
    OUTPUT_KEYS[f"video.{_fmt}"] = f"video.{_fmt}"
ORDER = (
    "report.txt", "transcript.txt", *(f"speech.{fmt}" for fmt in SPEECH_FORMATS),
    "subtitles.srt", "subtitles.vtt", *(f"video.{fmt}" for fmt in VIDEO_FORMATS),
    "data.json",
)
MAX_ENTRIES = len(ORDER)
DELIVERY_STATES = ("done", "failed", "skipped", "pending", "cancelled")


def entry_id(entry: dict[str, Any]) -> str:
    return f"{entry['content']}.{entry['format']}"


def label(entry_or_id: dict[str, Any] | str) -> str:
    content, _, fmt = (entry_id(entry_or_id) if isinstance(entry_or_id, dict) else entry_or_id).partition(".")
    meta = CATALOG.get(content) or PLANNED.get(content) or {"label": content}
    return f"{meta['label']} ({fmt.upper()})"


def normalize_plan(raw: Any, *, default_density: str = DEFAULT_DENSITY) -> list[dict[str, Any]]:
    """Valida e devolve uma cópia canônica do plano. Recusa vazio e duplicado."""
    if not isinstance(raw, list):
        raise ValueError("Plano de saídas inválido: esperado uma lista.")
    if not raw:
        raise ValueError("Escolha ao menos uma saída para o processamento.")
    if len(raw) > MAX_ENTRIES:
        raise ValueError(f"Plano de saídas excede {MAX_ENTRIES} entregas.")
    seen: set[str] = set()
    plan: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict) or set(item) - {"content", "format", "options"}:
            raise ValueError("Entrega inválida no plano de saídas.")
        content, fmt = item.get("content"), item.get("format")
        if type(content) is not str or type(fmt) is not str:
            raise ValueError("Entrega inválida no plano de saídas.")
        if content in PLANNED:
            raise ValueError(f"{PLANNED[content]['label']}: {PLANNED[content]['reason']}")
        meta = CATALOG.get(content)
        if meta is None:
            raise ValueError(f"Conteúdo de saída desconhecido: {content!r}.")
        if fmt in PLANNED_FORMATS.get(content, {}):
            raise ValueError(f"{meta['label']} em {fmt.upper()}: {PLANNED_FORMATS[content][fmt]}")
        if fmt not in meta["formats"]:
            raise ValueError(f"{meta['label']} não tem o formato {fmt!r}.")
        key = f"{content}.{fmt}"
        if key in seen:
            raise ValueError(f"Saída repetida no plano: {label(key)}.")
        seen.add(key)
        raw_options = item.get("options", {})
        if raw_options is None:
            raw_options = {}
        if not isinstance(raw_options, dict) or set(raw_options) - set(meta["options"]):
            raise ValueError(f"Opções inválidas para {label(key)}.")
        options: dict[str, Any] = {}
        if "density" in meta["options"]:
            density = raw_options.get("density", default_density)
            if density not in DENSITIES:
                raise ValueError(f"Densidade de legenda inválida em {label(key)}.")
            options["density"] = density
        if "profile" in meta["options"]:
            profile_id = raw_options.get("profile", "auto")
            if type(profile_id) is not str or not profile_id.strip():
                raise ValueError(f"Perfil de vídeo inválido em {label(key)}.")
            clean_prof = profile_id.strip()
            allowed_exact = clean_prof == "auto" or clean_prof.startswith(f"{fmt}_")
            if not allowed_exact or (clean_prof not in KNOWN_VIDEO_PROFILE_IDS and not clean_prof.startswith(f"{fmt}_h264_")):
                raise ValueError(f"Perfil de vídeo inválido ou incompatível com {fmt.upper()}: {clean_prof!r}.")
            options["profile"] = clean_prof
        if "grouping" in meta["options"]:
            grouping = raw_options.get("grouping", "grouped")
            if grouping not in SPEECH_GROUPINGS:
                raise ValueError(f"Agrupamento inválido em {label(key)}.")
            options["grouping"] = grouping
        for flag in ("times", "speakers", "include_summary"):
            if flag in meta["options"]:
                value = raw_options.get(flag, True)
                if type(value) is not bool:
                    raise ValueError(f"Opção {flag} inválida em {label(key)}.")
                options[flag] = value
        plan.append({"content": content, "format": fmt, "options": options})
    plan.sort(key=lambda entry: ORDER.index(entry_id(entry)))
    return plan


def plan_from_flags(flags: dict[str, Any], *, default_density: str = DEFAULT_DENSITY) -> list[dict[str, Any]]:
    """Plano equivalente aos campos `write_*` (com os mesmos padrões de antes)."""
    defaults = {"write_txt": True, "write_transcript": True, "write_json": True, "write_srt": True, "write_vtt": False}
    plan: list[dict[str, Any]] = []
    for key in (k for k in ORDER if k in LEGACY_FLAGS):
        flag = LEGACY_FLAGS[key]
        value = flags.get(flag, defaults[flag])
        if value is True:
            content, fmt = key.split(".")
            options = {"density": default_density} if content == "subtitles" else {}
            plan.append({"content": content, "format": fmt, "options": options})
    return plan


def flags_from_plan(plan: Iterable[dict[str, Any]]) -> dict[str, bool]:
    ids = {entry_id(entry) for entry in plan}
    return {flag: key in ids for key, flag in LEGACY_FLAGS.items()}


def plan_of_effective_options(eff: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Plano gravado num resultado antigo ou novo (sem falhar em dados velhos)."""
    eff = eff if isinstance(eff, dict) else {}
    density = str(eff.get("subtitle_density")) if eff.get("subtitle_density") in DENSITIES else DEFAULT_DENSITY
    try:
        if eff.get("output_plan") is not None:
            return normalize_plan(eff["output_plan"], default_density=density)
    except ValueError:
        log.warning("Plano de saídas gravado inválido; usando os campos antigos.")
    return plan_from_flags(eff, default_density=density)


def catalog() -> list[dict[str, Any]]:
    """Catálogo para a UI: disponíveis e planejados, com requisitos."""
    items = [
        {
            "content": content, "label": meta["label"], "description": meta["description"],
            "formats": list(meta["formats"]), "options": list(meta["options"]),
            "requires": list(meta["requires"]), "available": True,
            "planned_formats": dict(PLANNED_FORMATS.get(content, {})),
        }
        for content, meta in CATALOG.items()
    ]
    items += [
        {
            "content": content, "label": meta["label"], "description": meta["reason"],
            "formats": list(meta["formats"]), "options": [], "requires": [],
            "available": False, "reason": meta["reason"],
        }
        for content, meta in PLANNED.items()
    ]
    return items


def notify(callback: Callable[..., Any] | None, outputs: dict[str, str], deliveries: list[dict[str, Any]]) -> None:
    """Chama `on_outputs` com as entregas quando o callback as aceita."""
    if callback is None:
        return
    try:
        params = inspect.signature(callback).parameters.values()
        accepts = sum(p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD) for p in params) >= 2 or any(
            p.kind is p.VAR_POSITIONAL for p in params
        )
    except (TypeError, ValueError):
        accepts = False
    if accepts:
        callback(dict(outputs), [dict(item) for item in deliveries])
    else:
        callback(dict(outputs))


def is_direct_layout(paths: OutputPaths) -> bool:
    return paths.visible_dir is not None or paths.base_dir.name == LAUDA_META_DIRNAME


def _path_for(paths: OutputPaths, key: str) -> Path:
    direct = is_direct_layout(paths)
    visible = paths.effective_visible_dir
    fstem = paths.effective_file_stem
    if key.startswith("speech."):
        fmt = key.split(".", 1)[1]
        if direct and fmt in ("docx", "pdf", "md", "csv"):
            return visible / f"{fstem}.{fmt}"
        return visible / f"{fstem}.falas.{fmt}"
    if key.startswith("video."):
        fmt = key.split(".", 1)[1]
        video_dir = paths.job_dir or (paths.base_dir.parent if paths.base_dir.name == WORK_DIRNAME else paths.base_dir)
        return video_dir / f"{fstem}.legendado.{fmt}"
    if key == "data.json":
        return (visible / f"{fstem}.dados.json") if direct else paths.data_json
    return {
        "report.txt": paths.report_txt,
        "transcript.txt": paths.transcript_txt,
        "subtitles.srt": paths.srt,
        "subtitles.vtt": paths.vtt,
    }[key]


def _resolve_video_source(result: JobResult, options: JobOptions | None) -> Path:
    candidates: list[Path] = []
    if options is not None and not options.postprocess_from:
        candidates.append(options.input_path)
    orig = result.outputs.get("original")
    if orig:
        candidates.append(Path(orig))
    if result.source.path:
        candidates.append(Path(result.source.path))
    for path in candidates:
        if path.is_file():
            return path
    return candidates[0] if candidates else Path(result.source.path)


def export(
    paths: OutputPaths,
    result: JobResult,
    plan: list[dict[str, Any]],
    *,
    only: set[str] | None = None,
    previous: list[dict[str, Any]] | None = None,
    archive_path: str | None = None,
    skip_contents: set[str] | None = None,
    options: JobOptions | None = None,
    progress: Any | None = None,
    cancel: threading.Event | None = None,
) -> list[dict[str, Any]]:
    """Grava as entregas do plano a partir do mesmo resultado canônico.

    Cada exportador roda isolado: uma falha vira estado `failed` daquela
    entrega e um aviso, sem apagar as demais nem interromper o trabalho. O
    `.data.json` interno é sempre gravado, por último, já com o estado final.
    Com `only`, regrava apenas aqueles ids e preserva o estado anterior dos
    outros (usado para repetir somente o que faltou).
    """
    from .outcome import transcription_failure
    from .report import write_plain_transcript, write_report
    from .serialize import write_json
    from .subtitles import write_srt, write_vtt

    paths.base_dir.mkdir(parents=True, exist_ok=True)
    paths.effective_visible_dir.mkdir(parents=True, exist_ok=True)
    asr_failed = transcription_failure(result) is not None
    before = {item.get("id"): dict(item) for item in previous or [] if isinstance(item, dict)}
    outputs = dict(result.outputs) if only is not None else {}
    deliveries: list[dict[str, Any]] = []
    failures: list[str] = []
    write_visible_data_json: Path | None = None
    for entry in plan:
        key = entry_id(entry)
        target = _path_for(paths, key)
        out_key = OUTPUT_KEYS[key]
        base = {"id": key, "content": entry["content"], "format": entry["format"], "label": label(key)}
        if only is not None and key not in only and key in before:
            kept = {**base, **{k: v for k, v in before[key].items() if k in ("status", "path", "error")}}
            deliveries.append(kept)
            if kept.get("status") == "done" and kept.get("path"):
                outputs[out_key] = str(kept["path"])
            continue
        if skip_contents and entry["content"] in skip_contents:
            deliveries.append({**base, "status": "pending"})
            continue
        if key == "data.json":
            # Gravado depois, junto do JSON interno.
            deliveries.append({**base, "status": "done", "path": str(target)})
            if is_direct_layout(paths):
                write_visible_data_json = target
            continue
        if entry["content"] == "video" and not result.probe.has_video:
            outputs.pop(out_key, None)
            msg = "Arquivo apenas de áudio (sem faixa de vídeo); vídeo legendado não é criado para áudio."
            deliveries.append({**base, "status": "skipped", "error": msg})
            failures.append(f"Saída {label(key)}: {msg}")
            continue
        if entry["content"] in ("subtitles", "speech", "video") and not result.segments:
            outputs.pop(out_key, None)
            if asr_failed:
                deliveries.append({**base, "status": "failed", "error": "Não gerada: a transcrição falhou."})
                continue
            msg = (
                "Sem fala transcrita para legendar no vídeo."
                if entry["content"] == "video"
                else "Sem fala transcrita para legendar."
            )
            deliveries.append({**base, "status": "skipped", "error": msg})
            continue
        density = entry["options"].get("density", DEFAULT_DENSITY)
        try:
            if key == "report.txt":
                write_report(target, result)
            elif key == "transcript.txt":
                write_plain_transcript(target, result)
            elif key == "subtitles.srt":
                write_srt(target, result.segments, density=density)
            elif key == "subtitles.vtt":
                write_vtt(target, result.segments, density=density)
            elif entry["content"] == "speech":
                from .speech_export import write_speech

                write_speech(
                    target,
                    result,
                    entry["format"],
                    times=entry["options"].get("times", True),
                    speakers=entry["options"].get("speakers", True),
                    grouping=entry["options"].get("grouping", "grouped"),
                    include_summary=entry["options"].get("include_summary", True),
                )
            elif entry["content"] == "video":
                from .video_subtitle import render_subtitled_video

                source_path = _resolve_video_source(result, options)
                style = (
                    options.video_style
                    if options is not None and options.video_style is not None
                    else result.processing.effective_options.get("video_style")
                )
                render_subtitled_video(
                    source_path,
                    target,
                    result,
                    style,
                    density=density,
                    profile_id=entry["options"].get("profile", "auto"),
                    progress=progress,
                    cancel=cancel,
                )
        except Exception as exc:  # isolado por entrega
            if cancel is not None and cancel.is_set():
                raise
            log.warning("Saída %s falhou: %s", key, exc)
            outputs.pop(out_key, None)
            deliveries.append({**base, "status": "failed", "error": str(exc)[:1000] or type(exc).__name__})
            failures.append(f"Saída {label(key)}: falhou ({exc}).")
            continue
        outputs[out_key] = str(target)
        deliveries.append({**base, "status": "done", "path": str(target)})

    if archive_path:
        outputs["zip"] = archive_path
    # Interno: sempre presente, para retomada/edição/repetição.
    outputs["data.json"] = str(paths.data_json)
    result.outputs = outputs
    result.deliveries = deliveries
    result.partial_failures = [
        failure for failure in result.partial_failures if not failure.startswith("Saída ")
    ] + failures
    write_json(paths.data_json, result)
    if write_visible_data_json is not None:
        try:
            write_json(write_visible_data_json, result)
        except Exception as exc:
            log.warning("Saída data.json visível falhou: %s", exc)
            for item in deliveries:
                if item.get("id") == "data.json":
                    item["status"] = "failed"
                    item["error"] = str(exc)[:1000] or type(exc).__name__
                    item.pop("path", None)
            result.partial_failures.append(f"Saída {label('data.json')}: falhou ({exc}).")
            write_json(paths.data_json, result)
    return deliveries


def archive_members(
    paths: OutputPaths, plan: list[dict[str, Any]], deliveries: list[dict[str, Any]], outputs: dict[str, str] | None = None,
) -> list:
    """Arquivos finais escolhidos e concluídos, mais as legendas traduzidas (vídeo fica fora do ZIP)."""
    done = {item["id"] for item in deliveries if item.get("status") == "done"}
    return [
        _path_for(paths, entry_id(entry))
        for entry in plan
        if entry.get("content") != "video" and entry_id(entry) in done
    ] + [
        Path(file) for key, file in (outputs or {}).items()
        if key.startswith("translation.") and not key.endswith(".mp4")
    ]


def missing(plan: list[dict[str, Any]], deliveries: list[dict[str, Any]]) -> set[str]:
    """Entregas do plano que não estão concluídas ou cujo arquivo sumiu."""
    state = {item.get("id"): item for item in deliveries if isinstance(item, dict)}
    out: set[str] = set()
    for entry in plan:
        key = entry_id(entry)
        item = state.get(key)
        if not item or item.get("status") != "done" or not item.get("path") or not Path(str(item["path"])).is_file():
            out.add(key)
    return out
