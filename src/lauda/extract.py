"""Extração/normalização do áudio para STT: WAV PCM 16-bit, 16 kHz, mono.

O ffmpeg trabalha em streaming: nem o vídeo nem o WAV completo passam pela RAM
do Python. O arquivo temporário é sempre removido no `finally`.
"""

from __future__ import annotations

import logging
import os
import subprocess
import tempfile
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

from .config import TARGET_CHANNELS, TARGET_SAMPLE_RATE
from .errors import ExtractionError, UnsupportedMediaError
from .ffmpeg_tools import hidden_console, resolve_tools
from .progress import emit_stage_progress, format_clock
from .types import ProbeResult
from .win_process import terminate_descendants

log = logging.getLogger("lauda.extract")


@contextmanager
def temp_wav_path(prefix: str = "lauda_", keep: bool = False) -> Iterator[Path]:
    """Cria um caminho .wav temporário e garante a remoção ao sair do bloco."""
    handle, name = tempfile.mkstemp(prefix=prefix, suffix=".wav")
    os.close(handle)  # o ffmpeg escreve por cima; só queremos o nome reservado
    path = Path(name)
    try:
        yield path
    finally:
        if keep:
            log.info("Arquivo temporário mantido a pedido: %s", path)
        else:
            try:
                path.unlink(missing_ok=True)
            except OSError as exc:  # pragma: no cover - antivírus/lock no Windows
                log.warning("Não consegui remover o temporário %s: %s", path, exc)


def extract_audio(
    source: Path,
    destination: Path,
    *,
    probe: ProbeResult | None = None,
    stream_index: int | None = None,
    timeout: float | None = None,
    threads: int = 0,
    progress: Callable[..., None] | None = None,
    cancel: threading.Event | None = None,
) -> Path:
    """Converte a primeira trilha de áudio de `source` em WAV 16 kHz mono.

    `stream_index` é o índice absoluto do stream no container (o mesmo que o
    ffprobe reporta); quando None usa a primeira trilha de áudio.
    """
    source, destination = Path(source), Path(destination)
    if probe is not None and not probe.has_audio:
        raise UnsupportedMediaError(
            f"O arquivo {source.name} não possui trilha de áudio.",
            hint="Vídeos mudos geram relatório de metadados, mas não há o que transcrever.",
        )

    destination.parent.mkdir(parents=True, exist_ok=True)
    mapping = f"0:{stream_index}" if stream_index is not None else "0:a:0"
    tools = resolve_tools()
    args = [
        tools.ffmpeg,
        "-hide_banner",
        "-nostdin",
        "-progress", "pipe:1",
        "-nostats",
        "-loglevel", "error",
        "-y",
    ]
    if threads > 0:
        args += ["-threads", str(threads)]
    args += [
        "-i", str(source),
        "-map", mapping,
        "-vn", "-sn", "-dn",
        "-ac", str(TARGET_CHANNELS),
        "-ar", str(TARGET_SAMPLE_RATE),
        "-acodec", "pcm_s16le",
        "-f", "wav",
        str(destination),
    ]
    total_duration = probe.duration if probe and probe.duration and probe.duration > 0 else None
    total_us = (total_duration * 1_000_000.0) if total_duration else None
    emit_stage_progress(
        progress,
        0.0,
        "Extraindo áudio em 16 kHz mono...",
        substage="extract",
        indeterminate=total_us is None,
        audio_pos=0.0 if total_duration else None,
        audio_total=total_duration,
    )

    log.debug("exec: %s", " ".join(args))
    startupinfo, creationflags = hidden_console()
    proc = subprocess.Popen(
        args,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        startupinfo=startupinfo,
        creationflags=creationflags,
    )
    stderr_lines: list[str] = []

    def drain_err() -> None:
        if proc.stderr is None:
            return
        for line in proc.stderr:
            stderr_lines.append(line.rstrip())
            if len(stderr_lines) > 40:
                stderr_lines.pop(0)

    err_thread = threading.Thread(target=drain_err, daemon=True)
    err_thread.start()

    timed_out = threading.Event()
    stop_watch = threading.Event()
    started_at = time.monotonic()

    def watch() -> None:
        while not stop_watch.wait(0.1):
            if proc.poll() is not None:
                return
            if cancel is not None and cancel.is_set():
                terminate_descendants(proc.pid)
                try:
                    proc.kill()
                except OSError:
                    pass
                return
            if timeout is not None and (time.monotonic() - started_at) >= timeout:
                timed_out.set()
                terminate_descendants(proc.pid)
                try:
                    proc.kill()
                except OSError:
                    pass
                return

    if cancel is not None or timeout is not None:
        threading.Thread(target=watch, daemon=True).start()

    last_emit = 0.0
    last_frac = -1.0
    try:
        if proc.stdout is not None:
            for line in proc.stdout:
                if cancel is not None and cancel.is_set():
                    raise ExtractionError("Extração de áudio cancelada.")
                key, sep, val = line.strip().partition("=")
                if not sep:
                    continue
                if key in ("out_time_us", "out_time_ms") and val.isdigit():
                    raw_val = int(val)
                    pos_s = raw_val / 1_000_000.0
                    now = time.monotonic()
                    if total_us:
                        frac = min(0.99, max(0.0, raw_val / total_us))
                        if (frac - last_frac >= 0.02 or now - last_emit >= 0.25) and frac > last_frac:
                            last_frac = frac
                            last_emit = now
                            emit_stage_progress(
                                progress,
                                frac,
                                f"Extraindo áudio ({format_clock(pos_s)} / {format_clock(total_duration)})",
                                substage="extract",
                                indeterminate=False,
                                audio_pos=pos_s,
                                audio_total=total_duration,
                            )
                    elif now - last_emit >= 1.5:
                        last_emit = now
                        emit_stage_progress(
                            progress,
                            0.5,
                            f"Extraindo áudio ({format_clock(pos_s)})...",
                            substage="extract",
                            indeterminate=True,
                            audio_pos=pos_s,
                        )
        rc = proc.wait()
        stop_watch.set()
        err_thread.join(timeout=2)
        if timed_out.is_set():
            raise ExtractionError(
                f"A extração de áudio de {source.name} excedeu o tempo limite ({timeout:.0f}s)."
            )
        if cancel is not None and cancel.is_set():
            raise ExtractionError("Extração de áudio cancelada.")
        if rc != 0:
            detail = [ln for ln in stderr_lines[-5:] if ln]
            raise ExtractionError(
                f"Falha ao extrair o áudio de {source.name}.",
                hint="\n".join(detail) or "O ffmpeg terminou com erro sem detalhar a causa.",
            )
    except Exception:
        stop_watch.set()
        if proc.poll() is None:
            terminate_descendants(proc.pid)
            try:
                proc.kill()
                proc.wait(timeout=5)
            except OSError:
                pass
        raise

    if not destination.exists() or destination.stat().st_size <= 44:  # 44 = header WAV vazio
        raise ExtractionError(
            f"O áudio extraído de {source.name} ficou vazio.",
            hint="A trilha pode estar corrompida ou ter duração zero.",
        )

    emit_stage_progress(
        progress,
        1.0,
        f"Áudio extraído ({format_clock(total_duration or wav_duration_seconds(destination))})",
        substage="extract",
        indeterminate=False,
        audio_pos=total_duration,
        audio_total=total_duration,
    )
    log.debug(
        "áudio extraído: %s (%.1f KB)", destination.name, destination.stat().st_size / 1024
    )
    return destination


def wav_duration_seconds(path: Path) -> float | None:
    """Duração de um WAV PCM lida do cabeçalho (sem depender do ffprobe)."""
    import wave

    try:
        with wave.open(str(path), "rb") as handle:
            frames = handle.getnframes()
            rate = handle.getframerate()
            return frames / float(rate) if rate else None
    except Exception:  # pragma: no cover - WAV não-PCM
        return None
