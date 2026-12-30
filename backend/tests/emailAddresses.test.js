import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveEmailAddresses } from '../config/emailAddresses.js';

test('Resend defaults to the verified AutoSPF domain', () => {
  assert.deepEqual(resolveEmailAddresses('resend', {}), {
    emailFromAddress: 'noreply@autospf.site',
    emailReplyTo: 'support@autospf.site',
    supportEmail: 'support@autospf.site',
  });
});

test('legacy sender and support addresses migrate without editing local secrets', () => {
  const env = Object.freeze({
    EMAIL_FROM_ADDRESS: 'noreply@autospf.shop',
    SUPPORT_EMAIL: 'help@autospf.shop',
    EMAIL_REPLY_TO: ' service@AUTOSPF.SHOP ',
  });
  assert.deepEqual(resolveEmailAddresses('resend', env), {
    emailFromAddress: 'noreply@autospf.site',
    emailReplyTo: 'service@autospf.site',
    supportEmail: 'help@autospf.site',
  });
});

test('Resend overrides take precedence and also migrate the exact old domain', () => {
  const env = { RESEND_FROM_EMAIL: 'verify@autospf.shop', EMAIL_FROM_ADDRESS: 'other@example.org' };
  assert.equal(resolveEmailAddresses(' Resend ', env).emailFromAddress, 'verify@autospf.site');
  env.RESEND_FROM_EMAIL = '  ';
  assert.equal(resolveEmailAddresses('resend', env).emailFromAddress, 'other@example.org');
  env.RESEND_FROM_EMAIL = 'team@news.autospf.shop';
  assert.equal(resolveEmailAddresses('resend', env).emailFromAddress, env.RESEND_FROM_EMAIL);
});

test('SMTP and Gmail ignore the Resend override and keep their configured identity', () => {
  const env = { RESEND_FROM_EMAIL: 'verify@autospf.shop', EMAIL_USER: 'sender@example.org' };
  assert.equal(resolveEmailAddresses('gmail', env).emailFromAddress, env.EMAIL_USER);
  env.EMAIL_FROM_ADDRESS = 'custom@autospf.shop';
  assert.equal(resolveEmailAddresses('smtp', env).emailFromAddress, env.EMAIL_FROM_ADDRESS);
});
