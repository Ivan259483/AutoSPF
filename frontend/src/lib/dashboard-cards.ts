import type { Booking } from '../types/index.ts';
import { bookingShowsCustomerLiveTracker, normTrackerStr } from './customer-live-tracker-pick.ts';
import { resolveCustomerTrackerStage } from './customer-tracker-stage.ts';

export type CardKind = 'rejection' | 'completion';
export type CardEvent = { id: string; event: string; firstViewedAt: string | null; hidden: boolean };
export type DashboardSnapshot = Record<CardKind, CardEvent | null> & { serverTime: string };
export type RebookingSource = Pick<CardEvent, 'id' | 'event'>;

// A list or mutation response can spend its last seconds in transit while a
// deadline fires. Keep the existing clock anchor if the reply would rewind it.
export function dashboardClock(previous: { serverTime: string; received: number } | null,
  serverTime: string, received: number) {
  if (previous && Date.parse(serverTime) < Date.parse(previous.serverTime) + received - previous.received) {
    return { serverTime: previous.serverTime, received: previous.received };
  }
  return { serverTime, received };
}

export function sameEvent(a?: CardEvent | null, b?: CardEvent | null) {
  return Boolean(a && b && a.id === b.id && a.event === b.event);
}

// A slow list response must not undo a successful write for the same event.
export function mergeCard(previous: CardEvent | null, incoming: CardEvent | null) {
  if (!sameEvent(previous, incoming)) return incoming;
  return { ...incoming, hidden: previous.hidden || incoming.hidden,
    firstViewedAt: previous.firstViewedAt || incoming.firstViewedAt };
}

export function dashboardVisibility(snapshot: DashboardSnapshot | null, now: number) {
  let deadline = Infinity;
  function visible(kind: CardKind) {
    const card = snapshot?.[kind];
    if (!card || card.hidden || !Number.isFinite(now)) return null;
    if (kind === 'rejection' && !card.firstViewedAt) return card;
    const started = Date.parse(kind === 'completion' ? card.event : card.firstViewedAt);
    if (!Number.isFinite(started) || started > now + 60_000) return null;
    const expires = started + 86_400_000;
    if (now >= expires) return null;
    deadline = Math.min(deadline, expires);
    return card;
  }
  return { rejection: visible('rejection'), completion: visible('completion'), deadline };
}

export function currentServiceStatus(active: Booking | undefined, pending: boolean) {
  if (!bookingShowsCustomerLiveTracker(active)) return pending ? 'Pending confirmation' : '';
  const stage = resolveCustomerTrackerStage(active);
  const status = normTrackerStr(active.status);
  if (stage.stage === 'confirmed' && status === 'assigned') return 'Assigned — Waiting';
  if (stage.stage === 'ready_pickup' && status !== 'paid' && active.paymentStatus !== 'paid'
    && (status === 'ready_for_payment' || active.paymentStatus === 'unpaid' || active.paymentStatus === 'partially_paid')) {
    return 'Ready for pickup · Balance due';
  }
  return stage.label;
}
