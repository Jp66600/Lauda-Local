from __future__ import annotations

import math
import os
import struct
import subprocess
import threading
import wave
from pathlib import Path

import pytest

from lauda.ffmpeg_tools import resolve_tools
from lauda.timeline_media import (
    MAX_PEAKS,
    TimelineCancelled,
    _peaks,
    _process,
    timeline_media,
)


@pytest.fixture
def audio(tmp_path: Path) -> Path:
    path = tmp_path / 'falas.wav'
    with wave.open(str(path), 'wb') as stream:
        stream.setparams((1, 2, 8000, 0, 'NONE', ''))
        stream.writeframes(b''.join(struct.pack('<h', 0 if i < 8000 else int(16000 * math.sin(i * .3))) for i in range(16000)))
    return path


def test_real_envelope_cache_invalidation_and_no_original_changes(audio: Path, tmp_path: Path):
    data = tmp_path / 'fala.data.json'
    data.write_text('{}')
    original = audio.read_bytes()
    result = timeline_media(data, audio, 'waveform', threading.Event())
    assert result['ok'] and not result['cached'] and result['hasAudio']
    assert len(result['peaks']) == 200
    assert max(result['peaks'][:100]) == 0
    assert min(result['peaks'][100:]) > .48
    assert audio.read_bytes() == original
    assert timeline_media(data, audio, 'waveform', threading.Event())['cached']
    os.utime(audio, ns=(audio.stat().st_atime_ns, audio.stat().st_mtime_ns + 1_000_000))
    assert not timeline_media(data, audio, 'waveform', threading.Event())['cached']
    for cache in (tmp_path / '.lauda/timeline').glob('*.json'):
        cache.write_text('broken')
    assert not timeline_media(data, audio, 'waveform', threading.Event())['cached']
    assert not list((tmp_path / '.lauda/timeline').glob('tmp*'))


def test_silent_video_thumbnails_and_cancel_without_cache(tmp_path: Path):
    media = tmp_path / 'silent.mp4'
    subprocess.run([resolve_tools().ffmpeg, '-v', 'error', '-f', 'lavfi', '-i',
                    'color=c=red:s=320x180:r=10:d=2', '-c:v', 'libx264', str(media)], check=True)
    data = tmp_path / 'silent.data.json'
    assert timeline_media(data, media, 'waveform', threading.Event())['hasAudio'] is False
    result = timeline_media(data, media, 'thumbnails', threading.Event())
    assert len(result['thumbnails']) == 12
    assert all(frame['url'].startswith('data:image/jpeg;base64,/9j/') for frame in result['thumbnails'])
    assert timeline_media(data, media, 'thumbnails', threading.Event())['cached']
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(TimelineCancelled):
        timeline_media(tmp_path / 'other/data.json', media, 'waveform', cancel)
    assert not (tmp_path / 'other').exists()


def test_cancel_terminates_real_ffmpeg_and_long_duration_is_bounded(audio: Path):
    cancel = threading.Event()
    proc = _process([resolve_tools().ffmpeg, '-v', 'error', '-re', '-f', 'lavfi',
                     '-i', 'sine=frequency=500', '-f', 'null', '-'], cancel)
    cancel.set()
    proc.wait(timeout=3)
    assert proc.returncode != 0
    if proc.stdout:
        proc.stdout.close()
    # Four-hour timeline: the decoder still consumes small chunks and caps bin count.
    peaks = _peaks(audio, 4 * 3600, threading.Event())
    assert 0 < len(peaks) <= MAX_PEAKS
    assert max(peaks) > .48


def test_invalid_kind_never_runs_ffmpeg(audio: Path, tmp_path: Path):
    with pytest.raises(ValueError):
        timeline_media(tmp_path / 'a.data.json', audio, 'other', threading.Event())


def test_real_one_hour_audio_keeps_small_envelope(tmp_path: Path):
    media = tmp_path / 'one-hour.flac'
    subprocess.run([resolve_tools().ffmpeg, '-v', 'error', '-f', 'lavfi', '-i',
                    'anullsrc=r=8000:cl=mono', '-t', '3600', '-c:a', 'flac', str(media)], check=True)
    result = timeline_media(tmp_path / 'long.data.json', media, 'waveform', threading.Event())
    assert result['duration'] == 3600
    assert len(result['peaks']) == MAX_PEAKS
    assert max(result['peaks']) == 0
    assert len(str(result['peaks'])) < 1_000_000


def test_audio_offset_and_shorter_stream_align_with_video(tmp_path: Path):
    media = tmp_path / 'offset.mp4'
    subprocess.run([resolve_tools().ffmpeg, '-v', 'error', '-f', 'lavfi', '-i',
                    'color=c=black:s=160x90:r=10:d=3', '-itsoffset', '1', '-f', 'lavfi',
                    '-i', 'sine=frequency=600:duration=1', '-c:v', 'libx264', '-c:a', 'aac',
                    str(media)], check=True)
    peaks = timeline_media(tmp_path / 'offset.data.json', media, 'waveform', threading.Event())['peaks']
    assert len(peaks) == 300
    assert max(peaks[:90]) < .001
    assert min(peaks[110:190]) > .1
    assert max(peaks[220:]) < .001
