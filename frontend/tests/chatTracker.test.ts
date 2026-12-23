import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePrivateLookup } from '../src/lib/chat-tracker.ts';

const code = 'ASPF-260526-EC78';

test('ordinary tracker turns stay on the common chat path, even during private verification', () => {
    for (const step of ['idle', 'reference', 'fallbackReference', 'fallbackPhone'] as const) {
        for (const message of ['Track my vehicle progress', 'Ok thanks', 'No thanks', 'Ok', 'cancel',
            'Salamat po', 'Wag na', 'How much for a 2024 Vios?', 'What services do you offer?', 'Book a slot']) {
            assert.equal(resolvePrivateLookup(step, message, code), null);
        }
    }
    assert.equal(resolvePrivateLookup('reference', code, ''), null);
    assert.equal(resolvePrivateLookup('idle', '09171234567', ''), null);
});

test('no-login tracking requires both a reference and a registered phone candidate', () => {
    assert.equal(resolvePrivateLookup('idle', 'Track without login', '')?.kind, 'requestReference');
    assert.equal(resolvePrivateLookup('reference', "I can't log in", '')?.kind, 'requestReference');
    assert.deepEqual(resolvePrivateLookup('fallbackReference', code, ''), { kind: 'requestPhone', bookingReference: code });
    assert.equal(resolvePrivateLookup('fallbackPhone', '0912', code)?.kind, 'invalidPhone');
    assert.equal(resolvePrivateLookup('fallbackPhone', 'Cancel 09171234567', code), null);
    assert.deepEqual(resolvePrivateLookup('fallbackPhone', '0917 123 4567', code), {
        kind: 'verify', phone: '09171234567', bookingReference: code,
    });
    assert.deepEqual(resolvePrivateLookup('idle', 'Track without login ' + code + ' 09171234567', ''), {
        kind: 'verify', phone: '09171234567', bookingReference: code,
    });
});
