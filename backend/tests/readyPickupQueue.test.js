import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.EMAIL_PROVIDER = 'console';
process.env.JWT_SECRET ||= 'test_jwt_secret';
process.env.ENCRYPTION_KEY ||= '12345678901234567890123456789012';

const { config } = await import('../config/environment.js');
const { inclusiveVatEnabled } = await import('../config/posPricing.js');
const { STAFF_2FA_AUTH_LEVEL, requiresStaffTwoFactor } = await import('../constants/roles.js');
const { initSocket } = await import('../utils/socket.utils.js');
const socketEvents = [];
let socketServer;
const { default: Billing } = await import('../models/billing.model.js');
const { default: Order } = await import('../models/order.model.js');
const { default: Payment } = await import('../models/payment.model.js');
const { issueServiceReceipt } = await import('../utils/issuedReceipt.utils.js');
const {
  buildDefaultRecurringSchedule,
  default: ShopAvailability,
} = await import('../models/shopAvailability.model.js');
const { default: User } = await import('../models/user.model.js');
const orderRoutes = (await import('../routes/orders.routes.js')).default;
const qcRoutes = (await import('../routes/qc.routes.js')).default;
const {
  evaluateReadyForPickupQueueEligibility,
} = await import('../utils/readyPickupPaymentFlow.utils.js');
const {
  REQUIRED_READY_PICKUP_SLOTS,
  readyPickupSlotProgress,
} = await import('../utils/trackerGatePhotos.utils.js');
const { resolveCustomerTrackingState } = await import('../constants/orderLifecycle.js');

let mongo;
let server;
let baseUrl;

const requestJson = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
};

const tokenFor = (user) =>
  jwt.sign(
    {
      id: user._id.toString(),
      role: user.role,
      email: user.email,
      name: user.name,
      otpVerified: true,
      ...(requiresStaffTwoFactor(user.role) ? { authLevel: STAFF_2FA_AUTH_LEVEL } : {}),
    },
    config.jwtSecret,
    { expiresIn: '1h' }
  );

const pickupMedia = (slots = REQUIRED_READY_PICKUP_SLOTS) =>
  slots.map((slot) => ({
    stage: 'ready_pickup',
    slot,
    photoUrl: `https://example.test/${slot}.jpg`,
  }));

const seedUser = (role = 'customer') =>
  User.create({
    name: `${role} User`,
    email: `${role}-${Math.random().toString(16).slice(2)}@example.test`,
    role,
    isActive: true,
    isVerified: true,
    status: 'active',
  });

async function seedEligibleOrder(overrides = {}) {
  const customer = overrides.customer || await seedUser('customer');
  const order = await Order.create({
    orderNumber: `ORD-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
    bookingReference: `ASPF-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
    customer: customer._id,
    customerName: 'Queue Customer',
    serviceType: 'SPF 80 - Essential',
    vehicleYear: '2024',
    vehicleMake: 'Toyota',
    vehicleModel: 'Vios',
    vehiclePlate: 'ABC1234',
    bookingDate: '2099-08-17',
    bookingTime: '10:00',
    status: 'in_progress',
    serviceTrackingStage: 'ready_pickup',
    paymentStatus: 'unpaid',
    qcCompletedAt: new Date(),
    trackerStageMedia: pickupMedia(['front', 'rear', 'left', 'right', 'close_up', 'front']),
    totalAmount: 1000,
    totalPrice: 1000,
    ...overrides.order,
  });

  const billing = await Billing.create({
    order: order._id,
    status: overrides.billingStatus || 'updated',
    downpayment: 200,
    lineItems: [{ name: 'SPF 80 - Essential', unitPrice: 1000, quantity: 1 }],
    discount: { discountType: 'fixed', value: 0 },
  });

  await Payment.create({
    invoiceId: `RSV-${order.orderNumber}`,
    order: order._id,
    customer: customer._id,
    amount: 200,
    amountSubmitted: 200,
    amountVerified: 200,
    status: 'succeeded',
    transactionType: 'reservation_fee',
    method: 'gcash',
    submittedAt: new Date(),
    effectiveAt: new Date(),
  });

  return { customer, order, billing };
}

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: {
      downloadDir: `${process.cwd()}/.mongodb-binaries`,
      version: '7.0.14',
    },
  });
  await mongoose.connect(mongo.getUri('autospf-ready-pickup-queue-test'));

  const app = express();
  app.use(express.json());
  app.use('/api/bookings', orderRoutes);
  app.use('/api/payments', (await import('../routes/payment.routes.js')).default);
  app.use('/api/invoices', (await import('../routes/invoice.routes.js')).default);
  app.use('/api/qc', qcRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({ success: false, message: err.message, code: err.code });
  });
  server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  socketServer = initSocket(server);
  socketServer.to = (room) => ({ emit: (event, payload) => socketEvents.push({ room, event, payload }) });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

beforeEach(async () => {
  socketEvents.length = 0;
  await mongoose.connection.db.dropDatabase();
  await mongoose.model('SystemState').create({ key: 'primary', mode: 'development' });
  await Payment.syncIndexes();
});

after(async () => {
  if (socketServer) await new Promise((resolve) => socketServer.close(resolve));
  if (server?.listening) {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('ready pickup slots are normalized and counted once per required slot', async () => {
  const progress = readyPickupSlotProgress({
    trackerStageMedia: pickupMedia(['front', 'rear', 'left', 'right', 'close-up', 'front']),
  });

  assert.equal(progress.complete, true);
  assert.equal(progress.readyPickupSlotCount, 5);
  assert.deepEqual(progress.missingSlots, []);
});

test('POS queue hydration excludes inline media and returns canonical customer, vehicle, service, and billing data', async () => {
  const sales = await seedUser('sales');
  const inlinePhoto = `data:image/jpeg;base64,${'A'.repeat(256 * 1024)}`;
  const { order } = await seedEligibleOrder({
    order: {
      trackerStageMedia: REQUIRED_READY_PICKUP_SLOTS.map((slot) => ({
        stage: 'ready_pickup',
        slot,
        photoUrl: inlinePhoto,
      })),
    },
  });

  const { response, body } = await requestJson(`/api/bookings/${order._id}/pos-queue-load`, {
    headers: { Authorization: `Bearer ${tokenFor(sales)}` },
  });

  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.success, true);
  assert.equal(body.data.order._id, order._id.toString());
  assert.equal(body.data.order.customer.name, 'customer User');
  assert.equal(body.data.order.vehicleMake, 'Toyota');
  assert.equal(body.data.order.vehicleModel, 'Vios');
  assert.equal(body.data.order.vehiclePlate, 'ABC1234');
  assert.equal(body.data.order.serviceType, 'SPF 80 - Essential');
  assert.equal(body.data.billing.computed.balanceDue, 800);
  assert.equal(JSON.stringify(body).includes('data:image/jpeg;base64'), false);
  assert.ok(JSON.stringify(body).length < 30_000);
});

test('POS queue hydration returns specific relation errors without returning a partial payload', async () => {
  const sales = await seedUser('sales');
  const auth = { Authorization: `Bearer ${tokenFor(sales)}` };

  const notFoundResult = await requestJson(
    `/api/bookings/${new mongoose.Types.ObjectId()}/pos-queue-load`,
    { headers: auth }
  );
  assert.equal(notFoundResult.response.status, 404);
  assert.equal(notFoundResult.body.code, 'POS_QUEUE_ORDER_NOT_FOUND');

  const missingCustomer = await seedEligibleOrder();
  await User.deleteOne({ _id: missingCustomer.customer._id });
  const customerResult = await requestJson(`/api/bookings/${missingCustomer.order._id}/pos-queue-load`, {
    headers: auth,
  });
  assert.equal(customerResult.response.status, 422);
  assert.equal(customerResult.body.code, 'POS_QUEUE_CUSTOMER_MISSING');

  const missingVehicle = await seedEligibleOrder();
  await Order.updateOne(
    { _id: missingVehicle.order._id },
    { $set: { vehicle: null, vehicleMake: '', vehicleModel: '' } }
  );
  const vehicleResult = await requestJson(`/api/bookings/${missingVehicle.order._id}/pos-queue-load`, {
    headers: auth,
  });
  assert.equal(vehicleResult.response.status, 422);
  assert.equal(vehicleResult.body.code, 'POS_QUEUE_VEHICLE_MISSING');

  const missingService = await seedEligibleOrder();
  await Promise.all([
    Order.updateOne(
      { _id: missingService.order._id },
      { $set: { serviceType: '', items: [], serviceId: null } }
    ),
    Billing.updateOne({ order: missingService.order._id }, { $set: { lineItems: [] } }),
  ]);
  const serviceResult = await requestJson(`/api/bookings/${missingService.order._id}/pos-queue-load`, {
    headers: auth,
  });
  assert.equal(serviceResult.response.status, 422);
  assert.equal(serviceResult.body.code, 'POS_QUEUE_SERVICE_MISSING');
});

test('evaluator queues eligible order and preserves readyForPaymentAt on repeated runs', async () => {
  const { order } = await seedEligibleOrder();

  const first = await evaluateReadyForPickupQueueEligibility(order, { persist: true, emit: false });
  const firstSaved = await Order.findById(order._id);
  const firstReadyAt = firstSaved.readyForPaymentAt?.getTime();

  const second = await evaluateReadyForPickupQueueEligibility(firstSaved, { persist: true, emit: false });
  const secondSaved = await Order.findById(order._id);

  assert.equal(first.eligible, true);
  assert.equal(second.eligible, true);
  assert.equal(first.readyPickupSlotCount, 5);
  assert.equal(first.remainingBalance, 800);
  assert.equal(secondSaved.status, 'ready_for_payment');
  assert.equal(secondSaved.posQueueStatus, 'balance_pickup_queue');
  assert.equal(secondSaved.readyForPickupEvidenceComplete, true);
  assert.equal(secondSaved.readyForPaymentAt.getTime(), firstReadyAt);
});

test('evaluator clears queue fields when pickup evidence becomes incomplete', async () => {
  await ShopAvailability.syncIndexes();
  const availability = await ShopAvailability.getSingleton();
  availability.recurringSchedule = buildDefaultRecurringSchedule().map((row) => ({
    ...row,
    open: row.dow === 1,
    from: row.dow === 1 ? '08:00' : row.from,
    to: row.dow === 1 ? '17:00' : row.to,
    slots: row.dow === 1 ? 2 : row.slots,
  }));
  await availability.save();

  const { order } = await seedEligibleOrder();
  await evaluateReadyForPickupQueueEligibility(order, { persist: true, emit: false });

  const queued = await Order.findById(order._id);
  queued.trackerStageMedia = queued.trackerStageMedia.filter((entry) => entry.slot !== 'left');
  const result = await evaluateReadyForPickupQueueEligibility(queued, { persist: true, emit: false });
  const saved = await Order.findById(order._id);

  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'missing_ready_pickup_slots');
  assert.equal(saved.posQueueStatus, null);
  assert.equal(saved.readyForPickupEvidenceComplete, false);
  assert.equal(saved.status, 'in_progress');
});

test('checked out and finalized orders are not re-queued', async () => {
  const checkedOut = await seedEligibleOrder({ billingStatus: 'checked_out' });
  checkedOut.order.posQueueStatus = 'balance_pickup_queue';
  await checkedOut.order.save();

  const checkedOutResult = await evaluateReadyForPickupQueueEligibility(checkedOut.order, {
    persist: true,
    emit: false,
  });
  const checkedOutSaved = await Order.findById(checkedOut.order._id);

  assert.equal(checkedOutResult.eligible, false);
  assert.equal(checkedOutResult.reason, 'already_checked_out');
  assert.equal(checkedOutSaved.posQueueStatus, null);

  const finalized = await seedEligibleOrder({ order: { status: 'released', serviceTrackingStage: 'released' } });
  const finalizedResult = await evaluateReadyForPickupQueueEligibility(finalized.order, {
    persist: true,
    emit: false,
  });

  assert.equal(finalizedResult.eligible, false);
  assert.equal(finalizedResult.reason, 'already_released');
});

test('balance pickup queue route is protected and registered before dynamic order routes', async () => {
  const sales = await seedUser('sales');
  const customer = await seedUser('customer');
  await seedEligibleOrder();

  const customerResponse = await requestJson('/api/bookings/queue/balance-pickup', {
    headers: { Authorization: `Bearer ${tokenFor(customer)}` },
  });
  assert.equal(customerResponse.response.status, 403);

  const salesResponse = await requestJson('/api/bookings/queue/balance-pickup', {
    headers: { Authorization: `Bearer ${tokenFor(sales)}` },
  });

  assert.equal(salesResponse.response.status, 200);
  assert.equal(salesResponse.body.success, true);
  assert.equal(salesResponse.body.data.length, 1);
  const queuedRow = salesResponse.body.data[0];
  assert.match(queuedRow.orderId, /^[a-f0-9]{24}$/i);
  assert.equal(queuedRow.bookingId, queuedRow.orderId);
  assert.ok(queuedRow.bookingReference);
  assert.equal(queuedRow.customerName, 'Queue Customer');
  assert.equal(queuedRow.vehiclePlate, 'ABC1234');
  assert.equal(typeof queuedRow.remainingBalance, 'number');
  assert.ok(queuedRow.readyForPaymentAt);
  assert.equal(queuedRow.queueReason, 'readyForFinalPayment');
  assert.equal(queuedRow.remainingBalance, 800);
});


test('final QC gate creates a Sales task; payment enables handover without completing the service', async () => {
  const qc = await seedUser('staff_quality_checker');
  const sales = await seedUser('sales');
  const { order, billing } = await seedEligibleOrder({ order: {
    serviceTrackingStage: 'quality_check',
    qcCompletedAt: null,
    totalAmount: 7999,
    totalPrice: 7999,
    downPaymentAmount: 500,
    trackerStageMedia: [...pickupMedia(), { stage: 'quality_check', slot: 'front', photoUrl: 'https://example.test/qc.jpg' }],
  } });
  billing.lineItems = [{ name: 'SPF 80 - Essential', unitPrice: 7999, quantity: 1 }];
  await billing.save();
  await Payment.updateOne(
    { order: order._id, transactionType: 'reservation_fee' },
    { $set: { amount: 500, amountSubmitted: 500, amountVerified: 500 } }
  );
  const qcHeaders = { Authorization: `Bearer ${tokenFor(qc)}` };
  const salesHeaders = { Authorization: `Bearer ${tokenFor(sales)}` };
  const setStage = (stage) => requestJson(`/api/qc/jobs/${order._id}/service-status`, {
    method: 'PATCH', headers: qcHeaders, body: JSON.stringify({ stage }),
  });

  const finalGate = await setStage('ready_pickup');
  assert.equal(finalGate.response.status, 200, JSON.stringify(finalGate.body));
  const queued = await Order.findById(order._id);
  assert.equal(queued.posQueueStatus, 'balance_pickup_queue');
  assert.equal(queued.status, 'ready_for_payment');
  assert.ok(queued.qcCompletedAt);
  assert.ok(queued.readyForPaymentAt);

  for (const terminalStage of ['released', 'completed']) {
    const blocked = await setStage(terminalStage);
    assert.equal(blocked.response.status, 400);
    assert.match(blocked.body.message, /final balance/);
  }
  const deniedCheckout = await requestJson(`/api/bookings/${order._id}/billing/checkout`, {
    method: 'POST', headers: qcHeaders, body: JSON.stringify({ paymentMethod: 'cash', cashReceived: 7499 }),
  });
  assert.equal(deniedCheckout.response.status, 403);

  const beforeCheckoutStatus = await requestJson(
    `/api/bookings/${order._id}/billing/checkout-status`,
    { headers: salesHeaders }
  );
  assert.equal(beforeCheckoutStatus.response.status, 200);
  assert.equal(beforeCheckoutStatus.body.paymentCommitted, false);

  const inlinePhoto = `data:image/jpeg;base64,${'A'.repeat(350 * 1024)}`;
  await Order.collection.updateOne(
    { _id: order._id },
    { $set: {
      'trackerStageMedia.$[media].photoUrl': inlinePhoto,
    } },
    { arrayFilters: [{ 'media.stage': 'ready_pickup' }] }
  );

  const checkoutStartedAt = performance.now();
  const checkout = await requestJson(`/api/bookings/${order._id}/billing/checkout`, {
    method: 'POST',
    headers: { ...salesHeaders, 'Idempotency-Key': `pos-final:${order._id}` },
    body: JSON.stringify({ paymentMethod: 'cash', cashReceived: 7499 }),
  });
  const checkoutDurationMs = performance.now() - checkoutStartedAt;
  assert.equal(checkout.response.status, 200, JSON.stringify(checkout.body));
  assert.ok(checkoutDurationMs < 3000, `checkout took ${checkoutDurationMs.toFixed(1)}ms`);
  assert.ok(checkout.body.data.receipt.transactionId);
  assert.equal(checkout.body.data.vehicleReleaseAvailable, true);
  const paid = await Order.findById(order._id);
  assert.equal(paid.paymentStatus, 'paid');
  assert.equal(paid.amountCollected, 7999);
  assert.equal(paid.downPaymentAmount, 500);
  assert.equal(paid.finalPaymentAmount, 7499);
  // Business rule: the final balance is collected only after Ready for Pickup, so
  // settling it to zero completes the job. This is the exact field triple the shared
  // customer-live-tracker predicate reads to drop the order from active tracking.
  assert.equal(paid.status, 'completed');
  assert.equal(paid.serviceTrackingStage, 'completed');
  assert.equal(paid.customerStatus, 'completed');
  assert.ok(paid.completedAt instanceof Date, 'completion timestamp is set');
  assert.equal(paid.posQueueStatus, null);
  // The balance payment closes the customer's live tracking session (web + mobile hide it)
  // while every piece of tracking history stays on the order.
  assert.equal(paid.liveTracking.active, false);
  assert.equal(paid.liveTracking.customerVisible, false);
  assert.equal(paid.liveTracking.closedReason, 'payment_settled');
  assert.ok(paid.liveTracking.closedAt instanceof Date);
  assert.ok(paid.invoiceId, 'receipt still issued');
  assert.equal(paid.trackerStageMedia.length, queued.trackerStageMedia.length, 'tracker evidence preserved');
  const customerStatusEvent = socketEvents.find(({ room, event, payload }) =>
    room === `user:${order.customer}` && event === 'booking:status' && payload.paymentStatus === 'paid');
  assert.ok(customerStatusEvent, 'customer receives the closing booking:status event');
  assert.equal(customerStatusEvent.payload.customerTrackingState, 'completed');
  assert.equal(customerStatusEvent.payload.liveTracking.active, false);
  assert.equal(customerStatusEvent.payload.liveTracking.customerVisible, false);
  const paymentUpdate = socketEvents.find(({ room, event, payload }) => room === 'realtime:staff' && event === 'orderUpdated' && payload.paymentStatus === 'paid');
  assert.ok(paymentUpdate, 'QC receives payment confirmation without MongoDB change streams');
  assert.equal(paymentUpdate.payload.serviceTrackingStage, 'completed');
  assert.equal(paymentUpdate.payload.posQueueStatus, null);
  assert.ok(paymentUpdate.payload.invoiceId);
  assert.equal(JSON.stringify(paymentUpdate.payload).includes('data:image'), false);
  assert.equal(paid.readyForPaymentAt.getTime(), queued.readyForPaymentAt.getTime());

  const qcJobs = await requestJson(`/api/qc/jobs?scope=all&orderId=${order._id}`, { headers: qcHeaders });
  assert.equal(qcJobs.response.status, 200);
  const paidJob = qcJobs.body.jobs[0];
  assert.equal(paidJob.paymentStatus, 'paid');
  assert.equal(paidJob.orderStatus, 'completed');
  assert.ok(paidJob.invoiceId);
  assert.equal(paidJob.readyForPickupEvidenceComplete, true);
  const paymentQueue = await requestJson('/api/bookings/queue/balance-pickup', { headers: salesHeaders });
  assert.equal(paymentQueue.body.data.length, 0);

  const duplicate = await requestJson(`/api/bookings/${order._id}/billing/checkout`, {
    method: 'POST',
    headers: { ...salesHeaders, 'Idempotency-Key': `pos-final:${order._id}` },
    body: JSON.stringify({ paymentMethod: 'cash', cashReceived: 7499 }),
  });
  assert.equal(duplicate.response.status, 200, JSON.stringify(duplicate.body));
  assert.equal(duplicate.body.idempotent, true);
  assert.equal(duplicate.body.paymentCommitted, true);
  assert.equal(duplicate.body.data.paymentId, checkout.body.data.paymentId);
  assert.equal(await Payment.countDocuments({ order: order._id, transactionType: 'service_balance' }), 1);
  // A retry must not reopen the tracker or pull the order back to ready_pickup.
  const afterRetry = await Order.findById(order._id);
  assert.equal(afterRetry.status, 'completed');
  assert.equal(afterRetry.serviceTrackingStage, 'completed');
  assert.equal(afterRetry.customerStatus, 'completed');
  assert.equal(afterRetry.completedAt.getTime(), paid.completedAt.getTime());
  assert.equal(afterRetry.liveTracking.active, false);
  assert.equal(afterRetry.liveTracking.closedAt.getTime(), paid.liveTracking.closedAt.getTime());
  assert.equal(afterRetry.posQueueStatus, null);
  const finalPayment = await Payment.findOne({ order: order._id, transactionType: 'service_balance' });
  assert.equal(finalPayment.amount, 7499);
  assert.equal(finalPayment.downpayment, 500);
  const afterCheckoutStatus = await requestJson(
    `/api/bookings/${order._id}/billing/checkout-status`,
    { headers: salesHeaders }
  );
  assert.equal(afterCheckoutStatus.response.status, 200);
  assert.equal(afterCheckoutStatus.body.paymentCommitted, true);
  assert.equal(afterCheckoutStatus.body.data.paymentId, checkout.body.data.paymentId);
  const persistedMedia = (await Order.collection.findOne({ _id: order._id })).trackerStageMedia;
  assert.ok(persistedMedia.filter((row) => row.stage === 'ready_pickup').every((row) => row.photoUrl === inlinePhoto));

  const handover = await setStage('released');
  assert.equal(handover.response.status, 200, JSON.stringify(handover.body));
  const completed = await Order.findById(order._id);
  assert.equal(completed.status, 'released');
  assert.equal(completed.serviceTrackingStage, 'released');
});

test('incomplete pickup photos block checkout before any payment, so no settled order is left non-terminal', async () => {
  const sales = await seedUser('sales');
  // Only 2 of the 5 required pickup slots.
  const { order } = await seedEligibleOrder({ order: {
    status: 'ready_for_payment',
    serviceTrackingStage: 'ready_pickup',
    trackerStageMedia: pickupMedia(['front', 'rear']),
  } });
  assert.equal(readyPickupSlotProgress(order).complete, false);

  const checkout = await requestJson(`/api/bookings/${order._id}/billing/checkout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenFor(sales)}`, 'Idempotency-Key': `pos-incomplete:${order._id}` },
    body: JSON.stringify({ paymentMethod: 'cash', cashReceived: 800 }),
  });
  assert.equal(checkout.response.status, 409, JSON.stringify(checkout.body));
  assert.equal(checkout.body.code, 'POS_QUEUE_STALE');

  // The guard runs before the payment write: nothing is settled, so the order is legitimately still live.
  assert.equal(await Payment.countDocuments({ order: order._id, transactionType: 'service_balance' }), 0);
  const unchanged = await Order.findById(order._id);
  assert.notEqual(unchanged.paymentStatus, 'paid');
  assert.equal(unchanged.status, 'ready_for_payment');
  assert.equal(unchanged.completedAt, undefined);
  assert.equal(resolveCustomerTrackingState(unchanged), 'live');
});


test('prepaid service retains pickup evidence readiness after final QC completion', async () => {
  const { order } = await seedEligibleOrder({ billingStatus: 'checked_out', order: { paymentStatus: 'paid' } });
  await Payment.create({ invoiceId: `BAL-${order.orderNumber}`, order: order._id, customer: order.customer, amount: 800, amountSubmitted: 800, amountVerified: 800, status: 'succeeded', transactionType: 'service_balance', method: 'cash' });
  const result = await evaluateReadyForPickupQueueEligibility(order, { persist: true, emit: false });
  const saved = await Order.findById(order._id);
  assert.equal(result.eligible, false);
  assert.equal(saved.posQueueStatus, null);
  assert.equal(saved.readyForPickupEvidenceComplete, true);
  assert.equal(saved.serviceTrackingStage, 'ready_pickup');
  assert.notEqual(saved.status, 'completed');
  assert.notEqual(saved.status, 'released');
});

test('GET /api/qc/jobs returns a real saved photoUrl and never claims a photo without one', async () => {
  // Regression test for the "Photo saved" placeholder bug: the QC jobs-list
  // projection used to omit trackerStageMedia.photoUrl entirely, so any
  // already-uploaded evidence photo would vanish from the QC dashboard/modal
  // on the next refetch (mount, realtime refresh, modal reopen) even though it
  // was correctly persisted in MongoDB.
  const qc = await seedUser('staff_quality_checker');
  const qcHeaders = { Authorization: `Bearer ${tokenFor(qc)}` };
  const { order } = await seedEligibleOrder({
    order: {
      status: 'received',
      serviceTrackingStage: 'received',
      trackerStageMedia: [
        { stage: 'received', slot: 'front', photoUrl: 'https://media.example.test/arrival-front.jpg' },
        // Inline base64 preview persisted while awaiting Cloudinary backfill — real photo,
        // just too heavy to include in the paginated jobs-list payload.
        { stage: 'received', slot: 'rear', photoUrl: 'data:image/jpeg;base64,AAAA' },
        { stage: 'confirmed', photoUrl: '' },
      ],
    },
  });

  const qcJobs = await requestJson(`/api/qc/jobs?scope=all&orderId=${order._id}`, { headers: qcHeaders });
  assert.equal(qcJobs.response.status, 200);
  const job = qcJobs.body.jobs[0];
  const media = job.trackerStageMedia;

  const front = media.find((m) => m.stage === 'received' && m.slot === 'front');
  assert.equal(front.photoUrl, 'https://media.example.test/arrival-front.jpg');
  assert.equal(front.hasPhoto, true);

  const rear = media.find((m) => m.stage === 'received' && m.slot === 'rear');
  assert.equal(rear.hasPhoto, true, 'a pending inline photo must still be reported as present');
  assert.equal(rear.photoUrl, undefined, 'inline base64 photos stay out of the list payload for size');
  assert.equal(rear.photoPending, true);

  const confirmedRow = media.find((m) => m.stage === 'confirmed');
  assert.equal(confirmedRow.hasPhoto, false, 'hasPhoto must reflect a real photoUrl, not just the stage');
});

for (const taxTreatment of ['inclusive', 'exclusive']) {
  test(`settlement with ${taxTreatment} tax freezes the same document for staff, customer, invoice and replay`, async () => {
    const { customer, order, billing } = await seedEligibleOrder();
    const sales = await seedUser('sales');
    const headers = { Authorization: `Bearer ${tokenFor(sales)}` };
    const billingUrl = `/api/bookings/${order.id}/billing`;
    if (taxTreatment === 'exclusive') {
      await Billing.collection.updateOne({ _id: billing._id }, { $unset: { taxTreatment: '' } });
      const legacy = await requestJson(billingUrl, { headers });
      assert.equal(legacy.body.data.taxTreatment, 'exclusive');
    }
    const additionalService = 'Additional interior treatment with a long description for the printed service table';
    const lineItems = [
      { name: 'Booked service', unitPrice: 1000, quantity: 1 },
      { name: additionalService, unitPrice: 135.55, quantity: 2, isAddon: true },
    ];
    const { default: Service } = await import('../models/service.model.js');
    const serviceId = new mongoose.Types.ObjectId();
    await Service.collection.insertOne({ _id: serviceId, name: 'Booked service', basePrice: 2200 });
    const body = { lineItems: [{ ...lineItems[0], serviceId }, lineItems[1]], taxTreatment, taxVatAmount: 45.25,
      additionalFees: 10, discount: { discountType: 'percent', value: 10, reason: 'Approved loyalty discount' } };
    const saved = await requestJson(billingUrl, { method: 'PUT', headers, body: JSON.stringify({ ...body, expectedVersion: billing.version }) });
    if (taxTreatment === 'inclusive' && !inclusiveVatEnabled) {
      assert.equal(saved.response.status, 409);
      assert.equal(saved.body.code, 'POS_INCLUSIVE_VAT_UNAVAILABLE');
      assert.equal((await Billing.findById(billing.id)).taxTreatment, 'exclusive');
      await Billing.collection.updateOne({ _id: billing._id }, { $set: { taxTreatment, taxVatAmount: 45.25 } });
      const storedBill = await requestJson(billingUrl, { headers });
      assert.equal(storedBill.body.data.computed.grandTotal, 1000);
      const legacyEdit = await requestJson(billingUrl, {
        method: 'PUT', headers, body: JSON.stringify({ taxTreatment: 'exclusive' }),
      });
      assert.equal(legacyEdit.response.status, 409);
      assert.equal(legacyEdit.body.code, 'POS_INCLUSIVE_VAT_UNAVAILABLE');
      const checkout = await requestJson(billingUrl + '/checkout', {
        method: 'POST', headers, body: JSON.stringify({ paymentMethod: 'cash', cashReceived: 900 }),
      });
      assert.equal(checkout.response.status, 409);
      assert.equal(checkout.body.code, 'POS_INCLUSIVE_VAT_UNAVAILABLE');
      assert.equal(await Payment.countDocuments({ order: order.id }), 1);
      assert.equal((await Billing.findById(billing.id)).taxTreatment, 'inclusive');

      // Model a completed sale written by the activated revision.
      const receipt = issueServiceReceipt({
        order, staffName: sales.name, issuedAt: new Date(), invoiceId: 'ROLLBACK-FIXTURE',
        items: [{ name: 'Booked service', price: 1000, quantity: 1 }],
        priorLedger: [{ transactionType: 'reservation_fee', status: 'succeeded', amountVerified: 200 }],
        financials: {
          subtotal: 1000, tax: 45.25, taxTreatment, serviceTotal: 1000,
          priorPayments: 200, totalPaid: 800, balanceDue: 0, paymentMethod: 'cash',
        },
      });
      const posted = await Payment.create({
        order: order.id, customer: customer.id, invoiceId: receipt.receiptNumber,
        amount: 800, amountVerified: 800, method: 'cash', status: 'succeeded',
        transactionType: 'service_balance', receiptSnapshot: receipt,
        checkoutReference: `pos-final:${order.id}`, balanceRemaining: 0,
      });
      const issued = await requestJson(`/api/payments/my/${posted.id}/receipt`, {
        headers: { Authorization: `Bearer ${tokenFor(customer)}` },
      });
      const serializedReceipt = JSON.parse(JSON.stringify(receipt));
      assert.deepEqual(issued.body.data, serializedReceipt);
      const replay = await requestJson(billingUrl + '/checkout', {
        method: 'POST', headers, body: JSON.stringify({ paymentMethod: 'cash', cashReceived: 800 }),
      });
      assert.equal(replay.response.status, 200, JSON.stringify(replay.body));
      assert.deepEqual(replay.body.data.receipt.receiptSnapshot, serializedReceipt);
      assert.equal(await Payment.countDocuments({ order: order.id }), 2);
      return;
    }
    assert.equal(saved.response.status, 200);
    const stale = await requestJson(billingUrl, {
      method: 'PUT', headers, body: JSON.stringify({ expectedVersion: billing.version, discount: { value: 1 } }),
    });
    assert.equal(stale.response.status, 409);
    assert.equal(stale.body.code, 'BILLING_CHANGED');
    assert.equal((await Billing.findById(billing.id)).discount.value, 10);
    assert.equal(await Payment.countDocuments({ order: order.id }), 1);
    const bill = taxTreatment === 'inclusive' ? 1153.99 : 1199.24;
    const due = Math.round((bill - 200) * 100) / 100;
    assert.equal(saved.body.data.computed.grandTotal, bill);
    assert.equal(saved.body.data.reservationCredit, 200);
    const queue = await requestJson('/api/bookings/queue/balance-pickup', { headers });
    assert.equal(queue.body.data.find(row => row.orderId === order.id)?.remainingBalance, due);
    const cash = taxTreatment === 'exclusive';
    const tender = cash ? { paymentMethod: 'cash', cashReceived: 1050 } :
      { paymentMethod: 'gcash', amountReceived: due, paymentReference: 'TEST-REFERENCE-123' };
    if (taxTreatment === 'inclusive') {
      const legacyCheckout = await requestJson(billingUrl + '/checkout', {
        method: 'POST', headers, body: JSON.stringify(tender),
      });
      assert.equal(legacyCheckout.response.status, 409);
      assert.equal(legacyCheckout.body.code, 'BILLING_CHANGED');
      assert.equal(await Payment.countDocuments({ order: order.id }), 1);
    }
    const checkout = () => requestJson(billingUrl + '/checkout', {
      method: 'POST', headers, body: JSON.stringify({ ...tender, expectedVersion: saved.body.data.version, expectedBalance: due }),
    });
    const result = await checkout();
    assert.equal(result.response.status, 200, JSON.stringify(result.body));
    const { receipt, paymentId, invoiceNumber } = result.body.data;
    const frozen = receipt.receiptSnapshot;
    assert.equal(frozen.totalPaid, due);
    assert.equal(frozen.invoiceNumber, invoiceNumber);
    assert.equal(frozen.receiptNumber, result.body.data.posInvoiceId);
    assert.notEqual(frozen.receiptNumber, invoiceNumber);
    const posted = await Payment.findById(paymentId);
    assert.equal(String(posted.reviewedBy), sales.id);
    assert.equal(frozen.issuedAt, posted.effectiveAt.toISOString());
    assert.deepEqual(frozen.discountDetails, body.discount);
    assert.equal(frozen.totalReceived, bill);
    assert.equal(frozen.balanceDue, 0);
    assert.equal(frozen.priorPayments, 200);
    assert.equal(frozen.reservationFee, 200);
    assert.equal(frozen.discount, 127.11);
    assert.equal(frozen.discountDetails.reason, body.discount.reason);
    assert.equal(frozen.tax, 45.25);
    assert.equal(frozen.taxTreatment, taxTreatment);
    assert.equal(frozen.lineItems.length, 2);
    assert.equal(frozen.lineItems[1].amount, 271.10);
    assert.equal(frozen.lineItems[1].isAddon, true);
    assert.equal(frozen.staffName, sales.name);
    if (cash) assert.equal(frozen.changeGiven, 50.76);
    else assert.equal(frozen.paymentReference, tender.paymentReference);
    const me = { Authorization: `Bearer ${tokenFor(customer)}` };
    await Service.collection.updateOne({ _id: serviceId }, { $set: { name: 'Replacement', basePrice: 5000 } });
    await User.updateOne({ _id: customer._id }, { $set: { name: 'Changed Customer' } });
    await User.updateOne({ _id: sales._id }, { $set: { name: 'Changed Staff' } });
    await Order.updateOne({ _id: order._id }, { $set: { vehicleModel: 'Changed Vehicle' } });
    const customerReceipt = await requestJson(`/api/payments/my/${paymentId}/receipt`, { headers: me });
    assert.equal(customerReceipt.response.status, 200, JSON.stringify(customerReceipt.body));
    assert.deepEqual(customerReceipt.body.data, frozen);
    const history = await requestJson('/api/payments/my', { headers: me });
    const historyRow = history.body.data.find(row => row.paymentId === paymentId);
    assert.equal(historyRow.receiptNumber, frozen.receiptNumber);
    assert.deepEqual(historyRow.taxSummary,
      frozen.summaryRows.find(row => /tax/i.test(row.label)));
    assert.equal(history.body.data.find(row => row.transactionType === 'reservation_fee').taxSummary, undefined);
    const invoice = await requestJson(`/api/invoices/${invoiceNumber}`, { headers });
    assert.deepEqual(invoice.body.data.snapshot.settlement, frozen);
    const pdf = await fetch(`${baseUrl}/api/invoices/${invoiceNumber}/pdf`, { headers });
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    const buffer = Buffer.from(await pdf.arrayBuffer());
    assert.match(buffer.toString('latin1'), /Cumulative payments received/);
    assert.ok(buffer.includes(Buffer.from(invoiceNumber)));
    assert.ok(buffer.includes(Buffer.from(frozen.receiptNumber)));
    const reloaded = await requestJson(billingUrl, { headers });
    assert.equal(reloaded.body.data.downpayment, 200);
    assert.deepEqual(reloaded.body.data.settlement, frozen);
    const replay = await checkout();
    assert.deepEqual(replay.body.data.receipt.receiptSnapshot, frozen);
    assert.equal(await Payment.countDocuments({ order: order.id }), 2);
    const stranger = await seedUser('customer');
    const denied = await requestJson(`/api/payments/my/${paymentId}/receipt`, { headers: { Authorization: `Bearer ${tokenFor(stranger)}` } });
    assert.equal(denied.response.status, 404);
    if (process.env.CUSTOMER_PAYMENT_QA_DIR) {
      const fs = await import('node:fs/promises');
      await fs.mkdir(process.env.CUSTOMER_PAYMENT_QA_DIR, { recursive: true });
      await fs.writeFile(`${process.env.CUSTOMER_PAYMENT_QA_DIR}/${taxTreatment}.json`, JSON.stringify(frozen));
      await fs.writeFile(`${process.env.CUSTOMER_PAYMENT_QA_DIR}/${taxTreatment}-invoice.pdf`, buffer);
    }
  });
}

test('the first tax-inclusive billing save does not require a version for a missing bill', async () => {
  const { order, billing } = await seedEligibleOrder();
  await Billing.deleteOne({ _id: billing._id });
  const sales = await seedUser('sales');
  const response = await requestJson(`/api/bookings/${order.id}/billing`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${tokenFor(sales)}` },
    body: JSON.stringify({
      lineItems: [{ name: 'Booked service', unitPrice: 1000, quantity: 1 }],
      taxTreatment: 'inclusive',
      taxVatAmount: 100,
    }),
  });
  if (inclusiveVatEnabled) {
    assert.equal(response.response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data.computed.grandTotal, 1000);
    assert.equal(response.body.data.computed.balanceDue, 800);
  } else {
    assert.equal(response.response.status, 409);
    assert.equal(response.body.code, 'POS_INCLUSIVE_VAT_UNAVAILABLE');
    assert.equal(await Billing.countDocuments({ order: order.id }), 0);
  }
});

test('customer payment initiation preserves legacy invoice allocation and rejects stale inclusive totals', async () => {
  const { order, billing, customer } = await seedEligibleOrder();
  const headers = { Authorization: `Bearer ${tokenFor(customer)}` };
  const body = JSON.stringify({ orderId: order.id, method: 'gcash' });
  await Billing.updateOne({ _id: billing._id }, { taxTreatment: 'inclusive', taxVatAmount: 100 });

  for (const route of ['local', 'stripe/intent', 'stripe/checkout']) {
    const result = await requestJson(`/api/payments/${route}`, { method: 'POST', headers, body });
    assert.equal(result.response.status, 409, JSON.stringify(result.body));
    assert.equal(result.body.code, inclusiveVatEnabled ? 'BILLING_CHANGED' : 'POS_INCLUSIVE_VAT_UNAVAILABLE');
  }
  assert.equal(await Payment.countDocuments({ order: order.id }), 1);
  assert.ok(!(await Order.findById(order.id)).invoiceId);

  await Billing.updateOne({ _id: billing._id }, { $unset: { taxTreatment: '' } });
  const result = await requestJson('/api/payments/local', { method: 'POST', headers, body });
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  const pending = await Payment.findById(result.body.data.paymentId);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.amount, 800);
  assert.equal(pending.invoiceId, (await Order.findById(order.id)).invoiceId);
});

test('partial installment, reservation and final settlement keep distinct applied amounts on retry', async () => {
  const { customer, order } = await seedEligibleOrder();
  const sales = await seedUser('sales');
  const { createVerifiedLedgerPayment } = await import('../services/financialLedger.service.js');
  const { issueOrderPaymentReceipt } = await import('../utils/issuedReceipt.utils.js');
  const partial = await createVerifiedLedgerPayment({
    order, amount: 100, method: 'gcash', actorId: sales._id, paymentReference: 'FIXTURE-PARTIAL',
    issueReceipt: (payment, rows, before) => issueOrderPaymentReceipt(order, sales.name, payment, rows, before),
  });
  const customerHeaders = { Authorization: `Bearer ${tokenFor(customer)}` };
  const staffHeaders = { Authorization: `Bearer ${tokenFor(sales)}` };
  const documentUrl = `/api/payments/${partial.id}/document`;
  const readPartial = () => requestJson(`/api/payments/my/${partial.id}/receipt`, { headers: customerHeaders });
  const issued = (await readPartial()).body.data;
  assert.deepEqual([issued.serviceTotal, issued.priorPayments, issued.totalPaid, issued.totalReceived, issued.balanceDue], [1000, 200, 100, 300, 700]);
  assert.deepEqual((await requestJson(documentUrl, { headers: staffHeaders })).body.data, issued);
  assert.equal((await requestJson(documentUrl, { headers: customerHeaders })).response.status, 403);
  partial.receiptSnapshot = { ...issued, totalPaid: 9999 };
  await partial.save();
  const checkout = key => requestJson(`/api/bookings/${order.id}/billing/checkout`, {
    method: 'POST', headers: { ...staffHeaders, 'Idempotency-Key': key },
    body: JSON.stringify({ paymentMethod: 'cash', cashReceived: 750, expectedBalance: 700 }),
  });
  const results = await Promise.all([checkout('fixture-one'), checkout('fixture-two')]);
  const success = results.find(r => r.response.status === 200);
  assert.ok(success, JSON.stringify(results.map(r => r.body)));
  const finalReceipt = success.body.data.receipt.receiptSnapshot;
  assert.equal(finalReceipt.reservationFee, 200);
  assert.equal(finalReceipt.summaryRows.find(row => row.label === 'Other previous payments').value, 100);
  assert.deepEqual([finalReceipt.totalPaid, finalReceipt.totalReceived, finalReceipt.balanceDue, finalReceipt.changeGiven], [700, 1000, 0, 50]);
  assert.deepEqual((await readPartial()).body.data, issued);
  assert.deepEqual((await checkout('fixture-three')).body.data.receipt.receiptSnapshot, finalReceipt);
  assert.equal(await Payment.countDocuments({ order: order.id }), 3);
  assert.equal(await mongoose.model('InvoiceRecord').countDocuments({ order: order.id }), 1);
});

test('direct POS receipt, billing workspace and invoice share the settled receipt without creating a separate invoice', async () => {
  const { order, customer } = await seedEligibleOrder();
  const staff = await seedUser('sales');
  const headers = { Authorization: `Bearer ${tokenFor(staff)}` };
  const result = await requestJson('/api/payments/pos', { method: 'POST', headers, body: JSON.stringify({
    orderId: order.id, items: [{ name: 'Agreed service', price: 1000, quantity: 1 }],
    discount: { discountType: 'fixed', value: 50, reason: 'Fixture authorization' },
    taxVatAmount: 30, taxTreatment: 'inclusive', downpayment: 200, paymentMethod: 'cash', cashReceived: 800,
  }) });
  if (!inclusiveVatEnabled) {
    assert.equal(result.response.status, 409);
    assert.equal(result.body.code, 'POS_INCLUSIVE_VAT_UNAVAILABLE');
    assert.equal(await Payment.countDocuments({ order: order.id }), 1);
    return;
  }
  assert.ok(result.response.ok, JSON.stringify(result.body));
  const receipt = result.body.data.receipt.receiptSnapshot;
  assert.deepEqual([receipt.serviceTotal, receipt.totalPaid, receipt.changeGiven], [950, 750, 50]);
  const bill = await requestJson(`/api/bookings/${order.id}/billing`, { headers });
  assert.deepEqual(bill.body.data.settlement, receipt);
  const invoice = await requestJson(`/api/invoices/${receipt.receiptNumber}`, { headers });
  assert.deepEqual(invoice.body.data.snapshot.settlement, receipt);
  const history = await requestJson('/api/payments/my', { headers: { Authorization: `Bearer ${tokenFor(customer)}` } });
  assert.ok(history.body.data.find(row => row.receiptNumber === receipt.receiptNumber)?.receiptAvailable);
  assert.equal(await mongoose.model('InvoiceRecord').countDocuments({ order: order.id }), 0);
});

test('completed-work payment uses the approved bill and issues the warranty receipt without external uploads', async t => {
  const { default: axios } = await import('axios');
  let rendered;
  t.mock.method(axios, 'post', async (_url, form) => {
    rendered = form.getBuffer();
    return { data: { secure_url: 'https://fixture.invalid/warranty.pdf', public_id: 'fixture' } };
  });
  const { order, billing } = await seedEligibleOrder({ order: { status: 'completed' } });
  const staff = await seedUser('sales');
  const headers = { Authorization: `Bearer ${tokenFor(staff)}` };
  const base = `/api/bookings/${order.id}`;
  const saved = await requestJson(base + '/billing', { method: 'PUT', headers, body: JSON.stringify({
    lineItems: [{ name: 'Agreed service', unitPrice: 1000, quantity: 1 }],
    discount: { discountType: 'fixed', value: 80, reason: 'Authorized' }, taxTreatment: 'inclusive', taxVatAmount: 50,
    expectedVersion: billing.version,
  }) });
  if (!inclusiveVatEnabled) {
    assert.equal(saved.response.status, 409);
    await Billing.collection.updateOne({ _id: billing._id }, { $set: { taxTreatment: 'inclusive', taxVatAmount: 50 } });
    const blocked = await requestJson(base + '/pay', { method: 'POST', headers, body: JSON.stringify({
      finalPaymentAmount: 800, expectedVersion: billing.version, paymentMethod: 'cash',
    }) });
    assert.equal(blocked.response.status, 409);
    assert.equal(blocked.body.code, 'POS_INCLUSIVE_VAT_UNAVAILABLE');
    assert.equal(await Payment.countDocuments({ order: order.id }), 1);
    return;
  }
  assert.equal(saved.response.status, 200);
  const pay = amount => requestJson(base + '/pay', { method: 'POST', headers, body: JSON.stringify({
    finalPaymentAmount: amount, expectedVersion: saved.body.data.version, paymentMethod: 'gcash', paymentReference: 'FIXTURE-COMPLETED',
  }) });
  assert.equal((await pay(800)).response.status, 409);
  const completed = await pay(720);
  assert.equal(completed.response.status, 200, JSON.stringify(completed.body));
  const r = completed.body.receiptSnapshot;
  assert.deepEqual([r.serviceTotal, r.totalPaid, r.priorPayments, r.balanceDue, r.tax, r.taxTreatment], [920, 720, 200, 0, 50, 'inclusive']);
  assert.equal(r.paymentReference, 'FIXTURE-COMPLETED');
  assert.equal(r.discountDetails.reason, 'Authorized');
  if (rendered) {
    assert.ok(rendered.includes(Buffer.from('Final Payment Receipt')));
    assert.ok(rendered.includes(Buffer.from('Current payment applied')));
  }
  assert.equal((await pay(720)).response.status, 409);
  assert.equal(await Payment.countDocuments({ order: order.id }), 2);
});


test('legacy issued receipt exposes its recorded zero and shared reference without changing stored data', async () => {
  const { order, customer } = await seedEligibleOrder();
  const snapshot = {
    receiptKind: 'official_service', receiptNumber: 'INV-A4-FIXTURE-LEGACY', transactionNumber: 'INV-FIXTURE-LEGACY',
    staffName: 'sales', tax: 0, taxTreatment: 'exclusive', subtotal: 1000, serviceTotal: 1000,
    customer: { name: customer.name }, vehicle: { description: 'Test vehicle' },
    lineItems: [{ name: 'Booked service', amount: 1000, unitPrice: 1000, quantity: 1 }],
    paymentMethod: 'cash', paymentStatus: 'succeeded',
    totalPaid: 800, totalReceived: 1000, priorPayments: 200, balanceDue: 0,
    summaryRows: [{ label: 'Final service bill', value: 1000 }, { label: 'Remaining balance', value: 0 }],
  };
  const payment = await Payment.create({
    order: order._id, customer: customer._id, invoiceId: snapshot.transactionNumber, amount: 800,
    amountVerified: 800, method: 'cash', status: 'succeeded', transactionType: 'service_balance',
    balanceRemaining: 0, receiptSnapshot: snapshot,
  });
  const response = await requestJson(`/api/payments/my/${payment.id}/receipt`, {
    headers: { Authorization: `Bearer ${tokenFor(customer)}` },
  });
  assert.equal(response.response.status, 200);
  assert.equal(response.body.data.receiptNumber, snapshot.receiptNumber);
  assert.equal(response.body.data.invoiceNumber, snapshot.receiptNumber);
  assert.equal(response.body.data.staffName, '');
  assert.deepEqual(response.body.data.summaryRows[0], { label: 'VAT / tax (zero recorded)', value: 0, negative: false });
  const pdfResponse = await fetch(`${baseUrl}/api/bookings/${order.id}/billing/receipt-pdf`, {
    headers: { Authorization: `Bearer ${tokenFor(customer)}` },
  });
  assert.equal(pdfResponse.status, 200);
  const pdf = Buffer.from(await pdfResponse.arrayBuffer());
  assert.ok(pdf.includes(Buffer.from('VAT / tax')));
  assert.ok(pdf.includes(Buffer.from(snapshot.receiptNumber)));
  assert.deepEqual((await Payment.findById(payment.id).lean()).receiptSnapshot, snapshot);
  if (process.env.CUSTOMER_PAYMENT_QA_DIR) {
    const fs = await import('node:fs/promises');
    await fs.writeFile(`${process.env.CUSTOMER_PAYMENT_QA_DIR}/legacy-zero-tax-receipt.pdf`, pdf);
  }
});
