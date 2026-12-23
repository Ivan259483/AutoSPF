import assert from 'node:assert/strict';
import test from 'node:test';
import { readBudget } from '../services/chatDialogue.service.js';
import { conciseReply, needsVerifiedAnswer } from '../services/chatShopAnswers.service.js';
import { classifyInterruption, classifyTrackerTurn, interruptionReplies, latestRequest } from '../utils/chatTurn.utils.js';

for (const [kind, examples] of Object.entries({
  acknowledge: ['Okay', 'Ok!', 'alright', 'Noted po', 'Sige', 'sige po', 'Got it.'],
  thanks: ['ok thanks', 'Thank you!', 'Salamat', 'Salamat po', 'Maraming salamat po', 'Sige, thank you po!'],
  decline: [
    'No thanks', 'No, thank you.', 'Never mind', 'nevermind', 'cancel', 'cancel tracking', 'stop',
    'Wag na', 'Huwag na po', 'Ayoko na', 'Mamaya na lang', 'Okay na', 'okay na po, salamat',
    'I prefer not to share my phone number', 'Ayoko magbigay ng number', 'Please don’t contact me',
  ],
  booking_help: ['Cancel my appointment', 'Can I cancel a booking?', 'Kanselahin ang booking ko'],
})) {
  test('matches complete turns for ' + kind, () => {
    for (const message of examples) assert.equal(classifyInterruption(message), kind, message);
  });
}

test('local replies follow Filipino cues even in an English thread', () => {
  assert.match(interruptionReplies('thanks', 'Salamat po!', 'english')[0], /walang anuman/i);
  assert.match(interruptionReplies('decline', 'Wag na', 'english')[0], /sige/i);
});

test('courtesy or refusal before a question does not discard the question', () => {
  for (const message of ['Ok, how much is ceramic coating?', 'Thank you, what services do you offer?',
    'Wag na po, magkano ang tint?', 'Salamat po, paano mag-book?', 'I have a 2024 Toyota Vios',
    'Cancel tracking, show me your hours']) {
    assert.equal(classifyInterruption(message), null);
    assert.equal(classifyTrackerTurn(latestRequest(message), 'tracker'), null);
  }
  assert.equal(latestRequest('Cancel tracking, show me your hours'), 'show me your hours');
});

test('reference help requires a question and vague questions require an active tracker', () => {
  assert.equal(classifyTrackerTurn('What is that?', 'decline'), null);
  for (const message of ['What is that?', 'Ano po yun?', 'Saan ko makikita?', 'Where can I find it?']) {
    assert.equal(classifyTrackerTurn(message, 'tracker_paused').kind, 'explain', message);
  }
  assert.equal(classifyTrackerTurn('Where do I find my appointment reference?', 'general').kind, 'explain');
  assert.equal(classifyTrackerTurn('I lost my reference', 'tracker').kind, 'missing');
  assert.equal(classifyTrackerTurn('ASPF-12', 'tracker').kind, 'invalid');
  assert.equal(classifyTrackerTurn('123456', 'tracker').kind, 'invalid');
  assert.equal(classifyTrackerTurn('I don’t know', 'tracker').kind, 'missing');
  assert.equal(classifyTrackerTurn('ASPF-260526-EC78', 'decline').kind, 'reference');
  assert.equal(classifyTrackerTurn('I want to resume tracking', 'decline').kind, 'prompt');
});

test('pauses tolerate informal spelling, and do not swallow the next question', () => {
  for (const text of ['Wait lang', 'Sandali', 'Teka lang', 'Hold on', 'One moment', 'Pag-isipan ko muna',
    'Balikan kita', 'BRB', 'w8 lng po', 'sandale', 'tekaaa lng', 'Pagisipan ko mna', 'let me think about it']) {
    assert.equal(classifyInterruption(text), 'pause', text);
  }
  assert.equal(latestRequest('Wait lang, magkano ang coating?'), 'magkano ang coating?');
  assert.equal(classifyInterruption('How long do I have to wait?'), null);
  assert.equal(classifyInterruption('tnx po'), 'thanks');
  assert.equal(classifyInterruption('slmt'), 'thanks');
});

test('budget recognition keeps years, contact numbers and private references out of price comparisons', () => {
  const pricing = { lastAnsweredIntent: 'budget_question' };
  for (const message of ['2024', 'Vios 2024', 'SPF 101', '09171234567', 'budget 0917 123 4567',
    'ASPF-260526-EC78', 'My OTP is 456789', 'My phone number is 123456']) {
    assert.equal(readBudget(message, pricing), null, message);
  }
  assert.equal(readBudget('10k', {}), null);
  assert.equal(readBudget('Mga 10k lang po', pricing), 10000);
  assert.equal(readBudget('My budget is ₱12,000', {}), 12000);
  assert.equal(readBudget('8k–12k', pricing), 12000);
  assert.equal(readBudget('Budget ko for SPF 101 sa Vios 2024 is 15k', {}), 15000);
});

test('commercial promises require verification and routine care advice stays brief', () => {
  for (const claim of ['Our SPF 80 will prevent spots from forming.', 'May 20% off po.', 'May bakante bukas.',
    'There is a lifetime guarantee.', 'We offer zero-interest instalments.', 'The coating never scratches.']) {
    assert.ok(needsVerifiedAnswer(claim), claim);
  }
  const care = 'Dry the paint after washing. Use a clean microfiber towel.';
  assert.equal(needsVerifiedAnswer(care), false);
  assert.equal(conciseReply(care + ' You can ask for more details.'), care);
  assert.equal(conciseReply('Patuyuin agad. Mag-apply ng wax.', 'Paano iwasan ang water spots?'), 'Patuyuin agad.');
});
