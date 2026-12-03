import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'fixture-auth-validation-secret';
process.env.ENCRYPTION_KEY = '12345678901234567890123456789012';
const { config } = await import('../config/environment.js');
const { authenticate } = await import('../middleware/auth.middleware.js');
const { default: User } = await import('../models/user.model.js');

async function verify(token) {
  let status;
  let payload;
  const next = () => assert.fail('A rejected or unavailable session cannot reach the route');
  await authenticate({
    method: 'GET',
    headers: { authorization: `Bearer ${token}` },
    systemState: {},
  }, {
    status(value) { status = value; return this; },
    json(value) { payload = value; return this; },
  }, next);
  return { status, payload };
}

test('a MongoDB lookup failure returns a server error without rejecting the JWT', async t => {
  t.mock.method(User, 'findById', () => ({
    select: () => ({ lean: () => Promise.reject(new Error('fixture database unavailable')) }),
  }));
  const token = jwt.sign({ id: '507f1f77bcf86cd799439011' }, config.jwtSecret, { expiresIn: '1h' });
  const result = await verify(token);
  assert.equal(result.status, 500);
});

test('invalid signatures and expired tokens still fail before the account lookup', async t => {
  const lookup = t.mock.method(User, 'findById', () => assert.fail('Unexpected database lookup'));
  const id = '507f1f77bcf86cd799439011';
  assert.equal((await verify(jwt.sign({ id }, 'other-fixture-secret'))).status, 401);
  const expired = await verify(jwt.sign({ id }, config.jwtSecret, { expiresIn: -1 }));
  assert.equal(expired.status, 401);
  assert.equal(expired.payload.code, 'TOKEN_EXPIRED');
  assert.equal(lookup.mock.callCount(), 0);
});
