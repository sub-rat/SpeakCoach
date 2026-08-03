#!/bin/bash
# Start Speak Coach locally.
# First time setup: put your free Gemini API key (from https://aistudio.google.com/apikey)
# in a .env file in this directory: GEMINI_API_KEY=your-key-here
set -e
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo "ERROR: create a .env file with GEMINI_API_KEY=your-key-here"
  exit 1
fi

if [ ! -d venv ]; then
  echo "Creating virtual environment..."
  python3.12 -m venv venv
  ./venv/bin/pip install -q --upgrade pip
  ./venv/bin/pip install -q --only-binary=:all: -r backend/requirements.txt
fi

cd backend
echo "Starting Speak Coach at http://localhost:8420 (also reachable from your phone via http://$(ipconfig getifaddr en0 2>/dev/null || echo YOUR_MAC_IP):8420 on the same wifi)"
exec ../venv/bin/uvicorn main:app --host 0.0.0.0 --port 8420
