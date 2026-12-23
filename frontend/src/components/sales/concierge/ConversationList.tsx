import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Clock3, Search, UserRound } from 'lucide-react';
import ConversationStatusBadge from './ConversationStatusBadge';
import { deriveConciergeTurnState, formatUnassignedWaitAge } from './conciergeState';
import type { ConciergeConversation } from './conciergeTypes';

export type ConversationFilter =
  | 'All'
  | 'Needs Sales'
  | 'Unread'
  | 'Active'
  | 'Unanswered'
  | 'Unassigned'
  | 'Mine'
  | 'Waiting'
  | 'Resolved';

type Props = {
  conversations: ConciergeConversation[];
  selectedId: string | null;
  currentUserId?: string;
  searchTerm: string;
  filter: ConversationFilter;
  draftConversationIds?: ReadonlySet<string>;
  onBack: () => void;
  onSearchChange: (value: string) => void;
  onFilterChange: (filter: ConversationFilter) => void;
  onSelect: (conversationId: string) => void;
};

const PRIMARY_FILTERS: ConversationFilter[] = ['All', 'Needs Sales', 'Unread', 'Active'];
const OVERFLOW_FILTERS: ConversationFilter[] = [
  'Unanswered',
  'Unassigned',
  'Mine',
  'Waiting',
  'Resolved',
];

export default function ConversationList({
  conversations,
  selectedId,
  currentUserId,
  searchTerm,
  filter,
  draftConversationIds,
  onBack,
  onSearchChange,
  onFilterChange,
  onSelect,
}: Props) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    const handlePointer = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [moreOpen]);

  const activeOverflow = OVERFLOW_FILTERS.includes(filter) ? filter : null;

  return (
    <section
      className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-white"
      aria-label="Customer conversations"
    >
      <header className="shrink-0 border-b border-slate-200 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
            aria-label="Back to Sales Dashboard"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-600">Sales</p>
            <h1 className="truncate text-lg font-bold tracking-tight text-slate-950">Concierge Inbox</h1>
          </div>
        </div>

        <label className="relative mt-3.5 block">
          <span className="sr-only">Search concierge conversations</span>
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="search"
            value={searchTerm}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search name, phone, vehicle, ID…"
            className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-sm text-slate-800 outline-none transition focus:border-blue-400 focus:bg-white focus:ring-2 focus:ring-blue-500/15"
          />
        </label>

        <div
          className="mt-3 flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Conversation filters"
        >
          {PRIMARY_FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                onFilterChange(item);
                setMoreOpen(false);
              }}
              aria-pressed={filter === item}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${
                filter === item
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {item}
            </button>
          ))}

          <div ref={moreRef} className="relative">
            <button
              type="button"
              onClick={() => setMoreOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${
                activeOverflow
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <span>{activeOverflow ? `More: ${activeOverflow}` : 'More'}</span>
              <ChevronDown size={12} />
            </button>
            {moreOpen ? (
              <div
                role="menu"
                aria-label="More conversation filters"
                className="absolute right-0 top-[calc(100%+6px)] z-30 min-w-[148px] rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
              >
                {OVERFLOW_FILTERS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    role="menuitemradio"
                    aria-checked={filter === item}
                    onClick={() => {
                      onFilterChange(item);
                      setMoreOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs font-semibold transition ${
                      filter === item
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>{item}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {conversations.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <Search size={18} />
          </span>
          <p className="mt-4 text-sm font-bold text-slate-800">No matching conversations</p>
          <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">
            Try another search or lifecycle filter.
          </p>
        </div>
      ) : (
        <div className="scrollbar-thin flex-1 overflow-y-auto">
          {conversations.map((conversation) => {
            const selected = selectedId === conversation.id;
            const turn = deriveConciergeTurnState(conversation);
            const isMine =
              Boolean(currentUserId) && conversation.assignedSalesId === currentUserId;
            const ownershipLabel = !conversation.assignedSalesId
              ? 'Unassigned'
              : isMine
                ? `You (${conversation.assignedSalesName || 'Sales'})`
                : conversation.assignedSalesName || 'Assigned';
            const isQueuedUnassigned = turn.stage === 'queued';
            const waitOrTimeLabel = isQueuedUnassigned
              ? formatUnassignedWaitAge(conversation.handedOffAt, nowMs)
              : conversation.time;
            const hasSavedDraft = Boolean(draftConversationIds?.has(conversation.id));

            return (
              <button
                key={conversation.id}
                type="button"
                onClick={() => onSelect(conversation.id)}
                aria-pressed={selected}
                className={`relative block w-full border-b border-slate-100 px-4 py-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/40 sm:px-5 ${
                  selected
                    ? 'bg-orange-50/70 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-orange-600'
                    : 'bg-white hover:bg-slate-50/80'
                }`}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-black ring-1 ring-inset ${
                      selected
                        ? 'bg-blue-600 text-white ring-blue-500'
                        : conversation.unread
                          ? 'bg-blue-50 text-blue-700 ring-blue-200'
                          : 'bg-slate-100 text-slate-600 ring-slate-200'
                    }`}
                  >
                    {conversation.initials}
                    {conversation.unread ? (
                      <span
                        className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-orange-600 px-1 text-center text-[10px] font-bold text-white ring-2 ring-white"
                        aria-label={`${conversation.unreadCount || 1} unread`}
                      >
                        {conversation.unreadCount || 1}
                      </span>
                    ) : null}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {conversation.unread ? (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-orange-600"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span
                          className={`truncate text-sm text-slate-900 ${
                            conversation.unread ? 'font-black' : 'font-bold'
                          }`}
                        >
                          {conversation.customerName}
                        </span>
                      </span>
                      <time
                        dateTime={
                          isQueuedUnassigned
                            ? conversation.handedOffAt
                            : conversation.lastMessageAt
                        }
                        title={
                          isQueuedUnassigned
                            ? conversation.handoffTimeLabel
                            : conversation.lastActivityLabel
                        }
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          isQueuedUnassigned
                            ? 'bg-amber-50 text-amber-800'
                            : 'text-slate-400'
                        }`}
                      >
                        {isQueuedUnassigned ? <Clock3 size={10} /> : null}
                        {waitOrTimeLabel}
                      </time>
                    </span>

                    <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                      {conversation.customerId.startsWith('GUEST-')?'Guest':'Registered'} · #{conversation.id.slice(-6).toUpperCase()} · {conversation.serviceInterest}
                    </span>
                    <span
                      className={`mt-1 line-clamp-2 text-xs leading-[1.45] ${
                        conversation.unread ? 'font-semibold text-slate-800' : 'text-slate-500'
                      }`}
                    >
                      {conversation.lastCustomerMessageAt && conversation.lastCustomerMessageAt===conversation.lastMessageAt?'Customer: ':conversation.lastSalesMessageAt && conversation.lastSalesMessageAt===conversation.lastMessageAt?conversation.assignedSalesId===currentUserId?'You: ':'Sales: ':''}
                      {conversation.lastMessagePreview}
                    </span>

                    <span className="mt-2 flex flex-wrap items-center gap-1.5">
                      <ConversationStatusBadge
                        status={conversation.status}
                        label={turn.badgeLabel}
                        tone={turn.badgeTone}
                        compact
                      />
                      <span
                        className={`inline-flex max-w-[140px] items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          !conversation.assignedSalesId
                            ? 'bg-slate-100 text-slate-600'
                            : isMine
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <UserRound size={10} className="shrink-0" />
                        <span className="truncate">{ownershipLabel}</span>
                      </span>
                      {hasSavedDraft ? (
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          Draft
                        </span>
                      ) : null}
                    </span>
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
