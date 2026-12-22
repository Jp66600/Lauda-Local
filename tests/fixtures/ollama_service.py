"""RUN-51 fake daemon: real sockets/processes and progress, no model downloads."""

import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

installed: list[dict] = []


def _sync_manifest(model: str, add: bool) -> None:
    root = os.environ.get("OLLAMA_MODELS", "").strip()
    if not root or not model:
        return
    name, _, tag = model.partition(":")
    tag = tag or "latest"
    target = Path(root) / "manifests" / "registry.ollama.ai" / "library" / name / tag
    if add:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps({"schemaVersion": 2, "config": {"size": 200}, "layers": [{"size": 800}]}), encoding="utf-8")
    elif target.is_file():
        target.unlink()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        payload = {
            "/api/version": {"version": "run51-fixture"},
            "/api/tags": {"models": installed},
            "/api/ps": {"models": []},
        }.get(self.path)
        if payload is None:
            self.send_error(404)
            return
        body = json.dumps(payload).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        model = json.loads(raw).get("model")
        if self.path == "/api/show":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"model_info":{},"details":{}}')
            return
        if self.path != "/api/pull":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()
        for completed in (250, 500, 1000):
            self.wfile.write((json.dumps({"status": "pulling fixture", "completed": completed, "total": 1000}) + "\n").encode())
            self.wfile.flush()
            time.sleep(0.4)
        installed.append({"name": model, "size": 1000, "details": {}})
        _sync_manifest(model, True)
        self.wfile.write(b'{"status":"success"}\n')

    def do_DELETE(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        model = json.loads(raw or "{}").get("model")
        if self.path != "/api/delete":
            self.send_error(404)
            return
        installed[:] = [m for m in installed if m["name"] != model]
        _sync_manifest(model, False)
        self.send_response(200)
        self.end_headers()


if __name__ == "__main__":
    host = urlparse(os.environ["OLLAMA_HOST"])
    server = ThreadingHTTPServer((host.hostname, host.port), Handler)
    Path(os.environ["LAUDA_RUN51_STATE"]).write_text(json.dumps({
        "pid": os.getpid(), "root_pid": int(os.environ.get("LAUDA_RUN51_ROOT_PID", os.getpid())),
        "host": os.environ["OLLAMA_HOST"],
    }))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        while True:
            time.sleep(1)
    finally:
        server.shutdown()
        server.server_close()
