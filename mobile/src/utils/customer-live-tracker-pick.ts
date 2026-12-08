/**
 * Keep in sync with frontend/src/pages/CustomerDashboard.tsx
 * (CUSTOMER_TRACKER_* + pickCustomerLiveTrackerBooking + bookingShowsCustomerLiveTracker).
 *
 * Used so the Home hero shows the same “primary” in-shop job as the web customer live tracker,
 * not only the newest row in a loose active filter.
 */

import type { BookingRecord } from '@/services/api/types';

export function normTrackerStr(s: unknown): string {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
}

/** Bookings that may appear on the customer live tracker (dashboard + tracker tab). */
const CUSTOMER_TRACKER_STATUS_SET = new Set([
  'approved',
  'confirmed',
  'assigned',
  'received',
  'in_progress',
  'in-progress',
  'ready_for_payment',
  'completed',
  'paid',
]);

const CUSTOMER_TRACKER_FINAL_STATUS_SET = new Set(['released', 'cancelled', 'failed', 'rejected']);

/** Prefer fine-grained QC stage when ranking which booking to show. */
const CUSTOMER_TRACKER_STAGE_RANK: Record<string, number> = {
  confirmed: 0,
  received: 1,
  in_progress: 2,
  quality_check: 3,
  ready_pickup: 4,
  completed: 5,
  released: 6,
};

const CUSTOMER_TRACKER_STATUS_FALLBACK_RANK: Record<string, number> = {
  approved: 0,
  confirmed: 0,
  assigned: 0,
  received: 1,
  in_progress: 2,
  'in-progress': 2,
  ready_for_payment: 4,
  completed: 5,
  paid: 5,
  released: 6,
  done: 6,
};

export type CustomerTrackingState = 'live' | 'completed' | 'cancelled';

/**
 * Tracking lifecycle as resolved by the backend (`customerTrackingState`, defined once in
 * backend/constants/orderLifecycle.js: payment settled + receipt issued ⇒ completed).
 * Clients never derive "is it done" from status/payment fields themselves.
 */
export function bookingCustomerTrackingState(b: unknown): CustomerTrackingState {
  const row = b as Record<string, unknown> | null | undefined;
  const value = normTrackerStr(row?.customerTrackingState);
  if (value === 'completed' || value === 'cancelled') return value;
  // A tracking session the backend closed (`liveTracking`, written on payment settlement or
  // release) is over even if an older payload/socket patch still carries `live`.
  return bookingLiveTrackingClosed(row) ? 'completed' : 'live';
}

/**
 * Customer tracking session persisted by the backend (`order.liveTracking`). Closed when the
 * balance settles with a receipt or the vehicle is released; history and evidence are kept.
 */
export type CustomerLiveTrackingSession = {
  active?: boolean;
  customerVisible?: boolean;
  closedAt?: string | null;
  closedReason?: string | null;
};

/** True when the backend closed this booking's live tracking session for the customer. */
export function bookingLiveTrackingClosed(b: unknown): boolean {
  const session = (b as { liveTracking?: CustomerLiveTrackingSession } | null | undefined)?.liveTracking;
  return Boolean(session) && (session!.active === false || session!.customerVisible === false);
}

/** True when the backend reports the job finished (settled with receipt, or released). */
export function bookingTrackingIsCompleted(b: unknown): boolean {
  return bookingCustomerTrackingState(b) === 'completed';
}

/** True once the backend ends live tracking for this booking (completed or cancelled). */
export function bookingHasCompletedCustomerHandover(b: unknown): boolean {
  return bookingCustomerTrackingState(b) !== 'live';
}

const COMPLETION_SUMMARY_WINDOW_MS = 72 * 60 * 60 * 1000;

export function customerTrackingCompletionTime(booking: BookingRecord): string | null {
  return booking.customerTrackingCompletedAt || booking.liveTracking?.closedAt || null;
}

/** Select the latest completion before looking up its dismissal. Older jobs stay in history. */
export function pickCustomerRecentCompletedBooking(
  bookings: BookingRecord[],
  now = Date.now(),
): BookingRecord | undefined {
  const time = (booking: BookingRecord) => Date.parse(customerTrackingCompletionTime(booking) || '') || 0;
  const latest = bookings.filter(bookingTrackingIsCompleted).sort((a, b) => time(b) - time(a))[0];
  return latest && time(latest) > now - COMPLETION_SUMMARY_WINDOW_MS ? latest : undefined;
}

/**
 * Explicit name for the same rule, for call sites that read better as a terminal check.
 * Any surface that decides "is there an active tracker" must go through this, including
 * fallback paths that would otherwise select a booking by `status` alone.
 */
export function bookingIsTerminalForLiveTracker(b: unknown): boolean {
  return bookingHasCompletedCustomerHandover(b);
}

/** True when this booking should surface the technician/QC live tracker. */
export function bookingShowsCustomerLiveTracker(b: unknown): boolean {
  const row = b as Record<string, unknown> | null | undefined;
  if (!row) return false;
  const status = normTrackerStr(row.status);
  if (bookingHasCompletedCustomerHandover(row)) return false;
  if (CUSTOMER_TRACKER_FINAL_STATUS_SET.has(status)) return false;
  return CUSTOMER_TRACKER_STATUS_SET.has(status);
}

/**
 * Authoritative customer-facing Ready for Pickup decision shared by Home and Tracker.
 * A present workflow stage wins; evidence existence never advances lifecycle state.
 */
export function bookingIsReadyForPickup(
  booking: BookingRecord | null | undefined
): boolean {
  if (!booking) return false;
  const status = normTrackerStr(booking.status);
  const stage = normTrackerStr(booking.serviceTrackingStage);
  const customerStatus = normTrackerStr(booking.customerStatus);
  if (stage) return ['ready_pickup', 'completed', 'released'].includes(stage);
  return (
    ['ready_for_payment', 'completed', 'paid', 'released', 'done'].includes(status) ||
    customerStatus === 'ready'
  );
}

/**
 * Canonical rank of a booking's current tracker position. Fine-grained `serviceTrackingStage`
 * wins when present; `status` is a fallback for bookings QC hasn't advanced via the fine stage yet.
 * Keep in sync with frontend/src/lib/customer-live-tracker-pick.ts.
 */
export function trackerStageRankOf(input: {
  serviceTrackingStage?: unknown;
  status?: unknown;
} | null | undefined): number {
  const ts = normTrackerStr(input?.serviceTrackingStage);
  if (ts && CUSTOMER_TRACKER_STAGE_RANK[ts] !== undefined) {
    return CUSTOMER_TRACKER_STAGE_RANK[ts];
  }
  return CUSTOMER_TRACKER_STATUS_FALLBACK_RANK[normTrackerStr(input?.status)] ?? -1;
}

/**
 * True when applying `incoming` on top of `current` does not regress the customer-visible
 * tracker stage. Realtime events (sockets, out-of-order HTTP responses) can arrive after a
 * newer stage was already applied — this guard makes stage progression monotonic so a stale
 * `arrived` event can never downgrade a tracker that already reached `service_in_progress` (or later).
 * Keep in sync with frontend/src/lib/customer-live-tracker-pick.ts.
 */
export function isForwardTrackerStageTransition(
  current: { serviceTrackingStage?: unknown; status?: unknown; customerTrackingState?: unknown } | null | undefined,
  incoming: { serviceTrackingStage?: unknown; status?: unknown; customerTrackingState?: unknown }
): boolean {
  if (!current) return true;
  // Tracking the backend already ended never reopens from a stale event or slow GET.
  if (
    bookingHasCompletedCustomerHandover(current) &&
    incoming.customerTrackingState !== undefined &&
    !bookingHasCompletedCustomerHandover(incoming)
  ) {
    return false;
  }
  const touchesStage = incoming.serviceTrackingStage !== undefined || incoming.status !== undefined;
  if (!touchesStage) return true;
  const currentRank = trackerStageRankOf(current);
  const incomingRank = trackerStageRankOf({
    serviceTrackingStage:
      incoming.serviceTrackingStage !== undefined ? incoming.serviceTrackingStage : current.serviceTrackingStage,
    status: incoming.status !== undefined ? incoming.status : current.status,
  });
  return incomingRank >= currentRank;
}

/**
 * Pick the booking furthest along the live pipeline. `bookings` is usually newest-first;
 * a plain `active[0]` often returns a newer `approved` row instead of the older in-shop job.
 */
export function pickCustomerLiveTrackerBooking(
  bookings: BookingRecord[] | null | undefined
): BookingRecord | undefined {
  if (!bookings?.length) return undefined;
  const candidates = bookings.filter((b) => bookingShowsCustomerLiveTracker(b));
  if (!candidates.length) return undefined;
  const rankOf = (b: BookingRecord) => {
    const ts = normTrackerStr(b?.serviceTrackingStage);
    if (ts && CUSTOMER_TRACKER_STAGE_RANK[ts] !== undefined) {
      return CUSTOMER_TRACKER_STAGE_RANK[ts] + 0.001;
    }
    return CUSTOMER_TRACKER_STATUS_FALLBACK_RANK[normTrackerStr(b?.status)] ?? 0;
  };
  const sorted = [...candidates].sort((a, b) => {
    const d = rankOf(b) - rankOf(a);
    if (d !== 0) return d;
    const tb = new Date(
      (b as any)?.serviceTrackingUpdatedAt || b?.updatedAt || b?.createdAt || 0
    ).getTime();
    const ta = new Date(
      (a as any)?.serviceTrackingUpdatedAt || a?.updatedAt || a?.createdAt || 0
    ).getTime();
    return tb - ta;
  });
  return sorted[0];
}
