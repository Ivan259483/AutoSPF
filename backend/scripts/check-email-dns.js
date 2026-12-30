import dns from 'node:dns/promises';

const domain = (process.env.EMAIL_DOMAIN || process.argv[2] || 'autospf.site').replace(/^@/, '').trim();

// AutoSPF's Resend dashboard uses two CNAMEs for SPF and return path.
// Preserve the original TXT/MX diagnostics for other, legacy domains.
const usesResendCnames = domain.toLowerCase() === 'autospf.site';
const sendingChecks = usesResendCnames ? [
  { name: 'send', target: 'send.forge.rmta.net' },
  { name: 'rsend', target: 'rsend-apne1.forge.rmta.net' },
].map(({ name, target }) => ({
  label: 'Resend CNAME',
  host: `${name}.${domain}`,
  type: 'CNAME',
  validate: (records) => records.some((record) => record.toLowerCase().replace(/\.$/, '') === target),
  expected: target,
})) : [
  {
    label: 'SPF TXT',
    host: `send.${domain}`,
    type: 'TXT',
    validate: (records) => records.some((record) => record.includes('v=spf1') && record.includes('include:amazonses.com')),
    expected: 'v=spf1 include:amazonses.com ~all',
  },
  {
    label: 'Return-Path MX',
    host: `send.${domain}`,
    type: 'MX',
    validate: (records) => records.some((record) => /feedback-smtp\..+\.amazonses\.com/i.test(record.exchange)),
    expected: 'MX priority 10 to feedback-smtp.<region>.amazonses.com',
  },
];

const checks = [
  ...sendingChecks,
  {
    label: 'DKIM TXT',
    host: `resend._domainkey.${domain}`,
    type: 'TXT',
    validate: (records) => records.some((record) => /^p=/i.test(record)),
    expected: 'Resend DKIM public key beginning with p=',
  },
  {
    label: 'DMARC TXT',
    allowMissing: usesResendCnames,
    host: `_dmarc.${domain}`,
    type: 'TXT',
    validate: (records) => records.some((record) => /^v=DMARC1/i.test(record) && /\bp=(none|quarantine|reject)\b/i.test(record)),
    expected: 'Recommended: v=DMARC1 with p=none, quarantine, or reject',
  },
];

const flattenTxt = (records) => records.map((parts) => parts.join(''));

async function resolveRecords(type, host) {
  if (type === 'TXT') return flattenTxt(await dns.resolveTxt(host));
  if (type === 'CNAME') return dns.resolveCname(host);
  if (type === 'MX') return dns.resolveMx(host);
  throw new Error(`Unsupported DNS type: ${type}`);
}

let failures = 0;

console.log(`Checking Resend email DNS for ${domain}\n`);

for (const check of checks) {
  try {
    const records = await resolveRecords(check.type, check.host);
    const ok = check.validate(records);
    if (!ok) failures += 1;

    console.log(`${ok ? 'PASS' : 'FAIL'} ${check.label} (${check.host})`);
    console.log(`  Expected: ${check.expected}`);
    console.log(`  Found: ${JSON.stringify(records)}\n`);
  } catch (error) {
    const missingOptional = check.allowMissing && ['ENODATA', 'ENOTFOUND'].includes(error.code);
    if (!missingOptional) failures += 1;
    console.log(`${missingOptional ? 'WARN' : 'FAIL'} ${check.label} (${check.host})`);
    console.log(`  Expected: ${check.expected}`);
    console.log(`  Found: ${error.code || error.message}\n`);
  }
}

if (failures > 0) {
  console.error(`${failures} DNS check(s) failed. Add/fix the records in your DNS provider and re-run this script after propagation.`);
  process.exit(1);
}

console.log('Required email DNS checks passed.');
