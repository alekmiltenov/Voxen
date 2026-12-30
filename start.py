"""Run with python start.py from any directory."""

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import webbrowser
from http.client import HTTPException
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parent
FRONT = ROOT / "frontend"
ENV = ROOT / ".venv"
PORT = 8000
URL = f"http://127.0.0.1:{PORT}"
LOCAL = build_opener(
    ProxyHandler({})
)  # a school's or company's proxy cannot reach this computer


def fits(python):
    """Whether .venv works. A first start that was interrupted leaves it without pip, and an update of Python breaks it."""
    code = "import sys; from importlib.metadata import version; version('pip'); sys.exit(sys.version_info < (3, 11))"
    try:
        result = subprocess.run([python, "-c", code], capture_output=True, check=False)
    except OSError:  # there is none yet
        return False
    return result.returncode == 0


def prepare():
    if sys.version_info < (3, 11):  # noqa: UP036 - runs before installation
        raise SystemExit("Install Python 3.11 or newer.")
    npm = shutil.which("npm")
    if not npm or not shutil.which("node"):
        raise SystemExit("Install Node.js 22.12 or newer with npm.")
    version = subprocess.check_output(["node", "-v"], text=True).strip().lstrip("v")
    major, minor = map(int, version.split(".")[:2])
    if not ((major == 20 and minor >= 19) or (major, minor) >= (22, 12)):
        raise SystemExit("Install Node.js 20.19 or 22.12 or newer.")
    python = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    requirements = ROOT / "requirements.txt"
    installed = ENV / "requirements.txt"
    if not fits(python):
        print("Preparing Voxen. The first time this takes some minutes.", flush=True)
        subprocess.run([sys.executable, "-m", "venv", "--clear", ENV], check=True)
    if not installed.exists() or installed.read_bytes() != requirements.read_bytes():
        subprocess.run([python, "-m", "pip", "install", "-r", requirements], check=True)
        shutil.copyfile(requirements, installed)
    index = FRONT / "dist/index.html"
    sources = [p for p in FRONT.iterdir() if p.is_file()]
    for folder in ("src", "public"):
        sources.extend((FRONT / folder).rglob("*"))
    if not index.exists() or any(
        p.stat().st_mtime > index.stat().st_mtime for p in sources
    ):
        lock = FRONT / "package-lock.json"
        modules = FRONT / "node_modules/.package-lock.json"  # npm writes it at the end
        if not modules.exists() or lock.stat().st_mtime > modules.stat().st_mtime:
            subprocess.run([npm, "ci"], cwd=FRONT, check=True)
        subprocess.run([npm, "run", "build"], cwd=FRONT, check=True)
    return python


def answers():
    """Whether Voxen is running. Another program may use the same address."""
    try:
        with LOCAL.open(URL + "/api/health", timeout=0.5) as response:
            health = json.loads(response.read(5000))
    except (OSError, HTTPException, ValueError):  # nobody, or no JSON
        return False
    return isinstance(health, dict) and health.keys() >= {"store", "suggestions"}


def is_taken():
    """Whether any program listens there. On Windows, Voxen would start next to it without an error, and never be reached."""
    try:
        socket.create_connection(("127.0.0.1", PORT), timeout=0.5).close()
    except OSError:
        return False
    return True


def main():
    if answers():
        print("Voxen is already running.")
        webbrowser.open(URL)
        return
    try:
        # Holds the port meanwhile, so that a second start does not install into the same folder.
        port = None if is_taken() else socket.create_server(("127.0.0.1", PORT))
    except OSError:  # another start was a moment faster
        port = None
    if not port:
        raise SystemExit(
            f"Port {PORT} is taken. If Voxen is still starting in another window, wait for it. "
            "Otherwise close the program that uses this port, then start Voxen again."
        )
    with port:
        python = prepare()
    server = subprocess.Popen(
        [
            python,
            "-m",
            "uvicorn",
            "backend.main:app",
            "--host",
            "0.0.0.0",
            "--no-proxy-headers",
            "--timeout-graceful-shutdown",
            "2",
        ],
        cwd=ROOT,
    )
    is_open = False
    try:
        while server.poll() is None:  # on Windows, Ctrl+C cannot interrupt wait()
            if not is_open and answers():
                webbrowser.open(URL)
                is_open = True
            time.sleep(0.2)
        raise SystemExit(server.returncode)
    except KeyboardInterrupt:
        pass
    finally:
        try:
            server.wait(
                4
            )  # Ctrl+C reaches the server too, and it needs a moment to finish
        except subprocess.TimeoutExpired:
            server.terminate()
            server.wait()


if __name__ == "__main__":
    main()
