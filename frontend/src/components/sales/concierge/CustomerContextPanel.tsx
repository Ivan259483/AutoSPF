import {
  ArrowUpRight,
  CalendarCheck2,
  Clock3,
  Copy,
  Hash,
  Mail,
  MessageSquareText,
  Phone,
  Send,
  Tag,
  UserRoundCheck,
} from 'lucide-react';
import AiHandoffSummary, { type CopilotControls } from './AiHandoffSummary';
import { isPlateRelevantToTask } from './conciergeState';
import type { ConciergeConversation } from './conciergeTypes';

type Props = CopilotControls & {
  conversation: ConciergeConversation | null;
  currentUserId?: string;
  currentAgentName?: string;
  noteText: string;
  busy?: boolean;
  onNoteChange: (conversationId: string, value: string) => void;
  onAddNote: (conversationId: string) => void;
  onAskCustomer: (conversationId: string, field: 'vehicle' | 'plate') => void;
  onInsertGreetingDraft?: (conversationId: string, draft: string) => void;
  onViewBooking?: (conversation: ConciergeConversation) => void;
};

const displayCustomerId = (customerId: string) =>
  customerId.startsWith('GUEST-') ? customerId : `CUS-${customerId.slice(-6).toUpperCase()}`;

export default function CustomerContextPanel({
  conversation,
  currentUserId,
  currentAgentName,
  noteText,
  busy = false,
  onNoteChange,
  onAddNote,
  onAskCustomer,
  onRefresh, onAction, replyDraft,
  onInsertGreetingDraft,
  onViewBooking,
}: Props) {
  if (!conversation) {
    return (
      <aside className="flex min-h-[520px] items-center justify-center border-t border-slate-200 bg-white px-6 text-center lg:col-span-2 xl:col-span-1 xl:min-h-0 xl:border-l xl:border-t-0">
        <div>
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <MessageSquareText size={19} />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-700">Customer context will appear here</p>
        </div>
      </aside>
    );
  }

  const customerId = displayCustomerId(conversation.customerId);
  const resolved = conversation.status === 'Resolved';
  const assignedToOther =
    Boolean(conversation.assignedSalesId) &&
    Boolean(currentUserId) &&
    conversation.assignedSalesId !== currentUserId;
  const canDraftForCustomer = !resolved && !assignedToOther;
  const plateRelevant = isPlateRelevantToTask(conversation) && !conversation.copilot?.plate;

  const details: {
    label: string;
    value: string;
    fullValue?: string;
    icon: typeof Phone;
    ask?: 'vehicle' | 'plate';
  }[] = [
    {
      label: 'Customer ID',
      value: customerId,
      fullValue: conversation.customerId,
      icon: Hash,
    },
    { label: 'Phone', value: conversation.phone, icon: Phone },
    ...(conversation.email && conversation.email !== 'Not provided'
      ? [{ label: 'Email', value: conversation.email, icon: Mail }]
      : []),
    ...(conversation.plate || plateRelevant
      ? [
          {
            label: 'Plate',
            value: conversation.plate || 'Not provided',
            icon: Tag,
            ...(canDraftForCustomer && plateRelevant ? { ask: 'plate' as const } : {}),
          },
        ]
      : []),
    {
      label: 'Assignment',
      value: conversation.assignedSalesName || 'Unassigned',
      icon: UserRoundCheck,
    },
    { label: 'Handoff', value: conversation.handoffTimeLabel, icon: Clock3 },
  ];

  return (
    <aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-white xl:min-h-0 xl:border-l xl:border-slate-200">
      <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 px-5 py-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-black text-white ring-4 ring-slate-100">
          {conversation.initials}
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-bold text-slate-900">{conversation.customerName}</h2>
          <p className="mt-0.5 truncate text-[11px] text-slate-500" title={conversation.customerId}>
            {conversation.customerId.startsWith('GUEST-')?'Guest':'Registered'} · {conversation.source} · #{conversation.id.slice(-6).toUpperCase()}
          </p>
        </div>
      </header>

      <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto px-5 py-4">
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-semibold">Contact &amp; assignment · {conversation.assignedSalesName || 'Unassigned'}</summary>
        <div className="space-y-1.5 pt-2">
          {details.map((detail) => (
            <div key={detail.label} className="grid grid-cols-[16px_80px_minmax(0,1fr)] items-start gap-2">
              <detail.icon size={13} className="mt-1 text-slate-400" />
              <span className="text-[11px] font-medium leading-5 text-slate-500">{detail.label}</span>
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 break-words text-[11px] font-semibold leading-5 text-slate-800">
                <span>{detail.value}</span>
                {detail.fullValue ? (
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard?.writeText(detail.fullValue || '')}
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    aria-label={`Copy full customer ID ${detail.fullValue}`}
                  >
                    <Copy size={11} />
                  </button>
                ) : null}
                {detail.ask && detail.value === 'Not provided' ? (
                  <button
                    type="button"
                    onClick={() => onAskCustomer(conversation.id, detail.ask!)}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    <MessageSquareText size={10} />
                    Ask customer
                  </button>
                ) : null}
              </span>
            </div>
          ))}
        </div>

        </details>
        <AiHandoffSummary
          key={conversation.id}
          onRefresh={onRefresh} onAction={onAction} replyDraft={replyDraft}
          conversation={conversation}
          currentUserId={currentUserId}
          currentAgentName={currentAgentName}
          busy={busy}
          onInsertGreetingDraft={
            onInsertGreetingDraft
              ? (draft) => onInsertGreetingDraft(conversation.id, draft)
              : undefined
          }
        />

        {conversation.linkedBookingId ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-700">
                <CalendarCheck2 size={15} />
                <p className="text-[10px] font-bold uppercase tracking-wide">Linked booking</p>
              </div>
              {onViewBooking ? (
                <button
                  type="button"
                  onClick={() => onViewBooking(conversation)}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  View booking
                  <ArrowUpRight size={11} />
                </button>
              ) : null}
            </div>
            <p className="mt-1 text-sm font-bold text-emerald-950">
              {conversation.linkedBookingReference || conversation.linkedBookingId}
            </p>
          </div>
        ) : null}

        {conversation.feedback?.rating ? (
          <section className="break-words rounded-xl border border-orange-200/70 bg-orange-50/70 p-3.5 text-xs text-slate-800">
            <strong className="font-bold">Customer feedback · {conversation.feedback.rating}/5</strong>
            {conversation.feedback.comment ? <p className="mt-1">{conversation.feedback.comment}</p> : null}
          </section>
        ) : null}

        {!!conversation.recentBookings?.length && (
          <section className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700">
            <h3 className="font-bold text-slate-800">Recent bookings</h3>
            {conversation.recentBookings.map((order, i) => (
              <p className="mt-1.5 break-words text-[11px] text-slate-600" key={order.bookingReference || i}>
                {[
                  order.bookingDate,
                  order.bookingReference,
                  order.status,
                  order.invoiceId,
                  order.paymentStatus,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            ))}
          </section>
        )}

        <section aria-labelledby="concierge-notes-heading" className="border-t border-slate-200 pt-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 id="concierge-notes-heading" className="text-sm font-bold text-slate-800">
                Internal notes
              </h3>
              <p className="text-[10px] text-slate-400">Staff only · Never sent to customer</p>
            </div>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
              {conversation.internalNotes.length}
            </span>
          </div>

          {assignedToOther ? (
            <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
              Assigned to {conversation.assignedSalesName}. Only the assigned specialist can add notes.
            </p>
          ) : (
            <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-500/10">
              <label htmlFor={`concierge-note-${conversation.id}`} className="sr-only">
                Internal note for {conversation.customerName}
              </label>
              <textarea
                id={`concierge-note-${conversation.id}`}
                value={noteText}
                onChange={(event) => onNoteChange(conversation.id, event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    if (noteText.trim() && !busy) onAddNote(conversation.id);
                  }
                }}
                rows={2}
                maxLength={2000}
                placeholder={`Add a private note for ${conversation.customerName}…`}
                className="w-full resize-y border-0 bg-transparent text-sm leading-5 text-slate-800 outline-none placeholder:text-slate-400 focus:ring-0"
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => onAddNote(conversation.id)}
                  disabled={!noteText.trim() || busy}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400"
                >
                  <Send size={11} />
                  Add note
                </button>
              </div>
            </div>
          )}

          <div className="mt-3 divide-y divide-slate-100">
            {conversation.internalNotes.length ? (
              conversation.internalNotes.map((note) => (
                <article key={note.id} className="py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-xs font-bold text-slate-800">{note.author}</p>
                    <time className="shrink-0 text-[10px] text-slate-400">{note.time}</time>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-600">{note.text}</p>
                </article>
              ))
            ) : (
              <p className="py-4 text-center text-xs text-slate-400">No internal notes yet.</p>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}
