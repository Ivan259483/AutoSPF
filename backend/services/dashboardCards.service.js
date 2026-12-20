import Order from '../models/order.model.js';
import { resolveCustomerTrackingState } from '../constants/orderLifecycle.js';
import { runTrackedSystemMutation } from '../middleware/systemLifecycle.middleware.js';
import { getIO } from '../utils/socket.utils.js';

const DAY = 86_400_000;
const activeStatuses = new Set(['approved', 'confirmed', 'assigned', 'received', 'in_progress', 'ready_for_payment', 'completed', 'paid']);
const date = value => value instanceof Date && Number.isFinite(value.getTime()) ? value : null;

// The general tracking DTO can fall back to serviceTrackingUpdatedAt or an advance
// payment. Neither is proof of a final handover. A QC timestamp may predate settlement.
export function completionTime(order) {
  if (resolveCustomerTrackingState(order) !== 'completed') return null;
  const closed = date(order.liveTracking?.closedAt);
  if (closed) return closed;
  const completed = date(order.completedAt);
  const paid = date(order.paidAt);
  if (completed) return paid > completed ? paid : completed;
  // A verified final payment after ready-for-payment is also a closure,
  // unlike a full prepayment before the job began.
  const ready = date(order.readyForPaymentAt);
  return ready && paid && paid >= ready && order.paymentStatus === 'paid' && order.invoiceId ? paid : null;
}

function eventFor(order, kind) {
  if (kind === 'rejection') {
    if (order.status !== 'rejected') return null;
    return date(order.rejectedAt)?.toISOString() || 'legacy';
  }
  return completionTime(order)?.toISOString() || null;
}

function descriptor(order, kind) {
  const event = eventFor(order, kind);
  if (!event) return null;
  const metadata = order.dashboardVisibility?.[kind];
  const state = metadata?.event === event ? metadata : {};
  return {
    id: String(order._id),
    event,
    firstViewedAt: state.firstViewedAt || null,
    hidden: Boolean(state.dismissedAt || state.resolvedBy || state.supersededAt),
  };
}

export function notifyDashboard(customer) {
  // Only invalidate the authenticated owner's list. No transaction data on the wire.
  try {
    getIO().to(`user:${customer}`).emit('orderUpdated', { dashboardCards: true });
  } catch {
    // Socket service is optional. Focus/reconnect also reloads the authoritative list.
  }
}

// Use the order identity and the lifecycle snapshot as a compare-and-set guard.
// The native update pipeline never invokes save hooks, updatedAt or version bumps.
async function mark(order, kind, field, value = '$$NOW', session = null) {
  const key = `dashboardVisibility.${kind}`;
  const event = eventFor(order, kind);
  const guard = kind === 'rejection' ? { rejectedAt: order.rejectedAt ?? null } : {
    'liveTracking.closedAt': order.liveTracking?.closedAt ?? null,
    'liveTracking.active': order.liveTracking?.active ?? null,
    'liveTracking.customerVisible': order.liveTracking?.customerVisible ?? null,
    serviceTrackingStage: order.serviceTrackingStage ?? null,
    completedAt: order.completedAt ?? null,
    paidAt: order.paidAt ?? null,
    readyForPaymentAt: order.readyForPaymentAt ?? null,
    paymentStatus: order.paymentStatus ?? null,
    invoiceId: order.invoiceId ?? null,
  };
  const result = await Order.collection.updateOne({
    _id: order._id, customer: order.customer, archived: { $ne: true }, status: order.status, ...guard,
    $or: [{ [`${key}.event`]: { $ne: event } }, { [`${key}.${field}`]: null }],
  }, [{ $set: {
    [key]: { $mergeObjects: [
      { $cond: [{ $eq: [`$${key}.event`, event] }, `$${key}`, { event }] },
      { [field]: value },
    ] },
  } }], { session });
  return Boolean(result.modifiedCount);
}

const fields = 'customer status rejectedAt createdAt completedAt paidAt readyForPaymentAt paymentStatus invoiceId serviceTrackingStage liveTracking +dashboardVisibility';
const owned = (id, customer) => Order.findOne({ _id: id, customer, archived: { $ne: true } }).select(fields).lean();
const validId = id => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);

// Called inside the existing booking/reservation transaction, after BOTH saves.
// A stale or foreign link cannot resolve another event or prevent a valid booking.
export async function resolveReplacement(source, replacement, session) {
  if (!validId(source?.id) || typeof source.event !== 'string') return;
  const original = await owned(source.id, replacement.customer).session(session || null);
  if (!original || eventFor(original, 'rejection') !== source.event) return;
  await mark(original, 'rejection', 'resolvedBy', replacement._id, session);
}

export async function changeDashboardCard(req, res, next) {
  try {
    const { id } = req.params;
    const { kind, action, event } = req.body || {};
    if (!validId(id) || !['rejection', 'completion'].includes(kind)
      || !(action === 'dismiss' || (kind === 'rejection' && action === 'view'))
      || typeof event !== 'string' || event.length > 32) {
      return res.status(400).json({ success: false, message: 'Invalid dashboard card request.' });
    }
    const customer = req.user.id;
    const order = await owned(id, customer);
    if (!order) return res.status(404).json({ success: false, message: 'Booking not found.' });
    const stale = () => res.status(409).json({ success: false, message: 'This booking has changed.' });
    const card = descriptor(order, kind);
    if (!card || card.event !== event) return stale();
    if (!card.hidden && (action === 'dismiss' || !card.firstViewedAt)) {
      const changed = await mark(order, kind, action === 'view' ? 'firstViewedAt' : 'dismissedAt');
      if (changed) notifyDashboard(customer);
    }
    const current = await owned(id, customer);
    if (!current || eventFor(current, kind) !== event) return stale();
    const saved = descriptor(current, kind);
    if (!saved.hidden && (action === 'dismiss' || !saved.firstViewedAt)) return stale();
    return res.json({ success: true, card: saved, serverTime: new Date() });
  } catch (error) {
    return next(error);
  }
}

// Keep the history page bounded. Only when another page exists, look up
// lifecycle fields for older bookings that could still own a dashboard slot.
export async function dashboardCards(orders, overflowCustomer) {
  const cutoff = new Date(Date.now() - DAY);
  const older = overflowCustomer ? await Order.find({
    customer: overflowCustomer, archived: { $ne: true },
    _id: { $nin: orders.map(row => row._id) },
    $or: [
      { status: { $in: ['rejected', 'pending_confirmation', ...activeStatuses] } },
      { 'liveTracking.closedAt': { $gte: cutoff } },
      { completedAt: { $gte: cutoff } }, { paidAt: { $gte: cutoff } }, { approvedAt: { $gte: cutoff } },
    ],
  }).select(fields + ' approvedAt').lean() : [];

  // Select winners before applying visibility. Never fill a dismissed slot with older history.
  const rows = [...orders, ...older];
  const live = rows.filter(row => activeStatuses.has(row.status) && resolveCustomerTrackingState(row) === 'live');
  let rejected, completed;
  for (const row of rows) {
    if ((row.status === 'rejected' || date(row.rejectedAt)) && (!rejected ||
      (date(row.rejectedAt) || row.createdAt) > (date(rejected.rejectedAt) || rejected.createdAt))) rejected = row;
    const time = completionTime(row);
    if (time && time.getTime() <= Date.now() && (!completed || time > completionTime(completed))) completed = row;
  }
  const rejection = rejected ? descriptor(rejected, 'rejection') : null;
  const completion = completed ? descriptor(completed, 'completion') : null;
  // Latch supersession once, even if the next live service is later cancelled.
  if (completion && !completion.hidden && completionTime(completed) > cutoff &&
    (live.length || rows.some(row => row !== completed && date(row.approvedAt) > completionTime(completed)))) {
    await runTrackedSystemMutation(() => mark(completed, 'completion', 'supersededAt'));
    completion.hidden = true;
  }
  const pending = rows.find(row => row.status === 'pending_confirmation');
  const extraIds = [...new Set([rejected, completed, pending, ...live])]
    .filter(row => row && !orders.includes(row)).map(row => row._id);
  return { rejection, completion, extraIds };
}
