#!/usr/bin/env bash
# Render start command: restore the SQLite database from object storage,
# then run the app under Litestream so every change is backed up.
set -euo pipefail

mkdir -p data

if [ -z "${LITESTREAM_BUCKET:-}" ]; then
  echo "ERROR: LITESTREAM_BUCKET is not set in the Render environment." >&2
  exit 1
fi
if [ ! -x ./litestream ]; then
  echo "ERROR: ./litestream is missing. Check the build command." >&2
  exit 1
fi

exec ./litestream replicate \
  -config ./litestream.yml \
  -restore-if-db-not-exists \
  -exec "node server/index.js"
