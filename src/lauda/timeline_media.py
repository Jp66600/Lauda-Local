"""Bounded, disposable timeline references. Originals are only read by ffmpeg."""

from __future__ import annotations

import array
import base64
import hashlib
import json
import math
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from .ffmpeg_tools import hidden_console, resolve_tools
from .probe import probe_media

MAX_PEAKS = 120_000
SAMPLE_RATE = 8000
THUMBNAILS = 12


class TimelineCancelled(Exception):
    pass


def _check(cancel: threading.Event) -> None:
    if cancel.is_set():
        raise TimelineCancelled()


def _process(args: list[str], cancel: threading.Event) -> subprocess.Popen[bytes]:
    _check(cancel)
    startup, flags = hidden_console()
    proc = subprocess.Popen(
        args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        startupinfo=startup, creationflags=flags,
    )

    def watch() -> None:
        deadline = time.monotonic() + 600
        while proc.poll() is None:
            if cancel.wait(0.05) or time.monotonic() > deadline:
                proc.kill()
                return

    threading.Thread(target=watch, daemon=True).start()
    return proc


def _peaks(media: Path, duration: float, cancel: threading.Event) -> list[float]:
    # Decode incrementally: neither PCM nor a complete audio file lives in RAM.
    bucket = max(80, math.ceil(duration * SAMPLE_RATE / MAX_PEAKS))
    args = [resolve_tools().ffmpeg, '-v', 'error', '-nostdin', '-threads', '1',
            '-i', str(media), '-map', '0:a:0', '-vn', '-ac', '1', '-ar', str(SAMPLE_RATE),
            '-af', 'aresample=8000:async=1:first_pts=0,apad',
            '-t', str(duration), '-f', 's16le', 'pipe:1']
    peaks: list[float] = []
    proc = _process(args, cancel)
    try:
        if proc.stdout is None:  # defensive: stdout is always PIPE above
            raise RuntimeError('Canal de áudio indisponível.')
        count = peak = 0
        pending = b''
        while chunk := proc.stdout.read(32768):
            _check(cancel)
            chunk = pending + chunk
            pending = chunk[len(chunk) // 2 * 2:]
            samples = array.array('h', chunk[:len(chunk) // 2 * 2])
            if sys.byteorder != 'little':
                samples.byteswap()
            for sample in samples:
                peak = max(peak, abs(sample))
                count += 1
                if count == bucket:
                    peaks.append(round(peak / 32768, 4))
                    count = peak = 0
        _check(cancel)
        if proc.wait() != 0:
            raise RuntimeError('Não foi possível preparar a forma de onda.')
        if count:
            peaks.append(round(peak / 32768, 4))
        return peaks[:MAX_PEAKS]
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()
        if proc.stdout:
            proc.stdout.close()


def _thumbnails(media: Path, duration: float, cancel: threading.Event) -> list[dict]:
    frames = []
    for index in range(THUMBNAILS):
        seconds = duration * index / THUMBNAILS
        proc = _process([
            resolve_tools().ffmpeg, '-v', 'error', '-nostdin', '-threads', '1',
            '-ss', str(seconds), '-i', str(media), '-map', '0:v:0', '-an',
            '-frames:v', '1', '-vf', 'scale=160:90:force_original_aspect_ratio=decrease',
            '-c:v', 'mjpeg', '-threads', '1', '-f', 'image2pipe', 'pipe:1',
        ], cancel)
        image, _ = proc.communicate()
        _check(cancel)
        if proc.returncode != 0 or not image or len(image) > 50_000:
            continue
        frames.append({'time': seconds, 'url': 'data:image/jpeg;base64,' + base64.b64encode(image).decode('ascii')})
    return frames


def timeline_media(data_path: Path, media: Path, kind: str, cancel: threading.Event) -> dict:
    if kind not in ('waveform', 'thumbnails'):
        raise ValueError('Referência de timeline inválida.')
    _check(cancel)
    stat = media.stat()
    identity = [str(media.resolve()), stat.st_size, stat.st_mtime_ns, 2, kind]
    key = hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:24]
    folder = data_path.parent / '.lauda' / 'timeline'
    cache = folder / f'{key}.json'
    try:
        if cache.stat().st_size <= 1_800_000:
            cached = json.loads(cache.read_text(encoding='utf-8'))
            if cached.get('identity') == identity:
                return {**cached['result'], 'cached': True}
    except (OSError, ValueError, KeyError, AttributeError):
        pass
    probe = probe_media(media)
    _check(cancel)
    duration = probe.duration or 0
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError('Duração da mídia indisponível.')
    result: dict = {'ok': True, 'kind': kind, 'duration': duration, 'cached': False}
    if kind == 'waveform':
        result['peaks'] = _peaks(media, duration, cancel) if probe.audio else []
        result['hasAudio'] = bool(probe.audio)
    else:
        result['thumbnails'] = _thumbnails(media, duration, cancel) if probe.video else []
    _check(cancel)
    # Atomic replacement; cancelled/failed extraction never publishes partial cache.
    folder.mkdir(parents=True, exist_ok=True)
    temporary: str | None = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=folder, delete=False) as stream:
            temporary = stream.name
            json.dump({'identity': identity, 'result': result}, stream, ensure_ascii=False)
        _check(cancel)
        os.replace(temporary, cache)
    finally:
        if temporary:
            Path(temporary).unlink(missing_ok=True)
    return result
