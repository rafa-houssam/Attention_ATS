"""Start the local dashboard and prepare any missing artifacts."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen
import webbrowser

ROOT = Path(__file__).resolve().parent
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
URL = "http://127.0.0.1:8765/"
DATA = ROOT / "haick-2026-spatio-temporal-gsm-visualization"


def run(*args):
    print(">", *args, flush=True)
    subprocess.run(args, check=True, cwd=ROOT)


def running():
    try:
        with urlopen(URL + "api/meta", timeout=2) as response:
            return "events" in json.load(response)["audit"]
    except (URLError, TimeoutError, ValueError, KeyError):
        return False


def prepare(args):
    if not (ROOT / "data/gsm.duckdb").is_file() or args.rebuild:
        if not args.input.is_dir():
            raise SystemExit(f"Extract the private CSVs under {args.input} or pass --input PATH.")
    if not PYTHON.exists() or args.install:
        if shutil.which("uv"):
            if not PYTHON.exists():
                run("uv", "venv", "--python", sys.executable, ENV)
            run("uv", "pip", "install", "--python", PYTHON, "-r", "requirements.txt")
        else:
            if not PYTHON.exists():
                run(sys.executable, "-m", "venv", ENV)
            run(PYTHON, "-m", "ensurepip")
            run(PYTHON, "-m", "pip", "install", "-r", "requirements.txt")
    if not (ROOT / "dist/index.html").is_file() or args.install or args.build:
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        if npm is None:
            raise SystemExit("Install Node.js 24 with npm, then rerun this command.")
        if args.install or not (ROOT / "node_modules").is_dir():
            run(npm, "ci", "--no-audit", "--no-fund")
        run(npm, "run", "build")
    if not (ROOT / "data/gsm.duckdb").is_file() or args.rebuild:
        run(PYTHON, "pipeline.py", "--input", args.input)
    forecast = ROOT / "data/forecast.json"
    if args.rebuild or not forecast.exists() or forecast.stat().st_mtime < (ROOT / "data/gsm.duckdb").stat().st_mtime:
        run(PYTHON, "forecast.py")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DATA, help="Extracted competition directory")
    parser.add_argument("--install", action="store_true", help="Refresh dependencies and build client")
    parser.add_argument("--build", action="store_true", help="Recompile the web application")
    parser.add_argument("--rebuild", action="store_true", help="Recreate the database and forecasts")
    parser.add_argument("--check", action="store_true", help="Run tests and verify local assets without starting a server")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    args.input = args.input.resolve()
    active = running()
    if active and (args.rebuild or args.install or args.build):
        raise SystemExit("Stop the existing server before rebuilding.")
    prepare(args)
    if args.check:
        run(PYTHON, "-m", "pytest", "-q")
        run(PYTHON, "scripts/verify.py")
        return
    if active:
        print("Signal Atlas is already running at", URL)
        if not args.no_browser:
            webbrowser.open(URL)
        return
    process = subprocess.Popen([PYTHON, "server.py"], cwd=ROOT)
    try:
        for _ in range(60):
            if process.poll() is not None:
                raise SystemExit("Server exited during startup. Check the console above.")
            if running():
                print("Signal Atlas is ready at", URL, "  Press Ctrl+C to stop.")
                if not args.no_browser:
                    webbrowser.open(URL)
                process.wait()
                return
            time.sleep(.25)
        raise SystemExit("The API did not become ready on port 8765.")
    except KeyboardInterrupt:
        pass
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait()


if __name__ == "__main__":
    main()
