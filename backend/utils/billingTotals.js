/**
 * Billing totals — MUST match frontend/src/lib/billingTotals.ts logic.
 *
 * Order of operations:
 * 1) subtotal = sum(line.unitPrice * line.quantity)
 * 2) discount from subtotal (percent capped at subtotal, fixed capped at subtotal)
 * 3) taxableBase = max(0, subtotal - discountTotal)
 * 4) taxVatAmount is the authorized peso tax amount; inclusive tax is already in the discounted price
 * 5) grandTotal = taxableBase + exclusive tax + additionalFees
 * 6) balanceDue = max(0, grandTotal - downpayment)
 */

export function normalizeMoney(n) {
  const x = Number(n);
  if (!Number.isFinite(x) || x < 0) return 0;
  return Math.round(x * 100) / 100;
}

export function computeLineSubtotal(lineItems = []) {
  return lineItems.reduce((sum, li) => {
    const p = normalizeMoney(li.unitPrice);
    const q = Math.max(1, Math.floor(Number(li.quantity)) || 1);
    return sum + p * q;
  }, 0);
}

export function computeDiscountAmount(subtotal, discount) {
  if (!discount || subtotal <= 0) return 0;
  const v = normalizeMoney(discount.value);
  if (v <= 0) return 0;
  if (discount.discountType === 'percent') {
    return Math.min(subtotal, Math.round((subtotal * v) / 100 * 100) / 100);
  }
  return Math.min(subtotal, v);
}

export function computeBillingTotals({
  lineItems = [],
  discount = { discountType: 'fixed', value: 0 },
  taxTreatment = 'exclusive',
  taxVatAmount = 0,
  additionalFees = 0,
  downpayment = 0,
}) {
  const subtotal = normalizeMoney(computeLineSubtotal(lineItems));
  const discountTotal = normalizeMoney(computeDiscountAmount(subtotal, discount));
  const taxableBase = Math.max(0, normalizeMoney(subtotal - discountTotal));
  const tax = normalizeMoney(taxVatAmount);
  const fees = normalizeMoney(additionalFees);
  const grandTotal = Math.max(0, normalizeMoney(taxableBase + (taxTreatment === 'inclusive' ? 0 : tax) + fees));
  const dp = normalizeMoney(downpayment);
  const balanceDue = Math.max(0, normalizeMoney(grandTotal - Math.min(dp, grandTotal)));

  return {
    subtotal,
    discountTotal,
    taxVatTotal: tax,
    additionalFeesTotal: fees,
    grandTotal,
    balanceDue,
  };
}

export function validateBillingInput(body) {
  const errors = [];
  if (!Array.isArray(body.lineItems)) errors.push('lineItems must be an array');
  return errors;
}

// Old bookings can have an agreed package quote but no priced order items.
// Keep that quote as one charge instead of assigning today's catalog prices to its components.
export function agreedBookingLines(order) {
  const items = order.items || [];
  const saved = items.map(item => ({
    serviceId: item.product?._id || item.product || null,
    name: item.name || order.serviceType || 'Booked service',
    unitPrice: normalizeMoney(item.price), quantity: item.quantity || 1,
  }));
  if (saved.some(line => line.unitPrice > 0)) return saved;
  const price = normalizeMoney(order.pricingSnapshot?.quotedPrice || order.subtotal ||
    order.serviceTotal || order.totalPrice || order.totalAmount);
  return price && order.serviceType ? [{ name: order.serviceType, unitPrice: price, quantity: 1 }] : saved;
}
