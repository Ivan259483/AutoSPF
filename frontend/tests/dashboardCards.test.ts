import test from 'node:test';
import assert from 'node:assert/strict';
import { currentServiceStatus, dashboardClock, dashboardVisibility, mergeCard, type DashboardSnapshot } from '../src/lib/dashboard-cards.ts';
import type { Booking } from '../src/types/index.ts';

const now = Date.UTC(2026, 11, 21, 2);
const day = 86_400_000;
const stamp = new Date(now).toISOString();
const snapshot: DashboardSnapshot = {
  serverTime: stamp,
  rejection: { id: 'a', event: new Date(now - day * 3).toISOString(), firstViewedAt: null, hidden: false },
  completion: { id: 'b', event: stamp, firstViewedAt: null, hidden: false },
};

test('fetching an unseen rejection never starts its clock, unlike completion', () => {
  const later = dashboardVisibility(snapshot, now + 20 * day);
  assert.equal(later.rejection, snapshot.rejection);
  assert.equal(later.completion, null);
  assert.equal(later.deadline, Infinity);
});

test('independent server deadlines and nearest wakeup, including the exact 24-hour boundary', () => {
  const viewed = now + 30_000;
  const data = { ...snapshot, rejection: { ...snapshot.rejection, firstViewedAt: new Date(viewed).toISOString() } };
  const before = dashboardVisibility(data, now + day - 60_000);
  assert.ok(before.rejection && before.completion);
  assert.equal(before.deadline, now + day);
  const middle = dashboardVisibility(data, now + day);
  assert.ok(middle.rejection && !middle.completion);
  assert.equal(middle.deadline, viewed + day);
  assert.deepEqual(dashboardVisibility(data, viewed + day), { rejection: null, completion: null, deadline: Infinity });
});

test('missing, invalid and future completion times never fall back to the browser clock', () => {
  for (const event of ['', 'invalid', new Date(now + day).toISOString()]) {
    assert.equal(dashboardVisibility({ ...snapshot, completion: { ...snapshot.completion, event } }, now).completion, null);
  }
  assert.equal(dashboardVisibility(null, now).rejection, null);
});

test('a delayed server response cannot restore either card after its deadline', () => {
  const data = { ...snapshot, rejection: { ...snapshot.rejection, firstViewedAt: stamp } };
  const anchor = dashboardClock(null, new Date(now + day - 5000).toISOString(), 100);
  const late = dashboardClock(anchor, new Date(now + day - 3000).toISOString(), 6200);
  const clock = Date.parse(late.serverTime) + 6200 - late.received;
  assert.deepEqual(dashboardVisibility(data, clock), { rejection: null, completion: null, deadline: Infinity });
  const fresh = new Date(now + day + 8000).toISOString();
  assert.deepEqual(dashboardClock(late, fresh, 6300), { serverTime: fresh, received: 6300 });
});

test('stale read cannot reset a first view or dismissal, new events have independent metadata', () => {
  const dismissed = { ...snapshot.rejection, firstViewedAt: stamp, hidden: true };
  assert.deepEqual(mergeCard(dismissed, snapshot.rejection), dismissed);
  const newer = { ...snapshot.rejection, event: stamp };
  assert.deepEqual(mergeCard(dismissed, newer), newer);
  assert.equal(mergeCard(dismissed, null), null);
  assert.equal(dashboardVisibility({ ...snapshot, rejection: dismissed }, now).rejection, null);
});

test('closed, cancelled and rejected jobs cannot become current based on their service name', () => {
  for (const status of ['released', 'cancelled', 'rejected', 'completed']) {
    const row = { status, serviceName: 'Ceramic', customerTrackingState: status === 'completed' ? 'completed' : 'cancelled' } as Booking;
    assert.equal(currentServiceStatus(row, false), '');
  }
  assert.equal(currentServiceStatus(undefined, true), 'Pending confirmation');
});

test('active tracker stage and outstanding pickup or payment take priority', () => {
  for (const [status, serviceTrackingStage, paymentStatus, expected] of [
    ['confirmed', 'confirmed', 'unpaid', 'Appointment Confirmed'],
    ['assigned', 'confirmed', 'unpaid', 'Assigned — Waiting'],
    ['received', 'received', 'unpaid', 'Vehicle Arrived'],
    ['in_progress', 'in_progress', 'paid', 'Service In Progress'],
    ['in_progress', 'quality_check', 'paid', 'Quality Check'],
    ['completed', 'ready_pickup', 'partially_paid', 'Ready for pickup · Balance due'],
    ['ready_for_payment', null, 'unpaid', 'Ready for pickup · Balance due'],
    ['completed', 'ready_pickup', 'paid', 'Ready for Pickup'],
  ]) {
    const row = { status, serviceTrackingStage, paymentStatus, serviceName: 'Test', customerTrackingState: 'live' } as Booking;
    assert.equal(currentServiceStatus(row, true), expected);
  }
});
