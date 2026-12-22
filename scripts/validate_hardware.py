"""Opt-in evidence collector. Never installs weights or starts an Ollama service."""

from __future__ import annotations

import argparse
import json
import math
import os
import platform
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))


def collect_runtimes() -> dict[str, object]:
    """Collect installed runtime versions without loading heavy weights or failing on optional packages."""
    runtimes: dict[str, object] = {}
    for pkg in ("faster-whisper", "ctranslate2", "onnxruntime", "onnxruntime-directml", "optimum", "psutil"):
        try:
            runtimes[pkg] = metadata.version(pkg)
        except metadata.PackageNotFoundError:
            runtimes[pkg] = None
    try:
        import onnxruntime

        runtimes["onnx_providers"] = onnxruntime.get_available_providers()
    except Exception:
        runtimes["onnx_providers"] = []
    return runtimes


def correlate_server_log(
    log_path: Path | None,
    start_stat: os.stat_result | None,
    expected_adapter: str | None,
) -> tuple[bool, str, dict[str, object] | None]:
    """Read only newly appended bytes of an explicit server log and verify adapter/GPU offload."""
    if log_path is None or start_stat is None:
        return False, "Inferência coletada; atribuição AMD/backend ainda exige logs correlacionados do servidor.", None
    try:
        end_stat = log_path.stat()
    except OSError as exc:
        return False, f"Log do servidor inacessível após o ensaio: {exc}", None
    if end_stat.st_ino != start_stat.st_ino:
        return False, "Log do servidor sofreu rotação durante o ensaio.", None
    delta = end_stat.st_size - start_stat.st_size
    if delta < 0 or delta > 2 * 1024**2:
        return False, "Log do servidor foi truncado ou excedeu 2 MiB no ensaio.", None
    with log_path.open("rb") as stream:
        stream.seek(start_stat.st_size)
        lines = stream.read(delta).decode("utf-8", errors="replace").splitlines()
    matched_lines = [
        line for line in lines if any(word in line for word in ("using device", "offloaded", "backend", "buffer size"))
    ]
    info: dict[str, object] = {
        "path": str(log_path),
        "offset_start": start_stat.st_size,
        "offset_end": end_stat.st_size,
        "lines": matched_lines,
    }
    if expected_adapter and not any("using device" in line and expected_adapter in line for line in lines):
        return False, f"Adaptador esperado '{expected_adapter}' não encontrado nos novos bytes do log.", info
    if not any("offloaded" in line and "layers to GPU" in line for line in lines):
        return False, "Offload de camadas para GPU não observado nos novos bytes do log.", info
    return True, "ok", info


def positive_finite(raw: str) -> float:
    value = float(raw)
    if not math.isfinite(value) or value <= 0:
        raise argparse.ArgumentTypeError("O limite deve ser positivo e finito.")
    return value


def ollama_roots(psutil):
    roots = []
    for process in psutil.process_iter(["name"]):
        if process.info["name"] is None:
            raise OSError(f"Nome do processo {process.pid} não verificável.")
        if "ollama" in process.info["name"].lower():
            roots.append(process)
    root_ids = {process.pid for process in roots}
    services = []
    for process in roots:
        try:
            # Runners 'ollama.exe' são filhos transitórios, não raízes estáveis.
            if not any(parent.pid in root_ids for parent in process.parents()):
                services.append(process)
        except psutil.NoSuchProcess:
            continue
    return services


def process_memory(psutil, local_ollama: bool, server_roots=None) -> tuple[int, int]:
    own = psutil.Process()
    processes = {p.pid: p for p in [own, *own.children(recursive=True)]}
    worker = 0
    for process in processes.values():
        try:
            worker += process.memory_info().rss
        except psutil.NoSuchProcess:
            continue  # Filhos curtos, como ffprobe, podem sair entre amostras.
    server = 0
    if local_ollama:
        server_processes = {}
        for process in server_roots if server_roots is not None else ollama_roots(psutil):
            if process.pid in processes:
                continue
            try:
                # O runner pode se chamar llama-server, sem 'ollama' no nome.
                for child in [process, *process.children(recursive=True)]:
                    if child.pid not in processes:
                        server_processes[child.pid] = child
            except psutil.NoSuchProcess:
                raise OSError("Raiz Ollama encerrou durante a medição; repetir o ensaio.") from None
        for process in server_processes.values():
            try:
                server += process.memory_info().rss
            except psutil.NoSuchProcess:
                continue
    return worker, server


def result_issues(result, options) -> list[str]:
    issues = []
    if not result.text.strip() or not result.segments:
        issues.append("Transcrição sem fala/segmentos.")
    if any(stage.status == "erro" for stage in result.processing.stages):
        issues.append("Etapa com erro; consultar stage_timings.")
    if options.summarize and not result.summary.available:
        issues.append("Resumo indisponível.")
    if options.diarize and not result.diarization.available:
        issues.append("Diarização indisponível.")
    if options.visual and not result.visual.enabled:
        issues.append("Camada visual indisponível.")
    if options.auto_title and (not result.processing.title_runtime.get("calls")
                              or any(note.startswith("Nome da pasta:") for note in result.partial_failures)):
        issues.append("Título indisponível.")
    # partial_failures também contém avisos esperados de CPU/janelas. Validar
    # blocos e artefatos evita recusar execução completa só por esses avisos.
    for key, enabled in (("report.txt", options.write_txt), ("transcript.txt", options.write_transcript),
                         ("data.json", options.write_json), ("srt", options.write_srt),
                         ("vtt", options.write_vtt), ("zip", True)):
        path = result.outputs.get(key)
        if enabled and (not path or not Path(path).is_file() or not Path(path).stat().st_size):
            issues.append(f"Artefato ausente/vazio: {key}.")
    return issues


class ResourceMonitor:
    """Amostragem inicial/final e periódica; violações sobrevivem ao cancelamento."""

    def __init__(self, psutil, sample, cancel, max_seconds, max_ram_mb, local_ollama):
        self.psutil, self.sample, self.cancel = psutil, sample, cancel
        self.max_seconds, self.max_ram_mb = max_seconds, max_ram_mb
        self.local_ollama = local_ollama
        self.server_roots = None
        self.started = time.monotonic()
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.stage = "startup"
        sample.update(memory_samples=0, measurement_errors=[], limit_violations=[],
                      peak_combined_rss_bytes=0, stages={},
                      memory_capture_seconds_total=0.0, memory_capture_max_seconds=0.0,
                      ollama_memory_scope="processos locais compartilhados" if local_ollama else "desconhecida")
        self.thread = threading.Thread(target=self.run, daemon=True)

    def capture(self):
        capture_started = time.monotonic()
        elapsed = time.monotonic() - self.started
        try:
            if self.local_ollama and self.server_roots is None:
                # Serviço já existente/autostart desligado: fixar as raízes evita
                # varrer nomes de toda a máquina em cada tick. Filhos são relidos.
                self.server_roots = ollama_roots(self.psutil)
            worker, server = process_memory(self.psutil, self.local_ollama, self.server_roots)
            with self.lock:
                self.sample["memory_samples"] += 1
                for field, value in (("peak_worker_rss_bytes", worker),
                                     ("peak_ollama_rss_bytes", server),
                                     ("peak_combined_rss_bytes", worker + server)):
                    self.sample[field] = max(self.sample.get(field, 0), value)
                stage = self.sample["stages"].setdefault(self.stage, {"peak_combined_rss_bytes": 0})
                stage["peak_combined_rss_bytes"] = max(stage["peak_combined_rss_bytes"], worker + server)
            if (worker + server) / 1024**2 > self.max_ram_mb:
                self.violate("RAM")
        except Exception as exc:
            self.sample["measurement_errors"].append(str(exc))
            self.cancel.set()
        capture_seconds = time.monotonic() - capture_started
        self.sample["memory_capture_seconds_total"] += capture_seconds
        self.sample["memory_capture_max_seconds"] = max(self.sample["memory_capture_max_seconds"], capture_seconds)
        if elapsed > self.max_seconds:
            self.violate("prazo")

    def violate(self, reason):
        if reason not in self.sample["limit_violations"]:
            self.sample["limit_violations"].append(reason)
        self.cancel.set()

    def progress(self, stage, fraction, message):
        with self.lock:
            self.stage = stage
            self.sample["events"].append({"seconds": round(time.monotonic() - self.started, 3),
                                          "stage": stage, "fraction": fraction, "message": message})

    def run(self):
        while not self.stop.wait(0.1):
            self.capture()

    def start(self):
        self.capture()
        self.thread.start()

    def finish(self):
        self.stop.set()
        self.thread.join()
        self.capture()
        self.sample["elapsed_seconds"] = round(time.monotonic() - self.started, 3)
        if time.monotonic() - self.started > self.max_seconds:
            self.violate("prazo")
        if self.sample["limit_violations"] or self.sample["measurement_errors"] or not self.sample["memory_samples"]:
            self.sample.update(status="falhou", reason="Limite de aceite excedido ou medição incompleta; consulte os detalhes.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", action="append", type=Path, default=[])
    parser.add_argument("--options-json", type=Path)
    parser.add_argument(
        "--case",
        choices=["cpu-cpu", "cpu-amd", "dml-amd", "amd-fallback", "no-ollama"],
        default="cpu-cpu",
    )
    parser.add_argument("--output", type=Path, default=ROOT / "build/hardware/evidence.json")
    parser.add_argument(
        "--run", action="store_true", help="Inferência real com modelos já instalados"
    )
    parser.add_argument("--max-seconds", type=positive_finite)
    parser.add_argument("--max-ram-mb", type=positive_finite)
    parser.add_argument("--server-log", type=Path)
    parser.add_argument("--expect-adapter")
    args = parser.parse_args()
    from dataclasses import asdict

    from lauda.config import JobOptions
    from lauda.environment_check import check_environment
    from lauda.hardware import detect_hardware, select_runtime
    from lauda.ollama_runtime import diagnose

    config = json.loads(args.options_json.read_text(encoding="utf-8-sig")) if args.options_json else {}
    config.update(
        {
            "device": "auto" if args.case in ("dml-amd", "amd-fallback") else "cpu",
            "processing_profile": "cpu_only" if args.case == "cpu-cpu" else "auto",
            "ollama_device": "cpu" if args.case in ("cpu-cpu", "amd-fallback") else "auto",
            "move_original": False,
            "write_vtt": True,
            "summarize": args.case != "no-ollama",
            "auto_title": args.case != "no-ollama",
            "ollama_autostart": False,
        }
    )
    with tempfile.TemporaryDirectory(prefix="lauda-hardware-") as temporary:
        work = Path(temporary)
        options = JobOptions.from_dict(
            {
                **config,
                "input_path": str(args.input[0] if args.input else work / "sample.wav"),
                "output_dir": str(work / "outputs"),
            }
        )
        hw = detect_hardware()
        environment = check_environment(options)
        try:
            commit = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
            ).strip()
        except (OSError, subprocess.CalledProcessError):
            commit = None
        try:
            dirty = bool(
                subprocess.check_output(
                    ["git", "status", "--porcelain"], cwd=ROOT, text=True
                ).strip()
            )
            working_tree = "com alterações locais" if dirty else "checkout limpo"
        except (OSError, subprocess.CalledProcessError):
            working_tree = "desconhecido"
        evidence = {
            "date": datetime.now().astimezone().isoformat(),
            "commit": commit,
            "working_tree": working_tree,
            "case": args.case,
            "status": "não executado",
            "platform": platform.platform(),
            "python": sys.version,
            "runtimes": collect_runtimes(),
            "hardware": asdict(hw),
            "environment": environment,
            "options": options.to_dict(),
            "acceptance_limits": {"max_seconds_per_input": args.max_seconds,
                                  "max_combined_rss_mb": args.max_ram_mb,
                                  "sampling_interval_seconds": 0.1},
            "samples": [],
            "limitations": [
                "API /api/ps não identifica fabricante/backend. Validação AMD exige correlação com logs do servidor e GPU/driver.",
                "Este coletor não valida controles da UI nem 8/16 GB por simulação; use o roteiro de homologação.",
            ],
        }
        if sys.platform == "win32":
            try:
                evidence["driver"] = json.loads(
                    subprocess.check_output(
                        [
                            "powershell",
                            "-NoProfile",
                            "-NonInteractive",
                            "-Command",
                            "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM | ConvertTo-Json",
                        ],
                        text=True,
                        timeout=15,
                        creationflags=subprocess.CREATE_NO_WINDOW,
                    )
                )
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                evidence["driver"] = {"reason": str(exc)}
        reason = "Coleta somente de diagnóstico; use --run para inferência real."
        ready = args.run and args.input and args.max_seconds and args.max_ram_mb
        if args.run and not ready:
            reason = "Informe arquivos fixos e limites de aceite --max-seconds e --max-ram-mb antes do ensaio."
        if ready and not environment["ready"]:
            ready = False
            reason = "Pré-requisito ausente; consulte environment.checks. Nenhum download iniciado."
        selected = select_runtime(
            requested_device=options.effective_device,
            requested_model=options.model,
            hardware=hw,
            limits=options.limits,
        )
        if ready and args.case == "dml-amd" and selected.engine != "onnx":
            ready = False
            reason = "DirectML não elegível: falta medição favorável, runtime ou build ONNX."
        try:
            import psutil
        except ImportError:
            psutil = None
        if ready and psutil is None:
            ready = False
            reason = "Medição de RAM exige psutil instalado explicitamente no ambiente de ensaio."
        local_ollama = environment["ollama"].get("endpoint", {}).get("local", False)
        if ready and options.summarize and not local_ollama:
            ready = False
            reason = "RAM do servidor externo não verificável; medir no servidor antes de homologar um limite combinado."
        if ready:
            from lauda.runner import run_with_recovery

            log_path = args.server_log.resolve() if args.server_log else None

            # Every profile path is isolated. We do not mutate user preferences/history.
            env_overrides = {
                "LAUDA_OFFLINE": "1",
                "HF_HUB_OFFLINE": "1",
                "LAUDA_PROFILE_DIR": str(work / "profile"),
                "LAUDA_LOG_DIR": str(work / "logs"),
            }
            previous_env = {key: os.environ.get(key) for key in env_overrides}
            os.environ.update(env_overrides)
            try:
                for media in args.input:
                    sample_log_start = log_path.stat() if (log_path and log_path.is_file()) else None
                    sample = {
                        "input": str(media.resolve()),
                        "status": "falhou",
                        "events": [],
                        "peak_worker_rss_bytes": 0,
                        "peak_ollama_rss_bytes": 0,
                    }
                    cancel = threading.Event()
                    monitor = ResourceMonitor(psutil, sample, cancel, args.max_seconds,
                                              args.max_ram_mb, local_ollama)
                    monitor.start()
                    try:
                        result, attempts = run_with_recovery(
                            JobOptions.from_dict(
                                {**options.to_dict(), "input_path": str(media.resolve())}
                            ),
                            checkpoint_root=work / "checkpoints",
                            cancel=cancel,
                            progress=monitor.progress,
                        )
                        sample.update(
                            {
                                "result": result.to_dict(),
                                "attempts": [asdict(a) for a in attempts],
                                "status": "aprovado",
                            }
                        )
                        issues = result_issues(result, options)
                        sample["result_issues"] = issues
                        if issues:
                            sample.update(
                                status="falhou", reason=" ".join(issues)
                            )
                        sample["stage_timings"] = [asdict(stage) for stage in result.processing.stages]
                        duration = result.probe.duration
                        sample["audio_duration_seconds"] = duration
                        if args.case in ("cpu-cpu", "amd-fallback") and options.summarize:
                            calls = result.summary.runtime.get(
                                "calls", []
                            ) + result.processing.title_runtime.get("calls", [])
                            if len(calls) < 2 or any(c.get("device") != "cpu" for c in calls):
                                sample.update(
                                    status="falhou", reason="CPU não comprovada em resumo e título."
                                )
                        if args.case in ("cpu-amd", "dml-amd"):
                            calls = result.summary.runtime.get(
                                "calls", []
                            ) + result.processing.title_runtime.get("calls", [])
                            if len(calls) < 2 or any(c.get("device") not in ("gpu", "misto") for c in calls):
                                sample.update(
                                    status="falhou",
                                    reason="Alocação GPU/mista não comprovada em resumo e título via /api/ps.",
                                )
                            else:
                                ok_log, log_reason, log_info = correlate_server_log(
                                    log_path, sample_log_start, args.expect_adapter
                                )
                                if log_info is not None:
                                    sample["server_log"] = log_info
                                if not ok_log:
                                    sample.update(status="falhou", reason=log_reason)
                    except Exception as exc:
                        sample.update(status="falhou", reason=str(exc))
                    finally:
                        monitor.finish()
                    # O campo legado realtime_factor é duração/execução. Aqui
                    # usamos o tempo total, incluindo a coleta final, na razão inversa.
                    duration = sample.get("audio_duration_seconds")
                    sample["execution_to_audio_ratio"] = (sample["elapsed_seconds"] / duration
                                                           if duration and duration > 0 else None)
                    if options.summarize and not sample["peak_ollama_rss_bytes"]:
                        sample.update(status="falhou", reason="RAM do Ollama local não foi observada; limite combinado não verificável.")
                    evidence["samples"].append(sample)
            finally:
                for key, value in previous_env.items():
                    if value is None:
                        os.environ.pop(key, None)
                    else:
                        os.environ[key] = value
            evidence["status"] = (
                "aprovado"
                if all(s["status"] == "aprovado" for s in evidence["samples"])
                else "falhou"
            )
            reason = "Somente os critérios automatizados deste coletor; controles, offline e logs de backend seguem no roteiro."
        evidence["reason"] = reason
        evidence["ollama_after"] = diagnose(options)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(evidence, ensure_ascii=False, indent=2, default=str), encoding="utf-8"
        )
        print(
            json.dumps(
                {"status": evidence["status"], "reason": reason, "output": str(args.output)},
                ensure_ascii=False,
            )
        )
    return 1 if evidence["status"] == "falhou" else 0


if __name__ == "__main__":
    raise SystemExit(main())
