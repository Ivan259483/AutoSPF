import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import React from 'react';
import { getAnimatedStyle, setUpTests } from 'react-native-reanimated';
import { Alert, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import NotificationsScreen from '@/app/(screens)/notifications';
import { NotificationsProvider } from '@/context/NotificationsContext';
import { notificationService } from '@/services/api/notificationService';
import { Toast } from '@/components/ui/PremiumToast';

setUpTests();

const mockRouter = { push: jest.fn(), back: jest.fn() };
const mockSocket = { on: jest.fn(), off: jest.fn() };
let mockBlur;
let mockRefresh;
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useFocusEffect: callback => require('react').useEffect(() => {
    mockBlur = callback();
    return mockBlur;
  }, [callback]),
}));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'fixture', role: 'customer' } }) }));
jest.mock('@/hooks/useRealtimeSync', () => ({ getSharedSocket: async () => mockSocket }));
jest.mock('@/utils/notificationEvents', () => ({
  subscribeToPushNotificationRefresh: callback => { mockRefresh = callback; return () => {}; },
}));
jest.mock('@/services/api/client', () => ({ getApiErrorMessage: (_error, fallback) => fallback }));
jest.mock('@/services/api/notificationService', () => ({
  ...jest.requireActual('@/services/api/notificationService'),
  notificationService: {
    getNotifications: jest.fn(), setReadState: jest.fn(), clearNotification: jest.fn(), markAllAsRead: jest.fn(),
  },
}));
jest.mock('@/components/ui/PremiumToast', () => ({ Toast: { show: jest.fn() } }));
jest.mock('@/components/ui/loading', () => ({ PageSkeleton: () => null, PremiumLoader: () => null }));
jest.mock('@/components/ui/PremiumButton', () => () => null);
jest.mock('@/components/ui/MotionOverlay', () => ({ MotionSheet: ({ children, visible }) => visible ? children : null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }) => children }));

// Jest has no native layout engine. A 154-point fixture row and a marker at
// x=0 give the installed Swipeable the same 154-point action width as the app.
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated'),
  __esModule: true,
  measure: () => ({ pageX: 0 }),
}));
jest.mock('react-native-gesture-handler/src/handlers/gestures/installUIRuntimeBindings', () => ({ installUIRuntimeBindings() {} }));
jest.mock('react-native-gesture-handler/src/v3/hooks/gestures', () => ({
  usePanGesture: config => config,
  useTapGesture: config => config,
}));
jest.mock('react-native-gesture-handler/src/v3/detectors', () => ({
  GestureDetector({ children, gesture }) {
    const { View } = require('react-native');
    if (!gesture.onUpdate) return children;
    return <View testID="pan" onDrag={distance => {
      if (!gesture.enabled) return;
      gesture.onActivate();
      gesture.onUpdate({ translationX: distance });
    }} onRelease={distance => {
      if (!gesture.enabled) return;
      gesture.onDeactivate({ translationX: distance, velocityX: 0 });
      gesture.onFinalize();
    }}>{children}</View>;
  },
}));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const { View } = require('react-native');
  const Swipeable = jest.requireActual('react-native-gesture-handler/src/components/ReanimatedSwipeable').default;
  return function FixtureSwipeable({ children, ...props }) {
    const title = children.props.accessibilityLabel.split('notification: ')[1];
    return (
      <View testID={'swipe ' + title} style={props.containerStyle}
        onSwipeableOpenStartDrag={props.onSwipeableOpenStartDrag}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        onSwipeableOpen={props.onSwipeableOpen}
      >
        <Swipeable {...props}>{children}</Swipeable>
      </View>
    );
  };
});

const longTitle = 'Quality check underway with additional service inspection evidence available';
const longMessage = 'Evidence is available in your live tracker. '.repeat(8);
const rows = [
  { id: 'receipt', title: 'Receipt', event: 'receipt_available', isRead: true, actionType: 'receipt' },
  { id: 'evidence', title: longTitle, event: 'service_progress', message: longMessage },
  { id: 'payment', title: 'Payment', event: 'payment_required' },
  { id: 'tracker', title: 'Tracker', event: 'vehicle_received' },
  { id: 'promo', title: 'Offer', category: 'promotion', event: 'promotion' },
  { id: 'booking', title: 'Booking', event: 'booking_confirmed', isRead: true },
].map((row, index) => ({
  message: 'Fixture message', createdAt: new Date(1000000 - index).toISOString(), isRead: false,
  actionId: row.id, ...row,
  action: { label: ({ receipt: 'View receipt', evidence: 'View evidence', payment: 'View payment update',
    tracker: 'Open live tracker', promo: 'View offer', booking: 'View booking' })[row.id] },
}));
function page(notifications = rows) {
  const unread = notifications.filter(row => !row.isRead);
  return {
    notifications, unreadCount: unread.length, pagination: { page: 1, hasNextPage: false },
    facets: { unreadCategories: { promotion: unread.filter(row => row.category === 'promotion').length } },
  };
}
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  Object.values(notificationService).forEach(mock => mock.mockReset());
  notificationService.getNotifications.mockResolvedValue(page());
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function inbox() {
  await render(<NotificationsProvider><NotificationsScreen /></NotificationsProvider>);
  await screen.findByText('Mark all as read (4)');
}
const swipe = title => screen.getByTestId('swipe ' + title);
const content = title => screen.getByLabelText(new RegExp('^(Read|Unread) notification: ' + title + '$'));
const surface = title => content(title).parent;
const tray = title => within(swipe(title)).getByLabelText('Remove notification', { includeHiddenElements: true }).parent;
const advance = ms => act(async () => { jest.advanceTimersByTime(ms); });
async function tapAction(label) {
  const button = screen.getByLabelText(label);
  // RNTL hit testing reads the initial host style. Reanimated's Jest runtime
  // stores the latest style separately. Check both native gates before tapping.
  expect(button.parent.props.pointerEvents).toBe('auto');
  expect(getAnimatedStyle(button.parent.parent).pointerEvents).toBe('auto');
  await act(async () => button.props.onClick({ nativeEvent: {} }));
}
const mark = () => screen.getByLabelText('Mark as read');
async function dragAndRelease(title, distance) {
  const pan = within(swipe(title)).getByTestId('pan');
  await fireEvent(pan.children[0], 'layout', { nativeEvent: { layout: { width: 154 } } });
  await fireEvent(pan, 'drag', distance);
  await fireEvent(pan, 'release', distance);
}
async function open(title) {
  await dragAndRelease(title, -125);
  await advance(2000);
}
async function expectClosed() {
  await advance(2000);
  for (const button of screen.queryAllByLabelText('Remove notification', { includeHiddenElements: true })) {
    expect(getAnimatedStyle(button.parent)).toMatchObject({ opacity: 0, transform: [{ translateX: 154 }] });
  }
  expect(screen.queryByLabelText('Remove notification')).toBeNull();
  expect(screen.queryByLabelText('Mark as read')).toBeNull();
  expect(screen.queryByLabelText('Mark as unread')).toBeNull();
}

test('read and unread foregrounds entirely cover their clipped tray including long content and press feedback', async () => {
  await inbox();
  await expectClosed();
  for (const [title, color] of [['Receipt', '#040405'], [longTitle, '#0F0907']]) {
    expect(swipe(title)).toHaveStyle({ overflow: 'hidden' });
    expect(content(title)).toHaveStyle({ backgroundColor: color });
    expect(surface(title)).toHaveStyle({ backgroundColor: '#040405', overflow: 'hidden' });
    expect(StyleSheet.flatten(surface(title).props.style).opacity).toBeUndefined();
    expect(getAnimatedStyle(tray(title))).toMatchObject({ transform: [{ translateX: 154 }], opacity: 0 });
  }
  expect(screen.getByText(longTitle).props.numberOfLines).toBe(2);
  expect(screen.getByText(longMessage).props.numberOfLines).toBe(4);
  const trays = screen.getAllByLabelText('Remove notification', { includeHiddenElements: true });
  expect(trays).toHaveLength(rows.length);
  for (const button of trays) expect(button.parent.props.pointerEvents).toBe('none');
});

test('the latest horizontal drag owns the tray, vertical scrolling and blur cancel it, and late completions stay closed', async () => {
  await inbox();
  await open(longTitle);
  expect(getAnimatedStyle(mark().parent)).toMatchObject({ opacity: 1, transform: [{ translateX: 0 }] });
  await open('Receipt');
  expect(getAnimatedStyle(screen.getByLabelText('Mark as unread').parent).opacity).toBe(1);
  expect(screen.queryByLabelText('Mark as read')).toBeNull();
  await fireEvent(swipe(longTitle), 'swipeableOpen', 'left');
  expect(screen.getAllByLabelText('Remove notification')).toHaveLength(1);
  await fireEvent(screen.getByTestId('notification-list'), 'scrollBeginDrag', { nativeEvent: {} });
  await expectClosed();
  await fireEvent(swipe('Payment'), 'swipeableOpenStartDrag', 'left');
  await act(async () => mockBlur());
  await fireEvent(swipe('Payment'), 'swipeableWillOpen', 'left');
  await fireEvent(swipe('Payment'), 'swipeableOpen', 'left');
  await expectClosed();
  expect(notificationService.clearNotification).not.toHaveBeenCalled();
});

test('filters, categories, refresh and realtime replacements reset swipes and preserve identities', async () => {
  await inbox();
  await open('Receipt');
  await fireEvent.press(screen.getByRole('button', { name: 'Unread' }));
  await expectClosed();
  expect(screen.queryByText('Receipt')).toBeNull();
  await fireEvent.press(screen.getByText('Bookings'));
  expect(screen.getByText('Booking')).toBeVisible();
  await fireEvent.press(screen.getByText('Payments'));
  expect(screen.getByText('Payment')).toBeVisible();
  await fireEvent.press(screen.getByText('All'));
  for (const [label, title] of [['Promotions, 1 unread', 'Offer'], ['Important, 3 unread', longTitle]]) {
    await open('Receipt');
    await fireEvent.press(screen.getByLabelText(label));
    await expectClosed();
    expect(screen.getByText(title)).toBeVisible();
    await fireEvent.press(screen.getByLabelText('Go back'));
  }
  await open('Payment');
  await act(async () => mockRefresh());
  await expectClosed();
  await open('Payment');
  const receive = mockSocket.on.mock.calls.find(([event]) => event === 'notification:new')[1];
  await act(async () => receive({ ...rows[2], title: 'Updated payment' }));
  await expectClosed();
  expect(screen.getByText('Updated payment')).toBeVisible();
});

test('Read targets one ID, coalesces repeated requests and updates total and category badges on success', async () => {
  await inbox();
  const request = deferred();
  notificationService.setReadState.mockReturnValue(request.promise);
  await open('Offer');
  await tapAction('Mark as read');
  await advance(2000);
  await expectClosed();
  await fireEvent(screen.getByLabelText('Unread notification: Offer'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleRead' } });
  expect(notificationService.setReadState.mock.calls).toEqual([['promo', true]]);
  await act(async () => request.resolve(3));
  expect(screen.getByLabelText('Read notification: Offer')).toBeVisible();
  expect(screen.getByLabelText('Promotions, No new offers')).toBeVisible();
  expect(screen.getByLabelText('Important, 3 unread')).toBeVisible();
  expect(screen.getByText('Mark all as read (3)')).toBeVisible();
  expect(screen.getByLabelText('Unread notification: Payment')).toBeVisible();
});

test('Remove requires confirmation, coalesces duplicate confirmations and leaves adjacent rows closed', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await inbox();
  await open('Offer');
  expect(notificationService.clearNotification).not.toHaveBeenCalled();
  await tapAction('Remove notification');
  await advance(2000);
  await expectClosed();
  expect(notificationService.clearNotification).not.toHaveBeenCalled();
  const remove = alert.mock.calls[0][2].find(button => button.style === 'destructive').onPress;
  notificationService.clearNotification.mockResolvedValue(3);
  await act(async () => Promise.all([remove(), remove()]));
  expect(notificationService.clearNotification.mock.calls).toEqual([['promo']]);
  expect(screen.queryByText('Offer')).toBeNull();
  expect(screen.getByLabelText('Read notification: Booking')).toBeVisible();
  expect(screen.getByText('Mark all as read (3)')).toBeVisible();
  await expectClosed();
  // Reinsert the same ID after unmount, as a newly mounted FlatList cell.
  const receive = mockSocket.on.mock.calls.find(([event]) => event === 'notification:new')[1];
  await act(async () => receive(rows[4]));
  expect(screen.getByLabelText('Unread notification: Offer')).toBeVisible();
  await expectClosed();
});

test.each(['read', 'remove'])('failed %s preserves item and counts across an overlapping refresh', async kind => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await inbox();
  const request = deferred();
  (kind === 'read' ? notificationService.setReadState : notificationService.clearNotification).mockReturnValue(request.promise);
  await open('Offer');
  if (kind === 'read') {
    await tapAction('Mark as read');
    await advance(2000);
  }
  else {
    await tapAction('Remove notification');
    await advance(2000);
    await act(async () => { void alert.mock.calls[0][2][1].onPress(); });
  }
  await act(async () => { mockRefresh(); });
  expect(notificationService.getNotifications).toHaveBeenCalledTimes(1);
  await act(async () => request.reject(new Error('fixture failure')));
  expect(notificationService.getNotifications).toHaveBeenCalledTimes(2);
  expect(Toast.show).toHaveBeenCalledWith(expect.any(String), 'error');
  expect(screen.getByLabelText('Unread notification: Offer')).toBeVisible();
  expect(screen.getByLabelText('Promotions, 1 unread')).toBeVisible();
  expect(screen.getByText('Mark all as read (4)')).toBeVisible();
  await expectClosed();
});

test('mark all closes the active row and clears badges', async () => {
  await inbox();
  notificationService.markAllAsRead.mockResolvedValue(0);
  await open('Payment');
  await fireEvent.press(screen.getByText('Mark all as read (4)'));
  expect(notificationService.markAllAsRead).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Important, 0 unread')).toBeVisible();
  expect(screen.getByLabelText('Promotions, No new offers')).toBeVisible();
  expect(screen.queryByText(/Mark all as read/)).toBeNull();
  await expectClosed();
});

test.each([
  ['View receipt', '/(screens)/payments', { orderId: 'receipt', openReceipt: '1' }],
  ['View evidence', '/(customer)/track', { id: 'evidence' }],
  ['View payment update', '/(screens)/payments', { orderId: 'payment' }],
  ['Open live tracker', '/(customer)/track', { id: 'tracker' }],
])('%s preserves its destination and selected order', async (label, pathname, params) => {
  await inbox();
  notificationService.setReadState.mockResolvedValue(3);
  await fireEvent.press(screen.getByLabelText(label), { stopPropagation() {} });
  expect(mockRouter.push).toHaveBeenCalledWith({ pathname, params });
});

test('a socket event arriving during a page fetch gets a fresh server snapshot after that fetch', async () => {
  await inbox();
  await open('Payment');
  const beforeEvent = deferred();
  const afterEvent = page(rows.map(row => row.id === 'payment' ? { ...row, isRead: true } : row));
  notificationService.getNotifications.mockReturnValueOnce(beforeEvent.promise).mockResolvedValueOnce(afterEvent);
  await act(async () => { mockRefresh(); });
  await expectClosed();
  const receive = mockSocket.on.mock.calls.find(([event]) => event === 'notification:customer')[1];
  await act(async () => receive({ ...rows[2], isRead: true }));
  await act(async () => beforeEvent.resolve(page()));
  expect(notificationService.getNotifications).toHaveBeenCalledTimes(3);
  expect(screen.getByLabelText('Read notification: Payment')).toBeVisible();
  expect(screen.getByText('Mark all as read (3)')).toBeVisible();
  await expectClosed();
});

test('a confirmed action still targets its ID if a refresh evicts the row from the loaded page', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await inbox();
  await open('Offer');
  await tapAction('Remove notification');
  await advance(2000);
  const remove = alert.mock.calls[0][2].find(button => button.style === 'destructive').onPress;
  const otherPage = page(rows.filter(row => row.id !== 'promo'));
  notificationService.getNotifications.mockResolvedValue(otherPage);
  await act(async () => mockRefresh());
  notificationService.clearNotification.mockResolvedValue(3);
  await act(async () => remove());
  expect(notificationService.clearNotification.mock.calls).toEqual([['promo']]);
  expect(screen.getByText('Mark all as read (3)')).toBeVisible();
  await expectClosed();
});

test('the existing Unread action restores only the selected read row to the unread filter', async () => {
  await inbox();
  notificationService.setReadState.mockResolvedValue(5);
  await open('Receipt');
  await tapAction('Mark as unread');
  await advance(2000);
  expect(notificationService.setReadState.mock.calls).toEqual([['receipt', false]]);
  expect(screen.getByText('Mark all as read (5)')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Unread' }));
  expect(screen.getByLabelText('Unread notification: Receipt')).toBeVisible();
  expect(screen.queryByText('Booking')).toBeNull();
  await expectClosed();
});

function offset(node) {
  return getAnimatedStyle(node).transform[0].translateX;
}

test('the same receipt closes before each read-state write and stays covered through success and scrolling', async () => {
  notificationService.getNotifications.mockResolvedValue(page([{ ...rows[0] }]));
  await render(<NotificationsProvider><NotificationsScreen /></NotificationsProvider>);
  await screen.findByLabelText('Read notification: Receipt');

  for (const isRead of [false, true, false, true]) {
    const callsBefore = notificationService.setReadState.mock.calls.length;
    const request = deferred();
    notificationService.setReadState.mockReturnValueOnce(request.promise);
    await open('Receipt');
    expect(offset(surface('Receipt'))).toBe(-154);
    expect(offset(tray('Receipt'))).toBe(0);
    await tapAction(isRead ? 'Mark as read' : 'Mark as unread');
    // Attempt a duplicate action and another drag while the spring is closing.
    await fireEvent(content('Receipt'), 'accessibilityAction', { nativeEvent: { actionName: 'toggleRead' } });
    const pan = within(swipe('Receipt')).getByTestId('pan');
    await fireEvent(pan, 'drag', -154);
    await advance(100);
    const x = offset(surface('Receipt'));
    expect(x).toBeGreaterThan(-154);
    expect(x).toBeLessThan(0);
    expect(offset(tray('Receipt'))).toBeCloseTo(154 + x);
    expect(getAnimatedStyle(tray('Receipt')).opacity).toBe(1);
    expect(notificationService.setReadState).toHaveBeenCalledTimes(callsBefore);

    await advance(2000);
    expect(offset(surface('Receipt'))).toBe(0);
    expect(offset(tray('Receipt'))).toBe(154);
    expect(getAnimatedStyle(tray('Receipt')).opacity).toBe(0);
    expect(notificationService.setReadState).toHaveBeenCalledTimes(callsBefore + 1);
    expect(notificationService.setReadState).toHaveBeenLastCalledWith('receipt', isRead);
    expect(content('Receipt')).toHaveStyle({ backgroundColor: isRead ? '#0F0907' : '#040405' });
    await fireEvent(pan, 'drag', -80);
    expect(offset(surface('Receipt'))).toBe(0);
    await act(async () => request.resolve(isRead ? 0 : 1));
    expect(screen.getByLabelText(isRead ? 'Important, 0 unread' : 'Important, 1 unread')).toBeVisible();
    expect(content('Receipt')).toHaveStyle({ backgroundColor: isRead ? '#040405' : '#0F0907' });
    expect(getAnimatedStyle(tray('Receipt')).opacity).toBe(0);
    await fireEvent(screen.getByTestId('notification-list'), 'scrollBeginDrag', { nativeEvent: {} });
    await expectClosed();
  }
});

test.each([true, false])('failed toggle from isRead=%s preserves opacity, badge and the next swipe', async initialRead => {
  notificationService.getNotifications.mockResolvedValue(page([{ ...rows[0], isRead: initialRead }]));
  notificationService.setReadState.mockRejectedValueOnce(new Error('fixture failure'));
  await render(<NotificationsProvider><NotificationsScreen /></NotificationsProvider>);
  await screen.findByText('Receipt');
  const row = content('Receipt');
  const event = { currentTarget: null, persist() {}, nativeEvent: { pageX: 10, pageY: 10 } };
  await act(async () => row.props.onResponderGrant(event));
  const pressed = StyleSheet.flatten(row.props.style);
  expect(pressed.backgroundColor).toMatch(/^#[0-9a-f]{6}$/i);
  expect(pressed.backgroundColor).not.toBe(initialRead ? '#040405' : '#0F0907');
  expect(pressed.opacity ?? 1).toBe(1);
  expect(StyleSheet.flatten(surface('Receipt').props.style).backgroundColor).toBe('#040405');
  await act(async () => row.props.onResponderTerminate(event));
  await advance(200);
  await open('Receipt');
  const label = initialRead ? 'Mark as unread' : 'Mark as read';
  await tapAction(label);
  await expectClosed();
  expect(Toast.show).toHaveBeenCalledWith(expect.any(String), 'error');
  expect(offset(surface('Receipt'))).toBe(0);
  expect(content('Receipt')).toHaveStyle({ backgroundColor: initialRead ? '#040405' : '#0F0907' });
  expect(screen.getByLabelText(initialRead ? 'Important, 0 unread' : 'Important, 1 unread')).toBeVisible();
  await open('Receipt');
  expect(getAnimatedStyle(screen.getByLabelText(label).parent).opacity).toBe(1);
});

test('filtering a row out during its close completes the requested toggle exactly once', async () => {
  await inbox();
  notificationService.setReadState.mockResolvedValue(5);
  await open('Receipt');
  await tapAction('Mark as unread');
  await advance(80);
  expect(notificationService.setReadState).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Bookings' }));
  await advance(2000);
  expect(notificationService.setReadState.mock.calls).toEqual([['receipt', false]]);
  await fireEvent.press(screen.getByRole('button', { name: 'All' }));
  expect(content('Receipt')).toHaveStyle({ backgroundColor: '#0F0907' });
  await expectClosed();
});

test('another swipe interrupts an opening spring and scrolling settles both rows at zero', async () => {
  await inbox();
  await dragAndRelease('Receipt', -110);
  await advance(80);
  expect(offset(surface('Receipt'))).toBeGreaterThan(-154);
  expect(offset(surface('Receipt'))).toBeLessThan(0);
  await dragAndRelease('Payment', -90);
  await advance(80);
  expect(offset(tray('Receipt'))).toBeCloseTo(154 + offset(surface('Receipt')));
  expect(offset(tray('Payment'))).toBeCloseTo(154 + offset(surface('Payment')));
  await fireEvent(screen.getByTestId('notification-list'), 'scrollBeginDrag', { nativeEvent: {} });
  await expectClosed();
  expect(offset(surface('Receipt'))).toBe(0);
  expect(offset(surface('Payment'))).toBe(0);
  expect(notificationService.setReadState).not.toHaveBeenCalled();
});
