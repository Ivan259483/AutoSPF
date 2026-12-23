import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useConciergeSync } from '@/hooks/useConciergeSync';
import BookingFromChatModal from './BookingFromChatModal';
import ConciergeActionModal from './ConciergeActionModal';
import ConversationList, { type ConversationFilter } from './ConversationList';
import ConversationPanel from './ConversationPanel';
import CustomerContextPanel from './CustomerContextPanel';
import { conciergeApi } from './conciergeApi';
import {
  clearThreadDraftIfMatches,
  deriveConciergeTurnState,
  getThreadDraft,
  isPlateRelevantToTask,
  setThreadDraft,
  type ThreadDraftStore,
} from './conciergeState';
import type {
  ConciergeConversation,
  CopilotAction,
  ConciergeMessageContext,
  ConversationStatus,
  ResolutionReason,
} from './conciergeTypes';

type Props = { onBack: () => void };
const BACKUP_POLL_MS = 30_000;

function normalize(value: string) {
  return value.trim().toLocaleLowerCase('en-PH');
}

function mergeConversation(
  current: ConciergeConversation | undefined,
  incoming: ConciergeConversation,
) {
  return {
    ...incoming,
    copilot:incoming.copilot ?? current?.copilot,
    hasHumanReply: incoming.hasHumanReply ?? current?.hasHumanReply,
    firstSalesReplyAt: incoming.firstSalesReplyAt ?? null,
    lastSalesMessageAt: incoming.lastSalesMessageAt ?? null,
    recentBookings: incoming.recentBookings ?? current?.recentBookings,
    hasOlder: incoming.hasOlder ?? current?.hasOlder,
    messages: incoming.messages.length ? incoming.messages : current?.messages || [],
    internalNotes: incoming.internalNotes.length
      ? incoming.internalNotes
      : current?.internalNotes || [],
  };
}

export default function SalesConciergeInbox({ onBack }: Props) {
  const { user } = useAuth();
  const currentUserId = String(user?.id || (user as any)?._id || '');
  const currentAgentName = String(user?.name || '').trim();

  const [conversations, setConversations] = useState<ConciergeConversation[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const workspace = useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(0);
  const [showList,setShowList]=useState(()=>!new URLSearchParams(location.search).has('conversation'));
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
    if(workspace.current)observer.observe(workspace.current);
    return ()=>observer.disconnect();
  },[]);
  const compact=width<750;
  const drawer=width<1060;
  useEffect(()=>{ if(!drawer)setContextOpen(false); },[drawer]);
  const [contextOpen, setContextOpen] = useState(false);
  const [filter, setFilter] = useState<ConversationFilter>('All');
  const [activeConversationId, setActiveConversationId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('conversation'),
  );

  // Per-thread draft and action state strictly keyed by conversationId
  const [replyDrafts, setReplyDrafts] = useState<ThreadDraftStore>({});
  const [noteDrafts, setNoteDrafts] = useState<ThreadDraftStore>({});
  const [busyById, setBusyById] = useState<Record<string, boolean>>({});
  const busyRef = useRef<Set<string>>(new Set());
  const retryById = useRef<Record<string, { key: string; id: string }>>({});
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [bookingConversationId, setBookingConversationId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    mode: 'pricing' | 'schedule';
    conversationId: string;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');
  const listRequestActive = useRef(false);
  const detailRequests=useRef(new Map<string,number>());
  const realtimeTimer = useRef<number | null>(null);

  const markThreadBusy = useCallback((conversationId: string, active: boolean) => {
    if (active) busyRef.current.add(conversationId);
    else busyRef.current.delete(conversationId);
    setBusyById((curr) => {
      if (Boolean(curr[conversationId]) === active) return curr;
      const next = { ...curr };
      if (active) next[conversationId] = true;
      else delete next[conversationId];
      return next;
    });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchTerm), 300);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  const loadConversations = useCallback(
    async (showLoading = false) => {
      if (listRequestActive.current) return;
      listRequestActive.current = true;
      if (showLoading) setLoading(true);
      try {
        const incoming = await conciergeApi.list(debouncedSearch);
        setApiError('');
        setConversations((current) => {
          const incomingIds = new Set(incoming.map((item) => item.id));
          const mergedIncoming = incoming.map((item) =>
            mergeConversation(
              current.find((entry) => entry.id === item.id),
              item,
            ),
          );
          // When a search term is active, retain non-matching threads in memory so
          // switching back or resolving a late request never loses loaded context.
          if (debouncedSearch.trim()) {
            const preserved = current.filter((entry) => !incomingIds.has(entry.id));
            return [...mergedIncoming, ...preserved];
          }
          return mergedIncoming;
        });
        setActiveConversationId((current) =>
          current && incoming.some((item) => item.id === current)
            ? current
            : incoming[0]?.id || null,
        );
        return incoming;
      } catch (error) {
        console.warn('[SalesConciergeInbox] Unable to load conversations:', error);
        setApiError(
          'Unable to load Concierge conversations. Realtime updates will retry automatically.',
        );
      } finally {
        listRequestActive.current = false;
        setLoading(false);
      }
    },
    [debouncedSearch],
  );

  const loadConversationDetail = useCallback(async (conversationId: string) => {
    if(!conversationId)return;
    const ticket=(detailRequests.current.get(conversationId)||0)+1;
    detailRequests.current.set(conversationId,ticket);
    try {
      const detail = await conciergeApi.detail(conversationId);
      if(detailRequests.current.get(conversationId)!==ticket)return;
      setConversations((current) =>
        current.map((item) =>
          item.id === conversationId ? mergeConversation(item, detail) : item,
        ),
      );
      setApiError('');
    } catch (error) {
      console.warn('[SalesConciergeInbox] Unable to refresh conversation:', error);
      setApiError('Unable to refresh the selected conversation.');

    }
  }, []);

  useEffect(() => {
    void loadConversations(true);
    const interval = window.setInterval(() => void loadConversations(false), BACKUP_POLL_MS);
    return () => window.clearInterval(interval);
  }, [loadConversations]);

  const visibleConversations = useMemo(() => {
    const query = normalize(searchTerm);
    return conversations.filter((conversation) => {
      const turn = deriveConciergeTurnState(conversation);
      const filterMatch =
        filter === 'All' ||
        (filter === 'Unread' && conversation.unread) ||
        (filter === 'Active' &&
          ['In Conversation', 'Booking Created'].includes(conversation.status)) ||
        (filter === 'Needs Sales' && conversation.status === 'Needs Sales') ||
        (filter === 'Unanswered' &&
          !turn.hasFirstHumanReply &&
          conversation.status !== 'Resolved') ||
        (filter === 'Unassigned' &&
          !conversation.assignedSalesId &&
          conversation.status !== 'Resolved') ||
        (filter === 'Mine' && conversation.assignedSalesId === currentUserId) ||
        (filter === 'Waiting' && conversation.status === 'Waiting for Customer') ||
        (filter === 'Resolved' && conversation.status === 'Resolved');
      if (!filterMatch) return false;
      if (!query) return true;
      return [
        conversation.customerName,
        conversation.customerId,
        conversation.phone,
        conversation.email,
        conversation.vehicle,
        conversation.plate,
        conversation.serviceInterest,
        conversation.linkedBookingReference,
        conversation.lastMessagePreview,
      ].some((field) => normalize(field || '').includes(query));
    });
  }, [conversations, currentUserId, filter, searchTerm]);

  const selectedConversation =
    visibleConversations.find((item) => item.id === activeConversationId) ||
    visibleConversations[0] ||
    null;
  const selectedId = selectedConversation?.id || null;

  useEffect(() => {
    if (selectedId && selectedId !== activeConversationId) {
      setActiveConversationId(selectedId);
    }
  }, [activeConversationId, selectedId]);

  // Close open modals safely if the selected thread changes away from their bound conversation
  useEffect(() => {
    if (pendingAction && pendingAction.conversationId !== selectedId) {
      setPendingAction(null);
    }
    if (bookingConversationId && bookingConversationId !== selectedId) {
      setBookingConversationId(null);
    }
  }, [selectedId, pendingAction, bookingConversationId]);

  useEffect(() => {
    if (selectedId) void loadConversationDetail(selectedId);
  }, [selectedId, loadConversationDetail]);

  const handleRealtimeChange = useCallback(() => {
    if (realtimeTimer.current) window.clearTimeout(realtimeTimer.current);
    realtimeTimer.current = window.setTimeout(async () => {
      const available = await loadConversations(false);
      if (selectedId && available?.some((row) => row.id === selectedId)) {
        void loadConversationDetail(selectedId);
      }
    }, 180);
  }, [selectedId, loadConversationDetail, loadConversations]);

  const { typing, signal, offline } = useConciergeSync(selectedId, true, handleRealtimeChange);

  useEffect(() => {
    const sync = () => {
      if (!document.hidden && selectedId) void loadConversationDetail(selectedId);
    };
    window.addEventListener('focus', sync);
    const timer = window.setInterval(sync, offline ? 5000 : BACKUP_POLL_MS);
    return () => {
      window.removeEventListener('focus', sync);
      clearInterval(timer);
    };
  }, [selectedId, offline, loadConversationDetail]);

  useEffect(
    () => () => {
      if (realtimeTimer.current) window.clearTimeout(realtimeTimer.current);
    },
    [],
  );

  const replaceConversation = useCallback((incoming: ConciergeConversation) => {
    detailRequests.current.set(incoming.id,(detailRequests.current.get(incoming.id)||0)+1);
    setConversations((current) =>
      current.map((item) =>
        item.id === incoming.id ? mergeConversation(item, incoming) : item,
      ),
    );
  }, []);

  const draftConversationIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, text] of Object.entries(replyDrafts)) {
      if (text.trim()) ids.add(id);
    }
    for (const [id, text] of Object.entries(noteDrafts)) {
      if (text.trim()) ids.add(id);
    }
    return ids;
  }, [replyDrafts, noteDrafts]);

  const handleSelect = useCallback((id: string) => {
    setActiveConversationId(id);
    setShowList(false);
  }, []);

  const handleReplyChange = useCallback(
    (conversationId: string, value: string) => {
      setReplyDrafts((curr) => setThreadDraft(curr, conversationId, value));
      if (conversationId === selectedId) signal(value);
    },
    [selectedId, signal],
  );

  const handleNoteChange = useCallback((conversationId: string, value: string) => {
    setNoteDrafts((curr) => setThreadDraft(curr, conversationId, value));
  }, []);

  const sendMessage = useCallback(
    async (
      targetConversationId: string,
      message: string,
      context?: ConciergeMessageContext,
    ) => {
      const trimmed = message.trim();
      if (!targetConversationId || !trimmed || busyRef.current.has(targetConversationId)) {
        return;
      }
      const target = conversations.find((c) => c.id === targetConversationId);
      if (!target) return;
      if (!target.assignedSalesId) {
        toast.error('Accept this conversation before sending a reply.');
        return;
      }
      if (currentUserId && target.assignedSalesId !== currentUserId) {
        toast.error(`This conversation is assigned to ${target.assignedSalesName}.`);
        return;
      }

      markThreadBusy(targetConversationId, true);
      try {
        const key = JSON.stringify([targetConversationId, trimmed, context]);
        if (retryById.current[targetConversationId]?.key !== key) {
          retryById.current[targetConversationId] = { key, id: crypto.randomUUID() };
        }
        const detail = await conciergeApi.send(
          targetConversationId,
          trimmed,
          retryById.current[targetConversationId].id,
          context,
        );
        // Verify returned payload matches intended recipient before applying
        if (detail.id === targetConversationId) {
          replaceConversation(detail);
        }
        if (!context) {
          setReplyDrafts((curr) =>
            clearThreadDraftIfMatches(curr, targetConversationId, trimmed),
          );
        }
        setPendingAction((curr) =>
          curr?.conversationId === targetConversationId ? null : curr,
        );
        delete retryById.current[targetConversationId];
        toast.success(`Message sent to ${target.customerName}`);
        await loadConversations(false);
      } catch (error: any) {
        toast.error(error?.response?.data?.message || 'Unable to send the Sales reply.');
        void loadConversationDetail(targetConversationId);
      } finally {
        markThreadBusy(targetConversationId, false);
      }
    },
    [
      conversations,
      currentUserId,
      loadConversationDetail,
      loadConversations,
      markThreadBusy,
      replaceConversation,
    ],
  );

  const updateStatus = useCallback(
    async (
      targetConversationId: string,
      status: ConversationStatus,
      reason?: ResolutionReason,
    ) => {
      if (!targetConversationId || busyRef.current.has(targetConversationId)) return;
      markThreadBusy(targetConversationId, true);
      try {
        const detail = await conciergeApi.updateStatus(targetConversationId, status, reason);
        if (detail.id === targetConversationId) replaceConversation(detail);
        toast.success(
          status === 'Resolved' ? 'Conversation resolved' : `Moved to ${status}`,
        );
        await loadConversationDetail(targetConversationId);
      } catch (error: any) {
        toast.error(
          error?.response?.data?.message || 'Unable to update the conversation status.',
        );
        void loadConversationDetail(targetConversationId);
      } finally {
        markThreadBusy(targetConversationId, false);
      }
    },
    [loadConversationDetail, markThreadBusy, replaceConversation],
  );

  const takeConversation = useCallback(
    async (targetConversationId: string) => {
      if (!targetConversationId || busyRef.current.has(targetConversationId)) return;
      markThreadBusy(targetConversationId, true);
      try {
        const detail = await conciergeApi.assign(targetConversationId);
        if (detail.id === targetConversationId) replaceConversation(detail);
        toast.success('Conversation assigned to you');
      } catch (error: any) {
        toast.error(error?.response?.data?.message || 'This conversation is no longer available.');
        await Promise.all([
          loadConversations(false),
          loadConversationDetail(targetConversationId),
        ]);
      } finally {
        markThreadBusy(targetConversationId, false);
      }
    },
    [loadConversationDetail, loadConversations, markThreadBusy, replaceConversation],
  );

  const deleteConversation = useCallback(
    async (targetConversationId: string): Promise<boolean> => {
      if (!targetConversationId || busyRef.current.has(targetConversationId)) return false;
      const currentIndex = conversations.findIndex(
        (item) => item.id === targetConversationId,
      );
      markThreadBusy(targetConversationId, true);
      try {
        await conciergeApi.remove(targetConversationId);
        setConversations((curr) =>
          curr.filter((item) => item.id !== targetConversationId),
        );
        setReplyDrafts((curr) => setThreadDraft(curr, targetConversationId, ''));
        setNoteDrafts((curr) => setThreadDraft(curr, targetConversationId, ''));
        setPendingAction((curr) =>
          curr?.conversationId === targetConversationId ? null : curr,
        );
        setBookingConversationId((curr) =>
          curr === targetConversationId ? null : curr,
        );
        setActiveConversationId((curr) => {
          if (curr !== targetConversationId) return curr;
          const remaining = conversations.filter((item) => item.id !== targetConversationId);
          const next =
            remaining[Math.min(Math.max(currentIndex, 0), remaining.length - 1)] || null;
          return next?.id || null;
        });
        toast.success('Conversation deleted');
        return true;
      } catch (error: any) {
        toast.error(error?.response?.data?.message || 'Unable to delete the conversation.');
        return false;
      } finally {
        markThreadBusy(targetConversationId, false);
      }
    },
    [conversations, markThreadBusy],
  );

  const addNote = useCallback(
    async (targetConversationId: string) => {
      const text = getThreadDraft(noteDrafts, targetConversationId).trim();
      if (!targetConversationId || !text || busyRef.current.has(targetConversationId)) return;
      markThreadBusy(targetConversationId, true);
      try {
        const detail = await conciergeApi.addNote(targetConversationId, text);
        if (detail.id === targetConversationId) replaceConversation(detail);
        setNoteDrafts((curr) =>
          clearThreadDraftIfMatches(curr, targetConversationId, text),
        );
        toast.success('Internal note saved');
      } catch (error: any) {
        toast.error(error?.response?.data?.message || 'Unable to save the internal note.');
      } finally {
        markThreadBusy(targetConversationId, false);
      }
    },
    [markThreadBusy, noteDrafts, replaceConversation],
  );

  const askCustomer = useCallback(
    (targetConversationId: string, field: 'vehicle' | 'plate') => {
      const target = conversations.find((c) => c.id === targetConversationId);
      if (!target) return;
      const plateRelevant = isPlateRelevantToTask(target);
      const message =
        field === 'vehicle'
          ? plateRelevant && !target.plate
            ? 'Could you share your vehicle make, model, year, and plate number so I can prepare your booking details?'
            : 'Could you share your vehicle make, model, and year so I can check the exact service options for you?'
          : 'Could you share your vehicle plate number so I can complete your appointment details?';
      setReplyDrafts((curr) => setThreadDraft(curr, targetConversationId, [getThreadDraft(curr,targetConversationId),message].filter(Boolean).join('\n')));
      setContextOpen(false);
      requestAnimationFrame(() => replyInputRef.current?.focus());
    },
    [conversations],
  );

  const insertGreetingDraft = useCallback((targetConversationId: string, draft: string) => {
    setReplyDrafts((curr) => setThreadDraft(curr, targetConversationId, draft));
    setContextOpen(false);
    requestAnimationFrame(() => replyInputRef.current?.focus());
  }, []);

  const handleViewBooking = useCallback((target: ConciergeConversation) => {
    if (!target.linkedBookingId) return;
    setContextOpen(false);
    window.dispatchEvent(
      new CustomEvent('sales:navigate-approval', {
        detail: { orderId: target.linkedBookingId },
      }),
    );
  }, []);

  const bookingConversation =
    (bookingConversationId &&
      selectedId === bookingConversationId &&
      conversations.find((item) => item.id === bookingConversationId)) ||
    null;

  const actionConversation =
    (pendingAction &&
      selectedId === pendingAction.conversationId &&
      conversations.find((item) => item.id === pendingAction.conversationId)) ||
    null;

  const handleBookingCreated = async (bookingId: string, _reference: string) => {
    if (!bookingConversation) return;
    const boundId = bookingConversation.id;
    const detail = await conciergeApi.linkBooking(boundId, bookingId);
    if (detail.id === boundId) replaceConversation(detail);
    await loadConversations(false);
  };

  const activeReplyDraft = getThreadDraft(replyDrafts, selectedId);
  const activeNoteDraft = getThreadDraft(noteDrafts, selectedId);
  const activeBusy = Boolean(selectedId && busyById[selectedId]);
  const panelProps={
    conversation:selectedConversation,currentUserId,currentAgentName,noteText:activeNoteDraft,busy:activeBusy,
    replyDraft:activeReplyDraft,onNoteChange:handleNoteChange,onAddNote:(id:string)=>void addNote(id),
    onAskCustomer:askCustomer,onInsertGreetingDraft:insertGreetingDraft,onViewBooking:handleViewBooking,
    onRefresh:()=>loadConversationDetail(selectedId||''),
    onAction:(action:CopilotAction)=>{
      if(!selectedConversation || !selectedId)return;
      setContextOpen(false);
      if(action==='accept')void takeConversation(selectedId);
      if(action==='pricing'||action==='schedule')setPendingAction({mode:action,conversationId:selectedId});
      if(action==='booking'&&!selectedConversation.linkedBookingId)setBookingConversationId(selectedId);
      if(action==='view')handleViewBooking(selectedConversation);
      if(action==='vehicle')askCustomer(selectedId,'vehicle');
    },
  };

  return (
    <div ref={workspace} className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-100">
      {apiError ? (
        <div
          role="alert"
          className="border-b border-red-200 bg-red-50 px-5 py-2 text-center text-xs font-semibold text-red-700"
        >
          {apiError}
        </div>
      ) : loading ? (
        <div className="border-b border-blue-100 bg-blue-50 px-5 py-2 text-center text-xs font-semibold text-blue-700">
          Loading Concierge conversations…
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] bg-white" style={{gridTemplateColumns:compact?'minmax(0,1fr)':drawer?'minmax(250px, 30%) minmax(0,1fr)':'clamp(264px,24%,332px) minmax(0,1fr) clamp(315px,27%,368px)'}}>
        <div className={compact && !showList && selectedId?'hidden':'grid min-h-0 min-w-0'}>
        <ConversationList
          conversations={visibleConversations}
          selectedId={selectedId}
          currentUserId={currentUserId}
          searchTerm={searchTerm}
          filter={filter}
          draftConversationIds={draftConversationIds}
          onBack={onBack}
          onSearchChange={setSearchTerm}
          onFilterChange={setFilter}
          onSelect={handleSelect}
        />

        </div>
        <div className={compact && (showList||!selectedId)?'hidden':'grid min-h-0 min-w-0'}>
        <ConversationPanel
          onList={compact?()=>setShowList(true):undefined}
          key={selectedId || 'empty'}
          conversation={selectedConversation}
          currentUserId={currentUserId}
          replyText={activeReplyDraft}
          busy={activeBusy}
          typing={typing}
          administrator={user?.role === 'administrator'}
          replyInputRef={replyInputRef}
          onRefresh={handleRealtimeChange}
          onRead={(id, messageId, deliveredOnly) => {
            if (id !== selectedId) return;
            void conciergeApi
              .markRead(id, messageId, deliveredOnly)
              .catch((error) => error.response?.status===409 ? handleRealtimeChange() : setApiError('Receipt pending. Reconnecting…'));
          }}
          onReplyChange={handleReplyChange}
          onSend={(id) => void sendMessage(id, getThreadDraft(replyDrafts, id))}
          onResolve={(id, reason) => void updateStatus(id, 'Resolved', reason)}
          onDelete={deleteConversation}
          onReopen={(id) => void updateStatus(id, 'In Conversation')}
          onCreateBooking={(id) => setBookingConversationId(id)}
          onViewBooking={handleViewBooking}
          onTakeConversation={(id) => void takeConversation(id)}
          onSetWaiting={(id) => void updateStatus(id, 'Waiting for Customer')}
          onSendPricing={(id) => setPendingAction({ mode: 'pricing', conversationId: id })}
          onOfferSchedule={(id) => setPendingAction({ mode: 'schedule', conversationId: id })}
          onOpenContextDrawer={drawer?() => setContextOpen(true):undefined}
        />

        </div>
        {!drawer&&<CustomerContextPanel {...panelProps}/>}
      </div>

      <DialogPrimitive.Root open={contextOpen} onOpenChange={setContextOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[75] bg-slate-950/35" />
          <DialogPrimitive.Content
            aria-label="Customer details and internal notes"
            className="fixed inset-y-0 right-0 z-[76] flex w-[min(360px,92vw)] flex-col bg-white shadow-2xl focus:outline-none"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <DialogPrimitive.Title className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">
                Customer Details
              </DialogPrimitive.Title>
              <DialogPrimitive.Close
                aria-label="Close customer details"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X size={16} />
              </DialogPrimitive.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <CustomerContextPanel {...panelProps}/>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {bookingConversation && !bookingConversation.linkedBookingId && bookingConversation.assignedSalesId===currentUserId && bookingConversation.status!=='Resolved' ? (
        <BookingFromChatModal
          key={bookingConversation.id}
          conversation={bookingConversation}
          onClose={() => setBookingConversationId(null)}
          onCreated={handleBookingCreated}
        />
      ) : null}

      {pendingAction && actionConversation && actionConversation.assignedSalesId===currentUserId && actionConversation.status!=='Resolved' ? (
        <ConciergeActionModal
          key={`${pendingAction.mode}-${actionConversation.id}`}
          mode={pendingAction.mode}
          conversation={actionConversation}
          busy={Boolean(busyById[actionConversation.id])}
          onClose={() => setPendingAction(null)}
          onSend={sendMessage}
        />
      ) : null}
    </div>
  );
}
