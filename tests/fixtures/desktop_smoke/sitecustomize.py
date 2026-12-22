"""Retém somente o início do ffprobe para observar a suspensão do worker real.

O pipeline, o supervisor e o ffmpeg continuam reais; não há inferência de ASR.
O hook existe apenas no PYTHONPATH temporário do harness.
"""

import json
import os
import sys
import time
from pathlib import Path

gate = os.environ.get("LAUDA_SMOKE_GATE")
if gate and any(arg.endswith(".json") and not arg.endswith("request.json") for arg in sys.argv):
    import lauda.pipeline as pipeline

    original_probe = pipeline.probe_media

    def gated_probe(source):
        if Path(source).name == "first.mp4":
            directory = Path(gate)
            with (directory / "entered.jsonl").open("a", encoding="utf-8") as stream:
                stream.write(json.dumps({"pid": os.getpid(), "at": time.time() * 1000}) + "\n")
            deadline = time.monotonic() + 30
            while not (directory / "release").exists():
                if time.monotonic() > deadline:
                    raise RuntimeError("Timeout da fixture de pausa do harness.")
                with (directory / "pulse").open("a", encoding="utf-8") as stream:
                    stream.write(".")
                time.sleep(0.05)
        return original_probe(source)

    pipeline.probe_media = gated_probe
