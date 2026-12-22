"""Subprocess for opt-in RUN-13 inference; no downloads or fake ASR."""

from __future__ import annotations

import json
import sys
import threading
import time
from dataclasses import asdict
from pathlib import Path

from lauda import json_store, transcribe
from lauda.config import JobOptions
from lauda.pipeline import process_media
from lauda.serialize import to_json_dict


def main():
    config = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    options = JobOptions.from_dict(config["options"])
    evidence = {"snapshots": [], "model_load_seconds": [], "events": []}
    original_atomic = json_store._atomic
    original_load = transcribe._load_model

    def atomic(path, value):
        started = time.perf_counter()
        original_atomic(path, value)
        if path.name == "asr-windows.json":
            evidence["snapshots"].append({"seconds": time.perf_counter() - started,
                                           "bytes": path.stat().st_size,
                                           "windows": len(value["windows"])})

    def load(*args):
        started = time.perf_counter()
        result = original_load(*args)
        evidence["model_load_seconds"].append(time.perf_counter() - started)
        return result

    json_store._atomic = atomic
    transcribe._load_model = load

    def progress(stage, fraction, message):
        evidence["events"].append([stage, fraction, message])
        if stage == "asr" and message == f"janela {config.get('pause_window')}/{config['count']} salva":
            Path(config["ready"]).write_text(json.dumps(evidence), encoding="utf-8")
            threading.Event().wait(300)  # Parent kills this real process here.
            raise TimeoutError("Parent did not terminate the worker")

    started = time.perf_counter()
    if config.get("native"):
        result = transcribe.transcribe_audio(options.input_path, options)
        evidence["result"] = asdict(result)
    else:
        result = process_media(options, progress, resume=config.get("resume", True),
                               checkpoint_root=Path(config["checkpoints"]))
        evidence["result"] = to_json_dict(result)
    evidence["seconds"] = time.perf_counter() - started
    Path(config["evidence"]).write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
