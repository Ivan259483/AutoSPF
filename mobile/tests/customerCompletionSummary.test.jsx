import React from 'react';
import { beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import CustomerTabs from '../src/app/(customer)/_layout';
import HomeScreen from '../src/app/(customer)/index';
import TrackScreen from '../src/app/(customer)/track';
import AppointmentsScreen from '../src/app/(screens)/appointments';
import BookingDetailsScreen from '../src/app/(screens)/booking-details';
import ServiceTimelineScreen from '../src/app/(screens)/service-timeline';
import PaymentsScreen from '../src/app/(screens)/payments';
import { bookingService } from '@/services/api/bookingService';
import { paymentService } from '@/services/api/paymentService';
import { CUSTOMER_BOOKINGS_QUERY_KEY } from '@/hooks/useCustomerBookings';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children, ...props }) => {
    const { View } = jest.requireActual('react-native');
    return <View {...props}>{children}</View>;
  },
  isLiquidGlassAvailable: () => false,
  isGlassEffectAPIAvailable: () => false,
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children, ...props }) => {
    const { View } = jest.requireActual('react-native');
    return <View {...props}>{children}</View>;
  },
  usePanGesture: (config) => ({ type: 'pan', ...config }),
  useLongPressGesture: (config) => ({ type: 'longPress', ...config }),
  useSimultaneousGestures: (...gestures) => ({ type: 'simultaneous', gestures }),
  GestureDetector: ({ children }) => children,
}));
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ profile: mockProfile, token: 'fixture-token', initialized: true }),
}));
jest.mock('@/context/NotificationsContext', () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
jest.mock('@/hooks/useRealtimeSync', () => ({ useRealtimeSync: jest.fn() }));
jest.mock('@/components/ui/AskAiFab', () => () => null);
jest.mock('@/services/api/client', () => ({ invalidateCache: jest.fn(), getApiErrorMessage: e => e?.message }));
jest.mock('@/services/api/bookingService', () => ({
  bookingService: { getMyBookings: jest.fn(), getBookingById: jest.fn(), getBookingTrackerMedia: jest.fn() },
}));
jest.mock('@/services/api/vehicleService', () => ({ vehicleService: { getMyVehicles: async () => [] } }));
jest.mock('@/services/api/serviceService', () => ({ serviceService: { getPublishedServices: async () => [] } }));
jest.mock('@/services/api/paymentService', () => ({
  paymentService: { getMyPayments: jest.fn(), getMyPaymentReceipt: jest.fn() },
}));

const now = Date.now();
const hoursAgo = hours => new Date(now - hours * 60 * 60 * 1000).toISOString();
const pickup = {
  id: 'latest', status: 'ready_for_payment', serviceName: 'Premium Exterior Detail',
  bookingReference: 'BOOK-2030', vehicleMake: 'Honda', vehicleModel: 'Civic',
  serviceTrackingStage: 'ready_pickup', customerTrackingState: 'live',
  paymentStatus: 'partially_paid', reservationPayment: { status: 'succeeded', amountVerified: 500 },
  bookingDate: '2026-12-09', createdAt: hoursAgo(22), totalPrice: 6500,
};
const completed = {
  ...pickup, status: 'completed', serviceTrackingStage: 'completed', paymentStatus: 'paid',
  customerTrackingState: 'completed', customerTrackingCompletedAt: hoursAgo(1),
  customerReceiptInvoiceId: 'INV-2030', liveTracking: { active: false, closedAt: hoursAgo(1) },
};
const older = {
  ...completed, id: 'older', serviceName: 'Older Detailing', bookingReference: 'BOOK-1990',
  customerTrackingCompletedAt: hoursAgo(24), createdAt: hoursAgo(30),
};
const active = {
  ...pickup, id: 'active', status: 'in_progress', serviceTrackingStage: 'in_progress',
  serviceName: 'New Active Detail', vehicleMake: 'Toyota', vehicleModel: 'Corolla',
  bookingReference: 'BOOK-2040', createdAt: hoursAgo(0),
};
const upcoming = {
  ...active, id: 'upcoming', status: 'pending_confirmation', serviceTrackingStage: undefined,
  reservationPayment: { status: 'pending' }, paymentStatus: 'pending', serviceName: 'Upcoming Wash',
};
const payment = {
  paymentId: 'paid-balance', orderId: completed.id, invoiceId: 'INV-2030', receiptNumber: 'RCPT-2030',
  transactionType: 'service_balance', paymentStatus: 'succeeded', signedAmount: 6000,
  amountSubmitted: 6000, amountVerified: 6000, receiptAvailable: true, effectiveAt: hoursAgo(1),
  services: [{ name: completed.serviceName }],
};
const receipt = {
  receiptKind: 'official_service', invoiceNumber: 'INV-2030', receiptNumber: 'RCPT-2030',
  transactionNumber: 'TRANSACTION-2030', bookingReference: completed.bookingReference,
  paymentDate: hoursAgo(1), paymentStatus: 'paid', paymentMethod: 'cash',
  company: { name: 'AutoSPF+' }, customer: {}, vehicle: {}, servicePackage: completed.serviceName,
  lineItems: [], subtotal: 6500, discount: 0, tax: 0, additionalFees: 0, serviceTotal: 6500,
  priorPayments: 500, totalPaid: 6500, balanceDue: 0,
};

let mockProfile;
let bookings;
let trackerPayload;
beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockProfile = { id: 'customer-one', role: 'customer', full_name: 'Example Customer' };
  bookings = [pickup, older];
  trackerPayload = null;
  bookingService.getMyBookings.mockImplementation(async () => bookings);
  bookingService.getBookingById.mockImplementation(async id => bookings.find(booking => booking.id === id));
  bookingService.getBookingTrackerMedia.mockImplementation(async id =>
    trackerPayload?.id === id ? trackerPayload : bookings.find(booking => booking.id === id) ?? null);
  paymentService.getMyPayments.mockResolvedValue({ payments: [
    { ...payment, paymentId: 'unrelated-balance', invoiceId: 'INV-other', orderId: older.id },
    { ...payment, paymentId: 'reservation', transactionType: 'reservation_fee' },
    payment,
  ] });
  paymentService.getMyPaymentReceipt.mockResolvedValue(receipt);
});

async function start(initialUrl = '/(customer)') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = await renderRouter({
    _layout: () => <Stack screenOptions={{ headerShown: false }} />,
    '(customer)/_layout': CustomerTabs,
    '(customer)/index': HomeScreen,
    '(customer)/track': TrackScreen,
    '(customer)/book': () => null,
    '(customer)/scan/index': () => null,
    '(customer)/settings': () => null,
    '(screens)/appointments': AppointmentsScreen,
    '(screens)/booking-details': BookingDetailsScreen,
    '(screens)/service-timeline': ServiceTimelineScreen,
    '(screens)/payments': PaymentsScreen,
  }, { initialUrl, wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  return {
    refreshBookings: () => act(() => client.invalidateQueries({ queryKey: CUSTOMER_BOOKINGS_QUERY_KEY })),
    async stop() {
      await app.unmount();
      client.clear();
    },
  };
}

const chooseTab = name => fireEvent.press(screen.getByRole('tab', { name }));
const done = () => screen.findByRole('button', { name: 'Done', exact: true });

test('completion can be dismissed once across both tabs and a fresh app, with documents and timeline still in History', async () => {
  const app = await start();
  await screen.findByText('Your vehicle is ready for pickup');
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'View Pickup' }));
  expect(screen).toHavePathnameWithParams('/track');
  await screen.findByText('READY FOR PICKUP', { exact: true });

  bookings = [completed, older];
  await chooseTab('Home');
  await screen.findByText('Service completed', { exact: true });
  await chooseTab('Tracker');
  expect(await screen.findByTestId('customer-service-complete-card')).toBeVisible();
  await fireEvent.press(await done());
  await screen.findByText('No Active Service');
  await chooseTab('Home');
  await screen.findByRole('button', { name: 'Book a service' });
  expect(screen.queryByText('Service completed', { exact: true })).toBeNull();
  bookingService.getMyBookings.mockClear();
  await app.refreshBookings();
  await waitFor(() => expect(bookingService.getMyBookings).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  await chooseTab('Tracker');
  await screen.findByRole('button', { name: 'View Service History' });
  await app.stop();

  const reopened = await start();
  await screen.findByRole('button', { name: 'Book a service' });
  await chooseTab('Tracker');
  await fireEvent.press(await screen.findByRole('button', { name: 'View Service History' }));
  expect(screen).toHavePathnameWithParams('/appointments?tab=history');
  await fireEvent.press(await screen.findByText(completed.serviceName));
  await fireEvent.press(await screen.findByRole('button', { name: 'View Receipt & Invoice' }));
  await screen.findByText('RCPT-2030');
  await screen.findByText('INV-2030');
  expect(paymentService.getMyPaymentReceipt).toHaveBeenCalledTimes(1);
  expect(paymentService.getMyPaymentReceipt).toHaveBeenCalledWith('paid-balance');
  await testRouter.back('/booking-details?id=latest');
  await fireEvent.press(await screen.findByRole('button', { name: 'View Service Timeline' }));
  await screen.findByText('PROGRESS TIMELINE');
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  await testRouter.back('/booking-details?id=latest');
  await testRouter.back('/appointments?tab=history');
  await testRouter.back('/track');
  await screen.findByText('No Active Service');
  bookings = [active, completed, older];
  await reopened.refreshBookings();
  await screen.findByText(active.bookingReference, { exact: true });
  await chooseTab('Home');
  await screen.findByText('Your vehicle is being serviced');
  await reopened.stop();

  const linked = await start('/track?id=latest');
  await screen.findByText('PROGRESS TIMELINE');
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  await linked.stop();
});

test('eligible bookings take priority and a dismissal is scoped to the customer and booking', async () => {
  bookings = [upcoming, completed, older];
  let app = await start();
  await screen.findByText('Upcoming Wash', { exact: true });
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();

  bookings = [completed, older, active];
  await chooseTab('Tracker');
  await screen.findByText('BOOK-2040', { exact: true });
  expect(screen.queryByTestId('customer-service-complete-card')).toBeNull();
  await chooseTab('Home');
  await screen.findByText('Your vehicle is being serviced');
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();

  bookings = [completed, older];
  await chooseTab('Tracker');
  await done();
  await chooseTab('Home');
  await fireEvent.press(await done());
  await screen.findByRole('button', { name: 'Book a service' });
  await app.stop();

  mockProfile = { ...mockProfile, id: 'customer-two' };
  app = await start('/track');
  await done();
  await app.stop();

  mockProfile = { ...mockProfile, id: 'customer-one' };
  bookings = [{ ...completed, id: 'new-completion', customerTrackingCompletedAt: hoursAgo(0) }, completed, older];
  app = await start('/track');
  await done();
  await app.stop();
});

test('an old completion stays in history and a stalled bookings list can learn completion from Tracker', async () => {
  bookings = [{ ...older, customerTrackingCompletedAt: hoursAgo(80) }];
  let app = await start('/track');
  await screen.findByText('No Active Service');
  await app.stop();

  bookings = [pickup];
  trackerPayload = completed;
  app = await start('/track');
  await fireEvent.press(await done());
  await waitFor(() => expect(screen.getByText('No Active Service')).toBeVisible());
  await app.stop();
});
