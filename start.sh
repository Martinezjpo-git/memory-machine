#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "============================================================================"
echo "  MEMORY MACHINE  |  100% Local, Read-Only Photo Curation & Print Studio"
echo "============================================================================"

if [ ! -x ".venv/bin/python" ]; then
  echo "[1/4] Creating Python virtual environment (.venv)..."
  python3 -m venv .venv
fi

if [ ! -f ".venv/.deps_installed" ]; then
  echo "[2/4] Installing Python photo engine dependencies..."
  .venv/bin/pip install --upgrade pip >/dev/null
  .venv/bin/pip install -r backend/requirements.txt
  touch .venv/.deps_installed
else
  echo "[2/4] Python photo engine ready."
fi

if [ ! -d "sample_photos" ]; then
  echo "[2.5/4] Creating sample photo backlog..."
  .venv/bin/python scripts/generate_demo_backlog.py
fi

if [ ! -f "frontend/dist/index.html" ]; then
  echo "[3/4] Building React + TypeScript + Tailwind editorial UI..."
  (cd frontend && npm install && npm run build)
else
  echo "[3/4] Editorial UI bundle ready."
fi

echo "[4/4] Launching Memory Machine at http://127.0.0.1:8000"
exec .venv/bin/uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
