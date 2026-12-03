import { isValidUserRole } from '../constants/roles.js';

export function issuedStaffDisplayName(...names) {
  return names.map(name => typeof name === 'string' ? name.trim() : '')
    .find(name => name && !isValidUserRole(name)) || '';
}

export function recordedTaxRow(amount, treatment) {
  if (!Number.isFinite(amount)) return null;
  const label = treatment === 'inclusive' ? 'Tax included in prices'
    : amount === 0 ? 'VAT / tax (zero recorded)'
      : treatment === 'exclusive' ? 'VAT / tax added' : 'VAT / tax (treatment unrecorded)';
  return { label, value: amount, negative: false };
}

// Add display metadata from the issued data only. Existing numbers and stored snapshots are preserved.
export function presentIssuedReceipt(receipt) {
  if (!receipt) return receipt;
  const staffName = issuedStaffDisplayName(receipt.staffName);
  if (receipt.receiptKind === 'reservation_payment') return { ...receipt, staffName };
  const invoiceNumber = receipt.invoiceNumber ??
    (receipt.transactionNumber && receipt.transactionNumber !== receipt.receiptNumber ? receipt.receiptNumber : undefined);
  let summaryRows = receipt.summaryRows;
  const taxRow = recordedTaxRow(receipt.tax, receipt.taxTreatment);
  if (summaryRows && taxRow && !summaryRows.some(row => /tax/i.test(row.label))) {
    summaryRows = [...summaryRows];
    const billIndex = summaryRows.findIndex(row => row.label === 'Final service bill');
    summaryRows.splice(billIndex < 0 ? summaryRows.length : billIndex, 0, taxRow);
  }
  return { ...receipt, staffName, invoiceNumber, summaryRows };
}
