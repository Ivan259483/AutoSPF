import {useConciergeSync} from '@/hooks/useConciergeSync';
import './chat/concierge.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import {
    ChatRequestError,
    getChatFailureMessage,
    sendChatMessage,
    type ChatRequestStatus,
} from '@/lib/chat-service';
import {
    hasCorrectionIntent,
} from '@/lib/chat-onboarding-correction';
import { motion, AnimatePresence } from 'framer-motion';
import type { Variants } from 'framer-motion';
import { chatLauncherClass, chatWindowClass } from '@/components/chat/chat-theme';
import {
    getChatGuestKey,
    getLegacyChatSessionId,
    setStoredActiveConversationId,
} from '@/lib/chat-threads';
import {
    type ChatConversationThread,
    getInitials,
    type ChatMessage,
    type ChatScreen,
    type PublicTrackerSummary,
    type RegistrationStep,
    type SalesHandoffStatus,
    getLastHumanResponder,
    resolveChatAgentAvatarUrl,

} from '@/components/chat/chat-utils';
import { LauncherBubbleIcon } from '@/components/chat/ChatIcons';
import { readBackendUserRaw } from '@/lib/auth-storage';
import {
    resolveWelcomeGreeting,
    shouldShowConciergeWelcome,
} from '@/components/chat/concierge-welcome';
import ChatMessagesScreen from '@/components/chat/ChatMessagesScreen';
import ChatConversationScreen from '@/components/chat/ChatConversationScreen';

interface ChatWidgetProps {
    variant?: 'customer' | 'landing';
    onOpenBooking?: (payload: { name?: string; serviceName?: string }) => void;
    currentUserName?: string;
    isAuthenticated?: boolean;
    className?: string;
    initialOpen?: boolean;
}
const QUOTE_INTENT_REGEX = /(quote|price|price\s*list|pricelist|cost|how much|pricing|rate|rates|estimate|presyo|magkano)/i;
const CUSTOM_QUOTE_LEAD_REGEX = /\b(custom|personalized|send|share|prepare|quotation|formal|for\s+my\s+(car|vehicle)|pa[\s-]*quote|quote\s+for)\b/i;
const PRICE_LIST_INTENT_REGEX =
    /\b(price\s*list|pricelist|rate\s*card|pricing\s*table|service\s*menu)\b|\b(send|show|give|provide|share)\b[\s\S]{0,80}\b(prices?|pricing|presyo|rates?)\b|\b(all|complete|full|lahat|buong)\b[\s\S]{0,80}\b(prices?|pricing|presyo|rates?)\b|\b(prices?|pricing|presyo|rates?)\b[\s\S]{0,80}\b(vehicle|vihicle|vechicle|sasakyan|kotse|car|services?)\b/i;
const TRACKER_INTENT_REGEX = /\b(track|tracker|tracking|status|where\s+is\s+my\s+(car|vehicle)|live\s+tracker|order\s+status|repair\s+status)\b/i;
const ASPF_REFERENCE_REGEX = /\bASPF-\d{6}-[A-Z0-9]{4}\b/i;
const REFERENCE_NOT_FOUND_REGEX = /\b(can'?t\s+find|cannot\s+find|cant\s+find|don'?t\s+have|do\s+not\s+have|lost|no\s+(ref|reference)|wala|di\s+ko\s+makita|hindi\s+ko\s+makita)\b/i;
const REFERENCE_CONFUSION_REGEX = /\b(what(\s+is|'?s)?\s+(that|this|it|ref|reference|appointment\s+reference)|explain|i\s+don'?t\s+know|idk|not\s+sure|where\s+(do|can)\s+i\s+find|how\s+(do|can)\s+i\s+find|ano\s+(yan|yun|iyon|ito)|di\s+ko\s+alam|hindi\s+ko\s+alam)\b/i;
const LOGIN_PROBLEM_REGEX = /\b(without\s+log[\s-]?in|no\s+log[\s-]?in|can'?t\s+log[\s-]?in|cannot\s+log[\s-]?in|cant\s+log[\s-]?in|unable\s+to\s+log[\s-]?in|di\s+makalogin|hindi\s+makalogin)\b/i;
const NO_LOGIN_TRACKER_REGEX = /\b(track|tracker|tracking|status)\b[\s\S]{0,80}\b(without\s+log[\s-]?in|no\s+log[\s-]?in|can'?t\s+log[\s-]?in|cannot\s+log[\s-]?in|cant\s+log[\s-]?in|unable\s+to\s+log[\s-]?in|di\s+makalogin|hindi\s+makalogin)\b|\b(without\s+log[\s-]?in|no\s+log[\s-]?in|can'?t\s+log[\s-]?in|cannot\s+log[\s-]?in|cant\s+log[\s-]?in|unable\s+to\s+log[\s-]?in|di\s+makalogin|hindi\s+makalogin)\b[\s\S]{0,80}\b(track|tracker|tracking|status)\b/i;
const PHONE_NUMBER_REGEX = /(?:\+?63|0)?9\d{9}\b/;
const GREETING_ONLY_REGEX =
    /^(?:hi|hello|hey|heya|good\s+(?:morning|afternoon|evening)|kamusta|kumusta)(?:\s+(?:there|po)?)?[\s!.?,]*$/i;
const SIGNUP_INTENT_REGEX =
    /^(?:sign\s*up|signup|register)\s*[\s!.?,]*$|\b(create|make|open|start|set\s*up|setup|register|sign\s*up|signup)\b[\s\S]{0,60}\b(account|acct|acc|profile)\b|\b(register\s+me|sign\s+me\s+up|signup\s+ako|pa\s*register|pa[\s-]*register)\b|\b(gawan|gawa|gumawa|igawa|iregister|i-register)\b[\s\S]{0,60}\b(ako|mo|account|acct|acc|profile)\b|\b(gawa|create|make)\s+(an?\s+)?(acc|acct|account)\b|\b(want|need|gusto|gusto\s+ko|i\s+want|i\s+need)\b[\s\S]{0,40}\b(an?\s+)?(account|acct|acc|profile)\b|\b(mag|gusto)\s*[\s-]*register\b/i;
const TRACKER_REFERENCE_PROMPT = 'Sure! Please enter your Appointment Reference Number to pull up your status.\nIt looks like this: ASPF-XXXXXX-XXXX\nYou can find it in your booking confirmation screen or email.';
const TRACKER_REFERENCE_EXPLANATION_REPLY = "Your Appointment Reference Number is a unique code we gave you\nwhen you completed your booking.\n\nYou can find it in:\n📧 Your confirmation email from AutoSPF+\n📱 Your booking confirmation screen in the app\n📋 Any SMS we sent after booking\n\nIt looks like: ASPF-260526-EC78\n\nCan't find it? No worries — just share your registered\nmobile number and our team will look it up for you! 🙌";
const TRACKER_LINK_REPLY = 'Got it! Tap below to view your live tracker 👇\nLog in with your registered account and it loads automatically.';
const TRACKER_PHONE_LOOKUP_PROMPT = 'No worries — just share your registered mobile number and our team will look it up for you! 🙌';
const TRACKER_PHONE_LOOKUP_REPLY = 'Thanks! Please log in to your dashboard or let our studio\nteam assist you directly via the option below. 🙌';
const TRACKER_INVALID_REFERENCE_REPLY = 'That does not look like an AutoSPF+ Appointment Reference Number yet. Please send it in this format: ASPF-XXXXXX-XXXX.';

const CHAT_AUTO_SCROLL_THRESHOLD_PX = 96;
type ChatScrollLockSnapshot = {
    scrollY: number;
    body: {
        position: string;
        top: string;
        left: string;
        right: string;
        width: string;
        overflow: string;
        overscrollBehavior: string;
        paddingRight: string;
    };
    html: {
        overflow: string;
        overscrollBehavior: string;
    };
};

const normalizeHandoffStatus = (status?: string): SalesHandoffStatus => {
    if (status === 'open') return 'ai_handling';
    if (status === 'closed') return 'resolved';
    if (
        status === 'ai_handling' || status === 'waiting_customer' || status === 'booking_created' || status === 'needs_sales' ||
        status === 'in_conversation' ||
        status === 'resolved' ||
        status === 'converted'
    ) {
        return status;
    }
    return 'unknown';
};

const shouldOfferSalesHandoff = (message: string, payload: any) => {
    void message;
    return Boolean(
        payload?.handoffOffer?.eligible ||
        payload?.metadata?.salesHandoffOffer?.eligible ||
        payload?.action?.type === 'handoff',
    );
};

const historyOffersSalesHandoff = (messages: ChatMessage[],dismissed?:string) => {
    const latest = [...messages].reverse().find(m=>m.sender==='assistant');
    return !!latest?.meta?.salesHandoffOffer?.eligible && (!dismissed || Date.parse(latest.createdAt||'')>Date.parse(dismissed));
};

interface RegistrationDraft {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
}

type TrackerStep = 'idle' | 'reference' | 'phoneLookup' | 'fallbackReference' | 'fallbackPhone';

interface TrackerDraft {
    bookingReference: string;
}

const emptyRegistrationDraft = (): RegistrationDraft => ({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
});

const createMessageId = (prefix: string) =>
    `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;



interface SendMessageOptions {
    applyActions?: boolean;
    clientMessageId?: string;
}

const extractBookingReference = (value: string) => {
    const match = value.match(ASPF_REFERENCE_REGEX);
    return (match?.[0] || '').toUpperCase();
};

const normalizePhoneCandidate = (value: string) => value.replace(/[()\-\s.]/g, '');

const extractPhoneNumber = (value: string) => {
    const normalized = normalizePhoneCandidate(value);
    return normalized.match(PHONE_NUMBER_REGEX)?.[0] || '';
};

const looksLikePhoneNumber = (value: string) => Boolean(extractPhoneNumber(value));

const looksLikeReferenceAttempt = (value: string) => {
    const text = value.trim();
    if (!text) return false;
    if (extractBookingReference(text) || /\bASPF\b/i.test(text)) return true;
    if (looksLikePhoneNumber(text) || REFERENCE_CONFUSION_REGEX.test(text) || REFERENCE_NOT_FOUND_REGEX.test(text)) return false;
    if (/\b(ref|reference|appointment\s+(number|code)|booking\s+(number|code))\b/i.test(text) && /\d/.test(text)) return true;
    return /^[A-Z0-9][A-Z0-9\s-]{7,}$/i.test(text) && /\d/.test(text);
};

const buildTrackerLoginUrl = (reference: string) =>
    `/login?redirect=/customer/dashboard?ref=${encodeURIComponent(reference)}`;

const getRegistrationPromptForStep = (step: RegistrationStep, draft: RegistrationDraft) => {
    if (step === 'firstName') return 'May I have your first name?';
    if (step === 'lastName') return draft.firstName
        ? `Thanks, ${draft.firstName}. What is your last name?`
        : 'What is your last name?';
    if (step === 'email') return 'What email address should we use for your secure setup link?';
    if (step === 'phone') {
        return 'What mobile number should we place on your account?';
    }
    return '';
};

const getRegistrationResumePrompt = (step: RegistrationStep, draft: RegistrationDraft) => {
    if (step === 'lastName' && draft.firstName) {
        return `Now, thanks ${draft.firstName} — what is your last name?`;
    }
    return `Now, ${getRegistrationPromptForStep(step, draft)}`;
};

const parseTrackerCorrection = (content: string) => {
    if (!hasCorrectionIntent(content)) return null;

    const reference = extractBookingReference(content);
    if (reference) {
        return { field: 'bookingReference' as const, value: reference };
    }

    const phone = extractPhoneNumber(content);
    if (phone) {
        return { field: 'phone' as const, value: phone };
    }

    return null;
};

const cleanText = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : '';

const resolvePayloadAvatar = (...sources: any[]): string => {
    const fields = [
        'senderAvatarUrl',
        'assignedSalesAvatarUrl',
        'assignedSalesAvatar',
        'avatarUrl',
        'avatar',
        'profileImage',
        'photoURL',
        'profilePhoto',
        'image',
        'photo',
    ];
    const values: unknown[] = [];
    for (const source of sources) {
        if (!source || typeof source !== 'object') continue;
        for (const field of fields) {
            values.push(source[field]);
        }
    }
    return resolveChatAgentAvatarUrl(...values);
};

const resolvePayloadId = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return '';
    const record = value as { id?: unknown; _id?: unknown };
    return cleanText(record.id) || cleanText(record._id);
};

const mapApiMessages = (rows: any[] = []): ChatMessage[] =>
    rows.map((m: any) => ({
        id: m.id || m._id || createMessageId('history'),
        sender: m.sender,
        senderId: resolvePayloadId(m.senderId),
        senderName: cleanText(m.senderName),
        senderAvatarUrl: resolvePayloadAvatar(m, m.senderProfile, m.senderId, m.metadata),
        message: m.message,
        createdAt: m.createdAt,
        meta: {...m.metadata,salesHandoffOffer:m.handoffOffer || m.metadata?.salesHandoffOffer},
        helpful:m.helpful,actionChips:m.actionChips,clientMessageId:m.clientMessageId,
    }));

const mergeThreadIdentity = (
    thread: ChatConversationThread,
    conversation: any = {},
    messages: ChatMessage[] = []
): ChatConversationThread => {
    const lastMessage = [...messages].reverse().find(message => message.sender !== 'system');
    const lastHumanResponder = getLastHumanResponder(messages);
    const assignedSalesId =
        conversation.assignedSalesId ??
        conversation.assignedSalesUser?.id ??
        conversation.assignedSalesUser?._id ??
        thread.assignedSalesId;

    return {
        ...thread, ...conversation,
        status: conversation.status
            ? normalizeHandoffStatus(conversation.status)
            : thread.status,
        lastMessagePreview:
            conversation.lastMessagePreview ||
            thread.lastMessagePreview,
        lastMessageAt:
            conversation.lastMessageAt ||
            thread.lastMessageAt,
        assignedSalesId,
        assignedSalesName:
            cleanText(conversation.assignedSalesName) ||
            cleanText(conversation.assignedSalesUser?.name) ||
            thread.assignedSalesName,
        assignedSalesAvatar:
            resolvePayloadAvatar(
                conversation.assignedSalesUser,
                conversation.assignedStaff,
                conversation.assignedSalesId,
                conversation
            ) ||
            thread.assignedSalesAvatar,
        assignedSalesUser:
            conversation.assignedSalesUser ||
            (conversation.assignedSalesId && typeof conversation.assignedSalesId === 'object'
                ? conversation.assignedSalesId
                : null) ||
            thread.assignedSalesUser,
        assignedStaff:
            conversation.assignedStaff ||
            thread.assignedStaff,
        lastHumanResponder:
            conversation.lastHumanResponder ||
            lastHumanResponder ||
            thread.lastHumanResponder,
        currentAssignedProfile:
            conversation.currentAssignedProfile ||
            conversation.assignedProfile ||
            thread.currentAssignedProfile,
        lastMessageSender:
            lastMessage?.sender ||
            conversation.lastMessageSender ||
            thread.lastMessageSender,
        lastMessageSenderName:
            lastMessage?.senderName ||
            conversation.lastMessageSenderName ||
            thread.lastMessageSenderName,
        lastMessageSenderAvatar:
            lastMessage?.senderAvatarUrl ||
            resolvePayloadAvatar(conversation.lastMessageSenderProfile, conversation) ||
            thread.lastMessageSenderAvatar,
    };
};

const windowVariants: Variants = {
    hidden: { opacity: 0, scale: 0.94, y: 16, originX: 1, originY: 1 },
    visible: {
        opacity: 1,
        scale: 1,
        y: 0,
        transition: { duration: 0.18, ease:'easeOut' },
    },
    exit: { opacity: 0, scale: 0.96, y: 12, transition: { duration: 0.16 } },
};

export default function ChatWidget({
    onOpenBooking,
    currentUserName,
    isAuthenticated,
    className,
    initialOpen = false,
}: ChatWidgetProps) {
    const [isOpen, setIsOpen] = useState(initialOpen);
    const [screen, setScreen] = useState<ChatScreen>('chat');
    const [chatReturnTo, setChatReturnTo] = useState<'home' | 'messages'>('home');
    const [welcomeSeed, setWelcomeSeed] = useState(0);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [input, setInput] = useState('');
    const [leadName, setLeadName] = useState('');
    const [leadPhone, setLeadPhone] = useState('');
    const [leadRequired, setLeadRequired] = useState(false);
    const [pendingMessage, setPendingMessage] = useState<string | null>(null);
    const [isSending, setIsSending] = useState(false);
    const [requestStatus, setRequestStatus] = useState<ChatRequestStatus>('idle');
    const [unread, setUnread] = useState(0);
    const [inputFocused, setInputFocused] = useState(false);
    const [registrationStep, setRegistrationStep] = useState<RegistrationStep>('idle');
    const [registrationDraft, setRegistrationDraft] = useState<RegistrationDraft>(() => emptyRegistrationDraft());
    const [registrationEmailSent, setRegistrationEmailSent] = useState('');
    const [isResendingSetupEmail, setIsResendingSetupEmail] = useState(false);
    const [trackerStep, setTrackerStep] = useState<TrackerStep>('idle');
    const [trackerDraft, setTrackerDraft] = useState<TrackerDraft>({ bookingReference: '' });
    const [conversations, setConversations] = useState<ChatConversationThread[]>([]);
    const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
    const [handoffStatus, setHandoffStatus] = useState<SalesHandoffStatus>('ai_handling');
    const [showConnectToSales, setShowConnectToSales] = useState(false);
    const [handoffBusy, setHandoffBusy] = useState(false);
    const [detectedServiceInterest, setDetectedServiceInterest] = useState('');
    const [contactCapturePurpose, setContactCapturePurpose] = useState<'quote' | 'handoff' | null>(null);
    const [size,setSize]=useState(0);
    const [moreThreads,setMoreThreads]=useState(false);
    const [hasOlder,setOlder]=useState(false);
    const [revision,refresh]=useState(0);
    const [away,setAway]=useState(false);
    const [notice,setNotice]=useState('');
    const [activity,setActivity]=useState('');
    const [suggestions,setSuggestions]=useState<{vehicle?:string;hasActiveVisit?:boolean;isReturning?:boolean}>({});
    const [draftPhoto,attach]=useState<{file:File;url:string;id:string}|null>(null);
    const [progress,upload]=useState<number|null>(null);
    const [photoError,showPhotoError]=useState('');
    const nextPrompt=useRef('');
    const generation=useRef<{controller:AbortController;conversationId:string;clientMessageId:string}|null>(null);
    const [generating,generate]=useState(false);
    const stop=async()=>{
        const current=generation.current;
        if(!current)return;
        current.controller.abort();
        try {
            const {data}=await api.post('/chat/message/stop',{conversationId:current.conversationId,clientMessageId:current.clientMessageId,guestKey:getChatGuestKey()});
            setNotice(data.stopped?'Generation stopped.':'Reply already finished.');
        }catch{setNotice('Connection lost. Check your history for the reply.')}
        finally {refresh(n=>n+1)}
    };
    const choosePhoto=(file?:File)=>{
        if(file&&(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024)){
            showPhotoError('Use a JPEG, PNG or WebP photo up to 5 MB.');return;
        }
        showPhotoError('');
        attach(file?{file,url:URL.createObjectURL(file),id:createMessageId('photo')}:null);
    };
    useEffect(()=>()=>{if(draftPhoto)URL.revokeObjectURL(draftPhoto.url)},[draftPhoto]);
    const sendPhoto=async()=>{
        if(!draftPhoto||sendGuardRef.current)return;
        sendGuardRef.current=true;
        forceNextAutoScrollRef.current=true;
        upload(0);showPhotoError('');setIsSending(true);
        try{
            const conversationId = activeConversationId || await ensureActiveConversationId();
            const form=new FormData();
            form.set('guestKey',getChatGuestKey());form.set('photo',draftPhoto.file);
            form.set('clientMessageId',draftPhoto.id);form.set('caption',input.trim());
            const {data}=await api.post('/chat/conversations/'+conversationId+'/photos',form,{
                headers:{'Content-Type':'multipart/form-data'},
                onUploadProgress:({loaded,total})=>{if(total)upload(Math.round(100*loaded/total))}
            });
            setMessages(current=>current.some(m=>m.id===data.message.id)?current:[...current,...mapApiMessages([data.message])]);
            choosePhoto();setInput('');setNotice('');
            if(handoffStatus==='ai_handling')setNotice('Photo saved. Connect to Sales for a specialist review.');
            refresh(n=>n+1);
        }catch{showPhotoError('Photo not sent. Check the file and connection, then retry.')}
        finally{upload(null);setIsSending(false);sendGuardRef.current=false}
    };
    const sales=['needs_sales','in_conversation','waiting_customer','booking_created'].includes(handoffStatus);
    const {typing,signal,offline}=useConciergeSync(activeConversationId,false,(event)=>{
        if (!isOpen || screen!=='chat') { if(event==='sales')setUnread(n=>n+1); return; }
        if (event!=='summary') refresh(n=>n+1);
    },!!activeConversationId);
    const messagesScrollRef = useRef<HTMLDivElement | null>(null);
    const endRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLTextAreaElement | null>(null);
    const shouldAutoScrollRef = useRef(true);
    const forceNextAutoScrollRef = useRef(false);
    const autoScrollLockTimeoutRef = useRef<number | null>(null);
    const bodyScrollLockRef = useRef<ChatScrollLockSnapshot | null>(null);
    const sendGuardRef = useRef(false);

    const updateAutoScrollIntent = useCallback(() => {
        const node = messagesScrollRef.current;
        if (!node) return;

        const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
        shouldAutoScrollRef.current = distanceFromBottom <= CHAT_AUTO_SCROLL_THRESHOLD_PX;
        setAway(!shouldAutoScrollRef.current);
    }, []);

    const handleMessagesScroll = useCallback(() => {
        if (autoScrollLockTimeoutRef.current) return;
        updateAutoScrollIntent();
    }, [updateAutoScrollIntent]);

    const handleMessagesUserScroll = useCallback(() => {
        forceNextAutoScrollRef.current = false;
        if (autoScrollLockTimeoutRef.current) {
            window.clearTimeout(autoScrollLockTimeoutRef.current);
            autoScrollLockTimeoutRef.current = null;
        }

        window.requestAnimationFrame(updateAutoScrollIntent);
    }, [updateAutoScrollIntent]);

    const scrollChatToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
        const node = messagesScrollRef.current;
        if (!node) {
            endRef.current?.scrollIntoView({ behavior, block: 'end' });
            forceNextAutoScrollRef.current = false;
            return;
        }

        shouldAutoScrollRef.current = true;
        setAway(false);
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) behavior='auto';
        forceNextAutoScrollRef.current = false;
        if (autoScrollLockTimeoutRef.current) {
            window.clearTimeout(autoScrollLockTimeoutRef.current);
        }
        autoScrollLockTimeoutRef.current = window.setTimeout(() => {
            autoScrollLockTimeoutRef.current = null;
            updateAutoScrollIntent();
        }, behavior === 'smooth' ? 380 : 0);

        node.scrollTo({
            top: node.scrollHeight,
            behavior,
        });
    }, [updateAutoScrollIntent]);

    // Keep the tail in view through composer growth, keyboard changes and expansion.
    // A reader who has scrolled up keeps their position.
    useEffect(() => {
        const node = messagesScrollRef.current;
        if (!node || !isOpen || screen !== 'chat') return;
        const observer = new ResizeObserver(() => {
            if (shouldAutoScrollRef.current) scrollChatToBottom('auto');
            else updateAutoScrollIntent();
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, [screen, isOpen, scrollChatToBottom, updateAutoScrollIntent]);

    const containChatScrollGesture = useCallback((event: React.WheelEvent | React.TouchEvent) => {
        event.stopPropagation();
    }, []);

    const authed = typeof isAuthenticated === 'boolean'
        ? isAuthenticated
        : typeof window !== 'undefined' && !!localStorage.getItem('autospf_token');

    const resolvedUserName = useMemo(() => {
        if (currentUserName?.trim()) return currentUserName.trim();
        if (!authed || typeof window === 'undefined') return '';
        const stored = readBackendUserRaw();
        return typeof stored?.name === 'string' ? stored.name.trim() : '';
    }, [authed, currentUserName]);

    const activeThread = useMemo(
        () => conversations.find((thread) => thread.conversationId === activeConversationId) || null,
        [conversations, activeConversationId]
    );

    const isWelcomeMode = useMemo(
        () =>
            shouldShowConciergeWelcome({
                messages,
                handoffStatus,
                hasError: false,
                leadRequired,
                registrationStep,
                trackerStep,
            }),
        [messages, handoffStatus, leadRequired, registrationStep, trackerStep]
    );

    const isReturningCustomer = useMemo(() => {
        if (typeof suggestions.isReturning === 'boolean') return suggestions.isReturning;
        if (conversations.some((thread) => thread.lastMessageSender === 'user')) return true;
        return authed ? undefined : false;
    }, [authed, conversations, suggestions.isReturning]);

    const computedWelcomeGreeting = useMemo(
        () =>
            resolveWelcomeGreeting({
                isAuthenticated: authed,
                fullName: resolvedUserName,
                isReturning: isReturningCustomer,
                variantIndex: welcomeSeed,
            }),
        [authed, isReturningCustomer, resolvedUserName, welcomeSeed]
    );

    const lockedGreetingRef = useRef<{ seed: number; text: string } | null>(null);
    const welcomeGreeting = useMemo(() => {
        if ((inputFocused || input.length > 0) && lockedGreetingRef.current?.seed === welcomeSeed) {
            return lockedGreetingRef.current.text;
        }
        lockedGreetingRef.current = { seed: welcomeSeed, text: computedWelcomeGreeting };
        return computedWelcomeGreeting;
    }, [computedWelcomeGreeting, input.length, inputFocused, welcomeSeed]);

    const agent=activeThread?.assignedSalesUser;
    const agentName=agent?.name || activeThread?.assignedSalesName;
    const activeAgentIdentity = sales && handoffStatus!=='needs_sales' && agentName ?
        {kind:'human' as const,displayName:agentName,initials:getInitials(agentName),avatarUrl:resolvePayloadAvatar(agent)} :
        {kind:'bot' as const,displayName:handoffStatus==='ai_handling'?'AutoSPF+ AI':'AutoSPF+ Sales',initials:'A+',avatarUrl:''};

    useEffect(()=>{
        if(!authed || !isOpen)return;
        const request=new AbortController();
        api.get('/chat/welcome-actions',{signal:request.signal}).then(r=>setSuggestions(r.data)).catch(()=>setSuggestions({}));
        return ()=>request.abort();
    },[authed,isOpen]);
    useEffect(()=>{
        if(!isOpen)return;
        const viewport=window.visualViewport;
        const panel=document.querySelector<HTMLElement>('.concierge-panel');
        const resize=()=>{
            panel?.style.setProperty('--chat-height',(viewport?.height||window.innerHeight)+'px');
            panel?.style.setProperty('--chat-top',(viewport?.offsetTop||0)+'px');
        };
        resize(); viewport?.addEventListener('resize',resize);viewport?.addEventListener('scroll',resize);
        return ()=>{viewport?.removeEventListener('resize',resize);viewport?.removeEventListener('scroll',resize)};
    },[isOpen]);
    const resetThreadLocalState = () => {
        choosePhoto();
        setInput('');
        setRegistrationStep('idle');
        setRegistrationDraft(emptyRegistrationDraft());
        setRegistrationEmailSent('');
        setTrackerStep('idle');
        setTrackerDraft({ bookingReference: '' });
        setLeadRequired(false);
        setPendingMessage(null);
        setHandoffStatus('ai_handling');
        setShowConnectToSales(false);
        setDetectedServiceInterest('');
        setContactCapturePurpose(null);
    };

    const loadConversationsList = async (before?:string) => {
        const guestKey = getChatGuestKey();
        const legacySessionId = getLegacyChatSessionId();
        const res = await api.get('/chat/conversations', {
            params: {
                guestKey,
                before,...(legacySessionId && !before ? { legacySessionId } : {}),
            },
        });
        const list = (res.data?.conversations || []) as ChatConversationThread[];
        setMoreThreads(!!res.data.hasMore);
        setConversations(current=>before?[...current,...list.filter(row=>!current.some(t=>t.conversationId===row.conversationId))]:list);
        return list;
    };

    const openConversation = async (
        conversationId: string,
        returnTo: 'home' | 'messages' = 'messages'
    ) => {
        shouldAutoScrollRef.current = true;
        forceNextAutoScrollRef.current = true;
        setIsSending(true);
        try {
            resetThreadLocalState();
            const res = await api.get(`/chat/conversations/${conversationId}`, {
                params: { guestKey: getChatGuestKey() },
            });
            const hydrated = mapApiMessages(res.data?.messages || []);
            const conversation = res.data?.conversation || {};

            setActiveConversationId(conversationId);
            setConversations(current=>current.some(item=>item.conversationId===conversationId)?current:[conversation,...current]);
            setStoredActiveConversationId(conversationId);
            setMessages(hydrated); setOlder(Boolean(res.data.hasOlder));
            setHandoffStatus(normalizeHandoffStatus(conversation.status));
            setNotice('');setAway(false);
            setConversations((current) =>
                current.map((thread) =>
                    thread.conversationId === conversationId
                        ? mergeThreadIdentity(thread, conversation, hydrated)
                        : thread
                )
            );
            setShowConnectToSales(historyOffersSalesHandoff(hydrated,conversation.offerDismissedAt));
            setDetectedServiceInterest(res.data?.session?.lastServiceInterest || '');
            syncRegistrationFromBackend({ session: res.data?.session });
            setChatReturnTo(returnTo);
            setScreen('chat');
            setIsOpen(true);
        } catch (error) {
            console.warn('[ChatWidget] Unable to open conversation', (error as Error).name);
            toast.error('Unable to open this conversation.');
        } finally {
            setIsSending(false);
        }
    };

    const createNewConversation = async (returnTo: 'home' | 'messages' = 'home') => {
        shouldAutoScrollRef.current = true;
        forceNextAutoScrollRef.current = true;
        setIsSending(true);
        try {
            resetThreadLocalState();
            const res = await api.post('/chat/conversations', {
                guestKey: getChatGuestKey(),
                source: 'web',
            });
            const conversation = res.data?.conversation as ChatConversationThread;
            const hydrated = mapApiMessages(res.data?.messages || []);

            if (!conversation?.conversationId) {
                throw new Error('Missing conversationId');
            }
            setConversations((prev) => [
                mergeThreadIdentity(conversation, conversation, hydrated),
                ...prev.filter((item) => item.conversationId !== conversation.conversationId),
            ]);
            setActiveConversationId(conversation.conversationId);
            setStoredActiveConversationId(conversation.conversationId);
            setMessages(hydrated); setOlder(Boolean(res.data.hasOlder));
            setHandoffStatus(normalizeHandoffStatus(conversation.status));
            setNotice('');setAway(false);
            setShowConnectToSales(historyOffersSalesHandoff(hydrated,conversation.offerDismissedAt));
            setDetectedServiceInterest(res.data?.session?.lastServiceInterest || '');
            syncRegistrationFromBackend({ session: res.data?.session });
            setChatReturnTo(returnTo);
            setScreen('chat');
            setIsOpen(true);
        } catch (error) {
            nextPrompt.current='';
            toast.error('Unable to start a new conversation.');
        } finally {
            setIsSending(false);
        }
    };

    const openChat = (returnTo: 'home' | 'messages' = 'home') => {
        shouldAutoScrollRef.current = true;
        forceNextAutoScrollRef.current = true;
        setChatReturnTo(returnTo);
        setScreen('chat');
    };

    const startFreshWelcome = (returnTo: 'home' | 'messages' = 'home') => {
        if (generation.current) {
            generation.current.controller.abort();
            generation.current = null;
            generate(false);
        }
        resetThreadLocalState();
        setActiveConversationId(null);
        setMessages([]);
        setOlder(false);
        setNotice('');
        setAway(false);
        setActivity('');
        setRequestStatus('idle');
        setWelcomeSeed((n) => n + 1);
        setChatReturnTo(returnTo);
        setScreen('chat');
        setIsOpen(true);
    };

    const handleAskQuestion = () => {
        startFreshWelcome(screen === 'messages' ? 'messages' : 'home');
    };

    const handleOpenWidget = () => {
        setIsOpen(prev => {
            if(!prev) setUnread(0);
            return !prev;
        });
    };

    useEffect(() => {
        const requested=new URLSearchParams(window.location.search).get('conversation');
        if(requested && /^[a-z0-9_-]{1,180}$/i.test(requested)) {setIsOpen(true);void openConversation(requested);}
        const stored = authed ? null : localStorage.getItem('autospf_chat_lead');
        if (stored) {
            try {
                const p = JSON.parse(stored);
                setLeadName(p.name || '');
                setLeadPhone(p.phone || '');
            } catch {
                localStorage.removeItem('autospf_chat_lead');
            }
        }
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;

        loadConversationsList().catch((error) => {
            if (!cancelled) {
                console.warn('[ChatWidget] Unable to load conversations', (error as Error).name);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen || typeof window === 'undefined' || (size!==2 && window.innerWidth>620)) return undefined;

        const body = document.body;
        const html = document.documentElement;
        const scrollY = window.scrollY || html.scrollTop || body.scrollTop || 0;
        const scrollbarGap = Math.max(0, window.innerWidth - html.clientWidth);

        bodyScrollLockRef.current = {
            scrollY,
            body: {
                position: body.style.position,
                top: body.style.top,
                left: body.style.left,
                right: body.style.right,
                width: body.style.width,
                overflow: body.style.overflow,
                overscrollBehavior: body.style.overscrollBehavior,
                paddingRight: body.style.paddingRight,
            },
            html: {
                overflow: html.style.overflow,
                overscrollBehavior: html.style.overscrollBehavior,
            },
        };

        html.style.overflow = 'hidden';
        html.style.overscrollBehavior = 'none';
        body.style.position = 'fixed';
        body.style.top = `-${scrollY}px`;
        body.style.left = '0';
        body.style.right = '0';
        body.style.width = '100%';
        body.style.overflow = 'hidden';
        body.style.overscrollBehavior = 'none';
        if (scrollbarGap > 0) {
            body.style.paddingRight = `${scrollbarGap}px`;
        }

        return () => {
            const snapshot = bodyScrollLockRef.current;
            if (!snapshot) return;

            html.style.overflow = snapshot.html.overflow;
            html.style.overscrollBehavior = snapshot.html.overscrollBehavior;
            body.style.position = snapshot.body.position;
            body.style.top = snapshot.body.top;
            body.style.left = snapshot.body.left;
            body.style.right = snapshot.body.right;
            body.style.width = snapshot.body.width;
            body.style.overflow = snapshot.body.overflow;
            body.style.overscrollBehavior = snapshot.body.overscrollBehavior;
            body.style.paddingRight = snapshot.body.paddingRight;
            bodyScrollLockRef.current = null;
            window.scrollTo({ top: snapshot.scrollY, behavior: 'auto' });
        };
    }, [isOpen,size]);

    useEffect(() => {
        return () => {
            if (autoScrollLockTimeoutRef.current) {
                window.clearTimeout(autoScrollLockTimeoutRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (!isOpen || screen !== 'chat') return;
        shouldAutoScrollRef.current = true;
        window.requestAnimationFrame(() => scrollChatToBottom('auto'));
    }, [activeConversationId, isOpen, screen, scrollChatToBottom]);

    useEffect(() => {
        if (!isOpen || screen !== 'chat' || (messages.length === 0 && !isSending)) return;
        if (!shouldAutoScrollRef.current && !forceNextAutoScrollRef.current) return;

        const frameId = window.requestAnimationFrame(() => {
            if (shouldAutoScrollRef.current || forceNextAutoScrollRef.current) {
                scrollChatToBottom(isSending || messages[messages.length-1]?.meta?.type==='vehicle_photo' ? 'auto' : 'smooth');
            }
        });

        return () => window.cancelAnimationFrame(frameId);
    }, [messages, isOpen, isSending, screen, scrollChatToBottom]);

    useEffect(() => {
        if (isOpen) {
            setUnread(0);
            if (screen === 'chat' && !isWelcomeMode && window.matchMedia('(pointer:fine)').matches) {
                const frame = requestAnimationFrame(() => inputRef.current?.focus({preventScroll:true}));
                return () => cancelAnimationFrame(frame);
            }
        }
    }, [isOpen, screen, isWelcomeMode]);

    useEffect(() => {
        if (registrationStep !== 'submitting' || !activeConversationId) return undefined;

        let cancelled = false;
        const poll = async () => {
            if (cancelled) return;
            try {
                const res = await api.get(`/chat/conversations/${activeConversationId}`, {
                    params: { guestKey: getChatGuestKey() },
                    meta: { suppressErrorToast: true },
                } as any);
                if (cancelled) return;

                syncRegistrationFromBackend({ session: res.data?.session });
                const status = res.data?.session?.onboarding?.status;
                if (status !== 'sent' && status !== 'failed') return;

                const assistantMessages = [...(res.data?.messages || [])]
                    .filter((entry: any) => entry.sender === 'assistant');
                const outcomeMessage = [...assistantMessages]
                    .reverse()
                    .find((entry: any) =>
                        ['account_onboarding_complete', 'account_onboarding_failed', 'account_onboarding_outcome']
                            .includes(entry?.metadata?.type)
                    ) || assistantMessages[assistantMessages.length - 1];
                if (!outcomeMessage?.message) return;

                const normalized = String(outcomeMessage.message).trim();
                setMessages((prev) => {
                    if (prev.some((msg) => msg.sender === 'assistant' && msg.message.trim() === normalized)) {
                        return prev;
                    }
                    return [...prev, ...mapApiMessages([outcomeMessage])];
                });

                const email = res.data?.session?.onboarding?.draft?.email;
                if (status === 'sent' && email) {
                    setRegistrationEmailSent(email);
                }
            } catch {
                // ignore polling errors
            }
        };

        void poll();
        const intervalId = window.setInterval(() => {
            void poll();
        }, 2500);

        return () => {
            cancelled = true;
            window.clearInterval(intervalId);
        };
    }, [registrationStep, activeConversationId]);

    useEffect(() => {
        const isSalesThread = handoffStatus !== 'ai_handling' || (revision>0 && trackerStep==='idle' && registrationStep!=='submitting');
        if (!isOpen || screen !== 'chat' || !activeConversationId || !isSalesThread || handoffBusy) {
            return undefined;
        }

        let cancelled = false;
        let requestActive = false;
        const poll = async () => {
            if (cancelled || requestActive || isSending) return;
            requestActive = true;
            try {
                const res = await api.get(
                    `/chat/conversations/${activeConversationId}/messages`,
                    {
                        params: { guestKey: getChatGuestKey() },
                        meta: { suppressErrorToast: true },
                    } as any,
                );
                if (cancelled) return;
                const nextStatus = normalizeHandoffStatus(res.data?.conversation?.status);
                const hydrated = mapApiMessages(res.data?.messages || []);
                setMessages(current=>{
                    const first=current.findIndex(m=>m.id===hydrated[0]?.id);
                    const previous=first>0?current.slice(0,first).filter(m=>/^[a-f0-9]{24}$/i.test(m.id)):[];
                    const failed=current.filter(m=>m.delivery?.status==='failed' && !hydrated.some(saved=>saved.clientMessageId===m.id));
                    return [...previous,...hydrated,...failed];
                });
                setShowConnectToSales(nextStatus==='ai_handling' && historyOffersSalesHandoff(hydrated,res.data.conversation.offerDismissedAt));
                if(nextStatus!=='ai_handling'){setLeadRequired(false);setContactCapturePurpose(null)}
                setHandoffStatus(nextStatus);
                setConversations((current) =>
                    current.map((thread) =>
                        thread.conversationId === activeConversationId
                            ? mergeThreadIdentity(
                                { ...thread, status: nextStatus },
                                res.data?.conversation,
                                hydrated
                            )
                            : thread,
                    ),
                );
                if (res.data?.conversation?.unreadForCustomer && hydrated.length) {
                    await api.patch(
                        `/chat/conversations/${activeConversationId}/read`,
                        { guestKey: getChatGuestKey(), messageId:hydrated[hydrated.length-1]?.id, deliveredOnly:document.hidden || !shouldAutoScrollRef.current },
                        { meta: { suppressErrorToast: true } } as any,
                    );
                }
            } catch {
                // Polling is best-effort; the next interval retries.
            } finally {
                requestActive = false;
            }
        };

        void poll();
        const visible=()=>{if(!document.hidden) void poll()};
        document.addEventListener('visibilitychange',visible);
        const intervalId = window.setInterval(visible, offline?5000:45000);
        return () => {
            cancelled = true;
            document.removeEventListener('visibilitychange',visible);
            window.clearInterval(intervalId);
        };
    }, [activeConversationId, handoffStatus, isOpen, isSending, screen, revision,offline,away,trackerStep,registrationStep,handoffBusy]);

    const appendMessage = (msg: ChatMessage) =>
        setMessages(prev => [...prev, { ...msg, createdAt: msg.createdAt ?? new Date().toISOString() }]);

    const appendAssistant = (message: string, meta?: ChatMessage['meta']) => {
        appendMessage({
            id: createMessageId('assistant'),
            sender: 'assistant',
            message,
            meta,
        });
        setUnread(prev => (isOpen && screen === 'chat' ? 0 : prev + 1));
    };

    const syncRegistrationFromBackend = (payload: any = {}) => {
        const metadata = payload?.metadata || payload || {};
        const onboarding = payload?.onboarding || payload?.session?.onboarding || null;
        const status = metadata.onboardingStatus || onboarding?.status;
        const step = metadata.onboardingStep || onboarding?.step;
        const draft = onboarding?.draft;

        if (draft) {
            setRegistrationDraft({
                firstName: draft.firstName || '',
                lastName: draft.lastName || '',
                email: draft.email || '',
                phone: draft.phone || '',
            });
        }

        if (status === 'sent' || metadata.type === 'account_onboarding_complete') {
            setRegistrationStep('sent');
            if (metadata.email) setRegistrationEmailSent(metadata.email);
            if (draft?.email) setRegistrationEmailSent(draft.email);
            return;
        }

        if (status === 'submitting') {
            setRegistrationStep('submitting');
            return;
        }

        if (status === 'failed') {
            setRegistrationStep(
                ['firstName', 'lastName', 'email', 'phone'].includes(step) ? (step as RegistrationStep) : 'email'
            );
            return;
        }

        if (status === 'collecting' && ['firstName', 'lastName', 'email', 'phone'].includes(step)) {
            setRegistrationStep(step as RegistrationStep);
        }
    };

    const recoverRegistrationStateAfterError = async () => {
        const conversationId = activeConversationId || await ensureActiveConversationId().catch(() => null);
        if (!conversationId) return false;

        const res = await api.get(`/chat/conversations/${conversationId}`, {
            params: { guestKey: getChatGuestKey() },
            meta: { suppressErrorToast: true },
        } as any);

        syncRegistrationFromBackend({ session: res.data?.session, metadata: res.data?.messages?.at(-1)?.metadata });
        const lastAssistant = [...(res.data?.messages || [])]
            .reverse()
            .find((entry: any) => entry.sender === 'assistant');
        if (lastAssistant?.message) {
            const normalized = String(lastAssistant.message).trim();
            setMessages((prev) => {
                if (prev.some((msg) => msg.sender === 'assistant' && msg.message.trim() === normalized)) {
                    return prev;
                }
                return [
                    ...prev,
                    ...mapApiMessages([lastAssistant]),
                ];
            });
            return true;
        }
        return false;
    };

    const upsertAssistantMessage = (id: string, message: string) => {
        setMessages(prev => {
            const exists = prev.some(msg => msg.id === id);
            if (exists) {
                return prev.map(msg => msg.id === id ? { ...msg, message } : msg);
            }
            return [
                ...prev,
                {
                    id,
                    sender: 'assistant',
                    message,
                    createdAt: new Date().toISOString(),
                },
            ];
        });
    };

    const removeAssistantMessage = (id: string) => {
        setMessages((current) => current.filter((message) => message.id !== id));
    };

    const updateMessageDelivery = (id: string, delivery: ChatMessage['delivery']) => {
        setMessages((current) => current.map((message) => (message.id === id ? { ...message, delivery } : message)));
    };

    const appendTrackerAssistant = async (message: string, meta?: ChatMessage['meta']) => {
        appendAssistant(message,meta);
    };

    const beginRegistration = async (options?: { includeUserMessage?: boolean; triggerMessage?: string }) => {
        setIsSending(true);
        try {
            await createNewConversation('home');
            if (options?.includeUserMessage) {
                appendMessage({
                    id: createMessageId('user'),
                    sender: 'user',
                    message: options.triggerMessage || 'Create an account',
                });
            }
            await sendMessage(options?.triggerMessage || 'Create an account');
        } catch {
            setRegistrationStep('firstName');
            appendAssistant("I'll help you create your AutoSPF+ account.", { type: 'registration' });
            appendAssistant('May I have your first name?', { type: 'registration' });
        } finally {
            setIsSending(false);
        }
        window.setTimeout(() => inputRef.current?.focus(), 120);
    };

    useEffect(() => {
        const openRegistration = () => {
            setIsOpen(true);
            if (registrationStep === 'idle' || registrationStep === 'sent') {
                void beginRegistration({ includeUserMessage: true });
            } else {
                openChat('home');
                window.setTimeout(() => inputRef.current?.focus(), 120);
            }
        };

        window.addEventListener('autospf:open-chat-registration', openRegistration);
        return () => window.removeEventListener('autospf:open-chat-registration', openRegistration);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [registrationStep]);

    const handleRegistrationInput = async (content: string) => {
        setIsSending(true);
        try {
            await sendMessage(content);
        } catch {
            const recovered = await recoverRegistrationStateAfterError().catch(() => false);
            if (!recovered) {
                const resumeStep = registrationStep === 'submitting' ? 'email' : registrationStep;
                appendAssistant(
                    `I could not reach the secure onboarding service right now.\n\n${getRegistrationResumePrompt(resumeStep, registrationDraft)}`,
                    { type: 'registration' }
                );
            }
        } finally {
            setIsSending(false);
        }
    };

    const handleResendSetupEmail = async () => {
        if (!registrationEmailSent || isResendingSetupEmail) return;
        setIsResendingSetupEmail(true);
        try {
            await api.post('/auth/chat-registration/resend', { email: registrationEmailSent }, {
                meta: { suppressErrorToast: true },
            } as any);
            appendAssistant('A fresh secure setup link has been sent to your email.', { type: 'registration' });
            toast.success('Setup email resent');
        } catch (error: any) {
            const retryAfter = error?.response?.data?.data?.retryAfterSeconds;
            const message = retryAfter
                ? `Please wait ${retryAfter} second${retryAfter === 1 ? '' : 's'} before resending.`
                : error?.response?.data?.message || 'Unable to resend the email right now.';
            appendAssistant(message, { type: 'registration' });
        } finally {
            setIsResendingSetupEmail(false);
        }
    };

    const handleChangeRegistrationEmail = () => {
        setRegistrationDraft(prev => ({ ...prev, email: '', phone: '' }));
        setRegistrationEmailSent('');
        setRegistrationStep('email');
        appendAssistant('No problem. What email address should I send the secure setup link to instead?', { type: 'registration' });
        inputRef.current?.focus();
    };

    const appendTrackerLink = async (reference: string) => {
        setTrackerStep('idle');
        setTrackerDraft({ bookingReference: '' });
        await appendTrackerAssistant(TRACKER_LINK_REPLY, {
            type: 'tracker_link',
            trackerUrl: buildTrackerLoginUrl(reference),
            trackerReference: reference,
        });
    };

    const beginNoLoginTrackerLookup = async (message: string) => {
        setLeadRequired(false);
        setContactCapturePurpose(null);
        setPendingMessage(null);
        const reference = extractBookingReference(message);
        const phone = extractPhoneNumber(message);
        if (reference && phone) {
            setTrackerDraft({ bookingReference: reference });
            setTrackerStep('fallbackPhone');
            await verifyTrackerLookup(phone, reference);
            return;
        }
        if (reference) {
            setTrackerDraft({ bookingReference: reference });
            setTrackerStep('fallbackPhone');
            await appendTrackerAssistant(`No worries. I can verify it securely without login. Please enter the registered phone number for ${reference}.`);
            return;
        }
        setTrackerDraft({ bookingReference: '' });
        setTrackerStep('fallbackReference');
        await appendTrackerAssistant('No worries. I can verify it securely without login. Please enter your Appointment Reference Number first.\nIt looks like this: ASPF-XXXXXX-XXXX');
    };

    const beginTrackerLookup = async (message: string) => {
        setLeadRequired(false);
        setContactCapturePurpose(null);
        setPendingMessage(null);
        const reference = extractBookingReference(message);
        if (reference) {
            await appendTrackerLink(reference);
            return;
        }
        setTrackerDraft({ bookingReference: '' });
        setTrackerStep('reference');
        await appendTrackerAssistant(TRACKER_REFERENCE_PROMPT);
    };

    const appendTrackerResult = (tracker: PublicTrackerSummary, trackerUrl: string) => {
        appendAssistant(
            `Verified. Your AutoSPF+ tracker is currently at ${tracker.currentStageLabel || 'Tracker active'}.`,
            { type: 'tracker_result', tracker, trackerUrl }
        );
    };

    const verifyTrackerLookup = async (phone: string, bookingReference = trackerDraft.bookingReference) => {
        if (!bookingReference) {
            setTrackerStep('fallbackReference');
            appendAssistant('Please enter your AutoSPF+ Appointment Reference Number first.');
            return;
        }

        setIsSending(true);
        try {
            const conversationId = await ensureActiveConversationId();
            const res = await api.post('/chat/tracker/verify', {guestKey:getChatGuestKey(),
                conversationId,
                sessionId: conversationId,
                bookingReference,
                phone,
            }, {
                meta: { suppressErrorToast: true },
            } as any);

            const tracker = res.data?.data?.tracker as PublicTrackerSummary | undefined;
            const trackerUrl = res.data?.data?.trackerUrl || '';
            if (!tracker) {
                throw new Error('Missing tracker payload');
            }

            setTrackerStep('idle');
            setTrackerDraft({ bookingReference: '' });
            appendTrackerResult(tracker, trackerUrl);
        } catch (error: any) {
            const message = error?.response?.data?.message
                || "We couldn't verify that booking. Please check the reference and registered phone number, or use Talk to a protection specialist below.";
            setTrackerStep('fallbackReference');
            setTrackerDraft({ bookingReference: '' });
            appendAssistant(message);
        } finally {
            setIsSending(false);
        }
    };

    const handleTrackerInput = async (content: string) => {
        const correction = parseTrackerCorrection(content);
        if (correction) {
            if (correction.field === 'bookingReference') {
                if (trackerStep === 'fallbackReference' || trackerStep === 'fallbackPhone') {
                    setTrackerDraft({ bookingReference: correction.value });
                    setTrackerStep('fallbackPhone');
                    await appendTrackerAssistant(
                        `Got it! Updated your appointment reference to ${correction.value}.\nNow, what registered mobile number should we verify?`
                    );
                    return;
                }

                appendAssistant(`Got it! Updated your appointment reference to ${correction.value}.`);
                await appendTrackerLink(correction.value);
                return;
            }

            if (correction.field === 'phone') {
                if (trackerDraft.bookingReference) {
                    appendAssistant(`Got it! Updated your registered mobile number to ${correction.value}.`);
                    await verifyTrackerLookup(correction.value);
                    return;
                }

                setTrackerStep('fallbackReference');
                setTrackerDraft({ bookingReference: '' });
                await appendTrackerAssistant(
                    `Got it! Updated your registered mobile number to ${correction.value}.\nNow, please enter your Appointment Reference Number so I can verify it.`
                );
                return;
            }
        }

        if (trackerStep === 'reference') {
            if (NO_LOGIN_TRACKER_REGEX.test(content) || LOGIN_PROBLEM_REGEX.test(content)) {
                await beginNoLoginTrackerLookup(content);
                return;
            }

            if (REFERENCE_CONFUSION_REGEX.test(content)) {
                await appendTrackerAssistant(TRACKER_REFERENCE_EXPLANATION_REPLY);
                return;
            }

            if (REFERENCE_NOT_FOUND_REGEX.test(content)) {
                setTrackerStep('phoneLookup');
                await appendTrackerAssistant(TRACKER_PHONE_LOOKUP_PROMPT);
                return;
            }

            const reference = extractBookingReference(content);
            if (reference) {
                await appendTrackerLink(reference);
                return;
            }

            if (looksLikePhoneNumber(content)) {
                setTrackerStep('idle');
                setTrackerDraft({ bookingReference: '' });
                await appendTrackerAssistant(TRACKER_PHONE_LOOKUP_REPLY);
                return;
            }

            if (looksLikeReferenceAttempt(content)) {
                await appendTrackerAssistant(TRACKER_INVALID_REFERENCE_REPLY);
                return;
            }

            await appendTrackerAssistant(TRACKER_REFERENCE_EXPLANATION_REPLY);
            return;
        }

        if (trackerStep === 'phoneLookup') {
            setTrackerStep('idle');
            setTrackerDraft({ bookingReference: '' });
            await appendTrackerAssistant(TRACKER_PHONE_LOOKUP_REPLY);
            return;
        }

        if (trackerStep === 'fallbackReference') {
            const reference = extractBookingReference(content);
            if (!reference) {
                await appendTrackerAssistant('Please enter a valid AutoSPF+ Appointment Reference Number in this format: ASPF-XXXXXX-XXXX.');
                return;
            }
            setTrackerDraft({ bookingReference: reference });
            setTrackerStep('fallbackPhone');
            await appendTrackerAssistant(`Thanks. Now enter the registered phone number for ${reference}.`);
            return;
        }

        if (trackerStep === 'fallbackPhone') {
            await verifyTrackerLookup(content);
        }
    };

    const ensureActiveConversationId = async (): Promise<string> => {
        if (activeConversationId) return activeConversationId;
        const res = await api.post('/chat/conversations', {
            guestKey: getChatGuestKey(),
            source: 'web',
        });
        const conversation = res.data?.conversation as ChatConversationThread;
        const hydrated = mapApiMessages(res.data?.messages || []);

        if (!conversation?.conversationId) {
            throw new Error('Missing conversationId');
        }
        setConversations((prev) => [
            mergeThreadIdentity(conversation, conversation, hydrated),
            ...prev.filter((item) => item.conversationId !== conversation.conversationId),
        ]);
        setActiveConversationId(conversation.conversationId);
        setStoredActiveConversationId(conversation.conversationId);
        setMessages((current) => (current.length > 0 ? current : hydrated));
        setOlder(Boolean(res.data.hasOlder));
        setHandoffStatus(normalizeHandoffStatus(conversation.status));
        setShowConnectToSales(false);
        setDetectedServiceInterest(res.data?.session?.lastServiceInterest || '');
        syncRegistrationFromBackend({ session: res.data?.session });
        return conversation.conversationId;
    };

    const sendMessage = async (content: string, options: SendMessageOptions = {}) => {
        const applyActions = options.applyActions !== false;
        const conversationId = await ensureActiveConversationId();
        const clientMessageId = options.clientMessageId || createMessageId('client');
        let streamStarted = false;
        let streamedReply = '';
        const assistantId = `assistant-${clientMessageId}`;

        try {
            const controller=new AbortController();
            generation.current={controller,conversationId,clientMessageId};
            generate(true);setNotice('');
            const data = await sendChatMessage({
                signal:controller.signal,
                conversationId,
                message: content,
                clientMessageId,
                onActivity:setActivity,
                onStart: () => {
                    streamStarted = true;
                },
                onDelta: (text: string) => {
                    if (!text) return;
                    streamStarted = true;
                    streamedReply += text;
                    upsertAssistantMessage(assistantId, streamedReply);
                },
                onReset: () => {
                    streamStarted = false;
                    streamedReply = '';
                    removeAssistantMessage(assistantId);
                },
                onAttempt: setRequestStatus,
            });
            const reply = String(data?.reply || streamedReply || '').trim();
            if (!reply) {
                throw new ChatRequestError('The AI returned an empty response.', {
                    code: 'AI_BAD_RESPONSE',
                    retryable: true,
                    requestId: data?.requestId,
                });
            }
            syncRegistrationFromBackend({
                ...data,
                metadata: data?.metadata || data,
            });
            if (data?.session?.lastServiceInterest) {
                setDetectedServiceInterest(data.session.lastServiceInterest);
            }

            if (streamStarted) {
                upsertAssistantMessage(assistantId, reply);
            } else {
                appendMessage({ id: assistantId, sender: 'assistant', message: reply });
            }
            setConversations((prev) => {
                const preview = content.trim() || reply.trim();
                const next = prev.map((thread) =>
                    thread.conversationId === conversationId
                        ? {
                              ...thread,
                              lastMessagePreview: preview.slice(0, 120),
                              lastMessageAt: new Date().toISOString(),
                          }
                        : thread,
                );
                const current = next.find((thread) => thread.conversationId === conversationId);
                if (!current) return prev;
                return [current, ...next.filter((thread) => thread.conversationId !== conversationId)];
            });
            setUnread((prev) => (isOpen && screen === 'chat' ? 0 : prev + 1));

            if (applyActions && data?.action?.type === 'open_booking' && onOpenBooking) {
                onOpenBooking({
                    name: data.action.name,
                    serviceName: data.action.serviceName,
                });
            }
            if (applyActions && data?.action?.type === 'tracker_prompt') {
                setTrackerStep('reference');
                setTrackerDraft({ bookingReference: '' });
            }
            if (applyActions && data?.leadRequired) {
                setLeadRequired(true);
                setContactCapturePurpose('quote');
                setPendingMessage(content);
            }
            if (applyActions && shouldOfferSalesHandoff(content, data)) {
                setShowConnectToSales(true);
            }
            setMessages(current => current.map(m => m.id === assistantId
                ? { ...m, meta: {type:data.metadata?.type}, actionChips:data.actionChips }
                : m));
            setActivity('');setRequestStatus('success');
        } catch (error) {
            removeAssistantMessage(assistantId);
            setActivity('');
            if(generation.current?.controller.signal.aborted){setRequestStatus('idle');return}
            setRequestStatus('failed');
            throw error;
        } finally {
            generation.current=null;
            generate(false);
        }
    };

    const handleSendInternal = async (overrideText?: string) => {
        const trimmed = (overrideText ?? input).trim();
        if (!trimmed) return;
        if (handoffStatus === 'unknown' || handoffStatus === 'resolved' || handoffStatus === 'converted') {
            toast.info('This Sales conversation is resolved. Start a new conversation for more help.');
            return;
        }

        shouldAutoScrollRef.current = true;
        forceNextAutoScrollRef.current = true;
        if (screen !== 'chat') {
            openChat(chatReturnTo);
        }

        setShowConnectToSales(false);
        const optimisticMessageId = createMessageId('user');
        appendMessage({
            id: optimisticMessageId,
            sender: 'user',
            message: trimmed,
            delivery: { status: sales?'sending':'sent' },
        });
        setInput('');

        if (sales) {
            setIsSending(true);
            try {
                const conversationId = await ensureActiveConversationId();
                const res = await api.post(
                    `/chat/conversations/${conversationId}/messages`,
                    {
                        guestKey: getChatGuestKey(),
                        senderType: 'customer',clientMessageId:optimisticMessageId,
                        message: trimmed,
                    },
                    { meta: { suppressErrorToast: true } } as any,
                );
                const savedMessage = res.data?.message ? mapApiMessages([res.data.message])[0] : null;
                if (savedMessage) {
                    setMessages((current) =>
                        current.map((message) => (message.id === optimisticMessageId ? savedMessage : message)),
                    );
                }
                const nextStatus = normalizeHandoffStatus(res.data?.conversation?.status);
                setHandoffStatus(nextStatus);
                setConversations((current) =>
                    current.map((thread) =>
                        thread.conversationId === conversationId
                            ? mergeThreadIdentity(
                                  {
                                      ...thread,
                                      status: nextStatus,
                                      lastMessagePreview: trimmed.slice(0, 120),
                                      lastMessageAt: new Date().toISOString(),
                                  },
                                  res.data?.conversation,
                                  savedMessage ? [savedMessage] : [],
                              )
                            : thread,
                    ),
                );
            } catch (error) {
                updateMessageDelivery(optimisticMessageId,{status:'failed',retryable:true});
                toast.error('Unable to send your message to Sales.');
            } finally {
                setIsSending(false);
            }
            return;
        }

        if (registrationStep === 'submitting') {
            if (/\b(try\s+again|retry|resend|ulitin|subukan\s+muli)\b/i.test(trimmed)) {
                await handleRegistrationInput(trimmed);
                return;
            }
            return;
        }

        if (registrationStep === 'sent' && hasCorrectionIntent(trimmed)) {
            await handleRegistrationInput(trimmed);
            return;
        }

        if (registrationStep !== 'idle' && registrationStep !== 'sent') {
            await handleRegistrationInput(trimmed);
            return;
        }

        if (trackerStep !== 'idle') {
            await handleTrackerInput(trimmed);
            return;
        }

        if (NO_LOGIN_TRACKER_REGEX.test(trimmed)) {
            await beginNoLoginTrackerLookup(trimmed);
            return;
        }

        if (!authed && TRACKER_INTENT_REGEX.test(trimmed)) {
            await beginTrackerLookup(trimmed);
            return;
        }

        if (!authed && !GREETING_ONLY_REGEX.test(trimmed) && SIGNUP_INTENT_REGEX.test(trimmed)) {
            setIsSending(true);
            updateMessageDelivery(optimisticMessageId, { status: 'sending' });
            try {
                await sendMessage(trimmed, { clientMessageId: optimisticMessageId });
                updateMessageDelivery(optimisticMessageId, { status: 'sent' });
            } catch {
                if (SIGNUP_INTENT_REGEX.test(trimmed)) {
                    await beginRegistration({ triggerMessage: trimmed });
                    updateMessageDelivery(optimisticMessageId, { status: 'sent' });
                }
            } finally {
                setIsSending(false);
            }
            return;
        }

        const needsLead =
            !authed &&
            !leadName &&
            !leadPhone &&
            QUOTE_INTENT_REGEX.test(trimmed) &&
            CUSTOM_QUOTE_LEAD_REGEX.test(trimmed) &&
            !PRICE_LIST_INTENT_REGEX.test(trimmed);
        if (needsLead) {
            setLeadRequired(true);
            setContactCapturePurpose('quote');
            setPendingMessage(trimmed);
            appendMessage({
                id: createMessageId('assistant'),
                sender: 'assistant',
                message: 'Before I can provide a quote, please share your name and phone number.',
            });
            return;
        }

        setIsSending(true);
        updateMessageDelivery(optimisticMessageId, { status: 'sending' });
        try {
            await sendMessage(trimmed, { clientMessageId: optimisticMessageId });
            updateMessageDelivery(optimisticMessageId, { status: 'sent' });
        } catch (error) {
            const chatError =
                error instanceof ChatRequestError
                    ? error
                    : new ChatRequestError('Unexpected chat error', {
                          code: 'CHAT_UNEXPECTED_ERROR',
                          retryable: true,
                      });
            updateMessageDelivery(optimisticMessageId, {
                status: 'failed',
                code: chatError.code,
                message: getChatFailureMessage(chatError),
                retryable: chatError.retryable,
                requestId: chatError.requestId,
            });
        } finally {
            setIsSending(false);
        }
    };

    const handleSend = async (overrideText?: string) => {
        if (sendGuardRef.current) return;
        sendGuardRef.current = true;
        try {
            await handleSendInternal(overrideText);
        } finally {
            sendGuardRef.current = false;
        }
    };

    // Consume a welcome selection exactly once, after its new thread is active.
    useEffect(()=>{
        if(screen==='chat' && activeConversationId && !isSending && nextPrompt.current){
            const text=nextPrompt.current;nextPrompt.current='';
            void handleSend(text);
        }
    });
    const handleRetryMessage = async (messageId: string) => {
        if (sendGuardRef.current) return;
        const failedMessage = messages.find(
            (message) => message.id === messageId && message.delivery?.status === 'failed',
        );
        if (!failedMessage) return;

        sendGuardRef.current = true;
        shouldAutoScrollRef.current = true;
        forceNextAutoScrollRef.current = true;
        setIsSending(true);
        updateMessageDelivery(messageId, { status: 'sending' });
        try {
            if(sales){
                await api.post('/chat/conversations/'+activeConversationId+'/messages',{guestKey:getChatGuestKey(),clientMessageId:messageId,message:failedMessage.message});
                refresh(n=>n+1);
            }else await sendMessage(failedMessage.message, { clientMessageId: messageId });
            updateMessageDelivery(messageId, { status: 'sent' });
        } catch (error) {
            const chatError =
                error instanceof ChatRequestError
                    ? error
                    : new ChatRequestError('Unexpected chat error', {
                          code: 'CHAT_UNEXPECTED_ERROR',
                          retryable: true,
                      });
            updateMessageDelivery(messageId, {
                status: 'failed',
                code: chatError.code,
                message: getChatFailureMessage(chatError),
                retryable: chatError.retryable,
                requestId: chatError.requestId,
            });
        } finally {
            setIsSending(false);
            sendGuardRef.current = false;
        }
    };

    const performHandoff = async (contact?: { name: string; phone: string }) => {
        const lastUserMessage = [...messages].reverse().find(m => m.sender === 'user')?.message;
        if (handoffBusy || handoffStatus !== 'ai_handling') return;
        setHandoffBusy(true);
        try {
            const conversationId = await ensureActiveConversationId();
            const res = await api.post('/chat/handoff', {
                conversationId,
                sessionId: conversationId,
                guestKey: getChatGuestKey(),
                source: 'web',
                initialMessage: lastUserMessage,
                lastMessage: lastUserMessage,
                serviceInterest: detectedServiceInterest,
                ...(!authed && contact
                    ? {
                        customerName: contact.name,
                        customerPhone: contact.phone,
                    }
                    : {}),
            });
            if (res.data?.success) {
                const nextStatus = normalizeHandoffStatus(res.data?.conversation?.status);
                const hydrated = mapApiMessages(res.data?.messages || []);
                setMessages(hydrated); setOlder(Boolean(res.data.hasOlder));
                setHandoffStatus(nextStatus);
                setShowConnectToSales(false);
                setLeadRequired(false);
                setContactCapturePurpose(null);
                setPendingMessage(null);
                setConversations((current) =>
                    current.map((thread) =>
                        thread.conversationId === conversationId
                            ? mergeThreadIdentity(
                                { ...thread, status: nextStatus },
                                {
                                    ...res.data?.conversation,
                                    lastMessageAt:
                                        res.data?.conversation?.lastMessageAt ||
                                        new Date().toISOString(),
                                },
                                hydrated
                            )
                            : thread,
                    ),
                );
                toast.success('You are now connected to AutoSPF+ Sales.');
                return true;
            }
        } catch (error: any) {
            if (error?.response?.data?.code === 'SALES_CONTACT_REQUIRED') {
                setLeadRequired(true);
                setContactCapturePurpose('handoff');
                setPendingMessage(null);
                toast.info('Share your name and mobile number to connect to Sales.');
                return false;
            }
            toast.error('Unable to connect to Sales right now.');
        } finally {
            setHandoffBusy(false);
        }
        return false;
    };

    const handleLeadSubmit = async () => {
        const name = leadName.trim();
        const phone = leadPhone.trim();
        if (!name || !phone) {
            toast.error('Please enter your name and phone number.');
            return;
        }

        if (contactCapturePurpose === 'handoff') {
            const connected = await performHandoff({ name, phone });
            if (connected) {
                localStorage.setItem('autospf_chat_lead', JSON.stringify({ name, phone }));
            }
            return;
        }

        try {
            const conversationId = await ensureActiveConversationId();
            const res = await api.post('/chat/lead', {guestKey:getChatGuestKey(),
                conversationId,
                sessionId: conversationId,
                name,
                phone,
            });
            localStorage.setItem('autospf_chat_lead', JSON.stringify({ name, phone }));
            setLeadRequired(false);
            setContactCapturePurpose(null);
            if (res.data?.reply) {
                appendMessage({ id: createMessageId('assistant'), sender: 'assistant', message: res.data.reply });
                if (res.data?.action?.type === 'open_booking' && onOpenBooking) {
                    onOpenBooking({ name: res.data.action.name, serviceName: res.data.action.serviceName });
                }
            } else if (pendingMessage) {
                await sendMessage(pendingMessage);
            }
            setPendingMessage(null);
        } catch {
            toast.error('Unable to save lead details.');
        }
    };

    const handleHandoff = async () => {
        if (handoffBusy || handoffStatus !== 'ai_handling') return;
        if (!authed && (!leadName.trim() || !leadPhone.trim())) {
            setLeadRequired(true);
            setContactCapturePurpose('handoff');
            setPendingMessage(null);
            return;
        }
        await performHandoff(
            !authed
                ? { name: leadName.trim(), phone: leadPhone.trim() }
                : undefined,
        );
    };

    const action=async (name:string,body:Record<string,unknown>={})=>{
        if(handoffBusy||!activeConversationId) return;
        setHandoffBusy(true);
        setNotice('');
        const base='/chat/conversations/'+activeConversationId;
        const payload={...body,guestKey:getChatGuestKey()};
        try {
            if(name==='older'){
                const node=messagesScrollRef.current;
                const height=node?.scrollHeight||0;
                const res=await api.get(base+'/messages',{params:{guestKey:getChatGuestKey(),before:messages[0].id}});
                setMessages(current=>[...mapApiMessages(res.data.messages),...current]);
                setOlder(res.data.hasOlder);
                requestAnimationFrame(()=>{if(node)node.scrollTop+=node.scrollHeight-height});
            } else {
                if(name==='vote') await api.patch(base+'/messages/'+body.id+'/vote',payload);
                else await api.post(base+'/actions/'+name,payload);
                if(name!=='vote')setShowConnectToSales(false);
                if(name==='feedback')setNotice('Thank you for your feedback.');
                refresh(n=>n+1);
            }
        }catch{setNotice('Unable to update this conversation. Please try again.');refresh(n=>n+1)}
        finally{setHandoffBusy(false)}
    };

    const chatInputPlaceholder =
        handoffStatus === 'unknown' || handoffStatus === 'resolved' || handoffStatus === 'converted'
            ? 'This conversation is resolved'
            : sales
                ? 'Type your message…'
        : registrationStep === 'firstName' ? 'First name'
            : registrationStep === 'lastName' ? 'Last name'
                : registrationStep === 'email' ? 'Email address'
                    : registrationStep === 'phone' ? 'Mobile number'
                        : registrationStep === 'submitting' ? 'Securing your setup link...'
                            : registrationStep === 'sent' ? 'Email sent. Ask me anything'
                                : trackerStep === 'reference' ? 'Booking reference'
                                    : trackerStep === 'phoneLookup' ? 'Registered mobile number'
                                        : trackerStep === 'fallbackReference' ? 'Appointment reference'
                                            : trackerStep === 'fallbackPhone' ? 'Registered phone number'
                                        : 'Type your message…';

    return (
        <div className={className || 'fixed bottom-3 right-3 left-3 sm:left-auto sm:bottom-4 sm:right-6 z-[5020] flex flex-col items-end gap-3'}>
            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        key="chat-window"
                        data-lenis-prevent="true"
                        variants={windowVariants}
                        initial="hidden"
                        animate="visible"
                        exit="exit"
                        onWheelCapture={containChatScrollGesture}
                        onTouchMoveCapture={containChatScrollGesture}
                        className={`${chatWindowClass} concierge-panel size-${size}`}
                        role="dialog" aria-label="AutoSPF+ Concierge" onKeyDown={e=>{if(e.key==='Escape')setIsOpen(false)}}
                    >
                        {screen === 'messages' && (
                            <ChatMessagesScreen
                                conversations={conversations}
                                onMore={moreThreads ? ()=>void loadConversationsList(conversations[conversations.length-1]?.conversationId).catch(()=>toast.error('Unable to load older conversations')) : undefined}
                                registrationStep={registrationStep}
                                onClose={() => setIsOpen(false)}
                                onSelectConversation={(id) => void openConversation(id, 'messages')}
                                onAskQuestion={handleAskQuestion}
                                onOpenHome={() => setScreen('chat')}
                            />
                        )}

                        {screen === 'chat' && (
                            <ChatConversationScreen
                                isWelcomeMode={isWelcomeMode}
                                welcomeGreeting={welcomeGreeting}
                                photo={draftPhoto?.url} photoError={photoError} progress={progress}
                                choosePhoto={choosePhoto} stop={generating?stop:undefined} authenticated={authed}
                                activity={activity} onHistory={()=>setScreen('messages')} onMinimize={()=>setIsOpen(false)}
                                cancelLead={()=>{setContactCapturePurpose(null);setLeadRequired(false);setPendingMessage(null)}}
                                action={action} notice={notice} hasOlder={hasOlder}
                                onExpand={()=>setSize(n=>(n+1)%3)} size={size} thread={activeThread}
                                away={away} jump={()=>{shouldAutoScrollRef.current=true;scrollChatToBottom()}}
                                typing={typing} offline={offline}
                                messages={messages}
                                input={input}
                                inputFocused={inputFocused}
                                chatInputPlaceholder={chatInputPlaceholder}
                                isSending={isSending}
                                requestStatus={requestStatus}
                                agentIdentity={activeAgentIdentity}
                                handoffStatus={handoffStatus}
                                showConnectToSales={showConnectToSales}
                                handoffBusy={handoffBusy}
                                contactCapturePurpose={contactCapturePurpose}
                                registrationStep={registrationStep}
                                registrationEmailSent={registrationEmailSent}
                                isResendingSetupEmail={isResendingSetupEmail}
                                leadRequired={leadRequired}
                                leadName={leadName}
                                leadPhone={leadPhone}
                                currentUserName={resolvedUserName}
                                messagesScrollRef={messagesScrollRef}
                                endRef={endRef}
                                inputRef={inputRef}
                                onMessagesScroll={handleMessagesScroll}
                                onMessagesUserScroll={handleMessagesUserScroll}
                                onBack={() => setScreen(chatReturnTo)}
                                onClose={() => {setScreen('chat');setIsOpen(false);setSize(0)}}
                                onInputChange={value=>{setInput(value);if(sales)signal(value)}}
                                onInputFocus={() => setInputFocused(true)}
                                onInputBlur={() => setInputFocused(false)}
                                onSend={() => void (draftPhoto?sendPhoto():handleSend())}
                                onSuggestionSelect={(message) => void handleSend(message)}
                                onRetryMessage={(messageId) => void handleRetryMessage(messageId)}
                                onLeadNameChange={setLeadName}
                                onLeadPhoneChange={setLeadPhone}
                                onLeadSubmit={() => void handleLeadSubmit()}
                                onHandoff={() => void handleHandoff()}
                                onStartNewChat={() => startFreshWelcome(chatReturnTo)}
                                onResendSetupEmail={() => void handleResendSetupEmail()}
                                onChangeRegistrationEmail={handleChangeRegistrationEmail}
                            />
                        )}
                    </motion.div>
                )}
            </AnimatePresence>

            <motion.button
                data-chat-launcher={isOpen?"open":"closed"} onClick={handleOpenWidget}
                whileTap={{ scale: 0.95 }}
                className={chatLauncherClass} style={isOpen && size===2?{display:'none'}:undefined}
                aria-label={isOpen ? 'Close chat' : 'Open chat'}
            >
                <AnimatePresence mode="wait" initial={false}>
                    {isOpen ? (
                        <motion.span
                            key="chevron"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: 4 }}
                            transition={{ duration: 0.15 }}
                        >
                            <ChevronDown className="h-6 w-6 text-[#07070A]" strokeWidth={2.25} />
                        </motion.span>
                    ) : (
                        <motion.span
                            key="bubble"
                            initial={{ rotate: 90, opacity: 0, scale: 0.8 }}
                            animate={{ rotate: 0, opacity: 1, scale: 1 }}
                            exit={{ rotate: -90, opacity: 0, scale: 0.8 }}
                            transition={{ duration: 0.15 }}
                        >
                            <LauncherBubbleIcon />
                        </motion.span>
                    )}
                </AnimatePresence>

                <AnimatePresence>
                    {!isOpen && unread > 0 && (
                        <motion.span
                            key="badge"
                            initial={{ scale: 0 }}
                            animate={{ scale: 1 }}
                            exit={{ scale: 0 }}
                            transition={{ type: 'spring', stiffness: 400, damping: 15 }}
                            className="absolute -top-1 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full border-2 border-white bg-red-500 px-1 text-[10px] font-bold text-white"
                        >
                            {unread}
                        </motion.span>
                    )}
                </AnimatePresence>
            </motion.button>
        </div>
    );
}
