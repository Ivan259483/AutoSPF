import { PaymentService } from '@/lib/payment-service';
import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { officialReceiptFromCustomerPayment, type CustomerPaymentReceipt } from '@/lib/customer-payment-history';
import { receiptDocumentReferences } from '@/lib/receipt-presentation';
import { Button } from '@/components/ui/button';
import { buildDetailedReceiptHtml, downloadDetailedReceiptPdf, printDetailedReceipt } from '@/lib/receipt-document';

type Props = { snapshot: CustomerPaymentReceipt; invoice?: boolean };

export function useIssuedPaymentDocument(id?: string, snapshot?: CustomerPaymentReceipt) {
  const [result, setResult] = useState<{ id: string; document?: CustomerPaymentReceipt } | null>(null);
  useEffect(() => {
    if (!id || snapshot) return;
    const controller = new AbortController();
    PaymentService.getIssuedDocument(id, controller.signal)
      .then(document => {
        if (!controller.signal.aborted) setResult({ id, document });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ id });
      });
    return () => controller.abort();
  }, [id, snapshot]);
  return { document: snapshot || (id === result?.id ? result?.document : undefined),
    loading: Boolean(id && !snapshot && id !== result?.id) };
}

export function PaymentDocument({ snapshot, invoice }: Props) {
  const receipt = useMemo(() => ({
    ...officialReceiptFromCustomerPayment(snapshot), invoice,
  }), [snapshot, invoice]);
  const html = useMemo(() => buildDetailedReceiptHtml(receipt), [receipt]);
  const references = receiptDocumentReferences(receipt);
  return <div className="min-w-0">
    <iframe className="h-[65vh] w-full border-0" title={`${invoice ? 'Service invoice' : 'Payment receipt'} ${references.number}`} srcDoc={html} />
    <div className="flex flex-wrap justify-end gap-2 pt-3">
      <Button type="button" variant="outline" onClick={() => printDetailedReceipt(receipt)}>Print</Button>
      <Button type="button" onClick={() => void downloadDetailedReceiptPdf(receipt)}>Download PDF</Button>
    </div>
  </div>;
}

export function PaymentDocumentDialog({ snapshot, onClose, onNewTransaction }: Props & {
  onClose: () => void; onNewTransaction?: () => void;
}) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="max-w-4xl">
      <DialogTitle>Payment receipt</DialogTitle>
      <PaymentDocument snapshot={snapshot} />
      {onNewTransaction && <button type="button" onClick={onNewTransaction}>New transaction</button>}
    </DialogContent>
  </Dialog>;
}
