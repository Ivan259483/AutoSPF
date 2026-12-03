import { issuedStaffDisplayName, presentIssuedReceipt } from './receiptDisplay.utils.js';
import Payment from '../models/payment.model.js';
import User from '../models/user.model.js';
import { COMPANY_BRANDING } from '../constants/companyBranding.js';
import { getPaymentEffectiveAt, getVerifiedAmount } from '../services/financialLedger.service.js';
import { receiptSummaryRows } from './issuedReceipt.utils.js';
import { hydrateReceiptSnapshot } from './receiptSnapshot.utils.js';
import { resolvePlainVehiclePlate } from './vehiclePlate.utils.js';
import { resolveCustomerReceiptCoverage, resolveReceiptReservationFee, resolveReceiptPriorPayments } from './customerReceiptDetails.utils.js';

export async function legacyServiceReceipt(invoice, payment, order, customer, reviewer, staff) {
  const invoiceCreator = !invoice.signatures?.salesName && invoice.createdBy
    ? await User.findById(invoice.createdBy).select("name").lean()
    : null;

  const snapshot = hydrateReceiptSnapshot(invoice.snapshot, {
    ...order,
    customer,
  });
  const computed = snapshot.computed || {};
  const vehicle = snapshot.vehicle || {};
  const number = (value) =>
    Number.isFinite(Number(value)) ? Number(value) : 0;
  const orderPayments = await Payment.find({
    order: payment.order,
    customer: payment.customer,
  })
    .select(
      "transactionType status amount amountVerified amountPaid effectiveAt reviewedAt createdAt relatedPayment",
    )
    .lean();
  const priorPayments = resolveReceiptPriorPayments(snapshot, payment, orderPayments);
  const reservationFee = resolveReceiptReservationFee(
    { ...snapshot, downpayment: priorPayments },
    payment,
    orderPayments,
  );
  const amountPaid = getVerifiedAmount(payment);
  const serviceTotal = computed.grandTotal ?? payment.grandTotal;
  const balanceDue = payment.balanceRemaining ?? (serviceTotal == null ? null :
    Math.max(0, Math.round((serviceTotal - priorPayments - amountPaid) * 100) / 100));
  const payload = {
      receiptKind: "official_service",
      receiptNumber: invoice.invoiceNumber,
      invoiceNumber: invoice.invoiceNumber,
      transactionNumber: payment.invoiceId,
      transactionType: payment.transactionType,
      bookingReference:
        snapshot.bookingReference || order.bookingReference || "",
      orderNumber: snapshot.orderNumber || order.orderNumber || "",
      issuedAt:
        snapshot.issuedAt ||
        invoice.createdAt ||
        getPaymentEffectiveAt(payment),
      staffName: issuedStaffDisplayName(
        snapshot.payment?.staff?.name, invoice.signatures?.salesName, reviewer?.name, staff?.name, invoiceCreator?.name,
      ),
      paymentDate: getPaymentEffectiveAt(payment),
      paymentMethod: payment.method,
      paymentStatus: payment.status,
      splitPayments: payment.splitPayments || [],
      customer: {
        name:
          snapshot.customerName ||
          customer.name ||
          order.customerName ||
          "",
        email: snapshot.customerEmail || customer.email || "",
        phone: snapshot.customerPhone || "",
      },
      vehicle: {
        description: [vehicle.year, vehicle.make, vehicle.model]
          .filter(Boolean)
          .join(" "),
        plate: resolvePlainVehiclePlate(vehicle.plate || ""),
        color: vehicle.color || "",
        classification: vehicle.type || "",
      },
      servicePackage: snapshot.lineItems
        .map((line) => line.name)
        .filter(Boolean)
        .join(", "),
      coverage: resolveCustomerReceiptCoverage(
        snapshot,
        order.pricingSnapshot,
      ),
      company: {
        name: COMPANY_BRANDING.brandName,
        address: COMPANY_BRANDING.address,
        phone: COMPANY_BRANDING.phone,
        email: COMPANY_BRANDING.email,
      },
      lineItems: snapshot.lineItems.map((line) => ({
        name: line.name,
        quantity: number(line.quantity ?? 1),
        unitPrice: number(line.unitPrice),
        amount: number(
          line.lineTotal ?? line.unitPrice * (line.quantity ?? 1),
        ),
      })),
      subtotal: computed.subtotal ?? payment.subtotal,
      discount: number(computed.discountTotal),
      tax: computed.taxVatTotal ?? payment.taxVatAmount,
      taxTreatment: snapshot.taxTreatment,
      additionalFees: number(computed.additionalFeesTotal),
      serviceTotal,
      priorPayments,
      reservationFee,
      cashReceived: payment.cashReceived ?? snapshot.payment?.cashReceived,
      changeGiven: payment.changeGiven ?? snapshot.payment?.changeGiven,
      paymentReference: payment.paymentReference ?? snapshot.payment?.paymentReference,
      discountDetails: snapshot.discount || payment.discount,
      totalPaid: amountPaid,
      totalReceived: Math.round((priorPayments + amountPaid) * 100) / 100,
      outstandingBeforePayment: serviceTotal == null ? null : Math.max(0, Math.round((serviceTotal - priorPayments) * 100) / 100),
      balanceDue,
  };
  payload.notes = [payload.discountDetails?.reason && `Discount reason: ${payload.discountDetails.reason}`,
    payload.paymentReference && `GCash reference: ${payload.paymentReference}`].filter(Boolean).join(" · ");
  payload.summaryRows = receiptSummaryRows(payload);
  return payload;
}

// Both directions of the invoice/payment link are supported after an interrupted checkout.
// Never substitute another payment just because it belongs to the same order.
export async function readIssuedInvoiceSnapshot(invoice, order) {
  if (!invoice?.snapshot) return null;
  if (invoice.snapshot.settlement) return { ...invoice.snapshot, settlement: presentIssuedReceipt(invoice.snapshot.settlement) };
  const payment = await Payment.findOne({
    order: invoice.order?._id || invoice.order,
    ...(invoice.payment ? { _id: invoice.payment?._id || invoice.payment } : { invoiceRecord: invoice._id }),
    transactionType: { $in: ['service_balance', 'full_service_payment'] },
    status: 'succeeded',
  }).select('receiptSnapshot customer order invoiceId transactionType method status amount amountVerified amountPaid effectiveAt createdAt reviewedAt balanceRemaining grandTotal subtotal discount taxVatAmount cashReceived changeGiven paymentReference splitPayments reviewedBy staffAssigned')
    .populate('reviewedBy staffAssigned', 'name').lean();
  if (payment?.receiptSnapshot) return { ...invoice.snapshot, settlement: presentIssuedReceipt(payment.receiptSnapshot) };
  if (invoice.snapshot.pendingSettlement && !payment) return null;
  const snapshot = hydrateReceiptSnapshot(invoice.snapshot, order);
  if (payment && snapshot.computed && snapshot.lineItems?.length) {
    snapshot.settlement = await legacyServiceReceipt(invoice, payment, order || {}, order?.customer || {}, payment.reviewedBy, payment.staffAssigned);
  }
  return snapshot;
}

export function invoiceFromIssuedReceipt(r) {
  return {
    invoiceNumber: r.invoiceNumber || r.receiptNumber, issuedAt: r.issuedAt, paidAt: r.paymentDate,
    orderNumber: r.orderNumber, bookingReference: r.bookingReference,
    customerName: r.customer.name, customerPhone: r.customer.phone, customerEmail: r.customer.email,
    vehicle: { description: r.vehicle.description, plate: r.vehicle.plate, color: r.vehicle.color, type: r.vehicle.classification },
    lineItems: r.lineItems.map(line => ({ ...line, lineTotal: line.amount })),
    discount: r.discountDetails, taxTreatment: r.taxTreatment, downpayment: r.priorPayments,
    computed: {
      subtotal: r.subtotal, discountTotal: r.discount, taxVatTotal: r.tax, additionalFeesTotal: r.additionalFees,
      grandTotal: r.serviceTotal, balanceDue: r.outstandingBeforePayment,
    },
    paymentStatus: r.paymentStatus, settlement: presentIssuedReceipt(r),
  };
}
