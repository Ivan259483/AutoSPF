import assert from 'node:assert/strict';
import test from 'node:test';
import AIScan from '../models/aiScan.model.js';
import { clearResponseCache } from '../utils/responseCache.utils.js';

process.env.JWT_SECRET ||= "qc-scan-rejection-test-secret";
process.env.ENCRYPTION_KEY ||= '0123456789abcdef0123456789abcdef';

const { listAiScans, rejectQcAiScan } = await import('../controllers/ai.controller.js');

const scanId = '507f1f77bcf86cd799439011';
const staffId = '507f1f77bcf86cd799439012';
const secondStaffId = '507f1f77bcf86cd799439013';

async function call(handler, request) {
  const response = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
    send() { return this; },
  };
  await handler(request, response);
  return response;
}

test('rejecting a scan invalidates the active list and preserves the first QC decision on retry', async t => {
  clearResponseCache();
  t.after(clearResponseCache);
  const scan = { _id: scanId, modelStatus: 'ready', imageUrls: ['https://example.test/original.jpg'] };
  const remainingScan = { _id: '507f1f77bcf86cd799439014', modelStatus: 'ready' };
  const active = () => scan.qcRejectedAt ? [remainingScan] : [scan, remainingScan];

  const aggregate = t.mock.method(AIScan, 'aggregate', pipeline => {
    assert.deepEqual(pipeline.slice(0, 4), [
      { $match: { qcRejectedAt: null, modelStatus: 'ready' } },
      { $sort: { createdAt: -1 } },
      { $skip: 0 },
      { $limit: 1 },
    ]);
    return { option: async () => active().slice(0, 1).map(doc => ({ ...doc })) };
  });
  t.mock.method(AIScan, 'countDocuments', filter => {
    assert.deepEqual(filter, { qcRejectedAt: null, modelStatus: 'ready' });
    return { maxTimeMS: async () => active().length };
  });
  t.mock.method(AIScan, 'updateOne', async (filter, update) => {
    assert.deepEqual(filter, { _id: scanId, qcRejectedAt: null });
    if (scan.qcRejectedAt) return { matchedCount: 0 };
    Object.assign(scan, update.$set);
    return { matchedCount: 1 };
  });
  t.mock.method(AIScan, 'exists', async () => ({ _id: scanId }));

  const list = () => call(listAiScans, { query: { limit: '1', modelStatus: 'ready' } });
  const reject = id => call(rejectQcAiScan, { params: { scanId }, user: { id } });

  assert.equal((await list()).body.data[0]._id, scanId);
  assert.equal((await list()).headers['X-Response-Cache'], 'HIT');
  assert.equal((await reject(staffId)).statusCode, 204);
  const refreshed = await list();
  assert.equal(refreshed.body.data[0]._id, remainingScan._id);
  assert.equal(refreshed.body.total, 1);
  assert.equal(aggregate.mock.callCount(), 2);

  const firstRejectedAt = scan.qcRejectedAt;
  assert.ok(firstRejectedAt instanceof Date);
  assert.equal((await reject(secondStaffId)).statusCode, 204);
  assert.equal(scan.qcRejectedAt, firstRejectedAt);
  assert.equal(scan.qcRejectedBy, staffId);
  assert.deepEqual(scan.imageUrls, ['https://example.test/original.jpg']);
});

test('rejecting an invalid ID or an unknown scan returns an error', async t => {
  const update = t.mock.method(AIScan, 'updateOne', async () => ({ matchedCount: 0 }));
  t.mock.method(AIScan, 'exists', async () => null);
  const reject = id => call(rejectQcAiScan, { params: { scanId: id }, user: { id: staffId } });

  assert.equal((await reject('invalid')).statusCode, 400);
  assert.equal(update.mock.callCount(), 0);
  assert.equal((await reject(scanId)).statusCode, 404);
});
