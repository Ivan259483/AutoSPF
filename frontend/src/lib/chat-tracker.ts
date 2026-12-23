export type TrackerStep = 'idle' | 'reference' | 'fallbackReference' | 'fallbackPhone';

const loginProblem = /\b(?:without|no|can['’]?t|cannot|unable to|di maka|hindi maka)\s*log[\s-]?in\b/i;
const tracking = /\b(?:track(?:er|ing)?|status)\b/i;
const reference = /\bASPF-\d{6}-[A-Z0-9]{4}\b/i;
const phone = /(?:^|[^\d])((?:\+?63|0)?9\d{9})\b/;

// Only the separate no-login verification endpoint needs a local draft.
// All ordinary chat (including interruptions) goes through the same turn handler as mobile.
export function resolvePrivateLookup(step: TrackerStep, message: string, draft: string) {
    const starting = loginProblem.test(message) && (tracking.test(message) || step !== 'idle');
    const active = step === 'fallbackReference' || step === 'fallbackPhone';
    if (!starting && !active) return null;

    const code = message.match(reference)?.[0].toUpperCase();
    const withoutCode = message.replace(reference, '');
    const number = withoutCode.replace(/[().\s-]/g, '').match(phone)?.[1];
    if (!starting) {
        if (/\b(?:cancel|stop|never mind|no thanks|wag na|ayoko|magkano|price|how much|services?|book|schedule|sales|hours)\b/i.test(message)) return null;
        if (!code && !number) {
            if (/^[+\d\s().-]+$/.test(message) && step === 'fallbackPhone') return { kind: 'invalidPhone' } as const;
            return null;
        }
        const words = withoutCode.replace(/[+\d\s().,:-]+/g, ' ').trim().split(' ').filter(Boolean);
        if (!code && number && words.some(word =>
            !/^(actually|sorry|my|the|correct|new|registered|mobile|phone|number|is|should|be|use|ito|po|pala|ko|na|ang)$/i.test(word)
        )) return null;
    }
    const bookingReference = code || (starting ? '' : draft);
    if (!bookingReference) return { kind: 'requestReference' } as const;
    if (!number) return { kind: 'requestPhone', bookingReference } as const;
    return { kind: 'verify', bookingReference, phone: number } as const;
}
