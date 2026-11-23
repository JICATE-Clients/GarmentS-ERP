import "server-only";

/**
 * THE PASSWORD-RESET EMAIL (user 2026-11-18). Sent by the app through Resend, not by
 * Supabase Auth — see `lib/auth/password-reset.ts` for why. Same frame as the welcome
 * email (`welcome.ts`): inline styles, a text twin, one button.
 *
 * The link opens `/auth/confirm`, a page with a Continue button, never a sign-in on GET:
 * Gmail / Outlook link scanners open every link in a mail to check it, and a link that
 * signed in on open would be spent before the person ever tapped it.
 */

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function passwordResetEmail(p: { name: string | null; link: string }) {
  const hello = p.name ? `Hello ${p.name},` : "Hello,";
  const subject = "Reset your Raagam ERP password";
  const text = [
    hello,
    "",
    "We received a request to reset the password for your Raagam ERP login.",
    "Open this link to choose a new password:",
    "",
    p.link,
    "",
    "The link works once and expires in 1 hour.",
    "If you did not ask for this, ignore this email — your password stays the same.",
    "",
    "— Raagam Exports",
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Segoe UI,Arial,sans-serif;color:#1f2933">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #d9dee4;border-radius:8px">
<tr><td style="padding:20px 24px;border-bottom:3px solid #1f7a3a;font-size:18px;font-weight:700;color:#1f4e8c">Raagam ERP</td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 12px">${esc(hello)}</p>
<p style="margin:0 0 20px">We received a request to reset the password for your Raagam ERP login.</p>
<p style="margin:0 0 20px"><a href="${esc(p.link)}" style="display:inline-block;background:#1f4e8c;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:600">Choose a new password</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#52606d">The link works once and expires in 1 hour. If the button does not open, copy this address into your browser:</p>
<p style="margin:0 0 20px;font-size:12px;word-break:break-all"><a href="${esc(p.link)}" style="color:#1f4e8c">${esc(p.link)}</a></p>
<p style="margin:0;font-size:13px;color:#52606d">If you did not ask for this, ignore this email — your password stays the same.</p>
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e4e7eb;font-size:12px;color:#7b8794">Raagam Exports</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}
