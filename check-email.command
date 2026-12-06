#!/bin/bash
# Double-click this file to check your Brevo email key before adding it to Render.
# It asks for the sender address and API key, then verifies both and sends one
# test email to that same address. The key is hidden while you type and is never saved.
cd "$(dirname "$0")"
echo "Billerboard — Brevo email check"
echo

printf "Paste the verified sender email (e.g. yourname@gmail.com): "
read -r MAIL_FROM
printf "Paste the Brevo API key (hidden), then press Enter: "
stty -echo
read -r BREVO_API_KEY
stty echo
echo
echo

if [ -z "$MAIL_FROM" ] || [ -z "$BREVO_API_KEY" ]; then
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

MAIL_FROM="$MAIL_FROM" BREVO_API_KEY="$BREVO_API_KEY" node scripts/check-brevo.js
echo
read -n 1 -s -r -p "Press any key to close…"
