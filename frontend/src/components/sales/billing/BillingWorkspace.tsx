import { Loader2, Save, Trash2 } from 'lucide-react';
import type { BillingDiscount } from '@/lib/billing-service';
import { formatPeso } from '@/lib/salesData';
import { normalizeMoney, type BillingComputed } from '@/lib/billingTotals';

export type BillingCharges = {
  discount: BillingDiscount;
  taxTreatment: 'exclusive' | 'inclusive';
  taxVatAmount: number;
  additionalFees: number;
  downpayment: number;
};

function statusBadge(status: string) {
  const map: Record<string, { bg: string; text: string; label: string }> = {
    pending: { bg: 'bg-slate-100', text: 'text-slate-700', label: 'Draft' },
    updated: { bg: 'bg-amber-50', text: 'text-amber-800', label: 'Updated' },
    checked_out: { bg: 'bg-emerald-50', text: 'text-emerald-800', label: 'Checked out' },
  };
  const s = map[status] || map.pending;
  return (
    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${s.bg} ${s.text}`}>{s.label}</span>
  );
}

export default function BillingWorkspace({
  charges,
  computed,
  lines,
  status,
  disabled,
  saving,
  onChargesChange,
  onSave,
  onRemoveLine,
}: {
  charges: BillingCharges;
  computed: BillingComputed;
  lines: { id: string; name: string; price: number; quantity: number; orderLinked?: boolean }[];
  status: string;
  disabled: boolean;
  saving: boolean;
  onChargesChange: (charges: BillingCharges) => void;
  onSave: () => void;
  onRemoveLine: (id: string) => void;
}) {
  const { discount, taxTreatment, taxVatAmount, additionalFees, downpayment } = charges;

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
    >
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-sm font-semibold text-slate-900">Billing workspace</h3>
          {statusBadge(status)}
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onSave}
          className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-900 text-white disabled:opacity-40"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          {saving ? 'Saving…' : 'Save charges'}
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        <div className="rounded-lg border border-slate-100 overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 font-semibold">
              <tr>
                <th className="text-left px-3 py-2">Service</th>
                <th className="text-right px-3 py-2">Qty</th>
                <th className="text-right px-3 py-2">Unit</th>
                <th className="text-right px-3 py-2">Line</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                    No lines yet — add services from the catalog.
                  </td>
                </tr>
              ) : (
                lines.map((li) => (
                  <tr key={li.id} className="border-t border-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-800">{li.name}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{li.quantity}</td>
                    <td className="px-3 py-2 text-right">{formatPeso(li.price)}</td>
                    <td className="px-3 py-2 text-right font-semibold">
                      {formatPeso(li.price * (li.quantity || 1))}
                    </td>
                    <td className="px-1 py-1">
                      <button
                        type="button"
                        disabled={disabled || li.orderLinked}
                        onClick={() => onRemoveLine(li.id)}
                        className="p-1.5 rounded-md text-red-500 hover:bg-red-50 disabled:opacity-30"
                        aria-label="Remove line"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block text-[11px] font-semibold text-slate-600">
            <select aria-label="Tax treatment" disabled={disabled} value={taxTreatment}
              onChange={e => onChargesChange({ ...charges, taxTreatment: e.target.value === 'inclusive' ? 'inclusive' : 'exclusive' })}>
              <option value="exclusive">Tax added to prices</option>
              <option value="inclusive">Tax included in prices</option>
            </select>
            VAT / tax amount
            <input
              type="text"
              inputMode="decimal"
              disabled={disabled}
              placeholder="0"
              className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
              value={taxVatAmount || ''}
              onChange={e => onChargesChange({ ...charges, taxVatAmount: normalizeMoney(e.target.value) })}
            />
          </label>
          <label className="block text-[11px] font-semibold text-slate-600">
            Additional fees
            <input
              type="text"
              inputMode="decimal"
              disabled={disabled}
              placeholder="0"
              className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
              value={additionalFees || ''}
              onChange={e => onChargesChange({ ...charges, additionalFees: normalizeMoney(e.target.value) })}
            />
          </label>
          <label className="block text-[11px] font-semibold text-slate-600">
            Verified ledger credit
            <input
              type="text"
              disabled
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm text-slate-600"
              value={formatPeso(downpayment)}
              title="Calculated from verified payments and posted refunds"
            />
          </label>
          <div className="block text-[11px] font-semibold text-slate-600">
            Discount
            <div className="mt-1 flex gap-2">
              <select
                disabled={disabled}
                className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm shrink-0"
                value={discount.discountType}
                onChange={e => onChargesChange({ ...charges, discount: { ...discount, discountType: e.target.value === 'percent' ? 'percent' : 'fixed' } })}
              >
                <option value="fixed">Fixed ₱</option>
                <option value="percent">Percent %</option>
              </select>
              <input
                type="text"
                inputMode="decimal"
                disabled={disabled}
                placeholder="0"
                className="flex-1 min-w-0 rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                value={discount.value || ''}
                onChange={e => onChargesChange({ ...charges, discount: { ...discount, value: normalizeMoney(e.target.value) } })}
              />
            </div>
            <input
              type="text"
              disabled={disabled}
              placeholder="Reason (optional)"
              className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
              value={discount.reason || ''}
              onChange={e => onChargesChange({ ...charges, discount: { ...discount, reason: e.target.value } })}
            />
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-1.5 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-600">Subtotal</span>
            <span className="font-semibold">{formatPeso(computed.subtotal ?? 0)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">Discount</span>
            <span className="font-semibold">−{formatPeso(computed.discountTotal ?? 0)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">VAT / tax</span>
            <span className="font-semibold">{formatPeso(computed.taxVatTotal ?? 0)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">Fees</span>
            <span className="font-semibold">{formatPeso(computed.additionalFeesTotal ?? 0)}</span>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-200">
            <span className="font-bold text-slate-800">Grand total</span>
            <span className="font-bold text-blue-700">{formatPeso(computed.grandTotal ?? 0)}</span>
          </div>
          <div className="flex justify-between text-amber-800 font-semibold">
            <span>Balance due (this payment)</span>
            <span>{formatPeso(computed.balanceDue ?? 0)}</span>
          </div>
        </div>

      </div>
    </div>
  );
}
