"""Killed by the RUN-13 regression after fsync, before atomic replacement."""

import sys
import threading
from pathlib import Path

from lauda import json_store


def before_replace(*_):
    Path(sys.argv[2]).write_text("ready", encoding="utf-8")
    threading.Event().wait(30)
    raise TimeoutError("Parent did not terminate snapshot writer")


json_store.os.replace = before_replace
json_store._atomic(Path(sys.argv[1]), {"interrupted": True})
