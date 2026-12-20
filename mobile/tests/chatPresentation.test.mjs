import assert from 'node:assert/strict';
import test from 'node:test';
import { chatRows } from '../src/utils/chat-presentation.ts';

const now = new Date(2026, 11, 20, 12);
const row = (sender, createdAt) => ({ sender, createdAt });

test('local midnight, sender changes and inactivity separate groups, only the last record carries time', () => {
  const rows = chatRows(
    [
      row('assistant', '2026-12-19T23:59:00'),
      row('assistant', '2026-12-20T00:01:00'),
      row('assistant', '2026-12-20T00:05:00'),
      row('sales', '2026-12-20T00:05:00'),
      row('sales', '2026-12-20T00:11:00'),
    ],
    now,
  );
  assert.deepEqual(
    rows.map((r) => r.starts),
    [true, true, false, true, true],
  );
  assert.deepEqual(
    rows.map((r) => Boolean(r.time)),
    [true, false, true, true, true],
  );
  assert.match(rows[0].divider, /2026/);
  assert.deepEqual(
    rows.slice(1).map((r) => r.divider),
    ['Today', null, null, null],
  );
});

test('missing dates never create fabricated metadata or repeat an earlier date', () => {
  const rows = chatRows(
    [
      row('system'),
      row('sales', 'invalid'),
      row('user', now.toISOString()),
      row('user'),
      row('user', now.toISOString()),
    ],
    now,
  );
  assert.deepEqual(
    rows.map((r) => r.divider),
    [null, null, 'Today', null, null],
  );
  assert.deepEqual(
    rows.map((r) => Boolean(r.time)),
    [false, false, true, false, true],
  );
});

test('representative changes end the sender group', () => {
  const rows = chatRows(
    ['one', 'two'].map((senderId) => ({
      sender: 'sales',
      senderId,
      createdAt: '2026-12-19T05:00:00.000Z',
    })),
  );
  assert.equal(rows[1].starts, true);
  assert.ok(rows[0].time);
});

test('chat push and inbox metadata route directly to the authenticated chat screen', async () => {
  const { getNotificationRoute } = await import('../src/utils/notificationNavigation.ts');
  const target = { pathname: '/(screens)/ai-chat', params: { conversationId: 'thread-42' } };
  assert.deepEqual(getNotificationRoute({ actionType: 'chat', actionId: 'thread-42' }), target);
  assert.deepEqual(getNotificationRoute({ data: { kind: 'concierge', actionId: 'thread-42' } }), target);
});
