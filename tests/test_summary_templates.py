"""RUN-73 / GI-77: templates de resumo e regeração sem ASR."""

from __future__ import annotations

import json
import threading
from pathlib import Path

import pytest

from lauda import inference, json_store, summarize, summary_regen, summary_templates
from lauda.config import JobOptions
from lauda.desktop_services import run_task
from lauda.types import SummaryInfo

TEMPLATE = {
    "id": "t1", "name": "Entrevista", "description": "Dores do usuário",
    "instructions": "Liste as dores citadas.\nInclua a frase original.",
}


def _library(*templates):
    return {"version": 1, "templates": list(templates)}


def _work(tmp_path: Path, **extra) -> Path:
    job = tmp_path / "Reunião"
    (job / ".lauda").mkdir(parents=True)
    data = job / ".lauda" / "Reunião.data.json"
    media = tmp_path / "fala.wav"
    media.write_bytes(b"midia original")
    files = {
        "report.txt": job / "Reunião.report.txt",
        "transcript.txt": job / "Reunião.transcript.txt",
        "speech.md": job / "Reunião.falas.md",
    }
    for file in files.values():
        file.write_text("antigo", encoding="utf-8")
    visible = job / "Reunião.dados.json"
    visible.write_text("{}", encoding="utf-8")
    payload = {
        "schema_version": 1,
        "source": {"name": media.name, "path": str(media), "size_bytes": 14, "size_human": "14 B", "sha256": "a" * 64, "modified_at": "2026-12-21T10:00:00-03:00"},
        "processing": {"model": "tiny", "effective_options": {
            "output_plan": [
                {"content": "report", "format": "txt"}, {"content": "transcript", "format": "txt"},
                {"content": "speech", "format": "md", "options": {"include_summary": True}},
                {"content": "data", "format": "json"},
            ],
            "ollama_model": "antigo:1b", "meeting_preset": None,
        }},
        "language": {"code": "pt"},
        "text": "Ana entrega na sexta.",
        "segments": [{"id": 0, "start": 0.0, "end": 2.0, "speaker": "Ana", "text": "Ana entrega na sexta."}],
        "summary": {"available": True, "summary": "Resumo velho", "style": "executivo"},
        "partial_failures": ["Resumo: fora do ar", "Outra falha"],
        "outputs": {"data.json": str(data), **{k: str(v) for k, v in files.items()}},
        "deliveries": [{"id": "data.json", "status": "done", "path": str(visible)}],
        **extra,
    }
    data.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return data


def _fake_summary(monkeypatch, seen, summary=None, before_return=None):
    def fake(text, options, *, cancel=None):
        seen.append((text, options, cancel))
        if before_return:
            before_return()
        template = options.summary_template
        return summary or SummaryInfo(
            available=True, provider="ollama", model="m", summary="Resumo novo", topics=["Prazo"],
            style="personalizado" if template else options.summary_style,
            template_name=template["name"] if template else None,
        )

    monkeypatch.setattr(summarize, "summarize_transcript", fake)


# ------------------------------------------------------------------- banco --
def test_banco_cria_edita_duplica_e_exclui(tmp_path):
    path = tmp_path / "summary_templates.json"
    fields = {k: TEMPLATE[k] for k in ("name", "description", "instructions")}
    first = summary_templates.change("save-template", fields, path=path)["templates"][0]
    assert first["id"] and first["instructions"] == TEMPLATE["instructions"]

    edited = summary_templates.change("save-template", {**first, "name": "Entrevista 2"}, path=path)
    assert [t["name"] for t in edited["templates"]] == ["Entrevista 2"]
    both = summary_templates.change("save-template", fields, path=path)
    assert len(both["templates"]) == 2

    left = summary_templates.change("delete-template", {"id": first["id"]}, path=path)
    assert [t["name"] for t in left["templates"]] == ["Entrevista"]
    assert summary_templates.load(path) == left
    with pytest.raises(ValueError, match="não encontrado"):
        summary_templates.change("save-template", {**fields, "id": first["id"]}, path=path)


@pytest.mark.parametrize("name", ["Resumo executivo", "ata de reunião", "ENTREVISTA"])
def test_nome_repetido_ou_embutido_e_recusado(tmp_path, name):
    path = tmp_path / "b.json"
    summary_templates.change("save-template", {"name": "Entrevista", "instructions": "x"}, path=path)
    before = path.read_bytes()
    with pytest.raises(ValueError, match="Já existe"):
        summary_templates.change("save-template", {"name": name, "instructions": "x"}, path=path)
    assert path.read_bytes() == before


@pytest.mark.parametrize("patch", [
    {"instructions": "  "}, {"instructions": "x" * 4001}, {"instructions": "a\0b"},
    {"name": ""}, {"name": "a\nb"}, {"extra": 1}, {"description": "x" * 301},
])
def test_template_invalido(patch):
    with pytest.raises(ValueError):
        summary_templates.validate_template({**TEMPLATE, **patch})


def test_snapshot_e_copia_e_excluido_falha():
    library = _library(dict(TEMPLATE))
    copy = summary_templates.snapshot(library, "t1")
    library["templates"][0]["instructions"] = "mudou"
    assert copy == TEMPLATE
    with pytest.raises(ValueError, match="excluído"):
        summary_templates.snapshot(library, "nada")


def test_opcoes_validam_e_preservam_template():
    options = JobOptions.from_dict({"input_path": ".", "output_dir": ".", "summary_template": TEMPLATE})
    assert options.summary_template == TEMPLATE
    assert JobOptions.from_dict(options.to_dict()).summary_template == TEMPLATE
    with pytest.raises(ValueError):
        JobOptions.from_dict({"input_path": ".", "output_dir": ".", "summary_template": {"name": "x"}})


# -------------------------------------------------------------- inferência --
def test_prompt_usa_instrucoes_do_template(monkeypatch):
    prompts = []
    monkeypatch.setattr(summarize, "ensure_ollama", lambda *a, **k: (True, None))
    monkeypatch.setattr(summarize, "list_models", lambda options: (["m"], "ok"))
    monkeypatch.setattr(summarize, "pick_model", lambda options, names: ("m", "ok"))
    monkeypatch.setattr(summarize, "_chat", lambda options, prompt, model=None, **k: prompts.append(prompt) or '{"resumo": "ok"}')
    base = {"input_path": ".", "output_dir": "."}

    custom = summarize.summarize_transcript("fala", JobOptions.from_dict({**base, "summary_template": TEMPLATE}))
    assert (custom.style, custom.template_name) == ("personalizado", "Entrevista")
    assert TEMPLATE["instructions"] in prompts[0] and "Estilo Resumo executivo" not in prompts[0]

    builtin = summarize.summarize_transcript("fala", JobOptions.from_dict({**base, "summary_style": "ata"}))
    assert (builtin.style, builtin.template_name) == ("ata", None)
    assert "Estilo Ata de reunião" in prompts[1]


def test_cancelamento_chega_a_chamada_http(monkeypatch):
    cancel = threading.Event()
    seen = []

    @inference.stage("summary")
    def stage(text, options):
        seen.append(inference.state.get()["cancel"])

    options = JobOptions.from_dict({"input_path": ".", "output_dir": "."})
    stage("x", options, cancel=cancel)
    stage("x", options)
    assert seen == [cancel, None]


# --------------------------------------------------------------- regeração --
def test_regera_e_atualiza_todas_as_saidas(tmp_path, monkeypatch):
    data = _work(tmp_path)
    before = json.loads(data.read_text(encoding="utf-8"))
    job = data.parent.parent
    seen = []
    _fake_summary(monkeypatch, seen)
    result = run_task("regenerate-summary", {
        "data_path": str(data), "summary_style": "executivo", "summary_template": TEMPLATE,
        "options": {"ollama_model": "novo:4b", "summary_style": "aula", "meeting_preset": None, "model": "large-v3"},
    })
    assert result["ok"] and result["template_name"] == "Entrevista" and result["not_rewritten"] == []

    text, options, _ = seen[0]
    assert "Ana entrega na sexta." in text
    # Só o motor de texto vem das preferências; o resto é o que foi gravado no trabalho.
    assert options.ollama_model == "novo:4b" and options.model != "large-v3"

    saved = json.loads(data.read_text(encoding="utf-8"))
    assert saved["summary"]["summary"] == "Resumo novo" and saved["summary"]["template_name"] == "Entrevista"
    assert saved["processing"]["effective_options"]["summary_template"] == TEMPLATE
    assert saved["partial_failures"] == ["Outra falha"]
    assert [s["text"] for s in saved["segments"]] == [s["text"] for s in before["segments"]]
    assert json.loads((job / "Reunião.dados.json").read_text(encoding="utf-8"))["summary"]["summary"] == "Resumo novo"
    speech = (job / "Reunião.falas.md").read_text(encoding="utf-8")
    assert "## Entrevista" in speech and "Resumo novo" in speech
    report = (job / "Reunião.report.txt").read_text(encoding="utf-8")
    assert "Resumo novo" in report and "Entrevista" in report
    assert (job / "Reunião.transcript.txt").read_text(encoding="utf-8") == "antigo"
    assert (tmp_path / "fala.wav").read_bytes() == b"midia original"
    assert json.loads(Path(f"{data}.bak").read_text(encoding="utf-8"))["summary"]["summary"] == "Resumo velho"


def test_falha_da_ia_preserva_resumo_anterior(tmp_path, monkeypatch):
    data = _work(tmp_path)
    before = data.read_bytes()
    _fake_summary(monkeypatch, [], SummaryInfo(available=False, reason="Ollama fora do ar"))
    result = run_task("regenerate-summary", {"data_path": str(data)})
    assert not result["ok"] and "Ollama fora do ar" in result["error"] and "mantido" in result["error"]
    assert data.read_bytes() == before


def test_cancelar_nao_grava_nem_quando_a_resposta_ja_chegou(tmp_path, monkeypatch):
    data = _work(tmp_path)
    before = data.read_bytes()
    cancel = threading.Event()
    _fake_summary(monkeypatch, [], before_return=cancel.set)
    result = run_task("regenerate-summary", {"data_path": str(data)}, cancel=cancel)
    assert result["cancelled"] and not result["ok"]
    assert data.read_bytes() == before


def test_edicao_concorrente_nao_recebe_resumo_de_texto_antigo(tmp_path, monkeypatch):
    data = _work(tmp_path)

    def edit():
        raw = json.loads(data.read_text(encoding="utf-8"))
        raw["segments"][0]["text"] = "Ana entrega na segunda."
        data.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")

    _fake_summary(monkeypatch, [], before_return=edit)
    with pytest.raises(ValueError, match="mudou durante"):
        run_task("regenerate-summary", {"data_path": str(data)})
    saved = json.loads(data.read_text(encoding="utf-8"))
    assert saved["summary"]["summary"] == "Resumo velho"


def test_arquivo_travado_e_informado_sem_perder_o_resumo(tmp_path, monkeypatch):
    data = _work(tmp_path)
    _fake_summary(monkeypatch, [])
    real = json_store.atomic_write_text

    def locked(path, *args, **kwargs):
        if str(path).endswith(".report.txt"):
            raise PermissionError("aberto em outro programa")
        return real(path, *args, **kwargs)

    monkeypatch.setattr(json_store, "atomic_write_text", locked)
    result = run_task("regenerate-summary", {"data_path": str(data)})
    assert result["ok"] and result["not_rewritten"] == ["Reunião.report.txt"]
    assert "Reunião.report.txt" in result["message"]
    assert json.loads(data.read_text(encoding="utf-8"))["summary"]["summary"] == "Resumo novo"


def test_sem_transcricao_ou_caminho_invalido(tmp_path):
    empty = _work(tmp_path, text="", segments=[])
    with pytest.raises(ValueError, match="não tem transcrição"):
        summary_regen.regenerate_summary({"data_path": str(empty)})
    for bad in ("", None, str(tmp_path / "nada.data.json"), str(tmp_path / "fala.wav")):
        with pytest.raises(ValueError):
            summary_regen.regenerate_summary({"data_path": bad})
