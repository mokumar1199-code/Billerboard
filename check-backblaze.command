#!/bin/bash
# Double-click this file to check your Backblaze B2 key.
# It asks for the keyID and applicationKey, then prints only AUTH OK/FAILED.
# The secret is hidden while you type and is never saved.
cd "$(dirname "$0")"
echo "Billerboard — Backblaze key check"
echo

printf "Paste the Backblaze keyID, then press Enter: "
read -r B2_KEY_ID
printf "Paste the Backblaze applicationKey (hidden), then press Enter: "
stty -echo
read -r B2_APP_KEY
stty echo
echo
echo

if [ -z "$B2_KEY_ID" ] || [ -z "$B2_APP_KEY" ]; then
  echo "One of the values was empty. Nothing was checked."
  read -n 1 -s -r -p "Press any key to close…"
  exit 1
fi

for candidate in "$PWD/.tools/node/bin" "../jewellery-billing/.tools/node/bin" "/opt/homebrew/bin" "/usr/local/bin"; do
  if [ -x "$candidate/node" ]; then export PATH="$candidate:$PATH"; break; fi
done

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install it from https://nodejs.org and try again."
  read -n 1 -s -r -p "Press any key to close…"
  exit 1
fi

B2_KEY_ID="$B2_KEY_ID" B2_APP_KEY="$B2_APP_KEY" node scripts/check-backblaze.js
echo
read -n 1 -s -r -p "Press any key to close…"
