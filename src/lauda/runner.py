"""Supervisor com recuperação — o "deu merda" visto de fora.

Roda o processamento num processo separado e fica de olho no progresso. Se o
filho **travar** (nenhum sinal de vida por um tempo) ou **morrer**, o supervisor:

1. mata o processo (um travamento dentro de código nativo não responde a nada
   mais suave que isso);
2. volta do último ponto de retomada salvo — a transcrição já feita não se
   perde;
3. tenta de novo com o ambiente rebaixado, para não repetir exatamente a mesma
   condição que travou: primeiro sem GPU, depois com um modelo menor.

Se todas as tentativas falharem, levanta o erro da última — mas o ponto de
retomada continua no disco, então mesmo assim a próxima execução aproveita o
que deu certo.
"""

from __future__ import annotations

import json
import logging
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

from .checkpoint import CheckpointStore, job_key
from .config import JobOptions
from .errors import LaudaError
from .ffmpeg_tools import hidden_console
from .outputs import notify as notify_outputs
from .serialize import read_json, write_json
from .types import JobResult
from .utils import sha256_file
from .win_process import assign_process_to_job, close_job, create_kill_on_close_job

log = logging.getLogger("lauda.runner")

ProgressFn = Callable[[str, float, str], None]
#: callback(tipo, mensagem) — "travou", "reiniciando", "desistiu"
EventFn = Callable[[str, str], None]

#: Sem nenhum sinal por este tempo, consideramos travado.
DEFAULT_STALL_TIMEOUT = 300.0
#: A etapa `asr` fica muda enquanto baixa e carrega o modelo, então ganha
#: folga — como MULTIPLICADOR do tempo pedido, não como valor absoluto: um teto
#: fixo aqui faria o supervisor ignorar o limite escolhido por quem chamou.
ASR_STALL_FACTOR = 3.0
DEFAULT_MAX_ATTEMPTS = 3
STDERR_TAIL_MAX_CHARS = 128 * 1024

_SMALLER_MODEL = {
    "large-v3": "large-v3-turbo",
    "large-v3-turbo": "medium",
    "distil-large-v3": "medium",
    "medium": "small",
    "small": "base",
    "base": "tiny",
    "tiny": "tiny",
}


@dataclass
class Attempt:
    """Registro de uma tentativa, para o relatório e para os testes."""

    number: int
    reason: str = ""
    stalled: bool = False
    stage: str = ""
    exit_code: int | None = None


class RecoveryFailed(LaudaError):
    """Todas as tentativas falharam."""


def _degrade(
    options: JobOptions, attempt: int, stage: str = ""
) -> tuple[JobOptions, str]:
    """Rebaixa o ambiente entre tentativas, do menos ao mais drástico.

    O rebaixamento é **da etapa que falhou**. Quem trava na diarização não
    ganha nada com um modelo de transcrição menor — e pior: trocar o modelo
    invalida o ponto de retomada e faz o arquivo inteiro ser transcrito de
    novo. Foi assim que um usuário esperou três rodadas de horas para não
    receber nada, com a transcrição pronta guardada no disco o tempo todo.
    """
    if stage == "diarize" and options.diarize:
        return (
            replace(options, diarize=False),
            "desligando a identificação de quem fala, que foi onde travou",
        )
    if stage == "visual" and options.visual:
        return replace(options, visual=False), "desligando as miniaturas"
    if stage in ("summarize", "title"):
        return replace(options, summarize=False, auto_title=False, ai_file_naming=False), "desligando resumo/título, mantendo ASR salvo"
    if attempt == 2 and options.limits.use_gpu:
        return (
            replace(options, limits=replace(options.limits, gpu_percent=0)),
            "desligando a GPU",
        )
    smaller = _SMALLER_MODEL.get(options.model, options.model)
    if smaller != options.model:
        return replace(options, model=smaller), f"trocando o modelo para '{smaller}'"
    # Nada mais a rebaixar: pelo menos garante CPU.
    if options.limits.use_gpu:
        return (
            replace(options, limits=replace(options.limits, gpu_percent=0)),
            "desligando a GPU",
        )
    return options, "repetindo com as mesmas opções"


def _worker_command(job_path: Path) -> list[str]:
    """Como chamar o processo filho — funciona no venv e no .exe do app."""
    if getattr(sys, "frozen", False):
        # No aplicativo empacotado não existe Python para chamar: o próprio
        # executável vira worker quando recebe --worker (packaging/worker_entry.py).
        return [sys.executable, "--worker", str(job_path)]

    executable = sys.executable
    if Path(executable).stem.lower() in ("lauda-app", "lauda"):
        # Rodando pelo lançador: procura o python do mesmo ambiente.
        candidate = Path(executable).with_name("python.exe")
        if candidate.exists():
            executable = str(candidate)
    return [executable, "-m", "lauda.worker", str(job_path)]


def run_with_recovery(
    options: JobOptions,
    progress: ProgressFn | None = None,
    *,
    on_event: EventFn | None = None,
    stall_timeout: float = DEFAULT_STALL_TIMEOUT,
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    checkpoint_root: Path | None = None,
    cancel: threading.Event | None = None,
    pause: threading.Event | None = None,
    on_outputs: Callable[..., None] | None = None,
) -> tuple[JobResult, list[Attempt]]:
    """Processa com supervisão. Devolve o resultado e o histórico de tentativas."""
    report = progress or (lambda stage, fraction, message: None)
    notify = on_event or (lambda kind, message: None)
    if not options.output_plan:
        raise ValueError("Escolha ao menos uma saída para o processamento.")

    # Calculado UMA vez e repassado ao filho: reler um arquivo de 4 GB duas
    # vezes por execucao era desperdicio puro.
    digest = sha256_file(Path(options.postprocess_from) if options.postprocess_from else options.input_path)
    store = CheckpointStore(job_key(digest, options), root=checkpoint_root)
    attempts: list[Attempt] = []
    current = options
    last_error = "sem detalhes"
    etapa_ruim = ""
    latest_outputs: dict[str, str] = {}

    def remember_outputs(outputs: dict[str, str], deliveries: list | None = None) -> None:
        latest_outputs.update(outputs)
        notify_outputs(on_outputs, outputs, deliveries or [])

    with tempfile.TemporaryDirectory(prefix="lauda_run_") as workdir:
        work = Path(workdir)
        for number in range(1, max_attempts + 1):
            if cancel is not None and cancel.is_set():
                raise RecoveryFailed("Processamento cancelado.")
            if number > 1:
                # A title crash must not rebuild from an older ASR checkpoint and
                # overwrite the summary already committed to the exported JSON.
                exported = latest_outputs.get("data.json")
                if etapa_ruim in ("summarize", "title") and exported:
                    saved_result = read_json(Path(exported))
                    if options.postprocess_from or saved_result.source.sha256 == digest:
                        label = "Resumo" if etapa_ruim == "summarize" else "Nome da pasta"
                        saved_result.partial_failures.append(
                            f"{label}: worker interrompido ({last_error}); parada da inferência "
                            "no servidor não confirmada. Resultado anterior preservado; "
                            "use Repetir resumo/título para tentar novamente."
                        )
                        write_json(Path(exported), saved_result)
                        current = replace(current, postprocess_from=exported)
                current, how = _degrade(current, number, etapa_ruim)
                notify(
                    "reiniciando",
                    f"Tentativa {number} de {max_attempts}, {how}. "
                    "O que já foi transcrito está guardado.",
                )
                log.warning("Reiniciando (tentativa %d): %s", number, how)

            attempt = Attempt(number=number)
            attempts.append(attempt)

            job_path = work / f"job{number}.json"
            result_path = work / f"result{number}.json"
            job_path.write_text(
                json.dumps({
                    "options": current.to_dict(),
                    "checkpoint_root": str(checkpoint_root) if checkpoint_root else None,
                    "result_path": str(result_path),
                    "resume": True,
                    "sha256": digest,
                }, ensure_ascii=False),
                encoding="utf-8",
            )

            outcome = _run_once(
                job_path, report, attempt, stall_timeout=stall_timeout,
                cancel=cancel, pause=pause, notify=notify,
                on_outputs=remember_outputs,
            )
            if outcome == "cancelado":
                raise RecoveryFailed("Processamento cancelado.")
            if outcome == "ok" and result_path.exists():
                return read_json(result_path), attempts

            last_error = attempt.reason or "o processo terminou sem resultado"
            etapa_ruim = attempt.stage
            if attempt.stalled:
                notify(
                    "travou",
                    f"O processamento parou de responder na etapa '{attempt.stage or '?'}'. "
                    "Encerrei e vou retomar do último ponto salvo.",
                )

    saved = store.load()
    detalhe = f" O ponto salvo ({saved.describe()}) continua no disco." if saved else ""
    notify("desistiu", f"Não consegui concluir após {max_attempts} tentativas.{detalhe}")
    raise RecoveryFailed(
        f"Não consegui concluir após {max_attempts} tentativas: {last_error}",
        hint=(
            "O progresso salvo foi mantido: rodar de novo continua de onde parou."
            if saved
            else "Tente um modelo menor, ou desligue a GPU nos limites de uso."
        ),
    )


def _run_once(
    job_path: Path,
    report: ProgressFn,
    attempt: Attempt,
    *,
    stall_timeout: float,
    cancel: threading.Event | None,
    pause: threading.Event | None = None,
    notify: EventFn | None = None,
    on_outputs: Callable[..., None] | None = None,
) -> str:
    """Uma tentativa. Devolve "ok", "travou", "falhou" ou "cancelado"."""
    command = _worker_command(job_path)
    log.debug("Iniciando processo filho: %s", " ".join(command))

    environment = dict(os.environ)
    environment.setdefault("PYTHONIOENCODING", "utf-8")
    environment.setdefault("PYTHONUNBUFFERED", "1")

    startupinfo, creationflags = hidden_console()
    job_handle: int | None = create_kill_on_close_job() if sys.platform == "win32" else None

    process = subprocess.Popen(
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        env=environment,
        startupinfo=startupinfo,
        creationflags=creationflags,
        # No POSIX o filho vira lider de um grupo proprio: e assim que da para
        # matar ele e os netos (ffmpeg) de uma vez so.
        start_new_session=sys.platform != "win32",
    )
    if job_handle is not None:
        assign_process_to_job(job_handle, process)

    stderr_tail: deque[str] = deque()
    stderr_chars = 0
    stderr_lock = threading.Lock()

    def drain_stderr() -> None:
        nonlocal stderr_chars
        if process.stderr is None:
            return
        while True:
            chunk = process.stderr.readline(4096)
            if not chunk:
                break
            with stderr_lock:
                if len(chunk) >= STDERR_TAIL_MAX_CHARS:
                    stderr_tail.clear()
                    tail = chunk[-STDERR_TAIL_MAX_CHARS:]
                    stderr_tail.append(tail)
                    stderr_chars = len(tail)
                else:
                    stderr_tail.append(chunk)
                    stderr_chars += len(chunk)
                    while stderr_chars > STDERR_TAIL_MAX_CHARS and stderr_tail:
                        stderr_chars -= len(stderr_tail.popleft())
            stripped = chunk.rstrip()
            if stripped:
                log.debug("worker stderr: %s", stripped)

    error_reader = threading.Thread(target=drain_stderr, daemon=True)
    error_reader.start()

    events: list[dict] = []
    last_signal = time.monotonic()
    lock = threading.Lock()

    def pump() -> None:
        if process.stdout is None:  # pragma: no cover - sempre criamos com PIPE
            return
        for line in process.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            with lock:
                if isinstance(event, dict):
                    events.append(event)

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()

    aviso = notify or (lambda kind, message: None)

    def notify_pause_failed() -> None:
        aviso(
            "pausa_falhou",
            "Não consegui pausar o processamento nesta máquina; próximos aguardando "
            "pausados; atual continua rodando. Para parar de verdade, use o cancelamento.",
        )

    def finish_pipes() -> None:
        reader.join(timeout=1)
        error_reader.join(timeout=2)
        if not reader.is_alive() and process.stdout is not None:
            try:
                process.stdout.close()
            except OSError:
                pass
        if not error_reader.is_alive() and process.stderr is not None:
            try:
                process.stderr.close()
            except OSError:
                pass

    outcome = "falhou"
    done = False
    pausado = False
    pediu_pausa = False
    avisou_retoma_falhou = False
    try:
        while True:
            if cancel is not None and cancel.is_set():
                # Matar um processo congelado deixa zumbi em alguns sistemas:
                # descongela primeiro, mata depois. Sem condição: se a tentativa de
                # congelar falhou pela metade, descongelar de novo não custa nada e
                # o contrário custa um processo preso.
                if pediu_pausa:
                    _resume(process)
                _kill(process)
                finish_pipes()
                if attempt.stage in ("summarize", "title"):
                    aviso("cancelado_local", "Worker cancelado; parada da inferência no servidor Ollama não confirmada. O serviço compartilhado continua ativo.")
                return "cancelado"

            # Não suspende o lançador do Python durante a criação do interpretador
            # (Microsoft Store/venv no Windows). O primeiro progresso confirma que
            # o worker já entrou no pipeline; a pausa pedida antes continua pendente.
            if pause is not None and pause.is_set() and attempt.stage in ("summarize", "title"):
                if not pediu_pausa:
                    pediu_pausa = True
                    aviso("pausa_falhou", "Ollama executa no servidor: próximos aguardando pausados; atual continua até o prazo. Use cancelar para parar o worker local.")
            elif pause is not None and pause.is_set() and attempt.stage:
                if not pediu_pausa:
                    pediu_pausa = True
                    pausado = _suspend(process)
                    if pausado:
                        log.info("Processamento pausado (processo %s congelado).", process.pid)
                        aviso("pausado", "Processamento pausado em memória. O processo foi congelado.")
                    else:
                        # Sem poder congelar, o trabalho CONTINUA. Dizer "pausado"
                        # numa tela enquanto a máquina segue a todo vapor seria
                        # mentira — então quem chamou fica sabendo.
                        log.warning(
                            "Não consegui congelar o processo %s; o trabalho continua.",
                            process.pid,
                        )
                        notify_pause_failed()
                elif pausado and avisou_retoma_falhou:
                    avisou_retoma_falhou = False
                    aviso("pausado", "Processamento pausado em memória. O processo continua congelado.")
                if pausado:
                    # Só uma suspensão confirmada interrompe a leitura dos eventos.
                    # Se a pausa falhar (por exemplo, o worker já terminou), ainda
                    # precisamos recolher seu resultado e permitir o encerramento.
                    last_signal = time.monotonic()
                    time.sleep(0.1)
                    continue

            if pediu_pausa and (pause is None or not pause.is_set()):
                if pausado:
                    pausado = not _resume(process)
                    if pausado:
                        if not avisou_retoma_falhou:
                            avisou_retoma_falhou = True
                            aviso("retoma_falhou", "Não consegui retomar o processo; tentando novamente.")
                        last_signal = time.monotonic()
                        time.sleep(0.1)
                        continue
                else:
                    _resume(process)          # inofensivo se nunca congelou
                pediu_pausa = False
                avisou_retoma_falhou = False
                last_signal = time.monotonic()
                log.info("Processamento retomado.")
                aviso("retomado", "Processamento retomado do mesmo ponto.")

            with lock:
                pending, events[:] = list(events), []

            for event in pending:
                kind = event.get("t")
                if kind == "progress":
                    last_signal = time.monotonic()
                    attempt.stage = str(event.get("stage", attempt.stage))
                    meta = {
                        k: event[k]
                        for k in ("substage", "indeterminate", "audio_pos", "audio_total", "speed_x", "engine_label")
                        if k in event and event[k] is not None
                    }
                    if meta and hasattr(report, "emit_dict"):
                        report.emit_dict(
                            attempt.stage,
                            float(event.get("fraction", 0.0)),
                            str(event.get("message", "")),
                            **meta,
                        )
                    else:
                        report(
                            attempt.stage,
                            float(event.get("fraction", 0.0)),
                            str(event.get("message", "")),
                        )
                elif kind == "done":
                    outcome, done = "ok", True
                elif kind == "outputs" and on_outputs:
                    deliveries = event.get("deliveries")
                    on_outputs(event["result"], deliveries if isinstance(deliveries, list) else [])
                elif kind == "error":
                    attempt.reason = str(event.get("message", ""))[:500]
                    outcome, done = "falhou", True

            if done:
                break

            if process.poll() is not None:
                break

            # A transcrição pode ficar muda por muito tempo na primeira execução
            # (download do modelo); por isso a etapa `asr` ganha um teto maior.
            limit = stall_timeout * (ASR_STALL_FACTOR if attempt.stage == "asr" else 1.0)
            if time.monotonic() - last_signal > limit:
                attempt.stalled = True
                attempt.reason = (
                    f"nenhum sinal por {limit:.0f}s na etapa '{attempt.stage or '?'}'"
                )
                _kill(process)
                finish_pipes()
                return "travou"

            time.sleep(0.1)

        try:
            process.wait(timeout=20)
        except subprocess.TimeoutExpired:  # pragma: no cover - filho preso no fim
            _kill(process)

        finish_pipes()
        attempt.exit_code = process.returncode
        if outcome != "ok" and not attempt.reason:
            with stderr_lock:
                stderr = "".join(stderr_tail)
            attempt.reason = (
                stderr.strip().splitlines()[-1][:500]
                if stderr.strip()
                else f"o processo terminou com código {process.returncode}"
            )
        return outcome
    finally:
        if job_handle is not None:
            close_job(job_handle)


def _suspend(process: subprocess.Popen) -> bool:
    """Congela o processo filho onde ele está. Diz se conseguiu.

    Congelar não é matar: o modelo continua carregado e o trabalho retoma
    exatamente do ponto em que parou, sem perder o que já foi transcrito. Em
    troca, a memória continua ocupada — pausar não devolve RAM nem VRAM.
    """
    try:
        if sys.platform == "win32":
            from .win_process import suspend_tree

            return suspend_tree(process)
        os.kill(process.pid, signal.SIGSTOP)
        return True
    except Exception as exc:  # pragma: no cover - sem permissão ou processo morto
        log.warning("Não consegui pausar o processo %s: %s", process.pid, exc)
        return False


def _resume(process: subprocess.Popen) -> bool:
    """Descongela o processo filho. Diz se conseguiu."""
    try:
        if sys.platform == "win32":
            from .win_process import resume_tree

            return resume_tree(process)
        os.kill(process.pid, signal.SIGCONT)
        return True
    except Exception as exc:  # pragma: no cover - sem permissão ou processo morto
        log.warning("Não consegui retomar o processo %s: %s", process.pid, exc)
        return False


def _kill(process: subprocess.Popen) -> None:
    """Encerra o filho E os netos.

    O worker chama o ffmpeg. Matar so o worker deixaria o ffmpeg rodando,
    comendo CPU e segurando o arquivo — foi exatamente o que aconteceu ao
    testar isto a mao. No Windows a arvore inteira precisa do `taskkill /T`;
    no POSIX, do grupo de processos.
    """
    if process.poll() is not None:
        return

    if sys.platform == "win32":
        startupinfo, creationflags = hidden_console()
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(process.pid)],
                capture_output=True, timeout=15, check=False,
                startupinfo=startupinfo, creationflags=creationflags,
            )
        except Exception as exc:  # pragma: no cover - taskkill ausente
            log.debug("taskkill falhou (%s); caindo para terminate().", exc)
    else:  # pragma: no cover - especifico de POSIX
        import signal

        try:
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
        except Exception as exc:
            log.debug("killpg falhou (%s); caindo para terminate().", exc)

    try:
        process.terminate()
        process.wait(timeout=5)
    except Exception:
        try:
            process.kill()
            process.wait(timeout=5)
        except Exception:  # pragma: no cover - processo zumbi
            log.warning("Não consegui encerrar o processo filho %s.", process.pid)
