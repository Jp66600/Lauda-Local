"""RUN-53: ensaio opt-in, sem rede, com fala/pesos locais e processos isolados.

Exemplo: python scripts/benchmark_asr.py --engine vulkan --input fala.wav
  --models-dir models --models small medium --output build/asr-vulkan.json
O tempo inclui carga do modelo e VAD, mas exclui a partida do Python.
"""
from __future__ import annotations

import argparse
import ctypes
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))


class GpuMemory:
    """Contador Windows por PID; None quando não verificável, nunca zero fictício."""
    def __init__(self):
        self.query = ctypes.c_void_p()
        self.counter = ctypes.c_void_p()
        self.ready = False
        if sys.platform != "win32":
            return
        self.pdh = ctypes.windll.pdh
        self.pdh.PdhOpenQueryW.argtypes = [ctypes.c_wchar_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_void_p)]
        self.pdh.PdhAddEnglishCounterW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_void_p)]
        self.pdh.PdhCollectQueryData.argtypes = [ctypes.c_void_p]
        self.pdh.PdhGetFormattedCounterArrayW.argtypes = [ctypes.c_void_p, ctypes.c_uint32,
            ctypes.POINTER(ctypes.c_uint32), ctypes.POINTER(ctypes.c_uint32), ctypes.c_void_p]
        self.pdh.PdhCloseQuery.argtypes = [ctypes.c_void_p]
        if self.pdh.PdhOpenQueryW(None, 0, ctypes.byref(self.query)) == 0:
            self.ready = self.pdh.PdhAddEnglishCounterW(self.query, r"\GPU Process Memory(*)\Dedicated Usage", 0, ctypes.byref(self.counter)) == 0

    def sample(self, pids: set[int]) -> int | None:
        if not self.ready:
            return None
        from ctypes import wintypes

        class Value(ctypes.Structure):
            _fields_ = [("status", wintypes.DWORD), ("value", ctypes.c_int64)]

        class Item(ctypes.Structure):
            _fields_ = [("name", wintypes.LPWSTR), ("value", Value)]

        if self.pdh.PdhCollectQueryData(self.query) != 0:
            return None
        size, count = ctypes.c_uint32(), ctypes.c_uint32()
        self.pdh.PdhGetFormattedCounterArrayW(self.counter, 0x400, ctypes.byref(size), ctypes.byref(count), None)
        if not size.value:
            return None
        buffer = ctypes.create_string_buffer(size.value)
        if self.pdh.PdhGetFormattedCounterArrayW(self.counter, 0x400, ctypes.byref(size), ctypes.byref(count), buffer) != 0:
            return None
        items = ctypes.cast(buffer, ctypes.POINTER(Item))
        return sum(items[i].value.value for i in range(count.value)
                   if items[i].value.status in (0, 1) and any(items[i].name.startswith(f"pid_{pid}_") for pid in pids))

    def close(self):
        if sys.platform == "win32" and self.query:
            self.pdh.PdhCloseQuery(self.query)


def worker(args):
    from lauda.config import JobOptions
    from lauda.hardware import RuntimeChoice
    from lauda.transcribe import transcribe_audio

    options = JobOptions(input_path=args.input, output_dir=args.output.parent, models_dir=args.models_dir,
        model=args.models[0], device="vulkan" if args.engine == "vulkan" else "cpu", language="pt",
        beam_size=1, cpu_threads=6, vad=True, word_timestamps=args.words)
    started = time.perf_counter()
    if args.engine == "directml":
        from lauda.hardware import detect_hardware
        from lauda.onnx_engine import transcribe

        gpu = detect_hardware().graphics
        choice = RuntimeChoice("dml", "float16", options.model, gpu.name if gpu else None, [], engine="onnx")
        result = transcribe(args.input, options, choice)
    else:
        result = transcribe_audio(args.input, options)
    elapsed = time.perf_counter() - started
    print(json.dumps({"seconds": elapsed, "duration": result.duration, "speed_x": (result.duration or 0) / elapsed,
        "text": result.text, "engine": result.runtime.engine if result.runtime else None,
        "device": result.runtime.device if result.runtime else None,
        "device_name": result.runtime.device_name if result.runtime else None,
        "words": sum(len(s.words) for s in result.segments)}, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", choices=("cpu", "vulkan", "directml"), required=True)
    parser.add_argument("--input", type=Path, required=True, help="WAV PCM mono 16 kHz local")
    parser.add_argument("--models-dir", type=Path, required=True)
    parser.add_argument("--models", nargs="+", default=["small"])
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--repeats", type=int, default=3, choices=range(1, 11))
    parser.add_argument("--words", action="store_true")
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    os.environ.update(LAUDA_OFFLINE="1", HF_HUB_OFFLINE="1", PYTHONUTF8="1")
    if args.worker:
        worker(args)
        return
    import psutil

    from lauda.ffmpeg_tools import hidden_console
    from lauda.runner import _kill
    from lauda.utils import sha256_file

    args.output.parent.mkdir(parents=True, exist_ok=True)
    evidence = {"input_sha256": sha256_file(args.input), "engine": args.engine, "samples": [],
                "timing": "inclui carga e VAD; exclui partida Python", "sample_period_seconds": 0.1}
    startupinfo, flags = hidden_console()
    for model in args.models:
        for repeat in range(args.repeats):
            command = [sys.executable, str(Path(__file__).resolve()), "--worker", "--engine", args.engine,
                "--input", str(args.input.resolve()), "--models-dir", str(args.models_dir.resolve()),
                "--models", model, "--output", str(args.output.resolve())] + (["--words"] if args.words else [])
            log_path = args.output.with_name(f"{args.output.stem}-{model}-{repeat}.log")
            output_path = args.output.with_name(f"{args.output.stem}-{model}-{repeat}.result.json")
            gpu_memory = GpuMemory()
            rss, vram = 0, None
            try:
                with log_path.open("wb") as error, output_path.open("wb") as out:
                    child = subprocess.Popen(command, stdout=out, stderr=error, startupinfo=startupinfo,
                                             creationflags=flags, start_new_session=os.name != "nt")
                    deadline = time.monotonic() + 300
                    try:
                        process = psutil.Process(child.pid)
                        while child.poll() is None:
                            if time.monotonic() > deadline:
                                raise TimeoutError("Ensaio excedeu 300 s")
                            try:
                                processes = [process, *process.children(recursive=True)]
                            except psutil.NoSuchProcess:
                                break  # O processo pode encerrar entre poll() e a enumeração.
                            memory = 0
                            for p in processes:
                                try:
                                    memory += p.memory_info().rss
                                except psutil.NoSuchProcess:
                                    pass
                            rss = max(rss, memory)
                            sample = gpu_memory.sample({p.pid for p in processes})
                            if sample is not None:
                                vram = max(vram or 0, sample)
                            time.sleep(0.1)
                        if child.returncode:
                            raise RuntimeError(f"Ensaio falhou; consulte {log_path}")
                    finally:
                        if child.poll() is None:
                            _kill(child)
                            child.wait(timeout=15)
                result = json.loads(output_path.read_text(encoding="utf-8"))
                result.update(model=model, repeat=repeat, peak_tree_rss_bytes=rss, peak_dedicated_gpu_bytes=vram)
                evidence["samples"].append(result)
                args.output.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                print(json.dumps(result, ensure_ascii=False), flush=True)
            finally:
                gpu_memory.close()


if __name__ == "__main__":
    main()
