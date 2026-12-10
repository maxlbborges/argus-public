#!/bin/bash
# macOS launcher: double-click in Finder. Installs on first run, then serves http://localhost:5177
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ is required. Install it from https://nodejs.org and run this again."
  read -r -p "Press Enter to close."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[ARGUS] Installing dependencies - first run only..."
  npm install || { echo "npm install failed."; read -r -p "Press Enter to close."; exit 1; }
fi

echo "[ARGUS] Waking Argus. Open http://localhost:5177 in your browser"
npm run dev
