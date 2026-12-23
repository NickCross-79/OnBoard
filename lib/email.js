/* Password reset emails, sent through Resend. Optional. */

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

function siteUrl() {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return (process.env.SITE_URL || (host ? `https://${host}` : 'http://localhost:3000')).replace(/\/$/, '');
}

export async function sendPasswordReset(user, token, minutes) {
  // The token goes after the #, so it never reaches a server log.
  const link = `${siteUrl()}/reset-password#${token}`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [user.email],
      subject: 'Reset your OnBoard password',
      text: `Hi ${user.name},\n\nUse this link to choose a new password:\n${link}\n\nIt works once and expires in ${minutes} minutes. If you didn't ask for this, you can ignore this email.\n`,
    }),
  });
  if (!res.ok) console.error('[email] Resend refused the message', res.status, await res.text());
}
