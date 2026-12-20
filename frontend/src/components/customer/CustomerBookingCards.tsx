import { useEffect, useId, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { ArrowUpRight, Check, ChevronDown, CircleCheck, Copy, ReceiptText, RotateCw, TriangleAlert, X } from 'lucide-react';
import type { Booking } from '@/types';
import { useRejectionView } from '../../hooks/useDashboardCards';
import styles from './CustomerBookingCards.module.css';

type CardBooking = Booking & { packageName?: string };
type HistoryActions = {
  onViewReceipt: () => void;
  onPaymentHistory: () => void;
  onServiceHistory: () => void;
};

function referenceOf(booking?: CardBooking | null) {
  return booking?.bookingReference?.trim() || booking?.orderNumber?.trim();
}

function shortReference(value: string, other?: string) {
  let length = 6;
  if (other && value !== other) {
    while (length < Math.min(value.length, other.length) && value.slice(-length) === other.slice(-length)) {
      length++;
    }
  }
  return value.length <= length ? value : `…${value.slice(-length)}`;
}

function RecordTime({ value }: { value?: string | null }) {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return <>Time unavailable</>;
  return (
    <time className="tabular-nums" dateTime={date.toISOString()}>
      {date.toLocaleDateString('en-US', { dateStyle: 'medium' })} · {date.toLocaleTimeString('en-US', { timeStyle: 'short' })}
    </time>
  );
}

function Identifier({ label, value }: { label: string; value?: string }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 2200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('Copied');
    } catch {
      setFeedback('Copy failed');
    }
  }

  return (
    <div className="py-3">
      <dt className="text-xs leading-5 text-[var(--muted)]">{label}</dt>
      <dd className="mt-1 flex items-start justify-between gap-2 text-[13px] leading-6">
        <span className="min-w-0 font-mono select-all">{value || 'Unavailable'}</span>
        {value && (
          <div className="relative -my-1.5 shrink-0">
            <button type="button" aria-label={`Copy ${label.toLowerCase()}`} onClick={copy}
              className={`${styles.quiet} grid w-9 place-items-center`}>
              {feedback === 'Copied' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            </button>
            <span role="status" className={`pointer-events-none absolute right-0 bottom-full rounded-md bg-slate-900 px-2 py-1 text-xs whitespace-nowrap text-white shadow-sm motion-safe:transition-opacity ${feedback ? 'opacity-100' : 'opacity-0'}`}>
              {feedback}
            </span>
          </div>
        )}
      </dd>
    </div>
  );
}

type CardControls = {
  onDismiss: () => void;
  dismissing: boolean;
};

type BookingCardProps = CardControls & {
  onViewed?: () => Promise<boolean>;
  booking: CardBooking;
  otherReference?: string;
  rejected?: boolean;
  status: ReactNode;
  action: ReactNode;
  children: ReactNode;
};

function BookingCard({ booking, otherReference, rejected, status, action, children, onViewed, onDismiss, dismissing }: BookingCardProps) {
  const present = useIsPresent();
  const [element, setElement] = useState<HTMLElement | null>(null);
  useRejectionView(element, present ? onViewed : undefined);
  const id = useId();
  const reducedMotion = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const title = rejected ? 'Booking not confirmed' : 'Service completed';
  const reference = referenceOf(booking);
  const vehicle = [booking.vehicleYear, booking.vehicleMake, booking.vehicleModel].filter(Boolean).join(' ')
    || booking.vehicleInfo;
  const service = booking.serviceName || booking.serviceType || booking.packageName;
  const description = [vehicle, service, booking.status === 'released' && 'Vehicle released'].filter(Boolean).join(' · ');
  const toggle = expanded ? 'Hide details' : 'Details';
  const Icon = rejected ? TriangleAlert : CircleCheck;

  return (
    <motion.section
      ref={rejected ? setElement : undefined}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, height: 0, overflow: 'hidden' }}
      aria-labelledby={`${id}-title`}
      data-testid={rejected ? 'customer-rejected-booking-card' : 'customer-service-complete-card'}
      initial={reducedMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
      className={`${styles.card} ${rejected ? '' : styles.completed}`}
    >
      <div className={styles.summary}>
        <header className="col-span-full flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h2 id={`${id}-title`} className="flex min-w-0 items-center gap-2.5 text-[15px] leading-5 font-semibold tracking-tight">
            <span className={`grid size-[29px] shrink-0 place-items-center rounded-[9px] ${rejected ? 'bg-[#fff0ea] text-[#c63620]' : 'bg-emerald-400/10 text-[#92f2d0]'}`}>
              <Icon size={17} aria-hidden="true" />
            </span>
            {title}
          </h2>
          <div className="ml-auto -my-2 -mr-2 flex min-w-0 items-center gap-1 text-[var(--muted)]">
            {reference && (
              <span className="min-w-0 font-mono text-xs">
                <span className="sr-only">Booking reference </span>{shortReference(reference, otherReference)}
              </span>
            )}
            <button type="button" disabled={dismissing || !present} onClick={onDismiss}
              title="Dismiss from dashboard" aria-label={`Dismiss ${title} from dashboard`}
              className={`${styles.quiet} grid w-9 shrink-0 place-items-center disabled:opacity-60`}>
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="min-w-0 text-[13px] leading-5 text-[var(--muted)]">
          {description && <p className="mb-1 text-sm leading-5 font-medium text-[var(--record-text)]">{description}</p>}
          {status}
        </div>
        <div className={styles.actions}>
          <button type="button" aria-expanded={expanded} aria-controls={`${id}-details`}
            aria-label={`${toggle} for ${title}`} onClick={() => setExpanded(open => !open)}
            className={`${styles.quiet} -ml-1.5 inline-flex items-center gap-1.5 px-1.5 font-medium text-[var(--muted)]`}>
            {toggle}
            <ChevronDown aria-hidden="true" size={15} className={`motion-safe:transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
          {action}
        </div>
      </div>
      <div id={`${id}-details`} hidden={!expanded} className="mx-4 border-t border-[var(--rule)] pb-1">
        {expanded && children}
      </div>
    </motion.section>
  );
}

const primary = 'inline-flex items-center justify-center gap-1.5 px-3 font-semibold text-[#15284a] shadow-sm';
const historyAction = `${styles.quiet} inline-flex items-center gap-1.5 font-medium`;

export function CustomerRejectedBookingCard({ booking, otherReference, onBookAgain, ...controls }: CardControls & {
  onViewed?: () => Promise<boolean>;
  booking: CardBooking;
  otherReference?: string;
  onBookAgain: () => void;
}) {
  const reason = booking.rejectionReason?.trim();
  const reference = referenceOf(booking);
  return (
    <BookingCard
      key={booking.id || booking._id || reference}
      rejected
      {...controls}
      booking={booking}
      otherReference={otherReference}
      status={
        <p className="leading-[22px]">
          {reason ? <>Reason: <span className="font-medium text-[#ad3422]">{reason}{!/[.!?…]$/.test(reason) && '.'}</span></>
            : 'No reason was provided for this booking.'}
        </p>
      }
      action={
        <button type="button" onClick={onBookAgain} className={`${primary} border border-slate-300 bg-white hover:bg-slate-50`}>
          <RotateCw size={16} aria-hidden="true" /> Book again
        </button>
      }
    >
      <dl className="divide-y divide-[var(--rule)]">
        {reference && <Identifier label="Booking reference" value={reference} />}
        {booking.rejectedAt && (
          <div className="py-3">
            <dt className="text-xs text-[var(--muted)]">Rejected on</dt>
            <dd className="mt-1 text-[13px]"><RecordTime value={booking.rejectedAt} /></dd>
          </div>
        )}
      </dl>
      {!reference && !booking.rejectedAt && <p className="py-3 text-[13px] text-slate-600">No additional details available.</p>}
    </BookingCard>
  );
}

const paymentLabels = {
  paid: 'Payment confirmed',
  partially_paid: 'Partially paid',
  unpaid: 'Unpaid',
  failed: 'Payment failed',
  refunded: 'Payment refunded',
  pending: 'Payment pending',
};

type CustomerServiceCompleteCardProps = HistoryActions & CardControls & {
  booking: CardBooking;
  otherReference?: string;
};

export function CustomerServiceCompleteCard({
  booking, otherReference, onViewReceipt, onPaymentHistory, onServiceHistory, ...controls
}: CustomerServiceCompleteCardProps) {
  const reference = referenceOf(booking);
  const receipt = booking.customerReceiptInvoiceId?.trim();
  const invoice = receipt || booking.invoiceId?.trim() || booking.invoiceRecord?.invoiceNumber?.trim();
  // Only settled orders get a customer receipt ID. Release alone does not imply payment.
  const payment = booking.paymentStatus || (receipt ? 'paid' : undefined);
  const badge = payment === 'paid' ? 'bg-emerald-400/10 text-[#98f5d4]'
    : payment === 'failed' ? 'bg-rose-400/10 text-rose-200' : 'bg-white/10 text-slate-100';

  return (
    <BookingCard
      key={booking.id || booking._id || reference}
      {...controls}
      booking={booking}
      otherReference={otherReference}
      status={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <RecordTime value={booking.customerTrackingCompletedAt} />
          <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs leading-[18px] font-medium ${badge}`}>
            <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {(payment && paymentLabels[payment]) || 'Payment status unavailable'}
          </span>
        </div>
      }
      action={
        <button type="button" onClick={onViewReceipt} className={`${primary} bg-white hover:bg-blue-50`}>
          <ReceiptText size={16} aria-hidden="true" /> View receipt
        </button>
      }
    >
      <dl className="divide-y divide-[var(--rule)]">
        <Identifier key={invoice} label="Invoice number" value={invoice} />
        {reference && <Identifier label="Booking reference" value={reference} />}
      </dl>
      <div className="flex flex-wrap justify-between gap-x-2 pb-1">
        <button type="button" className={historyAction} onClick={onPaymentHistory}>
          Payment history <ArrowUpRight size={15} aria-hidden="true" />
        </button>
        <button type="button" className={historyAction} onClick={onServiceHistory}>
          Service history <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      </div>
    </BookingCard>
  );
}

type CustomerBookingCardsProps = HistoryActions & {
  rejected?: CardBooking | null;
  completed?: CardBooking | null;
  rejectionEvent?: string;
  onBookAgain: () => void;
  onViewed?: () => Promise<boolean>;
  onDismissRejected: () => void;
  onDismissCompleted: () => void;
  dismissingRejected: boolean;
  dismissingCompleted: boolean;
};

export function CustomerBookingCards({
  rejected, completed, rejectionEvent, onViewed, onBookAgain, onDismissRejected, onDismissCompleted,
  dismissingRejected, dismissingCompleted, ...history
}: CustomerBookingCardsProps) {
  const reducedMotion = useReducedMotion();
  return (
    <AnimatePresence>
      {(rejected || completed) && (
        <motion.div key="records" className={`${styles.records} mb-0!`}
          exit={{ opacity: 0, height: 0, y: reducedMotion ? 0 : -4, overflow: 'hidden' }}
          transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}>
          <AnimatePresence>
            {rejected && (
              <CustomerRejectedBookingCard key={`rejected-${rejected.id}-${rejectionEvent}`}
                booking={rejected} otherReference={referenceOf(completed)} onBookAgain={onBookAgain}
                onViewed={onViewed} onDismiss={onDismissRejected} dismissing={dismissingRejected} />
            )}
            {completed && (
              <CustomerServiceCompleteCard key={`completed-${completed.id}-${completed.customerTrackingCompletedAt}`}
                booking={completed} otherReference={referenceOf(rejected)}
                onDismiss={onDismissCompleted} dismissing={dismissingCompleted} {...history} />
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
