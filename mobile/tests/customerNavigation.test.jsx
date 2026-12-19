import { beforeEach, expect, jest, test } from '@jest/globals';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import React, { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { act, fireEvent, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { useAuth } from '@/context/AuthContext';
import { processQueue } from '@/services/offlineQueue';
import { Haptics } from '@/utils/haptics';
import AuthLayout from '../src/app/(auth)/_layout';
import RootIndex from '../src/app/index';
import RootLayout from '../src/app/_layout';
import CustomerTabs from '../src/app/(customer)/_layout';
import ScanStack from '../src/app/(customer)/scan/_layout';

// Exercise the production guards and navigators with an in-memory auth session.
// Native services, network side effects and business screens are outside this fixture.
jest.mock('@/context/AuthContext', () => {
  const { createContext, useContext, useState } = jest.requireActual('react');
  const context = createContext(null);
  return {
    AuthProvider({ children }) {
      const [role, setRole] = useState(mockInitialRole);
      const [restoreUnavailable, setRestoreUnavailable] = useState(mockRestoreUnavailable);
      const value = {
        initialized: true,
        sessionRestoreUnavailable: restoreUnavailable,
        retrySessionRestore() {
          setRole('customer');
          setRestoreUnavailable(false);
        },
        token: role && 'fixture-token',
        session: role && {},
        profile: role && { role },
        signOut: () => setRole(null),
        setRole,
      };
      return <context.Provider value={value}>{children}</context.Provider>;
    },
    useAuth: () => useContext(context),
  };
});

jest.mock('@/hooks/useThemeContext', () => ({
  ThemeProvider: ({ children }) => children,
  useTheme: () => ({ colors: { background: 'black' }, isDark: true }),
}));
jest.mock('@/context/NotificationsContext', () => ({
  NotificationsProvider: ({ children }) => children,
  useOptionalNotifications: () => ({ unreadCount: mockUnreadCount }),
  useNotifications: () => ({ unreadCount: mockUnreadCount }),
}));
jest.mock('@/context/SystemStatusContext', () => ({ SystemStatusProvider: ({ children }) => children }));
jest.mock('@/components/SystemStatusGate', () => ({ children }) => children);
jest.mock('@/components/AppLockGuard', () => ({ children }) => children);
jest.mock('@/components/ui/PremiumToast', () => () => null);
jest.mock('@/components/ui/AskAiFab', () => () => null);
jest.mock('@/hooks/usePushNotifications', () => ({ usePushNotifications: jest.fn() }));
jest.mock('@/hooks/useRealtimeSync', () => ({ useRealtimeSync: jest.fn() }));
jest.mock('@/services/offlineQueue', () => ({ processQueue: jest.fn() }));
jest.mock('@/services/api/client', () => ({}));
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener(listener) {
    listener({ isConnected: true });
    return () => {};
  },
}));
jest.mock('@/components/ui/PremiumButton', () => ({
  __esModule: true,
  default: ({ title, onPress }) => {
    const { Pressable, Text } = jest.requireActual('react-native');
    return <Pressable accessibilityRole="button" onPress={onPress}><Text>{title}</Text></Pressable>;
  },
}));
jest.mock('react-native-keyboard-controller', () => ({ KeyboardProvider: ({ children }) => children }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children, ...props }) => {
    const { View } = jest.requireActual('react-native');
    return <View {...props}>{children}</View>;
  },
  isLiquidGlassAvailable: () => mockLiquidGlassAvailable,
  isGlassEffectAPIAvailable: () => mockLiquidGlassAvailable,
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children, ...props }) => {
    const { View } = jest.requireActual('react-native');
    return <View {...props}>{children}</View>;
  },
  usePanGesture: (config) => ({ type: 'pan', ...config }),
  useLongPressGesture: (config) => ({ type: 'longPress', ...config }),
  useSimultaneousGestures: (...gestures) => ({ type: 'simultaneous', gestures }),
  GestureDetector: ({ children, gesture }) => {
    const { View } = jest.requireActual('react-native');
    const pan = gesture?.type === 'pan'
      ? gesture
      : gesture?.gestures?.find((item) => item?.type === 'pan');
    const longPress = gesture?.type === 'longPress'
      ? gesture
      : gesture?.gestures?.find((item) => item?.type === 'longPress');
    return (
      <View
        testID="tab-bar-gesture"
        onPanActivate={pan?.onActivate}
        onPanUpdate={pan?.onUpdate}
        onPanDeactivate={pan?.onDeactivate}
        onPanFinalize={pan?.onFinalize}
        onLongPressActivate={longPress?.onActivate}
        onLongPressFinalize={longPress?.onFinalize}
      >
        {children}
      </View>
    );
  },
}));

let mockInitialRole;
let mockRestoreUnavailable;
let mockUnreadCount;
let mockLiquidGlassAvailable;
beforeEach(() => {
  mockInitialRole = 'customer';
  mockRestoreUnavailable = false;
  mockUnreadCount = 0;
  mockLiquidGlassAvailable = false;
  jest.clearAllMocks();
});

function SessionControl() {
  const { profile, setRole } = useAuth();
  return <Text onPress={() => setRole(profile ? null : 'customer')}>{profile ? 'Sign out' : 'Sign in'}</Text>;
}
function Tracker() {
  const [count, setCount] = useState(0);
  const { id, blockReselect } = useLocalSearchParams();
  const navigation = useNavigation();
  const [presses, setPresses] = useState(0);
  useEffect(() => navigation.addListener('tabPress', event => {
    setPresses(n => n + 1);
    if (blockReselect) event.preventDefault();
  }), [navigation, blockReselect]);
  return (
    <>
      <Pressable onPress={() => setCount(count + 1)}>
        <Text>{`Tracker ${id ?? ''} count ${count}`}</Text>
      </Pressable>
      <Text>Tab presses {presses}</Text>
    </>
  );
}
// Register leaf screens from the actual file-based route groups so first visits
// and links use the same names and group boundaries as the application.
function leafScreens(group) {
  const entries = readdirSync(join('src/app', group))
    .filter(file => file.endsWith('.tsx') && file !== '_layout.tsx')
    .map(file => {
      const path = group + '/' + file.slice(0, -4);
      return [path, () => <Text>{path}</Text>];
    });
  return Object.fromEntries(entries);
}

function fixture(initialUrl = '/(customer)') {
  return renderRouter({
    _layout: RootLayout,
    index: RootIndex,
    '(auth)/_layout': AuthLayout,
    ...leafScreens('(auth)'),
    '(auth)/login': SessionControl,
    '(customer)/_layout': CustomerTabs,
    '(customer)/index': () => <Text>Home screen</Text>,
    '(customer)/track': Tracker,
    '(customer)/book': () => <Text>Booking wizard</Text>,
    '(customer)/settings': SessionControl,
    '(customer)/scan/_layout': ScanStack,
    ...leafScreens('(customer)/scan'),
    ...leafScreens('(screens)'),
  }, { initialUrl });
}
const tab = name => screen.getByRole('tab', { name });
async function select(name, path) {
  await fireEvent.press(tab(name));
  expect(screen).toHavePathname(path);
  if (name !== 'Book') expect(screen.getByRole('tab', { name, selected: true })).toBeVisible();
}

test('all five buttons open their routes, including first visits and reselects', async () => {
  await fixture();
  expect(screen.getAllByRole('tab')).toHaveLength(5);
  expect(screen.queryByText('Tracker  count 0', { includeHiddenElements: true })).toBeNull();
  await select('Home', '/');
  await select('Tracker', '/track');
  await select('Tracker', '/track');
  expect(screen.getByText('Tab presses 1')).toBeVisible();
  await select('Profile', '/settings');
  await select('AI Scan', '/scan');
  expect(screen.getByText('(customer)/scan/index')).toBeVisible();
  await select('Home', '/');
  await select('Book', '/book');
  expect(screen.getByText('Booking wizard')).toBeVisible();
  expect(screen.queryByRole('tab')).toBeNull();
  await testRouter.back('/');
});

test('rapid presses preserve the selected tab, deep-link parameters and screen state', async () => {
  await fixture('/track?id=42');
  await fireEvent.press(screen.getByText('Tracker 42 count 0'));
  await select('Profile', '/settings');
  const tracker = tab('Tracker');
  await act(async () => {
    await fireEvent.press(tracker);
    await fireEvent.press(tracker);
  });
  expect(screen).toHavePathnameWithParams('/track?id=42');
  expect(screen.getByText('Tracker 42 count 1')).toBeVisible();
});

test('nested scan stack retains its detail route and back history across tab switches', async () => {
  await fixture('/scan');
  await testRouter.push('/scan/results?scanId=9');
  await select('Tracker', '/track');
  await select('AI Scan', '/scan/results');
  expect(screen).toHavePathnameWithParams('/scan/results?scanId=9');
  await testRouter.back('/scan');
});

test('signed-out deep link, login, logout and reauthentication use the real route guards', async () => {
  mockInitialRole = null;
  await fixture('/track');
  expect(screen).toHavePathname('/login');
  expect(screen.queryByRole('tab')).toBeNull();
  await fireEvent.press(screen.getByText('Sign in'));
  await select('Profile', '/settings');
  await fireEvent.press(screen.getByText('Sign out'));
  expect(screen).toHavePathname('/login');
  expect(screen.queryByRole('tab')).toBeNull();
  await fireEvent.press(screen.getByText('Sign in'));
  await select('Tracker', '/track');
});

test('a noncustomer session cannot open a protected tab', async () => {
  mockInitialRole = 'technician';
  await fixture('/(customer)/settings');
  expect(screen).toHavePathname('/login');
  expect(screen.queryByRole('tab')).toBeNull();
});

test('a screen can prevent switching back to its tab', async () => {
  await fixture('/track?blockReselect=1');
  await select('Profile', '/settings');
  await fireEvent.press(tab('Tracker'));
  expect(screen.getByRole('tab', { name: 'Profile', selected: true })).toBeVisible();
  expect(screen).toHavePathname('/settings');
});

test('a detail screen outside the tabs returns to the deep-linked tracker', async () => {
  await fixture('/track?id=42');
  await testRouter.push('/payments?orderId=42');
  expect(screen.getByText('(screens)/payments')).toBeVisible();
  expect(screen.queryByRole('tab')).toBeNull();
  await testRouter.back('/track?id=42');
  expect(screen.getByRole('tab', { name: 'Tracker', selected: true })).toBeVisible();
});

test('the custom tab bar switches from a cold Profile deep link without a legacy navigation prop', async () => {
  await fixture('/settings');
  await select('Tracker', '/track');
  await select('Home', '/');
  await select('AI Scan', '/scan');
  await select('Profile', '/settings');
});

test('an unavailable session blocks protected tabs and queue replay until the retry validates it', async () => {
  mockInitialRole = null;
  mockRestoreUnavailable = true;
  await fixture('/track?id=42');
  expect(screen.getByRole('header', { name: 'Unable to verify your session' })).toBeVisible();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(processQueue).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByRole('tab', { name: 'Tracker', selected: true })).toBeVisible();
  expect(screen).toHavePathnameWithParams('/track?id=42');
  expect(processQueue).toHaveBeenCalledTimes(1);
});

test('floating tab bar renders a red notification badge pill for unread counts and caps at 99+', async () => {
  mockUnreadCount = 0;
  const zero = await fixture('/');
  expect(screen.getByRole('tab', { name: 'Home' }).props.accessibilityValue?.text).toBeUndefined();
  expect(screen.queryByText('0')).toBeNull();
  await zero.unmount();

  mockUnreadCount = 5;
  const five = await fixture('/');
  expect(screen.getByText('5')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Home' }).props.accessibilityValue).toMatchObject({
    text: '5 notifications',
  });
  await five.unmount();

  mockUnreadCount = 128;
  await fixture('/');
  expect(screen.getByText('99+')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Home' }).props.accessibilityValue).toMatchObject({
    text: '99+ notifications',
  });
});

test('pressing a tab triggers the light haptic tap via Haptics.primaryPress', async () => {
  const hapticSpy = jest.spyOn(Haptics, 'primaryPress').mockImplementation(() => {});
  try {
    await fixture('/');
    await select('Tracker', '/track');
    expect(hapticSpy).toHaveBeenCalledTimes(1);
    await select('Profile', '/settings');
    expect(hapticSpy).toHaveBeenCalledTimes(2);
  } finally {
    hapticSpy.mockRestore();
  }
});

test('scrubbing across the floating tab bar ticks haptics and snaps to the nearest tab on release', async () => {
  const hapticSpy = jest.spyOn(Haptics, 'primaryPress').mockImplementation(() => {});
  try {
    await fixture('/');
    // 5 slots of 72px each inside 4px horizontal padding (total width = 368px)
    const row = screen.getByTestId('floating-tab-row');
    await fireEvent(row, 'layout', { nativeEvent: { layout: { width: 368, height: 56 } } });

    const detector = screen.getByTestId('tab-bar-gesture');
    // Activate on Home (slot 0 center = 4 + 36 = 40)
    await fireEvent(detector, 'panActivate', { x: 40, velocityX: 0 });
    // Scrub to Tracker (slot 2 center = 4 + 2*72 + 36 = 184)
    await fireEvent(detector, 'panUpdate', { x: 184, velocityX: 900 });
    // Scrub to AI Scan (slot 3 center = 4 + 3*72 + 36 = 256)
    await fireEvent(detector, 'panUpdate', { x: 256, velocityX: 700 });
    await act(async () => {
      jest.runAllTicks();
    });

    expect(hapticSpy).toHaveBeenCalledTimes(2);

    await fireEvent(detector, 'panDeactivate', { x: 256, velocityX: 0 });
    await fireEvent(detector, 'panFinalize');
    await act(async () => {
      jest.runAllTicks();
    });

    expect(screen).toHavePathname('/scan');
    expect(screen.getByRole('tab', { name: 'AI Scan', selected: true })).toBeVisible();
  } finally {
    hapticSpy.mockRestore();
  }
});

function collectNodesByType(node, type, results = []) {
  if (!node) return results;
  if (Array.isArray(node)) {
    node.forEach((child) => collectNodesByType(child, type, results));
    return results;
  }
  if (node.type === type) {
    results.push(node);
  }
  if (node.children) {
    collectNodesByType(node.children, type, results);
  }
  return results;
}

test('iOS 26+ Liquid Glass branch renders NativeTabs with all 5 SF Symbol triggers, unread badge, and hides on book', async () => {
  mockLiquidGlassAvailable = true;
  mockUnreadCount = 5;

  const five = await fixture('/');
  expect(screen.queryByTestId('floating-tab-row')).toBeNull();
  const fiveTree = five.toJSON();
  const [hostFive] = collectNodesByType(fiveTree, 'RNSTabsHostIOS');
  expect(hostFive).toBeDefined();
  expect(hostFive.props.tabBarTintColor).toBe('#FF6B35');
  expect(hostFive.props.tabBarMinimizeBehavior).toBe('automatic');
  expect(hostFive.props.tabBarHidden).toBe(false);

  const screensFive = collectNodesByType(fiveTree, 'RNSTabsScreenIOS');
  expect(screensFive.map((s) => s.props.screenKey)).toEqual(['index', 'book', 'track', 'scan', 'settings']);
  expect(screensFive.map((s) => s.props.title)).toEqual(['', '', '', '', '']);
  expect(screensFive.map((s) => s.props.tabBarItemAccessibilityLabel)).toEqual([
    'Home',
    'Book',
    'Tracker',
    'AI Scan',
    'Profile',
  ]);
  screensFive.forEach((tabScreen) => {
    expect(tabScreen.props.overrideScrollViewContentInsetAdjustmentBehavior).toBe(false);
  });
  expect(screensFive[0].props.badgeValue).toBe('5');
  expect(screensFive[0].props.iconType).toBe('sfSymbol');
  expect(screensFive[0].props.iconResourceName).toBe('house');
  expect(screensFive[0].props.selectedIconResourceName).toBe('house.fill');
  expect(screensFive[1].props.iconType).toBe('sfSymbol');
  expect(screensFive[1].props.iconResourceName).toBe('calendar');
  expect(screensFive[1].props.selectedIconResourceName).toBe('calendar.badge.plus');
  expect(screensFive[2].props.iconType).toBe('sfSymbol');
  expect(screensFive[2].props.iconResourceName).toBe('location');
  expect(screensFive[2].props.selectedIconResourceName).toBe('location.fill');
  expect(screensFive[3].props.iconType).toBe('sfSymbol');
  expect(screensFive[3].props.iconResourceName).toBe('viewfinder');
  expect(screensFive[4].props.iconType).toBe('sfSymbol');
  expect(screensFive[4].props.iconResourceName).toBe('person');
  expect(screensFive[4].props.selectedIconResourceName).toBe('person.fill');
  await five.unmount();

  mockUnreadCount = 128;
  const capped = await fixture('/');
  const [homeCapped] = collectNodesByType(capped.toJSON(), 'RNSTabsScreenIOS');
  expect(homeCapped.props.badgeValue).toBe('99+');
  await capped.unmount();

  mockUnreadCount = 0;
  const zero = await fixture('/');
  const [homeZero] = collectNodesByType(zero.toJSON(), 'RNSTabsScreenIOS');
  expect(homeZero.props.badgeValue).toBeUndefined();
  await zero.unmount();

  const book = await fixture('/book');
  const [hostBook] = collectNodesByType(book.toJSON(), 'RNSTabsHostIOS');
  expect(hostBook.props.tabBarHidden).toBe(true);
  await book.unmount();
});
