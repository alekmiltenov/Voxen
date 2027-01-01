import io
import os
import socket
from http.client import BadStatusLine
from unittest.mock import MagicMock

import pytest

import start


def test_launcher_rebuilds_only_after_changes(tmp_path, monkeypatch):
    root = tmp_path / "folder with spaces"
    front = root / "frontend"
    env = root / ".venv"
    front.mkdir(parents=True)
    (root / "requirements.txt").write_text("fastapi")
    (front / "package-lock.json").touch()
    monkeypatch.setattr(start, "ROOT", root)
    monkeypatch.setattr(start, "ENV", env)
    monkeypatch.setattr(start, "FRONT", front)
    monkeypatch.setattr(start.shutil, "which", lambda name: name)
    monkeypatch.setattr(start.subprocess, "check_output", lambda *a, **kw: "v22.12.0")
    calls = []
    env.mkdir()

    def run(args, **kwargs):
        if "-c" in args:  # does .venv work?
            return MagicMock(returncode=not (env / "works").exists())
        calls.append(args)
        if "venv" in args:
            (env / "works").touch()
        if "ci" in args:
            (front / "node_modules").mkdir(exist_ok=True)
            (front / "node_modules/.package-lock.json").touch()
        if "build" in args:
            (front / "dist").mkdir(exist_ok=True)
            (front / "dist/index.html").touch()

    monkeypatch.setattr(start.subprocess, "run", run)
    start.prepare()
    assert len(calls) == 4 and "venv" in calls[0] and "--clear" in calls[0]
    calls.clear()
    start.prepare()
    assert not calls
    (root / "requirements.txt").write_text("fastapi\nuvicorn")
    (front / "index.html").touch()
    os.utime(front / "dist/index.html", (1, 1))
    start.prepare()
    assert len(calls) == 2
    assert "install" in calls[0] and "build" in calls[-1]
    calls.clear()
    os.utime(front / "dist/index.html", (1, 1))
    os.utime(front / "node_modules/.package-lock.json", (1, 1))
    start.prepare()
    assert "ci" in calls[0] and "build" in calls[-1]
    calls.clear()
    (env / "works").unlink()  # Python was updated
    (env / "requirements.txt").unlink()  # --clear
    start.prepare()
    assert len(calls) == 2 and "venv" in calls[0] and "install" in calls[1]


def test_a_second_start_only_opens_the_browser(monkeypatch):
    monkeypatch.setattr(start, "answers", lambda: True)
    monkeypatch.setattr(start, "prepare", lambda: 1 / 0)
    monkeypatch.setattr(start.webbrowser, "open", MagicMock())
    start.main()
    start.webbrowser.open.assert_called_once_with(start.URL)


@pytest.fixture
def program(monkeypatch):
    """Listens on the port of Voxen, which is another one than usual here."""
    with socket.create_server(("127.0.0.1", 0)) as program:
        port = program.getsockname()[1]
        monkeypatch.setattr(start, "PORT", port)
        monkeypatch.setattr(start, "URL", f"http://127.0.0.1:{port}")
        yield program


def test_another_program_on_the_port_is_reported(program, monkeypatch):
    monkeypatch.setattr(start, "prepare", lambda: 1 / 0)
    with pytest.raises(SystemExit, match=f"Port {start.PORT} is taken"):
        start.main()


def test_two_starts_at_the_same_moment(program, monkeypatch):
    monkeypatch.setattr(start, "is_taken", lambda: False)  # the other one came later
    with pytest.raises(SystemExit, match=f"Port {start.PORT} is taken"):
        start.main()


def test_a_second_start_does_not_install_next_to_the_first(program, monkeypatch):
    program.close()
    steps = iter([start.main, lambda: 1 / 0])
    monkeypatch.setattr(start, "prepare", lambda: next(steps)())
    with pytest.raises(SystemExit, match="still starting in another window"):
        start.main()


def test_browser_opens_once_after_health(monkeypatch):
    monkeypatch.setattr(start, "prepare", lambda: "python")
    monkeypatch.setattr(start, "is_taken", lambda: False)
    monkeypatch.setattr(start, "PORT", 0)  # any free one
    proc = MagicMock()
    proc.poll.side_effect = [None, None, None, None, None, 0]
    proc.returncode = 0
    monkeypatch.setattr(start.subprocess, "Popen", lambda *a, **k: proc)
    monkeypatch.setattr(start.time, "sleep", lambda seconds: None)
    local = MagicMock()
    local.open.side_effect = [
        OSError(),
        BadStatusLine("another program"),
        io.BytesIO(b'<div id="suggestions" class="store">Another program</div>'),
        io.BytesIO(b'["store", "suggestions"]'),
        io.BytesIO(b'{"store": "sqlite", "suggestions": "loading"}'),
    ]
    monkeypatch.setattr(start, "LOCAL", local)
    browser = MagicMock()
    monkeypatch.setattr(start.webbrowser, "open", browser)
    try:
        start.main()
    except SystemExit as exc:
        assert exc.code == 0
    browser.assert_called_once_with(start.URL)
    assert local.open.call_count == 5  # not before Voxen itself answers
