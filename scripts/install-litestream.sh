#!/usr/bin/env bash
# Download the Litestream backup agent during the Render build.
# Only Linux builds are supported (Render runs Linux).
set -euo pipefail

VERSION="${LITESTREAM_VERSION:-0.5.19}"

case "$(uname -m)" in
  x86_64 | amd64) ARCH=x86_64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

FILE="litestream-${VERSION}-linux-${ARCH}.tar.gz"
BASE="https://github.com/benbjohnson/litestream/releases/download/v${VERSION}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "Downloading Litestream ${VERSION} for linux-${ARCH}..."
curl -fsSL "$BASE/$FILE" -o "$TMP/$FILE"
curl -fsSL "$BASE/checksums.txt" -o "$TMP/checksums.txt"

EXPECTED="$(grep " ${FILE}$" "$TMP/checksums.txt" | awk '{print $1}')"
if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "$TMP/$FILE" | awk '{print $1}')"
else
  ACTUAL="$(shasum -a 256 "$TMP/$FILE" | awk '{print $1}')"
fi

if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "Litestream download checksum failed" >&2
  exit 1
fi

tar -xzf "$TMP/$FILE" -C "$TMP"
install -m 0755 "$TMP/litestream" ./litestream
./litestream version
