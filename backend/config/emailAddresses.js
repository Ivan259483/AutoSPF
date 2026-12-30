// Keep the startup log and the actual message envelope on the same settings.
// Production and local .env files can still contain our retired Resend domain.
export function resolveEmailAddresses(provider, env = process.env) {
  const resend = provider.trim().toLowerCase() === 'resend';
  const address = (value) => {
    const email = value?.trim() || '';
    return resend ? email.replace(/@autospf\.shop$/i, '@autospf.site') : email;
  };

  const from = resend
    ? address(env.RESEND_FROM_EMAIL) || address(env.EMAIL_FROM_ADDRESS)
    : address(env.EMAIL_FROM_ADDRESS) || address(env.EMAIL_USER);
  const supportEmail = address(env.SUPPORT_EMAIL) || 'support@autospf.site';
  return {
    emailFromAddress: from || 'noreply@autospf.site',
    emailReplyTo: address(env.EMAIL_REPLY_TO) || supportEmail,
    supportEmail,
  };
}
