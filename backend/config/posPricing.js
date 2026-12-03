// Ship the compatibility revision before this revision becomes live. It is the
// rollback target after tax-inclusive bills have been written.
export const inclusiveVatEnabled = true;

export const inclusiveVatUnavailable = {
  success: false,
  code: 'POS_INCLUSIVE_VAT_UNAVAILABLE',
  message: 'Tax-inclusive billing is temporarily unavailable. Keep the existing bill and try again later.',
};
