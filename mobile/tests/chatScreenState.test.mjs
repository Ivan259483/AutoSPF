import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONCIERGE_AI_DISCLAIMER,
  CONCIERGE_PLACEHOLDERS,
  extractCustomerFirstName,
  getConciergeDisclaimerCopy,
  resolveWelcomeGreeting,
  shouldShowConciergeWelcome,
  welcomeLayout,
  welcomeSpacing,
} from '../src/utils/concierge-welcome.ts';
import {
  resolveChatSendState,
  resolveChatSubmission,
} from '../src/utils/chat-screen-state.ts';

const welcome = {
  id: 'welcome-1',
  sender: 'assistant',
  metadata: { type: 'concierge_welcome' },
};

test('the example rotation matches the approved native composer', () => {
  assert.deepEqual([...CONCIERGE_PLACEHOLDERS], [
    'Track my vehicle’s progress...',
    'When is my next appointment?',
    'How much is ceramic coating?',
  ]);
});

test('send button is active only for sendable non-whitespace text', () => {
  assert.deepEqual(resolveChatSendState('   ', false), {
    hasText: false,
    disabled: true,
    visuallyActive: false,
  });
  assert.deepEqual(resolveChatSendState(' Ceramic coating ', false), {
    hasText: true,
    disabled: false,
    visuallyActive: true,
  });
  assert.deepEqual(resolveChatSendState('Blocked while loading', true), {
    hasText: true,
    disabled: true,
    visuallyActive: false,
  });
});

test('only the current draft or explicit retry becomes the send payload', () => {
  assert.equal(resolveChatSubmission('draft text', 'SPF packages & pricing'), 'SPF packages & pricing');
  assert.equal(resolveChatSubmission('  typed message  '), 'typed message');
});

test('both server and local welcome records show SPFie', () => {
  assert.equal(shouldShowConciergeWelcome({
    messages: [welcome],
    handoffStatus: 'ai_handling',
    hasError: false,
  }), true);
  assert.equal(shouldShowConciergeWelcome({
    messages: [{ id: 'welcome', sender: 'assistant' }],
    handoffStatus: 'ai_handling',
    hasError: false,
  }), true);
});

test('SPFie hides immediately after the optimistic user message is appended', () => {
  assert.equal(shouldShowConciergeWelcome({
    messages: [welcome, { id: 'user-1', sender: 'user' }],
    handoffStatus: 'ai_handling',
    hasError: false,
  }), false);
});

test('SPFie stays hidden for restored, error, and Sales conversations', () => {
  const restored = [
    welcome,
    { id: 'user-1', sender: 'user' },
    { id: 'assistant-2', sender: 'assistant' },
  ];

  assert.equal(shouldShowConciergeWelcome({
    messages: restored,
    handoffStatus: 'ai_handling',
    hasError: false,
  }), false);
  assert.equal(shouldShowConciergeWelcome({
    messages: [welcome],
    handoffStatus: 'ai_handling',
    hasError: true,
  }), false);
  assert.equal(shouldShowConciergeWelcome({
    messages: [welcome],
    handoffStatus: 'needs_sales',
    hasError: false,
  }), false);
});

test('concierge welcome greeting dynamically formats guest, first-time, and returning users', () => {
  assert.equal(extractCustomerFirstName('Ivan Santos'), 'Ivan');
  assert.equal(extractCustomerFirstName('ashley'), 'Ashley');
  assert.equal(extractCustomerFirstName('user@domain.com'), '');
  assert.equal(resolveWelcomeGreeting(''), 'Ready when you are');
  assert.equal(resolveWelcomeGreeting(extractCustomerFirstName('Harry Lim')), 'Ready when you are, Harry');
  assert.equal(
    getConciergeDisclaimerCopy({ handoffStatus: 'ai_handling' }),
    CONCIERGE_AI_DISCLAIMER,
  );
  assert.equal(shouldShowConciergeWelcome({ messages: [], handoffStatus: 'ai_handling' }), true);
  assert.equal(shouldShowConciergeWelcome({ messages: [welcome], handoffStatus: 'ai_handling' }), true);
  assert.equal(
    shouldShowConciergeWelcome({ messages: [welcome, { id: 'u1', sender: 'user' }], handoffStatus: 'ai_handling' }),
    false,
  );
  assert.equal(shouldShowConciergeWelcome({ messages: [welcome], handoffStatus: 'needs_sales' }), false);
});

test('native welcome geometry matches the reference inside the safe area', () => {
  const { mascotSize, lineHeight, gap, paddingBottom } = welcomeLayout(390, 820, 4, 1, 108);
  const group = mascotSize + gap + lineHeight + paddingBottom + 108;
  const top = 820 - 38 - welcomeSpacing(820, group, 38) - group;
  assert.ok(Math.abs(mascotSize - 86) < 1);
  assert.ok(Math.abs(top + mascotSize / 2 - 303) < 1);
  assert.ok(Math.abs(top + mascotSize + gap + lineHeight / 2 - 383) < 1);
  assert.ok(Math.abs(top + group - 108 - 428) < 1);
});

test('a compact keyboard viewport keeps the input clear of the header', () => {
  for (const height of [225, 310, 370, 420, 568, 720]) {
    const layout = welcomeLayout(320, height, 13, 1.25, 110);
    const hero = layout.showGreeting
      ? layout.lineHeight * 1.25 * 2 + layout.paddingBottom + (layout.mascotSize ? layout.mascotSize + layout.gap : 0)
      : 0;
    const below = welcomeSpacing(height, hero + 110, 43);
    assert.ok(below >= 0);
    assert.ok(height - 43 - 110 - below >= 56);
  }
});
