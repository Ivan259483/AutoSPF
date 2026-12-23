import React, { useState, useRef, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  TextInput,
  AppState,
  Image,
  Modal,
  ScrollView,
  TouchableOpacity,
  useWindowDimensions,
  StyleSheet,
  Keyboard,
  Platform,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  FadeIn,
  cancelAnimation,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  withDelay,
  useAnimatedStyle,
} from 'react-native-reanimated';
import {
  KeyboardChatScrollView,
  KeyboardEvents,
  KeyboardStickyView,
} from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Motion } from '@/constants/motion';
import { chatRows } from '@/utils/chat-presentation';
import { useAuth } from '@/context/AuthContext';
import { PremiumLoader } from '@/components/ui/loading';
import {
  chatbotService,
  type ChatMessageRecord,
  type ChatDetails,
  type ChatPreview,
  type SalesConversationResponse,
  type SalesHandoffStatus,
} from '@/services/api/chatbotService';
import { Haptics } from '@/utils/haptics';
import {
  createLocalChatMessageId,
  resolveChatSendState,
  resolveChatSubmission,
  shouldShowSuggestedChatPrompts,
  SUGGESTED_CHAT_PROMPTS,
} from '@/utils/chat-screen-state';

interface ChatScreenProps {
  initialId?: string;
  onClose: () => void;
}

const ACCENT = '#FF743D';
const CANVAS = '#090A0C';
const GRAPHITE = '#181A1E';
const TEXT = '#F5F5F7';
const SECONDARY = '#A6ABB4';
const HAIRLINE = 'rgba(255,255,255,0.08)';
const LOCAL_WELCOME: ChatMessageRecord = {
  id: 'welcome',
  sender: 'assistant',
  message: 'How can I help?',
};
const PROMPT_ICONS = ['layers-outline', 'calendar-outline', 'locate-outline', 'water-outline'] as const;
const appear = FadeIn.duration(Motion.duration.fast);
const SALES_POLL_INTERVAL_MS = 5_000;
const NEAR_BOTTOM_THRESHOLD = 112;
const COMPOSER_KEYBOARD_GAP = 10;

function TypingDot({ delay }: { delay: number }) {
  const opacity = useSharedValue(0.45);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    opacity.value = withDelay(delay, withRepeat(withTiming(1, { duration: 440 }), -1, true));
    return () => cancelAnimation(opacity);
  }, [delay, opacity, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[s.dot, style]} />;
}

function TypingDots({ label }: { label: string }) {
  return (
    <View accessible accessibilityLabel={label} style={s.dots}>
      {[0, 140, 280].map((delay) => (
        <TypingDot key={delay} delay={delay} />
      ))}
    </View>
  );
}

function Actions({ message, fill }: { message: ChatMessageRecord; fill: (text: string) => void }) {
  if (!message.actionChips?.length) return null;
  return (
    <View style={s.actions}>
      {message.actionChips.map((chip, index) => (
        <TouchableOpacity
          key={index}
          accessibilityRole="button"
          accessibilityHint="Fills the message field"
          onPress={() => fill(chip)}
          style={s.chip}
        >
          <Text style={s.chipLabel}>{chip}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function Introduction({
  welcome,
  send,
  fill,
}: {
  welcome: ChatMessageRecord;
  send: (text: string) => void;
  fill: (text: string) => void;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 660;
  const paired = width - 52 >= 300 * fontScale;
  const local = welcome === LOCAL_WELCOME;
  return (
    <View style={!compact && s.intro}>
      <View style={[s.emblem, compact && s.compactEmblem]} accessible={false}>
        <LinearGradient colors={['#FFB38B', ACCENT, '#D95A2B']} style={s.plusUpright} />
        <LinearGradient
          colors={['#EC602B', '#FFC49C', ACCENT]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={s.plusBar}
        />
        <LinearGradient
          colors={['#CB764F', 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={s.reflection}
        />
      </View>
      <Text
        selectable
        accessibilityRole={local ? 'header' : 'text'}
        style={local ? [s.headline, compact && s.smallHeadline] : s.welcome}
      >
        {welcome.message}
      </Text>
      {local && (
        <Text style={[s.support, compact && s.smallSupport]}>
          Ask about protection, pricing or your next visit.
        </Text>
      )}
      <Actions message={welcome} fill={fill} />
      <View style={[s.prompts, compact && s.compactPrompts]}>
        {SUGGESTED_CHAT_PROMPTS.map((prompt, index) => (
          <TouchableOpacity
            key={prompt}
            accessibilityRole="button"
            accessibilityLabel={`Send suggested message: ${prompt}`}
            activeOpacity={0.72}
            onPress={() => void send(prompt)}
            style={[s.prompt, paired ? s.pairedPrompt : s.singlePrompt]}
          >
            <Ionicons name={PROMPT_ICONS[index]} size={21} color="#CED1D7" />
            <Text style={s.promptLabel}>{prompt}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const Thread = React.memo(function Thread({
  messages,
  fill,
  hidden,
  pendingId,
  details,
  vote,
}: {
  details: ChatDetails;
  vote: (id: string, helpful: boolean) => void;
  hidden: boolean;
  pendingId?: string;
  messages: ChatMessageRecord[];
  fill: (text: string) => void;
}) {
  const reduced = useReducedMotion();
  // The local introduction is presentation only. Keep all server messages verbatim.
  const rows = React.useMemo(() => chatRows(messages.filter((m) => m !== LOCAL_WELCOME)), [messages]);
  const [restoredCount] = useState(rows.length);
  if (hidden) return null;
  return (
    <>
      {rows.map(({ message: m, divider, starts, time }, index) => {
        const outgoing = m.sender === 'user';
        const system = m.sender === 'system';
        const sales = m.sender === 'sales';
        const sender = outgoing
          ? 'You'
          : sales
            ? m.senderName
              ? m.senderName + ' · Sales'
              : 'AutoSPF+ Sales'
            : system
              ? 'System'
              : 'AutoSPF+ AI';
        // Client clocks may lag the server. Only persisted rows can have receipts.
        let receipt = '';
        if (outgoing && m.id === pendingId) {
          receipt = ' · Sending…';
        } else if (outgoing && details.handedOffAt && m.createdAt && /^[a-f0-9]{24}$/i.test(m.id)) {
          const sent = Date.parse(m.createdAt);
          receipt =
            Date.parse(details.salesReadAt || '') >= sent
              ? ' · Read'
              : Date.parse(details.salesDeliveredAt || '') >= sent
                ? ' · Delivered'
                : ' · Sent';
        }
        return (
          <Animated.View
            key={m.id}
            entering={!reduced && index >= restoredCount ? appear : undefined}
            style={index === 0 ? undefined : starts ? s.groupGap : s.messageGap}
          >
            {divider && <Text style={s.date}>{divider}</Text>}
            {starts && (sales || (m.sender === 'assistant' && index > 0)) && (
              <View style={s.byline} accessible={false}>
                {sales && <Ionicons name="headset-outline" size={16} color={SECONDARY} />}
                <Text style={s.bylineText}>{sender}</Text>
              </View>
            )}
            <View style={outgoing ? s.outgoing : undefined}>
              <Text
                selectable
                accessibilityLiveRegion="none"
                accessibilityLabel={outgoing ? `You, ${m.message}` : undefined}
                style={system ? s.system : s.body}
              >
                {m.metadata?.type === 'sales_joined' && m.senderName
                  ? m.senderName + ' joined the conversation.'
                  : m.message}
              </Text>
            </View>
            <Actions message={m} fill={fill} />
            {time && (
              <Text style={[s.time, outgoing && s.right, system && s.center]}>
                {time}
                {receipt}
              </Text>
            )}
            {m.sender === 'assistant' &&
              m.metadata?.type !== 'concierge_welcome' &&
              /^[a-f0-9]{24}$/i.test(m.id) && (
                <View style={s.byline}>
                  {[true, false].map((helpful) => (
                    <TouchableOpacity
                      key={String(helpful)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: m.helpful === helpful }}
                      accessibilityLabel={helpful ? 'Helpful' : 'Not helpful'}
                      onPress={() => vote(m.id, helpful)}
                      style={s.tool}
                    >
                      <Ionicons
                        name={helpful ? 'thumbs-up-outline' : 'thumbs-down-outline'}
                        color={m.helpful === helpful ? ACCENT : SECONDARY}
                        size={16}
                      />
                    </TouchableOpacity>
                  ))}
                </View>
              )}
          </Animated.View>
        );
      })}
    </>
  );
});

export default function ChatScreen({ onClose, initialId }: ChatScreenProps) {
  const insets = useSafeAreaInsets();
  const { profile, token } = useAuth();
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [showTyping, setShowTyping] = useState(false);
  const [composerHeight, setComposerHeight] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [handoffStatus, setHandoffStatus] = useState<SalesHandoffStatus>('ai_handling');
  const [showConnectToSales, setShowConnectToSales] = useState(false);
  const [showContactCapture, setShowContactCapture] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [handoffBusy, setHandoffBusy] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof KeyboardChatScrollView>>(null);
  const phoneRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const contactLayout = useRef({ form: 0, name: 0, phone: 0 });
  const focusedContact = useRef<'name' | 'phone' | null>(null);
  const sendInFlight = useRef(false);
  const handoffInFlight = useRef(false);
  const bottomInset = useRef(0);
  const { fontScale, height } = useWindowDimensions();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [draftHeight, setDraftHeight] = useState(0);
  const hasInitialized = useRef(false);
  const isNearBottomRef = useRef(true);

  const [details, setDetails] = useState<ChatDetails>({});
  const [threadId, setThreadId] = useState('');
  const [history, setHistory] = useState<ChatPreview[] | null>(null);
  const [moreHistory, setMoreHistory] = useState(false);
  const [query, setQuery] = useState('');
  const [rating, rate] = useState(0);
  const [comment, setComment] = useState('');
  const [retry, setRetry] = useState<ChatMessageRecord | null>(null);
  const [away, setAway] = useState(false);
  const [typing, setTyping] = useState(false);
  const [activity, setActivity] = useState('');
  const [online, setOnline] = useState(false);
  const [failedAvatar, setFailedAvatar] = useState('');
  const live = useRef<Awaited<ReturnType<typeof chatbotService.subscribe>> | null>(null);
  const [revision, refresh] = useState(0);
  const [older, setOlder] = useState<ChatMessageRecord[]>([]);
  const [more, setMore] = useState<boolean>();
  const isHuman = ['needs_sales', 'in_conversation', 'waiting_customer', 'booking_created'].includes(
    handoffStatus,
  );
  const resetView = useCallback(() => {
    setOlder([]);
    setMore(undefined);
    setRetry(null);
    setComment('');
    rate(0);
    setInput('');
    setTyping(false);
    setShowContactCapture(false);
    setAway(false);
  }, []);
  const apply = useCallback((row: SalesConversationResponse) => {
    setDetails(row);
    setMessages(row.messages);
    setHandoffStatus(row.status);
    const latest = [...row.messages].reverse().find((m) => m.sender === 'assistant');
    setShowConnectToSales(
      row.status === 'ai_handling' &&
        !!(latest?.handoffOffer?.eligible || latest?.metadata?.salesHandoffOffer?.eligible) &&
        (!row.offerDismissedAt || Date.parse(latest?.createdAt || '') > Date.parse(row.offerDismissedAt)),
    );
    if (row.status !== 'ai_handling') setShowContactCapture(false);
  }, []);

  // Load session + history
  const initSession = useCallback(
    async (requested?: string) => {
      isNearBottomRef.current = true;
      setLoading(true);
      setError(null);
      try {
        const session = await chatbotService.startSession('mobile', requested);
        resetView();
        apply(session);
        setThreadId(session.conversationId);
        if (profile) {
          setContactName(profile.full_name || '');
          setContactPhone(profile.phone || '');
        }
        setMessages(session.messages.length ? session.messages : [LOCAL_WELCOME]);
      } catch (err) {
        console.warn('Chat init failed:', err);
        if (requested) setThreadId(requested);
        setError('Unable to load this conversation. Please check your connection.');
        setMessages([]);
        setHandoffStatus('unknown');
      } finally {
        setLoading(false);
      }
    },
    [profile, apply, resetView],
  );

  useEffect(() => {
    if (!hasInitialized.current) {
      hasInitialized.current = true;
      void initSession(initialId);
    }
  }, [initSession, initialId]);

  useEffect(() => {
    if (!threadId || handoffStatus === 'unknown') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const sync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!cancelled) refresh((v) => v + 1);
      }, 150);
    };
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    chatbotService
      .subscribe(threadId, sync, setTyping, setOnline)
      .then((connection) => {
        if (cancelled) connection.close();
        else live.current = connection;
      })
      .catch(() => setOnline(false));
    return () => {
      cancelled = true;
      clearTimeout(timer);
      app.remove();
      live.current?.close();
      live.current = null;
    };
  }, [threadId, handoffStatus]);

  useEffect(() => {
    if (
      (handoffStatus === 'ai_handling' && !revision) ||
      handoffStatus === 'unknown' ||
      loading ||
      sending ||
      handoffBusy ||
      retry
    )
      return;
    let cancelled = false;
    let fetching = false;
    const sync = async () => {
      if (fetching || sendInFlight.current || AppState.currentState === 'background') return;
      fetching = true;
      try {
        const row = await chatbotService.getSalesConversation();
        if (cancelled || sendInFlight.current) return;
        apply(row);
        if (row.unreadForCustomer && row.messages.length) {
          await chatbotService.markCustomerRead(
            row.messages[row.messages.length - 1].id,
            !!history || !isNearBottomRef.current || AppState.currentState === 'inactive',
          );
        }
      } catch (err) {
        console.warn('Chat refresh failed:', err);
      } finally {
        fetching = false;
      }
    };
    void sync();
    const timer = setInterval(sync, online ? 45000 : SALES_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [apply, handoffStatus, revision, online, loading, sending, handoffBusy, history, threadId, retry]);

  const perform = async (action: string, body: Record<string, unknown> = {}) => {
    if (handoffInFlight.current || sending) return;
    handoffInFlight.current = true;
    setHandoffBusy(true);
    setError(null);
    try {
      if (action === 'older') {
        const page = await chatbotService.getSalesConversation((older[0] || messages[0])?.id);
        setOlder([...page.messages, ...older]);
        setMore(!!page.hasOlder);
      } else {
        apply(await chatbotService.lifecycle(action, body));
      }
    } catch {
      setError('Unable to update this conversation. Please reload and try again.');
    } finally {
      setHandoffBusy(false);
      handoffInFlight.current = false;
    }
  };
  const openHistory = async (append = false) => {
    Keyboard.dismiss();
    try {
      const page = await chatbotService.list(
        append && history ? history[history.length - 1]?.conversationId : undefined,
      );
      if (!append) setQuery('');
      setMoreHistory(page.more);
      setHistory((current) =>
        append && current
          ? [
              ...current,
              ...page.rows.filter((row) => !current.some((t) => row.conversationId === t.conversationId)),
            ]
          : page.rows,
      );
    } catch {
      setError('Could not load conversation history.');
      setHistory(null);
    }
  };
  const capture = showContactCapture && handoffStatus === 'ai_handling';
  const showSuggestedPrompts =
    !capture &&
    shouldShowSuggestedChatPrompts({
      messages,
      handoffStatus,
      hasError: Boolean(error),
    });

  // The keyboard controller handles interactive movement. Only follow a change
  // in viewport or message height if the reader was already following the end.
  const followEnd = useCallback(() => {
    if (showSuggestedPrompts || !isNearBottomRef.current) return;
    requestAnimationFrame(() => {
      if (isNearBottomRef.current) scrollRef.current?.scrollToEnd({ animated: false });
    });
  }, [showSuggestedPrompts]);

  // For a short viewport or large type, align the focused field just below
  // its label. Native scrolling clamps this to the end when both fields fit.
  const revealContact = useCallback(() => {
    const field = focusedContact.current;
    if (!field) return;
    const layout = contactLayout.current;
    scrollRef.current?.scrollTo({
      y: Math.max(0, layout.form + layout[field] - 28 * fontScale),
      animated: false,
    });
  }, [fontScale]);

  useEffect(() => {
    const subscription = KeyboardEvents.addListener('keyboardDidShow', () => {
      if (capture && focusedContact.current) revealContact();
      else followEnd();
    });
    return () => subscription.remove();
  }, [capture, followEnd, revealContact]);

  const handleMessageScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom =
      contentSize.height + bottomInset.current - layoutMeasurement.height - contentOffset.y;
    const wasNear = isNearBottomRef.current;
    isNearBottomRef.current = distanceFromBottom < NEAR_BOTTOM_THRESHOLD;
    if (wasNear !== isNearBottomRef.current) {
      setAway(!isNearBottomRef.current);
      if (!wasNear) refresh((v) => v + 1);
    }
  }, []);

  const upsertAssistantMessage = useCallback((id: string, message: string, actionChips?: string[]) => {
    setMessages((prev) => {
      const exists = prev.some((m) => m.id === id);
      if (exists) {
        return prev.map((m) =>
          m.id === id ? { ...m, message, actionChips: actionChips ?? m.actionChips } : m,
        );
      }
      return [
        ...prev,
        {
          id,
          sender: 'assistant',
          message,
          createdAt: new Date().toISOString(),
          actionChips,
        },
      ];
    });
  }, []);

  const handleSend = async (explicitMessage?: string, previous?: ChatMessageRecord) => {
    const trimmed = resolveChatSubmission(input, explicitMessage);
    if (sendInFlight.current || !trimmed || sending || loading || handoffBusy) return;
    if ((!isHuman && handoffStatus !== 'ai_handling') || (retry && !previous)) return;

    if (showSuggestedPrompts) isNearBottomRef.current = true;
    sendInFlight.current = true;
    Haptics.primaryPress();
    setInput('');
    setDraftHeight(0);
    setError(null);
    setShowConnectToSales(false);

    // Add user message immediately
    const userMsg: ChatMessageRecord = {
      id: previous?.id || createLocalChatMessageId('user'),
      sender: 'user',
      message: trimmed,
      createdAt: new Date().toISOString(),
    };
    setRetry(null);
    setMessages((prev) => [...prev.filter((m) => m.id !== previous?.id), userMsg]);

    setSending(true);
    setShowTyping(handoffStatus === 'ai_handling');
    try {
      if (isHuman) {
        const conversation = await chatbotService.sendCustomerMessage(trimmed, userMsg.id);
        apply(conversation);
        return;
      }

      const getContextString = await AsyncStorage.getItem('@autospf_latest_scan_context');
      let localAppContext: any = undefined;
      if (getContextString) {
        try {
          localAppContext = JSON.parse(getContextString);
        } catch {}
      }

      const botId = createLocalChatMessageId('bot');
      let response: Awaited<ReturnType<typeof chatbotService.sendMessage>> | null = null;
      let streamStarted = false;
      let streamedReply = '';
      let pendingReply = '';
      let flushTimer: ReturnType<typeof setTimeout> | null = null;

      const flushStream = () => {
        if (!pendingReply) return;
        streamedReply += pendingReply;
        pendingReply = '';
        upsertAssistantMessage(botId, streamedReply);
      };

      try {
        response = await chatbotService.sendMessageStream(trimmed, localAppContext, {
          clientMessageId: userMsg.id,
          onActivity: setActivity,
          onStart: () => {
            streamStarted = true;
          },
          onDelta: (text) => {
            if (!text) return;
            setShowTyping(false);
            pendingReply += text;
            if (!flushTimer) {
              flushTimer = setTimeout(() => {
                flushTimer = null;
                flushStream();
              }, 40);
            }
          },
        });
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        flushStream();
        upsertAssistantMessage(botId, response.reply, response.actionChips);
      } catch (streamErr) {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (streamStarted) {
          setMessages((current) => current.filter((m) => m.id !== botId));
          throw streamErr;
        }

        response = await chatbotService.sendMessage(trimmed, localAppContext, userMsg.id);
        const botMsg: ChatMessageRecord = {
          id: botId,
          sender: 'assistant',
          message: response.reply,
          createdAt: new Date().toISOString(),
          actionChips: response.actionChips,
        };
        setMessages((prev) => [...prev, botMsg]);
      }

      // Handle action intents
      if (!response) {
        throw new Error('Missing chat response.');
      }

      if (response.handoffOffer?.eligible) {
        setShowConnectToSales(true);
      }

      if (response.leadRequired) {
        const leadMsg: ChatMessageRecord = {
          id: createLocalChatMessageId('system'),
          sender: 'system',
          message: 'Please share your name and phone number to continue.',
        };
        setMessages((prev) => [...prev, leadMsg]);
      }
    } catch (err) {
      const failure = err as { code?: string; response?: { status?: number } };
      if (failure.code === 'SALES_HANDOFF_ACTIVE' || failure.response?.status === 409)
        refresh((v) => v + 1);
      else setRetry(userMsg);
    } finally {
      setActivity('');
      sendInFlight.current = false;
      setSending(false);
      setShowTyping(false);
    }
  };

  const completeSalesHandoff = async (contact?: { name: string; phone: string }) => {
    if (handoffInFlight.current || handoffBusy || handoffStatus !== 'ai_handling') return;
    handoffInFlight.current = true;
    setHandoffBusy(true);
    setError(null);
    try {
      const lastMessage = [...messages].reverse().find((message) => message.sender === 'user')?.message;
      const conversation = await chatbotService.requestHandoff(lastMessage, contact);
      apply(conversation);
      setShowConnectToSales(false);
      setShowContactCapture(false);
      await chatbotService.markCustomerRead(conversation.messages[conversation.messages.length - 1]?.id);
    } catch (err: any) {
      Haptics.formSubmitError();
      if (err?.response?.data?.code === 'SALES_CONTACT_REQUIRED') {
        isNearBottomRef.current = true;
        setShowContactCapture(true);
        setError('Please enter your name and a valid Philippine mobile number.');
      } else {
        setError('Unable to connect to AutoSPF+ Sales right now.');
      }
    } finally {
      handoffInFlight.current = false;
      setHandoffBusy(false);
    }
  };

  const handleConnectToSales = () => {
    if (handoffInFlight.current) return;
    const isLoggedIn = Boolean(token || profile?.id);
    if (!isLoggedIn && (!contactName.trim() || !contactPhone.trim())) {
      isNearBottomRef.current = true;
      setShowContactCapture(true);
      return;
    }
    Haptics.primaryPress();
    void completeSalesHandoff(
      isLoggedIn ? undefined : { name: contactName.trim(), phone: contactPhone.trim() },
    );
  };

  const handleContactSubmit = () => {
    if (!contactName.trim() || !contactPhone.trim()) {
      isNearBottomRef.current = true;
      Haptics.formSubmitError();
      setError('Please enter your name and mobile number.');
      return;
    }
    void completeSalesHandoff({
      name: contactName.trim(),
      phone: contactPhone.trim(),
    });
  };

  const handleStartNewChat = async () => {
    isNearBottomRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const session = await chatbotService.startNewConversation('mobile');
      resetView();
      setDetails(session);
      setThreadId(session.conversationId);
      setMessages(session.messages.length ? session.messages : [LOCAL_WELCOME]);
      setHandoffStatus('ai_handling');
      setShowConnectToSales(false);
      setShowContactCapture(false);
      setInput('');
      setDraftHeight(0);
    } catch (err) {
      console.warn('Unable to start a new chat:', err);
      setError('Unable to start a new chat right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = () => {
    Haptics.primaryPress();
    void initSession(threadId || initialId);
  };

  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };

  const handleComposerLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = Math.ceil(event.nativeEvent.layout.height);
    setComposerHeight((currentHeight) => (currentHeight === nextHeight ? currentHeight : nextHeight));
  }, []);

  const isSalesConversation = isHuman;
  const isClosedConversation = handoffStatus === 'resolved' || handoffStatus === 'converted';
  const sendBlocked =
    !!retry ||
    (!isHuman && handoffStatus !== 'ai_handling') ||
    sending ||
    isClosedConversation ||
    handoffBusy ||
    loading;
  const sendState = resolveChatSendState(input, sendBlocked);
  const offer = showConnectToSales && !capture && handoffStatus === 'ai_handling';
  const status = isClosedConversation
    ? 'Conversation resolved'
    : handoffStatus === 'needs_sales'
      ? 'Waiting for Sales'
      : details.reviewStartedAt
        ? 'Reviewing your concern'
        : handoffStatus === 'waiting_customer'
          ? 'Waiting for your reply'
          : handoffStatus === 'booking_created'
            ? 'Booking created'
            : handoffStatus === 'unknown'
              ? 'Status unavailable'
              : handoffStatus === 'in_conversation'
                ? 'Sales representative joined'
                : null;
  const agent = isHuman && handoffStatus !== 'needs_sales' ? details.assignedSalesUser : undefined;
  const bottom = Math.max(insets.bottom, COMPOSER_KEYBOARD_GAP);
  // The list already reserves the measured footer. Only the safe-area portion
  // that collapses above the keyboard needs to be subtracted from its lift.
  const opened = bottom - COMPOSER_KEYBOARD_GAP;
  const line = Math.ceil(23 * fontScale);
  const inputHeight = Math.max(line, Math.min(draftHeight, line * 4));

  return (
    <View
      style={[s.screen, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}
    >
      <Modal visible={history !== null} animationType="none" onRequestClose={() => setHistory(null)}>
        <View
          style={[
            s.screen,
            { paddingTop: insets.top, paddingHorizontal: 20, paddingBottom: insets.bottom },
          ]}
        >
          <View style={s.toolbar}>
            <Text style={[s.title, s.grow]}>Conversations</Text>
            <TouchableOpacity
              style={s.tool}
              accessibilityRole="button"
              accessibilityLabel="Close history"
              onPress={() => setHistory(null)}
            >
              <Ionicons name="close" color={TEXT} size={22} />
            </TouchableOpacity>
          </View>
          <TextInput
            accessibilityLabel="Search conversations"
            placeholder="Search conversations"
            placeholderTextColor={SECONDARY}
            value={query}
            onChangeText={setQuery}
            style={[s.body, { paddingVertical: 12 }]}
          />
          <TouchableOpacity
            style={s.submit}
            accessibilityRole="button"
            onPress={() => {
              setHistory(null);
              void handleStartNewChat();
            }}
          >
            <Text style={s.actionText}>New conversation</Text>
          </TouchableOpacity>
          <ScrollView keyboardShouldPersistTaps="handled">
            {history
              ?.filter((item) =>
                [item.title, item.lastMessagePreview, item.assignedSalesName]
                  .join(' ')
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              )
              .map((item) => (
                <TouchableOpacity
                  key={item.conversationId}
                  accessibilityRole="button"
                  style={{ paddingVertical: 16, borderBottomWidth: 1, borderColor: HAIRLINE }}
                  onPress={() => {
                    setHistory(null);
                    void initSession(item.conversationId);
                  }}
                >
                  <Text style={s.actionText}>
                    {item.unreadForCustomer ? 'New · ' : ''}
                    {item.title}
                  </Text>
                  <Text style={s.notice} numberOfLines={2}>
                    {item.lastMessagePreview}
                  </Text>
                  <Text style={s.time}>
                    {item.assignedSalesName || item.status.replace(/_/g, ' ')}{' '}
                    {item.lastMessageAt && new Date(item.lastMessageAt).toLocaleDateString()}
                  </Text>
                </TouchableOpacity>
              ))}
            {moreHistory && (
              <TouchableOpacity
                accessibilityRole="button"
                style={s.salesLink}
                onPress={() => openHistory(true)}
              >
                <Text style={s.actionText}>Older conversations</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      </Modal>
      <View style={s.toolbar}>
        <TouchableOpacity
          onPress={handleClose}
          style={s.tool}
          accessibilityRole="button"
          accessibilityLabel="Close AI assistant"
        >
          <Ionicons name="chevron-back" size={24} color={TEXT} />
        </TouchableOpacity>
        {agent &&
          (agent.avatarUrl && failedAvatar !== agent.avatarUrl ? (
            <Image
              accessibilityLabel={agent.name}
              style={{ width: 32, height: 32, borderRadius: 16 }}
              source={{ uri: agent.avatarUrl }}
              onError={() => setFailedAvatar(agent.avatarUrl || '')}
            />
          ) : (
            <Text style={s.bylineText}>
              {agent.name
                .split(/\s+/)
                .slice(0, 2)
                .map((word) => word[0])
                .join('')
                .toUpperCase()}
            </Text>
          ))}
        <View style={s.titleBlock}>
          <Text accessibilityRole="header" style={s.title}>
            {agent?.name || (
              <>
                AutoSPF<Text style={s.plus}>+</Text>
                {status ? ' Sales' : ' AI'}
              </>
            )}
          </Text>
          {status && (
            <Text accessibilityLiveRegion="polite" style={s.status}>
              {status}
            </Text>
          )}
        </View>
        <TouchableOpacity
          onPress={() => openHistory()}
          disabled={loading || sending || handoffBusy}
          accessibilityLabel="Conversation history"
          accessibilityRole="button"
          style={s.tool}
        >
          <Ionicons name="time-outline" size={22} color={SECONDARY} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleRetry}
          disabled={loading || sending || handoffBusy}
          style={s.tool}
          accessibilityRole="button"
          accessibilityLabel="Reload conversation"
          accessibilityHint="Reloads the current conversation from AutoSPF+"
          accessibilityState={{ disabled: loading }}
        >
          <Ionicons name="refresh-outline" size={21} color={loading ? '#696E77' : SECONDARY} />
        </TouchableOpacity>
      </View>
      <View style={s.region}>
        {loading ? (
          <View style={s.loading}>
            <TypingDots label="Loading conversation" />
          </View>
        ) : (
          <KeyboardChatScrollView
            ref={scrollRef}
            style={s.region}
            contentContainerStyle={[
              s.content,
              {
                paddingTop: height < 660 ? 12 : 20,
                paddingBottom: composerHeight + (height < 660 ? 12 : 20),
              },
            ]}
            offset={opened}
            keyboardLiftBehavior="whenAtEnd"
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            scrollEventThrottle={16}
            onContentInsetChange={(inset) => {
              bottomInset.current = inset.bottom;
            }}
            onScroll={handleMessageScroll}
            onContentSizeChange={followEnd}
          >
            {showSuggestedPrompts && (
              <Introduction welcome={messages[0]} send={handleSend} fill={setInput} />
            )}
            {(more ?? details.hasOlder) && (
              <TouchableOpacity
                style={s.salesLink}
                disabled={handoffBusy}
                accessibilityRole="button"
                onPress={() => perform('older')}
              >
                <Text style={s.actionText}>Earlier messages</Text>
              </TouchableOpacity>
            )}
            <Thread
              messages={older.length ? [...older, ...messages] : messages}
              fill={setInput}
              hidden={showSuggestedPrompts}
              pendingId={sending && isHuman ? messages[messages.length - 1]?.id : undefined}
              details={details}
              vote={(id, helpful) => perform('vote', { id, helpful })}
            />
            {typing && isHuman && (
              <Text accessibilityLiveRegion="polite" style={s.notice}>
                {agent?.name || 'Sales'} is typing…
              </Text>
            )}
            {retry && !isClosedConversation && (
              <TouchableOpacity
                style={s.salesLink}
                accessibilityRole="button"
                onPress={() => handleSend(retry.message, retry)}
              >
                <Text style={s.error}>Message not sent · Retry</Text>
              </TouchableOpacity>
            )}
            {retry && !isClosedConversation && (
              <TouchableOpacity
                accessibilityRole="button"
                style={s.salesLink}
                onPress={() => {
                  setInput(retry.message);
                  setMessages((current) => current.filter((m) => m.id !== retry.id));
                  setRetry(null);
                }}
              >
                <Text style={s.notice}>Edit message</Text>
              </TouchableOpacity>
            )}
            {offer && (
              <View style={s.groupGap}>
                <TouchableOpacity
                  accessibilityRole="button"
                  style={s.salesLink}
                  onPress={handleConnectToSales}
                >
                  <Text style={s.actionText}>Talk to a Sales Representative</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  style={s.salesLink}
                  onPress={() => perform('continue')}
                >
                  <Text style={s.notice}>Continue with AI</Text>
                </TouchableOpacity>
              </View>
            )}
            {isClosedConversation && details.handedOffAt && !details.hasFeedback && (
              <View style={s.groupGap}>
                <Text style={s.actionText}>How was your experience?</Text>
                <View style={s.byline}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <TouchableOpacity
                      key={n}
                      style={s.tool}
                      accessibilityRole="button"
                      accessibilityLabel={n + ' stars'}
                      onPress={() => rate(n)}
                    >
                      <Ionicons name={rating >= n ? 'star' : 'star-outline'} size={22} color={ACCENT} />
                    </TouchableOpacity>
                  ))}
                </View>
                <TextInput
                  accessibilityLabel="Optional comment"
                  placeholder="Optional comment"
                  placeholderTextColor={SECONDARY}
                  style={[s.body, { paddingVertical: 12 }]}
                  multiline
                  maxLength={1000}
                  value={comment}
                  onChangeText={setComment}
                />
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={!rating || handoffBusy}
                  style={s.submit}
                  onPress={() => perform('feedback', { rating, comment })}
                >
                  <Text style={s.actionText}>Send feedback</Text>
                </TouchableOpacity>
              </View>
            )}
            {handoffStatus === 'resolved' && details.handedOffAt && (
              <TouchableOpacity
                accessibilityRole="button"
                style={s.salesLink}
                onPress={() => perform('reopen')}
              >
                <Text style={s.actionText}>Reopen with Sales</Text>
              </TouchableOpacity>
            )}
            {handoffStatus === 'needs_sales' && (
              <View style={[s.groupGap, { backgroundColor: GRAPHITE, padding: 16, borderRadius: 16 }]}>
                <Text style={s.actionText}>Your request has been sent.</Text>
                <Text style={s.notice}>
                  Sales can review this conversation. You can add details while you wait.
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  style={s.salesLink}
                  onPress={() => inputRef.current?.focus()}
                >
                  <Text style={s.actionText}>Add more details</Text>
                </TouchableOpacity>
              </View>
            )}
            {showTyping && !!activity && <Text style={s.notice}>{activity}</Text>}
            {showTyping && <TypingDots label="AutoSPF+ AI is typing" />}
            {error && !capture && (
              <TouchableOpacity onPress={handleRetry} accessibilityRole="button" style={s.retry}>
                <Text style={s.error}>{error}</Text>
                <Text style={s.actionText}>Retry</Text>
              </TouchableOpacity>
            )}
            {capture && (
              <View
                style={s.form}
                onLayout={(e) => {
                  contactLayout.current.form = e.nativeEvent.layout.y;
                }}
              >
                <Text style={s.formTitle}>Connect to Sales</Text>
                <Text style={s.notice}>Share your contact details with AutoSPF+ Sales.</Text>
                <Text style={s.label}>Name</Text>
                <TextInput
                  accessibilityLabel="Name"
                  onLayout={(e) => {
                    contactLayout.current.name = e.nativeEvent.layout.y;
                  }}
                  onFocus={() => {
                    focusedContact.current = 'name';
                    if (bottomInset.current > 0) revealContact();
                  }}
                  onBlur={() => {
                    focusedContact.current = null;
                  }}
                  value={contactName}
                  onChangeText={setContactName}
                  onSubmitEditing={() => phoneRef.current?.focus()}
                  returnKeyType="next"
                  autoComplete="name"
                  style={s.field}
                  editable={!handoffBusy}
                  keyboardAppearance="dark"
                  selectionColor={ACCENT}
                />
                <Text style={s.label}>Philippine mobile number</Text>
                <TextInput
                  ref={phoneRef}
                  accessibilityLabel="Philippine mobile number"
                  onLayout={(e) => {
                    contactLayout.current.phone = e.nativeEvent.layout.y;
                  }}
                  onFocus={() => {
                    focusedContact.current = 'phone';
                    if (bottomInset.current > 0) revealContact();
                  }}
                  onBlur={() => {
                    focusedContact.current = null;
                  }}
                  value={contactPhone}
                  onChangeText={setContactPhone}
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  placeholder="09XX XXX XXXX"
                  placeholderTextColor={SECONDARY}
                  style={s.field}
                  editable={!handoffBusy}
                  keyboardAppearance="dark"
                  selectionColor={ACCENT}
                />
                {error && (
                  <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.error}>
                    {error}
                  </Text>
                )}
              </View>
            )}
          </KeyboardChatScrollView>
        )}
        <KeyboardStickyView
          onLayout={handleComposerLayout}
          offset={{ opened }}
          style={[s.footer, { paddingBottom: bottom }]}
        >
          {away && (
            <TouchableOpacity
              style={s.salesLink}
              accessibilityRole="button"
              onPress={() => {
                isNearBottomRef.current = true;
                setAway(false);
                followEnd();
              }}
            >
              <Text style={s.notice}>Jump to latest ↓</Text>
            </TouchableOpacity>
          )}
          {handoffStatus === 'needs_sales' && (
            <TouchableOpacity
              accessibilityRole="button"
              disabled={handoffBusy}
              style={s.salesLink}
              onPress={() => perform('cancel')}
            >
              <Text style={s.actionText}>Return to AI</Text>
            </TouchableOpacity>
          )}
          {isClosedConversation ? (
            <TouchableOpacity
              accessibilityRole="button"
              disabled={loading}
              onPress={handleStartNewChat}
              style={s.submit}
            >
              <Text style={s.actionText}>Start New Chat</Text>
            </TouchableOpacity>
          ) : capture ? (
            <View style={s.formActions}>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={handoffBusy}
                style={s.cancel}
                onPress={() => {
                  Keyboard.dismiss();
                  setContactName(profile?.full_name || '');
                  setContactPhone(profile?.phone || '');
                  setShowContactCapture(false);
                  setError(null);
                }}
              >
                <Text style={s.notice}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={handoffBusy}
                style={[s.submit, s.grow]}
                onPress={handleContactSubmit}
              >
                {handoffBusy ? (
                  <PremiumLoader size="small" tone="light" accessibilityLabel="Connecting to Sales" />
                ) : (
                  <Text style={s.actionText}>Continue to Sales</Text>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={s.meta}>
                {handoffStatus === 'ai_handling' && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={handleConnectToSales}
                    disabled={handoffBusy}
                    style={s.salesLink}
                  >
                    <Ionicons name="headset-outline" size={17} color={TEXT} />
                    <Text style={s.actionText}>{handoffBusy ? 'Connecting…' : 'Connect to Sales'}</Text>
                  </TouchableOpacity>
                )}
                <Text style={[s.notice, s.footerNotice]}>
                  {isSalesConversation
                    ? 'Messages are shared with AutoSPF+ Sales.'
                    : 'AI can make mistakes.'}
                </Text>
              </View>
              <View style={s.composer}>
                <TextInput
                  value={input}
                  ref={inputRef}
                  onChangeText={(value) => {
                    setInput(value);
                    if (isHuman) live.current?.signal(value);
                  }}
                  onContentSizeChange={({ nativeEvent }) =>
                    setDraftHeight(Math.ceil(nativeEvent.contentSize.height))
                  }
                  onSubmitEditing={() => void handleSend()}
                  returnKeyType="send"
                  placeholder={isSalesConversation ? 'Message AutoSPF+ Sales…' : 'Ask AutoSPF+…'}
                  placeholderTextColor={SECONDARY}
                  style={[s.input, { height: inputHeight }]}
                  editable={!loading && !handoffBusy}
                  multiline
                  scrollEnabled={draftHeight > line * 4}
                  maxLength={500}
                  keyboardAppearance="dark"
                  selectionColor={ACCENT}
                  accessibilityLabel={
                    isSalesConversation ? 'Message AutoSPF+ Sales' : 'Message AutoSPF+ assistant'
                  }
                />
                <TouchableOpacity
                  onPress={() => void handleSend()}
                  disabled={sendState.disabled}
                  style={s.sendTarget}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel="Send message"
                  accessibilityState={{ disabled: sendState.disabled }}
                >
                  <View style={[s.sendCircle, sendState.visuallyActive && s.sendActive]}>
                    <Ionicons
                      name="arrow-up"
                      size={21}
                      color={sendState.visuallyActive ? CANVAS : SECONDARY}
                    />
                  </View>
                </TouchableOpacity>
              </View>
            </>
          )}
        </KeyboardStickyView>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: CANVAS },
  region: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 58,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderBottomColor: HAIRLINE,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tool: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  titleBlock: { flex: 1, alignItems: 'center' },
  title: { fontSize: 18, lineHeight: 23, fontWeight: '700', color: TEXT, textAlign: 'center' },
  plus: { color: ACCENT },
  status: { color: SECONDARY, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 20 },
  intro: { paddingTop: 24 },
  emblem: { width: 116, height: 26, justifyContent: 'center', marginBottom: 20 },
  compactEmblem: { marginBottom: 8 },
  smallHeadline: { fontSize: 28, lineHeight: 34 },
  smallSupport: { fontSize: 15, lineHeight: 21, marginTop: 4 },
  compactPrompts: { marginTop: 16, gap: 8 },
  plusUpright: { position: 'absolute', left: 10, width: 5, height: 25, borderRadius: 1 },
  plusBar: { width: 25, height: 5, borderRadius: 1 },
  reflection: { position: 'absolute', left: 25, height: 1, width: 90 },
  headline: { color: TEXT, fontSize: 32, lineHeight: 40, fontWeight: '600' },
  support: { color: SECONDARY, fontSize: 16, lineHeight: 24, marginTop: 8 },
  welcome: { color: TEXT, fontSize: 18, lineHeight: 27 },
  prompts: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 28 },
  prompt: { backgroundColor: GRAPHITE, borderRadius: 16, padding: 16, gap: 14 },
  pairedPrompt: { flexBasis: '46%', flexGrow: 1 },
  singlePrompt: {
    width: '100%',
    minHeight: 48,
    paddingVertical: 12,
    alignItems: 'center',
    flexDirection: 'row',
  },
  promptLabel: { color: TEXT, fontWeight: '500', fontSize: 15, lineHeight: 20, flexShrink: 1 },
  groupGap: { marginTop: 20 },
  messageGap: { marginTop: 8 },
  date: { textAlign: 'center', color: SECONDARY, fontSize: 12, lineHeight: 16, marginBottom: 18 },
  byline: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  bylineText: { fontSize: 13, lineHeight: 18, color: SECONDARY, fontWeight: '500', flexShrink: 1 },
  body: { color: TEXT, fontSize: 16, lineHeight: 24 },
  system: { color: SECONDARY, fontSize: 14, lineHeight: 20, textAlign: 'center', paddingHorizontal: 12 },
  outgoing: {
    alignSelf: 'flex-end',
    maxWidth: '83%',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#30231F',
    borderRadius: 19,
    borderBottomRightRadius: 6,
  },
  time: { fontSize: 12, lineHeight: 16, color: SECONDARY, marginTop: 6 },
  right: { textAlign: 'right' },
  center: { textAlign: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12, gap: 8 },
  chip: {
    maxWidth: '100%',
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderColor: '#3A3D43',
    borderWidth: 1,
    borderRadius: 12,
    justifyContent: 'center',
  },
  chipLabel: { color: TEXT, fontWeight: '500', fontSize: 15, lineHeight: 21 },
  dots: { flexDirection: 'row', gap: 5, marginTop: 20, paddingVertical: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: SECONDARY },
  retry: { marginTop: 20, gap: 8, paddingVertical: 8, alignItems: 'flex-start' },
  error: { color: '#FFB39E', fontSize: 15, lineHeight: 21, marginTop: 8 },
  form: { marginTop: 20, gap: 4 },
  formTitle: { color: TEXT, fontWeight: '600', fontSize: 18, lineHeight: 24 },
  label: { color: TEXT, fontSize: 14, lineHeight: 20, fontWeight: '500', marginTop: 8 },
  field: {
    color: TEXT,
    fontSize: 16,
    backgroundColor: GRAPHITE,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 48,
  },
  formActions: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  grow: { flex: 1 },
  cancel: { minHeight: 48, justifyContent: 'center', maxWidth: '35%' },
  submit: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: GRAPHITE,
    padding: 12,
    borderRadius: 14,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: CANVAS,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    paddingHorizontal: 4,
  },
  salesLink: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 8, maxWidth: '100%' },
  actionText: { fontWeight: '600', fontSize: 14, lineHeight: 20, color: TEXT, flexShrink: 1 },
  notice: { color: SECONDARY, fontSize: 13, lineHeight: 18 },
  footerNotice: { fontSize: 12, lineHeight: 16, paddingVertical: 10 },
  composer: {
    backgroundColor: GRAPHITE,
    flexDirection: 'row',
    alignItems: 'flex-end',
    minHeight: 52,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: HAIRLINE,
    paddingLeft: 16,
    paddingRight: 1,
  },
  input: {
    flex: 1,
    marginVertical: 13,
    marginRight: 8,
    padding: 0,
    fontSize: 16,
    lineHeight: 23,
    color: TEXT,
    textAlignVertical: 'top',
    includeFontPadding: false,
  },
  sendTarget: { width: 48, height: 48, marginBottom: 1, alignItems: 'center', justifyContent: 'center' },
  sendCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#303238',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendActive: { backgroundColor: ACCENT },
});
