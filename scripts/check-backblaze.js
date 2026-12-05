#!/usr/bin/env node
/**
 * Check Backblaze B2 credentials without printing secrets.
 *
 * Usage (from the repo folder):
 *   printf "Backblaze keyID: "; read -r B2_KEY_ID
 *   printf "Backblaze applicationKey (hidden): "; stty -echo; read -r B2_APP_KEY; stty echo; echo
 *   B2_KEY_ID="$B2_KEY_ID" B2_APP_KEY="$B2_APP_KEY" node scripts/check-backblaze.js
 *
 * Prints only: AUTH OK / AUTH FAILED, the key ID length, and bucket names.
 * The application key is never printed or stored.
 */
const keyId = String(process.env.B2_KEY_ID || '').trim();
const appKey = String(process.env.B2_APP_KEY || '').trim();

if (!keyId || !appKey) {
  console.log('Missing B2_KEY_ID or B2_APP_KEY. See the usage comment at the top of this file.');
  process.exit(1);
}

const { createHash } = require('node:crypto');
const sha12 = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12);

const basic = 'Basic ' + Buffer.from(`${keyId}:${appKey}`).toString('base64');

(async () => {
  const authRes = await fetch('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
    headers: { Authorization: basic },
  });
  const authText = await authRes.text();

  if (!authRes.ok) {
    console.log(`AUTH FAILED (HTTP ${authRes.status})`);
    console.log(authText.slice(0, 400));
    console.log('\nEither the keyID or the applicationKey is wrong, or the key was deleted.');
    process.exit(1);
  }

  const auth = JSON.parse(authText);
  console.log('AUTH OK');
  console.log(`keyID length: ${keyId.length} characters`);
  console.log(`keyID sha256: ${sha12(keyId)}`);
  console.log(`applicationKey sha256: ${sha12(appKey)}`);

  const listRes = await fetch(`${auth.apiUrl}/b2api/v2/b2_list_buckets`, {
    method: 'POST',
    headers: { Authorization: auth.authorizationToken, 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: auth.accountId }),
  });
  const listText = await listRes.text();

  if (!listRes.ok) {
    console.log(`BUCKET LIST FAILED (HTTP ${listRes.status})`);
    console.log(listText.slice(0, 300));
    process.exit(1);
  }

  const list = JSON.parse(listText);
  const buckets = list.buckets || [];
  console.log(`Buckets in this account (${buckets.length}):`);
  buckets.forEach((b) => console.log(`  - ${b.bucketName} (${b.bucketType})`));

  console.log('\nCompare the bucket name above with LITESTREAM_BUCKET in Render.');
  console.log('If your bucket is missing, the key belongs to a different Backblaze account.');
})();
