#!/usr/bin/env node
/**
 * Check Brevo credentials without printing secrets.
 *
 * Usage (from the repo folder):
 *   printf "Brevo sender email: "; read -r MAIL_FROM
 *   printf "Brevo API key (hidden): "; stty -echo; read -r BREVO_API_KEY; stty echo; echo
 *   MAIL_FROM="$MAIL_FROM" BREVO_API_KEY="$BREVO_API_KEY" node scripts/check-brevo.js
 *
 * It verifies the API key, checks that the sender address is verified, and
 * sends one test email to that same address. The key is never printed or saved.
 */
const key = String(process.env.BREVO_API_KEY || '').trim();
const from = String(process.env.MAIL_FROM || '').trim().toLowerCase();

if (!key || !from) {
  console.log('Missing BREVO_API_KEY or MAIL_FROM. See the usage comment at the top of this file.');
  process.exit(1);
}

const { createHash } = require('node:crypto');
const sha12 = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12);
const headers = { 'api-key': key, accept: 'application/json' };

async function get(path) {
  const res = await fetch(`https://api.brevo.com/v3${path}`, { headers });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* keep raw text */ }
  return { res, data, text };
}

(async () => {
  console.log('Billerboard — Brevo email check');
  console.log(`API key sha256: ${sha12(key)}`);
  console.log(`Sender address: ${from}\n`);

  const account = await get('/account');
  if (!account.res.ok) {
    console.log(`AUTH FAILED (HTTP ${account.res.status})`);
    console.log(account.text.slice(0, 400));
    console.log('\nCheck that you copied the full API key (it usually starts with xkeysib-).');
    process.exit(1);
  }
  console.log('AUTH OK');
  const plan = account.data?.plan?.[0]?.type || account.data?.plan || 'unknown';
  console.log(`Account email: ${account.data?.email || '<not returned>'}`);
  console.log(`Company: ${account.data?.companyName || '<not returned>'}`);
  console.log(`Plan: ${plan}`);

  const senders = await get('/senders');
  if (!senders.res.ok) {
    console.log(`\nCould not list senders (HTTP ${senders.res.status}).`);
    console.log(senders.text.slice(0, 300));
    process.exit(1);
  }
  const all = senders.data?.senders || [];
  const active = all.filter((s) => s.active !== false);
  console.log(`\nVerified senders (${active.length}):`);
  active.forEach((s) => console.log(`  - ${s.email}${s.name ? ` (${s.name})` : ''}`));

  const match = active.find((s) => String(s.email || '').toLowerCase() === from);
  if (!match) {
    console.log(`\nWARNING: ${from} is not in the verified sender list.`);
    console.log('In Brevo: Senders, Domains & Dedicated IPs → Senders → Add a sender,');
    console.log('then click the verification link sent to that inbox.');
    process.exit(1);
  }
  console.log(`\nSender verified: ${match.email}`);

  console.log('\nSending a test email to the same address…');
  const send = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { email: from, name: 'Billerboard' },
      to: [{ email: from }],
      subject: 'Billerboard email check',
      textContent: 'Your Brevo email setup works. Password-reset emails can now be sent by Billerboard.',
      htmlContent: '<p>Your Brevo email setup works.</p><p>Password-reset emails can now be sent by <b>Billerboard</b>.</p>',
    }),
  });
  const sendText = await send.text();
  if (!send.ok) {
    console.log(`TEST EMAIL FAILED (HTTP ${send.status})`);
    console.log(sendText.slice(0, 400));
    process.exit(1);
  }
  console.log('TEST EMAIL SENT');
  console.log(`Check the inbox for ${from} (and the spam folder).`);
  console.log('\nNext: put MAIL_FROM and BREVO_API_KEY into Render → Environment.');
})();
