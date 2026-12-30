import os
from unittest.mock import MagicMock

import start


def test_launcher_rebuilds_only_after_changes(tmp_path, monkeypatch):
    root = tmp_path / "folder with spaces"
    front = root / "frontend"
    env = root / ".venv"
    front.mkdir(parents=True)
    (root / "requirements.txt").write_text("fastapi")
    monkeypatch.setattr(start, "ROOT", root)
    monkeypatch.setattr(start, "ENV", env)
    monkeypatch.setattr(start, "FRONT", front)
    monkeypatch.setattr(start.shutil, "which", lambda name: name)
    monkeypatch.setattr(start.subprocess, "check_output", lambda *a, **kw: "v22.12.0")
    calls = []

    def run(args, **kwargs):
        calls.append(args)
        if "venv" in args:
            python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
            python.parent.mkdir(parents=True)
            python.touch()
        if "build" in args:
            (front / "dist").mkdir(exist_ok=True)
            (front / "dist/index.html").touch()

    monkeypatch.setattr(start.subprocess, "run", run)
    start.prepare()
    assert len(calls) == 4
    calls.clear()
    start.prepare()
    assert not calls
    (root / "requirements.txt").write_text("fastapi\nuvicorn")
    (front / "index.html").touch()
    os.utime(front / "dist/index.html", (1, 1))
    start.prepare()
    assert len(calls) == 3
    assert "install" in calls[0] and "build" in calls[-1]


def test_browser_opens_once_after_health(monkeypatch):
    monkeypatch.setattr(start, "prepare", lambda: "python")
    proc = MagicMock()
    proc.poll.side_effect = [None, None, None, 0]
    proc.wait.return_value = 0
    monkeypatch.setattr(start.subprocess, "Popen", lambda *a, **k: proc)
    response = MagicMock()
    response.__enter__.return_value.status = 200
    monkeypatch.setattr(start, "urlopen", MagicMock(side_effect=[OSError(), response]))
    browser = MagicMock()
    monkeypatch.setattr(start.webbrowser, "open", browser)
    try:
        start.main()
    except SystemExit as exc:
        assert exc.code == 0
    browser.assert_called_once_with(start.URL)
