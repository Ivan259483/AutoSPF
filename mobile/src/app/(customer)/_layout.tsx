/**
 * Tab Layout — AutoSPF+ Hybrid 5-Tab Navigation
 * - iOS 26+: Genuine native Apple Liquid Glass via Expo Router `NativeTabs`
 * - Android, older iOS & web: Tuned custom `FloatingTabBar` (with Android `BlurTargetView` portal)
 */

import React, { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useSegments } from 'expo-router';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { NativeTabs } from 'expo-router/native-tabs';
import { BlurTargetView } from 'expo-blur';
import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useTheme } from '@/hooks/useThemeContext';
import { Palette } from '@/constants/theme';
import AskAiFab from '@/components/ui/AskAiFab';
import { useAuth } from '@/context/AuthContext';
import * as NotificationsModule from '@/context/NotificationsContext';
import { isCustomerRole } from '@/services/api/roles';
import {
  FloatingTabBar,
  FloatingTabBarPortal,
  TabBarBridge,
  createTabBarBridgeStore,
} from '@/components/navigation/FloatingTabBar';

const SHOW_FLOATING_AI_CHATBOT = false;
const USE_ANDROID_BLUR_PORTAL = Platform.OS === 'android';
const INACTIVE_NATIVE_TAB_COLOR = 'rgba(255, 255, 255, 0.72)';
const BADGE_BACKGROUND_COLOR = '#EF4444';

function supportsNativeLiquidGlassTabs(): boolean {
  if (Platform.OS !== 'ios') return false;
  try {
    return Boolean(isLiquidGlassAvailable() && isGlassEffectAPIAvailable());
  } catch {
    return false;
  }
}

const useNotificationsSafe: () => { unreadCount?: number } | null =
  typeof NotificationsModule.useOptionalNotifications === 'function'
    ? NotificationsModule.useOptionalNotifications
    : typeof NotificationsModule.useNotifications === 'function'
      ? NotificationsModule.useNotifications
      : () => null;

export default function TabLayout() {
  const { colors } = useTheme();
  const { initialized, token, profile, signOut } = useAuth();
  const unreadCount = useNotificationsSafe()?.unreadCount ?? 0;
  const segments: readonly string[] = useSegments();
  const isAuthorizedCustomer = Boolean(token && profile && isCustomerRole(profile.role));

  const blurTargetRef = useRef<ComponentRef<typeof View>>(null);
  const [tabBarStore] = useState(createTabBarBridgeStore);

  useEffect(() => {
    if (initialized && !isAuthorizedCustomer && (token || profile)) {
      void signOut();
    }
  }, [initialized, isAuthorizedCustomer, profile, signOut, token]);

  const renderTabBar = useCallback(
    (props: BottomTabBarProps) =>
      USE_ANDROID_BLUR_PORTAL ? (
        <TabBarBridge store={tabBarStore} tabBarProps={props} />
      ) : (
        <FloatingTabBar {...props} />
      ),
    [tabBarStore],
  );

  if (!initialized) return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  // The root auth guard owns navigation to Login. Rendering a second Redirect
  // here would race that guard while this protected navigator is unmounting.
  if (!isAuthorizedCustomer) return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  const useNativeLiquidGlass = supportsNativeLiquidGlassTabs();

  if (useNativeLiquidGlass) {
    const isBookTabActive = segments[0] === '(customer)' && segments[1] === 'book';
    const unreadBadgeText = unreadCount > 0
      ? (unreadCount > 99 ? '99+' : String(unreadCount))
      : undefined;
    const screenContentStyle = { backgroundColor: colors.background };

    return (
      <View style={styles.container}>
        <NativeTabs
          tintColor={Palette.accent}
          iconColor={{
            default: INACTIVE_NATIVE_TAB_COLOR,
            selected: Palette.accent,
          }}
          badgeBackgroundColor={BADGE_BACKGROUND_COLOR}
          minimizeBehavior="automatic"
          hidden={isBookTabActive}
        >
          <NativeTabs.Trigger
            name="index"
            disableAutomaticContentInsets
            contentStyle={screenContentStyle}
          >
            <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
            <NativeTabs.Trigger.Label hidden>Home</NativeTabs.Trigger.Label>
            {unreadBadgeText ? (
              <NativeTabs.Trigger.Badge>{unreadBadgeText}</NativeTabs.Trigger.Badge>
            ) : null}
          </NativeTabs.Trigger>
          <NativeTabs.Trigger
            name="book"
            disableAutomaticContentInsets
            contentStyle={screenContentStyle}
          >
            <NativeTabs.Trigger.Icon
              sf={{ default: 'calendar', selected: 'calendar.badge.plus' }}
            />
            <NativeTabs.Trigger.Label hidden>Book</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger
            name="track"
            disableAutomaticContentInsets
            contentStyle={screenContentStyle}
          >
            <NativeTabs.Trigger.Icon sf={{ default: 'location', selected: 'location.fill' }} />
            <NativeTabs.Trigger.Label hidden>Tracker</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger
            name="scan"
            disableAutomaticContentInsets
            contentStyle={screenContentStyle}
          >
            <NativeTabs.Trigger.Icon sf="viewfinder" />
            <NativeTabs.Trigger.Label hidden>AI Scan</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger
            name="settings"
            disableAutomaticContentInsets
            contentStyle={screenContentStyle}
          >
            <NativeTabs.Trigger.Icon sf={{ default: 'person', selected: 'person.fill' }} />
            <NativeTabs.Trigger.Label hidden>Profile</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        </NativeTabs>
        {SHOW_FLOATING_AI_CHATBOT && <AskAiFab />}
      </View>
    );
  }

  const tabsNavigator = (
    <Tabs
      tabBar={renderTabBar}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
        freezeOnBlur: true,
      }}
    >
      {/* ── Visible bottom tabs (5 total) ───────────────────────────── */}
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
        }}
      />
      <Tabs.Screen name="book" options={{ title: 'Book' }} />
      <Tabs.Screen name="track" options={{ title: 'Tracker' }} />
      <Tabs.Screen name="scan" options={{ title: 'AI Scan' }} />
      <Tabs.Screen name="settings" options={{ title: 'Profile' }} />
    </Tabs>
  );

  return (
    <View style={styles.container}>
      {USE_ANDROID_BLUR_PORTAL ? (
        <>
          <BlurTargetView ref={blurTargetRef} style={styles.container}>
            {tabsNavigator}
          </BlurTargetView>
          <FloatingTabBarPortal store={tabBarStore} blurTarget={blurTargetRef} />
        </>
      ) : (
        tabsNavigator
      )}
      {SHOW_FLOATING_AI_CHATBOT && <AskAiFab />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
