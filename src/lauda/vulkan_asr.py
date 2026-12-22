"""Whisper.cpp/Vulkan local: pesos explícitos, processo supervisionado e GPU verificável.

O executável é provisionado pelo operador (LAUDA_WHISPER_CPP ou
models/whisper.cpp/whisper-cli.exe). Consultas nunca executam nem baixam binários.
"""
from __future__ import annotations

import json
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from .config import JobOptions
from .ffmpeg_tools import hidden_console
from .hardware import RuntimeChoice, short_gpu_label
from .progress import emit_stage_progress, stage_heartbeat
from .types import LanguageInfo, SegmentInfo, WordInfo

log = logging.getLogger("lauda.vulkan")
REPO = "ggerganov/whisper.cpp"
# Multilíngues. Distil-large-v3 é destinado ao inglês e não é homologado aqui.
MODELS = {
    "tiny": ("ggml-tiny.bin", 77691713),
    "small": ("ggml-small-q5_1.bin", 190085487),
    "medium": ("ggml-medium-q5_0.bin", 539212467),
    "large-v3-turbo": ("ggml-large-v3-turbo-q5_0.bin", 574041195),
    "large-v3": ("ggml-large-v3-q5_0.bin", 1081140203),
}
# Orçamento conservador, independente da estimativa int8 do CTranslate2.
VRAM_GB = {"tiny": 0.8, "small": 1.5, "medium": 3.0, "large-v3-turbo": 3.0, "large-v3": 4.5}


def binary(models_dir: Path) -> Path | None:
    configured = os.environ.get("LAUDA_WHISPER_CPP", "").strip()
    candidate = Path(configured) if configured else models_dir / "whisper.cpp" / (
        "whisper-cli.exe" if os.name == "nt" else "whisper-cli"
    )
    if candidate.is_file():
        return candidate.resolve()
    if configured:
        return None  # Um caminho explícito incorreto não escolhe outro executável.
    found = shutil.which("whisper-cli")
    return Path(found).resolve() if found else None


def model_path(models_dir: Path, model: str) -> Path:
    if model not in MODELS:
        raise ValueError(f"Modelo Vulkan não homologado: {model}")
    return models_dir / "ggml" / model / MODELS[model][0]


def installed(models_dir: Path, model: str) -> bool:
    if model not in MODELS:
        return False
    try:
        p = model_path(models_dir, model)
        # Tamanho conhecido impede que .part/truncamentos sejam anunciados como prontos.
        return p.is_file() and p.stat().st_size == MODELS[model][1]
    except OSError:
        return False


def verify_gpu(stderr: str, expected_gpu: str) -> None:
    """Enumerar uma GPU não prova offload; exigir backend efetivamente escolhido."""
    if not re.search(r"using Vulkan\d+ backend", stderr):
        raise RuntimeError("O whisper.cpp não confirmou o backend Vulkan; resultado CPU recusado.")
    if expected_gpu and expected_gpu.casefold() not in stderr.casefold():
        raise RuntimeError(f"O whisper.cpp não confirmou a placa esperada: {expected_gpu}.")


def _seconds(raw: Any) -> float:
    if type(raw) not in (int, float) or not math.isfinite(raw) or raw < 0:
        raise ValueError("Tempo inválido na saída do whisper.cpp.")
    return float(raw) / 1000


def parse_segments(data: dict[str, Any], *, offset: float = 0, words: bool = False) -> list[SegmentInfo]:
    result: list[SegmentInfo] = []
    for entry in data["transcription"]:
        text = entry["text"].strip()
        if not text:
            continue
        start, end = (_seconds(entry["offsets"][key]) + offset for key in ("from", "to"))
        if end < start:
            raise ValueError("Intervalo invertido na saída do whisper.cpp.")
        word_items: list[WordInfo] = []
        if words:
            for token in entry.get("tokens", []):
                piece = token["text"]
                if token.get("id", 50257) >= 50257 or not piece or "offsets" not in token:
                    continue
                a, b = (_seconds(token["offsets"][key]) + offset for key in ("from", "to"))
                a, b = max(start, min(end, a)), max(start, min(end, b))
                if b < a:
                    raise ValueError("Tempo de palavra invertido na saída Vulkan.")
                if word_items and not piece[0].isspace():
                    word_items[-1].word += piece
                    word_items[-1].end = max(word_items[-1].end, b)
                elif piece.strip():
                    word_items.append(WordInfo(start=a, end=b, word=piece.strip(), probability=token.get("p")))
        result.append(SegmentInfo(id=len(result), start=start, end=end, text=text, words=word_items))
    return result


def _invoke(args: list[str], *, timeout: float, progress: Any, label: str) -> str:
    from .runner import _kill
    from .win_process import assign_process_to_job, close_job, create_kill_on_close_job

    startupinfo, flags = hidden_console()
    job = create_kill_on_close_job()
    # Arquivos temporários drenam ambas as saídas sem pipes bloqueáveis ou RAM ilimitada.
    try:
        with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
            # No POSIX, herda o grupo do worker para que o supervisor também
            # encerre o CLI ao cancelar/matar o worker. O CLI não cria filhos.
            child = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr, startupinfo=startupinfo,
                                     creationflags=flags)
            try:
                if os.name == "nt" and (not job or not assign_process_to_job(job, child)):
                    raise RuntimeError("Não foi possível supervisionar o processo Vulkan.")
                with stage_heartbeat(progress, 0.05, lambda sec: f"Transcrevendo ({label}, {sec:.0f}s)...",
                                     interval=3, substage="transcribing", indeterminate=True, engine_label=label):
                    deadline = time.monotonic() + timeout
                    while child.poll() is None:
                        if any(os.fstat(stream.fileno()).st_size > 8 * 1024**2 for stream in (stdout, stderr)):
                            raise RuntimeError("Saída técnica Vulkan excedeu o limite de 8 MiB.")
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            raise subprocess.TimeoutExpired(args, timeout)
                        try:
                            child.wait(timeout=min(0.2, remaining))
                        except subprocess.TimeoutExpired:
                            pass
                stderr.seek(0, 2)
                size = stderr.tell()
                if size > 8 * 1024**2 or os.fstat(stdout.fileno()).st_size > 8 * 1024**2:
                    raise RuntimeError("Saída técnica Vulkan excedeu o limite de 8 MiB.")
                stderr.seek(0)
                detail = stderr.read().decode("utf-8", errors="replace")
                if child.returncode:
                    raise RuntimeError(f"whisper.cpp falhou ({child.returncode}): {detail[-4000:]}")
                return detail
            finally:
                if child.poll() is None:
                    if os.name == "nt":
                        _kill(child)
                    else:
                        child.kill()
                    child.wait(timeout=15)
    finally:
        close_job(job)


def transcribe(wav_path: Path, options: JobOptions, choice: RuntimeChoice, *, progress: Any = None,
               media_duration: float | None = None) -> Any:
    from .onnx_engine import SAMPLE_RATE, _read_wav, _windows
    from .transcribe import TranscriptionOutput

    exe = binary(options.models_dir)
    if exe is None or not installed(options.models_dir, choice.model):
        raise FileNotFoundError("Configure o motor Vulkan e baixe os pesos GGML em Modelos e Downloads.")
    audio = _read_wav(wav_path)
    duration = len(audio) / SAMPLE_RATE
    label = f"{short_gpu_label(choice.device_name) or 'GPU'} · Vulkan"
    emit_stage_progress(progress, 0, "Analisando voz e silêncio (VAD)...", substage="asr_vad",
                        indeterminate=True, engine_label=label)
    windows = _windows(audio, options)
    segments: list[SegmentInfo] = []
    started = time.monotonic()
    language = options.language_code or "auto"
    details = ""
    with tempfile.TemporaryDirectory(prefix="lauda-vulkan-") as scratch:
        import wave

        root = Path(scratch)
        for index, (start, end) in enumerate(windows):
            sample = root / "window.wav"
            with wave.open(str(sample), "wb") as target:
                target.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
                target.writeframes((audio[start:end] * 32768).clip(-32768, 32767).astype("<i2").tobytes())
            output = root / "result"
            args = [str(exe), "-m", str(model_path(options.models_dir, choice.model)), "-f", str(sample),
                    "-of", str(output), "-ojf", "-l", language, "-t", str(options.effective_cpu_threads),
                    "-bs", str(options.beam_size), "-tp", str(options.temperature), "-nfa"]
            if not options.condition_on_previous_text:
                args.extend(["-mc", "0"])
            if options.asr_translate:
                args.append("-tr")
            if options.effective_initial_prompt:
                args.extend(["--prompt", options.effective_initial_prompt])
            # Sem `-ml 1 -sow`: isso faria de cada palavra um segmento e a
            # diarização procuraria uma voz por palavra. O JSON completo (`-ojf`)
            # já traz o tempo de cada token, que `parse_segments` agrupa.
            details = _invoke(args, timeout=600, progress=progress, label=label)
            verify_gpu(details, choice.device_name or "")
            json_path = output.with_suffix(".json")
            if json_path.stat().st_size > 16 * 1024**2:
                raise ValueError("Resultado Vulkan excedeu 16 MiB por janela.")
            data = json.loads(json_path.read_text(encoding="utf-8"))
            detected = data.get("result", {}).get("language")
            if detected and language == "auto":
                language = detected
            for segment in parse_segments(data, offset=start / SAMPLE_RATE, words=options.word_timestamps):
                segment.id = len(segments)
                segments.append(segment)
            pos = end / SAMPLE_RATE
            emit_stage_progress(progress, (index + 1) / len(windows), f"Transcrevendo ({label})...",
                                substage="transcribing", indeterminate=False, engine_label=label,
                                audio_pos=pos, audio_total=duration, speed_x=pos / max(0.001, time.monotonic() - started))
    log.info("Vulkan confirmado: %s; modelo=%s", choice.device_name, choice.model)
    return TranscriptionOutput(segments=segments, text=" ".join(s.text for s in segments),
        language=LanguageInfo(code=None if language == "auto" else language,
                              source="manual" if options.language_code else "auto"),
        duration=duration, duration_after_vad=sum(b - a for a, b in windows) / SAMPLE_RATE,
        runtime=choice, engine_version="whisper.cpp Vulkan", model_path=str(model_path(options.models_dir, choice.model)))
