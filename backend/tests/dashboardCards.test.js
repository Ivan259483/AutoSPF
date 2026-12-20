import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= 'dashboard_cards_test_only';
process.env.ENCRYPTION_KEY ||= '12345678901234567890123456789012';
process.env.EMAIL_PROVIDER = 'console';
const { config } = await import('../config/environment.js');
const { default: User } = await import('../models/user.model.js');
const { default: Payment } = await import('../models/payment.model.js');
const { default: Order } = await import('../models/order.model.js');
const { default: SystemState } = await import('../models/systemState.model.js');
const { default: routes } = await import('../routes/orders.routes.js');
const { persistBookingWithReservationPayment } = await import('../controllers/order.controller.js');
const { completionTime } = await import('../services/dashboardCards.service.js');

let mongo, server, base, owner, stranger;
let sequence = 0;
const token = user => jwt.sign({ id: String(user._id), email: user.email, role: user.role, otpVerified: true },
  config.jwtSecret, { expiresIn: '1h' });
const order = (extra = {}) => ({
  customer: owner._id, orderNumber: 'CARD-' + ++sequence, bookingReference: 'REF-' + sequence,
  serviceType: 'Service', totalAmount: 1000, totalPrice: 1000, ...extra,
});
const rejected = (extra) => order({ status: 'rejected', rejectedAt: new Date(), rejectionReason: 'Incorrect entry', ...extra });
const completed = (at) => order({ status: 'completed', completedAt: at, paymentStatus: 'paid', invoiceId: 'INV-' + sequence,
  liveTracking: { active: false, customerVisible: false, closedAt: at } });
async function request(path, body, user = owner) {
  const response = await fetch(base + path, {
    method: body ? 'PATCH' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer ' + token(user) } : {}) },
    body: JSON.stringify(body),
  });
  return { status: response.status, ...await response.json() };
}
const list = async () => {
  const result = await request('?dashboardCards=true&limit=50');
  assert.equal(result.status, 200, result.message);
  return result;
};
const patch = (card, action, kind = 'rejection', user) =>
  request('/' + card.id + '/dashboard-card', { kind, action, event: card.event, customerId: String(owner._id) }, user);

before(async () => {
  mongo = await MongoMemoryReplSet.create({ binary: { downloadDir: process.cwd() + '/.mongodb-binaries', version: '7.0.14' },
    replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(mongo.getUri('dashboard-cards-test'));
  await Promise.all([Order.init(), Payment.init()]);
  await SystemState.create({ key: 'primary', mode: 'development' });
  [owner, stranger] = await User.create(['one', 'two'].map(name => ({
    name, email: name + '@example.test', role: 'customer', isActive: true, isVerified: true, status: 'active',
  })));
  const app = express();
  app.use(express.json());
  app.use('/api/bookings', routes);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/bookings';
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mongo?.stop();
});

test('ownership, authentication, malformed and stale events', async () => {
  await Order.create(rejected({ rejectedAt: new Date(0) }));
  const { rejection } = (await list()).dashboardCards;
  assert.equal(rejection.firstViewedAt, null);
  assert.equal((await patch(rejection, 'dismiss', 'rejection', null)).status, 401);
  assert.equal((await patch(rejection, 'dismiss', 'rejection', stranger)).status, 404);
  assert.equal((await patch({ ...rejection, id: 'bad' }, 'view')).status, 400);
  assert.equal((await patch(rejection, 'view', 'completion')).status, 400);
  assert.equal((await patch(rejection, 'dismiss', 'other')).status, 400);
  assert.equal((await patch(rejection, 'dismiss', 'completion')).status, 409);
  assert.equal((await patch({ ...rejection, event: 'old' }, 'view')).status, 409);
});

test('concurrent views and repeated dismissal survive a fresh session without touching business fields', async () => {
  const row = await Order.create(rejected());
  const original = await Order.findById(row.id).lean();
  const { rejection } = (await list()).dashboardCards;
  const start = Date.now();
  const responses = await Promise.all(Array.from({ length: 6 }, () => patch(rejection, 'view')));
  assert.ok(responses.every(r => r.status === 200));
  const times = responses.map(r => r.card.firstViewedAt);
  assert.equal(new Set(times).size, 1);
  assert.ok(Date.parse(times[0]) >= start && Date.parse(times[0]) <= Date.now());
  assert.equal((await list()).dashboardCards.rejection.firstViewedAt, times[0]);
  const dismissals = await Promise.all([patch(rejection, 'dismiss'), patch(rejection, 'dismiss')]);
  assert.ok(dismissals.every(r => r.card.hidden));
  const metadata = async () => (await Order.findById(row.id).select('+dashboardVisibility').lean()).dashboardVisibility;
  const first = await metadata();
  await patch(rejection, 'dismiss');
  assert.deepEqual(await metadata(), first);
  assert.deepEqual(await Order.findById(row.id).lean(), original);
  const history = await list();
  assert.equal(history.dashboardCards.rejection.hidden, true);
  assert.equal(history.data.find(r => r.id === row.id).bookingReference, row.bookingReference);
  assert.ok(!JSON.stringify(history.data).includes('dashboardVisibility'));
  await Order.updateOne({ _id: row._id }, { $set: { rejectedAt: new Date(Date.now() + 1) } });
  assert.equal((await patch(rejection, 'dismiss')).status, 409);
  const again = (await list()).dashboardCards.rejection;
  assert.equal(again.hidden, false);
  assert.equal(again.firstViewedAt, null);
  await Order.updateOne({ _id: row._id }, { $set: { status: 'cancelled' } });
  assert.equal((await patch(again, 'view')).status, 409);
});

test('only a committed, explicitly linked reservation resolves the matching rejection', async () => {
  const source = await Order.create(rejected());
  const { rejection } = (await list()).dashboardCards;
  const save = (link, amount) => persistBookingWithReservationPayment({
    orderPayload: order({ status: 'pending_confirmation', paymentMethod: 'gcash', downpaymentProof: 'https://example.test/proof.jpg' }),
    reservationPayment: { amount, proofImage: 'https://example.test/proof.jpg', paymentMethod: 'gcash', submittedBy: owner._id },
    replacesRejection: link,
  });
  await save(null, 500);
  assert.equal((await list()).dashboardCards.rejection.hidden, false);
  await assert.rejects(save(rejection, -1));
  assert.equal((await list()).dashboardCards.rejection.hidden, false);
  const { order: replacement } = await save(rejection, 500);
  const original = await Order.findById(source.id).select('+dashboardVisibility').lean();
  assert.equal(String(original.dashboardVisibility.rejection.resolvedBy), replacement.id);
  assert.equal(original.status, 'rejected');
  assert.equal((await list()).dashboardCards.rejection.hidden, true);
});

test('closure wins over QC time, incomplete or live orders never get a made-up completion date', () => {
  const early = new Date(1), late = new Date(100);
  assert.equal(completionTime({ status: 'completed', paymentStatus: 'unpaid', completedAt: early }), null);
  assert.equal(completionTime({ status: 'released', updatedAt: late, serviceTrackingUpdatedAt: late }), null);
  assert.equal(completionTime({ status: 'released', completedAt: early }), early);
  const legacy = { status: 'ready_for_payment', paymentStatus: 'paid', invoiceId: 'legacy', paidAt: late };
  assert.equal(completionTime(legacy), null);
  assert.equal(completionTime({ ...legacy, readyForPaymentAt: early }), late);
  assert.equal(completionTime({ ...legacy, readyForPaymentAt: late, paidAt: early }), null);
  assert.equal(completionTime({ ...completed(late), completedAt: early }), late);
  assert.equal(completionTime({ ...completed(early), liveTracking: null, paidAt: late }), late);
});

test('latest handover stays selected after dismissal; outstanding pickup supersedes a fresh summary permanently', async () => {
  await Order.create(completed(new Date(Date.now() - 10_000)));
  const row = await Order.create(completed(new Date()));
  const { completion } = (await list()).dashboardCards;
  assert.equal(completion.id, row.id);
  assert.equal((await patch(completion, 'dismiss', 'completion')).card.hidden, true);
  assert.equal((await patch(completion, 'dismiss', 'completion')).card.hidden, true);
  const history = await list();
  assert.equal(history.dashboardCards.completion.id, row.id);
  assert.equal(history.dashboardCards.completion.hidden, true);
  assert.equal(history.data.find(r => r.id === row.id).invoiceId, row.invoiceId);
  const fresh = await Order.create(completed(new Date()));
  const active = await Order.create(order({ status: 'completed', paymentStatus: 'partially_paid', serviceTrackingStage: 'ready_pickup' }));
  const snapshot = await list();
  assert.equal(snapshot.dashboardCards.completion.id, fresh.id);
  assert.equal(snapshot.dashboardCards.completion.hidden, true);
  assert.equal(snapshot.data.find(r => r.id === active.id).customerTrackingState, 'live');
  await Order.updateOne({ _id: active._id }, { $set: { status: 'cancelled' } });
  assert.equal((await list()).dashboardCards.completion.hidden, true);
});

test('a recent closure of an older booking survives pagination without extending the history page', async () => {
  const latest = await Order.create(completed(new Date()));
  const payment = await Payment.create({
    order: latest._id, customer: owner._id, invoiceId: latest.invoiceId,
    amount: 1000, status: 'succeeded', method: 'cash', effectiveAt: latest.completedAt,
  });
  await Order.create(order({ status: 'cancelled' }));
  const result = await request('?dashboardCards=true&limit=1&sortBy=createdAt&sortOrder=desc');
  assert.equal(result.data.length, 1);
  assert.equal(result.dashboardCards.completion.id, latest.id);
  assert.ok(result.dashboardCards.additional.some(r => r.id === latest.id));
  const extra = result.dashboardCards.additional.find(r => r.id === latest.id);
  assert.equal(extra.latestPayment?._id, payment.id);
  assert.equal(extra.paymentMethod, 'cash');
  assert.equal((await request('?limit=1')).dashboardCards, undefined);
});
