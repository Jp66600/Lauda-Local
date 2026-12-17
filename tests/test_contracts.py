"""Contratos de validação em tempo de execução (GI-10 / RUN-06)."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from lauda import limits, serialize
from lauda.config import JobOptions
from lauda.desktop_services import run_task
from lauda.serialize import from_json_dict, to_json_dict


def test_resource_limits_recusa_bool_float_e_tipo_invalido():
    with pytest.raises(ValueError):
        limits.ResourceLimits(gpu_percent=True)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        limits.ResourceLimits(cpu_percent=50.5)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        limits.from_dict("invalido")  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        limits.from_dict({"gpu_percent": False})
    with pytest.raises(ValueError):
        limits.from_dict({"cpu_percent": "50"})


def test_job_options_e_from_dict_recusam_payloads_malformados(tmp_path: Path):
    base = {"input_path": str(tmp_path / "a.wav"), "output_dir": str(tmp_path / "out")}
    assert JobOptions.from_dict(base).subtitle_density == "equilibrada"

    for patch in (
        {"subtitle_density": "gigante"},
        {"beam_size": 0},
        {"beam_size": True},
        {"temperature": float("nan")},
        {"speaker_threshold": 1.5},
        {"min_speakers": 4, "max_speakers": 2},
        {"num_speakers": 999},
        {"force_num_speakers": "sim"},
        {"summarize": "false"},
        {"ollama_host": "file:///etc/passwd"},
        {"ollama_host": "http://user:pass@127.0.0.1:11434"},
        {"limits": "bad"},
        {"input_path": "a\0b.wav"},
    ):
        with pytest.raises(ValueError):
            JobOptions.from_dict({**base, **patch})

    with pytest.raises(ValueError):
        JobOptions.from_dict([])  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        JobOptions.from_dict({"input_path": str(tmp_path / "a.wav")})


def test_serialize_from_json_dict_valida_versao_e_estrutura():
    from tests_helpers import make_result

    valid = to_json_dict(make_result("Olá"))
    assert from_json_dict(valid).text == "Olá"

    for bad in (
        [],
        {**valid, "schema_version": 2},
        {**valid, "schema_version": True},
        {**valid, "probe": "invalido"},
        {**valid, "probe": {"nb_streams": -1}},
        {**valid, "segments": "invalido"},
        {**valid, "segments": [123]},
        {**valid, "stats": {"top_words": ["sozinho"]}},
        {**valid, "processing": {"stages": "invalido"}},
        {**valid, "outputs": {"zip": 123}},
        {**valid, "text": 42},
        {**valid, "diarization": {**valid["diarization"], "detected_speakers": -1}},
        {**valid, "diarization": {**valid["diarization"], "forced_speakers": "sim"}},
    ):
        with pytest.raises(ValueError):
            from_json_dict(bad)  # type: ignore[arg-type]
    assert serialize.SCHEMA_VERSION == 1


def test_desktop_services_run_task_recusa_payloads_malformados(tmp_path: Path):
    old_dir = tmp_path / "old"
    old_dir.mkdir()
    new_dir = tmp_path / "new"

    for action, payload in (
        ("desconhecida", {}),
        ("backfill", "not-dict"),
        ("backfill", {"output_dir": ""}),
        ("backfill", {"output_dir": str(tmp_path), "formats": "srt"}),
        ("backfill", {"output_dir": str(tmp_path), "formats": ["mp3"]}),
        ("plan-migration", {"old_root": str(old_dir), "new_root": str(old_dir)}),
        ("plan-migration", {"old_root": str(old_dir), "new_root": str(new_dir), "media_dirs": [123]}),
        ("plan-migration", {"old_root": str(old_dir), "new_root": str(new_dir), "auto_title": "sim"}),
        ("apply-migration", {"plan": "invalido"}),
        ("apply-migration", {"plan": {"marks": {}, "jobs": "bad"}}),
        ("pull-model", {"model": "um dois"}),
        ("pull-model", {"model": "qwen3:8b", "options": "bad"}),
        ("benchmark", {"options": "bad"}),
    ):
        with pytest.raises(ValueError):
            run_task(action, payload)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "action,content",
    [
        ("hardware", "[]"),
        ("models", '"texto"'),
        ("task", '{"action": 123, "payload": {}}'),
        ("task", '{"action": "backfill", "payload": []}'),
        ("run", "[]"),
    ],
)
def test_electron_bridge_recusa_json_malformado_sem_crash(tmp_path: Path, action: str, content: str):
    req = tmp_path / "req.json"
    req.write_text(content, encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, "-m", "lauda.electron_bridge", action, str(req)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=15,
    )
    assert proc.returncode in (0, 2)
    event = json.loads(proc.stdout.strip().splitlines()[-1])
    assert event["t"] == "error"
    assert event["kind"] == "ValueError"
