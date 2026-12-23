/**
 * chatbotService — Syncs with backend /api/chatbot endpoints
 *
 * Session strategy:
 *   - Session ID persists per user/device so language and context memory survive app restarts
 *   - Server verifies thread ownership before the persisted ID can be reused
 *   - Logout clears the stored chat session
 *
 * Endpoints:
 *   POST /chat/conversations → start session
 *   POST /chat/message   → send user message, get AI reply
 *   POST /chat/lead      → save name + phone for guest quotes
 *   POST /chat/handoff   → request a human agent
 */

import { apiClient } from '@/services/api/client';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSharedSocket } from '@/hooks/useRealtimeSync';

const CHAT_SESSION_STORAGE_KEY = '@autospf_chat_session_id';
const CHAT_GUEST_KEY_STORAGE_KEY = '@autospf_chat_guest_key';

// ── In-memory mirror of the durable per-user/device session ───────────────────
let _sessionId: string | null = null;
let _guestKey: string | null = null;

let sessionEpoch = 0;
async function getSessionId(): Promise<string> {
  if (!_sessionId) throw new Error('Open a conversation first.');
  return _sessionId;
}

async function setSessionId(sessionId: string): Promise<void> {
  _sessionId = sessionId;
  await AsyncStorage.setItem(CHAT_SESSION_STORAGE_KEY, sessionId);
}

async function getGuestKey(): Promise<string> {
  if (_guestKey) return _guestKey;
  const stored = await AsyncStorage.getItem(CHAT_GUEST_KEY_STORAGE_KEY);
  if (stored) {
    _guestKey = stored;
    return stored;
  }
  _guestKey = `mobile_${Crypto.randomUUID()}`;
  await AsyncStorage.setItem(CHAT_GUEST_KEY_STORAGE_KEY, _guestKey);
  return _guestKey;
}

export type SalesHandoffStatus =
  | 'ai_handling'
  | 'needs_sales'
  | 'in_conversation'
  | 'waiting_customer'
  | 'booking_created'
  | 'unknown'
  | 'resolved'
  | 'converted';

export interface ChatMessageRecord {
  senderId?: string;
  senderName?: string;
  senderAvatarUrl?: string;
  helpful?: boolean;
  clientMessageId?: string;
  handoffOffer?: { eligible: boolean };
  id: string;
  sender: 'user' | 'assistant' | 'sales' | 'system';
  message: string;
  createdAt?: string;
  actionChips?: string[];
  metadata?: Record<string, any>;
}

export interface ChatPreview {
  conversationId: string;
  title: string;
  lastMessagePreview: string;
  unreadForCustomer?: boolean;
  lastMessageAt?: string;
  status: SalesHandoffStatus;
  assignedSalesName?: string;
}
export interface ChatDetails {
  status?: SalesHandoffStatus;
  staffConnected?: boolean;
  shopHours?: {
    configured: boolean;
    isOpenNow: boolean;
    summary: string;
  } | null;
  hasHumanReply?: boolean;
  linkedBookingId?: string | null;
  linkedBookingReference?: string;
  resolutionReason?: string;
  assignedSalesUser?: { name: string; avatarUrl?: string };
  salesReadAt?: string;
  salesDeliveredAt?: string;
  handedOffAt?: string;
  hasFeedback?: boolean;
  reviewStartedAt?: string;
  offerDismissedAt?: string;
  hasOlder?: boolean;
  unreadForCustomer?: boolean;
}
export interface ChatSessionResponse extends ChatDetails {
  sessionId: string;
  conversationId: string;
  status: SalesHandoffStatus;
  leadName?: string;
  leadPhone?: string;
  preferredLanguage?: 'english' | 'tagalog' | 'taglish';
  lastDetectedLanguage?: 'english' | 'tagalog' | 'taglish';
  lastIntent?: string;
  lastTopic?: string;
  lastAnsweredIntent?: string;
  lastVehicleType?: string;
  lastVehicleLabel?: string;
  lastServiceInterest?: string;
  lastPackageInterest?: string;
  lastProtectionGoal?: string;
  conversationContinuityScore?: number;
  onboarding?: {
    status?: 'collecting' | 'submitting' | 'sent' | 'failed';
    step?: 'firstName' | 'lastName' | 'email' | 'phone';
    draft?: {
      firstName?: string;
      lastName?: string;
      email?: string;
      phone?: string;
    };
    missingRequiredFields?: ('first_name' | 'last_name' | 'phone' | 'email')[];
    nextRequiredField?: 'first_name' | 'last_name' | 'phone' | 'email' | null;
    lastError?: string;
    lastSuccessfulStep?: 'firstName' | 'lastName' | 'email' | 'phone' | '';
    lastSubmittedField?: 'firstName' | 'lastName' | 'email' | 'phone' | '';
    lastSubmittedValue?: string;
    lastSubmittedAt?: string;
  } | null;
  messages: ChatMessageRecord[];
}

export interface ChatSendResponse {
  reply: string;
  action?: {
    type: 'open_booking' | 'login_required' | 'handoff' | 'tracker_prompt';
    name?: string;
    serviceName?: string;
  } | null;
  actionChips?: string[];
  leadRequired: boolean;
  metadata?: Record<string, any> | null;
  handoffOffer?: {
    eligible: boolean;
    reason?: string;
  } | null;
}

export interface SalesConversationResponse extends ChatDetails {
  conversationId: string;
  status: SalesHandoffStatus;
  messages: ChatMessageRecord[];
  unreadForCustomer?: boolean;
}

export interface ChatStreamHandlers {
  signal?: AbortSignal;
  clientMessageId?: string;
  onActivity?: (text: string) => void;
  onStart?: (payload: { clientMessageId: string; messageId?: string }) => void;
  onDelta?: (text: string) => void;
}

export const chatbotService = {
  /** Get the current durable session ID */
  async getSessionId(): Promise<string> {
    return getSessionId();
  },

  async getGuestKey(): Promise<string> {
    return getGuestKey();
  },

  async list(before?: string): Promise<{ rows: ChatPreview[]; more: boolean }> {
    const { data } = await apiClient.get('/chat/conversations', {
      params: { guestKey: await getGuestKey(), before },
    });
    return { rows: data.conversations, more: !!data.hasMore };
  },

  async startSession(source = 'mobile', requested?: string): Promise<ChatSessionResponse> {
    const epoch = sessionEpoch;
    const guestKey = await getGuestKey();
    let sessionId = requested || _sessionId || (await AsyncStorage.getItem(CHAT_SESSION_STORAGE_KEY));
    if (!requested && !_sessionId) {
      const { rows: threads } = await this.list();
      sessionId =
        threads.find((row) => row.conversationId === sessionId)?.conversationId || threads[0]?.conversationId;
    }
    if (epoch !== sessionEpoch) throw new Error('Session ended');
    if (!sessionId) return this.startNewConversation(source);
    if (!/^[a-z0-9_-]{1,180}$/i.test(sessionId)) throw new Error('Invalid conversation');
    const { data } = await apiClient.get('/chat/conversations/' + encodeURIComponent(sessionId), {
      params: { guestKey },
    });
    if (epoch !== sessionEpoch || data.conversation?.conversationId !== sessionId)
      throw new Error('Conversation unavailable');
    await setSessionId(sessionId);
    return {
      ...data.conversation,
      hasOlder: data.hasOlder,
      sessionId: data.session?.sessionId || sessionId,
      conversationId: data.conversation?.conversationId || sessionId,
      status: data.conversation?.status || 'unknown',
      leadName: data.session?.leadName,
      leadPhone: data.session?.leadPhone,
      preferredLanguage: data.session?.preferredLanguage,
      lastDetectedLanguage: data.session?.lastDetectedLanguage,
      lastIntent: data.session?.lastIntent,
      lastTopic: data.session?.lastTopic,
      lastAnsweredIntent: data.session?.lastAnsweredIntent,
      lastVehicleType: data.session?.lastVehicleType,
      lastVehicleLabel: data.session?.lastVehicleLabel,
      lastServiceInterest: data.session?.lastServiceInterest,
      lastPackageInterest: data.session?.lastPackageInterest,
      lastProtectionGoal: data.session?.lastProtectionGoal,
      conversationContinuityScore: data.session?.conversationContinuityScore,
      onboarding: data.session?.onboarding || null,
      messages: data.messages || [],
    };
  },

  async startNewConversation(source = 'mobile'): Promise<ChatSessionResponse> {
    const guestKey = await getGuestKey();
    const epoch = sessionEpoch;
    const response = await apiClient.post('/chat/conversations', {
      guestKey,
      source,
    });
    const conversationId = response.data?.conversation?.conversationId;
    if (epoch !== sessionEpoch) throw new Error('Session ended');
    if (!conversationId) throw new Error('Missing conversationId');
    return this.startSession(source, conversationId);
  },

  /** Send a message and receive an AI reply */
  async sendMessage(
    message: string,
    context?: any,
    clientMessageId?: string,
    signal?: AbortSignal,
  ): Promise<ChatSendResponse> {
    const sessionId = await getSessionId();
    const response = await apiClient.post<{ success: boolean } & ChatSendResponse>(
      '/chat/message',
      {
        sessionId,
        message,
        context,
        clientMessageId,
        guestKey: await getGuestKey(),
      },
      { signal },
    );

    return {
      reply: response.data.reply || 'Sorry, I could not process your message.',
      action: response.data.action || null,
      actionChips: response.data.actionChips || [],
      leadRequired: response.data.leadRequired || false,
      metadata: response.data.metadata || null,
      handoffOffer: response.data.handoffOffer || null,
    };
  },

  /** Send a message over Socket.IO and receive streamed token deltas. */
  async sendMessageStream(
    message: string,
    context?: any,
    handlers: ChatStreamHandlers = {},
  ): Promise<ChatSendResponse> {
    const sessionId = await getSessionId();
    const socket = await getSharedSocket();
    const guestKey = await getGuestKey();
    const clientMessageId =
      handlers.clientMessageId || `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    return new Promise((resolve, reject) => {
      let started = false;
      const startTimeout = setTimeout(() => {
        cleanup();
        reject(new Error('Chat stream did not start.'));
      }, 2500);
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error(started ? 'Chat stream timed out.' : 'Chat stream did not start.'));
      }, 20000);

      const matches = (payload: any) => payload?.clientMessageId === clientMessageId;

      const cleanup = () => {
        clearTimeout(startTimeout);
        handlers.signal?.removeEventListener('abort', abort);
        clearTimeout(timeout);
        socket.off('chat:stream:activity', activity);
        socket.off('chat:stream:start', onStart);
        socket.off('chat:stream:delta', onDelta);
        socket.off('chat:stream:done', onDone);
        socket.off('chat:stream:error', onError);
      };

      const onStart = (payload: any) => {
        if (!matches(payload)) return;
        started = true;
        clearTimeout(startTimeout);
        handlers.onStart?.({ clientMessageId, messageId: payload.messageId });
      };

      const onDelta = (payload: any) => {
        if (!matches(payload)) return;
        handlers.onDelta?.(payload.text || '');
      };

      const onDone = (payload: any) => {
        if (!matches(payload)) return;
        cleanup();
        resolve({
          reply: payload.reply || 'Sorry, I could not process your message.',
          action: payload.action || null,
          actionChips: payload.actionChips || [],
          leadRequired: Boolean(payload.leadRequired),
          metadata: payload.metadata || null,
          handoffOffer: payload.handoffOffer || null,
        });
      };

      const onError = (payload: any) => {
        if (!matches(payload)) return;
        cleanup();
        reject(Object.assign(new Error(payload.message || 'Chat stream failed.'), { code: payload.code }));
      };

      const activity = (event: { clientMessageId: string; text: string }) => {
        if (matches(event)) handlers.onActivity?.(event.text);
      };
      const abort = () => {
        cleanup();
        reject(new Error('Generation stopped.'));
      };
      if (handlers.signal?.aborted) return abort();
      handlers.signal?.addEventListener('abort', abort);
      socket.on('chat:stream:activity', activity);
      socket.on('chat:stream:start', onStart);
      socket.on('chat:stream:delta', onDelta);
      socket.on('chat:stream:done', onDone);
      socket.on('chat:stream:error', onError);

      socket.emit('chat:message:stream', { sessionId, message, context, clientMessageId, guestKey });
    });
  },

  /** Save lead info (name + phone) for guest quote requests */
  async saveLead(name: string, phone: string): Promise<{ reply?: string; action?: any }> {
    const sessionId = await getSessionId();
    const response = await apiClient.post<{ success: boolean; reply?: string; action?: any }>('/chat/lead', {
      sessionId,
      name,
      phone,
      guestKey: await getGuestKey(),
    });
    return {
      reply: response.data.reply,
      action: response.data.action,
    };
  },

  async requestHandoff(
    lastMessage?: string,
    contact?: { name: string; phone: string },
  ): Promise<SalesConversationResponse> {
    const sessionId = await getSessionId();
    const guestKey = await getGuestKey();
    const response = await apiClient.post('/chat/handoff', {
      conversationId: sessionId,
      sessionId,
      guestKey,
      source: 'mobile',
      initialMessage: lastMessage,
      lastMessage,
      ...(contact
        ? {
            customerName: contact.name,
            customerPhone: contact.phone,
          }
        : {}),
    });
    return {
      conversationId: response.data.conversation.conversationId,
      ...response.data.conversation,
      hasOlder: response.data.hasOlder,
      status: response.data.conversation.status,
      unreadForCustomer: response.data.conversation.unreadForCustomer,
      messages: response.data.messages || [],
    };
  },

  async welcomeActions(): Promise<{ vehicle?: string; hasActiveVisit?: boolean; isReturning?: boolean }> {
    return (await apiClient.get('/chat/welcome-actions')).data;
  },

  async stopReply(conversationId: string, clientMessageId: string) {
    const { data } = await apiClient.post('/chat/message/stop', {
      conversationId,
      clientMessageId,
      guestKey: await getGuestKey(),
    });
    return Boolean(data.stopped);
  },

  async readPhoto(conversationId: string, messageId: string): Promise<string> {
    const { data } = await apiClient.post(
      '/chat/conversations/' +
        encodeURIComponent(conversationId) +
        '/photos/' +
        encodeURIComponent(messageId),
      { guestKey: await getGuestKey() },
    );
    return data.image;
  },

  async sendPhoto(
    conversationId: string,
    uri: string,
    caption: string,
    id: string,
    progress: (percent: number) => void,
  ) {
    const form = new FormData();
    form.append('guestKey', await getGuestKey());
    form.append('clientMessageId', id);
    form.append('caption', caption);
    form.append('photo', { uri, type: 'image/jpeg', name: 'vehicle.jpg' } as unknown as Blob);
    await apiClient.post('/chat/conversations/' + encodeURIComponent(conversationId) + '/photos', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: ({ loaded, total }) => {
        if (total) progress(Math.round((100 * loaded) / total));
      },
    });
  },

  async getSalesConversation(before?: string): Promise<SalesConversationResponse> {
    const conversationId = await getSessionId();
    const guestKey = await getGuestKey();
    const response = await apiClient.get(`/chat/conversations/${conversationId}/messages`, {
      params: { guestKey, before },
    });
    return {
      conversationId,
      ...response.data.conversation,
      hasOlder: response.data.hasOlder,
      status: response.data.conversation.status,
      unreadForCustomer: response.data.conversation.unreadForCustomer,
      messages: response.data.messages || [],
    };
  },

  async sendCustomerMessage(message: string, clientMessageId?: string): Promise<SalesConversationResponse> {
    const conversationId = await getSessionId();
    const guestKey = await getGuestKey();
    await apiClient.post(`/chat/conversations/${conversationId}/messages`, {
      guestKey,
      senderType: 'customer',
      clientMessageId,
      message,
    });
    return this.getSalesConversation();
  },

  async lifecycle(action: string, params: Record<string, unknown> = {}) {
    const base = '/chat/conversations/' + (await getSessionId());
    const body = { guestKey: await getGuestKey(), ...params };
    if (action === 'vote') await apiClient.patch(base + '/messages/' + params.id + '/vote', body);
    else await apiClient.post(base + '/actions/' + action, body);
    return this.getSalesConversation();
  },

  async subscribe(
    id: string,
    refresh: () => void,
    typing: (v: boolean) => void,
    online: (v: boolean) => void,
  ) {
    const guestKey = await getGuestKey();
    const socket = await getSharedSocket();
    let timeout: ReturnType<typeof setTimeout>;
    let last = 0;
    const subscribe = () => socket.emit('chat:subscribe', { conversationId: id, guestKey });
    const connect = () => {
      online(true);
      subscribe();
      refresh();
    };
    const disconnect = () => {
      online(false);
      typing(false);
    };
    const changed = (data: { conversationId: string; event: string }) => {
      if (data.conversationId !== id || data.event === 'summary') return;
      if (['sales', 'transfer', 'cancel', 'resolved'].includes(data.event)) typing(false);
      refresh();
    };
    const onTyping = (data: { conversationId: string; sender: string; active: boolean }) => {
      if (data.conversationId !== id || data.sender !== 'sales') return;
      typing(data.active);
      clearTimeout(timeout);
      timeout = setTimeout(() => typing(false), 3500);
    };
    socket
      .on('connect', connect)
      .on('disconnect', disconnect)
      .on('chat:typing', onTyping)
      .on('chat:changed', changed);
    online(socket.connected);
    if (socket.connected) subscribe();
    return {
      signal(value: string) {
        if (value && Date.now() - last < 1200) return;
        last = Date.now();
        socket.volatile.emit('chat:typing', { conversationId: id, guestKey, active: !!value });
      },
      close() {
        clearTimeout(timeout);
        socket
          .off('connect', connect)
          .off('disconnect', disconnect)
          .off('chat:typing', onTyping)
          .off('chat:changed', changed);
        if (socket.connected) socket.emit('chat:unsubscribe', id);
      },
    };
  },
  async markCustomerRead(messageId?: string, deliveredOnly = false): Promise<void> {
    const conversationId = await getSessionId();
    const guestKey = await getGuestKey();
    await apiClient.patch(`/chat/conversations/${conversationId}/read`, {
      messageId,
      deliveredOnly,
      guestKey,
    });
  },

  /**
   * Reset session (call on logout so the next user gets a clean session)
   * Both in-memory identifiers and their durable copies are account-bound.
   */
  async clearSession(): Promise<void> {
    sessionEpoch++;
    _sessionId = null;
    _guestKey = null;
    await AsyncStorage.multiRemove([CHAT_SESSION_STORAGE_KEY, CHAT_GUEST_KEY_STORAGE_KEY]);
  },
};
