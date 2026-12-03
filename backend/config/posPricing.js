// Ship this revision first. After activation, it remains a rollback target
// that reads issued records and blocks new tax-inclusive edits and payments.
export const inclusiveVatEnabled = false;

export const inclusiveVatUnavailable = {
  success: false,
  code: 'POS_INCLUSIVE_VAT_UNAVAILABLE',
  message: 'Tax-inclusive billing is temporarily unavailable. Keep the existing bill and try again later.',
};

export const inclusiveBillCheckoutRequired = {
  success: false,
  code: 'BILLING_CHANGED',
  message: 'Settle this tax-inclusive bill through billing checkout.',
};
