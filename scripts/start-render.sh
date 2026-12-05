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

# Safe startup fingerprint: never prints the secret, only lengths/prefixes.
KEY_ID="${LITESTREAM_ACCESS_KEY_ID:-}"
SECRET="${LITESTREAM_SECRET_ACCESS_KEY:-}"
echo "Backup config: endpoint=${LITESTREAM_S3_ENDPOINT:-<unset>} bucket=${LITESTREAM_BUCKET} keyid_len=${#KEY_ID} keyid_prefix=${KEY_ID:0:3} secret_len=${#SECRET} aws_keyid_set=${AWS_ACCESS_KEY_ID:+yes} aws_secret_set=${AWS_SECRET_ACCESS_KEY:+yes}"

exec ./litestream replicate \
  -config ./litestream.yml \
  -restore-if-db-not-exists \
  -exec "node server/index.js"
