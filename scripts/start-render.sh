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

# Safe startup fingerprint: never prints the secret, only lengths/prefixes.
KEY_ID="${LITESTREAM_ACCESS_KEY_ID:-}"
SECRET="${LITESTREAM_SECRET_ACCESS_KEY:-}"
hash12() {
  if command -v sha256sum >/dev/null 2>&1; then
    printf %s "$1" | sha256sum | cut -c1-12
  else
    printf %s "$1" | shasum -a 256 | cut -c1-12
  fi
}
echo "Backup config: endpoint=${LITESTREAM_S3_ENDPOINT:-<unset>} region=${LITESTREAM_S3_REGION:-<unset>} bucket=${LITESTREAM_BUCKET} keyid_len=${#KEY_ID} keyid_prefix=${KEY_ID:0:3} secret_len=${#SECRET} keyid_sha=$(hash12 "$KEY_ID") secret_sha=$(hash12 "$SECRET") aws_keyid_set=${AWS_ACCESS_KEY_ID:+yes} aws_secret_set=${AWS_SECRET_ACCESS_KEY:+yes}"

exec ./litestream replicate \
  -config ./litestream.yml \
  -restore-if-db-not-exists \
  -exec "node server/index.js"
