/**
 * Customer-facing booking lifecycle helpers.
 * Keeps Home "active" count / hero aligned with Tracker default row selection.
 */

import type { BookingRecord } from '@/services/api/types';
import {
  bookingIsTerminalForLiveTracker,
  bookingShowsCustomerLiveTracker,
  pickCustomerLiveTrackerBooking,
} from './customer-live-tracker-pick';

const TERMINAL_DONE = new Set(['completed', 'released', 'cancelled', 'failed', 'paid']);

/** Bookings that still require customer or shop action on Home. */
export function isBookingCountedAsActiveOnHome(status: string | null | undefined): boolean {
  const s = String(status ?? '')
    .toLowerCase()
    .trim();
  if (!s) return false;
  return !TERMINAL_DONE.has(s);
}

/** Keep pending and rejected reservations available when they still need customer action. */
export function bookingShowsDefaultTracker(booking: BookingRecord): boolean {
  return !bookingIsTerminalForLiveTracker(booking)
    && (bookingShowsCustomerLiveTracker(booking) || isBookingCountedAsActiveOnHome(booking.status));
}

/** Prefer an in-shop job, then an upcoming booking or one that needs customer action. */
export function pickCustomerCurrentBooking(bookings: BookingRecord[]): BookingRecord | undefined {
  return pickCustomerLiveTrackerBooking(bookings) ?? bookings
    .filter(bookingShowsDefaultTracker)
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())[0];
}
