"""O comando principal abre Electron; Tkinter é uma escolha explícita."""
from __future__ import annotations

import sys
import types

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
