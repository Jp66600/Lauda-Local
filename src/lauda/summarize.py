"""Resumo local opcional via Ollama (Fase 5).

O texto é enviado ao endpoint Ollama configurado (loopback ou externo). Se ele não
estiver no ar, ou o modelo não estiver baixado, o bloco é omitido do relatório
com o motivo — o pipeline nunca quebra por causa disto.

Transcrições longas são resumidas em duas passadas (mapa → redução) para não
estourar a janela de contexto de modelos pequenos.
"""

from __future__ import annotations

import contextvars
import http.client
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any
from urllib.parse import urlparse

from . import inference, ollama_runtime
from .config import JobOptions
from .summary_templates import CUSTOM_STYLE
from .types import JobResult, SummaryInfo

log = logging.getLogger("lauda.summarize")

#: Checar se o servidor existe é rápido; gerar texto não é.
_PROBE_TIMEOUT = 5.0
_GENERATE_TIMEOUT = 600.0
_THINK_TIMEOUT = 3600.0
_THINK_NUM_CTX = 32768

#: Acima disto a transcrição é resumida em pedaços antes do resumo final.
_CHUNK_CHARS = 9000

_SYSTEM_PROMPT = (
    "Você é um analista que resume transcrições em português do Brasil. "
    "Responda SOMENTE com um objeto JSON válido, sem texto antes ou depois."
)

_SCHEMA_HINT = (
    '{"resumo": "3 a 6 frases", '
    '"topicos": ["tópico 1", "tópico 2"], '
    '"acoes": ["item de ação"], '
    '"citacoes": ["trecho literal relevante"]}'
)

_JSON_RE = re.compile(r"\{.*\}", re.DOTALL)

#: So falamos HTTP com o Ollama. Sem isto, um OLLAMA_HOST apontando para
#: `file:///...` faria o urlopen ler um arquivo do disco — um vetor bobo, mas
#: gratuito de fechar.
_ALLOWED_SCHEMES = ("http", "https")


def _safe_url(host: str, path: str) -> str:
    """Monta a URL do Ollama recusando esquemas que nao sejam HTTP."""
    from urllib.parse import urlparse

    url = host.rstrip("/") + path
    scheme = urlparse(url).scheme.lower()
    if scheme not in _ALLOWED_SCHEMES:
        raise ValueError(
            f"OLLAMA_HOST precisa comecar com http:// ou https:// (recebido: {host!r})"
        )
    ollama_runtime.endpoint(host)
    return url


def list_models(options: JobOptions) -> tuple[list[str] | None, str]:
    """Modelos baixados no Ollama local. `None` + motivo quando não dá para saber.

    Separado de `ollama_available` para que quem vai resumir descubra o servidor
    e escolha o modelo com **uma** chamada só.
    """
    try:
        url = _safe_url(options.ollama_host, "/api/tags")
    except ValueError as exc:
        return None, str(exc)

    try:
        payload = inference.bounded_json(urllib.request.Request(url), inference.remaining(_PROBE_TIMEOUT))
    except TimeoutError as exc:
        msg = str(exc)
        return None, msg if "não confirmada" in msg else f"Ollama não respondeu a tempo ({exc})."
    except (OSError, http.client.HTTPException) as exc:
        return None, f"Ollama não respondeu em {options.ollama_host} ({exc.__class__.__name__}: {exc})."
    except ValueError as exc:
        return None, f"Resposta inesperada do Ollama em {options.ollama_host}: {exc}"

    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list) or any(not isinstance(m, dict) for m in payload["models"]):
        return None, "Resposta de modelos inválida no endpoint Ollama."
    return [str(model.get("name", "")) for model in payload["models"]], "ok"


def ollama_available(options: JobOptions) -> tuple[bool, str]:
    """Checa se há um Ollama local respondendo e com um modelo utilizável."""
    names, motivo = list_models(options)
    if names is None:
        return False, motivo
    escolhido, motivo = pick_model(options, names)
    return escolhido is not None, motivo


def _resolve_model(wanted: str, names: list[str]) -> str | None:
    if wanted in names:
        return wanted
    if ":" in wanted:
        return None
    if wanted + ":latest" in names:
        return wanted + ":latest"
    return next((name for name in names if name.split(":")[0] == wanted), None)


def _listed(wanted: str, names: list[str]) -> bool:
    """O modelo pedido está entre os baixados?

    Pedido **com** tag é exato. Casar só pelo prefixo faria `qwen3:8b` atender
    um pedido de `qwen3:14b` — e o relatório sairia dizendo 14B quando quem
    respondeu foi o 8B. Pedido **sem** tag (`qwen3`) aceita qualquer versão da
    família, que é o que a pessoa quis dizer.
    """
    return _resolve_model(wanted, names) is not None


def pick_model(options: JobOptions, names: list[str]) -> tuple[str | None, str]:
    """Escolhe entre o modelo pedido e o de reserva, dizendo qual e por quê.

    Baixar 9 GB no meio de um trabalho não é opção, e desistir do resumo porque
    o modelo grande não está lá também não: se o menor estiver baixado, ele
    serve — desde que o relatório registre a troca.
    """
    wanted = options.ollama_model
    if resolved := _resolve_model(wanted, names):
        return resolved, "ok"

    reserva = options.ollama_fallback_model
    if options.ollama_allow_fallback and reserva and reserva != wanted and _listed(reserva, names):
        log.info("Modelo '%s' não está baixado; usando '%s'.", wanted, reserva)
        return _resolve_model(reserva, names), (
            f"o modelo '{wanted}' não está baixado; o resumo saiu com '{reserva}'. "
            f"Para usar o maior: ollama pull {wanted}"
        )

    return None, (
        f"Ollama está no ar, mas o modelo '{wanted}' não está baixado "
        f"(disponíveis: {', '.join(names) or 'nenhum'}). Rode: ollama pull {wanted}"
    )


#: Baixar um modelo de 9 GB numa conexão modesta passa de uma hora.
_PULL_TIMEOUT = 7200.0


def pull_model(
    options: JobOptions,
    model: str,
    on_progress: Callable[[float | None, str], None] | None = None,
    *,
    cancel: threading.Event | None = None,
    on_metrics: Callable[[dict[str, Any]], None] | None = None,
    max_retries: int = 0,
) -> tuple[bool, str]:
    """Baixa um modelo no Ollama local, relatando o andamento.

    O `/api/pull` responde um fluxo de linhas JSON, cada uma com `status` e, nas
    etapas de download, `completed` e `total`. É daí que sai a porcentagem — sem
    ler o fluxo, a única alternativa seria uma tela parada por vinte minutos.

    Devolve (deu certo, mensagem). Nunca levanta: falha de rede vira mensagem.
    """
    try:
        url = _safe_url(options.ollama_host, "/api/pull")
    except ValueError as exc:
        return False, str(exc)

    corpo = json.dumps({"model": model, "stream": True}).encode("utf-8")

    for attempt in range(max(0, int(max_retries)) + 1):
        if cancel is not None and cancel.is_set():
            return False, f"download de '{model}' cancelado."
        request = urllib.request.Request(
            url, data=corpo, headers={"Content-Type": "application/json"}, method="POST"
        )
        ultimo = ""
        last_bytes = 0
        last_t = time.monotonic()
        speed_ema = 0.0
        try:
            with urllib.request.urlopen(request, timeout=_PULL_TIMEOUT) as response:
                for linha in response:
                    if cancel is not None and cancel.is_set():
                        return False, f"download de '{model}' cancelado."
                    texto = linha.decode("utf-8", errors="replace").strip()
                    if not texto:
                        continue
                    try:
                        evento = json.loads(texto)
                    except json.JSONDecodeError:
                        continue

                    if erro := evento.get("error"):
                        return False, str(erro)

                    ultimo = str(evento.get("status", "")) or ultimo
                    total = evento.get("total")
                    feito = evento.get("completed")
                    fracao = None
                    eta = None
                    if isinstance(total, int | float) and total > 0 and isinstance(
                        feito, int | float
                    ):
                        fracao = min(1.0, float(feito) / float(total))
                        now = time.monotonic()
                        dt = now - last_t
                        if feito >= last_bytes and dt >= 0.25:
                            inst_bps = (float(feito) - last_bytes) / dt
                            speed_ema = inst_bps if speed_ema <= 0 else (0.35 * inst_bps + 0.65 * speed_ema)
                            last_bytes = int(feito)
                            last_t = now
                        elif feito < last_bytes:
                            last_bytes = int(feito)
                            last_t = now
                            speed_ema = 0.0
                        if speed_ema > 1024 and total > feito:
                            eta = (float(total) - float(feito)) / speed_ema
                    label = _pull_label(ultimo, feito, total)
                    if on_progress is not None:
                        on_progress(fracao, label)
                    if on_metrics is not None:
                        on_metrics({
                            "fraction": fracao,
                            "message": label,
                            "downloaded_bytes": int(feito) if isinstance(feito, int | float) else None,
                            "total_bytes": int(total) if isinstance(total, int | float) else None,
                            "speed_bps": speed_ema if speed_ema > 0 else None,
                            "eta_seconds": eta,
                        })
            log.info("Modelo '%s' baixado.", model)
            return True, f"modelo '{model}' baixado."
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
            if cancel is not None and cancel.is_set():
                return False, f"download de '{model}' cancelado."
            if attempt < max(0, int(max_retries)):
                if on_progress is not None:
                    on_progress(None, f"Reconectando Ollama para baixar '{model}' (tentativa {attempt + 1}/{max_retries})...")
                time.sleep(min(5.0, 1.5 * (2**attempt)))
                continue
            return False, f"falha ao baixar '{model}': {exc.__class__.__name__}: {exc}"

    return False, f"falha ao baixar '{model}'."


def delete_model(options: JobOptions, model: str) -> tuple[bool, str]:
    """Desinstala um modelo no servidor Ollama via DELETE /api/delete."""
    try:
        url = _safe_url(options.ollama_host, "/api/delete")
    except ValueError as exc:
        return False, str(exc)

    clean = model.strip()
    if not clean or any(c.isspace() for c in clean):
        return False, f"Nome de modelo Ollama inválido: {model!r}"

    corpo = json.dumps({"model": clean}).encode("utf-8")
    request = urllib.request.Request(
        url, data=corpo, headers={"Content-Type": "application/json"}, method="DELETE"
    )
    try:
        with urllib.request.urlopen(request, timeout=15.0) as response:
            status = getattr(response, "status", 200)
            if 200 <= status < 300:
                log.info("Modelo Ollama '%s' desinstalado.", clean)
                return True, f"modelo '{clean}' desinstalado."
            return False, f"Ollama retornou status {status} ao desinstalar '{clean}'."
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return False, f"modelo '{clean}' não está instalado no Ollama."
        body = exc.read().decode("utf-8", errors="replace").strip()
        return False, f"falha ao desinstalar '{clean}': HTTP {exc.code}{f' ({body})' if body else ''}"
    except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
        return False, f"falha ao desinstalar '{clean}': {exc.__class__.__name__}: {exc}"


def _pull_label(status: str, feito: object, total: object) -> str:
    """Uma linha legível: "baixando — 1,4 / 9,0 GB (16%)"."""
    if not isinstance(total, int | float) or not isinstance(feito, int | float) or total <= 0:
        return status or "baixando"
    giga = 1024 ** 3
    return (
        f"{status} — {feito / giga:.1f} / {total / giga:.1f} GB "
        f"({feito / total * 100:.0f}%)"
    ).replace(".", ",")


def _think_value(level: str, model: str) -> bool | str:
    """Traduz a preferência para os controles de raciocínio do Ollama.

    Omitir `think` usa o padrão do modelo: não desliga o raciocínio.
    gpt-oss não desliga; nele `off` usa o menor nível disponível.
    """
    level = (level or "off").strip().lower()
    leveled = model.lower().split("/")[-1].startswith("gpt-oss")
    if level in ("off", "false", "0", "no"):
        return "low" if leveled else False
    if level in ("max", "on", "true", "1", "yes"):
        return "high" if leveled else True
    if level in ("low", "medium", "high"):
        return level if leveled else True
    raise ValueError(f"Nível de raciocínio desconhecido: {level!r}.")


def _chat(
    options: JobOptions,
    prompt: str,
    model: str | None = None,
    *,
    think: bool | None = None,
    timeout: float | None = None,
    system: str | None = None,
) -> str:
    """Uma rodada de chat com o modelo local. Devolve o conteúdo bruto.

    `think=False` desliga o raciocínio dos modelos que pensam antes (qwen3):
    para um título curto, pensar só gasta tempo.
    """
    url = _safe_url(options.ollama_host, "/api/chat")
    hints_prefix: list[str] = []
    if options.speaker_hints:
        hints_prefix.append("Falantes esperados neste vídeo: " + ", ".join(options.speaker_hints))
    if options.project_snapshot is not None:
        from .projects import project_context

        ctx = project_context(options.project_snapshot)
        if ctx:
            hints_prefix.append(ctx)
    if options.meeting_preset is not None:
        from .voice_profiles import context

        hints_prefix.append(context(options.meeting_preset))
    if hints_prefix:
        prompt = "\n".join(hints_prefix) + "\n\n" + prompt
    current = inference.state.get()
    # Once a candidate loads, keep it for all parts of this stage.
    modelo = (current or {}).get("selected_model") or model or options.ollama_model
    selected_think = _think_value(options.ollama_think, modelo) if think is None else think
    corpo: dict[str, Any] = {
        "model": modelo,
        "stream": False,
        "format": "json",
        "options": {"temperature": 0.2},
        "messages": [
            {"role": "system", "content": system or _SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
    }
    corpo["think"] = selected_think
    reasoning = selected_think is not False and think is not False
    if options.ollama_num_ctx:
        corpo["options"]["num_ctx"] = options.ollama_num_ctx
    elif reasoning:
        corpo["options"]["num_ctx"] = _THINK_NUM_CTX
    if options.effective_ollama_device == "cpu":
        corpo["options"]["num_gpu"] = 0
    corpo["options"]["num_thread"] = options.effective_cpu_threads
    # Retain briefly to sample /api/ps; unload this model after evidence capture.
    corpo["keep_alive"] = "1m"

    candidates = [modelo]
    reserva = options.ollama_fallback_model
    if options.ollama_allow_fallback and reserva and reserva != modelo:
        names, _ = list_models(options)
        if names and (resolved := _resolve_model(reserva, names)) and resolved != modelo:
            candidates.append(resolved)
    last_error: Exception = ValueError("Nenhum modelo disponível")
    for candidate in candidates:
        assessment = (current or {}).get("assessments", {}).get(candidate, {})
        for attempt in range(options.ollama_retries + 1):
            try:
                corpo["model"] = candidate
                corpo["think"] = _think_value(options.ollama_think if think is None else "off", candidate) if think is not True else True
                request = urllib.request.Request(url, data=json.dumps(corpo).encode("utf-8"), headers={"Content-Type": "application/json"}, method="POST")
                budget = inference.remaining(timeout or options.ollama_timeout or (_THINK_TIMEOUT if reasoning else _GENERATE_TIMEOUT))
                cancel = (current or {}).get("cancel")
                # Sem cancelamento, a chamada fica igual à de sempre.
                payload = inference.bounded_json(request, budget, cancel=cancel) if cancel is not None else inference.bounded_json(request, budget)
                content = (payload.get("message") or {}).get("content", "")
                if not isinstance(content, str) or not content.strip():
                    raise ValueError("Resposta de inferência vazia")
                _parse_json_block(content)
                if current is not None:
                    # Optional metadata must not delay the first inference, especially
                    # a title with its own short deadline. UI diagnosis is the preflight.
                    assessment = ollama_runtime.assess_model(options, candidate)
                    current["selected_model"] = candidate
                    evidence = ollama_runtime.execution(options, payload.get("model") or candidate, payload)
                    requested_ctx = corpo["options"].get("num_ctx")
                    observed_ctx = evidence.get("context_length")
                    evidence.update({"attempt": attempt + 1, "fallback": not _listed(options.ollama_model, [candidate]), "context_requested": requested_ctx, "threads_requested": corpo["options"]["num_thread"], "num_gpu_requested": corpo["options"].get("num_gpu"), "think": corpo["think"], "assessment": assessment})
                    evidence["context_policy"] = (
                        "não verificável" if type(observed_ctx) is not int or requested_ctx is None
                        else "confirmada" if requested_ctx == observed_ctx else "divergente"
                    )
                    if evidence["fallback"]:
                        evidence["fallback_reason"] = current["evidence"].get("failures") or "Modelo preferido não instalado; reserva autorizada."
                    current["evidence"]["calls"].append(evidence)
                if options.ollama_unload:
                    ok, note = ollama_runtime.unload(options, candidate)
                    if current is not None:
                        evidence["unload"] = {"requested": ok, "note": note}
                return content
            except (OSError, ValueError, http.client.HTTPException) as exc:
                last_error = exc
                if current is not None:
                    current["evidence"].setdefault("failures", []).append({"model": candidate, "attempt": attempt + 1, "reason": str(exc), "assessment": assessment})
                if isinstance(exc, OSError | http.client.HTTPException):
                    # Do not start another inference while the old server request may still run.
                    raise
    raise last_error


def _parse_json_block(raw: str) -> dict[str, Any]:
    """Extrai o objeto JSON mesmo que o modelo tenha falado antes ou depois."""
    try:
        value = json.loads(raw)
        if not isinstance(value, dict):
            raise ValueError("o modelo não devolveu objeto JSON")
        return value
    except json.JSONDecodeError:
        pass
    match = _JSON_RE.search(raw or "")
    if not match:
        raise ValueError("o modelo não devolveu JSON.")
    value = json.loads(match.group(0))
    if not isinstance(value, dict):
        raise ValueError("o modelo não devolveu objeto JSON")
    return value


def _as_list(value: Any, limit: int = 12) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return []
    return [str(item).strip() for item in value if str(item).strip()][:limit]


_STYLE_INSTRUCTIONS: dict[str, str] = {
    "executivo": (
        "Estilo Resumo executivo: apresente síntese objetiva do assunto principal, "
        "conclusões centrais, impactos e próximos passos."
    ),
    "ata": (
        "Estilo Ata de reunião: foque em decisões tomadas, responsabilidades atribuídas "
        "por falante, prazos combinados e itens de ação claros."
    ),
    "aula": (
        "Estilo Aula / Estudo: destaque conceitos centrais, explicações didáticas, "
        "definições, exemplos práticos e pontos de revisão."
    ),
}

_SPEAKER_LINE_RE = re.compile(r"^\[\d{2}:\d{2}(?::\d{2})?\s*[–-]\s*\d{2}:\d{2}(?::\d{2})?\]\s+\S+:", re.MULTILINE)


def format_transcript_for_summary(result: JobResult) -> str:
    """Formata a transcrição com horários e falantes quando houver diarização."""
    if not result.segments:
        return result.text
    has_speakers = result.diarization.available or any(bool(seg.speaker) for seg in result.segments)
    if not has_speakers:
        return result.text
    from .speech_export import build_turns, group_turns, human_clock

    data = build_turns(result)
    grouped = group_turns(data["turns"])
    lines = [
        f"[{human_clock(turn['start'])} – {human_clock(turn['end'])}] {turn['speaker']}: {turn['text']}"
        for turn in grouped
        if str(turn.get("text", "")).strip()
    ]
    return "\n".join(lines) if lines else result.text


def _split_chunks(text: str, size: int = _CHUNK_CHARS) -> list[str]:
    """Divide o texto em blocos, quebrando em fim de turno ou frase quando possível."""
    if len(text) <= size:
        return [text]
    chunks: list[str] = []
    start = 0
    while start < len(text):
        end = min(len(text), start + size)
        if end < len(text):
            nl_cut = text.rfind("\n", start + size // 2, end)
            if nl_cut > start:
                end = nl_cut + 1
            else:
                cut = text.rfind(". ", start + size // 2, end)
                if cut > 0:
                    end = cut + 1
        chunks.append(text[start:end].strip())
        start = end
    return [chunk for chunk in chunks if chunk]


@inference.stage("summary")
def summarize_transcript(
    text: str, options: JobOptions, *, cancel: threading.Event | None = None
) -> SummaryInfo:
    """Gera resumo/tópicos/ações/citações com o modelo local."""
    if not text.strip():
        return SummaryInfo(available=False, reason="não há transcrição para resumir.")

    ok, proc = ensure_ollama(options, cancel=cancel) if cancel is not None else ensure_ollama(options)
    if cancel is not None and cancel.is_set():
        stop_ollama(proc)
        return SummaryInfo(available=False, provider="ollama", reason="Resumo cancelado.")
    if not ok:
        current = inference.state.get()
        if current is not None and current["deadline"] <= time.monotonic():
            reason = "Prazo total da etapa Ollama esgotado; parada no servidor não confirmada."
        else:
            reason = ollama_runtime.human_unavailable_reason(options)
        return SummaryInfo(available=False, provider="ollama", reason=reason)

    modelo: str | None = None
    try:
        names, motivo = list_models(options)
        if names is None:
            return SummaryInfo(available=False, provider="ollama", reason=motivo)

        # Qual modelo respondeu importa para o relatório: pode não ser o pedido.
        modelo, motivo = pick_model(options, names)
        if modelo is None:
            return SummaryInfo(available=False, provider="ollama", reason=motivo)
        nota = "" if motivo == "ok" else motivo

        style = getattr(options, "summary_style", "executivo") or "executivo"
        style_hint = _STYLE_INSTRUCTIONS.get(style, _STYLE_INSTRUCTIONS["executivo"])
        template = options.summary_template
        if template is not None:
            style = CUSTOM_STYLE
            style_hint = (
                f"Siga as instruções do template de resumo '{template['name']}', escritas pelo usuário, "
                f"no conteúdo dos campos e sem mudar o formato JSON:\n{template['instructions']}\n"
            )
        has_speaker_tags = bool(options.diarize or _SPEAKER_LINE_RE.search(text))
        speaker_hint = (
            " A transcrição inclui horários e falantes: identifique quem disse, decidiu ou assumiu cada ponto."
            if has_speaker_tags
            else ""
        )
        guidance = f"{style_hint}{speaker_hint}"

        chunk_size = min(_CHUNK_CHARS, max(512, options.ollama_num_ctx // 2)) if options.ollama_num_ctx else _CHUNK_CHARS
        chunks = _split_chunks(text, chunk_size)
        try:
            if len(chunks) == 1:
                data = _parse_json_block(
                    _chat(
                        options,
                        f"Resuma a transcrição abaixo no formato {_SCHEMA_HINT}\n"
                        f"{guidance}\n\n"
                        f"TRANSCRIÇÃO:\n{chunks[0]}",
                        modelo,
                    )
                )
            else:
                log.info("Transcrição longa: resumindo em %d partes.", len(chunks))
                partials: list[str] = []
                for index, chunk in enumerate(chunks, start=1):
                    partial = _parse_json_block(
                        _chat(
                            options,
                            f"Esta é a parte {index} de {len(chunks)} de uma transcrição. "
                            f"Resuma esta parte no formato {_SCHEMA_HINT}\n{guidance}\n\nPARTE:\n{chunk}",
                            modelo,
                        )
                    )
                    partials.append(str(partial.get("resumo", "")).strip())
                combined = "\n\n".join(partials)
                for _reduction in range(3):
                    if len(combined) <= chunk_size:
                        break
                    reduced: list[str] = []
                    for part in _split_chunks(combined, chunk_size):
                        item = _parse_json_block(_chat(options, f"Condense estes resumos mantendo falantes e decisões no formato {_SCHEMA_HINT}:\n{part}", modelo))
                        reduced.append(str(item.get("resumo", "")).strip())
                    shorter = "\n\n".join(reduced)
                    if not shorter or len(shorter) >= len(combined):
                        raise ValueError("O modelo não condensou os resumos para o contexto configurado")
                    combined = shorter
                if len(combined) > chunk_size:
                    raise ValueError("Resumos excedem o contexto após três reduções; aumente o contexto ou escolha outro modelo")
                data = _parse_json_block(
                    _chat(
                        options,
                        "Abaixo estão resumos parciais de uma mesma gravação, em ordem. "
                        f"Consolide tudo em um único resultado no formato {_SCHEMA_HINT}\n{guidance}\n\n"
                        "RESUMOS PARCIAIS:\n" + combined,
                        modelo,
                    )
                )
        except TimeoutError as exc:
            return SummaryInfo(
                available=False,
                provider="ollama",
                model=modelo,
                reason=str(exc) if "não confirmada" in str(exc) else f"falha de comunicação com o Ollama: {exc}",
            )
        except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
            return SummaryInfo(
                available=False,
                provider="ollama",
                model=modelo,
                reason=f"falha de comunicação com o Ollama: {exc.__class__.__name__}: {exc}",
            )
        except (ValueError, TypeError, AttributeError) as exc:
            if proc is None and options.ollama_unload:
                current_state = inference.state.get()
                active_model = (current_state or {}).get("selected_model") or modelo
                if active_model:
                    ollama_runtime.unload(options, active_model)
            return SummaryInfo(
                available=False,
                provider="ollama",
                model=modelo,
                reason=f"resposta do modelo não pôde ser interpretada: {exc}",
            )

        summary_text = str(data.get("resumo", "")).strip()
        if not summary_text:
            return SummaryInfo(
                available=False,
                provider="ollama",
                model=modelo,
                reason="o modelo devolveu um resumo vazio.",
            )

        current = inference.state.get()
        if current and current["evidence"]["calls"]:
            effective = current["evidence"]["calls"][-1]
            if effective.get("fallback"):
                nota = f"Modelo solicitado: {options.ollama_model}; efetivo: {effective.get('model')}. Reserva autorizada após indisponibilidade/falha de carregamento."
        return SummaryInfo(
            available=True,
            provider="ollama",
            model=modelo,
            summary=summary_text,
            reason=nota,
            topics=_as_list(data.get("topicos")),
            action_items=_as_list(data.get("acoes")),
            quotes=_as_list(data.get("citacoes")),
            style=style,
            template_name=template["name"] if template is not None else None,
        )
    finally:
        stop_ollama(proc)


# ------------------------------------------------- título da pasta do trabalho --

#: Quanto da transcrição o título lê: o começo basta para dizer o assunto.
_TITLE_CHARS = 6000
#: O título não pode segurar o fim do trabalho: com a GPU leva segundos.
_TITLE_TIMEOUT = 120.0
#: Abaixo disto não há assunto a descobrir (vídeo mudo, "alô, testando").
_TITLE_MIN_WORDS = 20


def title_source(transcript: str, summary: str | None = "") -> str:
    # A valid concise summary must not disable the independent title stage.
    return summary if summary and len(summary.split()) >= _TITLE_MIN_WORDS else transcript


class _OllamaSession:
    """Keeps a single Lauda-started Ollama process alive across adjacent stages."""

    def __init__(self, options: JobOptions, cancel: threading.Event | None = None) -> None:
        self.options = options
        self.cancel = cancel
        self.proc: subprocess.Popen[bytes] | None = None


_ACTIVE_SESSION: contextvars.ContextVar[_OllamaSession | None] = contextvars.ContextVar(
    "ollama_session", default=None
)


@contextmanager
def ollama_session(
    options: JobOptions, *, cancel: threading.Event | None = None
) -> Iterator[_OllamaSession]:
    """Share one auto-started local Ollama across stages and always close it on exit."""
    existing = _ACTIVE_SESSION.get()
    if existing is not None:
        yield existing
        return
    session = _OllamaSession(options, cancel=cancel)
    token = _ACTIVE_SESSION.set(session)
    try:
        yield session
    finally:
        _ACTIVE_SESSION.reset(token)
        if session.proc is not None:
            stop_ollama(session.proc)
            session.proc = None


def ensure_ollama(
    options: JobOptions, wait: float = 30.0, *, cancel: threading.Event | None = None
) -> tuple[bool, subprocess.Popen[bytes] | None]:
    """Garante um Ollama no ar. `(ok, processo que ligamos ou None)`.

    Já no ar: não mexe. Fora: roda `ollama serve` e espera até `wait` segundos.
    Quem recebe um processo é quem desliga (`stop_ollama`).
    """
    session = _ACTIVE_SESSION.get()
    if cancel is None and session is not None:
        cancel = session.cancel
    if session is not None and session.proc is not None:
        poll = getattr(session.proc, "poll", None)
        if (not callable(poll) or poll() is None) and list_models(options)[0] is not None:
            return True, None
        stop_ollama(session.proc)
        session.proc = None
    names, motivo = list_models(options)
    if names is not None:
        return True, None
    if "não confirmada" in motivo:
        return False, None
    if cancel is not None and cancel.is_set():
        return False, None
    try:
        if not options.ollama_autostart or not ollama_runtime.endpoint(options.ollama_host)["local"]:
            return False, None
    except ValueError:
        return False, None
    inference.remaining(wait)
    binario = shutil.which("ollama") or ollama_runtime.find_local_binary()
    if not binario:
        return False, None

    from .ffmpeg_tools import hidden_console

    startupinfo, creationflags = hidden_console()
    parsed = urlparse(options.ollama_host)
    hostname = parsed.hostname
    bind_host = f"[{hostname}]" if hostname and ":" in hostname else hostname
    ollama_env_host = f"http://{bind_host}:{parsed.port or 80}" if bind_host else options.ollama_host
    environment = {**os.environ, "OLLAMA_HOST": ollama_env_host}
    if options.effective_ollama_device == "cpu":
        environment.update({"CUDA_VISIBLE_DEVICES": "-1", "ROCR_VISIBLE_DEVICES": "-1"})
    with tempfile.TemporaryFile() as stderr_file:
        try:
            proc = subprocess.Popen(
                [binario, "serve"],
                env=environment,
                startupinfo=startupinfo,
                creationflags=creationflags,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=stderr_file,
                start_new_session=False,
            )
        except OSError as exc:
            log.warning("Não consegui ligar o Ollama: %s", exc)
            return False, None
        prazo = time.monotonic() + wait
        try:
            while time.monotonic() < prazo:
                if cancel is not None and cancel.is_set():
                    stop_ollama(proc)
                    return False, None
                inference.remaining(0.5)
                if list_models(options)[0] is not None:
                    log.info("Ollama ligado pelo Lauda.")
                    if session is not None:
                        session.proc = proc
                        return True, None
                    return True, proc
                poll = getattr(proc, "poll", None)
                if callable(poll) and poll() is not None:
                    break
                step = inference.remaining(min(0.5, max(0.001, prazo - time.monotonic())))
                if cancel is not None:
                    cancel.wait(step)
                else:
                    time.sleep(step)
        except BaseException:
            stop_ollama(proc)
            raise
        try:
            stderr_file.seek(0, os.SEEK_END)
            size = stderr_file.tell()
            stderr_file.seek(max(0, size - 4096))
            detail = stderr_file.read().decode("utf-8", errors="replace").strip()
            if detail:
                log.warning("Ollama não respondeu ao iniciar automaticamente: %s", detail)
        except OSError:
            pass
    stop_ollama(proc)
    return False, None


def stop_ollama(proc: subprocess.Popen[bytes] | None) -> None:
    """Desliga só o Ollama que o Lauda ligou."""
    if proc is None:
        return
    if sys.platform != "win32":
        try:
            if os.getpgid(proc.pid) == os.getpgid(os.getpid()):
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
                return
        except OSError:
            return
    from .runner import _kill

    _kill(proc)


@inference.stage("title")
def suggest_title(
    text: str,
    options: JobOptions,
    *,
    max_words: int = 14,
    cancel: threading.Event | None = None,
) -> tuple[str | None, str]:
    """Título curto (< 15 palavras) do assunto principal, para pasta e arquivos. Nunca levanta."""
    if len(text.split()) < _TITLE_MIN_WORDS:
        return None, "transcrição curta demais para descobrir o assunto."

    proc = None
    try:
        ok, proc = ensure_ollama(options, cancel=cancel) if cancel is not None else ensure_ollama(options)
        if cancel is not None and cancel.is_set():
            return None, "Título cancelado."
        if not ok:
            current = inference.state.get()
            if current is not None and current["deadline"] <= time.monotonic():
                return None, "Prazo total da etapa Ollama esgotado; parada no servidor não confirmada."
            return None, ollama_runtime.human_unavailable_reason(options)
        names, motivo = list_models(options)
        if names is None:
            return None, motivo
        modelo, motivo = pick_model(options, names)
        if modelo is None:
            return None, motivo
        prompt = (
            f"Dê um título claro e descritivo de até {max_words} palavras, em português do Brasil, "
            "que diga o assunto principal desta transcrição. Sem data, sem aspas, sem extensão de arquivo. "
            'Responda só com {"titulo": "..."}.\n\nTRANSCRIÇÃO:\n'
            + text[:min(_TITLE_CHARS, options.ollama_num_ctx // 2) if options.ollama_num_ctx else _TITLE_CHARS]
        )
        try:
            resposta = _parse_json_block(
                _chat(options, prompt, modelo, think=False, timeout=options.ollama_title_timeout)
            )
        except Exception as exc:  # nunca derruba o trabalho por causa do nome
            if proc is None and options.ollama_unload and isinstance(exc, ValueError):
                ollama_runtime.unload(options, modelo)
            return None, f"o modelo não respondeu direito ({exc.__class__.__name__}: {str(exc)[:300]})."
        bruto = resposta.get("titulo") if isinstance(resposta, dict) else None
        titulo = str(bruto or "").strip().strip('"\'“”`').strip()
        if max_words > 0 and titulo:
            palavras = titulo.split()
            if len(palavras) > max_words:
                titulo = " ".join(palavras[:max_words])
        if not titulo:
            return None, "o modelo não devolveu um título."
        current = inference.state.get()
        calls = current["evidence"]["calls"] if current else []
        if calls and calls[-1].get("fallback"):
            return titulo, f"Modelo solicitado: {options.ollama_model}; título com reserva autorizada: {calls[-1]['model']}."
        return titulo, "ok"
    except (OSError, ValueError, http.client.HTTPException) as exc:
        return None, f"Ollama indisponível para título: {exc}"
    finally:
        stop_ollama(proc)
