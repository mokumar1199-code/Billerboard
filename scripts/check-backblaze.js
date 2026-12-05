#!/usr/bin/env node
/**
 * Check Backblaze B2 credentials without printing secrets.
 *
 * Usage (from the repo folder):
 *   printf "Backblaze keyID: "; read -r B2_KEY_ID
 *   printf "Backblaze applicationKey (hidden): "; stty -echo; read -r B2_APP_KEY; stty echo; echo
 *   B2_KEY_ID="$B2_KEY_ID" B2_APP_KEY="$B2_APP_KEY" node scripts/check-backblaze.js
 *
 * Prints only: AUTH OK / AUTH FAILED, safe fingerprints, the correct S3
 * endpoint, and bucket names. The application key is never printed or stored.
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

async function authorize() {
  let last;
  for (const version of ['v4', 'v3', 'v2']) {
    const res = await fetch(`https://api.backblazeb2.com/b2api/${version}/b2_authorize_account`, {
      headers: { Authorization: basic },
    });
    const text = await res.text();
    if (res.ok) return { version, data: JSON.parse(text) };
    last = { status: res.status, text };
    // 401 means the credentials themselves are bad; retrying other versions won't help.
    if (res.status !== 404) break;
  }
  return { error: last };
}

(async () => {
  const auth = await authorize();

  if (auth.error) {
    console.log(`AUTH FAILED (HTTP ${auth.error.status})`);
    console.log(auth.error.text.slice(0, 400));
    console.log('\nEither the keyID or the applicationKey is wrong, or the key was deleted.');
    process.exit(1);
  }

  const data = auth.data;
  const storage = data.apiInfo?.storageApi || data;
  const apiUrl = storage.apiUrl || data.apiUrl;
  const s3ApiUrl = storage.s3ApiUrl || data.s3ApiUrl;

  console.log('AUTH OK');
  console.log(`keyID length: ${keyId.length} characters`);
  console.log(`keyID sha256: ${sha12(keyId)}`);
  console.log(`applicationKey sha256: ${sha12(appKey)}`);
  console.log(`correct S3 endpoint: ${s3ApiUrl || '<not returned by this API version>'}`);

  const listRes = await fetch(`${apiUrl}/b2api/${auth.version}/b2_list_buckets`, {
    method: 'POST',
    headers: { Authorization: data.authorizationToken, 'content-type': 'application/json' },
    body: JSON.stringify({ accountId: data.accountId }),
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

  console.log('\nUse the "correct S3 endpoint" above (without https://) as LITESTREAM_S3_ENDPOINT.');
})();
