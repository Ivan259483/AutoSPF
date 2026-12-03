import React, { useEffect, useState, useMemo } from 'react';
import {
  Search, Filter, Download, Eye, Printer, ChevronUp, ChevronDown,
  ChevronsUpDown, Calendar, X, Receipt, RotateCcw, MoreHorizontal, FileText, Banknote, Smartphone,
} from 'lucide-react';
import {
  Transaction, TransactionStatus,
  TransactionPaymentFilter, DEFAULT_TRANSACTION_PAYMENT_FILTER,
  filterTransactions, transactionsToCsv,
  formatPeso, getPaymentMethodLabel, formatTransactionStatusLabel,
  formatTransactionTypeLabel, formatBookingStatusLabel, formatManilaDateKey, SALES_TIME_ZONE,
} from '@/lib/salesData';
import TransactionReceiptModal from './TransactionReceiptModal';
import { TransactionDetailsDialog } from './TransactionDetailsDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import InvoiceA4, { type InvoiceA4Snapshot } from '@/components/sales/billing/InvoiceA4';
import { fetchInvoiceSnapshot } from '@/lib/billing-service';
import { useAuth } from '@/contexts/AuthContext';
import { isPosManagerRole } from '@/lib/roles';
import { useSalesContext } from '@/contexts/SalesAnalyticsContext';
import { downloadDetailedReceiptPdf, printDetailedReceipt, receiptFromTransaction } from '@/lib/receipt-document';
import SalesStatCard from '@/components/sales/ui/SalesStatCard';
import { SALES_ACCENTS } from '@/components/sales/ui/salesTheme';
import api from '@/lib/api';
import { buildRefundRequest, getRefundValidationError } from '@/lib/salesAnalyticsContracts';
import type { SalesAnalyticsReport } from '@/types/salesAnalytics';
import './transactions-table.css';

type SortKey = keyof Transaction | '';
type SortDir = 'asc' | 'desc';

const STATUS_OPTIONS: { key: string; value: TransactionStatus | 'all'; label: string }[] = [
  { key: 'sf-all', value: 'all', label: 'All Status' },
  { key: 'sf-completed', value: 'completed', label: 'Paid' },
  { key: 'sf-pending', value: 'pending', label: 'Pending Verification' },
  { key: 'sf-processing', value: 'processing', label: 'Processing' },
  { key: 'sf-voided', value: 'voided', label: 'Voided' },
];

const PM_OPTIONS: { key: string; value: TransactionPaymentFilter; label: string }[] = [
  { key: 'pm-all', value: 'all', label: 'All Payment Methods' },
  { key: 'pm-cash', value: 'cash', label: 'Cash' },
  { key: 'pm-gcash', value: 'gcash', label: 'GCash' },
  { key: 'pm-card', value: 'card', label: 'Card' },
  { key: 'pm-maya', value: 'maya', label: 'Maya' },
  { key: 'pm-split', value: 'split', label: 'Split Tender' },
];

const PM_BADGE_COLORS: Record<string, string> = {
  cash:          'text-emerald-900 bg-gradient-to-b from-emerald-50/95 to-white shadow-[inset_0_1px_0_rgba(255,255,255,0.88),0_0_0_1px_rgba(167,243,208,0.75),0_1px_2px_rgba(5,95,70,0.05)]',
  card:          'text-indigo-900 bg-gradient-to-b from-indigo-50/95 to-white shadow-[inset_0_1px_0_rgba(255,255,255,0.88),0_0_0_1px_rgba(199,210,254,0.8),0_1px_2px_rgba(49,46,129,0.06)]',
  gcash:         'text-blue-800 bg-gradient-to-b from-blue-50/95 to-white shadow-[inset_0_1px_0_rgba(255,255,255,0.88),0_0_0_1px_rgba(191,219,254,0.85),0_1px_2px_rgba(37,99,235,0.07)]',
  maya:          'text-violet-900 bg-gradient-to-b from-violet-50/95 to-white shadow-[inset_0_1px_0_rgba(255,255,255,0.88),0_0_0_1px_rgba(221,214,254,0.8),0_1px_2px_rgba(76,29,149,0.05)]',
  bank_transfer: 'text-slate-800 bg-gradient-to-b from-slate-50 to-white shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_0_0_1px_rgba(226,232,240,0.95),0_1px_2px_rgba(15,23,42,0.04)]',
  unknown:       'text-slate-700 bg-gradient-to-b from-slate-100 to-white shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_0_0_1px_rgba(203,213,225,0.9),0_1px_2px_rgba(15,23,42,0.04)]',
  split:         'text-cyan-900 bg-cyan-50 shadow-[0_0_0_1px_rgba(165,243,252,0.8)]',
  other:         'text-slate-700 bg-slate-100 shadow-[0_0_0_1px_rgba(203,213,225,0.9)]',
};

const statusKey = (status: TransactionStatus, raw?: string) =>
  String(raw || status || '').trim().toLowerCase().replace(/[-\s]+/g, '_');

const STATUS_BADGES: Record<string, { dot: string; className: string }> = {
  succeeded: {
    dot: SALES_ACCENTS.green,
    className: 'bg-green-50 text-green-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(187,247,208,0.9),0_1px_2px_rgba(22,163,74,0.06)]',
  },
  approved: {
    dot: SALES_ACCENTS.green,
    className: 'bg-green-50 text-green-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(187,247,208,0.9),0_1px_2px_rgba(22,163,74,0.06)]',
  },
  confirmed: {
    dot: SALES_ACCENTS.green,
    className: 'bg-green-50 text-green-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(187,247,208,0.9),0_1px_2px_rgba(22,163,74,0.06)]',
  },
  completed: {
    dot: SALES_ACCENTS.green,
    className: 'bg-green-50 text-green-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(187,247,208,0.9),0_1px_2px_rgba(22,163,74,0.06)]',
  },
  paid: {
    dot: SALES_ACCENTS.green,
    className: 'bg-green-50 text-green-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(187,247,208,0.9),0_1px_2px_rgba(22,163,74,0.06)]',
  },
  rejected: {
    dot: SALES_ACCENTS.red,
    className: 'bg-red-50 text-red-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(254,202,202,0.9),0_1px_2px_rgba(220,38,38,0.06)]',
  },
  failed: {
    dot: SALES_ACCENTS.red,
    className: 'bg-red-50 text-red-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(254,202,202,0.9),0_1px_2px_rgba(220,38,38,0.06)]',
  },
  refunded: {
    dot: SALES_ACCENTS.slate,
    className: 'bg-slate-100 text-slate-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(203,213,225,0.9)]',
  },
  cancelled: {
    dot: SALES_ACCENTS.red,
    className: 'bg-red-50 text-red-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(254,202,202,0.9),0_1px_2px_rgba(220,38,38,0.06)]',
  },
  voided: {
    dot: SALES_ACCENTS.red,
    className: 'bg-red-50 text-red-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(254,202,202,0.9),0_1px_2px_rgba(220,38,38,0.06)]',
  },
  in_progress: {
    dot: SALES_ACCENTS.orange,
    className: 'bg-orange-50 text-orange-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(254,215,170,0.9),0_1px_2px_rgba(249,115,22,0.07)]',
  },
  processing: {
    dot: SALES_ACCENTS.orange,
    className: 'bg-orange-50 text-orange-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(254,215,170,0.9),0_1px_2px_rgba(249,115,22,0.07)]',
  },
  released: {
    dot: SALES_ACCENTS.blue,
    className: 'bg-blue-50 text-blue-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(191,219,254,0.9),0_1px_2px_rgba(37,99,235,0.07)]',
  },
  pending: {
    dot: SALES_ACCENTS.amber,
    className: 'bg-amber-50 text-amber-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(253,230,138,0.9),0_1px_2px_rgba(217,119,6,0.07)]',
  },
  pending_confirmation: {
    dot: SALES_ACCENTS.amber,
    className: 'bg-amber-50 text-amber-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_0_1px_rgba(253,230,138,0.9),0_1px_2px_rgba(217,119,6,0.07)]',
  },
};

const getStatusBadge = (txn: Transaction) => {
  const key = statusKey(txn.status, txn.statusRaw);
  return STATUS_BADGES[key] || {
    dot: SALES_ACCENTS.slate,
    className: 'bg-slate-50 text-slate-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_0_0_1px_rgba(226,232,240,0.95),0_1px_2px_rgba(15,23,42,0.04)]',
  };
};

const SORT_OPTIONS = [
  ['dateTime', 'Date and time'], ['id', 'Transaction ID'], ['customerName', 'Customer'],
  ['vehiclePlate', 'Vehicle'], ['transactionType', 'Transaction type'], ['total', 'Amount'],
  ['paymentMethod', 'Payment method'], ['status', 'Payment status'], ['bookingStatus', 'Booking status'], ['staffName', 'Staff'],
] as const;

const ITEMS_PER_PAGE_OPTIONS = [5, 10, 20, 50];

const defaultDateRange = () => {
  const today = formatManilaDateKey(new Date());
  return {
    from: `${today.slice(0, 8)}01`,
    to: today,
  };
};

export default function TransactionsTable() {
  const initialDateRange = useMemo(defaultDateRange, []);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TransactionStatus | 'all'>('all');
  const [pmFilter, setPmFilter] = useState<TransactionPaymentFilter>(DEFAULT_TRANSACTION_PAYMENT_FILTER);
  const [dateFrom, setDateFrom] = useState(initialDateRange.from);
  const [dateTo, setDateTo] = useState(initialDateRange.to);
  const [sortKey, setSortKey] = useState<SortKey>('dateTime');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [requestedPage, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [receiptTxn, setReceiptTxn] = useState<Transaction | null>(null);
  const [detailsTxn, setDetailsTxn] = useState<Transaction | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState<string | null>(null);
  const [invoiceResult, setInvoiceResult] = useState<{ number: string; snapshot: InvoiceA4Snapshot | null } | null>(null);
  const { user } = useAuth();
  const [refundTxn, setRefundTxn] = useState<Transaction | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [reportResult, setReportResult] = useState<{ from: string; to: string; report: SalesAnalyticsReport | null } | null>(null);

  const { transactions: TRANSACTIONS, isLoading, hasLedger, ledgerError, isLedgerRefreshing, refetch } = useSalesContext();

  useEffect(() => {
    if (!dateFrom || !dateTo) return;
    const controller = new AbortController();
    api.get('/sales-analytics/report', {
      params: { range: 'custom', from: dateFrom, to: dateTo, serviceMetric: 'orders' },
      signal: controller.signal,
      meta: { suppressCancelLog: true, suppressErrorToast: true },
    } as any).then((response) => {
      if (!controller.signal.aborted) {
        setReportResult({ from: dateFrom, to: dateTo, report: response.data?.success ? response.data.data : null });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setReportResult({ from: dateFrom, to: dateTo, report: null });
    });
    return () => controller.abort();
  }, [TRANSACTIONS, dateFrom, dateTo]);

  useEffect(() => {
    if (!invoiceNumber) return;
    let current = true;
    fetchInvoiceSnapshot(invoiceNumber)
      .then(snapshot => { if (current) setInvoiceResult({ number: invoiceNumber, snapshot }); })
      .catch(() => { if (current) setInvoiceResult({ number: invoiceNumber, snapshot: null }); });
    return () => { current = false; };
  }, [invoiceNumber]);

  const openInvoice = (number: string) => {
    setDetailsTxn(null);
    setInvoiceResult(null);
    setInvoiceNumber(number);
  };

  const openRefund = (transaction: Transaction) => {
    setRefundTxn(transaction);
    setRefundAmount(String(transaction.refundableBalance || transaction.amountVerified || ''));
    setRefundReason('');
    setRefundConfirmed(false);
  };

  const submitRefund = async () => {
    if (!refundTxn?.paymentId) return;
    const draft = {
      amount: Number(refundAmount),
      refundableBalance: Number(refundTxn.refundableBalance),
      reason: refundReason,
      confirmed: refundConfirmed,
    };
    if (getRefundValidationError(draft)) return;
    setRefundSubmitting(true);
    try {
      const idempotencyKey = typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `refund-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      await api.post(
        `/payments/${refundTxn.paymentId}/refunds`,
        buildRefundRequest(draft),
        { headers: { 'Idempotency-Key': idempotencyKey } },
      );
      await refetch();
      setRefundTxn(null);
    } finally {
      setRefundSubmitting(false);
    }
  };

  const dateRangeTransactions = useMemo(
    () => filterTransactions(TRANSACTIONS, { dateFrom, dateTo }),
    [TRANSACTIONS, dateFrom, dateTo]
  );
  const filtered = useMemo(() => {
    const data = filterTransactions(TRANSACTIONS, {
      search,
      status: statusFilter,
      paymentMethod: pmFilter,
      dateFrom,
      dateTo,
    });
    if (sortKey) {
      data.sort((a, b) => {
        const aVal = a[sortKey as keyof Transaction];
        const bVal = b[sortKey as keyof Transaction];
        if (typeof aVal === 'string' && typeof bVal === 'string') {
          return sortDir === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
        }
        if (typeof aVal === 'number' && typeof bVal === 'number') {
          return sortDir === 'asc' ? aVal - bVal : bVal - aVal;
        }
        return 0;
      });
    }
    return data;
  }, [TRANSACTIONS, search, statusFilter, pmFilter, dateFrom, dateTo, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const page = Math.min(requestedPage, totalPages);
  const paginated = filtered.slice((page - 1) * perPage, page * perPage);

  const handleSort = (key: SortKey) => {
    setPage(1);
    if (sortKey === key) setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  };

  const allPageSelected = paginated.length > 0 && paginated.every(transaction => selectedRows.has(transaction.id));
  const toggleRow = (id: string) => {
    setSelectedRows(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleAll = () => {
    setSelectedRows(current => {
      const next = new Set(current);
      paginated.forEach(transaction => {
        if (allPageSelected) next.delete(transaction.id);
        else next.add(transaction.id);
      });
      return next;
    });
  };

  const exportTransactionsCSV = (txns: Transaction[]) => {
    const csv = transactionsToCsv(txns);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transactions_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkExport = () => {
    const selected = TRANSACTIONS.filter(t => selectedRows.has(t.id));
    exportTransactionsCSV(selected);
    setSelectedRows(new Set());
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ChevronsUpDown size={12} className="text-slate-400 ml-1 inline-block" />;
    return sortDir === 'asc'
      ? <ChevronUp size={12} className="text-blue-700 ml-1 inline-block" />
      : <ChevronDown size={12} className="text-blue-700 ml-1 inline-block" />;
  };

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setPmFilter(DEFAULT_TRANSACTION_PAYMENT_FILTER);
    setDateFrom(initialDateRange.from);
    setDateTo(initialDateRange.to);
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    search
    || statusFilter !== 'all'
    || pmFilter !== DEFAULT_TRANSACTION_PAYMENT_FILTER
    || dateFrom !== initialDateRange.from
    || dateTo !== initialDateRange.to
  );

  const rangeMatches = reportResult?.from === dateFrom && reportResult.to === dateTo;
  const rangeReport = rangeMatches ? reportResult.report : null;
  const rangeLabel = rangeReport ? 'Selected dates' : rangeMatches ? 'Summary unavailable' : 'Loading date range…';
  const methodTotal = (method: string) => rangeReport?.paymentMethods.find(row => row.method === method)?.amount ?? 0;
  const invoiceSnapshot = invoiceResult?.number === invoiceNumber ? invoiceResult.snapshot : undefined;

  const sortHeader = (label: string, key: SortKey) => (
    <th scope="col" aria-sort={sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined} className="px-3 py-3">
      <button type="button" onClick={() => handleSort(key)} className="inline-flex items-center rounded font-semibold hover:text-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
        {label}<SortIcon col={key} />
      </button>
    </th>
  );

  return (
    <>
      {ledgerError && <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <span>{hasLedger ? 'Ledger refresh failed. Showing last loaded transactions.' : 'Ledger could not load.'}</span>
        <button type="button" onClick={() => void refetch()} disabled={isLedgerRefreshing} className="font-semibold underline disabled:opacity-50">Retry</button>
      </div>}
      {/* Summary Strip */}
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { key: 'net', title: 'Net Payments Received', value: rangeReport?.kpis.netCollectedRevenue,
            sub: rangeReport ? 'Selected dates · after refunds' : rangeLabel, accent: SALES_ACCENTS.blue, icon: <Receipt size={17} /> },
          { key: 'pending', title: 'Pending Payments', value: rangeReport?.secondary.pendingVerification,
            sub: rangeReport ? `${rangeReport.secondary.pendingVerificationCount} awaiting verification` : rangeLabel, accent: SALES_ACCENTS.orange, icon: <Calendar size={17} /> },
          { key: 'cash', title: 'Cash Collected', value: methodTotal('cash'), sub: rangeReport ? 'Selected dates · after refunds' : rangeLabel,
            accent: SALES_ACCENTS.green, icon: <Banknote size={17} /> },
          { key: 'gcash', title: 'GCash Collected', value: methodTotal('gcash'), sub: rangeReport ? 'Selected dates · after refunds' : rangeLabel,
            accent: SALES_ACCENTS.blue, icon: <Smartphone size={17} /> },
        ].map((s) => (
          <SalesStatCard
            key={s.key}
            title={s.title}
            metric={rangeReport && s.value != null ? formatPeso(s.value) : '—'}
            label={s.sub}
            accent={s.accent}
            icon={s.icon}
            className="stat-card-animate"
          />
        ))}
      </div>

      {/* Main table — large radius + soft rim + depth (smooth bordering) */}
      <div className="rounded-3xl border border-slate-200/45 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.85),0_12px_40px_-12px_rgba(15,23,42,0.1),0_4px_16px_-4px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/[0.03] overflow-hidden isolate">
        {/* Toolbar */}
        <div className="px-5 sm:px-6 py-3 flex flex-wrap items-center gap-2 border-b border-slate-100/90 bg-gradient-to-b from-slate-50/90 via-slate-50/40 to-white">
          {/* Search */}
          <div className="relative min-w-[min(100%,13rem)] flex-1 group">
            <Search
              size={16}
              strokeWidth={2.25}
              className="pointer-events-none absolute left-4 top-1/2 z-[1] -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-blue-500"
            />
            <input
              type="text"
              aria-label="Search transactions"
              placeholder="Search by ID, customer, plate, service…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="h-11 w-full rounded-full border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/90 pl-11 pr-4 text-sm font-medium text-slate-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(15,23,42,0.04),0_8px_28px_-10px_rgba(15,23,42,0.1)] outline-none transition-[border-color,box-shadow,color] placeholder:font-normal placeholder:text-slate-400 hover:border-slate-300/95 focus:border-blue-400/90 focus:shadow-[inset_0_1px_0_#fff,0_0_0_3px_rgba(59,130,246,0.16),0_10px_32px_-12px_rgba(37,99,235,0.14)]"
            />
          </div>

          {/* Status Filter */}
          <div className="relative">
            <select
              aria-label="Filter payment status"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as TransactionStatus | 'all'); setPage(1); }}
              className="input-base py-2 pr-8 text-sm appearance-none cursor-pointer min-w-36 rounded-xl border-slate-200/70 shadow-sm shadow-slate-200/20"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <Filter size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          </div>

          {/* Payment Method Filter */}
          <div className="relative">
            <select
              aria-label="Filter payment method"
              value={pmFilter}
              onChange={(e) => { setPmFilter(e.target.value as TransactionPaymentFilter); setPage(1); }}
              className="input-base py-2 pr-8 text-sm appearance-none cursor-pointer min-w-40 rounded-xl border-slate-200/70 shadow-sm shadow-slate-200/20"
            >
              {PM_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          </div>

          {/* Date Range */}
          <div className="flex max-w-full items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-slate-600">
            <Calendar size={14} className="shrink-0" />
            <input
              aria-label="Transactions from date"
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(event) => { setDateFrom(event.target.value); setPage(1); }}
              className="w-[104px] min-w-0 bg-transparent text-xs font-medium outline-none"
            />
            <span className="text-slate-400">–</span>
            <input
              aria-label="Transactions to date"
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(event) => { setDateTo(event.target.value); setPage(1); }}
              className="w-[104px] min-w-0 bg-transparent text-xs font-medium outline-none"
            />
          </div>

          {hasActiveFilters && (
            <button
              onClick={clearFilters}
              className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-red-500 transition-colors duration-150 px-2 py-2"
            >
              <X size={13} />
              Clear filters
            </button>
          )}

        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-100 px-4 py-2 text-xs">
          <p role="status" className="text-slate-600">
            {filtered.length} of {dateRangeTransactions.length} transactions in selected dates
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="transactions-sort" className="font-medium text-slate-600">Sort by</label>
            <select id="transactions-sort" value={sortKey}
              onChange={event => { setSortKey(event.target.value as SortKey); setPage(1); }}
              className="h-8 min-w-0 rounded-lg border border-slate-200 bg-white px-2 text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
              {SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button type="button" aria-label={sortDir === 'asc' ? 'Change to descending sort' : 'Change to ascending sort'}
              onClick={() => handleSort(sortKey)} className="grid size-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-blue-800 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
              {sortDir === 'asc' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            <button type="button" onClick={() => exportTransactionsCSV(filtered)}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-blue-900 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
              <Download size={14} /> Export CSV
            </button>
          </div>
        </div>

        {/* Bulk Action Bar */}
        {selectedRows.size > 0 && (
          <div className="px-5 sm:px-6 py-3 bg-gradient-to-r from-blue-50/95 via-blue-50/50 to-slate-50/40 border-b border-blue-100/50 flex items-center gap-3 animate-slide-up">
            <span className="text-sm font-semibold text-blue-700">
              {selectedRows.size} row{selectedRows.size !== 1 ? 's' : ''} selected
            </span>
            <button
              onClick={handleBulkExport}
              className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-900 bg-white/90 border border-blue-200/60 px-3 py-1.5 rounded-lg shadow-sm shadow-blue-900/[0.04] transition-colors duration-150"
            >
              <Download size={12} />
              Export Selected
            </button>
            <button
              onClick={() => setSelectedRows(new Set())}
              className="ml-auto text-xs text-slate-500 hover:text-slate-700"
            >
              Deselect all
            </button>
          </div>
        )}

        <div className="sales-transactions-scroll scrollbar-thin focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
          role="region" aria-label="Scrollable transaction table" tabIndex={0}>
          <table className="sales-transactions-table text-sm" aria-label="Sales transactions">
            <colgroup>
              <col style={{ width: '12.25rem' }} /><col style={{ width: '19%' }} /><col />
              <col style={{ width: '7.8rem' }} /><col style={{ width: '8.25rem' }} />
              <col style={{ width: '8.25rem' }} /><col style={{ width: '5.25rem' }} />
            </colgroup>
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-700">
              <tr>
                <th scope="col" className="transaction-id-cell px-3 py-3"
                  aria-sort={sortKey === 'id' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  <div className="flex items-center gap-2.5">
                    <input type="checkbox" aria-label="Select all transactions on this page" checked={allPageSelected}
                      disabled={paginated.length === 0} onChange={toggleAll} className="size-4 shrink-0 accent-blue-700" />
                    <button type="button" onClick={() => handleSort('id')} className="rounded font-semibold hover:text-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                      Transaction ID<SortIcon col="id" />
                    </button>
                  </div>
                </th>
                {sortHeader('Customer & vehicle', 'customerName')}
                {sortHeader('Service & booking', 'transactionType')}
                {sortHeader('Amount', 'total')}
                {sortHeader('Payment', 'paymentMethod')}
                {sortHeader('Date & time', 'dateTime')}
                <th scope="col" className="transaction-actions-cell px-2 py-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="w-8 h-8 rounded-full border-2 border-slate-200 border-t-blue-600 animate-spin mx-auto" />
                      <p className="text-sm font-semibold text-slate-700">Loading transactions...</p>
                    </div>
                  </td>
                </tr>
              ) : !hasLedger && ledgerError ? (
                <tr><td colSpan={7} className="px-6 py-16 text-center text-sm text-slate-500">Transactions are unavailable. Retry loading the ledger.</td></tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center">
                        <Receipt size={22} className="text-slate-400" />
                      </div>
                      <p className="text-sm font-semibold text-slate-700">No transactions found</p>
                      <p className="text-xs text-slate-500">
                        {hasActiveFilters
                          ? 'Try adjusting your search or filter criteria.'
                          : 'Transactions will appear here once payments are processed in POS.'}
                      </p>
                      {hasActiveFilters && (
                        <button onClick={clearFilters} className="btn-secondary text-xs py-1.5 px-3">
                          Clear all filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paginated.map(txn => {
                  const statusBadge = getStatusBadge(txn);
                  const discount = txn.receiptSnapshot?.discountDetails;
                  const invoiceReference = txn.receiptSnapshot?.invoiceNumber;
                  const idPrefix = txn.id.slice(0, -7);
                  const idSuffix = txn.id.slice(-7);
                  const booking = txn.receiptSnapshot?.bookingReference || txn.bookingReference || txn.bookingId;
                  const canRefund = isPosManagerRole(user?.role) && txn.transactionType !== 'refund' &&
                    txn.statusRaw === 'succeeded' && Number(txn.refundableBalance) > 0;
                  return (
                    <tr key={txn.id} data-selected={selectedRows.has(txn.id)}>
                      <th scope="row" className="transaction-id-cell px-3 py-3 text-left font-normal">
                        <div className="flex items-center gap-2.5">
                          <input type="checkbox" aria-label={`Select ${txn.id}`} checked={selectedRows.has(txn.id)}
                            onChange={() => toggleRow(txn.id)} className="size-4 shrink-0 accent-blue-700" />
                          <div className="min-w-0 flex-1">
                            <button type="button" title={txn.id} aria-label={`View transaction details for ${txn.id}`}
                              onClick={() => setDetailsTxn(txn)}
                              className="flex max-w-full rounded-md bg-blue-50 px-2 py-1.5 text-left font-mono text-[11px] font-semibold text-blue-900 hover:bg-blue-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                              <span className="min-w-0 truncate">{idPrefix}</span><span className="shrink-0">{idSuffix}</span>
                            </button>
                            {booking && <p className="mt-1 truncate text-[11px] text-slate-600" title={`Booking ${booking}`}>{booking}</p>}
                          </div>
                        </div>
                      </th>
                      <td className="px-3 py-3">
                        <p className="break-words text-xs font-semibold text-slate-900">{txn.customerName}</p>
                        {txn.customerPhone && <p className="mt-0.5 text-[11px] text-slate-600">{txn.customerPhone}</p>}
                        <p className="mt-1 break-words text-[11px] text-slate-600">
                          <span className="font-mono font-semibold text-slate-800">{txn.vehiclePlate}</span>{txn.vehicleInfo && ` · ${txn.vehicleInfo}`}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <p className="break-words text-xs font-semibold text-slate-800">{txn.services[0]?.name || '—'}</p>
                        {txn.services.length > 1 && <button type="button" onClick={() => setDetailsTxn(txn)}
                          className="mt-1 rounded text-[11px] font-medium text-blue-800 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                          +{txn.services.length - 1} more {txn.services.length === 2 ? 'service' : 'services'}
                        </button>}
                        <p className="mt-1 text-[11px] text-slate-600">{formatTransactionTypeLabel(txn.transactionType)}</p>
                        {txn.bookingStatus && <p className="text-[11px] text-slate-600">{formatBookingStatusLabel(txn.bookingStatus)}</p>}
                      </td>
                      <td className="px-3 py-3">
                        <p className={`whitespace-nowrap font-bold tabular-nums ${txn.transactionType === 'refund' ? 'text-rose-700' :
                          txn.status === 'pending' ? 'text-amber-800' : 'text-emerald-700'}`}>
                          {txn.transactionType === 'refund'
                            ? formatPeso(txn.signedAmount || -Math.abs(txn.amountVerified || txn.total))
                            : txn.status === 'pending' ? formatPeso(txn.amountSubmitted || txn.total)
                              : formatPeso(txn.amountVerified || txn.signedAmount || txn.total)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          {txn.transactionType === 'refund' ? 'Refund posted' : txn.status === 'pending' ? 'Submitted' : 'Verified'}
                        </p>
                        {txn.discount > 0 && <p className="mt-1 text-[11px] font-medium text-slate-700">
                          {discount?.discountType === 'percent' ? `${discount.value}% discount` : discount?.discountType === 'fixed' ? 'Fixed discount' : 'Discount'}
                          <span className="block tabular-nums">−{formatPeso(txn.discount)}</span>
                        </p>}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`pm-badge inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${PM_BADGE_COLORS[txn.paymentMethod]}`}>
                          {getPaymentMethodLabel(txn.paymentMethod)}
                        </span>
                        <div className={`mt-1.5 flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}>
                          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: statusBadge.dot }} />
                          {formatTransactionStatusLabel(txn.status, txn.statusRaw)}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-xs text-slate-800">{txn.dateTime && new Date(txn.dateTime).toLocaleDateString('en-PH', { timeZone: SALES_TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric' })}</p>
                        <p className="mt-0.5 text-[11px] text-slate-600">{txn.dateTime && new Date(txn.dateTime).toLocaleTimeString('en-PH', { timeZone: SALES_TIME_ZONE, hour: '2-digit', minute: '2-digit' })}</p>
                        <p className="mt-1 break-words text-[11px] text-slate-600">{txn.receiptSnapshot?.staffName || txn.staffName}</p>
                      </td>
                      <td className="transaction-actions-cell px-2 py-3 text-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button type="button" aria-label={`Actions for ${txn.id}`}
                              className="inline-flex size-10 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">
                              <MoreHorizontal size={21} aria-hidden="true" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-48 border-slate-200 bg-white text-slate-900 shadow-xl [&_[role=menuitem]]:min-h-9 [&_[role=menuitem]]:gap-2 [&_[role=menuitem]]:focus:bg-blue-50 [&_[role=menuitem]]:focus:text-slate-900">
                            <DropdownMenuItem onSelect={() => setDetailsTxn(txn)}><Eye size={16} /> View transaction details</DropdownMenuItem>
                            {txn.transactionType !== 'refund' && <>
                              <DropdownMenuItem onSelect={() => setReceiptTxn(txn)}><Receipt size={16} /> View receipt</DropdownMenuItem>
                              {invoiceReference && (
                                <DropdownMenuItem onSelect={() => openInvoice(invoiceReference)}><FileText size={16} /> View invoice</DropdownMenuItem>
                              )}
                              {txn.status === 'completed' && (
                                <>
                                  <DropdownMenuItem onSelect={() => txn.receiptSnapshot ? printDetailedReceipt(receiptFromTransaction(txn)) : setReceiptTxn(txn)}><Printer size={16} /> Print receipt</DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => txn.receiptSnapshot ? void downloadDetailedReceiptPdf(receiptFromTransaction(txn)) : setReceiptTxn(txn)}><Download size={16} /> Download PDF</DropdownMenuItem>
                                </>
                              )}
                            </>}
                            {canRefund && <>
                              <DropdownMenuSeparator className="bg-slate-200" />
                              <DropdownMenuItem onSelect={() => openRefund(txn)} className="text-rose-800"><RotateCcw size={16} /> Create refund</DropdownMenuItem>
                            </>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* ── Pagination Footer ── */}
        <div className="px-5 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100/90 bg-gradient-to-b from-slate-50/50 to-slate-50/20 min-h-[52px]">
          {/* Left: rows-per-page + count */}
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
            <span className="whitespace-nowrap">Rows per page:</span>
            <select
              aria-label="Rows per page"
              value={perPage}
              onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }}
              className="w-16 py-1.5 px-2 text-xs rounded-lg border border-slate-200/90 bg-white text-slate-700 outline-none cursor-pointer transition-[border-color,box-shadow] focus:border-blue-300 focus:ring-2 focus:ring-blue-500/15"
            >
              {ITEMS_PER_PAGE_OPTIONS.map((n) => (
                <option key={`ipp-${n}`} value={n}>{n}</option>
              ))}
            </select>
            <span className="whitespace-nowrap text-slate-400">
              {filtered.length === 0
                ? '0'
                : `${(page - 1) * perPage + 1}–${Math.min(page * perPage, filtered.length)}`
              }{' '}of {filtered.length} transactions
            </span>
          </div>

          {/* Right: page nav */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              aria-label="First page"
              onClick={() => setPage(1)}
              disabled={page === 1}
              className="px-2 py-1.5 text-xs rounded-lg border border-slate-200/80 bg-white hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all duration-150 text-slate-500 shadow-sm"
            >«</button>

            <button
              onClick={() => setPage(page - 1)}
              disabled={page === 1}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200/80 bg-white hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all duration-150 text-slate-600 shadow-sm"
            >‹ Prev</button>

            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === totalPages || Math.abs(p - page) <= 1)
              .reduce<(number | '...') []>((acc, p, idx, arr) => {
                if (idx > 0 && typeof arr[idx - 1] === 'number' && (p as number) - (arr[idx - 1] as number) > 1) {
                  acc.push('...');
                }
                acc.push(p);
                return acc;
              }, [])
              .map((p, idx) =>
                p === '...' ? (
                  <span key={`ellipsis-${idx}`} className="px-2 py-1.5 text-xs text-slate-400">…</span>
                ) : (
                  <button
                    key={`page-${p}`}
                    onClick={() => setPage(p as number)}
                    className={`px-3 py-1.5 text-xs rounded-lg transition-all duration-150 border shadow-sm ${
                      page === p
                        ? 'bg-blue-700 text-white font-semibold border-blue-700'
                        : 'border-slate-200/80 bg-white hover:bg-slate-50 text-slate-600'
                    }`}
                  >{p}</button>
                )
              )}

            <button
              onClick={() => setPage(page + 1)}
              disabled={page === totalPages}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200/80 bg-white hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all duration-150 text-slate-600 shadow-sm"
            >Next ›</button>

            <button
              aria-label="Last page"
              onClick={() => setPage(totalPages)}
              disabled={page === totalPages}
              className="px-2 py-1.5 text-xs rounded-lg border border-slate-200/80 bg-white hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all duration-150 text-slate-500 shadow-sm"
            >»</button>
          </div>
        </div>
      </div>

      {refundTxn && (
        <Dialog open onOpenChange={open => { if (!open && !refundSubmitting) setRefundTxn(null); }}>
          <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-md gap-0 overflow-y-auto bg-white text-slate-900" aria-describedby={undefined}>
            <DialogTitle className="pr-6">Post a refund</DialogTitle>
            <p className="mt-1 text-sm text-slate-600">The refund posts as a separate ledger entry.</p>

            <div className="mt-5 rounded-2xl bg-slate-50 p-4 text-sm">
              <div className="flex justify-between gap-3"><span className="text-slate-500">Payment</span><span className="font-mono font-semibold text-slate-800">{refundTxn.id}</span></div>
              <div className="mt-2 flex justify-between gap-3"><span className="text-slate-500">Refundable balance</span><span className="font-bold text-slate-900">{formatPeso(refundTxn.refundableBalance || 0)}</span></div>
            </div>

            <label className="mt-5 block text-xs font-semibold text-slate-600">
              Refund amount
              <input
                type="number"
                min="0.01"
                step="0.01"
                max={refundTxn.refundableBalance}
                value={refundAmount}
                onChange={(event) => setRefundAmount(event.target.value)}
                className="input-base mt-2 w-full rounded-xl py-2.5"
              />
            </label>
            <label className="mt-4 block text-xs font-semibold text-slate-600">
              Required reason
              <textarea
                value={refundReason}
                onChange={(event) => setRefundReason(event.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Why is this refund being issued?"
                className="input-base mt-2 w-full resize-none rounded-xl py-2.5"
              />
            </label>
            <label className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <input type="checkbox" checked={refundConfirmed} onChange={(event) => setRefundConfirmed(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-amber-300" />
              <span>I confirm the customer refund has been authorized and the amount is correct.</span>
            </label>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={refundSubmitting} onClick={() => setRefundTxn(null)} className="btn-secondary rounded-xl px-4 py-2.5">Cancel</button>
              <button
                type="button"
                disabled={refundSubmitting || Boolean(getRefundValidationError({
                  amount: Number(refundAmount),
                  refundableBalance: Number(refundTxn.refundableBalance),
                  reason: refundReason,
                  confirmed: refundConfirmed,
                }))}
                onClick={submitRefund}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                <RotateCcw size={15} className={refundSubmitting ? 'animate-spin' : ''} />
                {refundSubmitting ? 'Posting…' : Number(refundAmount) === Number(refundTxn.refundableBalance) ? 'Post full refund' : 'Post partial refund'}
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {detailsTxn && <TransactionDetailsDialog transaction={detailsTxn} onClose={() => setDetailsTxn(null)}
        onViewReceipt={() => { setReceiptTxn(detailsTxn); setDetailsTxn(null); }} onViewInvoice={openInvoice} />}
      {invoiceNumber && (
        <Dialog open onOpenChange={open => { if (!open) setInvoiceNumber(null); }}>
          <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-4xl overflow-auto" aria-describedby={undefined}>
            <DialogTitle className="pr-6">Service invoice</DialogTitle>
            {invoiceSnapshot ? <InvoiceA4 snapshot={invoiceSnapshot} /> : (
              <p role="status" className="text-sm">
                {invoiceResult?.number === invoiceNumber ? 'The issued invoice is unavailable.' : 'Loading invoice…'}
              </p>
            )}
          </DialogContent>
        </Dialog>
      )}
      {/* Receipt Modal */}
      {receiptTxn && (
        <TransactionReceiptModal
          txn={receiptTxn}
          onClose={() => setReceiptTxn(null)}
        />
      )}
    </>
  );
}
