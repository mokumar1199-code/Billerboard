/**
 * Transactional email.
 *
 * Brevo is the recommended provider for the free beta: it can send from a
 * verified email address without owning a domain. Resend is supported too for
 * when a domain is available.
 *
 * Required environment variables:
 *   MAIL_FROM          verified sender address (e.g. no-reply@billerboard.in)
 *   MAIL_FROM_NAME     optional display name (default: Billerboard)
 *   BREVO_API_KEY      Brevo API key (recommended)
 *   RESEND_API_KEY     Resend API key (alternative)
 */

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function config() {
  return {
    from: String(process.env.MAIL_FROM || '').trim(),
    fromName: String(process.env.MAIL_FROM_NAME || 'Billerboard').trim(),
    brevoKey: String(process.env.BREVO_API_KEY || '').trim(),
    resendKey: String(process.env.RESEND_API_KEY || '').trim(),
  };
}

function emailConfigured() {
  const c = config();
  return Boolean(c.from && (c.brevoKey || c.resendKey));
}

async function sendMail({ to, subject, text, html }) {
  const c = config();
  if (!emailConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('Email is not configured: set MAIL_FROM and BREVO_API_KEY (or RESEND_API_KEY).');
    }
    return { sent: false, reason: 'not_configured' };
  }

  try {
    if (c.brevoKey) {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': c.brevoKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { email: c.from, name: c.fromName },
          to: [{ email: to }],
          subject,
          textContent: text,
          htmlContent: html,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        throw new Error(`Brevo responded ${res.status}: ${body}`);
      }
      return { sent: true, provider: 'brevo' };
    }

    if (c.resendKey) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${c.resendKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: `${c.fromName} <${c.from}>`,
          to: [to],
          subject,
          text,
          html,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        throw new Error(`Resend responded ${res.status}: ${body}`);
      }
      return { sent: true, provider: 'resend' };
    }

    return { sent: false, reason: 'not_configured' };
  } catch (err) {
    // Log the provider response for diagnosis, but never log the API key.
    console.error('Email send failed:', err.message);
    return { sent: false, reason: 'send_failed' };
  }
}

function passwordResetEmail({ name, link }) {
  const safeName = escapeHtml(name || 'there');
  const safeLink = escapeHtml(link);
  const subject = 'Reset your Billerboard password';
  const text = [
    `Hello ${name || 'there'},`,
    '',
    'We received a request to reset the password for your Billerboard account.',
    'Open this link within 1 hour to choose a new password:',
    '',
    link,
    '',
    'If you did not ask for this, you can ignore this email. Your password will not change.',
    '',
    'Billerboard — Jewellery Billing',
  ].join('\n');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f4f6fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1e293b">
    <div style="max-width:520px;margin:0 auto;padding:32px 20px">
      <div style="font-size:22px;font-weight:800;color:#12233f;margin-bottom:20px">Biller<span style="color:#c9a227">board</span></div>
      <div style="background:#ffffff;border:1px solid #dde3ec;border-radius:12px;padding:28px">
        <h1 style="font-size:20px;margin:0 0 12px">Reset your password</h1>
        <p style="margin:0 0 14px">Hello ${safeName},</p>
        <p style="margin:0 0 18px">We received a request to reset the password for your Billerboard account. This link is valid for 1 hour.</p>
        <p style="margin:0 0 22px">
          <a href="${safeLink}" style="display:inline-block;background:#c9a227;color:#1a1a1a;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">Choose a new password</a>
        </p>
        <p style="margin:0 0 8px;font-size:13px;color:#64748b">If the button does not work, copy this link into your browser:</p>
        <p style="margin:0;font-size:13px;word-break:break-all"><a href="${safeLink}" style="color:#1b3357">${safeLink}</a></p>
        <p style="margin:22px 0 0;font-size:13px;color:#64748b">If you did not ask for this, you can ignore this email. Your password will not change.</p>
      </div>
      <p style="font-size:12px;color:#64748b;text-align:center;margin-top:20px">Billerboard — Jewellery Billing</p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

module.exports = { emailConfigured, sendMail, passwordResetEmail };
