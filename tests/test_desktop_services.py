"""Paridade dos serviços headless do desktop, sem criar uma janela Tk."""
from __future__ import annotations

import json
import zipfile
from pathlib import Path

import pytest
from tests_helpers import make_result

from lauda.desktop_services import apply_migration, backfill, plan_migration
from lauda.serialize import write_json


def test_backfill_preserva_legenda_e_atualiza_zip(tmp_path: Path):
    work = tmp_path / '.arquivos'
    work.mkdir()
    write_json(work / 'aula.data.json', make_result('Primeira frase.'))
    (work / 'aula.srt').write_text('editada pelo usuário', encoding='utf-8')
    result = backfill({'output_dir': str(tmp_path), 'formats': ['srt','vtt']})
    assert result['made'] == 1
    assert (work / 'aula.srt').read_text(encoding='utf-8') == 'editada pelo usuário'
    assert 'Primeira frase.' in (work / 'aula.vtt').read_text(encoding='utf-8')
    with zipfile.ZipFile(tmp_path / 'aula.zip') as archive:
        assert 'aula/aula.vtt' in archive.namelist()


def _legacy(tmp_path: Path) -> tuple[Path, Path]:
    old = tmp_path / 'antiga'
    work = old / '.arquivos'
    work.mkdir(parents=True)
    (work / 'aula.transcript.txt').write_text('uma fala', encoding='utf-8')
    (work / 'aula.data.json').write_text(json.dumps({'outputs': {}}), encoding='utf-8')
    (old / 'aula.mp4').write_bytes(b'original')
    return old, tmp_path / 'nova'


def test_previa_nao_muda_dados_e_aplicacao_preserva_original(tmp_path: Path):
    old, new = _legacy(tmp_path)
    before = sorted(str(path) for path in tmp_path.rglob('*'))
    preview = plan_migration({'old_root': str(old), 'new_root': str(new)})
    assert preview['count'] == 1
    assert before == sorted(str(path) for path in tmp_path.rglob('*'))
    result = apply_migration({'plan': preview['plan']})
    assert result['ok']
    assert (old / 'aula.mp4').read_bytes() == b'original'
    assert len(list(new.rglob('*.zip'))) == 1


def test_previa_fica_invalida_se_arquivo_mudar(tmp_path: Path):
    old, new = _legacy(tmp_path)
    preview = plan_migration({'old_root': str(old), 'new_root': str(new)})
    (old / '.arquivos' / 'aula.transcript.txt').write_text('texto mudou', encoding='utf-8')
    with pytest.raises(ValueError, match='mudaram'):
        apply_migration({'plan': preview['plan']})
    assert not new.exists()


def test_json_quebrado_nao_impede_outras_legendas(tmp_path: Path):
    write_json(tmp_path / 'ok.data.json', make_result())
    (tmp_path / 'quebrado.data.json').write_text('{', encoding='utf-8')
    result = backfill({'output_dir': str(tmp_path)})
    assert result['made'] == 1
    assert len(result['errors']) == 1


def test_backfill_run37_limita_ao_trabalho_selecionado(tmp_path: Path):
    first = tmp_path / "primeiro.data.json"
    write_json(first, make_result())
    write_json(tmp_path / "segundo.data.json", make_result())
    result = backfill({"output_dir": str(tmp_path), "data_path": str(first)})
    assert result["made"] == 1
    assert (tmp_path / "primeiro.srt").exists()
    assert not (tmp_path / "segundo.srt").exists()
    with pytest.raises(ValueError, match="pasta de saída"):
        backfill({"output_dir": str(tmp_path), "data_path": str(tmp_path.parent / "fora.data.json")})
