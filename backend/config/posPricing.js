// Enable in a separate release only after this compatibility revision is live.
// Rolling back to this revision keeps issued records readable and blocks pending
// tax-inclusive edits and payments until the enabled revision is restored.
export const inclusiveVatEnabled = false;

export const inclusiveVatUnavailable = {
  success: false,
  code: 'POS_INCLUSIVE_VAT_UNAVAILABLE',
  message: 'Tax-inclusive billing is temporarily unavailable. Keep the existing bill and try again later.',
};
