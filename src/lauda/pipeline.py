"""Orquestração do processamento: probe → extract → diag → asr → align →
diarize → stats → visual → render.

Regras:
* Etapas obrigatórias (probe) falham alto, com mensagem em PT-BR.
* Etapas opcionais nunca derrubam o job: viram `partial_failures` no relatório.
* O arquivo temporário de áudio é sempre removido, inclusive em exceção.
"""

from __future__ import annotations

import copy
import logging
import platform
import shutil
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from typing import Any

from . import APP_NAME, APP_VERSION, inference, summarize, translate
from . import outputs as output_plan
from .align import refine_segment_boundaries
from .archive import locate_job, write_archive
from .audio_stats import analyze_audio, apply_speech_stats, build_warnings
from .checkpoint import (
    CheckpointStore,
    diarize_fingerprint,
    job_key,
    purge_old,
    stage_index,
)
from .config import LAUDA_META_DIRNAME, JobOptions, OutputPaths
from .coverage import analyze_coverage
from .diarize import diarize as run_diarization
from .errors import LaudaError, UnsupportedMediaError
from .extract import extract_audio, temp_wav_path
from .ffmpeg_tools import resolve_tools
from .limits import apply_process_priority
from .organize import (
    JOB_ROOT_DIRNAME,
    format_date,
    job_date,
    job_folder_name,
    move_into,
    readable_file_stem,
    resolve_job_dir,
    subject_from_job_name,
)
from .probe import probe_media
from .progress import ProgressFn, StageProgressAdapter, StageScale
from .report import write_report
from .serialize import write_json
from .summarize import (
    format_transcript_for_summary,
    suggest_title,
    summarize_transcript,
    title_source,
)
from .textstats import compute_stats
from .transcribe import TRANSLATE_MODEL_HINT, can_translate_audio, transcribe_audio
from .types import (
    AudioDiagnostics,
    DiarizationInfo,
    JobResult,
    LanguageInfo,
    ProcessingInfo,
    SourceInfo,
    StageTiming,
    SummaryInfo,
    VisualInfo,
)
from .utils import human_size, iso_from_epoch, iso_now_local, safe_stem, sha256_file
from .visual import analyze_video

log = logging.getLogger("lauda.pipeline")

_SUMMARY_HEARTBEAT = 5.0


def _emit_rich(callback: Any, stage: str, fraction: float, message: str, **meta: Any) -> None:
    if callback is None:
        _noop_progress(stage, fraction, message)
        return
    if hasattr(callback, "emit_dict"):
        callback.emit_dict(stage, fraction, message, **meta)
    else:
        callback(stage, fraction, message)


@contextmanager
def _summary_progress(
    report: Any,
    stage: str = "summarize",
    label: str = "resumo",
    *,
    engine_label: str | None = None,
    scale: StageScale | None = None,
) -> Iterator[None]:
    """Ollama pode pensar por minutos; o supervisor precisa distinguir isso de travar."""
    stop = threading.Event()
    started = time.monotonic()

    def frac(stage_f: float) -> float:
        return scale.map_fraction(stage, stage_f) if scale is not None else 0.9

    _emit_rich(
        report,
        stage,
        frac(0.15),
        f"Gerando {label} com o Ollama configurado...",
        substage=stage,
        indeterminate=True,
        engine_label=engine_label,
    )

    def heartbeat() -> None:
        while not stop.wait(_SUMMARY_HEARTBEAT):
            elapsed = round(time.monotonic() - started)
            _emit_rich(
                report,
                stage,
                frac(0.5),
                f"Aguardando {label} do Ollama ({elapsed}s)...",
                substage=stage,
                indeterminate=True,
                engine_label=engine_label,
            )

    thread = threading.Thread(target=heartbeat, daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join()

STAGES: tuple[tuple[str, str], ...] = (
    ("probe", "Lendo metadados"),
    ("extract", "Extraindo áudio"),
    ("vad", "Analisando o áudio"),
    ("asr", "Transcrevendo"),
    ("align", "Alinhando"),
    ("diarize", "Identificando falantes"),
    ("render", "Gerando relatório"),
)


def _noop_progress(stage: str, fraction: float, message: str) -> None:
    log.debug("[%s] %.0f%% %s", stage, fraction * 100, message)


class _StageClock:
    """Cronômetro por etapa, preservando a ordem de execução."""

    def __init__(self) -> None:
        self.timings: list[StageTiming] = []

    @contextmanager
    def measure(self, name: str) -> Iterator[None]:
        started = time.perf_counter()
        status = "ok"
        try:
            yield
        except Exception:
            status = "erro"
            raise
        finally:
            self.timings.append(
                StageTiming(name=name, seconds=round(time.perf_counter() - started, 3), status=status)
            )

    def skip(self, name: str, reason: str = "") -> None:
        self.timings.append(StageTiming(name=name, seconds=0.0, status="pulado"))
        if reason:
            log.info("Etapa '%s' pulada: %s", name, reason)


def build_source_info(path: Path, known_sha256: str | None = None) -> SourceInfo:
    """Identidade do arquivo. `known_sha256` evita reler um arquivo grande.

    O supervisor ja precisa do hash para achar o ponto de retomada; sem este
    parametro, um video de 4 GB seria lido duas vezes por execucao.
    """
    stat = path.stat()
    return SourceInfo(
        name=path.name,
        path=str(path),
        size_bytes=stat.st_size,
        size_human=human_size(stat.st_size),
        sha256=known_sha256 or sha256_file(path),
        modified_at=iso_from_epoch(stat.st_mtime),
    )

def process_media(
    options: JobOptions,
    progress: ProgressFn | None = None,
    *,
    resume: bool = True,
    checkpoint_root: Path | None = None,
    known_sha256: str | None = None,
    on_outputs: Callable[..., None] | None = None,
    cancel: threading.Event | None = None,
) -> JobResult:
    """Executa o pipeline completo e escreve os arquivos de saída.

    Com `resume=True` (padrão), o estado é gravado depois de cada etapa cara.
    Se uma execução anterior do MESMO arquivo com as MESMAS opções morreu no
    meio, esta continua de onde parou em vez de transcrever tudo de novo.
    """
    if not options.output_plan:
        raise ValueError("Escolha ao menos uma saída para o processamento.")
    if options.postprocess_from:
        return retry_postprocess(options, progress, on_outputs, cancel=cancel)
    report_progress = progress or _noop_progress
    started_at = iso_now_local()
    started_perf = time.perf_counter()
    clock = _StageClock()
    partial_failures: list[str] = []

    apply_process_priority(options.limits)

    # ---------------------------------------------------------------- probe --
    def emit_rich(stage: str, fraction: float, message: str, **meta: Any) -> None:
        _emit_rich(report_progress, stage, fraction, message, **meta)

    emit_rich("probe", 0.005, "Lendo metadados com ffprobe...", substage="probe", indeterminate=True)
    with clock.measure("probe"):
        probe = probe_media(options.input_path)
        source = build_source_info(options.input_path, known_sha256)

    tools = resolve_tools()
    processing = ProcessingInfo(
        app_name=APP_NAME,
        app_version=APP_VERSION,
        engine="faster-whisper",
        model=options.model,
        device=options.effective_device,
        compute_type=options.compute_type,
        beam_size=options.beam_size,
        vad_enabled=options.vad,
        word_timestamps=options.word_timestamps,
        subtitle_density=options.subtitle_density,
        batch_size=options.batch_size,
        cpu_threads=options.effective_cpu_threads,
        started_at=started_at,
        ffmpeg_version=tools.version,
        python_version=sys.version.split()[0],
        platform=f"{platform.system()} {platform.release()} ({platform.machine()})",
        model_path=str(options.models_dir),
        effective_options=options.to_dict(),
    )

    result = JobResult(
        source=source,
        probe=probe,
        processing=processing,
        language=LanguageInfo(source="manual" if options.language_code else "auto"),
        diagnostics=AudioDiagnostics(),
        project=(
            copy.deepcopy(options.project_snapshot)
            if options.project_snapshot is not None
            else None
        ),
    )

    # ------------------------------------------------------ ponto de retomada --
    store: CheckpointStore | None = None
    done_through = -1
    saved_wav: Path | None = None
    if resume:
        # Varre o lixo de execucoes esquecidas antes de criar mais um ponto.
        # Sem isto, transcricoes antigas ficariam no perfil indefinidamente.
        purge_old(root=checkpoint_root)
        store = CheckpointStore(job_key(source.sha256, options), root=checkpoint_root)
        saved = store.load()
        if saved is not None and saved.stage_index >= 0:
            done_through = saved.stage_index
            # O ponto é DA diarização e as opções de quem fala mudaram: ele
            # vale até a etapa anterior. A transcrição continua boa; só a
            # separação de falantes precisa ser refeita.
            if (
                saved.stage == "diarize"
                and saved.diarize_key
                and saved.diarize_key != diarize_fingerprint(options)
            ):
                done_through = stage_index("align")
                log.info("Opções de quem fala mudaram: refazendo só a diarização.")
            saved_wav = saved.wav_path
            # Só herdamos o conteúdo; identidade e ambiente são desta execução.
            result.segments = saved.result.segments
            result.asr_reviews = saved.result.asr_reviews
            result.text = saved.result.text
            result.language = saved.result.language
            result.diagnostics = saved.result.diagnostics
            result.diarization = saved.result.diarization
            partial_failures.append(
                f"Retomado de um ponto salvo: {saved.describe()}."
            )
            log.info("Retomando o trabalho: %s", saved.describe())
            if saved.result.processing.model:
                processing.engine = saved.result.processing.engine
                processing.model = saved.result.processing.model
                processing.device = saved.result.processing.device
                processing.device_name = saved.result.processing.device_name
                processing.cpu_threads = saved.result.processing.cpu_threads
                processing.compute_type = saved.result.processing.compute_type
                processing.engine_version = saved.result.processing.engine_version

    def already_done(stage: str) -> bool:
        return stage_index(stage) <= done_through

    done_stages = {s for s in ("extract", "vad", "asr", "align", "diarize") if already_done(s)}
    if saved_wav is not None:
        done_stages.add("extract")
    scale = StageScale.for_job(
        options,
        has_audio=probe.has_audio,
        has_video=probe.has_video,
        saved_wav=saved_wav is not None,
        done_stages=done_stages,
    )

    def emit_scaled(stage: str, stage_fraction: float, message: str, *, scale_stage: str | None = None, **meta: Any) -> None:
        global_frac = scale.map_fraction(scale_stage or stage, stage_fraction)
        emit_rich(stage, global_frac, message, **meta)

    job_root = options.output_dir / JOB_ROOT_DIRNAME
    stem = safe_stem(options.input_path.stem)
    provisional_dir = resolve_job_dir(
        job_root, job_folder_name(None, options.input_path, probe.tags), options.input_path
    )
    provisional_owned = (not provisional_dir.exists()) and (
        options.input_path.resolve().parent != provisional_dir.resolve()
    )
    paths = OutputPaths(
        base_dir=provisional_dir / LAUDA_META_DIRNAME,
        stem=stem,
        job_dir=provisional_dir,
        job_name=provisional_dir.name,
        visible_dir=provisional_dir,
        file_stem=stem,
    )

    with temp_wav_path(keep=options.keep_temp) as temp_path:
        if saved_wav is not None:
            wav_path = saved_wav
        elif store is not None:
            # Extrai DIRETO na pasta do ponto de retomada. Guardar o audio
            # depois significaria copiar centenas de MB sem necessidade.
            store.prepare()
            wav_path = store.wav_path
        else:
            wav_path = temp_path

        # ------------------------------------------------------------ extract --
        audio_ready = False
        if saved_wav is not None:
            clock.skip("extract", "áudio já extraído no ponto de retomada")
            audio_ready = True
        elif probe.has_audio:
            extract_progress = StageProgressAdapter(scale, "extract", emit_rich)
            try:
                with clock.measure("extract"):
                    extract_audio(
                        options.input_path,
                        wav_path,
                        probe=probe,
                        threads=options.effective_cpu_threads,
                        progress=extract_progress,
                        cancel=cancel,
                    )
                audio_ready = True
                if store is not None:
                    store.save("extract", result, wav=wav_path)
            except LaudaError as exc:
                partial_failures.append(f"Extração de áudio: {exc.message}")
                log.error("Extração falhou: %s", exc)
        else:
            clock.skip("extract", "arquivo sem trilha de áudio")
            partial_failures.append(
                "Extração de áudio: o arquivo não possui trilha de áudio."
            )

        # ---------------------------------------------------------------- vad --
        if audio_ready and not already_done("vad"):
            emit_scaled("vad", 0.2, "Medindo volume e silêncio...", substage="vad", indeterminate=True)
            try:
                with clock.measure("vad"):
                    result.diagnostics = analyze_audio(wav_path, duration=probe.duration)
                emit_scaled("vad", 1.0, "Diagnóstico de áudio concluído", substage="vad", indeterminate=False)
                if store is not None:
                    store.save("vad", result, wav=wav_path)
            except Exception as exc:  # etapa opcional
                partial_failures.append(f"Diagnóstico de áudio: {exc}")
                log.warning("Diagnóstico de áudio falhou: %s", exc)
        else:
            clock.skip("vad")

        # ---------------------------------------------------------------- asr --
        asr_complete = True
        if audio_ready and not already_done("asr"):
            asr_complete = False
            asr_progress = StageProgressAdapter(scale, "asr", emit_rich)
            emit_scaled("asr", 0.0, f"Preparando modelo {options.model}...", substage="loading_model", indeterminate=True)
            try:
                with clock.measure("asr"):
                    if options.asr_chunk_seconds:
                        from .incremental_asr import transcribe_windows

                        output = transcribe_windows(
                            wav_path, options,
                            store.directory / "asr-windows.json" if store else None,
                            progress=asr_progress,
                        )
                    else:
                        output = transcribe_audio(
                            wav_path,
                            options,
                            media_duration=probe.duration,
                            progress=asr_progress,
                        )
                result.segments = output.segments
                result.text = output.text
                result.language = output.language
                if options.asr_second_pass:
                    from .asr_review import review_segments

                    review_progress = StageProgressAdapter(scale, "asr_review", emit_rich, pipeline_stage="asr")
                    with clock.measure("asr_review"):
                        result.asr_reviews = review_segments(
                            wav_path, result.segments, options, result.language,
                            progress=review_progress,
                        )
                    failed_reviews = sum(item["status"] == "error" for item in result.asr_reviews)
                    if failed_reviews:
                        partial_failures.append(
                            f"Segunda passada: {failed_reviews} trecho(s) sem revisão; transcrição original preservada. Consulte asr_reviews no JSON."
                        )
                if output.runtime:
                    processing.engine = output.runtime.engine
                    processing.model = output.runtime.model
                    processing.device = output.runtime.device
                    processing.device_name = output.runtime.device_name
                    processing.compute_type = output.runtime.compute_type
                    partial_failures.extend(output.runtime.notes)
                    # O segundo motor (placa não-NVIDIA) não marca o tempo de
                    # cada palavra. Quem pediu isso precisa saber que não veio,
                    # e por quê — sumir em silêncio é o que o BLOCO C existe
                    # para não fazer.
                    if output.runtime.engine == "onnx" and options.word_timestamps:
                        partial_failures.append(
                            "Tempo das palavras: o motor da placa de vídeo "
                            "(DirectML) não o calcula. Para ter o BLOCO C, "
                            "processe no processador. As legendas usam tempos dos "
                            "segmentos; a divisão do texto não tem precisão por palavra."
                        )
                processing.engine_version = output.engine_version
                processing.model_path = output.model_path
                asr_complete = True
                # O ponto mais importante de todos: daqui em diante, uma queda
                # não custa mais a transcrição inteira.
                if store is not None:
                    store.save("asr", result, wav=wav_path)
            except LaudaError as exc:
                partial_failures.append(f"Transcrição: {exc.message}")
                log.error("Transcrição falhou: %s", exc)
        else:
            clock.skip("asr")

        # -------------------------------------------------------------- align --
        if result.segments and not already_done("align"):
            emit_scaled("align", 0.2, "Ajustando limites dos segmentos...", substage="align", indeterminate=True)
            with clock.measure("align"):
                refine_segment_boundaries(result.segments)
            emit_scaled("align", 1.0, "Limites alinhados", substage="align", indeterminate=False)
            if store is not None:
                store.save("align", result, wav=wav_path)
        else:
            clock.skip("align")
        if options.word_timestamps and not any(seg.words for seg in result.segments):
            partial_failures.append(
                "Alinhamento por palavra: a engine não retornou marcação em nível de palavra."
            )

        # ------------------------------------------------------------ diarize --
        if options.diarize and audio_ready and result.segments and not already_done("diarize"):
            diarize_progress = StageProgressAdapter(scale, "diarize", emit_rich)
            emit_scaled("diarize", 0.0, "Identificando falantes...", substage="diarize_load", indeterminate=True)

            with clock.measure("diarize"):
                diarization = run_diarization(
                    wav_path, options, segments=result.segments,
                    progress=diarize_progress,
                )
            result.diarization = diarization
            if not diarization.available:
                partial_failures.append(f"Diarização: {diarization.reason}")
            elif diarization.reason:
                partial_failures.append(diarization.reason)
            elif diarization.divergence_detected and diarization.divergence_reason:
                partial_failures.append(f"Diarização (divergência): {diarization.divergence_reason}")
            if store is not None:
                store.save(
                    "diarize", result, wav=wav_path,
                    diarize_key=diarize_fingerprint(options),
                )
        elif already_done("diarize"):
            clock.skip("diarize", "falantes já identificados no ponto de retomada")
        else:
            clock.skip("diarize")
            result.diarization = DiarizationInfo(
                available=False,
                reason=(
                    "desligada (use --diarize)"
                    if not options.diarize
                    else "não havia transcrição para atribuir falantes."
                ),
            )

    # Models are scoped to ASR/diarization calls. Collect cycles before loading Ollama.
    import gc
    gc.collect()
    torch = sys.modules.get("torch")
    if torch is not None and torch.cuda.is_available():
        torch.cuda.empty_cache()

    # A partir daqui o WAV temporário já foi removido.

    # ------------------------------------------------------------- diagnósticos --
    apply_speech_stats(result.diagnostics, result.segments, probe.duration)
    result.diagnostics.warnings = build_warnings(
        result.diagnostics, probe, vad_enabled=options.vad
    )

    # ------------------------------------------------------------------ stats --
    result.stats = compute_stats(
        result.text,
        result.segments,
        language=result.language.code,
        duration=probe.duration,
        top_n=options.top_words,
    )
    if result.project is not None:
        from .projects import detect_keyword_mentions

        result.project_mentions = detect_keyword_mentions(result.segments, result.project)

    # ----------------------------------------------------------------- visual --
    if options.visual:
        emit_scaled("visual", 0.2, "Analisando cenas e miniaturas...", substage="visual", indeterminate=True)
        try:
            result.visual = analyze_video(
                options.input_path, probe, options, output_dir=paths.sidecar_dir
            )
            emit_scaled("visual", 1.0, "Miniaturas concluídas", substage="visual", indeterminate=False)
        except Exception as exc:  # etapa opcional
            result.visual = VisualInfo(enabled=False, reason=f"falhou: {exc}")
            partial_failures.append(f"Camada visual: {exc}")
    else:
        result.visual = VisualInfo(enabled=False, reason="desligada (use --visual).")

    # Persist ASR formats before any HTTP request: cancellation/OOM cannot hide them.
    paths.base_dir.mkdir(parents=True, exist_ok=True)
    result.partial_failures = partial_failures
    _write_outputs(paths, result, options)
    output_plan.notify(on_outputs, result.outputs, result.deliveries)

    ollama_label = f"Ollama · {options.ollama_model}"
    titulo: str | None = None

    with summarize.ollama_session(options, cancel=cancel):
        # --------------------------------------------------------------- resumo --
        if options.summarize:
            with clock.measure("summarize"), _summary_progress(
                report_progress, engine_label=ollama_label, scale=scale
            ):
                result.summary = summarize_transcript(format_transcript_for_summary(result), options)
            if not result.summary.available and result.summary.reason:
                partial_failures.append(f"Resumo: {result.summary.reason}")
        else:
            result.summary = SummaryInfo(available=False, reason="desligado (use --summarize).")

        # A later title cancellation must not discard a completed summary.
        _write_outputs(paths, result, options)

        # ------------------------------------------------------- pasta do trabalho --
        # Antes de gravar: entregas já ficam visíveis na pasta do trabalho e
        # metadados internos isolados em `.lauda/`. Sem título, vale o nome do arquivo.
        if options.auto_title or options.ai_file_naming:
            base_titulo = result.summary.summary if result.summary.available else ""
            with clock.measure("title"), _summary_progress(
                report_progress, "title", "título", engine_label=ollama_label, scale=scale
            ):
                titulo, motivo = suggest_title(title_source(result.text, base_titulo), options)
            result.processing.title_runtime = inference.last.get() or {}
            if titulo is None:
                if options.auto_title:
                    partial_failures.append(f"Nome da pasta: nome provisório ({motivo})")
                elif options.ai_file_naming:
                    partial_failures.append(f"Nome dos arquivos: nome provisório ({motivo})")

        # ------------------------------------------------------- tradução --
        # Dentro da mesma sessão do Ollama; os arquivos saem depois, com o nome final.
        if options.subtitle_translation is not None and result.segments:
            def translation_progress(message: str, fraction: float) -> None:
                emit_scaled("translation", fraction, message, substage="translation", indeterminate=False, engine_label=ollama_label)

            with clock.measure("translation"):
                translation_reason = translate.translate_after_transcription(
                    result, options, cancel=cancel, progress=translation_progress
                )
            if translation_reason:
                partial_failures.append(f"Tradução das legendas: {translation_reason}")
    if titulo:
        result.subject = titulo
    if titulo and options.auto_title:
        target_dir = resolve_job_dir(
            job_root, job_folder_name(titulo, options.input_path, probe.tags), options.input_path
        )
        if target_dir != provisional_dir and provisional_owned and provisional_dir.exists():
            target_dir.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(provisional_dir), str(target_dir))
            old_prefix = str(provisional_dir)
            new_prefix = str(target_dir)
            if result.visual.thumbnails:
                result.visual.thumbnails = [
                    new_prefix + p[len(old_prefix):] if p.startswith(old_prefix) else p
                    for p in result.visual.thumbnails
                ]
            for d_item in result.deliveries:
                if isinstance(d_item.get("path"), str) and d_item["path"].startswith(old_prefix):
                    d_item["path"] = new_prefix + d_item["path"][len(old_prefix):]
            for k, v in list(result.outputs.items()):
                if isinstance(v, str) and v.startswith(old_prefix):
                    result.outputs[k] = new_prefix + v[len(old_prefix):]
            paths = replace(
                paths,
                base_dir=target_dir / LAUDA_META_DIRNAME,
                job_dir=target_dir,
                job_name=target_dir.name,
                visible_dir=target_dir,
            )
    if titulo and options.ai_file_naming:
        ai_stem = readable_file_stem(titulo, format_date(job_date(options.input_path, probe.tags)))
        if ai_stem and ai_stem != paths.effective_file_stem:
            for d_item in result.deliveries:
                old_p = d_item.get("path")
                if old_p and Path(old_p) != paths.data_json:
                    Path(old_p).unlink(missing_ok=True)
            paths = replace(paths, file_stem=ai_stem)
    if not result.subject and paths.job_dir is not None:
        result.subject = subject_from_job_name(paths.job_dir.name)
    result.file_stem = paths.effective_file_stem

    # ----------------------------------------------------------------- render --
    # A conta da cobertura vem depois de tudo que mexe em segmento (align e
    # diarização) e antes de escrever: é ela que responde se o arquivo inteiro
    # foi percorrido, e a resposta precisa entrar no relatório.
    result.coverage = analyze_coverage(
        result.segments,
        probe.duration,
        result.diagnostics.silence_spans,
    )

    emit_scaled("render", 0.2, "Gravando arquivos de saída...", substage="render", indeterminate=False)
    finished_perf = time.perf_counter()
    processing.finished_at = iso_now_local()
    processing.elapsed_seconds = round(finished_perf - started_perf, 3)
    if probe.duration and processing.elapsed_seconds > 0:
        processing.realtime_factor = round(probe.duration / processing.elapsed_seconds, 2)
    processing.stages = clock.timings
    result.partial_failures = partial_failures

    plan = options.output_plan or []
    wants_zip = bool(options.create_zip) and (
        any(entry.get("content") != "video" for entry in plan)
        or (paths.sidecar_dir.is_dir() and any(paths.sidecar_dir.iterdir()))
    )
    export_progress = StageProgressAdapter(scale, "render", emit_rich)
    with clock.measure("render"):
        # O zip entra antes de escrever: o laudo e o JSON citam o zip que os contém.
        output_plan.export(
            paths, result, plan,
            archive_path=str(paths.archive) if wants_zip else None,
            options=options,
            progress=export_progress,
            cancel=cancel,
        )
    outputs = result.outputs
    if options.subtitle_translation is not None:
        try:
            if translate.write_after_transcription(paths, result, options):
                write_json(paths.data_json, result)
        except (OSError, ValueError) as exc:
            result.partial_failures.append(f"Tradução das legendas: arquivos não gravados ({exc}).")
            write_json(paths.data_json, result)

    # Regrava o TXT fora do cronômetro para que o rodapé traga a lista final de
    # arquivos E a seção 3 traga o tempo da própria etapa de render.
    if any(item["id"] == "report.txt" and item["status"] == "done" for item in result.deliveries):
        try:
            write_report(paths.report_txt, result)
        except Exception as exc:  # já gravado uma vez; mantém a versão anterior
            log.warning("Não consegui regravar o laudo: %s", exc)

    # Por último, para levar a versão final do laudo. Sem o zip o trabalho não se
    # perde: os arquivos continuam na pasta de trabalho.
    if "zip" in outputs:
        members = output_plan.archive_members(paths, plan, result.deliveries, outputs)
        try:
            write_archive(paths, members)
        except OSError as exc:
            log.warning("Não consegui criar %s: %s", paths.archive, exc)
            del outputs["zip"]
            result.partial_failures.append(f"Zip: não foi criado ({exc}).")
            write_json(paths.data_json, result)

    # O original só sai do lugar com o zip pronto (ou entregas de vídeo prontas quando não há zip):
    # se algo falhou antes, o arquivo continua onde o usuário o deixou.
    has_done_output = (
        ("zip" in outputs)
        if wants_zip
        else any(item.get("status") == "done" for item in result.deliveries)
    )
    if options.move_original and asr_complete and has_done_output and paths.job_dir is not None:
        try:
            outputs["original"] = str(move_into(options.input_path, paths.job_dir))
        except OSError as exc:
            log.warning("Não consegui mover o original: %s", exc)
            result.partial_failures.append(f"Original: não foi movido ({exc}).")
        write_json(paths.data_json, result)

    # Concluiu: o ponto de retomada vira lixo e sai do disco.
    if store is not None and asr_complete and not ((options.summarize and not result.summary.available) or ((options.auto_title or options.ai_file_naming) and titulo is None)):
        store.clear()

    emit_rich("render", 1.0, "Concluído", substage="render", indeterminate=False)
    log.info(
        "Concluído em %.1f s (%.2fx tempo real).",
        processing.elapsed_seconds,
        processing.realtime_factor or 0.0,
    )
    return result


def ensure_processable(options: JobOptions) -> None:
    """Validação rápida antes de gastar tempo (plano, arquivo existe, ffmpeg existe)."""
    if not options.output_plan:
        raise ValueError("Escolha ao menos uma saída para o processamento.")
    if not options.input_path.exists():
        raise UnsupportedMediaError(f"Arquivo não encontrado: {options.input_path}")
    if options.asr_translate and not can_translate_audio(options.model):
        raise ValueError(TRANSLATE_MODEL_HINT)
    resolve_tools()


def _write_outputs(paths: OutputPaths, result: JobResult, options: JobOptions) -> dict[str, str]:
    """Grava as entregas intermediárias (antes do resumo/título) e o JSON interno."""
    output_plan.export(paths, result, options.output_plan or [], skip_contents={"video"}, options=options)
    return result.outputs


def retry_postprocess(
    options: JobOptions, progress: ProgressFn | None = None,
    on_outputs: Callable[..., None] | None = None,
    *,
    cancel: threading.Event | None = None,
) -> JobResult:
    """Reuse exported ASR even if its original was moved. No media/ASR operation."""
    from .serialize import read_json
    saved = Path(options.postprocess_from)
    result = read_json(saved)
    report = progress or _noop_progress
    scale = StageScale.for_job(options)

    def emit_rich_retry(stage: str, fraction: float, message: str, **meta: Any) -> None:
        _emit_rich(report, stage, fraction, message, **meta)

    if not result.text.strip() and not options.retry_outputs and not options.retry_video:
        raise ValueError("O resultado salvo não contém transcrição")
    output_plan.notify(on_outputs, result.outputs, result.deliveries)
    saved_options = result.processing.effective_options
    # Preserva video_style novo se fornecido; senão mantém o salvo.
    if options.video_style is None and isinstance(saved_options.get("video_style"), dict):
        options = replace(options, video_style=saved_options["video_style"])
    result.processing.effective_options = options.to_dict()
    if options.retry_video:
        previous_plan = output_plan.plan_of_effective_options(saved_options)
        requested_plan = options.output_plan or previous_plan
        video_entries = [entry for entry in requested_plan if entry["content"] == "video"]
        if not video_entries:
            video_entries = [{"content": "video", "format": "mp4", "options": {"density": options.subtitle_density, "profile": "auto"}}]
        todo = {output_plan.entry_id(entry) for entry in video_entries}
        plan = output_plan.normalize_plan([
            *[entry for entry in previous_plan if output_plan.entry_id(entry) not in todo],
            *video_entries,
        ])
        result.processing.effective_options = {**saved_options, "output_plan": plan}
        if options.video_style is not None:
            result.processing.effective_options["video_style"] = options.video_style
        emit_rich_retry("video", scale.map_fraction("video", 0.05), "Regerando somente o vídeo legendado...", substage="video", indeterminate=False)
        stem = saved.name.removesuffix(".data.json")
        paths = locate_job(saved.parent, stem)
        zip_path = result.outputs.get("zip")
        export_progress = StageProgressAdapter(scale, "video", emit_rich_retry)
        output_plan.export(
            paths, result, plan, only=todo, previous=result.deliveries,
            archive_path=zip_path, options=options, progress=export_progress, cancel=cancel,
        )
        output_plan.notify(on_outputs, result.outputs, result.deliveries)
        emit_rich_retry("render", 1.0, "Vídeo legendado regerado", substage="render", indeterminate=False)
        return result
    if options.retry_outputs:
        # Só as entregas que faltaram: sem mídia, ASR, diarização ou Ollama.
        plan = options.output_plan or output_plan.plan_of_effective_options(saved_options)
        todo = output_plan.missing(plan, result.deliveries)
        emit_rich_retry("render", scale.map_fraction("render", 0.2), f"Regravando {len(todo)} saída(s) que faltaram...", substage="render", indeterminate=False)
        stem = saved.name.removesuffix(".data.json")
        paths = locate_job(saved.parent, stem)
        zip_path = result.outputs.get("zip")
        wants_zip_retry = bool(zip_path or options.create_zip or paths.archive.is_file())
        archive_target = str(paths.archive) if wants_zip_retry else None
        export_progress = StageProgressAdapter(scale, "render", emit_rich_retry)
        output_plan.export(
            paths, result, plan, only=todo, previous=result.deliveries,
            archive_path=archive_target, options=options, progress=export_progress, cancel=cancel,
        )
        output_plan.notify(on_outputs, result.outputs, result.deliveries)
        if wants_zip_retry:
            try:
                write_archive(paths, output_plan.archive_members(paths, plan, result.deliveries, result.outputs))
            except OSError as exc:
                result.partial_failures.append(f"Zip: não foi atualizado ({exc}).")
                write_json(saved, result)
        emit_rich_retry("render", 1.0, "Saídas regravadas", substage="render", indeterminate=False)
        return result
    ollama_label = f"Ollama · {options.ollama_model}"
    with summarize.ollama_session(options, cancel=cancel):
        if options.summarize:
            result.partial_failures = [failure for failure in result.partial_failures if not failure.startswith(("Resumo:", "Resumo local:", "Repetição do resumo:"))]
            with _summary_progress(report, engine_label=ollama_label, scale=scale):
                summary = summarize_transcript(format_transcript_for_summary(result), options)
            if summary.available or not result.summary.available:
                result.summary = summary
            if not summary.available:
                result.partial_failures.append(f"Repetição do resumo: {summary.reason}")
            # Commit this completed stage before another optional HTTP request.
            write_json(saved, result)
        if options.auto_title or options.ai_file_naming:
            result.partial_failures = [failure for failure in result.partial_failures if not failure.startswith(("Nome da pasta:", "Nome dos arquivos:"))]
            with _summary_progress(report, "title", "título", engine_label=ollama_label, scale=scale):
                title, reason = suggest_title(title_source(result.text, result.summary.summary if result.summary.available else ""), options)
            result.processing.title_runtime = {**(inference.last.get() or {}), "suggested_title": title, "reason": reason}
            if title is None:
                result.partial_failures.append(f"Nome da pasta: repetição falhou ({reason})")
            else:
                result.subject = title
            # Existing folders/archives keep their identity; no second move of the media.
    for key, file in result.outputs.items():
        if key == "report.txt":
            write_report(Path(file), result)
    write_json(saved, result)
    if result.outputs.get("zip"):
        stem = saved.name.removesuffix(".data.json")
        job_paths = locate_job(saved.parent, stem)
        members = (
            output_plan.archive_members(job_paths, output_plan.plan_of_effective_options(saved_options), result.deliveries, result.outputs)
            if result.deliveries else None
        )
        write_archive(job_paths, members)
    return result
