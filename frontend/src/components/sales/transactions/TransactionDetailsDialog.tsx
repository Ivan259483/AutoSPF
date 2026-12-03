import { useIssuedPaymentDocument } from '@/components/sales/billing/PaymentDocument';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { formatBookingStatusLabel, formatPeso, formatTransactionStatusLabel, formatTransactionTypeLabel, getPaymentMethodLabel, SALES_TIME_ZONE, type Transaction } from '@/lib/salesData';
import { normalizeToCanonical } from '@/lib/roles';

interface Props {
  transaction: Transaction;
  onClose: () => void;
  onViewReceipt: () => void;
  onViewInvoice: (number: string) => void;
}

function Detail({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return <div className="flex justify-between gap-4 py-1.5 text-sm">
    <dt className="text-slate-600">{label}</dt>
    <dd className="max-w-[64%] break-words text-right font-medium text-slate-900">{value}</dd>
  </div>;
}

export function TransactionDetailsDialog({ transaction, onClose, onViewReceipt, onViewInvoice }: Props) {
  const { document, loading } = useIssuedPaymentDocument(
    transaction.status === 'completed' ? transaction.paymentId : undefined, transaction.receiptSnapshot,
  );
  const cashierName = document?.staffName?.trim();
  const cashier = cashierName && !normalizeToCanonical(cashierName) ? cashierName : 'Staff name unavailable';
  const originalCharges = document?.originalBookingTotal;
  const hasBookingTotal = document?.summaryRows?.some(row => row.label === 'Original booking total');
  const sameOriginalAndSubtotal = originalCharges != null && originalCharges === document?.subtotal;
  const invoiceNumber = document?.invoiceNumber;
  const receiptNumber = document?.receiptNumber;
  const discount = document?.discountDetails;
  const services = document?.lineItems ?? transaction.services.map(service => ({ name: service.name, quantity: service.qty }));
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-auto bg-white text-slate-900" aria-describedby={undefined}>
        <div className="pr-7">
          <DialogTitle>Transaction details</DialogTitle>
          <p className="mt-1 break-all font-mono text-xs text-blue-800">{transaction.id}</p>
        </div>
        <dl className="grid gap-x-6 sm:grid-cols-2">
          <Detail label="Customer" value={document?.customer.name || transaction.customerName} />
          <Detail label="Phone" value={document?.customer.phone || transaction.customerPhone} />
          <Detail label="Email" value={document?.customer.email || transaction.customerEmail} />
          <Detail label="Vehicle" value={[document?.vehicle.description || transaction.vehicleInfo, document?.vehicle.plate || transaction.vehiclePlate].filter(Boolean).join(' · ')} />
          <Detail label="Type" value={formatTransactionTypeLabel(transaction.transactionType)} />
          <Detail label="Booking reference" value={document?.bookingReference || transaction.bookingReference || transaction.bookingId} />
          <Detail label="Order" value={document?.orderNumber || transaction.orderNumber} />
          <Detail label="Booking status" value={formatBookingStatusLabel(transaction.bookingStatus)} />
          <Detail label="Payment status" value={formatTransactionStatusLabel(transaction.status, transaction.statusRaw)} />
          <Detail label="Method" value={getPaymentMethodLabel(transaction.paymentMethod)} />
          <Detail label="Cashier" value={cashier} />
          <Detail label="Date and time" value={transaction.dateTime && new Date(transaction.dateTime).toLocaleString('en-PH', { timeZone: SALES_TIME_ZONE })} />
          <Detail label="Note" value={transaction.notes} />
          <Detail label={receiptNumber === invoiceNumber ? 'Shared invoice reference' : 'Receipt number'} value={receiptNumber} />
          {invoiceNumber !== receiptNumber && <Detail label="Invoice number" value={invoiceNumber} />}
        </dl>
        {services.length > 0 && (
          <section>
            <h3 className="mb-1 text-sm font-semibold">Services</h3>
            <ul className="space-y-1 text-sm text-slate-700">
              {services.map((line, index) => <li key={index}>{line.name}{line.quantity > 1 ? ` × ${line.quantity}` : ''}</li>)}
            </ul>
          </section>
        )}
        <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="mb-1 text-sm font-semibold">Issued billing breakdown</h3>
          {document?.summaryRows ? (
            <dl>
              {originalCharges != null && !hasBookingTotal && !sameOriginalAndSubtotal &&
                <Detail label="Original booking total" value={formatPeso(originalCharges)} />}
              {document.summaryRows.map(row => (
                <Detail key={row.label} label={row.label === 'Subtotal' && sameOriginalAndSubtotal && !hasBookingTotal ? 'Original charges' : row.label} value={`${row.negative && row.value > 0 ? '−' : ''}${formatPeso(row.value)}`} />
              ))}
              <Detail label="Discount reason" value={discount?.reason} />
            </dl>
          ) : <p role="status" className="text-sm text-slate-600">{loading ? 'Loading issued billing details…' : 'An issued billing breakdown is unavailable for this transaction.'}</p>}
        </section>
        <div className="flex flex-wrap justify-end gap-2">
          {document && <Button type="button" variant="outline" className="border-slate-300 bg-white text-blue-900 hover:bg-blue-50 hover:text-blue-950 focus-visible:ring-blue-600" onClick={onViewReceipt}>View receipt</Button>}
          {invoiceNumber && <Button type="button" className="bg-blue-700 text-white hover:bg-blue-800 focus-visible:ring-blue-600" onClick={() => onViewInvoice(invoiceNumber)}>View invoice</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
