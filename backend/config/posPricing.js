// Deploy the VAT-disabled compatibility revision before this one so a rollback
// can still read inclusive bills and their issued records.
export const inclusiveVatEnabled = true;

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
