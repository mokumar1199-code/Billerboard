#!/usr/bin/env bash
# Render start command: restore the SQLite database from object storage,
# then run the app under Litestream so every change is backed up.
set -euo pipefail

mkdir -p data

if [ -z "${LITESTREAM_BUCKET:-}" ]; then
  echo "ERROR: LITESTREAM_BUCKET is not set in the Render environment." >&2
  exit 1
fi
if [ -z "${LITESTREAM_S3_ENDPOINT:-}" ]; then
  echo "ERROR: LITESTREAM_S3_ENDPOINT is not set in the Render environment." >&2
  exit 1
fi
if [ ! -x ./litestream ]; then
  echo "ERROR: ./litestream is missing. Check the build command." >&2
  exit 1
fi

# Derive the region from the endpoint when it is not set explicitly, e.g.
# s3.us-east-005.backblazeb2.com -> us-east-005. The region is passed via the
# replica URL in litestream.yml because v0.5.19's restore path ignores the
# LITESTREAM_S3_ENDPOINT environment variable.
if [ -z "${LITESTREAM_S3_REGION:-}" ]; then
  LITESTREAM_S3_REGION="$(printf %s "$LITESTREAM_S3_ENDPOINT" | sed -nE 's#^https?://##; s#^s3\.([^.]+)\.backblazeb2\.com/?$#\1#p')"
  export LITESTREAM_S3_REGION
fi
if [ -z "${LITESTREAM_S3_REGION:-}" ]; then
  echo "ERROR: could not derive LITESTREAM_S3_REGION from LITESTREAM_S3_ENDPOINT. Set LITESTREAM_S3_REGION explicitly (e.g. us-east-005)." >&2
  exit 1
fi

# Safe startup summary: prints configuration shape, never secret values.
KEY_ID="${LITESTREAM_ACCESS_KEY_ID:-}"
SECRET="${LITESTREAM_SECRET_ACCESS_KEY:-}"
echo "Backup config: endpoint=${LITESTREAM_S3_ENDPOINT} region=${LITESTREAM_S3_REGION} bucket=${LITESTREAM_BUCKET} keyid_len=${#KEY_ID} secret_len=${#SECRET}"

exec ./litestream replicate \
  -config ./litestream.yml \
  -restore-if-db-not-exists \
  -exec "node server/index.js"
