/**
 * FloatingTabBar — AutoSPF+ 60–120fps Floating Pill Bottom Navigation
 *
 * - iOS 26+: Native Liquid Glass via `expo-glass-effect` (`GlassView`)
 * - Android & older iOS fallback: Translucent frosted glass via `expo-blur`
 *   (`BlurView` with native hardware `dimezisBlurViewSdk31Plus` on Android API 31+),
 *   semi-transparent tint, soft elevation shadow, and crisp 1px specular rim border.
 * - Fluid "Liquid Glass droplet" active indicator with zero-lag optimistic updates,
 *   elastic spring + squash-and-stretch physics, and interactive finger scrubbing.
 * - Centralized light haptic tap via `@/utils/haptics`.
 * - Memoized with `React.memo` and custom equality comparator so scrolling never
 *   triggers unnecessary tab bar re-renders.
 */

import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ComponentRef,
  type RefObject,
} from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { type BottomTabBarProps } from 'expo-router/js-tabs';
import { BlurView } from 'expo-blur';
import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from 'expo-glass-effect';
import { LinearGradient } from 'expo-linear-gradient';
import {
  GestureDetector,
  GestureHandlerRootView,
  useLongPressGesture,
  usePanGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FloatingTabBarHeight,
  FloatingTabBarHorizontalInset,
  FloatingTabBarMaxWidth,
  Palette,
  getFloatingTabBarBottomOffset,
} from '@/constants/theme';
import { Haptics } from '@/utils/haptics';

export const VISIBLE_TAB_NAMES = new Set(['index', 'book', 'track', 'scan', 'settings']);

const TAB_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  index: 'home',
  track: 'navigate',
  settings: 'person',
};

const TAB_LABELS: Record<string, string> = {
  index: 'Home',
  book: 'Book',
  track: 'Tracker',
  scan: 'AI Scan',
  settings: 'Profile',
};

const INACTIVE_ICON_COLOR = 'rgba(255, 255, 255, 0.65)';
const BLUR_INTENSITY = Platform.OS === 'android' ? 48 : 52;
const PILL_BORDER_RADIUS = 999;
const TAB_ROW_PADDING = 4;
const INDICATOR_INSET_X = 4;

// Reanimated 4 duration-based Apple springs (`duration` + `dampingRatio` only).
const DROPLET_SLIDE_SPRING = {
  duration: 480,
  dampingRatio: 0.78,
} as const;

const DROPLET_DRAG_RELEASE_SPRING = {
  duration: 440,
  dampingRatio: 0.80,
} as const;

const DROPLET_DEFORM_SETTLE_SPRING = {
  duration: 520,
  dampingRatio: 0.76,
} as const;

const LIFT_INFLATE_SPRING = {
  duration: 320,
  dampingRatio: 0.85,
} as const;

const LIFT_SETTLE_SPRING = {
  duration: 440,
  dampingRatio: 0.78,
} as const;

const ICON_SPRING = {
  duration: 400,
  dampingRatio: 0.82,
} as const;

const DROPLET_STRETCH_EASE = Easing.out(Easing.quad);
const LIFT_TARGET_SCALE = 1.06;
const MAX_DRAG_STRETCH = 0.08;
const MAX_RELEASE_VELOCITY = 650;

const SUPPORTS_LIQUID_GLASS = (() => {
  if (Platform.OS !== 'ios') return false;
  try {
    return Boolean(isLiquidGlassAvailable() && isGlassEffectAPIAvailable());
  } catch {
    return false;
  }
})();

export type BlurTargetRef = RefObject<ComponentRef<typeof View> | null>;

export type FloatingTabBarProps = BottomTabBarProps & {
  blurTarget?: BlurTargetRef;
  badges?: Partial<Record<string, number | string>>;
};

type VisibleRoute = BottomTabBarProps['state']['routes'][number];

function getVisibleRoutes(routes: VisibleRoute[]): VisibleRoute[] {
  return routes.filter((route) => VISIBLE_TAB_NAMES.has(route.name));
}

function formatTabBadge(raw: number | string | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const count = Math.floor(raw);
    return count > 99 ? '99+' : String(count);
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function resolveRouteBadge(
  route: VisibleRoute,
  descriptors: BottomTabBarProps['descriptors'],
  badges?: Partial<Record<string, number | string>>,
): string | null {
  const raw = badges?.[route.name] ?? descriptors[route.key]?.options?.tabBarBadge;
  return formatTabBadge(raw);
}

const BookTabIcon = memo(function BookTabIcon({ isFocused }: { isFocused: boolean }) {
  const color = isFocused ? Palette.accent : INACTIVE_ICON_COLOR;
  const strokeWidth = isFocused ? 1.9 : 1.65;

  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path
        d="M7 5.25h10A2.25 2.25 0 0 1 19.25 7.5v9.25A2.25 2.25 0 0 1 17 19H7a2.25 2.25 0 0 1-2.25-2.25V7.5A2.25 2.25 0 0 1 7 5.25Z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <Line x1="4.75" y1="9" x2="19.25" y2="9" stroke={color} strokeWidth={strokeWidth} />
      <Line
        x1="8.5"
        y1="3.75"
        x2="8.5"
        y2="6.5"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <Line
        x1="15.5"
        y1="3.75"
        x2="15.5"
        y2="6.5"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <Path
        d="M12 11.5v5M9.5 14h5"
        stroke={color}
        strokeWidth={isFocused ? 2.1 : 1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
});

const AiScanTabIcon = memo(function AiScanTabIcon({ isFocused }: { isFocused: boolean }) {
  const color = isFocused ? Palette.accent : INACTIVE_ICON_COLOR;
  const strokeWidth = isFocused ? 2 : 1.7;

  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path
        d="M8.25 4.25H6.5A2.25 2.25 0 0 0 4.25 6.5v1.75M15.75 4.25h1.75a2.25 2.25 0 0 1 2.25 2.25v1.75M19.75 15.75v1.75a2.25 2.25 0 0 1-2.25 2.25h-1.75M8.25 19.75H6.5a2.25 2.25 0 0 1-2.25-2.25v-1.75"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M7.5 12h2.75M13.75 12h2.75"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <Circle
        cx="12"
        cy="12"
        r="1.45"
        fill={isFocused ? Palette.accent : 'none'}
        stroke={color}
        strokeWidth={isFocused ? 1.5 : 1.35}
      />
    </Svg>
  );
});

const TabIcon = memo(function TabIcon({
  routeName,
  isFocused,
}: {
  routeName: string;
  isFocused: boolean;
}) {
  if (routeName === 'book') return <BookTabIcon isFocused={isFocused} />;
  if (routeName === 'scan') return <AiScanTabIcon isFocused={isFocused} />;

  const iconName = TAB_ICONS[routeName] || 'ellipse';
  const inactiveIconName = iconName.endsWith('-outline')
    ? iconName
    : (`${iconName}-outline` as keyof typeof Ionicons.glyphMap);

  return (
    <Ionicons
      name={isFocused ? iconName : inactiveIconName}
      size={20}
      color={isFocused ? Palette.accent : INACTIVE_ICON_COLOR}
    />
  );
});

type FloatingTabBarItemProps = {
  routeKey: string;
  routeName: string;
  label: string;
  tabIndex: number;
  isFocused: boolean;
  badgeText: string | null;
  onTabPress: (routeKey: string, tabIndex: number, isFocused: boolean) => void;
};

const FloatingTabBarItem = memo(function FloatingTabBarItem({
  routeKey,
  routeName,
  label,
  tabIndex,
  isFocused,
  badgeText,
  onTabPress,
}: FloatingTabBarItemProps) {
  const iconScale = useSharedValue(1);
  const pressScale = useSharedValue(1);
  const reducedMotion = useReducedMotion();
  const wasFocusedRef = useRef(isFocused);

  useEffect(() => {
    const wasFocused = wasFocusedRef.current;
    wasFocusedRef.current = isFocused;
    if (!wasFocused && isFocused && !reducedMotion) {
      iconScale.set(
        withSequence(
          withTiming(1.08, { duration: 110, easing: DROPLET_STRETCH_EASE }),
          withSpring(1, ICON_SPRING),
        ),
      );
    }
  }, [iconScale, isFocused, reducedMotion]);

  const iconAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: iconScale.value * pressScale.value }],
  }));

  const handlePress = useCallback(() => {
    onTabPress(routeKey, tabIndex, isFocused);
  }, [isFocused, onTabPress, routeKey, tabIndex]);

  const handlePressIn = useCallback(() => {
    if (reducedMotion) return;
    pressScale.set(withSpring(0.94, ICON_SPRING));
  }, [pressScale, reducedMotion]);

  const handlePressOut = useCallback(() => {
    if (reducedMotion) return;
    pressScale.set(withSpring(1, ICON_SPRING));
  }, [pressScale, reducedMotion]);

  return (
    <Pressable
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={styles.tabButton}
      accessibilityRole="tab"
      accessibilityState={{ selected: isFocused }}
      accessibilityLabel={label}
      accessibilityValue={badgeText ? { text: `${badgeText} notifications` } : undefined}
    >
      <View style={styles.tabButtonInner}>
        <Animated.View style={[styles.iconSlot, iconAnimStyle]}>
          <TabIcon routeName={routeName} isFocused={isFocused} />
          {badgeText ? (
            <View style={styles.badge} pointerEvents="none">
              <Text style={styles.badgeText} numberOfLines={1}>
                {badgeText}
              </Text>
            </View>
          ) : null}
        </Animated.View>
        <Text
          style={[
            styles.tabLabel,
            isFocused ? styles.tabLabelActive : styles.tabLabelInactive,
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
});

type FloatingTabBarContentProps = {
  visibleRoutes: VisibleRoute[];
  descriptors: BottomTabBarProps['descriptors'];
  emitter: BottomTabBarProps['emitter'];
  navigateToTab: BottomTabBarProps['navigateToTab'];
  activeIndex: number;
  bottomInset: number;
  blurTarget?: BlurTargetRef;
  badges?: Partial<Record<string, number | string>>;
};

function FloatingTabBarContent({
  visibleRoutes,
  descriptors,
  emitter,
  navigateToTab,
  activeIndex,
  bottomInset,
  blurTarget,
  badges,
}: FloatingTabBarContentProps) {
  const reducedMotion = useReducedMotion();
  const initialIndex = Math.max(0, activeIndex);
  const tabCount = Math.max(visibleRoutes.length, 1);

  const slotWidth = useSharedValue(0);
  const indicatorX = useSharedValue(0);
  const hasInitialized = useSharedValue(false);
  const optimisticIndex = useSharedValue(initialIndex);
  const isScrubbing = useSharedValue(false);
  const lastScrubIndex = useSharedValue(initialIndex);

  const dropletScaleX = useSharedValue(1);
  const dropletScaleY = useSharedValue(1);
  const liftScale = useSharedValue(1);
  const dragStretch = useSharedValue(0);

  const tabCountShared = useSharedValue(tabCount);
  const reducedMotionShared = useSharedValue(Boolean(reducedMotion));

  useEffect(() => {
    tabCountShared.set(tabCount);
  }, [tabCount, tabCountShared]);

  useEffect(() => {
    reducedMotionShared.set(Boolean(reducedMotion));
  }, [reducedMotion, reducedMotionShared]);

  const animateIndicatorToIndex = useCallback(
    (targetIndex: number, fromIndex: number) => {
      const clampedTarget = Math.max(0, Math.min(tabCount - 1, targetIndex));
      optimisticIndex.set(clampedTarget);
      lastScrubIndex.set(clampedTarget);

      const slot = slotWidth.get();
      if (!hasInitialized.get() || slot <= 0) return;

      const targetX = clampedTarget * slot;
      if (reducedMotion) {
        indicatorX.set(withTiming(targetX, { duration: 1 }));
        dropletScaleX.set(1);
        dropletScaleY.set(1);
        return;
      }

      indicatorX.set(withSpring(targetX, DROPLET_SLIDE_SPRING));

      const distanceTabs = Math.abs(clampedTarget - fromIndex);
      if (distanceTabs > 0) {
        const peakScaleX = Math.min(1.12, 1.067 + distanceTabs * 0.0133);
        const dipScaleY = Math.max(0.95, 0.974 - distanceTabs * 0.006);

        dropletScaleX.set(
          withSequence(
            withTiming(peakScaleX, { duration: 120, easing: DROPLET_STRETCH_EASE }),
            withSpring(1, DROPLET_DEFORM_SETTLE_SPRING),
          ),
        );
        dropletScaleY.set(
          withSequence(
            withTiming(dipScaleY, { duration: 120, easing: DROPLET_STRETCH_EASE }),
            withSpring(1, DROPLET_DEFORM_SETTLE_SPRING),
          ),
        );
      }
    },
    [
      dropletScaleX,
      dropletScaleY,
      hasInitialized,
      indicatorX,
      lastScrubIndex,
      optimisticIndex,
      reducedMotion,
      slotWidth,
      tabCount,
    ],
  );

  const handleRowLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const innerWidth = event.nativeEvent.layout.width - TAB_ROW_PADDING * 2;
      if (innerWidth <= 0) return;
      const nextSlot = innerWidth / tabCount;
      slotWidth.set(nextSlot);
      indicatorX.set(Math.max(0, optimisticIndex.get()) * nextSlot);
      hasInitialized.set(true);
    },
    [hasInitialized, indicatorX, optimisticIndex, slotWidth, tabCount],
  );

  useEffect(() => {
    if (activeIndex < 0 || isScrubbing.get()) return;
    if (optimisticIndex.get() !== activeIndex) {
      animateIndicatorToIndex(activeIndex, optimisticIndex.get());
    }
  }, [activeIndex, animateIndicatorToIndex, isScrubbing, optimisticIndex]);

  const triggerHapticTick = useCallback(() => {
    Haptics.primaryPress();
  }, []);

  const commitScrubSelection = useCallback(
    (targetIndex: number) => {
      const targetRoute = visibleRoutes[targetIndex];
      if (!targetRoute) return;
      const event = emitter.emit({
        type: 'tabPress',
        target: targetRoute.key,
        canPreventDefault: true,
      });
      if (event.defaultPrevented) {
        animateIndicatorToIndex(activeIndex, targetIndex);
        return;
      }
      if (targetIndex !== activeIndex) {
        navigateToTab(targetRoute.key);
      }
    },
    [activeIndex, animateIndicatorToIndex, emitter, navigateToTab, visibleRoutes],
  );

  const panGesture = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-28, 28],
    onActivate: (event) => {
      'worklet';
      const slot = slotWidth.get();
      const count = tabCountShared.get();
      if (slot <= 0 || count <= 0) return;

      isScrubbing.set(true);
      if (!reducedMotionShared.get()) {
        liftScale.set(withSpring(LIFT_TARGET_SCALE, LIFT_INFLATE_SPRING));
      }

      const maxOffset = Math.max(0, (count - 1) * slot);
      const clampedX = Math.max(0, Math.min(maxOffset, event.x - TAB_ROW_PADDING - slot * 0.5));
      indicatorX.set(clampedX);

      const hoveredIdx = Math.max(0, Math.min(count - 1, Math.round(clampedX / slot)));
      if (hoveredIdx !== lastScrubIndex.get()) {
        lastScrubIndex.set(hoveredIdx);
        scheduleOnRN(triggerHapticTick);
      }
    },
    onUpdate: (event) => {
      'worklet';
      const slot = slotWidth.get();
      const count = tabCountShared.get();
      if (slot <= 0 || count <= 0) return;

      const maxOffset = Math.max(0, (count - 1) * slot);
      const clampedX = Math.max(0, Math.min(maxOffset, event.x - TAB_ROW_PADDING - slot * 0.5));
      indicatorX.set(clampedX);

      if (!reducedMotionShared.get()) {
        const rawStretch = Math.min(MAX_DRAG_STRETCH, Math.abs(event.velocityX) / 9000);
        dragStretch.set(dragStretch.get() * 0.72 + rawStretch * 0.28);
      }

      const hoveredIdx = Math.max(0, Math.min(count - 1, Math.round(clampedX / slot)));
      if (hoveredIdx !== lastScrubIndex.get()) {
        lastScrubIndex.set(hoveredIdx);
        scheduleOnRN(triggerHapticTick);
      }
    },
    onDeactivate: (event) => {
      'worklet';
      const slot = slotWidth.get();
      const count = tabCountShared.get();
      if (slot <= 0 || count <= 0) {
        isScrubbing.set(false);
        liftScale.set(withSpring(1, LIFT_SETTLE_SPRING));
        dragStretch.set(withSpring(0, DROPLET_DEFORM_SETTLE_SPRING));
        return;
      }

      const targetIdx = Math.max(0, Math.min(count - 1, Math.round(indicatorX.get() / slot)));
      const rawVelocity = event?.velocityX ?? 0;
      const clampedVelocity = Math.max(
        -MAX_RELEASE_VELOCITY,
        Math.min(MAX_RELEASE_VELOCITY, rawVelocity),
      );
      isScrubbing.set(false);
      optimisticIndex.set(targetIdx);
      lastScrubIndex.set(targetIdx);

      if (reducedMotionShared.get()) {
        liftScale.set(withTiming(1, { duration: 1 }));
        dragStretch.set(0);
        indicatorX.set(withTiming(targetIdx * slot, { duration: 1 }));
      } else {
        liftScale.set(withSpring(1, LIFT_SETTLE_SPRING));
        dragStretch.set(withSpring(0, DROPLET_DEFORM_SETTLE_SPRING));
        indicatorX.set(
          withSpring(targetIdx * slot, {
            ...DROPLET_DRAG_RELEASE_SPRING,
            velocity: clampedVelocity,
          }),
        );
      }

      scheduleOnRN(commitScrubSelection, targetIdx);
    },
    onFinalize: () => {
      'worklet';
      if (!isScrubbing.get()) return;
      isScrubbing.set(false);
      const slot = slotWidth.get();
      if (reducedMotionShared.get()) {
        liftScale.set(withTiming(1, { duration: 1 }));
        dragStretch.set(0);
        if (slot > 0) {
          indicatorX.set(withTiming(optimisticIndex.get() * slot, { duration: 1 }));
        }
      } else {
        liftScale.set(withSpring(1, LIFT_SETTLE_SPRING));
        dragStretch.set(withSpring(0, DROPLET_DEFORM_SETTLE_SPRING));
        if (slot > 0) {
          indicatorX.set(withSpring(optimisticIndex.get() * slot, DROPLET_DRAG_RELEASE_SPRING));
        }
      }
    },
  });

  const holdGesture = useLongPressGesture({
    minDuration: 140,
    maxDistance: 14,
    onActivate: () => {
      'worklet';
      if (!reducedMotionShared.get()) {
        liftScale.set(withSpring(LIFT_TARGET_SCALE, LIFT_INFLATE_SPRING));
      }
      scheduleOnRN(triggerHapticTick);
    },
    onFinalize: () => {
      'worklet';
      if (isScrubbing.get()) return;
      liftScale.set(
        reducedMotionShared.get()
          ? withTiming(1, { duration: 1 })
          : withSpring(1, LIFT_SETTLE_SPRING),
      );
    },
  });

  const rowGesture = useSimultaneousGestures(panGesture, holdGesture);

  const indicatorStyle = useAnimatedStyle(() => {
    const w = slotWidth.value;
    const lift = liftScale.value;
    const stretch = dropletScaleX.value + dragStretch.value;
    const squash = Math.max(0.95, dropletScaleY.value - dragStretch.value * 0.35);

    return {
      opacity: w > 0 ? 1 : 0,
      width: Math.max(0, w - INDICATOR_INSET_X * 2),
      transform: [
        { translateX: indicatorX.value + INDICATOR_INSET_X },
        { scaleX: lift * stretch },
        { scaleY: lift * squash },
      ],
    };
  });

  const handleTabPress = useCallback(
    (routeKey: string, tabIndex: number, isFocused: boolean) => {
      Haptics.primaryPress();
      const event = emitter.emit({
        type: 'tabPress',
        target: routeKey,
        canPreventDefault: true,
      });
      if (!isFocused && !event.defaultPrevented) {
        animateIndicatorToIndex(tabIndex, optimisticIndex.get());
        navigateToTab(routeKey);
      }
    },
    [animateIndicatorToIndex, emitter, navigateToTab, optimisticIndex],
  );

  const tabItems = useMemo(
    () =>
      visibleRoutes.map((route, index) => ({
        routeKey: route.key,
        routeName: route.name,
        label: TAB_LABELS[route.name] || route.name,
        tabIndex: index,
        isFocused: index === activeIndex,
        badgeText: resolveRouteBadge(route, descriptors, badges),
      })),
    [activeIndex, badges, descriptors, visibleRoutes],
  );

  const rowContent = (
    <GestureDetector gesture={rowGesture}>
      <View testID="floating-tab-row" style={styles.tabRow} onLayout={handleRowLayout}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.activeIndicatorPill,
            SUPPORTS_LIQUID_GLASS
              ? styles.activeIndicatorLiquidGlass
              : styles.activeIndicatorFrosted,
            indicatorStyle,
          ]}
        >
          <LinearGradient
            pointerEvents="none"
            colors={[
              'rgba(255, 224, 185, 0.22)',
              'rgba(255, 132, 58, 0.13)',
              'rgba(255, 107, 53, 0.05)',
            ]}
            locations={[0, 0.45, 1]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            pointerEvents="none"
            colors={[
              'rgba(255, 240, 220, 0)',
              'rgba(255, 242, 224, 0.55)',
              'rgba(255, 240, 220, 0)',
            ]}
            start={{ x: 0.08, y: 0.5 }}
            end={{ x: 0.92, y: 0.5 }}
            style={styles.dropletTopMeniscus}
          />
          <LinearGradient
            pointerEvents="none"
            colors={[
              'rgba(255, 145, 72, 0)',
              'rgba(255, 158, 86, 0.26)',
              'rgba(255, 145, 72, 0)',
            ]}
            start={{ x: 0.12, y: 0.5 }}
            end={{ x: 0.88, y: 0.5 }}
            style={styles.dropletBottomCaustic}
          />
          <View pointerEvents="none" style={styles.dropletRimBorder} />
        </Animated.View>
        {tabItems.map((item) => (
          <FloatingTabBarItem
            key={item.routeKey}
            routeKey={item.routeKey}
            routeName={item.routeName}
            label={item.label}
            tabIndex={item.tabIndex}
            isFocused={item.isFocused}
            badgeText={item.badgeText}
            onTabPress={handleTabPress}
          />
        ))}
      </View>
    </GestureDetector>
  );

  return (
    <GestureHandlerRootView
      pointerEvents="box-none"
      style={[
        styles.floatingWrapper,
        { bottom: getFloatingTabBarBottomOffset(bottomInset) },
      ]}
    >
      <View style={styles.pillShadow}>
        {SUPPORTS_LIQUID_GLASS ? (
          <GlassView
            glassEffectStyle="regular"
            colorScheme="dark"
            tintColor="rgba(12, 12, 16, 0.34)"
            isInteractive
            style={styles.pillGlassSurface}
          >
            {rowContent}
          </GlassView>
        ) : (
          <View style={styles.pillClipSurface}>
            <BlurView
              intensity={BLUR_INTENSITY}
              tint="dark"
              blurMethod={
                Platform.OS === 'android' && blurTarget
                  ? 'dimezisBlurViewSdk31Plus'
                  : 'none'
              }
              blurReductionFactor={Platform.OS === 'android' ? 4 : undefined}
              blurTarget={Platform.OS === 'android' ? blurTarget : undefined}
              style={StyleSheet.absoluteFill}
            />
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                Platform.OS === 'android' ? styles.androidTintVeil : styles.iosFallbackTintVeil,
              ]}
            />
            <LinearGradient
              pointerEvents="none"
              colors={[
                'rgba(255, 214, 168, 0)',
                'rgba(255, 224, 185, 0.36)',
                'rgba(255, 214, 168, 0)',
              ]}
              start={{ x: 0.05, y: 0 }}
              end={{ x: 0.95, y: 0 }}
              style={styles.topSpecularHighlight}
            />
            <View pointerEvents="none" style={styles.outerSpecularRim} />
            {rowContent}
          </View>
        )}
      </View>
    </GestureHandlerRootView>
  );
}

function FloatingTabBarInner({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
  blurTarget,
  badges,
}: FloatingTabBarProps) {
  const safeInsets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, safeInsets.bottom);

  const visibleRoutes = useMemo(() => getVisibleRoutes(state.routes), [state.routes]);
  const activeRouteName = state.routes[state.index]?.name;
  const activeIndex = useMemo(
    () => visibleRoutes.findIndex((route) => route.name === activeRouteName),
    [activeRouteName, visibleRoutes],
  );

  if (activeRouteName === 'book' || visibleRoutes.length === 0) {
    return null;
  }

  return (
    <FloatingTabBarContent
      visibleRoutes={visibleRoutes}
      descriptors={descriptors}
      emitter={emitter}
      navigateToTab={navigateToTab}
      activeIndex={activeIndex}
      bottomInset={bottomInset}
      blurTarget={blurTarget}
      badges={badges}
    />
  );
}

function areTabBarPropsEqual(prev: FloatingTabBarProps, next: FloatingTabBarProps): boolean {
  if (
    prev.state.index !== next.state.index ||
    prev.insets.bottom !== next.insets.bottom ||
    prev.emitter !== next.emitter ||
    prev.navigateToTab !== next.navigateToTab ||
    prev.blurTarget !== next.blurTarget
  ) {
    return false;
  }

  const prevRoutes = getVisibleRoutes(prev.state.routes);
  const nextRoutes = getVisibleRoutes(next.state.routes);
  if (prevRoutes.length !== nextRoutes.length) return false;

  for (let i = 0; i < prevRoutes.length; i += 1) {
    const prevRoute = prevRoutes[i];
    const nextRoute = nextRoutes[i];
    if (prevRoute.key !== nextRoute.key || prevRoute.name !== nextRoute.name) {
      return false;
    }
    const prevBadge = resolveRouteBadge(prevRoute, prev.descriptors, prev.badges);
    const nextBadge = resolveRouteBadge(nextRoute, next.descriptors, next.badges);
    if (prevBadge !== nextBadge) return false;
  }

  return true;
}

export const FloatingTabBar = memo(FloatingTabBarInner, areTabBarPropsEqual);

// ── Android Sibling Portal Bridge ────────────────────────────────────────────
// Keeps Android's `BlurView` outside its `BlurTargetView` so Dimezis blurs the
// scrolling screen hierarchy without recursive draw overhead.

export type TabBarBridgeStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => BottomTabBarProps | null;
  publish: (snapshot: BottomTabBarProps | null) => void;
};

export function createTabBarBridgeStore(): TabBarBridgeStore {
  let current: BottomTabBarProps | null = null;
  const listeners = new Set<() => void>();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return current;
    },
    publish(snapshot) {
      if (current === snapshot) return;
      current = snapshot;
      listeners.forEach((listener) => listener());
    },
  };
}

export function TabBarBridge({
  store,
  tabBarProps,
}: {
  store: TabBarBridgeStore;
  tabBarProps: BottomTabBarProps;
}) {
  useLayoutEffect(() => {
    store.publish(tabBarProps);
  }, [store, tabBarProps]);

  useLayoutEffect(
    () => () => {
      store.publish(null);
    },
    [store],
  );

  return null;
}

export function FloatingTabBarPortal({
  store,
  blurTarget,
}: {
  store: TabBarBridgeStore;
  blurTarget?: BlurTargetRef;
}) {
  const tabBarProps = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  if (!tabBarProps) return null;
  return <FloatingTabBar {...tabBarProps} blurTarget={blurTarget} />;
}

const styles = StyleSheet.create({
  floatingWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: FloatingTabBarHorizontalInset,
    zIndex: 50,
  },
  pillShadow: {
    width: '100%',
    maxWidth: FloatingTabBarMaxWidth,
    height: FloatingTabBarHeight,
    borderRadius: PILL_BORDER_RADIUS,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.45,
        shadowRadius: 22,
      },
      android: {
        elevation: 12,
        shadowColor: '#000000',
        backgroundColor: 'rgba(6, 7, 10, 0.18)',
      },
      default: {},
    }),
  },
  pillGlassSurface: {
    flex: 1,
    borderRadius: PILL_BORDER_RADIUS,
    overflow: 'hidden',
  },
  pillClipSurface: {
    flex: 1,
    borderRadius: PILL_BORDER_RADIUS,
    overflow: 'hidden',
  },
  androidTintVeil: {
    backgroundColor: 'rgba(10, 11, 15, 0.64)',
  },
  iosFallbackTintVeil: {
    backgroundColor: 'rgba(10, 11, 15, 0.56)',
  },
  topSpecularHighlight: {
    position: 'absolute',
    top: 0,
    left: 22,
    right: 22,
    height: 1,
  },
  outerSpecularRim: {
    ...StyleSheet.absoluteFill,
    borderRadius: PILL_BORDER_RADIUS,
    borderWidth: 1,
    borderColor: 'rgba(255, 198, 145, 0.18)',
  },
  tabRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: TAB_ROW_PADDING,
  },
  activeIndicatorPill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: TAB_ROW_PADDING,
    borderRadius: PILL_BORDER_RADIUS,
    overflow: 'hidden',
  },
  activeIndicatorLiquidGlass: {
    backgroundColor: 'rgba(255, 138, 66, 0.10)',
  },
  activeIndicatorFrosted: {
    backgroundColor: 'rgba(255, 122, 48, 0.11)',
  },
  dropletTopMeniscus: {
    position: 'absolute',
    top: 0,
    left: 10,
    right: 10,
    height: 1,
  },
  dropletBottomCaustic: {
    position: 'absolute',
    bottom: 0,
    left: 12,
    right: 12,
    height: 1,
  },
  dropletRimBorder: {
    ...StyleSheet.absoluteFill,
    borderRadius: PILL_BORDER_RADIUS,
    borderWidth: 1,
    borderColor: 'rgba(255, 212, 168, 0.34)',
  },
  tabButton: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabButtonInner: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1.5,
  },
  iconSlot: {
    width: 24,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.12,
  },
  tabLabelActive: {
    color: Palette.accent,
    fontWeight: '700',
  },
  tabLabelInactive: {
    color: INACTIVE_ICON_COLOR,
    fontWeight: '500',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -9,
    minWidth: 15,
    height: 15,
    borderRadius: PILL_BORDER_RADIUS,
    paddingHorizontal: 3.5,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: 'rgba(10, 11, 15, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    lineHeight: 10,
    fontWeight: '800',
    includeFontPadding: false,
  },
});
