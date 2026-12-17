"""O comando principal abre Electron; Tkinter é uma escolha explícita."""
from __future__ import annotations

import sys
import types

import pytest
from typer.testing import CliRunner

from lauda import cli, launcher


def test_app_abre_electron_por_padrao(monkeypatch):
    calls = []
    monkeypatch.setattr(launcher, 'main', lambda: calls.append('electron') or 0)
    result = CliRunner().invoke(cli.app, ['app'])
    assert result.exit_code == 0, result.output
    assert calls == ['electron']


def test_tkinter_permanece_opcao_explicita(monkeypatch):
    calls = []
    desktop = types.ModuleType('lauda.desktop')
    desktop.main = lambda **kwargs: calls.append(kwargs) or 0
    monkeypatch.setitem(sys.modules, 'lauda.desktop', desktop)
    result = CliRunner().invoke(cli.app, ['app', '--tkinter', '--theme', 'claro'])
    assert result.exit_code == 0, result.output
    assert calls == [{'theme': 'claro'}]


@pytest.mark.parametrize('missing', ['renderer/index.html', 'electron/main.js', 'electron/preload.cjs'])
def test_build_incompleto_orienta_antes_de_abrir_janela(tmp_path, monkeypatch, capsys, missing):
    root = tmp_path / 'app'
    monkeypatch.setattr(launcher, '__file__', str(root / 'src/lauda/launcher.py'))
    monkeypatch.setattr(sys, 'platform', 'linux')
    binary = root / 'node_modules/electron/dist/electron'
    binary.parent.mkdir(parents=True)
    binary.write_text('fixture')
    for name in ['renderer/index.html', 'electron/main.js', 'electron/preload.cjs']:
        if name != missing:
            file = root / 'dist' / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text('fixture')
    assert launcher.main() == 1
    assert 'npm ci e npm run build' in capsys.readouterr().err
