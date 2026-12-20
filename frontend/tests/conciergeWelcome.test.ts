import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONCIERGE_AI_DISCLAIMER,
  CONCIERGE_PLACEHOLDERS,
  RETURNING_GREETING_TEMPLATES,
  extractCustomerFirstName,
  getConciergeDisclaimerCopy,
  resolveWelcomeGreeting,
  shouldShowConciergeWelcome,
} from '../src/components/chat/concierge-welcome.ts';

test('extractCustomerFirstName extracts clean dynamic first names without hardcoding', () => {
  assert.equal(extractCustomerFirstName('Ivan Santos'), 'Ivan');
  assert.equal(extractCustomerFirstName('Harry Potter'), 'Harry');
  assert.equal(extractCustomerFirstName('  ashley  reyes '), 'Ashley');
  assert.equal(extractCustomerFirstName('McArthur Cruz'), 'McArthur');
  assert.equal(extractCustomerFirstName('ivan@example.com'), '');
  assert.equal(extractCustomerFirstName('Guest'), '');
  assert.equal(extractCustomerFirstName('Customer'), '');
  assert.equal(extractCustomerFirstName(''), '');
  assert.equal(extractCustomerFirstName(null), '');
});

test('resolveWelcomeGreeting handles guests, first-time customers, and returning customers', () => {
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: false, fullName: 'Ivan Santos' }),
    'How can we help with your vehicle?',
  );
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: true, fullName: 'Ivan Santos', isReturning: false }),
    'How can I help you today?',
  );
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: true, fullName: '', isReturning: true }),
    'How can I help you today?',
  );
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: true, fullName: 'Ivan Santos', isReturning: true, variantIndex: 0 }),
    'Jumping back in, Ivan?',
  );
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: true, fullName: 'Harry Lim', isReturning: true, variantIndex: 1 }),
    'Welcome back, Harry.',
  );
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: true, fullName: 'Ashley Tan', isReturning: true, variantIndex: 2 }),
    'How can I help, Ashley?',
  );
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: true, fullName: 'Marco Diaz', isReturning: true, variantIndex: 3 }),
    'What can I do for your car, Marco?',
  );
  assert.equal(
    resolveWelcomeGreeting({ isAuthenticated: true, fullName: 'Chloe Cruz', isReturning: true, variantIndex: 4 }),
    'Ready for your next detail, Chloe?',
  );
  assert.equal(RETURNING_GREETING_TEMPLATES.length, 5);
});

test('shouldShowConciergeWelcome is true only for fresh AI idle state', () => {
  assert.equal(shouldShowConciergeWelcome({ messages: [], handoffStatus: 'ai_handling' }), true);
  assert.equal(
    shouldShowConciergeWelcome({
      messages: [{ id: 'w1', sender: 'assistant', meta: { type: 'concierge_welcome' } }],
      handoffStatus: 'ai_handling',
    }),
    true,
  );
  assert.equal(
    shouldShowConciergeWelcome({
      messages: [{ id: 'u1', sender: 'user' }],
      handoffStatus: 'ai_handling',
    }),
    false,
  );
  assert.equal(
    shouldShowConciergeWelcome({
      messages: [{ id: 'a1', sender: 'assistant' }],
      handoffStatus: 'ai_handling',
    }),
    false,
  );
  assert.equal(
    shouldShowConciergeWelcome({ messages: [], handoffStatus: 'needs_sales' }),
    false,
  );
  assert.equal(
    shouldShowConciergeWelcome({ messages: [], handoffStatus: 'in_conversation' }),
    false,
  );
  assert.equal(
    shouldShowConciergeWelcome({ messages: [], handoffStatus: 'ai_handling', hasError: true }),
    false,
  );
  assert.equal(
    shouldShowConciergeWelcome({ messages: [], handoffStatus: 'ai_handling', leadRequired: true }),
    false,
  );
  assert.equal(
    shouldShowConciergeWelcome({ messages: [], handoffStatus: 'ai_handling', registrationStep: 'email' }),
    false,
  );
});

test('placeholders and disclaimers match approved copy', () => {
  assert.equal(CONCIERGE_PLACEHOLDERS.length, 7);
  assert.ok(CONCIERGE_PLACEHOLDERS.includes('How much is ceramic coating?'));
  assert.equal(
    getConciergeDisclaimerCopy({ handoffStatus: 'ai_handling' }),
    CONCIERGE_AI_DISCLAIMER,
  );
  assert.equal(
    getConciergeDisclaimerCopy({ handoffStatus: 'needs_sales' }),
    'Connecting you with an AutoSPF+ Sales Specialist.',
  );
  assert.equal(
    getConciergeDisclaimerCopy({ handoffStatus: 'in_conversation', agentName: 'Ivan' }),
    'Connected with Ivan, AutoSPF+ Sales Specialist.',
  );
  assert.equal(
    getConciergeDisclaimerCopy({ handoffStatus: 'resolved', isClosed: true }),
    '',
  );
});
