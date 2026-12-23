export const CONCIERGE_PLACEHOLDERS = [
  'Track my vehicle’s progress...',
  'When is my next appointment?',
  'How much is ceramic coating?',
] as const;

export const WELCOME_DISCLAIMER = 'AI can make mistakes. Double-check replies.';

export const CONCIERGE_AI_DISCLAIMER =
  'AI responses may contain errors. Confirm important details with our team.';

const GENERIC_NAME_TOKENS = new Set([
  'customer',
  'user',
  'guest',
  'admin',
  'client',
  'member',
  'account',
  'test',
  'anonymous',
]);

export function extractCustomerFirstName(fullName?: string | null): string {
  const raw = typeof fullName === 'string' ? fullName.trim() : '';
  if (!raw || raw.includes('@')) return '';

  const firstToken = raw.split(/\s+/)[0]?.replace(/^[,.\-_'"]+|[,.\-_'"]+$/g, '') || '';
  if (!firstToken || firstToken.length < 2) return '';
  if (!/\p{L}/u.test(firstToken)) return '';
  if (GENERIC_NAME_TOKENS.has(firstToken.toLowerCase())) return '';

  if (firstToken === firstToken.toLowerCase()) {
    return firstToken.charAt(0).toUpperCase() + firstToken.slice(1);
  }
  return firstToken;
}

export function resolveWelcomeGreeting(firstName: string): string {
  return firstName ? `Ready when you are, ${firstName}` : 'Ready when you are';
}

export interface ConciergeWelcomeMessage {
  id?: string;
  sender: string;
  meta?: { type?: string };
  metadata?: Record<string, unknown>;
}

export interface ShouldShowConciergeWelcomeInput {
  messages: readonly ConciergeWelcomeMessage[];
  handoffStatus: string;
  hasError?: boolean;
  leadRequired?: boolean;
  registrationStep?: string;
  trackerStep?: string;
}

export function shouldShowConciergeWelcome({
  messages,
  handoffStatus,
  hasError = false,
  leadRequired = false,
  registrationStep = 'idle',
  trackerStep = 'idle',
}: ShouldShowConciergeWelcomeInput): boolean {
  if (hasError || leadRequired || handoffStatus !== 'ai_handling') {
    return false;
  }
  if (registrationStep !== 'idle' || trackerStep !== 'idle') {
    return false;
  }

  for (const message of messages) {
    if (message.sender === 'user' || message.sender === 'sales' || message.sender === 'system') {
      return false;
    }
    const type = message.meta?.type || (typeof message.metadata?.type === 'string' ? message.metadata.type : undefined);
    const isWelcome =
      message.sender === 'assistant' &&
      (message.id === 'welcome' || type === 'concierge_welcome');
    if (!isWelcome) {
      return false;
    }
  }

  return true;
}

export function getConciergeDisclaimerCopy({
  handoffStatus,
  agentName,
  isClosed,
}: {
  handoffStatus: string;
  agentName?: string;
  isClosed?: boolean;
}): string {
  if (isClosed) return '';
  if (handoffStatus === 'ai_handling') {
    return CONCIERGE_AI_DISCLAIMER;
  }
  if (handoffStatus === 'needs_sales') {
    return 'Connecting you with an AutoSPF+ Sales Specialist.';
  }
  if (agentName) {
    return `Connected with ${agentName}, AutoSPF+ Sales Specialist.`;
  }
  return 'Connected with AutoSPF+ Sales.';
}

// All distances are in native layout points inside the screen's safe area.
export function welcomeLayout(
  width: number,
  height: number,
  nameLength: number,
  fontScale: number,
  cardHeight: number,
) {
  const compact = height <= 440;
  const fontSize = Math.min(width * (nameLength > 4 ? 0.07 : 0.0795), compact ? 30 : 36, height * 0.07);
  const lineHeight = Math.ceil(fontSize * 1.2);
  const gap = Math.min(width * 0.047, height * 0.0225, 22);
  const paddingBottom = Math.min(width * 0.067, height * 0.032, 30);
  // Leave room for the toolbar, a wrapped greeting, and the footer before
  // allocating space to the mascot, especially with landscape keyboards.
  const room = height - (compact ? 56 : 64) - cardHeight - 20 - 18 * fontScale - paddingBottom;
  const scaledLine = lineHeight * Math.min(fontScale, 1.4);
  const available = room - scaledLine * 2 - gap - 12;
  const size = Math.min(width * 0.22, height * 0.14, 104, available);
  return {
    fontSize,
    lineHeight,
    gap,
    paddingBottom,
    mascotSize: height > 320 && size >= 36 ? size : 0,
    showGreeting: room >= scaledLine * (nameLength > 8 || fontScale > 1 ? 2 : 1) + 4,
  };
}

// The sticky footer already moves with the keyboard. Center the measured
// group inside the remaining space, 1.5% above the safe-area midpoint.
export function welcomeSpacing(height: number, groupHeight: number, footerHeight: number) {
  'worklet';
  const centered = height * 0.515 - groupHeight / 2 - footerHeight;
  const topLimit = height - (height <= 440 ? 56 : 64) - groupHeight - footerHeight - 8;
  return Math.max(0, Math.min(centered, topLimit));
}
