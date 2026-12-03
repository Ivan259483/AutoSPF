import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { LEGACY_USER_ROLE_MAP, normalizeToCanonical, storedRoleValues } from '../constants/roles.js';

test('legacy staff roles retain the same canonical and stored lookup scopes', () => {
  for (const [alias, canonical] of Object.entries(LEGACY_USER_ROLE_MAP)) {
    assert.equal(normalizeToCanonical(alias), canonical);
    assert.ok(storedRoleValues(canonical).includes(alias));
    assert.ok(!storedRoleValues('administrator', 'sales', 'customer').includes(alias));
  }
});

test('normal Render startup preserves stored legacy roles and starts its workers', { timeout: 30_000 }, async (t) => {
  const mongo = await MongoMemoryServer.create({ binary: { version: '7.0.14', downloadDir: '.mongodb-binaries' } });
  t.after(() => mongo.stop());
  const uri = mongo.getUri('production-startup-fixture');
  const client = await MongoClient.connect(uri);
  t.after(() => client.close());
  const db = client.db();
  await db.collection('systemstates').insertOne({ key: 'primary', mode: 'development' });
  const users = db.collection('users');
  await users.insertMany(Object.keys(LEGACY_USER_ROLE_MAP).map((role) => ({ role, email: `${role}@example.test` })));

  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));

  let logs = '';
  const child = spawn(process.execPath, ['server.js'], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      RENDER: 'true',
      LOCAL_ATLAS_SAFE_START: 'true',
      PORT: String(port),
      MONGODB_URI: uri,
      JWT_SECRET: 'isolated-startup-test-jwt',
      ENCRYPTION_KEY: '12345678901234567890123456789012',
      EMAIL_PROVIDER: 'console',
    },
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.kill('SIGTERM');
    await exited;
  });
  child.stdout.on('data', (chunk) => { logs += chunk; });
  child.stderr.on('data', (chunk) => { logs += chunk; });
  let health;
  for (let attempt = 0; attempt < 100 && !health?.ok; attempt++) {
    assert.equal(child.exitCode, null, logs);
    health = await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null);
    if (!health?.ok) await delay(100);
  }
  assert.equal(health?.status, 200, logs);
  assert.match(logs, /Inventory reservation expiry scheduler started/);
  assert.match(logs, /Appointment reminder scheduler started/);
  assert.match(logs, /Quality notification recovery scheduler started/);
  assert.doesNotMatch(logs, /RBAC_MIGRATION/);
  const stored = await users.distinct('role');
  assert.deepEqual(stored.sort(), Object.keys(LEGACY_USER_ROLE_MAP).sort());
});
