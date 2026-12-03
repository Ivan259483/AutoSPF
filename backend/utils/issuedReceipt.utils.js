import { issuedStaffDisplayName, recordedTaxRow } from './receiptDisplay.utils.js';
import { COMPANY_BRANDING } from '../constants/companyBranding.js';
import { getOrderServiceTotal, netReservationCredit, roundMoney } from '../services/financialLedger.service.js';
import { hydrateReceiptSnapshot } from './receiptSnapshot.utils.js';
import { resolvePlainVehiclePlate } from './vehiclePlate.utils.js';
import { resolveCustomerReceiptCoverage } from './customerReceiptDetails.utils.js';

function receiptIdentity(order, staffName, issuedAt) {
  const { vehicle, customerPhone } = hydrateReceiptSnapshot({}, order);
  return {
    issuedAt, paymentDate: issuedAt, staffName: issuedStaffDisplayName(staffName),
    orderNumber: order.orderNumber, bookingReference: order.bookingReference,
    customer: { name: order.customer?.name || order.customerName || '', email: order.customer?.email || '', phone: customerPhone || '' },
    vehicle: {
      description: [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' '),
      plate: resolvePlainVehiclePlate(vehicle.plate), color: vehicle.color, classification: vehicle.type,
    },
    company: { name: COMPANY_BRANDING.brandName, address: COMPANY_BRANDING.address, phone: COMPANY_BRANDING.phone, email: COMPANY_BRANDING.email },
    servicePackage: order.serviceType || '',
    paymentStatus: 'succeeded',
  };
}

// Values on these rows are documentary. Credits and tender never feed back into billing totals.
export function receiptSummaryRows(r) {
  const rows = [];
  const add = (label, value, negative = false) => {
    if (value != null) rows.push({ label, value, negative });
  };
  if (r.receiptKind === 'reservation_payment') {
    add('Original booking total', r.originalBookingTotal);
    add('Reservation fee paid', r.totalPaid);
    add('Booking balance at issuance', r.bookingBalanceAtIssue);
  } else {
    if (r.originalBookingTotal !== r.subtotal) add('Original booking total', r.originalBookingTotal);
    add('Subtotal', r.subtotal);
    if (r.discount) add(r.discountDetails?.discountType === 'percent'
      ? `Discount (${r.discountDetails.value}%)` : r.discountDetails?.discountType === 'fixed' ? 'Fixed discount' : 'Discount', r.discount, true);
    const taxRow = recordedTaxRow(r.tax, r.taxTreatment);
    if (taxRow) rows.push(taxRow);
    if (r.additionalFees) add('Additional fees', r.additionalFees);
    add('Final service bill', r.serviceTotal);
    if (r.reservationFee > 0) add('Reservation fee paid', r.reservationFee, true);
    const other = roundMoney(r.priorPayments - (r.reservationFee || 0));
    if (other > 0) add(r.reservationFee == null ? 'Prior payments' : 'Other previous payments', other, true);
    add('Outstanding before payment', r.outstandingBeforePayment);
    add('Current payment applied', r.totalPaid);
    add('Remaining balance', r.balanceDue);
  }
  add('Cash tendered', r.cashReceived);
  add('Change returned', r.changeGiven);
  return rows;
}

export function issueReservationReceipt(order, payment, staffName) {
  const amount = payment.amountVerified;
  const total = getOrderServiceTotal(order);
  const receipt = {
    ...receiptIdentity(order, staffName, payment.effectiveAt),
    splitPayments: [], receiptKind: 'reservation_payment', receiptNumber: `RPR-${payment.invoiceId}`,
    transactionType: 'reservation_fee', transactionNumber: payment.invoiceId,
    paymentMethod: payment.method, paymentReference: payment.paymentReference,
    originalBookingTotal: total || null,
    bookingBalanceAtIssue: total ? roundMoney(Math.max(0, total - amount)) : null,
    subtotal: amount, serviceTotal: amount, totalPaid: amount, totalReceived: amount,
    reservationFee: amount, priorPayments: 0, discount: 0, tax: 0, additionalFees: 0,
    lineItems: [{ name: 'Reservation Fee', unitPrice: amount, quantity: 1, amount }],
    notes: [order.serviceType, 'This reservation payment is credited toward your service bill.',
      payment.paymentReference && `GCash reference: ${payment.paymentReference}`].filter(Boolean).join(' · '),
  };
  return { ...receipt, summaryRows: receiptSummaryRows(receipt) };
}

export function issueServiceReceipt({ order, staffName, issuedAt, invoiceNumber, invoiceId, items, priorLedger, financials }) {
  const receipt = {
    ...receiptIdentity(order, staffName, issuedAt), ...financials,
    receiptKind: 'official_service', receiptNumber: invoiceId, transactionNumber: invoiceId,
    invoiceNumber: invoiceNumber || (financials.balanceDue === 0 ? invoiceId : undefined),
    transactionType: financials.priorPayments > 0 ? 'service_balance' : 'full_service_payment',
    coverage: resolveCustomerReceiptCoverage({}, order.pricingSnapshot),
    originalBookingTotal: order.pricingSnapshot?.quotedPrice ?? priorLedger.find(row => row.transactionType === 'reservation_fee')?.receiptSnapshot?.originalBookingTotal ?? null,
    reservationFee: netReservationCredit(priorLedger), totalReceived: roundMoney(financials.priorPayments + financials.totalPaid),
    outstandingBeforePayment: roundMoney(financials.serviceTotal - financials.priorPayments),
    lineItems: items.map(item => ({
      name: item.name, quantity: item.quantity, unitPrice: item.price, amount: roundMoney(item.price * item.quantity),
      isAddon: Boolean(item.isAddon),
    })),
    notes: [financials.discountDetails?.reason && `Discount reason: ${financials.discountDetails.reason}`,
      financials.paymentReference && `GCash reference: ${financials.paymentReference}`].filter(Boolean).join(' · '),
  };
  return { ...receipt, summaryRows: receiptSummaryRows(receipt) };
}

export function issueOrderPaymentReceipt(order, staffName, payment, priorLedger, before) {
  const discount = order.discountAmount || 0;
  const tax = order.taxVatAmount || 0;
  const fees = order.additionalFees || 0;
  const subtotal = roundMoney(payment.grandTotal + discount - tax - fees);
  const lines = (order.items || []).map(item => ({
    name: item.name || order.serviceType || 'Booked service', price: item.price, quantity: item.quantity || 1,
  }));
  const savedSum = roundMoney(lines.reduce((sum, line) => sum + line.price * line.quantity, 0));
  return issueServiceReceipt({
    order, staffName, issuedAt: payment.effectiveAt, invoiceId: payment.invoiceId, priorLedger,
    items: lines.length && savedSum === subtotal ? lines : [{
      name: order.serviceType || 'Agreed service charges', price: subtotal, quantity: 1,
    }],
    financials: {
      paymentMethod: payment.method, paymentReference: payment.paymentReference,
      cashReceived: payment.cashReceived, changeGiven: payment.changeGiven,
      subtotal, discount, tax, additionalFees: fees, priorPayments: before.netVerified,
      serviceTotal: payment.grandTotal, totalPaid: payment.amountPaid, balanceDue: payment.balanceRemaining,
    },
  });
}
