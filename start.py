"""Run with python start.py from any directory."""

import os
import shutil
import subprocess
import sys
import time
import webbrowser
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
FRONT = ROOT / "frontend"
ENV = ROOT / ".venv"
URL = "http://127.0.0.1:8000"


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
    if not python.exists():
        subprocess.run([sys.executable, "-m", "venv", ENV], check=True)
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
        subprocess.run([npm, "ci"], cwd=FRONT, check=True)
        subprocess.run([npm, "run", "build"], cwd=FRONT, check=True)
    return python


def main():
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
    try:
        while server.poll() is None:
            try:
                with urlopen(URL + "/api/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(0.15)
        if server.poll() is None:
            webbrowser.open(URL)
        raise SystemExit(server.wait())
    except KeyboardInterrupt:
        pass
    finally:
        if server.poll() is None:
            server.terminate()
            server.wait()


if __name__ == "__main__":
    main()
