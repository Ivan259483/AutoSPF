import assert from 'node:assert/strict';
import { availableStarts, bookingPrefill, preferredService } from '../src/components/sales/concierge/conciergePreparation.ts';
import test from 'node:test';

import {
  buildAgentGreetingDraft,
  clearThreadDraftIfMatches,
  deduplicateMessages,
  deriveConciergeTurnState,
  extractCustomerRequestSummary,
  formatUnassignedWaitAge,
  getThreadDraft,
  isPlateRelevantToTask,
  setThreadDraft,
  type ThreadDraftStore,
} from '../src/components/sales/concierge/conciergeState.ts';
import type { ConciergeConversation } from '../src/components/sales/concierge/conciergeTypes.ts';

function makeConversation(
  overrides: Partial<ConciergeConversation> = {},
): ConciergeConversation {
  return {
    id: 'conv-a',
    customerId: 'GUEST-CONVA123',
    customerName: 'Mara Rivera',
    initials: 'MR',
    phone: '+63 917 111 2233',
    email: 'Not provided',
    vehicle: 'Not provided',
    plate: '',
    serviceInterest: 'General inquiry',
    status: 'Needs Sales',
    source: 'AI Chatbot',
    lastMessagePreview: 'Can I talk to sales?',
    time: 'Just now',
    lastActivityLabel: 'Last activity just now',
    lastCustomerActivityLabel: 'Customer replied just now',
    handoffTimeLabel: 'Handed off just now',
    salesJoinedTimeLabel: 'Sales has not joined',
    handedOffAt: '2026-12-23T03:00:00.000Z',
    unread: true,
    handoffNote: 'Chat was escalated from AutoSPF+ AI to Sales.',
    aiSummary: '',
    bookingNotes: '',
    internalNotes: [],
    messages: [],
    assignedSalesId: null,
    assignedSalesName: '',
    linkedBookingId: null,
    linkedBookingReference: '',
    resolutionReason: '',
    ...overrides,
  };
}

test('per-thread draft store isolates drafts across A and B and protects against late responses', () => {
  let replies: ThreadDraftStore = {};
  let notes: ThreadDraftStore = {};

  replies = setThreadDraft(replies, 'conv-a', 'Reply exclusively for A');
  notes = setThreadDraft(notes, 'conv-a', 'Private note exclusively for A');

  assert.equal(getThreadDraft(replies, 'conv-b'), '');
  assert.equal(getThreadDraft(notes, 'conv-b'), '');
  assert.equal(getThreadDraft(replies, 'conv-a'), 'Reply exclusively for A');
  assert.equal(getThreadDraft(notes, 'conv-a'), 'Private note exclusively for A');

  // Agent switches to B and drafts for B while A send finishes late
  replies = setThreadDraft(replies, 'conv-b', 'Active draft for B');
  replies = clearThreadDraftIfMatches(replies, 'conv-a', 'Reply exclusively for A');

  assert.equal(getThreadDraft(replies, 'conv-a'), '');
  assert.equal(getThreadDraft(replies, 'conv-b'), 'Active draft for B');

  // If agent started a brand-new draft on A after sending an earlier message, late clear preserves new edits
  replies = setThreadDraft(replies, 'conv-a', 'Follow-up draft on A');
  replies = clearThreadDraftIfMatches(replies, 'conv-a', 'Old submitted text');
  assert.equal(getThreadDraft(replies, 'conv-a'), 'Follow-up draft on A');
});

test('formatUnassignedWaitAge tracks from handoff time and uses Just now for the first minute', () => {
  const base = Date.parse('2026-12-23T03:00:00.000Z');
  assert.equal(formatUnassignedWaitAge('2026-12-23T03:00:00.000Z', base), 'Just now');
  assert.equal(formatUnassignedWaitAge('2026-12-23T03:00:00.000Z', base + 59_999), 'Just now');
  assert.equal(formatUnassignedWaitAge('2026-12-23T03:00:00.000Z', base + 60_000), '1m waiting');
  assert.equal(formatUnassignedWaitAge('2026-12-23T03:00:00.000Z', base + 75 * 60_000), '1h 15m waiting');
});

test('deriveConciergeTurnState separates read, assigned, first human reply, waiting, reply needed, and booking', () => {
  // 1. Queued and unassigned (even if marked read)
  const queued = deriveConciergeTurnState(makeConversation({ unread: false }));
  assert.equal(queued.stage, 'queued');
  assert.equal(queued.isRead, true);
  assert.equal(queued.isAssigned, false);
  assert.equal(queued.hasFirstHumanReply, false);
  assert.equal(queued.badgeLabel, 'Needs Sales');

  // 2. Accepted, no human reply yet (acceptance is never treated as first reply)
  const accepted = deriveConciergeTurnState(
    makeConversation({
      status: 'In Conversation',
      assignedSalesId: 'agent-1',
      assignedSalesName: 'Elena Cruz',
      unread: false,
      messages: [
        { id: '1', sender: 'customer', text: 'Need help', sentAt: '11:00 AM', createdAt: '2026-12-23T02:59:00.000Z' },
        { id: '2', sender: 'system', text: 'Sales joined the conversation.', sentAt: '11:01 AM', createdAt: '2026-12-23T03:01:00.000Z' },
      ],
    }),
  );
  assert.equal(accepted.stage, 'accepted_needs_first_reply');
  assert.equal(accepted.isAssigned, true);
  assert.equal(accepted.hasFirstHumanReply, false);
  assert.equal(accepted.badgeLabel, 'First reply needed');

  // 3. Active after first human reply
  const active = deriveConciergeTurnState(
    makeConversation({
      status: 'In Conversation',
      assignedSalesId: 'agent-1',
      assignedSalesName: 'Elena Cruz',
      hasHumanReply: true,
      messages: [
        { id: '1', sender: 'customer', text: 'Need help', sentAt: '11:00 AM', createdAt: '2026-12-23T02:59:00.000Z' },
        { id: '3', sender: 'sales', senderName: 'Elena Cruz', text: 'Hi Mara!', sentAt: '11:02 AM', createdAt: '2026-12-23T03:02:00.000Z' },
      ],
    }),
  );
  assert.equal(active.stage, 'active');
  assert.equal(active.badgeLabel, 'In Conversation');

  // 4. Customer replies after Sales -> Reply needed (keeps linked booking intact)
  const replyNeeded = deriveConciergeTurnState(
    makeConversation({
      status: 'Booking Created',
      assignedSalesId: 'agent-1',
      assignedSalesName: 'Elena Cruz',
      hasHumanReply: true,
      linkedBookingId: 'order-123',
      linkedBookingReference: 'ASPF-261223-ABCD',
      messages: [
        { id: '3', sender: 'sales', senderName: 'Elena Cruz', text: 'Booked for Friday.', sentAt: '11:02 AM', createdAt: '2026-12-23T03:02:00.000Z' },
        { id: '4', sender: 'customer', text: 'Can I arrive 15 mins early?', sentAt: '11:05 AM', createdAt: '2026-12-23T03:05:00.000Z' },
      ],
    }),
  );
  assert.equal(replyNeeded.stage, 'reply_needed');
  assert.equal(replyNeeded.badgeLabel, 'Reply needed');
  assert.equal(replyNeeded.hasBooking, true);

  // 5. Waiting for customer only when Sales requested response and has replied
  const waiting = deriveConciergeTurnState(
    makeConversation({
      status: 'Waiting for Customer',
      assignedSalesId: 'agent-1',
      assignedSalesName: 'Elena Cruz',
      hasHumanReply: true,
      messages: [
        { id: '3', sender: 'sales', senderName: 'Elena Cruz', text: 'Which date works for you?', sentAt: '11:02 AM', createdAt: '2026-12-23T03:02:00.000Z' },
      ],
    }),
  );
  assert.equal(waiting.stage, 'waiting_customer');
  assert.equal(waiting.badgeLabel, 'Waiting for customer');
});

test('extractCustomerRequestSummary reports unspecified person request vs actual customer concern without fabrication', () => {
  const personOnly = makeConversation({
    lastMessagePreview: 'can I talk the sales or handoff me on sales or anything kung Sino powder ko makausap',
    messages: [
      { id: '1', sender: 'customer', text: 'hello', sentAt: '11:11 AM' },
      { id: '2', sender: 'ai', text: 'Hi! Kumusta? Ano ang maitutulong ko sa’yo ngayon?', sentAt: '11:11 AM' },
      {
        id: '3',
        sender: 'customer',
        text: 'can I talk the sales or handoff me on sales or anything kung Sino powder ko makausap',
        sentAt: '11:12 AM',
      },
    ],
  });
  assert.deepEqual(extractCustomerRequestSummary(personOnly), {
    concernText: 'Customer requested a person. Concern not yet specified.',
    concernSpecified: false,
  });
  assert.equal(isPlateRelevantToTask(personOnly), false);

  const pricingInquiry = makeConversation({
    messages: [
      { id: '1', sender: 'customer', text: 'How much is ceramic coating for a 2024 Fortuner?', sentAt: '11:15 AM' },
    ],
  });
  assert.equal(
    extractCustomerRequestSummary(pricingInquiry).concernText,
    'How much is ceramic coating for a 2024 Fortuner?',
  );
  assert.equal(isPlateRelevantToTask(pricingInquiry), false);

  const bookingInquiry = makeConversation({
    messages: [
      { id: '1', sender: 'customer', text: 'I want to book an appointment for Friday morning.', sentAt: '11:20 AM' },
    ],
  });
  assert.equal(isPlateRelevantToTask(bookingInquiry), true);
  assert.equal(
    buildAgentGreetingDraft('Elena Cruz'),
    'Hi! Ako si Elena Cruz from AutoSPF+ Sales. Ano po ang maitutulong ko?',
  );
});

test('deduplicateMessages keeps chronological order without duplicate keys across pages', () => {
  const combined = deduplicateMessages(
    [
      { id: 'm1', sender: 'customer', text: 'One', sentAt: '10:00 AM' },
      { id: 'm2', sender: 'ai', text: 'Two', sentAt: '10:01 AM' },
    ],
    [
      { id: 'm2', sender: 'ai', text: 'Two', sentAt: '10:01 AM' },
      { id: 'm3', sender: 'sales', text: 'Three', sentAt: '10:02 AM' },
    ],
  );
  assert.deepEqual(
    combined.map((m) => m.id),
    ['m1', 'm2', 'm3'],
  );
});

test('booking preparation separates recommendations, choices, and registered vehicle facts', () => {
  const c = makeConversation({
    vehicleId: 'registered', vehicle: '2021 Toyota Vios', plate: 'ABC1234',
    selectedServiceId: 'expensive-quote',
    copilot: {
      summary:'Ceramic coating', revision:'v1', updatedAt:'', budgetText:'', language:'english',
      multiple:false,vehicleLabel:'Toyota Fortuner',vehicle:{make:'Toyota',model:'Fortuner',category:'suv'},
      packages:[{code:'SPF89'}],services:['Ceramic coating'],options:[],unanswered:[],questions:[],missing:[],actions:[],
      schedule:{date:'2026-12-26',time:'10:00',originalText:'Saturday around 10 AM',approximate:true},
    }
  });
  const rows=[{_id:'chosen',name:'SPF 89',packageCode:'SPF89'}];
  assert.equal(preferredService(c,rows),'');
  const draft=bookingPrefill(c);
  assert.equal(draft.serviceId,'');
  assert.equal(draft.plate,'');
  assert.equal(draft.vehicleYear,'');
  assert.equal(draft.vehicleType,'suv');
  assert.equal(draft.bookingDate,'2026-12-26');
  assert.equal(draft.bookingTime,'10:00');
  c.copilot!.selectedPackage='SPF89';
  assert.equal(preferredService(c,rows),'chosen');
  c.copilot!.multiple=true;
  assert.equal(bookingPrefill(c).vehicleType,'');
});

test('only live appointment starts can be offered or booked',()=>{
 const slot={time:'08:00',capacity:1,booked:0,available:1,status:'AVAILABLE' as const};
 const response={success:true,bookedSlots:[],slots:[slot,{...slot,blockedByDailyCapacity:true},{...slot,status:'ELAPSED' as const},{...slot,available:0}]};
 assert.deepEqual(availableStarts(response),[slot]);
 assert.deepEqual(availableStarts({...response,emergencyClosed:true}),[]);
 assert.deepEqual(availableStarts({...response,unavailable:true}),[]);
 assert.deepEqual(availableStarts({...response,success:false}),[]);
});
