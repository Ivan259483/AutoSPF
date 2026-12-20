import { useEffect, useState, useRef, useLayoutEffect } from 'react';
import { AutoSpfLogoBadge } from './ConciergeIdentity';
import { ReadAloud, Dictate } from './ChatSpeech';
import { ChatPhoto } from './ChatPhoto';
import {
    Camera,
    ImagePlus,
    Square,
    ChevronRight,
    SquarePen,
} from 'lucide-react';
import type { ChatConversationThread } from './chat-utils';
import {
    X,
    History,
    Plus,
    ArrowDown,
    Star,
    ArrowUp,
    Copy,
    Check,
    ThumbsUp,
    ThumbsDown,
    Maximize2,
    Minimize2,
    User,
    PhoneCall,
    Headset,
    Mail,
    RefreshCw,
    Edit3,
    CheckCircle2,
    ArrowUpRight,
    Car,
    Clock3,
    MapPin,
    ShieldCheck,
} from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

import { Input } from '@/components/ui/input';
import ChatAgentAvatar from './ChatAgentAvatar';
import {
    CONCIERGE_PLACEHOLDERS,
    getConciergeDisclaimerCopy,
} from './concierge-welcome';

import type { ChatRequestStatus } from '@/lib/chat-service';
import {
    formatChatMessageText,
    formatRelativeTime,
    getInitials,
    type ChatAgentIdentity,
    type ChatMessage,
    type PublicTrackerSummary,
    type RegistrationStep,
    type SalesHandoffStatus,
} from './chat-utils';

const EASE = [0.16, 1, 0.3, 1] as const;

function localDate(message?: ChatMessage) {
    if (!message?.createdAt) return;
    const date = new Date(message.createdAt);
    return Number.isFinite(+date) ? date : undefined;
}
function grouped(m: ChatMessage, n?: ChatMessage) {
    const a = localDate(m),
        b = localDate(n);
    return (
        n &&
        m.sender === n.sender &&
        m.senderId === n.senderId &&
        m.senderName === n.senderName &&
        a &&
        b &&
        a.toDateString() === b.toDateString() &&
        Math.abs(+a - +b) < 300000
    );
}
function safeTrackerUrl(value?: string) {
    if (!value) return '';
    try {
        const url = new URL(value, window.location.href);
        return url.origin === window.location.origin && /^https?:$/.test(url.protocol) ? url.href : '';
    } catch {
        return '';
    }
}
function richText(value: string) {
    return value.split(/(\*\*[^*\n]+\*\*|https:\/\/[^\s<>]+)/g).map((part, i) =>
        i % 2 ? (
            part.startsWith('**') ? (
                <strong key={i}>{part.slice(2, -2)}</strong>
            ) : (
                <a className="accent underline" key={i} href={part} target="_blank" rel="noreferrer">
                    {part}
                </a>
            )
        ) : (
            part
        ),
    );
}
const FRIENDLY_HANDOFF_COPY = 'Sales assistance requested.';
const FRIENDLY_SALES_JOINED_COPY = 'AutoSPF+ Sales joined the conversation.';

function getSystemMessageCopy(message: ChatMessage): string {
    if (message.meta?.type === 'sales_handoff' || message.message === 'Chat was escalated from AutoSPF+ AI to Sales.') {
        return FRIENDLY_HANDOFF_COPY;
    }
    if (message.meta?.type === 'sales_joined' || message.message === 'Sales joined the conversation.') {
        return message.senderName ? message.senderName + ' joined the conversation.' : FRIENDLY_SALES_JOINED_COPY;
    }
    return formatChatMessageText(message.message);
}

interface ChatConversationScreenProps {
    isWelcomeMode: boolean;
    welcomeGreeting: string;
    photo?: string;
    progress: number | null;
    photoError: string;
    choosePhoto: (file?: File) => void;
    stop?: () => void;
    authenticated: boolean;
    activity: string;
    onHistory: () => void;
    onMinimize: () => void;
    cancelLead: () => void;
    thread: ChatConversationThread | null;
    action: (name: string, data?: Record<string, unknown>) => Promise<void>;
    typing: boolean;
    offline: boolean;
    hasOlder: boolean;
    away: boolean;
    size: number;
    notice: string;
    onExpand: () => void;
    jump: () => void;
    messages: ChatMessage[];
    input: string;
    inputFocused: boolean;
    chatInputPlaceholder: string;
    isSending: boolean;
    requestStatus: ChatRequestStatus;
    agentIdentity: ChatAgentIdentity;
    handoffStatus: SalesHandoffStatus;
    showConnectToSales: boolean;
    handoffBusy: boolean;
    contactCapturePurpose: 'quote' | 'handoff' | null;
    registrationStep: RegistrationStep;
    registrationEmailSent: string;
    isResendingSetupEmail: boolean;
    leadRequired: boolean;
    leadName: string;
    leadPhone: string;
    currentUserName?: string;
    messagesScrollRef: React.RefObject<HTMLDivElement | null>;
    endRef: React.RefObject<HTMLDivElement | null>;
    inputRef: React.RefObject<HTMLTextAreaElement | null>;
    onMessagesScroll: () => void;
    onMessagesUserScroll: () => void;
    onBack: () => void;
    onClose: () => void;
    onInputChange: (value: string) => void;
    onInputFocus: () => void;
    onInputBlur: () => void;
    onSend: () => void;
    onSuggestionSelect: (message: string) => void;
    onRetryMessage: (messageId: string) => void;
    onLeadNameChange: (value: string) => void;
    onLeadPhoneChange: (value: string) => void;
    onLeadSubmit: () => void;
    onHandoff: () => void;
    onStartNewChat: () => void;
    onResendSetupEmail: () => void;
    onChangeRegistrationEmail: () => void;
}

function TrackerResultCard({ tracker, trackerUrl }: { tracker: PublicTrackerSummary; trackerUrl?: string }) {
    const progress = Math.max(0, Math.min(100, Number(tracker.progressPercent || 0)));
    const assignedNames = tracker.serviceStaffAssignments.map((entry) => entry.name?.trim()).filter(Boolean);
    const teamLabel = assignedNames.length ? assignedNames.join(', ') : 'AutoSPF+ studio team';
    const fullUrl = safeTrackerUrl(trackerUrl);

    return (
        <div className="w-full rounded-2xl bg-[#F7F7F8] text-[#18181B] p-4">
            <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] bg-[#111111] text-white">
                    <ShieldCheck className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#C2410C]">
                        Live tracker verified
                    </p>
                    <h3 className="mt-1 text-[17px] font-bold leading-tight text-[#15171C]">
                        {tracker.currentStageLabel || 'Tracker active'}
                    </h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#6B7280]">
                        {tracker.serviceName} · {tracker.vehicleLabel}
                    </p>
                </div>
            </div>

            <div className="mt-4">
                <div className="mb-2 flex items-center justify-between text-[12px] font-semibold text-[#6B7280]">
                    <span>{progress}% complete</span>
                    <span>{tracker.bookingReference}</span>
                </div>
                <div className="h-2 rounded-full bg-gray-100">
                    <div className="h-2 rounded-full bg-[#C2410C] transition-all" style={{ width: `${progress}%` }} />
                </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 text-[13px] text-[#4B5563]">
                <div className="flex items-center gap-2">
                    <Clock3 className="h-4 w-4 text-[#9CA3AF]" />
                    <span>{tracker.scheduleLabel}</span>
                </div>
                <div className="flex items-center gap-2">
                    <Car className="h-4 w-4 text-[#9CA3AF]" />
                    <span>{teamLabel}</span>
                </div>
                <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-[#9CA3AF]" />
                    <span>Updated {formatRelativeTime(tracker.updatedAt || undefined)}</span>
                </div>
            </div>

            {fullUrl && (
                <button
                    type="button"
                    onClick={() => window.open(fullUrl, '_blank', 'noopener,noreferrer')}
                    className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[15px] bg-[#C2410C] text-[13px] font-bold text-white cursor-pointer"
                >
                    Open full tracker
                    <ArrowUpRight className="h-4 w-4" />
                </button>
            )}
        </div>
    );
}

function TrackerLinkCard({
    trackerUrl,
    reference,
    message,
}: {
    trackerUrl?: string;
    reference?: string;
    message?: string;
}) {
    const url = safeTrackerUrl(trackerUrl) || '/customer/dashboard?section=tracker';

    return (
        <div className="w-full rounded-2xl bg-[#F7F7F8] text-[#18181B] p-4">
            <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] bg-[#111111] text-white">
                    <ShieldCheck className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#C2410C]">Live tracker</p>
                    <h3 className="mt-1 text-[17px] font-bold leading-tight text-[#15171C]">
                        Appointment status ready
                    </h3>
                    {reference && <p className="mt-1 text-[13px] font-semibold text-[#6B7280]">{reference}</p>}
                </div>
            </div>

            {message && (
                <p className="mt-4 whitespace-pre-wrap text-[14px] leading-relaxed text-[#4B5563]">
                    {formatChatMessageText(message)}
                </p>
            )}

            <button
                type="button"
                onClick={() => window.location.assign(url)}
                className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[15px] bg-[#C2410C] text-[13px] font-bold text-white cursor-pointer"
            >
                Open live tracker
                <ArrowUpRight className="h-4 w-4" />
            </button>
        </div>
    );
}

export default function ChatConversationScreen({
    isWelcomeMode,
    welcomeGreeting,
    messages,
    input,
    inputFocused,
    photo,
    progress,
    photoError,
    choosePhoto,
    stop,
    authenticated,
    activity,
    onHistory,
    cancelLead,
    thread,
    action,
    typing,
    offline,
    hasOlder,
    away,
    size,
    notice,
    onExpand,
    jump,
    chatInputPlaceholder,
    isSending,
    requestStatus,
    agentIdentity,
    handoffStatus,
    showConnectToSales,
    handoffBusy,
    contactCapturePurpose,
    registrationStep,
    registrationEmailSent,
    isResendingSetupEmail,
    leadRequired,
    leadName,
    leadPhone,
    messagesScrollRef,
    endRef,
    inputRef,
    onMessagesScroll,
    onMessagesUserScroll,
    onClose,
    onInputChange,
    onInputFocus,
    onInputBlur,
    onSend,
    onSuggestionSelect,
    onRetryMessage,
    onLeadNameChange,
    onLeadPhoneChange,
    onLeadSubmit,
    onHandoff,
    onStartNewChat,
    onResendSetupEmail,
    onChangeRegistrationEmail,
}: ChatConversationScreenProps) {
    const gallery = useRef<HTMLInputElement>(null);
    const camera = useRef<HTMLInputElement>(null);
    const prefersReducedMotion = useReducedMotion();
    const [tools, showTools] = useState(false);
    const [placeholderIndex, setPlaceholderIndex] = useState(0);
    const [rating, rate] = useState(0);
    const [comment, setComment] = useState('');
    const [copied, setCopied] = useState('');

    useEffect(() => {
        showTools(false);
        rate(0);
        setComment('');
        setCopied('');
    }, [thread?.conversationId]);

    useLayoutEffect(() => {
        const el = inputRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = Math.min(132, Math.max(isWelcomeMode ? 52 : 28, el.scrollHeight)) + 'px';
    }, [input, inputRef, isWelcomeMode]);

    const closed = handoffStatus === 'resolved' || handoffStatus === 'converted';
    const waiting = handoffStatus === 'needs_sales';
    const ai = handoffStatus === 'ai_handling';
    const isSalesHandoff = !ai;

    const useRotatingPlaceholder =
        !photo &&
        ai &&
        !closed &&
        registrationStep === 'idle' &&
        chatInputPlaceholder === 'Type your message…';

    useEffect(() => {
        if (!useRotatingPlaceholder || inputFocused || input.length > 0 || prefersReducedMotion) {
            return undefined;
        }
        const timer = window.setInterval(() => {
            setPlaceholderIndex((current) => (current + 1) % CONCIERGE_PLACEHOLDERS.length);
        }, 3600);
        return () => window.clearInterval(timer);
    }, [useRotatingPlaceholder, inputFocused, input.length, prefersReducedMotion]);

    const visibleMessages = messages.filter((msg) => msg.meta?.type !== 'concierge_welcome');

    const canSend =
        !closed &&
        handoffStatus !== 'unknown' &&
        !handoffBusy &&
        !isSending &&
        (!!input.trim() || !!photo) &&
        registrationStep !== 'submitting';
    const reviewing =
        !!thread?.reviewStartedAt &&
        !messages.some(
            (m) => m.sender === 'sales' && Date.parse(m.createdAt || '') >= Date.parse(thread.reviewStartedAt || ''),
        );
    const status = offline
        ? 'Reconnecting…'
        : closed
          ? 'Resolved'
          : waiting
            ? 'Waiting for Sales'
            : handoffStatus === 'unknown'
              ? 'Status unavailable'
              : ai
                ? 'AI Concierge'
                : reviewing
                  ? 'Reviewing your concern'
                  : handoffStatus === 'booking_created'
                    ? 'Booking created'
                    : handoffStatus === 'waiting_customer'
                      ? 'Waiting for your reply'
                      : agentIdentity.kind === 'human'
                        ? 'Sales Specialist'
                        : 'AutoSPF+ Sales';
    const last = visibleMessages[visibleMessages.length - 1];
    const loading =
        (isSending && progress === null && ai && last?.sender === 'user') || registrationStep === 'submitting';
    const copy = async (m: ChatMessage) => {
        try {
            await navigator.clipboard.writeText(m.message);
            setCopied(m.id);
        } catch {
            setCopied('error');
        }
    };

    const disclaimerText = getConciergeDisclaimerCopy({
        handoffStatus,
        agentName: agentIdentity.kind === 'human' ? agentIdentity.displayName : undefined,
        isClosed: closed,
    });

    const activePlaceholder = photo
        ? 'Add a caption…'
        : useRotatingPlaceholder
          ? CONCIERGE_PLACEHOLDERS[placeholderIndex]
          : chatInputPlaceholder;

    const showOverlayPlaceholder = useRotatingPlaceholder && input.length === 0;
    const composerDisabled =
        progress !== null ||
        handoffBusy ||
        registrationStep === 'submitting' ||
        handoffStatus === 'unknown';

    return (
        <div className={`concierge-shell ${isWelcomeMode ? 'is-welcome' : 'is-active'}`}>
            <header className={`concierge-topbar ${isWelcomeMode ? 'floating' : 'docked'}`}>
                <div className="topbar-left">
                    <button
                        type="button"
                        className="floating-icon-btn"
                        onClick={onHistory}
                        aria-label="Conversation history"
                        title="Conversation history"
                        disabled={isSending || handoffBusy}
                    >
                        <History size={18} strokeWidth={1.7} />
                    </button>

                    <AnimatePresence initial={false}>
                        {!isWelcomeMode && (
                            <motion.div
                                key="header-identity"
                                initial={prefersReducedMotion ? false : { opacity: 0, x: -6 }}
                                animate={{ opacity: 1, x: 0 }}
                                exit={prefersReducedMotion ? undefined : { opacity: 0, x: -6 }}
                                transition={{ duration: 0.24, ease: EASE }}
                                className="topbar-identity"
                            >
                                {agentIdentity.kind === 'human' ? (
                                    <ChatAgentAvatar key={agentIdentity.displayName} identity={agentIdentity} size="sm" />
                                ) : (
                                    <AutoSpfLogoBadge
                                        size="sm"
                                        state={
                                            offline
                                                ? 'offline'
                                                : handoffBusy || waiting
                                                  ? 'connecting'
                                                  : loading
                                                    ? 'processing'
                                                    : stop
                                                      ? 'generating'
                                                      : inputFocused
                                                        ? 'listening'
                                                        : 'idle'
                                        }
                                    />
                                )}
                                <div className="min-w-0 flex-1">
                                    <strong className="block truncate">
                                        {agentIdentity.kind === 'human' ? (
                                            agentIdentity.displayName
                                        ) : (
                                            <>
                                                AutoSPF<span className="accent">+</span> {ai ? 'AI' : 'Sales'}
                                            </>
                                        )}
                                    </strong>
                                    <small role="status" className="block truncate">
                                        {status}
                                    </small>
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>

                <div className="floating-pill" role="toolbar" aria-label="Chat controls">
                    <button
                        type="button"
                        onClick={onStartNewChat}
                        disabled={isSending || handoffBusy}
                        aria-label="New conversation"
                        title="New conversation"
                    >
                        <SquarePen size={17} strokeWidth={1.7} />
                    </button>
                    <button
                        type="button"
                        className="desktop-only"
                        onClick={onExpand}
                        aria-label={['Expand', 'Full screen', 'Minimize'][size]}
                        title={['Expand', 'Full screen', 'Minimize'][size]}
                    >
                        {size === 2 ? (
                            <Minimize2 size={17} strokeWidth={1.7} />
                        ) : (
                            <Maximize2 size={17} strokeWidth={1.7} />
                        )}
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close chatbot"
                        title="Close chatbot"
                    >
                        <X size={18} strokeWidth={1.7} />
                    </button>
                </div>
            </header>

            <div className={`concierge-stage ${isWelcomeMode ? 'is-welcome' : 'is-active'}`}>
                <AnimatePresence initial={false} mode="wait">
                    {isWelcomeMode ? (
                        <motion.div
                            key="welcome-hero"
                            initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -14 }}
                            transition={{ duration: 0.26, ease: EASE }}
                            className="welcome-hero"
                        >
                            <AutoSpfLogoBadge
                                size="hero"
                                state={inputFocused ? 'listening' : 'idle'}
                            />
                            <h1 className="welcome-greeting">{welcomeGreeting}</h1>
                        </motion.div>
                    ) : (
                        <motion.div
                            key="conversation-body"
                            initial={prefersReducedMotion ? false : { opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                            transition={{ duration: 0.22, ease: EASE }}
                            className="support-body"
                            ref={messagesScrollRef}
                            data-chat-messages-scroll="true"
                            onScroll={onMessagesScroll}
                            onWheel={onMessagesUserScroll}
                            onTouchMove={onMessagesUserScroll}
                        >
                            {hasOlder && (
                                <button className="chip mt-4" disabled={handoffBusy} onClick={() => action('older')}>
                                    Earlier messages
                                </button>
                            )}
                            {visibleMessages.map((msg, i) => {
                                const mine = msg.sender === 'user';
                                const sales = msg.sender === 'sales';
                                const bot = msg.sender === 'assistant';
                                const date = localDate(msg);
                                const day = date && date.toDateString() !== localDate(visibleMessages[i - 1])?.toDateString();
                                const start = !grouped(msg, visibleMessages[i - 1]);
                                const end = !grouped(msg, visibleMessages[i + 1]);
                                const name = msg.senderName || 'AutoSPF+ Sales';
                                const receipt =
                                    mine && date && /^[a-f0-9]{24}$/i.test(msg.id)
                                        ? Date.parse(thread?.salesReadAt || '') >= +date
                                            ? 'Read'
                                            : Date.parse(thread?.salesDeliveredAt || '') >= +date
                                              ? 'Delivered'
                                              : 'Sent'
                                        : '';
                                return (
                                    <div key={msg.id}>
                                        {day && (
                                            <div className="support-day">
                                                {date.toLocaleDateString(undefined, {
                                                    day: 'numeric',
                                                    month: 'short',
                                                    year: 'numeric',
                                                })}
                                            </div>
                                        )}
                                        {msg.sender === 'system' ? (
                                            <div className="support-info my-3">{getSystemMessageCopy(msg)}</div>
                                        ) : msg.meta?.type === 'tracker_result' && msg.meta.tracker ? (
                                            <TrackerResultCard tracker={msg.meta.tracker} trackerUrl={msg.meta.trackerUrl} />
                                        ) : msg.meta?.type === 'tracker_link' ? (
                                            <TrackerLinkCard
                                                trackerUrl={msg.meta.trackerUrl}
                                                reference={msg.meta.trackerReference}
                                                message={msg.message}
                                            />
                                        ) : (
                                            <article style={{ marginTop: start ? 18 : 6 }}>
                                                {sales && start && (
                                                    <div className="support-meta mb-2">
                                                        <ChatAgentAvatar
                                                            size="sm"
                                                            identity={{
                                                                kind: 'human',
                                                                displayName: name,
                                                                avatarUrl: msg.senderAvatarUrl || '',
                                                                initials: getInitials(name),
                                                            }}
                                                        />
                                                        {name} · Sales Specialist
                                                    </div>
                                                )}
                                                {bot && start && <div className="support-meta mb-1">AutoSPF+ AI</div>}
                                                <div className={'whitespace-pre-wrap ' + (mine ? 'outgoing' : 'reply')}>
                                                    {msg.meta?.type === 'vehicle_photo' && thread && (
                                                        <ChatPhoto thread={thread.conversationId} id={msg.id} />
                                                    )}
                                                    {bot ? richText(msg.message) : msg.message}
                                                </div>
                                                {!!msg.actionChips?.length && ai && (
                                                    <div className="support-actions">
                                                        {msg.actionChips.map((chip) => (
                                                            <button
                                                                key={chip}
                                                                className="chip"
                                                                onClick={() => {
                                                                    onInputChange(chip);
                                                                    inputRef.current?.focus();
                                                                }}
                                                            >
                                                                {chip}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                                {bot && ai && i === visibleMessages.length - 1 && !isSending && (
                                                    <div className="support-actions context">
                                                        {msg.meta?.type === 'damage_advice' && (
                                                            <>
                                                                <button onClick={() => gallery.current?.click()}>
                                                                    <ImagePlus size={16} />
                                                                    Add a photo
                                                                </button>
                                                                <a href="/ar-estimator">
                                                                    Damage scan &amp; AR
                                                                    <ArrowUpRight size={14} />
                                                                </a>
                                                            </>
                                                        )}
                                                        {msg.meta?.type === 'package_options' && (
                                                            <>
                                                                <a href="/services">View packages</a>
                                                                <button onClick={() => onSuggestionSelect('Book an appointment')}>
                                                                    Book a visit
                                                                </button>
                                                            </>
                                                        )}
                                                        {authenticated && msg.meta?.type === 'service_tracking' && (
                                                            <a href="/customer/dashboard?section=tracker">
                                                                Live tracking
                                                                <ArrowUpRight size={14} />
                                                            </a>
                                                        )}
                                                        {authenticated &&
                                                            [
                                                                'reservation_status',
                                                                'appointment_details',
                                                                'service_tracking',
                                                            ].includes(msg.meta?.type || '') && (
                                                                <a href="/customer/dashboard">
                                                                    Booking details
                                                                    <ChevronRight size={14} />
                                                                </a>
                                                            )}
                                                        {authenticated && msg.meta?.type === 'reservation_status' && (
                                                            <a href="/customer/dashboard?section=payments">Payment history</a>
                                                        )}
                                                    </div>
                                                )}
                                                <div className={'support-meta ' + (mine ? 'justify-end' : '')}>
                                                    {end &&
                                                        date?.toLocaleTimeString(undefined, {
                                                            hour: 'numeric',
                                                            minute: '2-digit',
                                                        })}{' '}
                                                    {receipt}
                                                    {msg.delivery?.status === 'sending' && 'Sending…'}
                                                    <span className="support-tools">
                                                        <button aria-label="Copy message" onClick={() => copy(msg)}>
                                                            {copied === msg.id ? <Check size={14} /> : <Copy size={14} />}
                                                        </button>
                                                        {bot && !stop && <ReadAloud text={msg.message} />}
                                                        {bot &&
                                                            /^[a-f0-9]{24}$/i.test(msg.id) &&
                                                            [true, false].map((helpful) => (
                                                                <button
                                                                    key={String(helpful)}
                                                                    disabled={handoffBusy}
                                                                    aria-pressed={msg.helpful === helpful}
                                                                    aria-label={helpful ? 'Helpful' : 'Not helpful'}
                                                                    onClick={() => action('vote', { id: msg.id, helpful })}
                                                                >
                                                                    {helpful ? (
                                                                        <ThumbsUp
                                                                            size={14}
                                                                            fill={
                                                                                msg.helpful === true
                                                                                    ? 'currentColor'
                                                                                    : 'none'
                                                                            }
                                                                        />
                                                                    ) : (
                                                                        <ThumbsDown
                                                                            size={14}
                                                                            fill={
                                                                                msg.helpful === false
                                                                                    ? 'currentColor'
                                                                                    : 'none'
                                                                            }
                                                                        />
                                                                    )}
                                                                </button>
                                                            ))}
                                                    </span>
                                                </div>
                                                {msg.delivery?.status === 'failed' && (
                                                    <div role="alert" className="text-right text-sm">
                                                        {msg.delivery.message || 'Message not sent.'}{' '}
                                                        {msg.delivery.retryable !== false && (
                                                            <button className="chip" onClick={() => onRetryMessage(msg.id)}>
                                                                Retry
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </article>
                                        )}
                                    </div>
                                );
                            })}
                            {handoffBusy && contactCapturePurpose === 'handoff' && (
                                <div role="status" className="working">
                                    Sending your request to Sales…
                                </div>
                            )}
                            {loading && (
                                <div role="status" className="working">
                                    {requestStatus === 'retrying'
                                        ? 'Retrying…'
                                        : registrationStep === 'submitting'
                                          ? 'Preparing your setup link…'
                                          : activity || 'Preparing your answer…'}
                                </div>
                            )}
                            {typing && !ai && !closed && (
                                <div role="status" className="support-info">
                                    {agentIdentity.displayName} is typing…
                                </div>
                            )}
                            {copied === 'error' && <p role="alert">Copy unavailable. Select the text to copy.</p>}
                            {ai && !leadRequired && showConnectToSales && !isSending && (
                                <div className="support-actions choices">
                                    <button className="primary" disabled={handoffBusy} onClick={onHandoff}>
                                        <Headset size={18} />
                                        Connect with a Sales Specialist
                                    </button>
                                    <button disabled={handoffBusy} onClick={() => action('continue')}>
                                        Continue with AI Concierge
                                    </button>
                                </div>
                            )}
                            {waiting && (
                                <section className="handoff-card">
                                    <strong>
                                        <Headset size={19} />
                                        Your request is with Sales
                                    </strong>
                                    <p>
                                        {thread?.staffConnected === false
                                            ? 'No specialist is connected right now. Leave a message and the team can reply here.'
                                            : 'You can keep browsing. A specialist will reply in this conversation.'}
                                    </p>
                                    <div className="support-actions">
                                        <button onClick={() => inputRef.current?.focus()}>
                                            <Plus size={15} />
                                            Add details
                                        </button>
                                        <button onClick={() => gallery.current?.click()}>
                                            <Camera size={16} />
                                            Photo
                                        </button>
                                    </div>
                                    <button className="return-ai" disabled={handoffBusy} onClick={() => action('cancel')}>
                                        Return to AI
                                    </button>
                                </section>
                            )}
                            {reviewing && agentIdentity.kind === 'human' && !closed && (
                                <section className="handoff-card">
                                    <strong>{agentIdentity.displayName} is reviewing your inquiry</strong>
                                    <p>You can continue browsing or add details below. The reply will appear here.</p>
                                </section>
                            )}
                            {closed && thread?.handedOffAt && !thread.hasFeedback && (
                                <div className="handoff-card">
                                    <strong>Your inquiry has been resolved.</strong>
                                    <p>How was your experience with {thread.assignedSalesName || 'our team'}?</p>
                                    <div className="support-tools">
                                        {[1, 2, 3, 4, 5].map((n) => (
                                            <button
                                                aria-label={n + ' stars'}
                                                key={n}
                                                aria-pressed={n === rating}
                                                onClick={() => rate(n)}
                                            >
                                                <Star color="#c2410c" size={21} fill={rating >= n ? '#c2410c' : 'none'} />
                                            </button>
                                        ))}
                                    </div>
                                    <textarea
                                        className="w-full bg-transparent"
                                        maxLength={1000}
                                        aria-label="Optional comment"
                                        placeholder="Optional comment"
                                        value={comment}
                                        onChange={(e) => setComment(e.target.value)}
                                    />
                                    <button
                                        disabled={!rating || handoffBusy}
                                        className="chip"
                                        onClick={() => action('feedback', { rating, comment })}
                                    >
                                        Send feedback
                                    </button>
                                </div>
                            )}
                            {registrationStep === 'sent' && registrationEmailSent && (
                                <motion.div
                                    initial={{ opacity: 0, y: 8 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    className="ml-0 max-w-[min(100%,22rem)] rounded-[24px] border !border-gray-200 bg-white px-5 py-6 shadow-[0_12px_30px_rgba(15,23,42,0.08)] sm:px-6 sm:py-7"
                                >
                                    <div className="flex items-start gap-4">
                                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-green-50">
                                            <CheckCircle2 className="h-5 w-5 text-green-600" />
                                        </div>
                                        <div className="min-w-0 flex-1 pt-0.5">
                                            <p className="text-[15px] font-bold leading-snug text-gray-900">
                                                Secure setup link sent
                                            </p>
                                            <p className="mt-2.5 break-words text-[13px] leading-relaxed text-gray-500">
                                                Your AutoSPF+ account link is waiting at{' '}
                                                <span className="font-medium text-gray-700">{registrationEmailSent}</span>
                                            </p>
                                        </div>
                                    </div>
                                    <div className="mt-6 flex flex-col gap-2.5">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                window.open(
                                                    'https://mail.google.com/mail/u/0/#inbox',
                                                    '_blank',
                                                    'noopener,noreferrer',
                                                )
                                            }
                                            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[14px] px-4 text-[13px] font-semibold whitespace-nowrap text-white cursor-pointer"
                                            style={{ backgroundColor: '#c2410c' }}
                                        >
                                            <Mail className="h-4 w-4 shrink-0" />
                                            Open Gmail
                                        </button>
                                        <div className="grid grid-cols-2 gap-2.5">
                                            <button
                                                type="button"
                                                onClick={onResendSetupEmail}
                                                disabled={isResendingSetupEmail}
                                                className="flex min-h-11 items-center justify-center gap-1.5 rounded-[14px] border !border-gray-200 px-3 text-[12px] font-semibold whitespace-nowrap text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
                                            >
                                                <RefreshCw
                                                    className={`h-3.5 w-3.5 shrink-0 ${isResendingSetupEmail ? 'animate-spin' : ''}`}
                                                />
                                                Resend
                                            </button>
                                            <button
                                                type="button"
                                                onClick={onChangeRegistrationEmail}
                                                className="flex min-h-11 items-center justify-center gap-1.5 rounded-[14px] border !border-gray-200 px-3 text-[12px] font-semibold whitespace-nowrap text-gray-700 hover:bg-gray-50 cursor-pointer"
                                            >
                                                <Edit3 className="h-3.5 w-3.5 shrink-0" />
                                                Change email
                                            </button>
                                        </div>
                                    </div>
                                </motion.div>
                            )}
                            <div ref={endRef} />
                        </motion.div>
                    )}
                </AnimatePresence>

                <AnimatePresence>
                    {leadRequired && !isSalesHandoff && (registrationStep === 'idle' || registrationStep === 'sent') && (
                        <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="contact-capture max-h-[54%] overflow-auto shrink-0 border-t !border-gray-100 px-4 py-2"
                        >
                            <div className="rounded-[28px] border !border-gray-200 bg-white text-gray-900 p-5 shadow-[0_12px_32px_rgba(15,23,42,0.08)]">
                                <p className="text-[16px] font-semibold text-[#15171C]">
                                    {contactCapturePurpose === 'handoff'
                                        ? 'Connect with AutoSPF+ Sales'
                                        : 'Get a tailored SPF quote'}
                                </p>
                                <p className="mt-1 text-[13px] leading-relaxed text-[#6B7280]">
                                    {contactCapturePurpose === 'handoff'
                                        ? 'Share your name and mobile number so Sales can identify and assist you in this conversation.'
                                        : 'Share your contact details and our studio team will follow up with the right protection package for your vehicle.'}
                                </p>
                                <div className="mt-3 space-y-2">
                                    <div className="flex h-12 items-center gap-2 rounded-[14px] border !border-gray-200 bg-gray-50 px-3 transition-colors focus-within:!border-[#C2410C]">
                                        <User className="h-4 w-4 shrink-0 text-gray-400" />
                                        <Input
                                            value={leadName}
                                            onChange={(e) => onLeadNameChange(e.target.value)}
                                            aria-label="Your name"
                                            placeholder="Your name"
                                            className="h-9 border-0 bg-transparent p-0 text-sm focus-visible:ring-0"
                                        />
                                    </div>
                                    <div className="flex h-12 items-center gap-2 rounded-[14px] border !border-gray-200 bg-gray-50 px-3 transition-colors focus-within:!border-[#C2410C]">
                                        <PhoneCall className="h-4 w-4 shrink-0 text-gray-400" />
                                        <Input
                                            value={leadPhone}
                                            onChange={(e) => onLeadPhoneChange(e.target.value)}
                                            type="tel"
                                            aria-label="Phone number"
                                            placeholder="Phone number"
                                            className="h-9 border-0 bg-transparent p-0 text-sm focus-visible:ring-0"
                                        />
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={onLeadSubmit}
                                    disabled={handoffBusy}
                                    className="mt-3 flex h-11 w-full items-center justify-center rounded-[14px] text-[13px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                                    style={{ backgroundColor: '#c2410c' }}
                                >
                                    {contactCapturePurpose === 'handoff'
                                        ? handoffBusy
                                            ? 'Connecting...'
                                            : 'Continue to Sales'
                                        : 'Submit details'}
                                </button>
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>

                {leadRequired && (
                    <button onClick={cancelLead} className="support-info" disabled={handoffBusy}>
                        Cancel
                    </button>
                )}

                <motion.footer
                    layout={prefersReducedMotion ? false : 'position'}
                    transition={{ duration: 0.3, ease: EASE }}
                    className={`concierge-composer-dock ${isWelcomeMode ? 'is-welcome' : 'is-active'}`}
                >
                    {notice && !isWelcomeMode && (
                        <div role="status" className="support-info">
                            {notice}
                        </div>
                    )}
                    {away && !isWelcomeMode && (
                        <button aria-label="Jump to latest message" className="jump" onClick={jump}>
                            <ArrowDown size={18} />
                        </button>
                    )}
                    {closed ? (
                        <div className="support-actions">
                            {handoffStatus === 'resolved' && thread?.handedOffAt && (
                                <button onClick={() => action('reopen')} disabled={handoffBusy}>
                                    Reopen with Sales
                                </button>
                            )}
                            <button className="primary" onClick={onStartNewChat}>
                                Start New Chat
                            </button>
                        </div>
                    ) : (
                        <>
                            <input
                                hidden
                                ref={gallery}
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                onChange={(e) => {
                                    if (e.target.files?.[0]) choosePhoto(e.target.files[0]);
                                    e.target.value = '';
                                    showTools(false);
                                }}
                            />
                            <input
                                hidden
                                ref={camera}
                                type="file"
                                accept="image/*"
                                capture="environment"
                                onChange={(e) => {
                                    if (e.target.files?.[0]) choosePhoto(e.target.files[0]);
                                    e.target.value = '';
                                    showTools(false);
                                }}
                            />
                            {tools && (
                                <div className="support-actions photos">
                                    <button onClick={() => gallery.current?.click()}>
                                        <ImagePlus size={17} />
                                        Choose photo
                                    </button>
                                    <button className="camera" onClick={() => camera.current?.click()}>
                                        <Camera size={17} />
                                        Camera
                                    </button>
                                </div>
                            )}
                            {photo && (
                                <div className="photo-preview">
                                    <img src={photo} alt="Selected photo" />
                                    <span>
                                        {progress === null
                                            ? 'Vehicle photo'
                                            : progress === 100
                                              ? 'Saving photo…'
                                              : 'Uploading ' + progress + '%'}
                                    </span>
                                    <button
                                        aria-label="Remove photo"
                                        disabled={progress !== null}
                                        onClick={() => choosePhoto()}
                                    >
                                        <X size={18} />
                                    </button>
                                </div>
                            )}
                            {!!photoError && (
                                <div className="photo-error" role="alert">
                                    {photoError}
                                    {photo && (
                                        <button onClick={onSend} disabled={!canSend}>
                                            Retry
                                        </button>
                                    )}
                                </div>
                            )}
                            <div
                                className={`composer-card ${isWelcomeMode ? 'is-welcome' : 'is-active'} ${inputFocused ? 'is-focused' : ''}`}
                            >
                                <div className="composer-input-wrap">
                                    {showOverlayPlaceholder && (
                                        <div className="composer-placeholder" aria-hidden="true">
                                            <AnimatePresence mode="wait" initial={false}>
                                                <motion.span
                                                    key={placeholderIndex}
                                                    initial={prefersReducedMotion ? false : { opacity: 0, y: 2 }}
                                                    animate={{ opacity: 1, y: 0 }}
                                                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: -2 }}
                                                    transition={{ duration: 0.24, ease: EASE }}
                                                >
                                                    {CONCIERGE_PLACEHOLDERS[placeholderIndex]}
                                                </motion.span>
                                            </AnimatePresence>
                                        </div>
                                    )}
                                    <textarea
                                        ref={inputRef}
                                        value={input}
                                        onChange={(e) => onInputChange(e.target.value)}
                                        onFocus={onInputFocus}
                                        onBlur={onInputBlur}
                                        placeholder={showOverlayPlaceholder ? '' : activePlaceholder}
                                        aria-label="Message"
                                        maxLength={4000}
                                        rows={isWelcomeMode ? 2 : 1}
                                        disabled={composerDisabled}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                                e.preventDefault();
                                                if (canSend) onSend();
                                            }
                                        }}
                                    />
                                </div>

                                <div className="composer-toolbar">
                                    <div className="composer-tools-left">
                                        <button
                                            type="button"
                                            className="composer-tool-btn"
                                            disabled={isSending || handoffBusy || !!photo || leadRequired}
                                            aria-expanded={tools}
                                            aria-label="Attach photo"
                                            title="Attach photo"
                                            onClick={() => showTools(!tools)}
                                        >
                                            <Plus size={19} strokeWidth={1.75} />
                                        </button>
                                        {ai && !leadRequired && !showConnectToSales && (
                                            <button
                                                type="button"
                                                className="composer-tool-btn"
                                                disabled={handoffBusy || isSending}
                                                aria-label="Speak with a Sales Specialist"
                                                title="Speak with a Sales Specialist"
                                                onClick={onHandoff}
                                            >
                                                <Headset size={17} strokeWidth={1.7} />
                                            </button>
                                        )}
                                    </div>
                                    <div className="composer-tools-right">
                                        {!isSending && !input && !photo && !handoffBusy && !leadRequired && (
                                            <Dictate onText={onInputChange} />
                                        )}
                                        {stop ? (
                                            <button
                                                type="button"
                                                className="send-control is-stop"
                                                aria-label="Stop generating"
                                                title="Stop generating"
                                                onClick={stop}
                                            >
                                                <Square size={12} fill="currentColor" />
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                className={`send-control ${canSend ? 'is-active' : ''}`}
                                                disabled={!canSend}
                                                aria-label="Send message"
                                                title="Send message"
                                                onClick={onSend}
                                            >
                                                <ArrowUp size={18} strokeWidth={2.2} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </motion.footer>

                {isWelcomeMode && <div className="welcome-bottom-spacer" aria-hidden="true" />}

                {disclaimerText && (
                    <div className="concierge-disclaimer" role="note">
                        {disclaimerText}
                    </div>
                )}
            </div>
        </div>
    );
}
