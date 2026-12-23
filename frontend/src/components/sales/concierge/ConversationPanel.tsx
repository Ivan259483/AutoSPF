import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  ArrowDown,
  ArrowUpRight,
  Bot,
  CalendarCheck2,
  CalendarClock,
  CalendarPlus2,
  Check,
  ChevronDown,
  Clock3,
  Eye,
  MoreHorizontal,
  PanelRightOpen,
  PhilippinePeso,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  UserRound,
  UserRoundCheck,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ChatPhoto } from '../../chat/ChatPhoto';
import ConciergeTools from './ConciergeTools';
import ConversationStatusBadge from './ConversationStatusBadge';
import { conciergeApi } from './conciergeApi';
import {
  deduplicateMessages,
  deriveConciergeTurnState,
  formatResolutionReasonLabel,
  formatUnassignedWaitAge,
} from './conciergeState';
import type {
  ConciergeConversation,
  ConciergeMessage,
  ResolutionReason,
} from './conciergeTypes';

type Props = {
  conversation: ConciergeConversation | null;
  currentUserId?: string;
  replyText: string;
  busy?: boolean;
  typing: boolean;
  administrator: boolean;
  replyInputRef?: React.RefObject<HTMLTextAreaElement | null>;
  onReplyChange: (conversationId: string, value: string) => void;
  onSend: (conversationId: string) => void;
  onResolve: (conversationId: string, reason: ResolutionReason) => void;
  onDelete: (conversationId: string) => Promise<boolean>;
  onReopen: (conversationId: string) => void;
  onCreateBooking: (conversationId: string) => void;
  onViewBooking: (conversation: ConciergeConversation) => void;
  onTakeConversation: (conversationId: string) => void;
  onSetWaiting: (conversationId: string) => void;
  onSendPricing: (conversationId: string) => void;
  onOfferSchedule: (conversationId: string) => void;
  onList?:()=>void;
  onOpenContextDrawer?: () => void;
  onRefresh: () => void;
  onRead: (id: string, messageId: string, deliveredOnly: boolean) => void;
};

const TEMPLATES = [
  {
    label: 'Vehicle information',
    text: 'Could you share your vehicle make, model, and year so I can check the exact service options for you?',
  },
  {
    label: 'Scheduling',
    text: 'What date works best for you? I’ll check live appointment availability before offering a time.',
  },
  {
    label: 'Payment',
    text: 'Once your booking details are confirmed, I can explain the current payment and reservation requirements.',
  },
  {
    label: 'Follow-up',
    text: 'Hi! I’m following up on your service inquiry. Would you like to continue with pricing or appointment scheduling?',
  },
  {
    label: 'Thank you',
    text: 'Thank you for contacting AutoSPF+. Please let me know if there is anything else I can help you with.',
  },
];

const RESOLUTION_REASONS: { value: ResolutionReason; label: string }[] = [
  { value: 'booking_created', label: 'Booking created' },
  { value: 'question_answered', label: 'Question answered' },
  { value: 'customer_declined', label: 'Customer declined' },
  { value: 'no_response', label: 'No response' },
  { value: 'duplicate_spam', label: 'Duplicate / spam' },
  { value: 'other', label: 'Other' },
];

function MessageBubble({
  message,
  thread,
}: {
  message: ConciergeMessage;
  thread?: string;
}) {
  if (message.sender === 'system') {
    return (
      <div className="flex justify-center py-1">
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-medium text-slate-500 shadow-2xs">
          {message.senderName && message.text === 'Sales joined the conversation.'
            ? `${message.senderName} joined the conversation.`
            : message.text}
        </span>
      </div>
    );
  }

  const isCustomer = message.sender === 'customer';
  const isAi = message.sender === 'ai';
  const label = isCustomer
    ? 'Customer'
    : isAi
      ? 'SPFie · AutoSPF+ AI'
      : `${message.senderName || 'Sales'} · Sales`;

  return (
    <div className={`flex ${isCustomer ? 'justify-start' : 'justify-end'}`}>
      <div
        className={`flex max-w-[86%] flex-col sm:max-w-[76%] ${
          isCustomer ? 'items-start' : 'items-end'
        }`}
      >
        <div className="mb-1 flex items-center gap-1.5 px-1">
          {isCustomer ? (
            <UserRound size={11} className="text-slate-400" />
          ) : isAi ? (
            <Bot size={11} className="text-amber-600" />
          ) : (
            <UserRoundCheck size={11} className="text-blue-600" />
          )}
          <span
            className={`text-[10px] font-bold uppercase tracking-wide ${
              isAi
                ? 'text-amber-700'
                : !isCustomer
                  ? 'text-blue-700'
                  : 'text-slate-400'
            }`}
          >
            {label}
          </span>
        </div>

        <div
          className={`whitespace-pre-wrap [overflow-wrap:anywhere] rounded-2xl px-4 py-2.5 text-sm leading-6 ${
            isCustomer
              ? 'rounded-tl-md bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-200/70'
              : isAi
                ? 'rounded-tr-md border border-amber-200/80 bg-amber-50/55 text-slate-800'
                : 'rounded-tr-md bg-slate-900 text-white shadow-xs'
          }`}
        >
          {message.photo ? (
            thread ? (
              <ChatPhoto thread={thread} id={message.id} staff />
            ) : (
              <small className="mb-1 block text-xs opacity-75">
                Photo visible to the assigned specialist
              </small>
            )
          ) : null}
          <span>{message.text}</span>{' '}
          <span
            className={`ml-3 inline-block text-[10px] ${
              isCustomer
                ? 'text-slate-400'
                : isAi
                  ? 'text-slate-500'
                  : 'text-blue-100'
            }`}
          >
            {message.sentAt} {message.receipt}
          </span>
        </div>
      </div>
    </div>
  );
}

export default function ConversationPanel({
  conversation,
  currentUserId,
  replyText,
  busy = false,
  typing,
  administrator,
  replyInputRef,
  onReplyChange,
  onSend,
  onResolve,
  onDelete,
  onReopen,
  onCreateBooking,
  onViewBooking,
  onTakeConversation,
  onSetWaiting,
  onSendPricing,
  onOfferSchedule,
  onList,onOpenContextDrawer,
  onRefresh,
  onRead,
}: Props) {
  const [near, setNear] = useState(true);
  const nearRef = useRef(true);
  const initialScrolledForIdRef = useRef<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const localTextAreaRef = useRef<HTMLTextAreaElement>(null);
  const textAreaRef = replyInputRef || localTextAreaRef;
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const [older, setOlder] = useState<ConciergeMessage[]>([]);
  const [more, setMore] = useState<boolean | undefined>(undefined);
  const [paging, setPaging] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [resolutionReason, setResolutionReason] =
    useState<ResolutionReason>('question_answered');

  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointer = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [moreMenuOpen]);

  const allMessages = useMemo(
    () => (conversation ? deduplicateMessages(older, conversation.messages) : []),
    [older, conversation],
  );
  const last = conversation?.messages[conversation.messages.length - 1];
  const readReceiptRef = useRef('');

  useEffect(() => {
    if (
      !conversation?.unread ||
      Boolean(conversation.lastMessageAt && last?.createdAt && Date.parse(conversation.lastMessageAt)>Date.parse(last.createdAt)) ||
      !currentUserId ||
      currentUserId !== conversation.assignedSalesId ||
      !last
    ) {
      return;
    }
    const key = `${conversation.id}:${last.id}:${near && visible ? 'read' : 'delivered'}`;
    if (key === readReceiptRef.current) return;
    readReceiptRef.current = key;
    onRead(conversation.id, last.id, !near || !visible);
  }, [conversation, currentUserId, last, near, visible, onRead]);

  useLayoutEffect(() => {
    const textarea = textAreaRef.current;
    if (!textarea) return;
    textarea.style.height = '0px';
    const compactMin = replyText || composerFocused ? 40 : 34;
    textarea.style.height = `${Math.min(136, Math.max(compactMin, textarea.scrollHeight))}px`;
  }, [replyText, composerFocused, textAreaRef]);

  const scrollToLatest = (behavior: ScrollBehavior = 'auto') => {
    const node = scrollContainerRef.current;
    if (!node) return;
    nearRef.current = true;
    setNear(true);
    node.scrollTo({ top: node.scrollHeight, behavior });
  };

  useLayoutEffect(() => {
    if (!conversation || conversation.messages.length === 0) return;
    if (initialScrolledForIdRef.current !== conversation.id) {
      initialScrolledForIdRef.current = conversation.id;
      scrollToLatest('auto');
      return;
    }
    if (nearRef.current) {
      scrollToLatest('auto');
    }
  }, [conversation?.id, last?.id, conversation?.messages.length]);

  if (!conversation) {
    return (
      <section className="flex min-h-0 items-center justify-center border-t border-slate-200 bg-slate-50/40 px-6 text-center lg:border-l lg:border-t-0 xl:min-h-0">
        <div>
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-blue-600">
            <Bot size={23} />
          </span>
          <h2 className="mt-4 text-base font-bold text-slate-900">
            Select a customer conversation
          </h2>
          <p className="mt-1.5 max-w-sm text-sm leading-6 text-slate-500">
            Choose a handoff to review context and continue as Sales.
          </p>
        </div>
      </section>
    );
  }

  const turn = deriveConciergeTurnState(conversation);
  const resolved = turn.stage === 'resolved';
  const assignedToOther =
    Boolean(conversation.assignedSalesId) &&
    Boolean(currentUserId) &&
    conversation.assignedSalesId !== currentUserId;
  const unassigned = !conversation.assignedSalesId && !resolved;
  const canDraft = !resolved && !assignedToOther && Boolean(currentUserId);
  const canSendReply = canDraft && !unassigned;
  const canDelete = !assignedToOther || administrator;
  const canSetWaiting =
    !resolved &&
    !unassigned &&
    !assignedToOther &&
    turn.hasFirstHumanReply &&
    conversation.status !== 'Waiting for Customer';

  const waitingDisabledReason = unassigned
    ? 'Accept conversation first'
    : assignedToOther
      ? `Assigned to ${conversation.assignedSalesName}`
      : !turn.hasFirstHumanReply
        ? 'Send your first human reply before waiting for customer'
        : conversation.status === 'Waiting for Customer'
          ? 'Already marked waiting for customer'
          : '';

  const disabledComposerExplanation = resolved
    ? `Conversation resolved${
        conversation.resolutionReason
          ? ` (${formatResolutionReasonLabel(conversation.resolutionReason)})`
          : ''
      }. Reopen to send a follow-up.`
    : assignedToOther
      ? `Assigned to ${conversation.assignedSalesName}. Reply and booking actions are disabled for other specialists.`
      : unassigned
        ? replyText.trim()
          ? 'Draft saved to this conversation — click Accept conversation to send.'
          : 'You can draft a reply now. Accept conversation before sending to the customer.'
        : '';

  const waitAgeLabel =
    turn.stage === 'queued'
      ? formatUnassignedWaitAge(conversation.handedOffAt)
      : '';

  return (
    <section className="flex min-h-0 min-w-0 flex-col overflow-hidden border-t border-slate-200 bg-white lg:border-l lg:border-t-0 xl:min-h-0">
      <header className="shrink-0 border-b border-slate-200 px-4 py-3.5 sm:px-5 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {onList&&<button onClick={onList} className="rounded-lg border px-2 py-1 text-xs font-semibold text-blue-700">‹ Inbox</button>}
            <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 sm:flex text-xs font-black text-white ring-4 ring-blue-50">
              {conversation.initials}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-bold text-slate-950">
                  {conversation.customerName}
                </h2>
                <ConversationStatusBadge
                  status={conversation.status}
                  label={turn.badgeLabel}
                  tone={turn.badgeTone}
                  compact
                />
                {turn.hasBooking ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                    <CalendarCheck2 size={10} />
                    {conversation.linkedBookingReference || 'Booking linked'}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span>
                  {unassigned
                    ? `Unassigned · Waiting ${waitAgeLabel.toLowerCase()}`
                    : assignedToOther
                      ? `Assigned to ${conversation.assignedSalesName}`
                      : `Assigned to you (${conversation.assignedSalesName || 'Sales'})`}
                </span>
                <span aria-hidden="true">·</span>
                <span>AI paused</span>
                {resolved && conversation.resolutionReason ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Reason: {formatResolutionReasonLabel(conversation.resolutionReason)}
                    </span>
                  </>
                ) : null}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 max-sm:gap-1 max-sm:[&>button]:px-2">
            {/* One clear primary action for the current state */}
            {unassigned ? (
              <button
                type="button"
                onClick={() => onTakeConversation(conversation.id)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:opacity-50"
              >
                <UserRoundCheck size={14} />
                Accept conversation
              </button>
            ) : turn.hasBooking ? (
              <button
                type="button"
                onClick={() => onViewBooking(conversation)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <CalendarCheck2 size={14} />
                View booking
                <ArrowUpRight size={13} />
              </button>
            ) : resolved ? (
              <button
                type="button"
                onClick={() => onReopen(conversation.id)}
                disabled={busy || assignedToOther}
                title={
                  assignedToOther
                    ? `Assigned to ${conversation.assignedSalesName}`
                    : 'Reopen conversation'
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <RotateCcw size={13} />
                Reopen
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onCreateBooking(conversation.id)}
                disabled={busy || assignedToOther}
                title={
                  assignedToOther
                    ? `Assigned to ${conversation.assignedSalesName}`
                    : 'Create booking from this conversation'
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <CalendarPlus2 size={14} />
                Create Booking
              </button>
            )}

            {/* Keep Resolve prominent once accepted & active; show Reopen beside View booking when resolved */}
            {!unassigned && !resolved ? (
              <button
                type="button"
                onClick={() => setResolveOpen(true)}
                disabled={busy || assignedToOther}
                title={
                  assignedToOther
                    ? `Assigned to ${conversation.assignedSalesName}`
                    : 'Resolve conversation with a reason'
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Check size={13} />
                Resolve
              </button>
            ) : resolved && turn.hasBooking ? (
              <button
                type="button"
                onClick={() => onReopen(conversation.id)}
                disabled={busy || assignedToOther}
                title={
                  assignedToOther
                    ? `Assigned to ${conversation.assignedSalesName}`
                    : 'Reopen conversation'
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw size={13} />
                Reopen
              </button>
            ) : null}

            {/* Responsive right-column drawer trigger below xl */}
            {onOpenContextDrawer ? (
              <button
                type="button"
                onClick={onOpenContextDrawer}
                aria-label="Customer details and notes"
                title="Customer details and notes"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
              >
                <PanelRightOpen size={14} />
                <span className="hidden sm:inline">Details</span>
              </button>
            ) : null}

            {/* Secondary actions menu (permanent Delete moved out of main action row) */}
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((open) => !open)}
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                aria-label="More conversation actions"
                title="More actions"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
              >
                <MoreHorizontal size={16} />
              </button>

              {moreMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Secondary conversation actions"
                  className="absolute right-0 top-[calc(100%+6px)] z-30 w-[min(16rem,65vw)] rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
                >
                  {!resolved ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busy || !canSetWaiting}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          onSetWaiting(conversation.id);
                        }}
                        className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Clock3 size={13} />
                          Mark waiting for customer
                        </span>
                        {waitingDisabledReason ? (
                          <span className="mt-0.5 text-[10px] font-normal text-slate-400">
                            {waitingDisabledReason}
                          </span>
                        ) : null}
                      </button>

                      {!unassigned && !assignedToOther ? (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy || Boolean(conversation.reviewStartedAt)}
                          onClick={() => {
                            setMoreMenuOpen(false);
                            void conciergeApi
                              .review(conversation.id)
                              .then(onRefresh)
                              .catch(() =>
                                toast.error('Unable to start review. Refresh and check ownership.'),
                              );
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          <Eye size={13} />
                          {conversation.reviewStartedAt
                            ? 'Customer notified of review'
                            : 'Notify customer review started'}
                        </button>
                      ) : null}
                      <div className="my-1 h-px bg-slate-100" />
                    </>
                  ) : null}

                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy || !canDelete}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setDeleteOpen(true);
                    }}
                    className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left text-xs font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Trash2 size={13} />
                      Delete conversation permanently…
                    </span>
                    {!canDelete ? (
                      <span className="mt-0.5 text-[10px] font-normal text-slate-400">
                        Only {conversation.assignedSalesName} or an Administrator can delete.
                      </span>
                    ) : null}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          const node = e.currentTarget;
          const isNearBottom = node.scrollHeight - node.clientHeight - node.scrollTop < 80;
          nearRef.current = isNearBottom;
          if (isNearBottom !== near) setNear(isNearBottom);
        }}
        className="scrollbar-thin relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-50/25"
      >
        <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-7 lg:px-9">
          {(more ?? conversation.hasOlder) ? (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={paging}
                onClick={async () => {
                  const node = scrollContainerRef.current;
                  const prevHeight = node?.scrollHeight || 0;
                  const cursorId = (older[0] || conversation.messages[0])?.id;
                  if (!cursorId) return;
                  setPaging(true);
                  try {
                    const page = await conciergeApi.detail(conversation.id, cursorId);
                    setOlder((curr) => deduplicateMessages(page.messages, curr));
                    setMore(Boolean(page.hasOlder));
                    requestAnimationFrame(() => {
                      if (node) node.scrollTop += node.scrollHeight - prevHeight;
                    });
                  } catch {
                    toast.error('Could not load earlier messages');
                  } finally {
                    setPaging(false);
                  }
                }}
                className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50"
              >
                {paging ? 'Loading earlier messages…' : 'Load earlier messages'}
              </button>
            </div>
          ) : null}

          {allMessages.length ? (
            allMessages.map((message, i, all) => {
              const day =
                message.createdAt && new Date(message.createdAt).toLocaleDateString();
              const prevDay =
                all[i - 1]?.createdAt &&
                new Date(all[i - 1]!.createdAt!).toLocaleDateString();
              return (
                <div key={message.id}>
                  {day && day !== prevDay ? (
                    <p className="mb-4 text-center text-[11px] font-medium text-slate-400">
                      {day}
                    </p>
                  ) : null}
                  <MessageBubble
                    message={message}
                    thread={
                      currentUserId && currentUserId === conversation.assignedSalesId
                        ? conversation.id
                        : undefined
                    }
                  />
                </div>
              );
            })
          ) : (
            <p className="py-16 text-center text-sm text-slate-400">
              No messages in this handoff yet.
            </p>
          )}

          {typing ? (
            <p role="status" className="text-xs font-medium text-slate-500">
              {conversation.customerName} is typing…
            </p>
          ) : null}
        </div>

        {!near && allMessages.length > 0 ? (
          <div className="sticky bottom-3 mt-auto flex justify-center pb-1">
            <button
              type="button"
              onClick={() => scrollToLatest('smooth')}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-md hover:bg-slate-50"
            >
              <ArrowDown size={13} />
              Latest messages
            </button>
          </div>
        ) : null}
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 lg:px-6">
        {disabledComposerExplanation ? (
          <p
            id="concierge-composer-status"
            className="mx-auto mb-2 w-full max-w-4xl text-[11px] font-medium text-slate-500"
          >
            {disabledComposerExplanation}
          </p>
        ) : null}

        <div className="relative mx-auto w-full max-w-4xl rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-[0_8px_24px_-20px_rgba(15,23,42,0.3)] focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-500/10">
          {templatesOpen ? (
            <div className="absolute bottom-[calc(100%+8px)] left-0 z-20 w-full max-w-sm overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
              {TEMPLATES.map((template) => (
                <button
                  key={template.label}
                  type="button"
                  onClick={() => {
                    onReplyChange(conversation.id, replyText && replyText!=='/'?replyText+'\n'+template.text:template.text);
                    setTemplatesOpen(false);
                    textAreaRef.current?.focus();
                  }}
                  className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-50"
                >
                  <span className="block text-xs font-bold text-slate-800">
                    {template.label}
                  </span>
                  <span className="mt-0.5 block line-clamp-1 text-[11px] text-slate-500">
                    {template.text}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          <label htmlFor="sales-concierge-reply" className="sr-only">
            Reply to {conversation.customerName} as Sales
          </label>
          <textarea
            ref={textAreaRef as React.RefObject<HTMLTextAreaElement>}
            id="sales-concierge-reply"
            aria-describedby={
              disabledComposerExplanation ? 'concierge-composer-status' : undefined
            }
            value={replyText}
            onFocus={() => setComposerFocused(true)}
            onBlur={() => setComposerFocused(false)}
            onChange={(event) => {
              onReplyChange(conversation.id, event.target.value);
              setTemplatesOpen(event.target.value === '/');
            }}
            disabled={!canDraft || busy}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                if (canSendReply && replyText.trim() && !busy) {
                  onSend(conversation.id);
                }
              }
            }}
            rows={1}
            placeholder={
              resolved
                ? 'Conversation is resolved'
                : assignedToOther
                  ? `Assigned to ${conversation.assignedSalesName}`
                  : unassigned
                    ? 'Draft a reply… (Accept conversation to send)'
                    : `Reply to ${conversation.customerName}… Type / for templates`
            }
            className="max-h-36 min-h-[34px] w-full resize-none overflow-y-auto border-0 bg-transparent px-1 py-1 text-sm leading-6 text-slate-800 outline-none placeholder:text-slate-400 focus:ring-0 disabled:bg-transparent disabled:text-slate-400"
          />

          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-1.5">
            <div className="flex flex-wrap items-center gap-1 max-sm:[&>button]:px-1">
              <button
                type="button"
                disabled={!canDraft || busy}
                onClick={() => setTemplatesOpen((open) => !open)}
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:opacity-50"
                aria-label="Open Sales response templates"
              >
                <Sparkles size={13} />
                Templates
                <ChevronDown size={11} />
              </button>

              <button
                type="button"
                onClick={() => onSendPricing(conversation.id)}
                disabled={!canSendReply || busy}
                title={
                  unassigned
                    ? 'Accept conversation before sending pricing'
                    : assignedToOther
                      ? `Assigned to ${conversation.assignedSalesName}`
                      : 'Send catalog pricing'
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <PhilippinePeso size={12} />
                Pricing
              </button>

              <button
                type="button"
                onClick={() => onOfferSchedule(conversation.id)}
                disabled={!canSendReply || busy}
                title={
                  unassigned
                    ? 'Accept conversation before offering schedules'
                    : assignedToOther
                      ? `Assigned to ${conversation.assignedSalesName}`
                      : 'Offer available schedule slots'
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <CalendarClock size={12} />
                Schedule
              </button>

              {!resolved && !unassigned && (!assignedToOther || administrator) ? (
                <ConciergeTools
                  conversation={conversation}
                  draft={replyText}
                  onDraft={onReplyChange}
                  onRefresh={onRefresh}
                  transferOnly={assignedToOther}
                />
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => onSend(conversation.id)}
              disabled={!replyText.trim() || !canSendReply || busy}
              title={
                unassigned
                  ? 'Accept conversation before sending your reply'
                  : assignedToOther
                    ? `Assigned to ${conversation.assignedSalesName}`
                    : !replyText.trim()
                      ? 'Enter a message to send'
                      : `Send reply to ${conversation.customerName}`
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
            >
              {unassigned ? 'Accept to send' : 'Send'}
              <Send size={13} />
            </button>
          </div>
        </div>
      </div>

      <DialogPrimitive.Root open={resolveOpen} onOpenChange={setResolveOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[80] bg-slate-950/35" />
          <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-[81] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl focus:outline-none">
            <div className="flex items-start justify-between">
              <div>
                <DialogPrimitive.Title className="text-base font-bold text-slate-900">
                  Resolve conversation with {conversation.customerName}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-1 text-xs leading-5 text-slate-500">
                  Choose a reason for activity history and reporting. The transcript and any
                  linked booking remain intact.
                </DialogPrimitive.Description>
              </div>
              <DialogPrimitive.Close className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
                <X size={16} />
              </DialogPrimitive.Close>
            </div>
            <div className="mt-4 space-y-2">
              {RESOLUTION_REASONS.map((reason) => (
                <label
                  key={reason.value}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-semibold ${
                    resolutionReason === reason.value
                      ? 'border-blue-300 bg-blue-50 text-blue-800'
                      : 'border-slate-200 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="resolution"
                    value={reason.value}
                    checked={resolutionReason === reason.value}
                    onChange={() => setResolutionReason(reason.value)}
                  />
                  {reason.label}
                </label>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
              </DialogPrimitive.Close>
              <button
                type="button"
                onClick={() => {
                  onResolve(conversation.id, resolutionReason);
                  setResolveOpen(false);
                }}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold text-white ${
                  resolutionReason === 'duplicate_spam'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                Resolve conversation
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <DialogPrimitive.Root open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[80] bg-slate-950/40" />
          <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-[81] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-red-100 bg-white p-5 shadow-2xl focus:outline-none">
            <div className="flex items-start justify-between gap-4">
              <div>
                <DialogPrimitive.Title className="text-base font-bold text-slate-900">
                  Permanently delete conversation?
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-1.5 text-sm leading-6 text-slate-500">
                  This permanently removes the conversation, messages, internal notes, and chat
                  session for <strong>{conversation.customerName}</strong>. Any booking already
                  created from this conversation and the deletion audit log will be preserved.
                </DialogPrimitive.Description>
              </div>
              <DialogPrimitive.Close
                disabled={busy}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={16} />
              </DialogPrimitive.Close>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancel
                </button>
              </DialogPrimitive.Close>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const targetId = conversation.id;
                  void onDelete(targetId).then((deleted) => {
                    if (deleted) setDeleteOpen(false);
                  });
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-red-300"
              >
                <Trash2 size={15} />
                {busy ? 'Deleting…' : 'Delete conversation'}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </section>
  );
}
