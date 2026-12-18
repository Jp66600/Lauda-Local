"""Read-only environment preflight; never downloads or starts services."""

from __future__ import annotations

import os
import shutil
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

from .config import JobOptions
from .ffmpeg_tools import resolve_tools
from .hardware import HardwareInfo, RuntimeChoice, detect_hardware, select_runtime
from .ollama_runtime import diagnose

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _dependency(package: str, required: bool, fix: str) -> dict:
    try:
        return {"item": package, "required": required, "ok": True, "version": version(package)}
    except PackageNotFoundError:
        return {"item": package, "required": required, "ok": False, "fix": fix}


def _disk(item: str, target: Path) -> dict:
    check: dict = {"item": item, "required": True, "ok": False, "path": str(target)}
    try:
        # Inspect the volume without creating the output/cache directory.
        existing = target
        while not existing.exists() and existing != existing.parent:
            existing = existing.parent
        free = shutil.disk_usage(existing).free
        check.update(ok=free > 0, free_bytes=free, reason=f"{free / (1024 ** 3):.2f} GiB livres no volume. Não estima o tamanho do trabalho nem o espaço do servidor Ollama.")
    except OSError as exc:
        check["reason"] = str(exc)
    check["fix"] = "Libere espaço ou escolha outra pasta. Confira também as permissões de gravação."
    return check


def _asr_weights(options: JobOptions, selected: RuntimeChoice) -> dict:
    folder = Path(selected.model)
    names = ["model.bin", "config.json", "tokenizer.json"]
    try:
        if selected.engine == "onnx":
            from .onnx_engine import model_dir

            folder = model_dir(options, selected.model)
            names = ["config.json", "tokenizer.json", "preprocessor_config.json", "onnx/encoder_model.onnx", "onnx/decoder_model_merged.onnx"]
        elif not folder.is_dir():
            # Match the loader's current revision, rather than any stale snapshot.
            from faster_whisper.utils import _MODELS
            from huggingface_hub import try_to_load_from_cache

            # Reuse the installed loader's aliases, including turbo and distil.
            repo = selected.model if "/" in selected.model else _MODELS[selected.model]
            cached = try_to_load_from_cache(repo, "model.bin", cache_dir=str(options.models_dir))
            folder = Path(cached).parent if isinstance(cached, str) else options.models_dir / ("models--" + repo.replace("/", "--"))
        missing = [name for name in names if not (folder / name).is_file() or (folder / name).stat().st_size == 0]
        reason = "Ausentes ou vazios: " + ", ".join(missing) if missing else "Arquivos presentes; existência não substitui teste de carga."
        ok = not missing
    except (OSError, ValueError, ImportError, KeyError) as exc:
        ok, reason = False, str(exc)
    return {
        "item": "Pesos ASR", "required": True, "ok": ok, "path": str(folder),
        "reason": f"Motor {selected.engine}; modelo efetivo {selected.model}. {reason}",
        "fix": "Instale explicitamente os pesos do motor/modelo escolhido antes de trabalhar offline. Para CTranslate2: python scripts/download_models.py --model <modelo>.",
    }


def _app_root() -> Path:
    env_root = os.environ.get("LAUDA_APP_ROOT", "").strip()
    if env_root:
        return Path(env_root)
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parents[1] / "app"
    return PROJECT_ROOT


def check_environment(options: JobOptions, *, hardware: HardwareInfo | None = None) -> dict:
    checks: list[dict] = [{"item": "Python", "required": True, "ok": True, "path": sys.executable, "version": sys.version.split()[0]}]
    try:
        tools = resolve_tools()
        checks.append({"item": "ffmpeg/ffprobe", "required": True, "ok": True, "path": tools.ffmpeg, "version": tools.version, "reason": f"ffprobe: {tools.ffprobe}"})
    except Exception as exc:
        checks.append({"item": "ffmpeg/ffprobe", "required": True, "ok": False, "reason": str(exc), "fix": "Instale ffmpeg e ffprobe no PATH ou configure LAUDA_FFMPEG e LAUDA_FFPROBE no .env."})

    wants_video = any(entry.get("content") == "video" for entry in (options.output_plan or []))
    try:
        from .fonts import resolve_font_family
        from .video_subtitle import DEFAULT_VIDEO_STYLE, inspect_video_capabilities

        vcaps = inspect_video_capabilities()
        req_font = (options.video_style or {}).get("font_family") or DEFAULT_VIDEO_STYLE["font_family"]
        bold = bool((options.video_style or {}).get("bold", False))
        italic = bool((options.video_style or {}).get("italic", False))
        font_note = ""
        font_ok = bool(vcaps["has_fonts"])
        if font_ok:
            resolved = resolve_font_family(req_font, bold=bold, italic=italic)
            font_note = (
                f"Fonte '{resolved.requested_family}' ausente; substituta '{resolved.resolved_family}' ativa."
                if resolved.substituted
                else f"Fonte '{resolved.resolved_family}' disponível ({resolved.font_path.name})."
            )
        else:
            font_note = "Nenhuma fonte TrueType (.ttf) encontrada."
        avail_profiles = [p["id"] for p in vcaps["profiles"] if p["available"]]
        video_ok = bool(vcaps["ready"] and font_ok)
        checks.append({
            "item": "Vídeo legendado (libass/fontes)",
            "required": wants_video,
            "ok": video_ok,
            "path": vcaps.get("ffmpeg"),
            "version": vcaps.get("version"),
            "reason": f"Filtro ass={'sim' if vcaps['has_ass_filter'] else 'não'}; perfis={', '.join(avail_profiles) or 'nenhum'}. {font_note}",
            "fix": "Instale um build do ffmpeg com libass/libx264 e garanta ao menos uma fonte .ttf no sistema.",
        })
    except Exception as exc:
        checks.append({
            "item": "Vídeo legendado (libass/fontes)",
            "required": wants_video,
            "ok": False,
            "reason": str(exc),
            "fix": "Instale ffmpeg com suporte a libass e fontes TrueType.",
        })

    app_root = _app_root()
    files = [app_root / "dist" / name for name in ("renderer/index.html", "electron/main.js", "electron/preload.cjs")]
    ui_ok = (app_root.is_file() and app_root.suffix == ".asar") or all(file.is_file() for file in files)
    ui_fix = "Reinstale o Lauda Local completo." if getattr(sys, "frozen", False) else "Execute npm ci e npm run build no checkout de desenvolvimento."
    checks.append({"item": "Interface compilada", "required": True, "ok": ui_ok, "path": str(app_root if app_root.suffix == ".asar" else app_root / "dist"), "fix": ui_fix})
    checks.extend([_disk("Espaço para resultados", options.output_dir), _disk("Espaço para pesos ASR", options.models_dir)])

    try:
        hw = hardware or detect_hardware()
        selected = select_runtime(requested_device=options.effective_device, requested_compute_type=options.compute_type, requested_model=options.model, hardware=hw, limits=options.limits)
        checks.append({"item": "Aceleração ASR", "required": selected.device == "cuda", "ok": selected.on_gpu and (selected.device != "cuda" or hw.has_cuda), "path": selected.device, "reason": f"Motor {selected.engine}; dispositivo {selected.device}; modelo {selected.model}. " + " ".join(selected.notes), "fix": "CPU está disponível sem GPU. Use device=cpu ou instale o motor/driver compatível e faça a medição em Desempenho."})
        if selected.device == "cpu":
            checks[-1]["reason"] += " Transcrição na CPU; GPU é opcional."
        checks.append(_asr_weights(options, selected))
        if options.asr_second_pass:
            review_choice = select_runtime(
                requested_device="cpu", requested_compute_type=options.compute_type,
                requested_model=options.asr_review_model or options.model,
                hardware=hw, limits=options.limits,
            )
            review_check = _asr_weights(options, review_choice)
            review_check.update(item="Pesos da segunda passada", required=False)
            review_check["fix"] += " A transcrição original é preservada se a revisão estiver indisponível."
            checks.append(review_check)
        for package in ("onnxruntime-directml", "optimum-onnx"):
            checks.append(_dependency(package, selected.engine == "onnx", "Instale requirements-amd.txt no ambiente Python usado pelo Lauda para usar DirectML no Windows."))
        for package in ("faster-whisper", "ctranslate2"):
            checks.append(_dependency(package, selected.engine != "onnx", "Instale requirements.txt no ambiente Python mostrado acima."))
    except Exception as exc:
        checks.append({"item": "Motor ASR", "required": True, "ok": False, "reason": str(exc), "fix": "Confira as dependências Python; selecione CPU para dispensar o motor GPU opcional."})

    from .diarize import check_readiness

    readiness = check_readiness(options)
    checks.append({"item": "Diarização", "required": options.diarize, "ok": readiness.ready, "path": readiness.backend, "reason": readiness.reason + " A consulta não carrega pesos nem valida seu conteúdo.", "fix": "Instale o backend escolhido e seus pesos; para pyannote, confira HF_TOKEN/acesso ao modelo. Ou desative Identificar quem fala."})
    for backend, package in (("pyannote", "pyannote.audio"), ("ecapa", "speechbrain")):
        checks.append(_dependency(package, options.diarize and readiness.backend == backend, "Instale o extra pyannote ou diarize escolhido, ou desative Identificar quem fala."))
    try:
        ollama = diagnose(options)
    except (ValueError, OSError) as exc:
        ollama = {"available": False, "models": [], "errors": {"endpoint": str(exc)}, "endpoint": {"host": options.ollama_host}}
    host = ollama.get("endpoint", {}).get("host", options.ollama_host)
    checks.append({"item": "Ollama", "required": options.summarize or options.auto_title, "ok": bool(ollama["available"]), "path": host, "version": ollama.get("server", {}).get("version"), "reason": "; ".join(f"{key}: {value}" for key, value in ollama.get("errors", {}).items()) or "Serviço acessível no destino configurado.", "fix": "Confira o destino em Configurações e abra o serviço correspondente, ou desative resumo e nome da pasta pelo assunto. ASR e legendas podem continuar sem Ollama."})
    from .summarize import pick_model

    selected_model, reason = pick_model(options, ollama.get("models", []))
    checks.append({"item": "Modelo Ollama instalado", "required": options.summarize or options.auto_title, "ok": selected_model is not None, "path": selected_model, "reason": reason + "; carga e memória ainda precisam de ensaio real", "fix": "Baixe explicitamente um modelo em Configurações no endpoint escolhido, ou desative resumo/título. Espaço e downloads em curso no servidor não são verificáveis por esta consulta."})
    return {"checks": checks, "ollama": ollama, "ready": all(c["ok"] for c in checks if c["required"])}
