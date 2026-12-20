export const RETURNING_GREETING_TEMPLATES = [
  (name: string) => `Jumping back in, ${name}?`,
  (name: string) => `Welcome back, ${name}.`,
  (name: string) => `How can I help, ${name}?`,
  (name: string) => `What can I do for your car, ${name}?`,
  (name: string) => `Ready for your next detail, ${name}?`,
] as const;

export const CONCIERGE_PLACEHOLDERS = [
  'Ask me anything about your vehicle...',
  'Which detailing service suits my car?',
  'How much is ceramic coating?',
  'Can you check my appointment?',
  'Help me choose a detailing package...',
  "Track my vehicle's progress...",
  'Can I speak with a Sales Specialist?',
] as const;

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

  // Capitalize all-lowercase names while preserving mixed-case names (e.g. McArthur, DeLaCruz).
  if (firstToken === firstToken.toLowerCase()) {
    return firstToken.charAt(0).toUpperCase() + firstToken.slice(1);
  }
  return firstToken;
}

export interface ResolveWelcomeGreetingInput {
  isAuthenticated?: boolean;
  fullName?: string | null;
  isReturning?: boolean;
  variantIndex?: number;
}

export function resolveWelcomeGreeting({
  isAuthenticated = false,
  fullName,
  isReturning,
  variantIndex = 0,
}: ResolveWelcomeGreetingInput): string {
  if (!isAuthenticated) {
    return 'How can we help with your vehicle?';
  }

  const firstName = extractCustomerFirstName(fullName);
  if (!firstName || isReturning === false) {
    return 'How can I help you today?';
  }

  const count = RETURNING_GREETING_TEMPLATES.length;
  const safeIndex = ((Math.trunc(variantIndex) % count) + count) % count;
  return RETURNING_GREETING_TEMPLATES[safeIndex](firstName);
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
