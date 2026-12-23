let localMessageSequence = 0;

export function resolveChatSubmission(input: string, explicitMessage?: string): string {
  return (explicitMessage ?? input).trim();
}

export function createLocalChatMessageId(prefix: string): string {
  localMessageSequence += 1;
  return `${prefix}-${Date.now()}-${localMessageSequence}`;
}

export function resolveChatSendState(input: string, blocked: boolean) {
  const hasText = input.trim().length > 0;
  const disabled = blocked || !hasText;

  return {
    hasText,
    disabled,
    visuallyActive: hasText && !blocked,
  };
}

// A specific question from the service takes precedence over example text.
export function resolveChatPrompt(message?: { sender: string; metadata?: Record<string, unknown> }) {
  if (message?.sender === 'system') return 'Type your message…';
  if (message?.sender !== 'assistant') return undefined;
  const meta = message.metadata;
  if (meta?.intent === 'tracker') return 'Booking reference';
  if (meta?.onboardingStatus === 'submitting') return 'Securing your setup link...';
  if (meta?.onboardingStatus === 'collecting' || meta?.onboardingStatus === 'failed') {
    switch (meta.onboardingStep) {
      case 'firstName': return 'First name';
      case 'lastName': return 'Last name';
      case 'email': return 'Email address';
      case 'phone': return 'Mobile number';
    }
  }
  return undefined;
}
