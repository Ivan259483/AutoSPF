import type {
  ConciergeConversation,
  ConciergeMessage,
  ResolutionReason,
} from './conciergeTypes.ts';

export type ConciergeTurnStage =
  | 'queued'
  | 'accepted_needs_first_reply'
  | 'reply_needed'
  | 'waiting_customer'
  | 'active'
  | 'resolved';

export interface DerivedConciergeTurnState {
  stage: ConciergeTurnStage;
  isRead: boolean;
  isAssigned: boolean;
  hasFirstHumanReply: boolean;
  hasBooking: boolean;
  customerSpokeAfterSales: boolean;
  badgeLabel: string;
  badgeTone: 'amber' | 'orange' | 'blue' | 'violet' | 'emerald' | 'slate';
  nextStepSummary: string;
}

export type ThreadDraftStore = Record<string, string>;

export function getThreadDraft(store: ThreadDraftStore, conversationId?: string | null): string {
  if (!conversationId) return '';
  return store[conversationId] ?? '';
}

export function setThreadDraft(
  store: ThreadDraftStore,
  conversationId: string | null | undefined,
  value: string,
): ThreadDraftStore {
  if (!conversationId) return store;
  if (!value) {
    if (!(conversationId in store)) return store;
    const next = { ...store };
    delete next[conversationId];
    return next;
  }
  if (store[conversationId] === value) return store;
  return { ...store, [conversationId]: value };
}

export function clearThreadDraftIfMatches(
  store: ThreadDraftStore,
  conversationId: string,
  submittedText?: string,
): ThreadDraftStore {
  if (!(conversationId in store)) return store;
  const current = store[conversationId] ?? '';
  if (submittedText !== undefined && current.trim() !== submittedText.trim()) {
    return store;
  }
  const next = { ...store };
  delete next[conversationId];
  return next;
}

export function formatUnassignedWaitAge(handedOffAt?: string, nowMs = Date.now()): string {
  if (!handedOffAt) return 'Just now';
  const parsed = Date.parse(handedOffAt);
  if (!Number.isFinite(parsed)) return 'Just now';
  const elapsedMs = Math.max(0, nowMs - parsed);
  if (elapsedMs < 60_000) return 'Just now';
  const totalMinutes = Math.floor(elapsedMs / 60_000);
  if (totalMinutes < 60) return `${totalMinutes}m waiting`;
  const hours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (hours < 24) {
    return remMinutes > 0 ? `${hours}h ${remMinutes}m waiting` : `${hours}h waiting`;
  }
  return `${Math.floor(hours / 24)}d waiting`;
}

export function formatResolutionReasonLabel(reason?: ResolutionReason | ''): string {
  switch (reason) {
    case 'booking_created':
      return 'Booking created';
    case 'question_answered':
      return 'Question answered';
    case 'customer_declined':
      return 'Customer declined';
    case 'no_response':
      return 'No response';
    case 'duplicate_spam':
      return 'Duplicate / spam';
    case 'other':
      return 'Other';
    default:
      return '';
  }
}

export function deduplicateMessages(
  older: readonly ConciergeMessage[],
  recent: readonly ConciergeMessage[],
): ConciergeMessage[] {
  if (!older.length) return [...recent];
  const seen = new Set<string>();
  const combined: ConciergeMessage[] = [];
  for (const msg of [...older, ...recent]) {
    if (seen.has(msg.id)) continue;
    seen.add(msg.id);
    combined.push(msg);
  }
  return combined;
}

export function deriveConciergeTurnState(
  conversation: ConciergeConversation,
): DerivedConciergeTurnState {
  const isRead = !conversation.unread;
  const isAssigned = Boolean(conversation.assignedSalesId);
  const hasBooking = Boolean(conversation.linkedBookingId);
  const handedOffMs = conversation.handedOffAt ? Date.parse(conversation.handedOffAt) : 0;

  const cycleSalesMessages = conversation.messages.filter((m) => {
    if (m.sender !== 'sales') return false;
    if (!handedOffMs || !m.createdAt) return true;
    return Date.parse(m.createdAt) >= handedOffMs;
  });

  const hasFirstHumanReply = Boolean(
    conversation.hasHumanReply ||
      conversation.firstSalesReplyAt ||
      conversation.lastSalesMessageAt ||
      cycleSalesMessages.length > 0,
  );

  const meaningfulMessages = conversation.messages.filter((m) => m.sender !== 'system');
  const lastMeaningful = meaningfulMessages[meaningfulMessages.length - 1];

  let customerSpokeAfterSales = false;
  if (hasFirstHumanReply) {
    if (meaningfulMessages.length > 0) {
      customerSpokeAfterSales = lastMeaningful?.sender === 'customer';
    } else if (conversation.lastCustomerMessageAt && conversation.lastSalesMessageAt) {
      customerSpokeAfterSales =
        Date.parse(conversation.lastCustomerMessageAt) >
        Date.parse(conversation.lastSalesMessageAt);
    }
  }

  if (conversation.status === 'Resolved') {
    const reasonLabel = formatResolutionReasonLabel(conversation.resolutionReason);
    return {
      stage: 'resolved',
      isRead,
      isAssigned,
      hasFirstHumanReply,
      hasBooking,
      customerSpokeAfterSales: false,
      badgeLabel: 'Resolved',
      badgeTone: 'slate',
      nextStepSummary: hasBooking
        ? `Resolved${reasonLabel ? ` (${reasonLabel})` : ''} · Linked booking preserved.`
        : `Resolved${reasonLabel ? ` · ${reasonLabel}` : ''}. Reopen if the customer needs more help.`,
    };
  }

  if (!isAssigned || conversation.status === 'Needs Sales') {
    return {
      stage: 'queued',
      isRead,
      isAssigned: false,
      hasFirstHumanReply: false,
      hasBooking,
      customerSpokeAfterSales: false,
      badgeLabel: 'Needs Sales',
      badgeTone: 'amber',
      nextStepSummary: 'Accept conversation to claim ownership and send the first reply.',
    };
  }

  if (!hasFirstHumanReply) {
    return {
      stage: 'accepted_needs_first_reply',
      isRead,
      isAssigned: true,
      hasFirstHumanReply: false,
      hasBooking,
      customerSpokeAfterSales: false,
      badgeLabel: 'First reply needed',
      badgeTone: 'orange',
      nextStepSummary: 'Send your first human reply to greet the customer and clarify their concern.',
    };
  }

  if (conversation.status === 'Waiting for Customer' && !customerSpokeAfterSales) {
    return {
      stage: 'waiting_customer',
      isRead,
      isAssigned: true,
      hasFirstHumanReply: true,
      hasBooking,
      customerSpokeAfterSales: false,
      badgeLabel: 'Waiting for customer',
      badgeTone: 'violet',
      nextStepSummary: 'Waiting for the customer to respond.',
    };
  }

  if (customerSpokeAfterSales) {
    return {
      stage: 'reply_needed',
      isRead,
      isAssigned: true,
      hasFirstHumanReply: true,
      hasBooking,
      customerSpokeAfterSales: true,
      badgeLabel: 'Reply needed',
      badgeTone: 'orange',
      nextStepSummary: hasBooking
        ? 'Customer replied — send a follow-up or review the linked booking.'
        : 'Customer replied — respond with details, pricing, or schedule options.',
    };
  }

  if (hasBooking || conversation.status === 'Booking Created') {
    return {
      stage: 'active',
      isRead,
      isAssigned: true,
      hasFirstHumanReply: true,
      hasBooking: true,
      customerSpokeAfterSales: false,
      badgeLabel: 'Booking Created',
      badgeTone: 'emerald',
      nextStepSummary: 'Booking linked — view booking details or resolve once finished.',
    };
  }

  return {
    stage: 'active',
    isRead,
    isAssigned: true,
    hasFirstHumanReply: true,
    hasBooking,
    customerSpokeAfterSales: false,
    badgeLabel: 'In Conversation',
    badgeTone: 'blue',
    nextStepSummary: 'Continue assisting the customer or create a booking when ready.',
  };
}

const PURE_GREETING_RE =
  /^(?:hi+|hello+|hey+|good\s*(?:morning|afternoon|evening)|kumusta|musta|magandang\s*(?:umaga|hapon|gabi)|yo|po|mam|sir|boss)[!.,?\s]*$/i;

const SUBSTANTIVE_TOPIC_RE =
  /\b(?:spf\s*\d+|ceramic|coating|ppf|film|wrap|tint|wash|detail\w*|paint|correction|scratch\w*|swirl\w*|damage|dent|water\s*spot\w*|price\w*|pricing|presyo|magkano|how\s+much|cost|quote|budget|book\w*|appointment\w*|schedul\w*|slot\w*|available|availability|track\w*|status|progress|payment\w*|gcash|pay|refund|invoice|receipt|warranty|pickup|release|plate|toyota|honda|mitsubishi|ford|nissan|mazda|hyundai|kia|suzuki|isuzu|subaru|bmw|mercedes|audi|lexus|porsche|byd|geely|mg|chery|fortuner|vios|hilux|montero|innova|civic|crv|cr-v|wigo|raize|raptor|everest|ranger|terra|navara)\b/i;

const HANDOFF_ONLY_CUE_RE =
  /\b(?:sales|human|huamn|person|agent|staff|representative|specialist|advisor|adviser|manager|employee|someone|anyone|tao|kausap|makausap|handoff|hand\s*off|transfer|escalat\w*|customer\s+service)\b/i;

const SYSTEM_PREVIEW_SET = new Set([
  'chat was escalated from autospf+ ai to sales.',
  'sales joined the conversation.',
  'sales assistance requested.',
  'no messages yet',
]);

export function extractCustomerRequestSummary(conversation: ConciergeConversation): {
  concernText: string;
  concernSpecified: boolean;
} {
  const hasKnownService =
    Boolean(conversation.serviceInterest) &&
    conversation.serviceInterest.toLowerCase() !== 'general inquiry';
  const hasKnownVehicle =
    Boolean(conversation.vehicle) && conversation.vehicle.toLowerCase() !== 'not provided';

  const customerTexts = conversation.messages
    .filter((m) => m.sender === 'customer')
    .map((m) => m.text.trim())
    .filter(Boolean);

  const previewCandidate = conversation.lastMessagePreview?.trim() || '';
  const candidates = customerTexts.length
    ? customerTexts
    : previewCandidate && !SYSTEM_PREVIEW_SET.has(previewCandidate.toLowerCase())
      ? [previewCandidate]
      : [];

  const substantive = [...candidates].reverse().find((text) => {
    if (PURE_GREETING_RE.test(text)) return false;
    if (SUBSTANTIVE_TOPIC_RE.test(text)) return true;
    if (HANDOFF_ONLY_CUE_RE.test(text)) return false;
    return text.split(/\s+/).length >= 4;
  });

  if (substantive) {
    return {
      concernText: substantive,
      concernSpecified: true,
    };
  }

  if (hasKnownService || hasKnownVehicle) {
    const parts = [
      hasKnownService ? conversation.serviceInterest : '',
      hasKnownVehicle ? `for ${conversation.vehicle}` : '',
    ].filter(Boolean);
    return {
      concernText: `Inquiry about ${parts.join(' ')}.`,
      concernSpecified: true,
    };
  }

  return {
    concernText: 'Customer requested a person. Concern not yet specified.',
    concernSpecified: false,
  };
}

const PLATE_TASK_RE =
  /\b(?:book\w*|appointment\w*|schedul\w*|reserv\w*|slot\w*|track\w*|status|progress|plate|plaka|pickup|release|check[- ]?in|drop[- ]?off)\b/i;

export function isPlateRelevantToTask(conversation: ConciergeConversation): boolean {
  if (conversation.linkedBookingId) return true;
  if (conversation.status === 'Booking Created') return true;
  if (conversation.offeredSchedule && conversation.offeredSchedule.length > 0) return true;
  const combinedCustomerText = [
    ...conversation.messages.filter((m) => m.sender === 'customer').map((m) => m.text),
    conversation.lastMessagePreview,
    conversation.aiSummary,
  ].join(' ');
  return PLATE_TASK_RE.test(combinedCustomerText);
}

export function buildAgentGreetingDraft(agentName?: string): string {
  const cleanName = (agentName || '').trim() || 'your specialist';
  return `Hi! Ako si ${cleanName} from AutoSPF+ Sales. Ano po ang maitutulong ko?`;
}
