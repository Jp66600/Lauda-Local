"""Profile integrity and errors, using disposable files only."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from lauda import history, json_store, theme


def test_recovery_repairs_primary_and_preserves_broken_bytes(tmp_path, caplog):
    file = tmp_path / "ui.json"
    json_store.write(file, {"theme": "escuro", "other": 42})
    json_store.write(file, {"theme": "claro"})
    file.write_bytes(b'{"truncated":')
    assert json_store.read(file, {}) == {"theme": "escuro", "other": 42}
    assert json.loads(file.read_text()) == {"theme": "escuro", "other": 42}
    assert next(tmp_path.glob("*.corrupt-*")).read_bytes() == b'{"truncated":'
    assert "Recuperado do backup" in caplog.text


@pytest.mark.parametrize("operation", ["load_history", "save_history", "load_theme", "save_theme"])
def test_permission_error_is_propagated(operation, monkeypatch):
    def denied(*args, **kwargs):
        raise PermissionError("ACL negada")

    monkeypatch.setattr(json_store, "read", denied)
    monkeypatch.setattr(json_store, "update", denied)
    calls = {
        "load_history": history.load,
        "save_history": lambda: history.save([]),
        "load_theme": theme.load_choice,
        "save_theme": lambda: theme.save_choice("escuro"),
    }
    with pytest.raises(PermissionError, match="ACL negada"):
        calls[operation]()


@pytest.mark.parametrize("phase", ["backup", "primary", "fsync"])
def test_write_failure_preserves_confirmed_value(tmp_path, monkeypatch, phase):
    file = tmp_path / "history.json"
    json_store.write(file, [{"file_name": "confirmed.wav"}])
    previous = file.read_bytes()
    replace = json_store.os.replace

    def denied(source, target):
        if (str(target).endswith(".bak")) == (phase == "backup"):
            raise PermissionError("ACL negada")
        return replace(source, target)

    if phase == "fsync":
        def no_space(fd):
            raise OSError("disco cheio")
        monkeypatch.setattr(json_store.os, "fsync", no_space)
    else:
        monkeypatch.setattr(json_store.os, "replace", denied)
    with pytest.raises(OSError):
        json_store.write(file, [])
    assert file.read_bytes() == previous
    assert not list(tmp_path.glob("*.tmp"))
    assert not Path(str(file) + ".lock").exists()


def test_clear_is_a_coordinated_write_with_backup():
    history.record(history.HistoryEntry(file_name="confirmed.wav"))
    history.clear()
    assert history.load() == []
    assert json.loads(Path(str(history.HISTORY_PATH) + ".bak").read_text())[0]["file_name"] == "confirmed.wav"


def test_unrecoverable_corruption_cannot_be_overwritten(tmp_path):
    file = tmp_path / "ui.json"
    file.write_bytes(b"\xff")
    with pytest.raises(OSError, match="corrompido"):
        json_store.write(file, {})
    assert file.read_bytes() == b"\xff"


def test_tk_startup_reports_profile_failure_without_opening_empty_profile(monkeypatch):
    from lauda import desktop

    class Root:
        destroyed = False

        def destroy(self):
            self.destroyed = True

    root = Root()
    notices = []

    def denied(*args, **kwargs):
        raise PermissionError("ACL negada no perfil")

    monkeypatch.setattr(desktop, "setup_logging", lambda **kwargs: None)
    monkeypatch.setattr(desktop, "log_uncaught", lambda: None)
    monkeypatch.setattr(desktop, "migrate_legacy_profile", lambda: None)
    monkeypatch.setattr(desktop, "Tk", lambda: root)
    monkeypatch.setattr(desktop, "LaudaApp", denied)
    monkeypatch.setattr(desktop.messagebox, "showerror", lambda *args, **kwargs: notices.append(args))
    assert desktop.main() == 1
    assert root.destroyed
    assert "ACL negada no perfil" in notices[0][1]
