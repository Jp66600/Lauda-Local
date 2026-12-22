"""Exporta um trecho independente do vídeo original e das entregas do trabalho."""

from __future__ import annotations

import math
import os
import tempfile
import threading
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from typing import Any

from .ffmpeg_tools import resolve_tools
from .probe import probe_media
from .types import SegmentInfo
from .video_subtitle import (
    VideoEncodeCancelled,
    VideoSubtitleError,
    compose_styled_subtitles,
    display_geometry_from_probe,
    run_video_encode,
    write_styled_subtitle_filter,
)


def render_video_clip(
    source: Path,
    target: Path,
    cues: list[SegmentInfo],
    *,
    margin: float,
    burn_subtitles: bool,
    style: dict[str, Any] | None = None,
    density: str | None = None,
    progress: Callable[[float], None],
    cancel: threading.Event,
) -> Path:
    probe = probe_media(source)
    stream = next((video for video in probe.video if video.nb_frames != 1), None)
    duration = (stream.duration or probe.duration) if stream else None
    if stream is None or duration is None or not math.isfinite(duration) or duration <= 0:
        raise VideoSubtitleError("Não foi possível determinar a duração do vídeo original.")
    if not cues:
        raise VideoSubtitleError("Selecione pelo menos uma legenda para exportar o clipe.")

    selection_start = min(cue.start for cue in cues)
    if selection_start >= duration:
        raise VideoSubtitleError("A seleção está fora da duração do vídeo original.")
    start = max(0.0, selection_start - margin)
    end = min(duration, max(cue.end for cue in cues) + margin)
    length = end - start
    if length <= 0:
        raise VideoSubtitleError("A seleção está fora da duração do vídeo original.")

    if os.path.lexists(target):
        raise VideoSubtitleError("Já existe um arquivo com esse nome. Escolha outro nome ou pasta.")

    ffmpeg = resolve_tools().ffmpeg
    cmd = [
        ffmpeg, "-hide_banner", "-nostdin", "-n", "-progress", "pipe:1", "-nostats", "-v", "error",
        "-ss", f"{start:.6f}", "-i", str(source), "-t", f"{length:.6f}",
        "-map", f"0:{stream.index}", "-map", "0:a?", "-map_chapters", "-1",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
    ]

    filters = []
    with tempfile.TemporaryDirectory(prefix="lauda-clip-ass-") as work:
        if burn_subtitles:
            relative_cues = [
                SegmentInfo(
                    cue.id, max(cue.start, start) - start, min(cue.end, end) - start,
                    cue.text, cue.speaker, style_override=cue.style_override, subtitle_locked=True, subtitle_preferences=cue.subtitle_preferences,
                    words=[replace(word, start=word.start - start, end=word.end - start) for word in cue.words if word.start >= start and word.end <= end],
                )
                for cue in cues if cue.start < end and cue.end > start
            ]
            comps = compose_styled_subtitles(relative_cues, display_geometry_from_probe(probe), style, density)
            filters.append(write_styled_subtitle_filter(Path(work), comps))
        filters.append("pad=ceil(iw/2)*2:ceil(ih/2)*2")
        cmd.extend(["-vf", ",".join(filters)])

        if cancel.is_set():
            raise VideoEncodeCancelled("Exportação do clipe cancelada.")
        try:
            target.parent.mkdir()
            created_folder = True
        except FileExistsError:
            created_folder = False
        try:
            with tempfile.TemporaryDirectory(prefix=".lauda-clip-", dir=target.parent) as temporary:
                rendered = Path(temporary) / "clip.mp4"
                run_video_encode([*cmd, str(rendered)], lambda pos: progress(min(0.99, pos / length)), cancel)
                output = probe_media(rendered)
                # MP4 áudio/vídeo termina em fronteiras de amostra e quadro.
                frame_rate = stream.avg_fps or stream.fps or 24.0
                tolerance = max(0.05, 1 / frame_rate + 0.025)
                if not output.video or (probe.has_audio and not output.has_audio):
                    raise VideoSubtitleError("O clipe perdeu a faixa de vídeo ou de áudio.")
                if output.duration is None or abs(output.duration - length) > tolerance:
                    raise VideoSubtitleError(f"A duração do clipe divergiu dos {length:.3f} s solicitados.")
                if cancel.is_set():
                    raise VideoEncodeCancelled("Exportação do clipe cancelada.")
                try:
                    # Publica apenas um MP4 validado e recusa sobrescrever até em caso de corrida.
                    if os.name == "nt":
                        rendered.rename(target)
                    else:
                        os.link(rendered, target)
                except FileExistsError as exc:
                    raise VideoSubtitleError("Já existe um arquivo com esse nome. Escolha outro nome ou pasta.") from exc
        finally:
            if created_folder:
                try:
                    target.parent.rmdir()
                except OSError:
                    pass  # Contém o clipe validado ou outro arquivo criado pelo usuário.
    return target
