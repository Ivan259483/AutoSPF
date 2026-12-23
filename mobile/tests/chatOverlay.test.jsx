import React from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { setUpTests } from 'react-native-reanimated';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ChatScreen from '@/components/ChatOverlay';
import { chatbotService as service } from '@/services/api/chatbotService';
import { Haptics } from '@/utils/haptics';

setUpTests();
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/ConciergeMedia', () => ({
  ...jest.requireActual('@/components/ConciergeMedia'),
  preparePhoto: jest.fn(async () => 'file:///private-test.jpg'),
}));
const mockAuth = jest.fn();
jest.mock('@/context/AuthContext', () => ({ useAuth: () => mockAuth() }));
jest.mock('@/services/api/chatbotService', () => ({
  chatbotService: {
    startSession: jest.fn(),
    welcomeActions: jest.fn(),
    sendMessageStream: jest.fn(),
    stopReply: jest.fn(),
    sendPhoto: jest.fn(),
    sendMessage: jest.fn(),
    lifecycle: jest.fn(),
    list: jest.fn(),
    subscribe: jest.fn(),
    requestHandoff: jest.fn(),
    getSalesConversation: jest.fn(),
    markCustomerRead: jest.fn(),
    startNewConversation: jest.fn(),
    sendCustomerMessage: jest.fn(),
  },
}));
jest.mock('@/utils/haptics', () => ({ Haptics: { primaryPress: jest.fn(), formSubmitError: jest.fn() } }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/components/ui/loading', () => ({ PremiumLoader: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
const mockScroll = jest.fn();
const mockKeyboardListeners = {};
jest.mock('react-native-keyboard-controller', () => {
  const { View } = require('react-native');
  return {
    useReanimatedKeyboardAnimation: () => ({ height: { value: 0 }, progress: { value: 0 } }),
    KeyboardChatScrollView: ({ ref, ...props }) => {
      require('react').useImperativeHandle(ref, () => ({ scrollToEnd: mockScroll }));
      return <View testID="thread" {...props} />;
    },
    KeyboardStickyView: (props) => <View testID="footer" {...props} />,
    KeyboardEvents: {
      addListener: (eventName, callback) => {
        mockKeyboardListeners[eventName] = callback;
        return { remove: jest.fn() };
      },
    },
  };
});

const welcome = {
  id: 'server',
  sender: 'assistant',
  message: 'Welcome to AutoSPF+ 👋',
  metadata: { type: 'concierge_welcome' },
};
const price = 'SPF packages & pricing';
const user = { id: 'user1', sender: 'user', message: price };
const answer = {
  id: 'reply',
  sender: 'assistant',
  message: 'Sure! Which type of vehicle would you like to get a quote for?',
  metadata: { salesHandoffOffer: { eligible: true } },
};
const open = async (messages = [], status = 'ai_handling') => {
  service.startSession.mockResolvedValue({ messages, status });
  await render(<ChatScreen onClose={jest.fn()} />);
  await waitFor(() => expect(screen.getByTestId('thread')).toBeTruthy());
};
const input = () => screen.getByLabelText('Message AutoSPF+ assistant');
const press = (text) => fireEvent.press(screen.getByText(text));
beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.mockReturnValue({});
});
afterEach(() => {
  jest.useRealTimers();
});

const sendDraft = async (text) => {
  await fireEvent.changeText(input(), text);
  await fireEvent.press(screen.getByLabelText('Send message'));
};

test('minimalist welcome sends once with scan context, streams into one reply and chips only fill the draft', async () => {
  const response = Promise.withResolvers();
  service.sendMessageStream.mockReturnValue(response.promise);
  await AsyncStorage.setItem('@autospf_latest_scan_context', '{"fixture":true}');
  await open([welcome]);
  expect(screen.getByText('Ready when you are')).toBeTruthy();
  expect(screen.getByLabelText('SPFie')).toBeTruthy();
  expect(screen.getByText('AI can make mistakes. Double-check replies.')).toBeTruthy();
  const originalInput = input();
  expect(screen.queryByText(welcome.message)).toBeNull();
  expect(screen.queryByText('Track my vehicle')).toBeNull();
  await fireEvent.changeText(input(), '   ');
  expect(screen.getByLabelText('Send message')).toBeDisabled();
  await fireEvent.changeText(input(), price);
  const sendBtn = screen.getByLabelText('Send message');
  await act(async () => {
    await fireEvent.press(sendBtn);
    await fireEvent.press(sendBtn);
  });
  expect(input()).toBe(originalInput);
  expect(screen.queryByLabelText('SPFie')).toBeNull();
  expect(service.sendMessageStream).toHaveBeenCalledTimes(1);
  expect(Haptics.primaryPress).toHaveBeenCalledTimes(1);
  const [payload, context, stream] = service.sendMessageStream.mock.calls[0];
  expect(payload).toBe(price);
  expect(context).toEqual({ fixture: true });
  expect(screen.getByText(price)).toBeTruthy();
  expect(screen.queryByText('Ready when you are')).toBeNull();
  expect(screen.getByLabelText('AutoSPF+ AI is typing')).toBeTruthy();
  await act(async () => {
    stream.onStart({});
    stream.onDelta('Sure!');
  });
  expect(await screen.findByText('Sure!')).toBeTruthy();
  expect(screen.queryByLabelText('AutoSPF+ AI is typing')).toBeNull();
  await act(async () => {
    response.resolve({ reply: answer.message, actionChips: ['More details'] });
  });
  expect(screen.getByText(answer.message).props.selectable).toBe(true);
  expect(screen.queryByText('Sure!')).toBeNull();
  await press('More details');
  expect(input().props.value).toBe('More details');
  expect(service.sendMessageStream).toHaveBeenCalledTimes(1);
  expect(service.sendMessage).not.toHaveBeenCalled();
});

test('local greeting, multiline composer and non-streaming fallback keep every paragraph', async () => {
  const reply =
    'Please share your vehicle details. '.repeat(15) + '\n\n' + 'Pwede rin po sa Taglish. '.repeat(15);
  service.sendMessageStream.mockRejectedValueOnce(new Error('stream unavailable'));
  service.sendMessage.mockResolvedValueOnce({ reply });
  await open();
  expect(screen.getByText('Ready when you are')).toBeTruthy();
  expect(input().props.multiline).toBe(true);
  expect(input().props.maxLength).toBe(500);
  await fireEvent.changeText(input(), '  Hello\npo  ');
  await fireEvent(input(), 'contentSizeChange', { nativeEvent: { contentSize: { height: 240 } } });
  expect(input().props.scrollEnabled).toBe(true);
  await fireEvent.press(screen.getByLabelText('Send message'));
  expect(service.sendMessage.mock.calls[0][0]).toBe('Hello\npo');
  expect(screen.getByText(reply, { normalizer: (value) => value })).toBeTruthy();
  expect(screen.queryByText('Ready when you are')).toBeNull();
});

test('offline retry loads history and opening the keyboard leaves earlier messages in place', async () => {
  service.startSession.mockRejectedValueOnce(new Error('offline fixture'));
  await open([welcome, user, answer]);
  expect(screen.queryByText('Ready when you are')).toBeNull();
  await press('Retry');
  expect(screen.queryByText(welcome.message)).toBeNull();
  expect(screen.getByText(answer.message)).toBeTruthy();
  const thread = screen.getByTestId('thread');
  expect(thread.props.keyboardLiftBehavior).toBe('whenAtEnd');
  expect(thread.props.offset).toBe(screen.getByTestId('footer').props.offset.opened);
  jest.useFakeTimers();
  mockScroll.mockClear();
  const scroll = (y) =>
    thread.props.onScroll({
      nativeEvent: {
        contentOffset: { y },
        layoutMeasurement: { height: 500 },
        contentSize: { height: 1300 },
      },
    });
  service.getSalesConversation.mockResolvedValue({ status: 'ai_handling', messages: [welcome, user, answer] });
  await act(async () => {
    scroll(100);
    mockKeyboardListeners.keyboardDidShow?.();
  });
  thread.props.onContentSizeChange();
  jest.advanceTimersByTime(40);
  expect(mockScroll).not.toHaveBeenCalled();
  await act(async () => {
    scroll(790);
    mockKeyboardListeners.keyboardDidShow?.();
  });
  jest.advanceTimersByTime(40);
  expect(mockScroll).toHaveBeenCalledTimes(1);
});

test('guest validation, handoff, read receipt, Sales reply, resolution and new chat use isolated sessions', async () => {
  const waiting = { status: 'needs_sales', messages: [user, answer] };
  const joined = {
    status: 'in_conversation',
    unreadForCustomer: true,
    messages: [
      user,
      answer,
      { id: 's1', sender: 'sales', message: 'Hello po' },
      { id: 's2', sender: 'sales', message: 'How can we help?' },
    ],
  };
  service.requestHandoff
    .mockRejectedValueOnce({ response: { data: { code: 'SALES_CONTACT_REQUIRED' } } })
    .mockResolvedValueOnce(waiting);
  service.getSalesConversation.mockResolvedValue(waiting);
  service.startNewConversation.mockResolvedValue({ messages: [welcome] });
  await open([user, answer]);
  await press('Connect to Sales');
  await press('Continue to Sales');
  expect(screen.getByText('Please enter your name and mobile number.')).toBeTruthy();
  expect(service.requestHandoff).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Name'), ' Guest ');
  await fireEvent.changeText(screen.getByLabelText('Philippine mobile number'), '123');
  await press('Continue to Sales');
  expect(screen.getByRole('alert')).toHaveTextContent(/valid Philippine mobile number/);
  await fireEvent.changeText(screen.getByLabelText('Philippine mobile number'), ' +639171234567 ');
  await press('Continue to Sales');
  expect(service.requestHandoff).toHaveBeenLastCalledWith(price, { name: 'Guest', phone: '+639171234567' });
  expect(screen.getByText('Waiting for Sales')).toBeTruthy();
  expect(service.markCustomerRead).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Connect to Sales')).toBeNull();
  service.getSalesConversation.mockResolvedValue(joined);
  service.sendCustomerMessage.mockResolvedValueOnce(joined);
  await fireEvent.changeText(screen.getByLabelText('Message AutoSPF+ Sales'), 'Hi');
  await fireEvent.press(screen.getByLabelText('Send message'));
  expect(screen.getByText('Sales representative joined')).toBeTruthy();
  expect(screen.getByText('Hello po')).toBeTruthy();
  expect(service.markCustomerRead).toHaveBeenCalledTimes(2);
  const closed = { ...joined, status: 'resolved', unreadForCustomer: false };
  service.startSession.mockResolvedValue(closed);
  service.getSalesConversation.mockResolvedValue(closed);
  await fireEvent.press(screen.getByLabelText('Reload conversation'));
  expect(screen.getByText('Conversation resolved')).toBeTruthy();
  expect(screen.queryByLabelText('Send message')).toBeNull();
  await press('Start New Chat');
  expect(service.startNewConversation).toHaveBeenCalledWith('mobile');
  expect(screen.getByText('Ready when you are')).toBeTruthy();
});

test('Sales polling replaces history once per refresh and stops when the screen closes', async () => {
  const first = { status: 'in_conversation', messages: [user, answer] };
  service.getSalesConversation.mockResolvedValue(first);
  jest.useFakeTimers();
  await open(first.messages, first.status);
  const reply = { id: 'sales', sender: 'sales', message: 'I can help with pricing.' };
  service.getSalesConversation.mockResolvedValue({ ...first, messages: [...first.messages, reply] });
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
  expect(screen.getAllByText(reply.message)).toHaveLength(1);
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
  expect(screen.getAllByText(reply.message)).toHaveLength(1);
  expect(service.getSalesConversation).toHaveBeenCalledTimes(3);
  await screen.unmount();
  await act(async () => {
    jest.advanceTimersByTime(5000);
  });
  expect(service.getSalesConversation).toHaveBeenCalledTimes(3);
});

test('cancelling guest contact entry cannot submit an abandoned number on the next tap', async () => {
  await open([user, answer]);
  await press('Connect to Sales');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Guest');
  await fireEvent.changeText(screen.getByLabelText('Philippine mobile number'), '09171234567');
  await press('Cancel');
  await press('Connect to Sales');
  expect(screen.getByLabelText('Philippine mobile number').props.value).toBe('');
  expect(service.requestHandoff).not.toHaveBeenCalled();
});

test.each(['booking_created', 'waiting_customer'])(
  '%s routes a reply to its human owner only',
  async (status) => {
    const row = { status, assignedSalesUser: { name: 'Fixture Rep' }, messages: [user, answer] };
    service.getSalesConversation.mockResolvedValue(row);
    service.sendCustomerMessage.mockResolvedValueOnce(row);
    await open(row.messages, status);
    expect(await screen.findByText('Fixture Rep')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Message AutoSPF+ Sales'), 'Additional detail');
    await fireEvent.press(screen.getByLabelText('Send message'));
    expect(service.sendCustomerMessage).toHaveBeenCalledWith('Additional detail', expect.any(String));
    expect(service.sendMessageStream).not.toHaveBeenCalled();
  },
);
test('an interrupted request retries with one durable client ID', async () => {
  service.sendMessageStream.mockRejectedValueOnce(new Error('offline'));
  service.sendMessage.mockRejectedValueOnce(new Error('offline'));
  await open([welcome]);
  await sendDraft(price);
  const id = service.sendMessageStream.mock.calls[0][2].clientMessageId;
  expect(service.sendMessage.mock.calls[0][2]).toBe(id);
  service.sendMessageStream.mockResolvedValueOnce({ reply: 'Restored answer' });
  await press('Message not sent · Retry');
  expect(service.sendMessageStream.mock.calls[1][2].clientMessageId).toBe(id);
  expect(screen.getAllByText(price)).toHaveLength(1);
  expect(screen.getByText('Restored answer')).toBeTruthy();
});
test('customer cancels the pending request without sending another message', async () => {
  const row = { messages: [user, answer], status: 'needs_sales' };
  service.getSalesConversation.mockResolvedValue(row);
  service.lifecycle.mockResolvedValueOnce({
    ...row,
    status: 'ai_handling',
    offerDismissedAt: new Date().toISOString(),
  });
  await open(row.messages, row.status);
  expect(screen.getByLabelText('Message AutoSPF+ Sales').props.placeholder).toBe('Message Sales…');
  expect(
    screen.getByText(
      'Return to AI withdraws this pending Sales request and keeps your chat history.',
    ),
  ).toBeTruthy();
  await press('Return to AI');
  expect(service.lifecycle).toHaveBeenCalledWith('cancel', {});
  expect(input()).toBeTruthy();
  expect(service.sendMessageStream).not.toHaveBeenCalled();
});

test('queued mobile handoff shows configured after-hours notice and syncs cleanly if an agent accepts simultaneously', async () => {
  const queuedAfterHours = {
    status: 'needs_sales',
    shopHours: { configured: true, isOpenNow: false, summary: 'Mon–Sat: 9:00 AM–6:00 PM · Sun: Closed' },
    messages: [
      user,
      answer,
      { id: 'sys-1', sender: 'system', message: 'Chat was escalated from AutoSPF+ AI to Sales.', metadata: { type: 'sales_handoff' } },
    ],
  };
  const joinedByAgent = {
    status: 'in_conversation',
    assignedSalesUser: { name: 'Elena Cruz' },
    messages: [
      user,
      answer,
      { id: 'sys-2', sender: 'system', senderName: 'Elena Cruz', message: 'Sales joined the conversation.', metadata: { type: 'sales_joined' } },
    ],
  };
  service.startSession.mockResolvedValue(queuedAfterHours);
  service.getSalesConversation
    .mockResolvedValueOnce(queuedAfterHours)
    .mockResolvedValue(joinedByAgent);
  service.lifecycle.mockRejectedValueOnce({
    response: { status: 409, data: { message: 'Sales has already accepted this request.' } },
  });

  await render(<ChatScreen onClose={jest.fn()} />);
  expect(await screen.findByText(/Outside studio hours/)).toBeTruthy();
  expect(screen.queryByText('Chat was escalated from AutoSPF+ AI to Sales.')).toBeNull();
  expect(screen.queryByText('Connecting you with an AutoSPF+ Sales Specialist.')).toBeNull();

  await press('Return to AI');
  expect(await screen.findByText('Elena Cruz')).toBeTruthy();
  expect(screen.getByText('Elena Cruz joined the conversation.')).toBeTruthy();
});

test('a pending or failed Sales message cannot inherit a receipt from a server clock ahead of the phone', async () => {
  const row = {
    status: 'in_conversation',
    handedOffAt: '2026-01-01T00:00:00Z',
    salesReadAt: '2099-01-01T00:00:00Z',
    assignedSalesUser: { name: 'Fixture Rep' },
    messages: [answer],
  };
  const pending = Promise.withResolvers();
  service.getSalesConversation.mockResolvedValue(row);
  service.sendCustomerMessage.mockReturnValueOnce(pending.promise);
  await open(row.messages, row.status);
  expect(await screen.findByText('Fixture Rep')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Message AutoSPF+ Sales'), 'New detail');
  await fireEvent.press(screen.getByLabelText('Send message'));
  expect(screen.getByText(/Sending…/)).toBeTruthy();
  expect(screen.queryByText(/ · Read/)).toBeNull();
  await act(async () => {
    pending.reject(new Error('offline'));
  });
  expect(screen.getByText('Message not sent · Retry')).toBeTruthy();
  expect(screen.queryByText(/ · Read| · Sent|Sending…/)).toBeNull();
});

test('stopping a stream cancels only that request without fallback or a late reply', async () => {
  service.subscribe.mockResolvedValue({ close: jest.fn(), signal: jest.fn() });
  service.stopReply.mockResolvedValue(true);
  service.sendMessageStream.mockImplementationOnce(
    (message, context, { signal, onStart }) =>
      new Promise((resolve, reject) => {
        onStart({});
        signal.addEventListener('abort', () => reject(new Error('Cancelled')));
      }),
  );
  service.getSalesConversation.mockResolvedValue({ status: 'ai_handling', messages: [user] });
  service.startSession.mockResolvedValue({
    conversationId: 'private-chat',
    status: 'ai_handling',
    messages: [welcome],
  });
  await render(<ChatScreen onClose={jest.fn()} />);
  await waitFor(() => expect(screen.getByLabelText('Message AutoSPF+ assistant')).toBeTruthy());
  await sendDraft(price);
  const stream = service.sendMessageStream.mock.calls[0][2];
  await fireEvent.press(await screen.findByLabelText('Stop generating'));
  expect(stream.signal.aborted).toBe(true);
  expect(service.stopReply).toHaveBeenCalledWith('private-chat', stream.clientMessageId);
  expect(service.sendMessage).not.toHaveBeenCalled();
  expect(await screen.findByText('Generation stopped.')).toBeTruthy();
  expect(screen.queryByText('Message not sent · Retry')).toBeNull();
});

test('photo retry preserves the caption and submission ID without invoking AI', async () => {
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    service.subscribe.mockResolvedValue({ close: jest.fn(), signal: jest.fn() });
    service.startSession.mockResolvedValue({
      conversationId: 'photo-thread',
      status: 'ai_handling',
      messages: [welcome],
    });
    service.sendPhoto.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
    service.getSalesConversation.mockResolvedValue({
      status: 'ai_handling',
      messages: [
        welcome,
        { id: 'uploaded', sender: 'user', message: 'Front door', metadata: { type: 'vehicle_photo' } },
      ],
    });
    await render(<ChatScreen onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('Attach photo')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Attach photo'));
    const gallery = dialog.mock.calls.at(-1)[2].find((option) => option.text === 'Gallery');
    await act(async () => gallery.onPress());
    await fireEvent.changeText(input(), 'Front door');
    await fireEvent.press(screen.getByLabelText('Send message'));
    await press('Retry');
    const args = [
      'photo-thread',
      'file:///private-test.jpg',
      'Front door',
      service.sendPhoto.mock.calls[0][3],
      expect.any(Function),
    ];
    expect(service.sendPhoto).toHaveBeenNthCalledWith(1, ...args);
    expect(service.sendPhoto).toHaveBeenNthCalledWith(2, ...args);
    expect(service.sendMessageStream).not.toHaveBeenCalled();
    expect(screen.getByText('View vehicle photo')).toBeTruthy();
  } finally {
    dialog.mockRestore();
  }
});

test('first-time customers see their actual first name and history opens directly into the selected thread', async () => {
  mockAuth.mockReturnValue({ profile: { id: 'customer', full_name: '  Maya Santos  ' }, token: 'fixture' });
  service.welcomeActions.mockResolvedValue({ isReturning: false });
  service.list.mockResolvedValue({
    rows: [{ conversationId: 'older', title: 'Prior chat', status: 'ai_handling' }],
    more: false,
  });
  service.subscribe.mockResolvedValue({ close: jest.fn(), signal: jest.fn() });
  await open([welcome]);
  expect(screen.getByText('Ready when you are, Maya')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Conversation history'));
  service.startSession.mockResolvedValue({ conversationId: 'older', status: 'ai_handling', messages: [welcome, user, answer] });
  await press('Prior chat');
  expect(service.startSession).toHaveBeenLastCalledWith('mobile', 'older');
  expect(screen.getByText(answer.message)).toBeTruthy();
  expect(screen.queryByLabelText('SPFie')).toBeNull();
  service.startNewConversation.mockResolvedValue({ messages: [], conversationId: 'new', status: 'ai_handling' });
  await fireEvent.press(screen.getByLabelText('Conversation history'));
  await press('New conversation');
  expect(screen.getByText('Ready when you are, Maya')).toBeTruthy();
  expect(screen.queryByText(answer.message)).toBeNull();
  expect(service.sendMessageStream).not.toHaveBeenCalled();
});

test('native placeholder rotates only while idle and never becomes a message', async () => {
  jest.useFakeTimers();
  await open();
  const initial = 'Track my vehicle’s progress...';
  const advance = (ms) => act(async () => { jest.advanceTimersByTime(ms); });
  expect(input().props.placeholder).toBe(initial);
  expect(input().props.submitBehavior).toBe('submit');
  await advance(4999);
  expect(input().props.placeholder).toBe(initial);
  await advance(1);
  expect(input().props.placeholder).toBe('When is my next appointment?');
  await fireEvent(input(), 'focus');
  await advance(5000);
  expect(input().props.placeholder).toBe('When is my next appointment?');
  await fireEvent(input(), 'submitEditing');
  expect(service.sendMessageStream).not.toHaveBeenCalled();
  await fireEvent(input(), 'blur');
  await advance(5000);
  expect(input().props.placeholder).toBe('How much is ceramic coating?');
  await fireEvent.changeText(input(), 'my draft');
  await advance(5000);
  expect(input().props.value).toBe('my draft');
  expect(input().props.placeholder).toBe('How much is ceramic coating?');
});

test('the native send key keeps the same composer and respects service prompts', async () => {
  await open();
  const composer = input();
  await fireEvent(composer, 'focus');
  service.sendMessageStream.mockResolvedValueOnce({
    reply: 'Your reference?',
    metadata: { intent: 'tracker' },
  });
  await fireEvent.changeText(composer, 'Track my vehicle');
  await fireEvent(composer, 'submitEditing');
  expect(service.sendMessageStream).toHaveBeenCalledTimes(1);
  expect(input()).toBe(composer);
  expect(input().props.placeholder).toBe('Booking reference');
  expect(screen.getByText('Your reference?')).toBeTruthy();
});

test('a new chat starts the placeholder cycle over without sending the previous draft', async () => {
  jest.useFakeTimers();
  await open([welcome]);
  await act(async () => { jest.advanceTimersByTime(5000); });
  await fireEvent.changeText(input(), 'discarded draft');
  service.startNewConversation.mockResolvedValueOnce({ messages: [welcome], status: 'ai_handling' });
  await fireEvent.press(screen.getByLabelText('New chat'));
  expect(input().props.value).toBe('');
  expect(input().props.placeholder).toBe('Track my vehicle’s progress...');
  expect(service.sendMessageStream).not.toHaveBeenCalled();
});

test.each([
  ['service_tracking', 'Live tracking', '/(customer)/track'],
  ['package_options', 'Book a visit', '/(customer)/book'],
])('opening a saved %s thread preserves native actions and navigation', async (type, label, destination) => {
  mockAuth.mockReturnValue({ token: 'fixture' });
  service.welcomeActions.mockResolvedValue({});
  service.startSession.mockResolvedValueOnce({
    status: 'ai_handling',
    messages: [welcome, user, { ...answer, metadata: { type } }],
  });
  const navigate = jest.fn();
  const close = jest.fn();
  await render(<ChatScreen initialId="selected" navigate={navigate} onClose={close} />);
  expect(service.startSession).toHaveBeenCalledWith('mobile', 'selected');
  expect(await screen.findByText(answer.message)).toBeTruthy();
  expect(screen.queryByLabelText('SPFie')).toBeNull();
  await press(label);
  expect(navigate).toHaveBeenCalledWith(destination);
  await fireEvent.press(screen.getByLabelText('Close AI assistant'));
  expect(close).toHaveBeenCalledTimes(1);
  expect(service.sendMessageStream).not.toHaveBeenCalled();
});

test('tracker interruptions and quote refusal render only the reply for each native submission', async () => {
  await open();
  const turns = [
    ['Track my vehicle progress', 'Please enter your Appointment Reference Number.', { intent: 'tracker' }],
    ['Ok thanks', 'You’re welcome!', { type: 'thanks', intent: 'tracker_paused' }],
    ['No thanks', 'No problem. We can stop here.', { type: 'decline' }],
    ['Ok', 'Got it.', { type: 'acknowledge' }],
    ['Prepare a quote', 'Please share your name and mobile number.', { type: 'lead_required' }],
    ['Ayoko na', 'Sige po, dito muna tayo.', { type: 'decline' }],
  ];
  for (const [text, reply, metadata] of turns) {
    service.sendMessageStream.mockResolvedValueOnce({ reply, metadata, leadRequired: metadata.type === 'lead_required' });
    await sendDraft(text);
    expect(screen.getAllByText(reply)).toHaveLength(1);
    if (metadata.intent === 'tracker') expect(input().props.placeholder).toBe('Booking reference');
    else expect(input().props.placeholder).not.toBe('Booking reference');
  }
  expect(screen.queryByText('Please share your name and phone number to continue.')).toBeNull();
  expect(service.sendMessageStream.mock.calls.map(([message]) => message)).toEqual(turns.map(([message]) => message));
  expect(service.sendMessage).not.toHaveBeenCalled();
});

test('a pause, a return and a budget follow-up use the existing thread without extra native prompts', async () => {
  await open();
  const turns = [
    ['How much is ceramic coating?', 'What model should I use?', { intent: 'pricing_question' }],
    ['Wait lang po', 'Sige po, take your time.', { type: 'pause', preserveContext: true }],
    ['Toyota Vios', 'Ceramic coating for Toyota Vios', { type: 'package_options' }],
    ['Mahal naman', 'Magkano ang pasok sa budget mo?', { intent: 'budget_question' }],
    ['10k lang', 'Para sa Toyota Vios na pasok sa ₱10,000', { type: 'package_options' }],
  ];
  for (const [message, reply, metadata] of turns) {
    service.sendMessageStream.mockResolvedValueOnce({ reply, metadata });
    await sendDraft(message);
    expect(screen.getAllByText(reply)).toHaveLength(1);
  }
  expect(service.startSession).toHaveBeenCalledTimes(1);
  expect(service.sendMessageStream.mock.calls.map(([message]) => message)).toEqual(turns.map(([message]) => message));
  expect(service.sendMessage).not.toHaveBeenCalled();
});
