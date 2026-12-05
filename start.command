#!/bin/bash
# Double-click launcher for macOS.
# Starts Billerboard locally and opens it in the default browser.
cd "$(dirname "$0")"

# Local-only settings (e.g. the MOJERAZZ website folder for rate sync).
if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi

# Prefer a bundled Node runtime if one exists, otherwise use the system Node.
for candidate in "$PWD/.tools/node/bin" "../jewellery-billing/.tools/node/bin" "/opt/homebrew/bin" "/usr/local/bin"; do
  if [ -x "$candidate/node" ]; then export PATH="$candidate:$PATH"; break; fi
done

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.5 or newer is required."
  echo "Install it from https://nodejs.org and run this again."
  read -n 1 -s -r -p "Press any key to close…"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies (one time)…"
  npm install || { read -n 1 -s -r -p "Install failed. Press any key to close…"; exit 1; }
fi

PORT="${PORT:-3300}"
echo "Starting Billerboard at http://localhost:${PORT} …"
(open "http://localhost:${PORT}" >/dev/null 2>&1 &)
exec node server/index.js
