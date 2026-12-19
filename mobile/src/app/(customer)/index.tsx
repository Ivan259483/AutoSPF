/**
 * AutoSPF+ — Customer Home Dashboard
 * ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *  ARCHITECTURE
 *  ─────────────────────────────────────────────────
 *  Tokens          → D (design tokens)
 *  Atoms           → Pulse · Shim · Tap
 *  Molecules       → GBCard · Specular · Rail · SectionEye
 *  Sections        → HeaderSection · HeroSection · TrustSection
 *                    QuickSection · ServicesSection · PromoSection
 *                    HistorySection
 *  Screen          → HomeScreen (orchestrator)
 *  Styles          → $ (shared StyleSheet)
 *
 *  ANIMATIONS (Reanimated v3)
 *  ─────────────────────────────────────────────────
 *  Motion is intentionally limited to short entrance/press feedback and the
 *  live-status pulse. The header and canvas do not continuously animate.
 *
 *  HOMEPAGE CONTENT (what belongs here for a car service app)
 *  ─────────────────────────────────────────────────
 *  1. Greeting + profile         (personalisation, trust)
 *  2. Context-aware booking hero (book / appointment / service / payment)
 *  3. Compact trust strip
 *  4. Contextual utility actions
 *  5. Services gallery
 *  6. Current offer
 *  7. Recent service history
 * ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 */

import React, { useCallback, useEffect, useMemo } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet,
  Dimensions, Platform, RefreshControl, useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  FadeIn, FadeInDown, FadeInUp, FadeInRight, SlideInRight,
  useSharedValue, useAnimatedStyle,
  useReducedMotion, cancelAnimation,
  withRepeat, withTiming, withSequence,
  Easing, interpolate,
} from 'react-native-reanimated';
import SkeletonPulse from '@/components/ui/SkeletonPulse';
import MotionPressable from '@/components/ui/MotionPressable';
import { useAuth } from '@/context/AuthContext';
import { invalidateCache } from '@/services/api/client';
import {
  getServicePriceForVehicle,
  getServiceStartingPrice,
  getServiceVehiclePriceKey,
  serviceService,
} from '@/services/api/serviceService';
import { vehicleService } from '@/services/api/vehicleService';
import type { BookingRecord, ServiceOption, Vehicle } from '@/services/api/types';
import { pickCustomerCurrentBooking } from '@/utils/customerBookingLifecycle';
import {
  bookingIsReadyForPickup,
  bookingShowsCustomerLiveTracker,
  bookingTrackingIsCompleted,
  customerTrackingCompletionTime,
} from '@/utils/customer-live-tracker-pick';
import {
  resolveCustomerHomeRailStep,
  CUSTOMER_HOME_RAIL_LABELS,
} from '@/utils/customer-home-rail-step';
import { useNotifications } from '@/context/NotificationsContext';
import { getFloatingTabBarClearance } from '@/constants/theme';
import { useCustomerBookings } from '@/hooks/useCustomerBookings';
import { useCustomerCompletionSummary } from '@/hooks/useCustomerCompletionSummary';
import { resolveCustomerPaymentState } from '@/utils/customer-payment-state';
import { getPublishedServicePricePair } from '@/utils/service-offer-pricing';
import { getCustomerTrackerTeam } from '@/utils/customer-tracker-details';
import { resolveCustomerTrackerStage } from '@/utils/customer-tracker-stage';
import { Haptics } from '@/utils/haptics';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// VIEWPORT
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const { width: W } = Dimensions.get('window');
const IOS = Platform.OS === 'ios';
const SERVICE_CARD_WIDTH = (W - 54) / 2;
const USE_STACKED_SERVICE_FOOTER = SERVICE_CARD_WIDTH < 200;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const scaleForPhoneWidth = (width: number, min: number, max: number) => {
  const progress = clamp((width - 320) / 110, 0, 1);
  return min + (max - min) * progress;
};

const phoneMetric = (width: number, min: number, max: number) =>
  Math.round(scaleForPhoneWidth(width, min, max) * 10) / 10;

function getHomeHeroMetrics(width: number) {
  return {
    cardHeight:phoneMetric(width, 270, 304),
    cardRadius:phoneMetric(width, 20, 24),
    horizontalPadding:phoneMetric(width, 20, 24),
    topPadding:phoneMetric(width, 16, 18),
    bottomPadding:phoneMetric(width, 15, 17),
    headlineSize:phoneMetric(width, 30, 38),
    headlineLineHeight:phoneMetric(width, 36, 42),
    headlineTopGap:15,
    headlineCategoryGap:phoneMetric(width, 8, 10),
    serviceSize:phoneMetric(width, 9.5, 12.5),
    serviceGap:phoneMetric(width, 4.5, 7),
    ctaTopGap:phoneMetric(width, 14, 16),
    ctaHeight:phoneMetric(width, 46, 50),
    ctaFontSize:phoneMetric(width, 15.5, 17),
    metaTopGap:phoneMetric(width, 14, 16),
    metaHeight:phoneMetric(width, 22, 26),
    metaFontSize:phoneMetric(width, 10, 11.5),
    metaIconSize:phoneMetric(width, 12, 14),
    brandSize:phoneMetric(width, 8.5, 10),
    brandTagGap:phoneMetric(width, 4, 6),
    taglineSize:phoneMetric(width, 8, 9.5),
    taglineTracking:phoneMetric(width, 0.6, 0.85),
    metaRowGap:phoneMetric(width, 3, 5),
    metaChipGap:phoneMetric(width, 3, 4),
    upperCircleSize:phoneMetric(width, 210, 250),
    lowerCircleSize:phoneMetric(width, 160, 195),
  };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// DESIGN TOKENS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const D = {
  // Canvas — obsidian with warmth
  bg:  '#050505',
  s1:  '#0C0C0D',

  // PRIMARY BRAND — amber/orange
  A:   '#FF7C1E',
  AL:  '#FFA855',
  AD:  '#C55000',
  Af:  'rgba(255,124,30,0.11)',
  Ab:  'rgba(255,124,30,0.18)',
  Ag2: 'rgba(255,124,30,0.05)',

  // Warm copper support tone — never used as a separate accent family
  Go:     '#D65A1A',
  Gof:    'rgba(214,90,26,0.10)',
  Gob:    'rgba(214,90,26,0.20)',

  // SEMANTIC
  G: '#2DDBA6', Gf: 'rgba(45,219,166,0.11)', Gb: 'rgba(45,219,166,0.22)',

  // WHITE ALPHA RAMP
  w100: '#FBF8F4',
  w92:  'rgba(255,255,255,0.92)',
  w75:  'rgba(255,255,255,0.75)',
  w55:  'rgba(255,255,255,0.55)',
  w38:  'rgba(255,255,255,0.38)',
  w24:  'rgba(255,255,255,0.24)',
  w16:  'rgba(255,255,255,0.16)',
  w10:  'rgba(255,255,255,0.10)',
  w07:  'rgba(255,255,255,0.07)',
  w04:  'rgba(255,255,255,0.04)',
} as const;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// GRADIENT BORDER PRESETS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const GB = {
  amber:   [D.Ab, 'rgba(255,124,30,0.06)', D.Ab]    as const,
  neutral: [D.w16, D.w04, D.w10]                   as const,
};

const SPACE = {
  xs:4, sm:8, md:12, lg:16, xl:20, xxl:24, section:32, page:20,
} as const;

const RADIUS = {
  control:14, icon:16, card:22, hero:28,
} as const;

const TYPE = {
  sectionTracking:1.65,
  bodyColor:D.w55,
  supportingColor:D.w55,
} as const;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// STATIC DATA
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const STEPS = CUSTOMER_HOME_RAIL_LABELS;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const TRUST = [
  { icon:'shield-checkmark-outline' as const, label:'DTI Registered' },
  { icon:'ribbon-outline'           as const, label:'Licensed' },
  { icon:'checkmark-circle-outline' as const, label:'Insured' },
];

const greet = (date = new Date()) => {
  let h = date.getHours();

  try {
    const hourPart = new Intl.DateTimeFormat('en-PH', {
      timeZone:'Asia/Manila',
      hour:'numeric',
      hourCycle:'h23',
    }).formatToParts(date).find((part) => part.type === 'hour');
    const philippineHour = Number(hourPart?.value);
    if (Number.isFinite(philippineHour)) h = philippineHour;
  } catch {
    // Fall back to the device-local hour if the runtime lacks time-zone data.
  }

  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
};

const getFirstName = (fullName?: string | null) => {
  const firstName = fullName?.trim().split(/\s+/)[0];
  if (!firstName) return 'Customer';
  return firstName.charAt(0).toLocaleUpperCase('en-PH') + firstName.slice(1);
};

function getTrackingContext(job: BookingRecord, step: number): {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
} {
  const team = getCustomerTrackerTeam(job, resolveCustomerTrackerStage(job).stage);
  if (team !== 'Assignment pending') {
    return { icon:'person-outline', text:`Team · ${team}` };
  }

  const updatedValue =
    job.serviceTrackingUpdatedAt ||
    job.customerStatusUpdatedAt ||
    job.updatedAt;
  const updatedAt = updatedValue ? new Date(updatedValue).getTime() : Number.NaN;

  if (Number.isFinite(updatedAt)) {
    const elapsedMinutes = Math.max(0, Math.floor((Date.now() - updatedAt) / 60_000));
    if (elapsedMinutes < 1) return { icon:'time-outline', text:'Updated just now' };
    if (elapsedMinutes < 60) {
      return {
        icon:'time-outline',
        text:`Last updated ${elapsedMinutes} ${elapsedMinutes === 1 ? 'minute' : 'minutes'} ago`,
      };
    }
    const elapsedHours = Math.floor(elapsedMinutes / 60);
    if (elapsedHours < 24) {
      return {
        icon:'time-outline',
        text:`Last updated ${elapsedHours} ${elapsedHours === 1 ? 'hour' : 'hours'} ago`,
      };
    }
  }

  const stageContext = [
    'Service booking confirmed',
    'Vehicle arrived at the shop',
    'Service work is in progress',
    'Quality inspection underway',
    'Vehicle ready for pickup',
  ] as const;

  return {
    icon:step === 1 ? 'location-outline' : 'information-circle-outline',
    text:stageContext[step] ?? 'Service status updated',
  };
}

const sh = (c: string, o = 0.25, r = 14, y = 6) =>
  IOS ? { shadowColor:c, shadowOpacity:o, shadowRadius:r, shadowOffset:{width:0,height:y} }
      : { elevation: Math.round(r / 3) } as any;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ATOM: Gradient Border Card
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function GBCard({
  colors = GB.neutral, radius = 26, bg = D.s1, style, inner, children,
}: {
  colors?: readonly [string,string,string];
  radius?: number; bg?: string; style?: any; inner?: any;
  children: React.ReactNode;
}) {
  return (
    <LinearGradient
      colors={colors as any}
      start={{x:0,y:0}} end={{x:1,y:1}}
      style={[{borderRadius:radius, padding:1.2}, style]}
    >
      <View style={[{borderRadius:radius-1.2, backgroundColor:bg, overflow:'hidden', flex:1}, inner]}>
        {children}
      </View>
    </LinearGradient>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ATOM: Specular highlight overlay (diagonal glass shine)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function Spec({ op = 0.06 }: { op?: number }) {
  return (
    <LinearGradient
      colors={[`rgba(255,255,255,${op+0.05})`,`rgba(255,255,255,${op})`, 'transparent']}
      start={{x:0,y:0}} end={{x:1,y:0.6}}
      style={{position:'absolute',top:0,left:0,right:0,height:'60%'}}
      pointerEvents="none"
    />
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ATOM: Pulse dot — live tracking indicator
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function Pulse({ color = D.A, size = 7 }: { color?: string; size?: number }) {
  const reducedMotion = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) {
      p.value = 0;
      return;
    }
    p.value = withRepeat(withSequence(
      withTiming(1, { duration: 1100, easing: Easing.out(Easing.cubic) }),
      withTiming(0, { duration: 1500, easing: Easing.in(Easing.cubic) }),
    ), -1, false);
    return () => cancelAnimation(p);
  }, [p, reducedMotion]);
  const ring = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(p.value, [0,1], [1,2.4]) }],
    opacity:   interpolate(p.value, [0,0.25,1], [0.5,0.10,0]),
  }));
  return (
    <View style={{ width:size+4, height:size+4, alignItems:'center', justifyContent:'center' }}>
      <Animated.View style={[{position:'absolute',width:size,height:size,borderRadius:size/2,backgroundColor:color}, ring]} />
      <View style={{ width:size, height:size, borderRadius:size/2, backgroundColor:color,
        ...sh(color, 0.8, 6, 0) }} />
    </View>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ATOM: Count-up number — spring entrance with bounce
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ATOM: Shimmer skeleton
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function Shim({ w, h, r = 14 }: { w: number; h: number; r?: number }) {
  return <SkeletonPulse style={{ width: w, height: h, borderRadius: r, backgroundColor: D.w07 }} />;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ATOM: Spring pressable
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function Tap({
  children, onPress, style, primary = false, targetScale = 0.98, accessibilityLabel,
}: {
  children: React.ReactNode; onPress?: () => void;
  style?: any; primary?: boolean; targetScale?: number;
  accessibilityLabel?: string;
}) {
  return (
    <MotionPressable
      onPress={() => {
        if (primary) Haptics.primaryPress();
        onPress?.();
      }}
      pressedScale={targetScale}
      style={[{ flex: 1 }, style]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {children}
    </MotionPressable>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MOLECULE: Section eyebrow (amber dash + small caps label)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function Eye({ label, cta, onCta }: { label: string; cta?: string; onCta?: () => void }) {
  return (
    <View style={$.eyeRow}>
      <View style={$.eyeL}>
        <View style={$.eyeDash} />
        <Text style={$.eyeLabel}>{label}</Text>
      </View>
      {cta && <Pressable onPress={onCta} hitSlop={12}><Text style={$.eyeCta}>{cta} →</Text></Pressable>}
    </View>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MOLECULE: shared customer progress rail
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function Rail({ step }: { step: number }) {
  const safeStep = Math.min(Math.max(step, 0), STEPS.length - 1);
  const complete = safeStep === STEPS.length - 1;
  const completedCount = complete ? STEPS.length : safeStep;
  const nextLabel = !complete ? STEPS[safeStep + 1] : 'Pickup';

  return (
    <View style={rl.wrap}>
      <View style={rl.head}>
        <View>
          <Text style={rl.eyebrow}>CURRENT STAGE</Text>
          <Text style={rl.current}>{STEPS[safeStep]}</Text>
        </View>
        <Text style={rl.count}>STEP {safeStep + 1} OF {STEPS.length}</Text>
      </View>
      <View style={rl.segments}>
        {STEPS.map((lbl, i) => {
          const done = complete || i < safeStep;
          const active = !complete && i === safeStep;
          return (
            <Animated.View
              key={lbl}
              entering={FadeInDown.delay(420 + i * 35).duration(180)}
              style={[rl.segment, done && rl.segmentDone, active && rl.segmentActive]}
            />
          );
        })}
      </View>
      <View style={rl.foot}>
        <View style={rl.completeLabel}>
          <Ionicons
            name={safeStep > 0 ? 'checkmark-circle' : 'ellipse-outline'}
            size={12}
            color={safeStep > 0 ? D.G : D.w24}
          />
          <Text style={rl.doneText}>{completedCount} completed</Text>
        </View>
        <Text style={rl.nextText}>{complete ? 'Ready for pickup' : `Next · ${nextLabel}`}</Text>
      </View>
    </View>
  );
}
const rl = StyleSheet.create({
  wrap:          { width:'100%', marginTop:22, marginBottom:20, padding:16, borderRadius:18, backgroundColor:'rgba(255,255,255,0.035)', borderWidth:1, borderColor:D.w07 },
  head:          { flexDirection:'row', alignItems:'flex-end', justifyContent:'space-between', gap:12 },
  eyebrow:       { color:D.w38, fontSize:8, fontWeight:'800', letterSpacing:1.8, marginBottom:4 },
  current:       { color:D.w92, fontSize:16, fontWeight:'800', letterSpacing:-0.2 },
  count:         { color:D.A, fontSize:9, fontWeight:'800', letterSpacing:1.1, marginBottom:2 },
  segments:      { flexDirection:'row', gap:5, marginVertical:14 },
  segment:       { flex:1, height:4, borderRadius:4, backgroundColor:D.w10 },
  segmentDone:   { backgroundColor:'rgba(45,219,166,0.58)' },
  segmentActive: { height:6, marginTop:-1, backgroundColor:D.A, ...sh(D.A,0.18,6,0) },
  foot:          { flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:10 },
  completeLabel: { flexDirection:'row', alignItems:'center', gap:5 },
  doneText:      { color:D.w55, fontSize:10, fontWeight:'600' },
  nextText:      { color:D.w38, fontSize:10, fontWeight:'600' },
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECTION: Header — parallax collapse, name, status pill
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function HeaderSection({
  profile, name, router, unreadCount,
}: any) {
  const { width } = useWindowDimensions();
  const controlSize = phoneMetric(width, 42, 46);
  const nameSize = phoneMetric(width, 28, 33.5);

  return (
    <Animated.View entering={FadeIn.duration(260)} style={$.hdr}>
      {/* Customer identity */}
      <View style={$.hdrIdentity}>
        <Tap
          onPress={() => router.push('/(customer)/settings')}
          style={[$.hdrControl, { width:controlSize, height:controlSize }]}
          targetScale={0.96}
          accessibilityLabel="Open profile"
        >
          <View style={[$.hdrCircleBase, $.avRing, { width:controlSize, height:controlSize }]}>
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(255,232,205,0)', 'rgba(255,232,205,0.34)', 'rgba(255,232,205,0)']}
              start={{ x:0.12, y:0.5 }}
              end={{ x:0.88, y:0.5 }}
              style={$.hdrTopRim}
            />
            <View style={$.avCore}>
              {profile?.avatar_url
                ? <Image source={profile.avatar_url} style={{width:'100%',height:'100%'}} contentFit="cover" />
                : <Text style={$.avChar}>{(profile?.full_name?.charAt(0)||'?').toUpperCase()}</Text>
              }
            </View>
          </View>
        </Tap>

        <View style={$.hdrCopy}>
          <Animated.Text entering={FadeIn.delay(60).duration(380)} style={$.greet}>
            {greet()},
          </Animated.Text>
          <Text
            style={[$.nameText, { fontSize:nameSize, lineHeight:nameSize + 4 }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}
          >
            {name}
          </Text>
        </View>
      </View>

      {/* Notifications */}
      <View style={$.hdrActions}>
        <Tap
          onPress={() => router.push('/(screens)/notifications')}
          style={[$.hdrControl, { width:controlSize, height:controlSize }]}
          targetScale={0.96}
          accessibilityLabel="Open notifications"
        >
          <View style={[$.hdrCircleWrap, { width:controlSize, height:controlSize }]}>
            <View style={[$.hdrCircleBase, $.bellBtn, { width:controlSize, height:controlSize }]}>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.28)', 'rgba(255,255,255,0)']}
                start={{ x:0.12, y:0.5 }}
                end={{ x:0.88, y:0.5 }}
                style={$.hdrTopRim}
              />
              <Ionicons name="notifications-outline" size={18} color="rgba(255,255,255,0.78)" />
            </View>
            {unreadCount > 0 && (
              <View style={$.notifBubble}>
                <Text style={$.notifTxt}>{unreadCount > 99 ? '99+' : String(unreadCount)}</Text>
              </View>
            )}
          </View>
        </Tap>
      </View>
    </Animated.View>
  );
}

type HomeHeroMode = 'book' | 'upcoming' | 'active' | 'payment' | 'ready' | 'completed';

function formatHomeCompletedAt(value: unknown): string {
  const date = new Date(String(value || ''));
  if (Number.isNaN(date.getTime())) return 'Service finished';
  return new Intl.DateTimeFormat('en-PH', { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' })
    .format(date);
}

function resolveHomeHeroMode(job: BookingRecord | null, step: number): HomeHeroMode {
  if (!job) return 'book';
  if (bookingTrackingIsCompleted(job)) return 'completed';
  const status = String(job.status || '').trim().toLowerCase().replace(/-/g, '_');
  const paymentPaid = String(job.paymentStatus || '').trim().toLowerCase() === 'paid';
  if (bookingIsReadyForPickup(job)) return 'ready';
  if (!paymentPaid && (status === 'ready_for_payment' || status === 'completed')) return 'payment';
  if (step >= 1) return 'active';
  return 'upcoming';
}

function formatBookingSchedule(job: BookingRecord): string {
  const rawDate = String(job.bookingDate || job.date || '').trim();
  const rawTime = String(job.bookingTime || job.time || '').trim();
  let dateLabel = rawDate || 'Date to be confirmed';

  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    const [year, month, day] = rawDate.split('-').map(Number);
    dateLabel = new Intl.DateTimeFormat('en-PH', { month:'short', day:'numeric' })
      .format(new Date(year, month - 1, day));
  } else if (rawDate) {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      dateLabel = new Intl.DateTimeFormat('en-PH', { month:'short', day:'numeric' }).format(parsed);
    }
  }

  let timeLabel = rawTime;
  const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})/);
  if (timeMatch) {
    const hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2]);
    const suffix = hour >= 12 ? 'PM' : 'AM';
    timeLabel = `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`;
  }
  return timeLabel ? `${dateLabel} · ${timeLabel}` : dateLabel;
}

function getOutstandingAmount(job: BookingRecord): number | null {
  const total = Number(job.totalPrice || job.totalAmount || 0);
  if (total <= 0) return null;
  const paid = Number(job.downPaymentAmount || 0) + Number(job.finalPaymentAmount || 0);
  return Math.max(0, total - paid);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECTION: Hero — booking, appointment, live service, or payment
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function HeroSection({ job, isLoading, step, router, onDone, isDismissing }: {
  job: BookingRecord | null;
  isLoading: boolean;
  step: number;
  router: ReturnType<typeof useRouter>;
  onDone: () => void;
  isDismissing: boolean;
}) {
  const { width } = useWindowDimensions();
  const hero = getHomeHeroMetrics(width);

  if (isLoading) return <Shim w={Math.max(0, width - SPACE.page * 2)} h={hero.cardHeight} r={hero.cardRadius} />;

  if (job) {
    const mode = resolveHomeHeroMode(job, step);
    const paymentState = resolveCustomerPaymentState(job);
    const context = getTrackingContext(job, step);
    const isUpcoming = mode === 'upcoming';
    const isPayment = mode === 'payment';
    const isReady = mode === 'ready';
    const isCompleted = mode === 'completed';
    const needsReservationReceipt = paymentState.reservation === 'required';
    const reservationUnderReview = paymentState.reservation === 'verifying';
    const reservationActionRequired = paymentState.reservation === 'action_required';
    const hasVehiclePlate = Boolean(String(job.vehiclePlate || '').trim());
    const statusAccent = isCompleted
      ? '#22C55E'
      : reservationActionRequired
      ? '#EF4444'
      : reservationUnderReview
        ? '#F59E0B'
        : isUpcoming && paymentState.reservation === 'paid'
          ? '#22C55E'
          : D.A;
    const statusIcon = isCompleted
      ? 'checkmark-circle-outline'
      : reservationActionRequired
      ? 'alert-circle-outline'
      : reservationUnderReview
        ? 'time-outline'
        : needsReservationReceipt
          ? 'wallet-outline'
          : isPayment
            ? 'card-outline'
            : isReady
              ? 'car-sport-outline'
              : 'calendar-outline';
    const actionLabel = isCompleted
      ? job.customerReceiptInvoiceId ? 'View Receipt' : 'View Payments'
      : isPayment
      ? 'View Payment'
      : reservationActionRequired
        ? 'Upload New Receipt'
        : needsReservationReceipt
        ? 'Upload GCash Receipt'
        : isUpcoming
          ? 'View Booking'
          : isReady
            ? 'View Pickup'
            : 'Track My Car';
    const actionRoute = isCompleted
      ? { pathname:'/(screens)/payments' as const, params:{ orderId:job.id, open:'service-receipt', invoiceId:job.customerReceiptInvoiceId ?? undefined } }
      : isPayment ? { pathname:'/(screens)/payments' as const, params:{ orderId:job.id } }
      : isUpcoming && !needsReservationReceipt && !reservationActionRequired
        ? { pathname:'/(screens)/booking-details' as const, params:{ id:job.id } }
      : '/(customer)/track';
    const outstandingAmount = getOutstandingAmount(job);
    const eyebrow = isCompleted
      ? 'SERVICE COMPLETE'
      : reservationActionRequired
      ? 'PAYMENT ACTION REQUIRED'
      : reservationUnderReview
        ? 'PAYMENT UNDER REVIEW'
        : needsReservationReceipt
          ? 'RESERVATION PAYMENT REQUIRED'
          : isPayment
      ? 'PAYMENT PENDING'
      : isReady
        ? 'READY FOR PICKUP'
        : isUpcoming
          ? 'APPOINTMENT CONFIRMED'
          : 'IN PROGRESS';
    const headline = isCompleted
      ? 'Service completed'
      : reservationActionRequired
      ? 'Your payment needs attention'
      : reservationUnderReview
        ? 'We’re verifying your reservation payment'
        : needsReservationReceipt
          ? 'Submit your reservation receipt'
          : isPayment
      ? 'Service completed'
      : isReady
        ? 'Your vehicle is ready for pickup'
        : isUpcoming
          ? 'Your appointment is confirmed'
          : 'Your vehicle is being serviced';

    return (
      <Animated.View entering={FadeIn.duration(240)}>
        <GBCard
          colors={['rgba(238,103,42,0.34)','rgba(130,50,22,0.12)','rgba(238,103,42,0.18)']}
          radius={26}
          bg="#120D0B"
          style={sh('#5B2110', 0.18, 18, 6)}
        >
          <LinearGradient
            colors={['rgba(160,55,20,0.34)','rgba(83,31,17,0.17)','transparent']}
            start={{x:0,y:0}} end={{x:1.2,y:1.2}}
            style={StyleSheet.absoluteFill}
          />
          <Spec op={0.04} />
          <View style={$.trGlow} />

          <Tap onPress={() => router.push(actionRoute as any)} accessibilityLabel={actionLabel}>
            <View style={[$.trBody, reservationUnderReview && $.trBodyCompact]}>
              <View style={[$.trRow1, reservationUnderReview && $.trRow1Compact]}>
                <View style={$.livePill}>
                  {mode === 'active' ? <Pulse color={D.A} size={6} /> : (
                    <Ionicons name={statusIcon} size={12} color={statusAccent} />
                  )}
                  <Text style={[$.liveTxt, { color: statusAccent }]} numberOfLines={1} adjustsFontSizeToFit>{eyebrow}</Text>
                </View>
              </View>

              <Animated.Text
                entering={FadeInDown.delay(180).duration(200)}
                style={[$.trHeadline, reservationUnderReview && $.trHeadlineCompact]}
                numberOfLines={2}
              >
                {headline}
              </Animated.Text>
              <Text style={[$.trVeh, reservationUnderReview && $.trVehCompact]} numberOfLines={1} adjustsFontSizeToFit>
                {[job.vehicleMake, job.vehicleModel].filter(Boolean).join(' ') || 'Your vehicle'}
              </Text>
              <View style={$.trMetaRow}>
                <View style={$.trSvcRow}>
                  <Ionicons name="sparkles-outline" size={13} color={D.A} />
                  <Text style={$.trSvc} numberOfLines={1}>{job.serviceName}</Text>
                </View>
                {!isUpcoming && hasVehiclePlate ? (
                  <View style={$.plateBadge}>
                    <Ionicons name="car-outline" size={10} color={D.w38} />
                    <Text style={$.plateNum}>{String(job.vehiclePlate).slice(0,9).toUpperCase()}</Text>
                  </View>
                ) : null}
              </View>

              {isUpcoming ? (
                <View style={[$.appointmentSummary, reservationUnderReview && $.appointmentSummaryCompact]}>
                  <Ionicons name="calendar-clear-outline" size={17} color={D.A} />
                  <Text style={$.appointmentSchedule}>{formatBookingSchedule(job)}</Text>
                  {hasVehiclePlate ? (
                    <View style={$.plateBadge}>
                      <Ionicons name="car-outline" size={9} color={D.w38} />
                      <Text style={$.plateNum}>{String(job.vehiclePlate).slice(0,9).toUpperCase()}</Text>
                    </View>
                  ) : null}
                </View>
              ) : isCompleted ? (
                <View style={$.paymentSummary}>
                  <View>
                    <Text style={$.paymentLabel}>COMPLETED</Text>
                    <Text style={$.paymentAmount} numberOfLines={1} adjustsFontSizeToFit>
                      {formatHomeCompletedAt(customerTrackingCompletionTime(job))}
                    </Text>
                  </View>
                  <Text style={$.paymentHint} numberOfLines={1}>
                    {job.customerReceiptInvoiceId ? `Receipt ${job.customerReceiptInvoiceId}` : 'Payment history'}
                  </Text>
                </View>
              ) : isPayment ? (
                <View style={$.paymentSummary}>
                  <View>
                    <Text style={$.paymentLabel}>AMOUNT DUE</Text>
                    <Text style={$.paymentAmount}>
                      {outstandingAmount === null ? 'Review total' : `₱${outstandingAmount.toLocaleString('en-PH')}`}
                    </Text>
                  </View>
                  <Text style={$.paymentHint}>Complete payment to finish your service</Text>
                </View>
              ) : (
                <Rail step={step} />
              )}

              <View style={[$.trFooter, reservationUnderReview && $.trFooterCompact]}>
                <View style={$.trContext}>
                  <Ionicons name={isUpcoming ? 'information-circle-outline' : context.icon} size={13} color={D.w38} />
                  <Text style={$.trContextText} numberOfLines={2}>
                    {isCompleted
                      ? 'Your service timeline and photos are available in Service History.'
                      : reservationActionRequired
                      ? 'Review the payment details and submit a valid GCash receipt.'
                      : reservationUnderReview
                        ? 'We’ll update your booking once payment is verified.'
                        : needsReservationReceipt
                          ? 'Secure your appointment by submitting the ₱500 GCash reservation payment.'
                          : isUpcoming
                      ? 'Your reservation payment is verified and your appointment is secured.'
                      : isPayment
                        ? 'Your service total is ready for review.'
                        : isReady
                          ? 'Review the latest release and pickup details.'
                        : context.text}
                  </Text>
                </View>
                <View style={$.trViewBtn}>
                  <Text style={$.trViewTxt}>{actionLabel}</Text>
                  <Ionicons name="arrow-forward" size={13} color={D.bg} />
                </View>
              </View>
            </View>
          </Tap>
          {isCompleted && (
            <View style={$.completionActions}>
              <MotionPressable onPress={onDone} disabled={isDismissing} style={$.completionDone} accessibilityRole="button">
                <Text style={$.completionDoneText}>Done</Text>
              </MotionPressable>
            </View>
          )}
        </GBCard>
      </Animated.View>
    );
  }

  return (
    <Animated.View entering={FadeIn.duration(240)}>
      <Tap onPress={() => router.push('/(customer)/book')} primary accessibilityLabel="Book a service">
        <View style={[$.heroCard, {
          minHeight:hero.cardHeight,
          borderRadius:hero.cardRadius,
        }]}>
          <LinearGradient
            colors={['#B4491B','#67230F','#150C09']}
            locations={[0,0.46,1]}
            start={{x:0,y:0}} end={{x:1.08,y:1.04}}
            style={StyleSheet.absoluteFill}
          />
          {/* Restrained copper lift; no animated or glossy treatment. */}
          <LinearGradient
            colors={['rgba(255,166,105,0.075)','rgba(132,47,20,0.025)','rgba(0,0,0,0.10)']}
            start={{x:0,y:0}} end={{x:0.92,y:0.72}}
            style={StyleSheet.absoluteFill}
          />
          {/* Depth circles */}
          <View style={[$.hC, {
            width:hero.upperCircleSize,
            height:hero.upperCircleSize,
            top:-hero.upperCircleSize * 0.2,
            right:-hero.upperCircleSize * 0.31,
          }]} />
          <View style={[$.hC, {
            width:hero.lowerCircleSize,
            height:hero.lowerCircleSize,
            top:hero.cardHeight * 0.47,
            right:-hero.lowerCircleSize * 0.32,
          }]} />
          <View style={[$.heroBody, {
            minHeight:hero.cardHeight,
            paddingHorizontal:hero.horizontalPadding,
            paddingTop:hero.topPadding,
            paddingBottom:hero.bottomPadding,
          }]}>
            {/* Top row */}
            <View style={$.heroTopRow}>
              <View style={$.heroBrandCopy}>
                <Text style={[$.heroBrand, {
                  fontSize:hero.brandSize,
                  marginBottom:hero.brandTagGap,
                }]}>AUTOSPF+</Text>
                <Text
                  style={[$.heroEye, {
                    fontSize:hero.taglineSize,
                    letterSpacing:hero.taglineTracking,
                  }]}
                  numberOfLines={1}
                >
                  PREMIUM AUTO CARE · SINCE 2023
                </Text>
              </View>
            </View>

            {/* Headline */}
            <View style={{ marginTop:hero.headlineTopGap }}>
              <Text style={[$.heroH1, {
                fontSize:hero.headlineSize,
                lineHeight:hero.headlineLineHeight,
                marginBottom:hero.headlineCategoryGap,
              }]}>
                Schedule Your{'\n'}Next Service
              </Text>
              <View style={[$.heroServiceRow, { gap:hero.serviceGap }]}>
                {['Tinting', 'PPF', 'Detailing', 'Coating'].map((label, index) => (
                  <React.Fragment key={label}>
                    {index > 0 && (
                      <Text style={[$.heroServiceDot, { fontSize:hero.serviceSize }]}>·</Text>
                    )}
                    <Text style={[$.heroServiceLabel, { fontSize:hero.serviceSize }]}>{label}</Text>
                  </React.Fragment>
                ))}
              </View>
            </View>

            {/* CTA followed by a stable full-width metadata row */}
            <View style={[$.heroBot, { marginTop:hero.ctaTopGap }]}>
              <View style={[$.heroCTA, { height:hero.ctaHeight }]}>
                <LinearGradient
                  pointerEvents="none"
                  colors={['rgba(255,255,255,0.68)', 'rgba(255,255,255,0)']}
                  start={{ x:0.5, y:0 }}
                  end={{ x:0.5, y:1 }}
                  style={$.heroCTAHighlight}
                />
                <Text style={[$.heroCTATxt, { fontSize:hero.ctaFontSize }]}>Book Now</Text>
                <Ionicons name="arrow-forward" size={phoneMetric(width, 16, 18)} color="#B84917" />
              </View>
              <View style={[$.heroMeta, {
                minHeight:hero.metaHeight,
                marginTop:hero.metaTopGap,
                gap:hero.metaRowGap,
              }]}>
                {[
                  {i:'time-outline'  as const, t:'2–4 hrs'},
                  {i:'star-outline'  as const, t:'4.9 · 68 reviews'},
                  {i:'ribbon-outline'as const, t:'Certified'},
                ].map((m, index)=>(
                  <React.Fragment key={m.t}>
                    {index > 0 && <View style={$.heroMetaDivider} />}
                    <View style={[$.heroMetaChip, { gap:hero.metaChipGap }]}>
                      <Ionicons name={m.i} size={hero.metaIconSize} color="#F07A3D" />
                      <Text style={[$.heroMetaTxt, { fontSize:hero.metaFontSize }]} numberOfLines={1}>{m.t}</Text>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            </View>
          </View>
        </View>
      </Tap>
    </Animated.View>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECTION: Trust badges — balanced static single-row credibility bar
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function TrustSection() {
  return (
    <Animated.View entering={FadeIn.delay(285).duration(500)}>
      <GBCard colors={GB.neutral} radius={18} bg={D.s1}>
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,228,198,0)', 'rgba(255,228,198,0.20)', 'rgba(255,228,198,0)']}
          start={{ x:0.08, y:0.5 }}
          end={{ x:0.92, y:0.5 }}
          style={$.cardTopSheen}
        />
        <View style={$.trustBar}>
          {TRUST.map((t, i) => (
            <React.Fragment key={t.label}>
              {i > 0 && <View style={$.trustDivider} />}
              <View style={$.trustCell}>
                <Ionicons name={t.icon} size={15} color={D.A} />
                <Text
                  style={$.trustTxt}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  {t.label}
                </Text>
              </View>
            </React.Fragment>
          ))}
        </View>
      </GBCard>
    </Animated.View>
  );
}

function QuickActionCard({
  action,
  onPress,
}: {
  action: {
    icon: keyof typeof Ionicons.glyphMap;
    n: string;
    sub: string;
    badge: number;
  };
  onPress: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const chevronOpacity = useSharedValue(0.28);

  const cardAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const chevronAnimStyle = useAnimatedStyle(() => ({
    opacity: chevronOpacity.value,
  }));

  return (
    <AnimatedPressable
      onPress={onPress}
      onPressIn={() => {
        if (reducedMotion) return;
        scale.set(withTiming(0.98, { duration: 95, easing: Easing.out(Easing.quad) }));
        chevronOpacity.set(withTiming(0.78, { duration: 95, easing: Easing.out(Easing.quad) }));
      }}
      onPressOut={() => {
        scale.set(withTiming(1, { duration: reducedMotion ? 1 : 170, easing: Easing.out(Easing.cubic) }));
        chevronOpacity.set(withTiming(0.28, { duration: reducedMotion ? 1 : 190, easing: Easing.out(Easing.cubic) }));
      }}
      accessibilityRole="button"
      accessibilityLabel={action.n}
      style={[$.qaPressable, cardAnimStyle]}
    >
      <GBCard colors={GB.neutral} radius={18} bg="#101014" style={$.qaCardShadow}>
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,255,255,0.032)', 'rgba(255,255,255,0)']}
          start={{ x:0.5, y:0 }}
          end={{ x:0.5, y:0.65 }}
          style={StyleSheet.absoluteFill}
        />
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,228,198,0)', 'rgba(255,228,198,0.22)', 'rgba(255,228,198,0)']}
          start={{ x:0.08, y:0.5 }}
          end={{ x:0.92, y:0.5 }}
          style={$.cardTopSheen}
        />
        <View style={$.qaCardBody}>
          <View style={$.qaCardTop}>
            <View style={$.qaSmIcon}>
              <Ionicons name={action.icon} size={18} color={D.A} />
            </View>
            <View style={$.qaTopRight}>
              {action.badge > 0 && (
                <View style={$.qaBadge}>
                  <Text style={$.qaBadgeTxt}>{action.badge}</Text>
                </View>
              )}
              <Animated.View style={chevronAnimStyle}>
                <Ionicons name="chevron-forward" size={15} color="#FFFFFF" />
              </Animated.View>
            </View>
          </View>
          <Text style={$.qaSmName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.86}>
            {action.n}
          </Text>
          <Text style={$.qaSubLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
            {action.sub}
          </Text>
        </View>
      </GBCard>
    </AnimatedPressable>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECTION: Quick actions — balanced two-column grid
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function QuickSection({ router, completed, job, isLoading }: {
  router: ReturnType<typeof useRouter>;
  completed: number;
  job: BookingRecord | null;
  isLoading: boolean;
}) {
  if (isLoading) {
    return (
      <View>
        <Eye label="Quick Actions" />
        <View style={$.qaGrid}>
          {[0,1,2,3].map((item) => <Shim key={item} w={(W-52)/2} h={86} r={RADIUS.control} />)}
        </View>
      </View>
    );
  }

  const paymentRoute = job
    ? { pathname:'/(screens)/payments' as const, params:{ orderId:job.id } }
    : '/(screens)/payments';
  const bookingRoute = job
    ? { pathname:'/(screens)/booking-details' as const, params:{ id:job.id } }
    : '/(screens)/appointments';
  const isTrackerRelevant = Boolean(job && bookingShowsCustomerLiveTracker(job));
  const noBookingActions = [
    { icon:'calendar-outline' as const, n:'New Booking', sub:'Schedule a service', r:'/(customer)/book', badge:0 },
    { icon:'car-sport-outline' as const, n:'My Vehicle', sub:'Garage and details', r:'/(screens)/vehicles', badge:0 },
    { icon:'scan-outline' as const, n:'AI Assessment', sub:'Check visible damage', r:'/(customer)/scan', badge:0 },
    { icon:'receipt-outline' as const, n:'Service Records', sub:'History and receipts', r:{ pathname:'/(screens)/appointments', params:{ tab:'history' } }, badge:completed },
  ];
  const currentBookingActions = [
    { icon:'calendar-outline' as const, n:'View Booking', sub:'Appointment details', r:bookingRoute, badge:0 },
    ...(isTrackerRelevant ? [{
      icon:'navigate-outline' as const,
      n:'Track Booking',
      sub:'Follow booking progress',
      r:'/(customer)/track',
      badge:0,
    }] : []),
    { icon:'wallet-outline' as const, n:'Payments', sub:'Transactions and receipts', r:paymentRoute, badge:0 },
    { icon:'car-sport-outline' as const, n:'My Vehicle', sub:'Garage and details', r:'/(screens)/vehicles', badge:0 },
    ...(!isTrackerRelevant ? [{
      icon:'receipt-outline' as const,
      n:'Service Records',
      sub:'History and receipts',
      r:{ pathname:'/(screens)/appointments', params:{ tab:'history' } },
      badge:completed,
    }] : []),
  ];
  const actions = job ? currentBookingActions.slice(0, 4) : noBookingActions;

  return (
    <Animated.View entering={FadeInUp.delay(320).duration(200)}>
      <Eye label="Quick Actions" />
      <View style={$.qaGrid}>
        {actions.map((action, i) => (
          <Animated.View key={action.n} entering={FadeInDown.delay(350+i*55).duration(200)} style={$.qaGridItem}>
            <QuickActionCard
              action={action}
              onPress={() => router.push(action.r as any)}
            />
          </Animated.View>
        ))}
      </View>
    </Animated.View>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECTION: Services — horizontal gallery 240 px cards
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const formatServicePrice = (price: number | null, isStartingPrice: boolean) => {
  if (price === null) return 'Price on request';
  return `${isStartingPrice ? 'From ' : ''}₱${price.toLocaleString('en-PH')}`;
};

function ServicesSection({
  router,
  services,
  vehicle,
  isLoading,
  hasError,
  onRetry,
}: {
  router: ReturnType<typeof useRouter>;
  services: ServiceOption[];
  vehicle: Vehicle | null;
  isLoading: boolean;
  hasError: boolean;
  onRetry: () => void;
}) {
  const visibleServices = services.slice(0, 4);

  return (
    <Animated.View entering={FadeInUp.delay(400).duration(200)}>
      <Eye label="Our Services" cta="View All" onCta={() => router.push('/(screens)/services' as any)} />
      {isLoading ? (
        <View style={$.svcLoadingRow}>
          <Shim w={(W-54)/2} h={USE_STACKED_SERVICE_FOOTER ? 226 : 198} r={RADIUS.card} />
          <Shim w={(W-54)/2} h={USE_STACKED_SERVICE_FOOTER ? 226 : 198} r={RADIUS.card} />
        </View>
      ) : hasError ? (
        <View style={$.svcStateCard}>
          <Ionicons name="cloud-offline-outline" size={20} color={D.w38} />
          <Text style={$.svcStateText}>Services are temporarily unavailable.</Text>
          <Pressable onPress={onRetry} hitSlop={10}>
            <Text style={$.svcRetry}>Retry</Text>
          </Pressable>
        </View>
      ) : visibleServices.length === 0 ? (
        <View style={$.svcStateCard}>
          <Ionicons name="information-circle-outline" size={20} color={D.w38} />
          <Text style={$.svcStateText}>No services are available right now.</Text>
        </View>
      ) : (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{paddingRight:22}}>
        {visibleServices.map((service, i) => {
          const vehiclePriceKey = getServiceVehiclePriceKey(vehicle?.pricingCategory);
          const exactVehiclePrice = vehiclePriceKey
            ? getServicePriceForVehicle(service, vehicle?.pricingCategory)
            : null;
          const price = vehiclePriceKey ? exactVehiclePrice : getServiceStartingPrice(service);
          const isRecommended = /recommend/i.test(service.catalogCard?.badge || '');
          const gradient = isRecommended
            ? ['#131820', '#1B222B'] as const
            : ['#171A20', '#241814'] as const;
          const metadata = service.catalogCard?.tagline
            || service.description
            || [service.tag, service.duration].filter(Boolean).join(' · ');

          return (
          <Animated.View key={service.id} entering={SlideInRight.delay(420+i*65).duration(200)}>
            <Tap
              onPress={() => router.push({
                pathname: '/(customer)/book',
                params: {
                  serviceId: service.id,
                  ...(vehicle?.id ? { vehicleId: vehicle.id } : {}),
                },
              })}
              style={[$.svcWrap, i===0&&{marginLeft:0}]}
            >
              <LinearGradient
                colors={gradient}
                start={{x:0,y:0}}
                end={{x:1,y:1}}
                style={[$.svcCard, USE_STACKED_SERVICE_FOOTER && $.svcCardNarrow]}
              >
                {/* Specular */}
                <LinearGradient
                  colors={['rgba(255,255,255,0.09)','rgba(255,255,255,0.025)','transparent']}
                  start={{x:0,y:0}} end={{x:1,y:0.65}}
                  style={StyleSheet.absoluteFill}
                />
                {/* Depth orb */}
                <View style={$.svcOrb} />

                <View style={$.svcTop}>
                  <GBCard
                    colors={['rgba(255,255,255,0.28)','rgba(255,255,255,0.10)','rgba(255,255,255,0.22)']}
                    radius={12} bg="rgba(255,255,255,0.075)"
                    style={{width:38,height:38}}
                  >
                    <View style={{flex:1,alignItems:'center',justifyContent:'center'}}>
                      <Ionicons name={service.icon as keyof typeof Ionicons.glyphMap} size={17} color="rgba(255,255,255,0.90)" />
                    </View>
                  </GBCard>
                  <View style={$.svcBadgeSlot}>
                    {service.catalogCard?.badge ? (
                      <View style={[
                        $.svcBadgePill,
                        isRecommended && $.svcBadgeRecommended,
                      ]}>
                        <Text style={[
                          $.svcBadge,
                          isRecommended && $.svcBadgeRecommendedText,
                        ]} numberOfLines={1}>{service.catalogCard.badge}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
                <Text style={$.svcName} numberOfLines={2}>{service.name}</Text>
                <Text style={$.svcTag} numberOfLines={2} ellipsizeMode="tail">{metadata || ' '}</Text>
                <View style={[$.svcFoot, USE_STACKED_SERVICE_FOOTER && $.svcFootNarrow]}>
                  <View style={[$.svcPrBadge, USE_STACKED_SERVICE_FOOTER && $.svcPrBadgeNarrow]}>
                    <Text
                      style={$.svcPr}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      {formatServicePrice(price, !vehiclePriceKey)}
                    </Text>
                  </View>
                  <View style={[$.svcBookPill, USE_STACKED_SERVICE_FOOTER && $.svcBookPillNarrow]}>
                    <Text style={$.svcBookTxt}>Book  →</Text>
                  </View>
                </View>
              </LinearGradient>
            </Tap>
          </Animated.View>
        )})}
      </ScrollView>
      )}
    </Animated.View>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECTION: Promo — current offer/deal banner
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const PUBLISHED_OFFER_BADGE = /(offer|limited|deal|promo|discount|save)/i;

function getPublishedOffer(services: ServiceOption[], vehicle: Vehicle | null) {
  for (const service of services) {
    const badgeCandidates = [service.catalogCard?.discountBadge, service.catalogCard?.badge]
      .map((badge) => String(badge || '').trim())
      .filter(Boolean);
    const badge = badgeCandidates.find((candidate) => PUBLISHED_OFFER_BADGE.test(candidate));
    if (!badge) continue;

    const vehiclePriceKey = getServiceVehiclePriceKey(vehicle?.pricingCategory);
    const pair = vehicle && !vehiclePriceKey
      ? null
      : getPublishedServicePricePair(service, vehiclePriceKey);
    const savings = pair?.savings ?? null;

    return {
      service,
      badge,
      subtitle:service.catalogCard?.tagline || service.description || 'View package details',
      detail:savings !== null
        ? `Save ₱${savings.toLocaleString('en-PH')}`
        : service.catalogCard?.warrantyLabel || 'View package details',
    };
  }
  return null;
}

function PromoSection({
  router,
  services,
  vehicle,
}: {
  router: ReturnType<typeof useRouter>;
  services: ServiceOption[];
  vehicle: Vehicle | null;
}) {
  const offer = getPublishedOffer(services, vehicle);
  if (!offer) return null;

  return (
    <Animated.View entering={FadeInUp.delay(430).duration(200)} style={$.sect}>
      <Eye label="Current Offer" />
      <Tap
        onPress={() => router.push({
          pathname:'/(customer)/book',
          params:{
            serviceId:offer.service.id,
            ...(vehicle?.id ? { vehicleId:vehicle.id } : {}),
          },
        })}
        accessibilityLabel={`View ${offer.service.name} offer`}
      >
        <GBCard colors={GB.neutral} radius={RADIUS.card}>
          <LinearGradient
            colors={['rgba(207,168,64,0.055)','rgba(255,124,30,0.02)','transparent']}
            start={{x:0,y:0}} end={{x:1,y:1}}
            style={StyleSheet.absoluteFill}
          />

          <View style={$.promoBody}>
            <View style={$.promoLeft}>
              <View style={$.promoBadge}>
                <Ionicons name="pricetag-outline" size={10} color={D.bg} />
                <Text style={$.promoBadgeTxt}>{offer.badge}</Text>
              </View>
              <Text style={$.promoTitle} numberOfLines={1}>{offer.service.name}</Text>
              <Text style={$.promoSub} numberOfLines={2} ellipsizeMode="tail">{offer.subtitle}</Text>
              <View style={$.promoSaveRow}>
                <Ionicons name="pricetag-outline" size={10} color={D.AL} />
                <Text style={$.promoSaveTxt}>{offer.detail}</Text>
              </View>
            </View>
            <View style={$.promoRight}>
              <View style={$.promoArrow}>
                <Ionicons name="arrow-forward" size={13} color={D.Go} />
              </View>
            </View>
          </View>
        </GBCard>
      </Tap>
    </Animated.View>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECTION: Recent history — Revolut transaction list container
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function HistorySection({
  history,
  isLoading,
  totalSpend,
  router,
  currentBooking,
  hasAnyBookings,
}: {
  history: BookingRecord[];
  isLoading: boolean;
  totalSpend: number;
  router: ReturnType<typeof useRouter>;
  currentBooking: BookingRecord | null;
  hasAnyBookings: boolean;
}) {
  const hasCurrentBooking = Boolean(currentBooking);
  const isFirstTimeCustomer = !hasAnyBookings;
  const emptyTitle = hasCurrentBooking ? 'No completed services yet' : 'No service history yet';
  const emptyDescription = hasCurrentBooking
    ? 'Your completed services will appear here after your appointment.'
    : 'Your completed services will appear here.';
  const emptyActionLabel = hasCurrentBooking
    ? 'View Current Booking'
    : isFirstTimeCustomer
      ? 'Book Your First Service'
      : 'View Booking History';
  const emptyActionRoute = hasCurrentBooking && currentBooking
    ? '/(customer)/track'
    : isFirstTimeCustomer
      ? '/(customer)/book'
      : { pathname:'/(screens)/appointments' as const, params:{ tab:'history' } };

  return (
    <Animated.View entering={FadeInUp.delay(500).duration(200)}>
      <Eye
        label="Recent Services"
        cta={history.length > 0 ? 'See All' : undefined}
        onCta={() => router.push({ pathname:'/(screens)/appointments', params:{ tab:'history' } })}
      />

      {isLoading ? (
        <GBCard colors={GB.neutral} radius={26}>
          {[0,1,2].map(i => (
            <View key={i} style={$.histSkRow}>
              <Shim w={44} h={44} r={14} />
              <View style={{flex:1,gap:8,marginLeft:14}}>
                <Shim w={W-190} h={14} r={6} />
                <Shim w={W-240} h={11} r={5} />
              </View>
              <Shim w={64} h={14} r={6} />
            </View>
          ))}
        </GBCard>

      ) : history.length > 0 ? (
        <GBCard colors={GB.neutral} radius={26} style={sh('#000',0.28,16,5)}>
          {/* Total spend header */}
          <View style={$.histHdr}>
            <View>
              <Text style={$.histHdrEye}>LIFETIME SPEND</Text>
              <Animated.Text entering={FadeInDown.delay(520).duration(200)} style={$.histHdrAmt}>
                ₱{totalSpend.toLocaleString()}
              </Animated.Text>
            </View>
            <View style={$.histHdrRight}>
              <View style={$.histHdrBadge}>
                <Text style={$.histHdrBadgeTxt}>{history.length} service{history.length !== 1 ? 's' : ''}</Text>
              </View>
            </View>
          </View>
          <View style={$.histDivHdr} />

          {history.map((item: any, i: number) => (
            <React.Fragment key={item.id}>
              {i > 0 && <View style={$.histDiv} />}
              <Animated.View entering={FadeInRight.delay(540 + i*55).duration(200)}>
                <Tap onPress={() => router.push({ pathname:'/(screens)/booking-details', params:{ id:item.id } })} style={$.histRow}>
                  <View style={$.histBubble}>
                    <Ionicons name="checkmark-circle" size={18} color={D.G} />
                  </View>
                  <View style={$.histInfo}>
                    <Text style={$.histName} numberOfLines={1}>{item.serviceName}</Text>
                    <View style={$.histMeta}>
                      <Ionicons name="calendar-outline" size={9} color={D.w38} />
                      <Text style={$.histDate}>{item.bookingDate||item.date||'—'}</Text>
                      {item.vehicleMake && (
                        <>
                          <Text style={[$.histDate,{marginHorizontal:2}]}>·</Text>
                          <Text style={$.histDate} numberOfLines={1}>{item.vehicleMake}</Text>
                        </>
                      )}
                    </View>
                  </View>
                  <View style={$.histEnd}>
                    <Text style={$.histPrice}>₱{item.totalPrice?.toLocaleString()||'—'}</Text>
                    <Pressable
                      onPress={() => {  router.push('/(customer)/book'); }}
                      style={$.rebookPill} hitSlop={10}
                    >
                      <Text style={$.rebookTxt}>Re-book</Text>
                    </Pressable>
                  </View>
                </Tap>
              </Animated.View>
            </React.Fragment>
          ))}

          <View style={$.histFoot}>
            <Pressable onPress={() => router.push({ pathname:'/(screens)/appointments', params:{ tab:'history' } })} style={$.histFootBtn} hitSlop={8}>
              <Text style={$.histFootTxt}>View full service history</Text>
              <Ionicons name="arrow-forward" size={12} color={D.w38} />
            </Pressable>
          </View>
        </GBCard>

      ) : (
        <GBCard colors={GB.neutral} radius={RADIUS.card}>
          <LinearGradient colors={['rgba(255,124,30,0.06)','transparent']} style={StyleSheet.absoluteFill} />
          <View style={$.emptyInner}>
            <Animated.View entering={FadeInDown.delay(520).duration(200)} style={$.emptyIconOuter}>
              <LinearGradient colors={[D.Af, D.Ag2]} start={{x:0,y:0}} end={{x:1,y:1}} style={$.emptyIconBg}>
                <Ionicons name="car-sport-outline" size={26} color={D.A} />
              </LinearGradient>
            </Animated.View>
            <Text style={$.emptyH}>{emptyTitle}</Text>
            <Text style={$.emptySub}>{emptyDescription}</Text>
            <Tap
              onPress={() => router.push(emptyActionRoute as any)}
              primary
              accessibilityLabel={emptyActionLabel}
            >
              <LinearGradient
                colors={[D.AL, D.A, D.AD]}
                start={{x:0,y:0}} end={{x:1,y:0}}
                style={$.emptyBtn}
              >
                <Text style={$.emptyBtnTxt}>{emptyActionLabel}</Text>
                <Ionicons name="arrow-forward-circle-outline" size={17} color="#fff" />
              </LinearGradient>
            </Tap>
          </View>
        </GBCard>
      )}
    </Animated.View>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SCREEN ORCHESTRATOR
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export default function HomeScreen() {
  const { profile } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { unreadCount } = useNotifications();
  const {
    data: bookings = [],
    isRefetching,
    isLoading,
    isError: bookingsFailed,
    refreshBookings,
  } = useCustomerBookings(!!profile?.id);

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => serviceService.getPublishedServices(),
    enabled: !!profile?.id,
  });
  const vehiclesQuery = useQuery({
    queryKey: ['vehicles'],
    queryFn: () => vehicleService.getMyVehicles(),
    enabled: !!profile?.id,
  });
  const pricingVehicle = vehiclesQuery.data?.[0] || null;

  const refreshHome = useCallback(async () => {
    invalidateCache('/services');
    await Promise.all([
      refreshBookings(),
      servicesQuery.refetch(),
      vehiclesQuery.refetch(),
    ]);
  }, [refreshBookings, servicesQuery, vehiclesQuery]);

  const { currentBooking, completed, history, totalSpend } = useMemo(() => {
    const completedRows = bookings.filter((b: BookingRecord) =>
      bookingTrackingIsCompleted(b) || ['completed','released','paid'].includes(String(b.status || '').toLowerCase())
    );
    const recentHistory = completedRows.slice(0, 3);

    return {
      currentBooking:pickCustomerCurrentBooking(bookings),
      completed:completedRows,
      history:recentHistory,
      totalSpend:recentHistory.reduce((sum, booking) => sum + Number(booking.totalPrice || 0), 0),
    };
  }, [bookings]);

  const completion = useCustomerCompletionSummary(profile?.id, bookings, !currentBooking);
  const job = currentBooking ?? completion.booking ?? null;

  const heroStep = job ? resolveCustomerHomeRailStep(job) : 0;

  const name = getFirstName(profile?.full_name);

  return (
    <SafeAreaView style={$.screen} edges={['top']}>
      <Animated.ScrollView
        style={$.scroll}
        contentContainerStyle={[
          $.body,
          {
            paddingTop:SPACE.lg,
            paddingBottom: getFloatingTabBarClearance(insets.bottom, SPACE.xl),
          },
        ]}
        showsVerticalScrollIndicator={false}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        refreshControl={<RefreshControl refreshing={isRefetching || servicesQuery.isRefetching || vehiclesQuery.isRefetching} onRefresh={refreshHome} tintColor={D.A} />}
      >
        {/* 1. HEADER */}
        <HeaderSection
          profile={profile} name={name} router={router}
          unreadCount={unreadCount}
        />

        {/* 2. STATE-AWARE HERO */}
        <View style={$.heroSection}>
          <HeroSection
            job={job} isLoading={isLoading || completion.isLoading}
            step={heroStep} router={router}
            onDone={completion.dismiss} isDismissing={completion.isDismissing}
          />
        </View>

        {bookingsFailed && (
          <View style={$.inlineError} accessibilityRole="alert">
            <Ionicons name="cloud-offline-outline" size={17} color={D.w55} />
            <Text style={$.inlineErrorText}>Unable to load your latest booking status.</Text>
            <Pressable onPress={() => void refreshBookings()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Retry bookings">
              <Text style={$.inlineRetry}>Retry</Text>
            </Pressable>
          </View>
        )}

        {/* 3. COMPACT TRUST STRIP */}
        <View style={$.sectCompact}>
          <TrustSection />
        </View>

        {/* 4. CONTEXTUAL QUICK ACTIONS */}
        <View style={$.sect}>
          <QuickSection
            router={router}
            completed={completed.length}
            job={currentBooking ?? null}
            isLoading={isLoading}
          />
        </View>

        {/* 5. SERVICES */}
        <View style={$.sect}>
          <ServicesSection
            router={router}
            services={servicesQuery.data || []}
            vehicle={pricingVehicle}
            isLoading={servicesQuery.isLoading || vehiclesQuery.isLoading}
            hasError={servicesQuery.isError}
            onRetry={() => {
              invalidateCache('/services');
              void servicesQuery.refetch();
            }}
          />
        </View>

        {/* 6. CURRENT PUBLISHED PROMO */}
        <PromoSection
          router={router}
          services={servicesQuery.data || []}
          vehicle={pricingVehicle}
        />

        {/* 7. RECENT HISTORY */}
        <View style={$.sect}>
          <HistorySection
            history={history}
            isLoading={isLoading}
            totalSpend={totalSpend}
            router={router}
            currentBooking={currentBooking ?? null}
            hasAnyBookings={bookings.length > 0}
          />
        </View>

      </Animated.ScrollView>
    </SafeAreaView>
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// GLOBAL STYLESHEET
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const $ = StyleSheet.create({
  screen:  { flex:1, backgroundColor:D.bg },
  scroll:  { flex:1, zIndex:1 },
  body:    { paddingHorizontal:SPACE.page },
  sect:    { marginBottom:SPACE.xxl },
  heroSection:{ marginBottom:SPACE.lg },
  sectCompact:{ marginBottom:SPACE.lg },
  inlineError:{
    minHeight:48, marginTop:-16, marginBottom:20, paddingHorizontal:14,
    flexDirection:'row', alignItems:'center', gap:10, borderRadius:14,
    backgroundColor:D.w04, borderWidth:1, borderColor:D.w07,
  },
  inlineErrorText:{ flex:1, color:D.w55, fontSize:11.5, fontWeight:'600' },
  inlineRetry:{ color:D.A, fontSize:11.5, fontWeight:'800' },

  // ── HEADER ────────────────────────────────────────────────────
  hdr:      { width:'100%', flexDirection:'row', justifyContent:'space-between', alignItems:'center', gap:SPACE.lg, marginBottom:SPACE.xl },
  hdrIdentity:{ flex:1, flexShrink:1, minWidth:0, flexDirection:'row', alignItems:'center', gap:12 },
  hdrCopy:  { flex:1, minWidth:0, justifyContent:'center' },
  greet:    { fontSize:13, lineHeight:17, color:'rgba(237,229,221,0.58)', fontWeight:'500', letterSpacing:0.1 },
  nameText: { fontWeight:'800', color:D.w100, letterSpacing:-0.9 },
  hdrActions:{ flexDirection:'row', alignItems:'center', gap:8, flexShrink:0 },
  hdrControl:{ flex:0, flexShrink:0, alignSelf:'center' },
  hdrCircleWrap:{ position:'relative', alignItems:'center', justifyContent:'center' },
  hdrCircleBase:{
    borderRadius:999,
    backgroundColor:'rgba(20,20,24,0.88)',
    borderWidth:1,
    overflow:'hidden',
    alignItems:'center',
    justifyContent:'center',
    ...sh('#000',0.24,10,4),
  },
  hdrTopRim:{ position:'absolute', top:0, left:6, right:6, height:1 },
  bellBtn:{
    borderColor:'rgba(255,255,255,0.14)',
  },
  notifBubble:{
    position:'absolute', top:-1, right:-1, minWidth:16, height:16, borderRadius:999,
    backgroundColor:D.A, borderWidth:1.5, borderColor:D.bg,
    alignItems:'center', justifyContent:'center', paddingHorizontal:3,
  },
  notifTxt: { color:'#fff', fontSize:8, fontWeight:'900' },
  avRing:   {
    padding:1.5,
    borderColor:'rgba(255,214,174,0.24)',
  },
  avCore:   { flex:1, width:'100%', borderRadius:999, backgroundColor:'#0C0C0D', alignItems:'center', justifyContent:'center', overflow:'hidden' },
  avChar:   { color:D.w100, fontWeight:'800', fontSize:15 },

  // ── TRACKER CARD ──────────────────────────────────────────────
  trGlow: { position:'absolute', top:-90, right:-90, width:220, height:220, borderRadius:110, backgroundColor:'rgba(255,124,30,0.055)' },
  trBody: { padding:SPACE.xl },
  trBodyCompact:{ padding:18 },
  trRow1: { flexDirection:'row', alignItems:'center', marginBottom:SPACE.md },
  trRow1Compact:{ marginBottom:SPACE.sm },
  livePill:{
    flexDirection:'row', alignItems:'center', gap:8,
    backgroundColor:'rgba(255,124,30,0.085)', paddingHorizontal:11, paddingVertical:7, borderRadius:22,
    borderWidth:1, borderColor:'rgba(255,124,30,0.16)', flexShrink:1,
  },
  liveTxt:   { color:D.A, fontSize:9, fontWeight:'900', letterSpacing:1.4, flexShrink:1 },
  plateBadge:{ flexDirection:'row', alignItems:'center', gap:5, backgroundColor:'rgba(255,255,255,0.028)', paddingHorizontal:9, paddingVertical:5, borderRadius:10, borderWidth:1, borderColor:'rgba(255,255,255,0.055)', flexShrink:0 },
  plateNum:  { color:D.w55, fontSize:10, fontWeight:'700', letterSpacing:1.4 },
  trHeadline:{ fontSize:23, lineHeight:28, fontWeight:'800', color:'#FFF8F1', letterSpacing:-0.5, marginBottom:8 },
  trHeadlineCompact:{ marginBottom:6 },
  trVeh:     { fontSize:14, fontWeight:'700', color:D.w75, letterSpacing:-0.2, marginBottom:9 },
  trVehCompact:{ marginBottom:6 },
  trMetaRow: { flexDirection:'row', alignItems:'center', gap:10 },
  trSvcRow:  { flex:1, minWidth:0, flexDirection:'row', alignItems:'center', gap:7 },
  trSvc:     { fontSize:12, color:D.w55, fontWeight:'600', flex:1 },
  trFooter:  { flexDirection:'row', alignItems:'center', gap:12, paddingTop:15, borderTopWidth:1, borderTopColor:D.w07 },
  trFooterCompact:{ paddingTop:12 },
  trContext: { flex:1, minWidth:0, flexDirection:'row', alignItems:'center', gap:7 },
  trContextText:{ flex:1, fontSize:10.5, lineHeight:15, color:D.w55, fontWeight:'600' },
  trViewBtn: {
    marginLeft:'auto', flexDirection:'row', alignItems:'center', gap:7,
    minHeight:38, paddingHorizontal:14, paddingVertical:8, borderRadius:12,
    backgroundColor:'#F2E6D7', ...sh('#000',0.12,6,2),
  },
  trViewTxt: { color:'#3A1B10', fontSize:11, fontWeight:'800', letterSpacing:0.2 },
  completionActions:{ alignItems:'flex-end', paddingHorizontal:16, paddingBottom:14 },
  completionDone:{ minHeight:44, justifyContent:'center', paddingHorizontal:18, borderRadius:12, borderWidth:1, borderColor:D.w38 },
  completionDoneText:{ color:D.w75, fontSize:12, fontWeight:'800' },
  appointmentSummary:{
    minHeight:54, marginTop:17, marginBottom:17, paddingHorizontal:14,
    flexDirection:'row', alignItems:'center', gap:10, borderRadius:15,
    backgroundColor:D.w04, borderWidth:1, borderColor:D.w07,
  },
  appointmentSummaryCompact:{ minHeight:48, marginTop:12, marginBottom:12 },
  appointmentSchedule:{ flex:1, minWidth:0, color:D.w92, fontSize:14, fontWeight:'700' },
  paymentSummary:{
    marginTop:17, marginBottom:17, padding:14, borderRadius:15,
    flexDirection:'row', alignItems:'flex-end', justifyContent:'space-between', gap:16,
    backgroundColor:D.w04, borderWidth:1, borderColor:D.w07,
  },
  paymentLabel:{ color:D.w38, fontSize:8.5, fontWeight:'800', letterSpacing:1.5, marginBottom:4 },
  paymentAmount:{ color:D.w100, fontSize:25, fontWeight:'900', letterSpacing:-0.4 },
  paymentHint:{ flex:1, color:D.w55, fontSize:10.5, lineHeight:15, textAlign:'right', fontWeight:'600' },

  // ── HERO BOOK CTA ─────────────────────────────────────────────
  heroCard:  {
    borderRadius:RADIUS.hero, overflow:'hidden',
    borderWidth:1, borderColor:'rgba(236,112,55,0.24)',
    ...sh('#4B1B0E',0.18,14,5),
  },
  hC:        {
    position:'absolute', borderRadius:999,
    backgroundColor:'rgba(17,9,7,0.11)',
    borderWidth:1, borderColor:'rgba(229,91,35,0.07)',
  },
  heroBody:  {
    flex:1, justifyContent:'flex-start',
  },
  heroTopRow:{ flexDirection:'row', justifyContent:'space-between', alignItems:'flex-start' },
  heroBrandCopy:{ flex:1, minWidth:0 },
  heroBrand: { color:'#FF8445', fontWeight:'800', letterSpacing:1.55 },
  heroEye:   { color:'rgba(242,205,183,0.76)', fontWeight:'500' },
  heroH1:    {
    fontWeight:'800', color:'#FFF8F1', letterSpacing:-0.7,
  },
  heroServiceRow:{ flexDirection:'row', alignItems:'center' },
  heroServiceLabel:{ color:'rgba(239,216,202,0.82)', fontWeight:'500', letterSpacing:-0.05 },
  heroServiceDot:{ color:'#F16D2E', fontWeight:'800' },
  heroBot:   { width:'100%', alignItems:'flex-start' },
  heroCTA:{
    flexDirection:'row', alignItems:'center', justifyContent:'center', gap:9,
    paddingHorizontal:22, borderRadius:999, overflow:'hidden',
    backgroundColor:'#F6EFE4', alignSelf:'flex-start',
    borderWidth:1, borderColor:'rgba(255,250,242,0.74)',
    ...sh('#000',0.16,8,3),
  },
  heroCTAHighlight:{ position:'absolute', top:0, left:16, right:16, height:1 },
  heroCTATxt:  { fontWeight:'800', color:'#37190F', letterSpacing:-0.2 },
  heroMeta:    { width:'100%', flexDirection:'row', alignItems:'center' },
  heroMetaChip:{ flex:1, minWidth:0, flexDirection:'row', alignItems:'center', justifyContent:'center' },
  heroMetaDivider:{ width:StyleSheet.hairlineWidth, height:18, backgroundColor:'rgba(242,220,205,0.14)' },
  heroMetaTxt: { color:'rgba(238,219,207,0.80)', fontWeight:'600', letterSpacing:-0.1 },

  // ── SHARED CARD SHEEN ────────────────────────────────────────
  cardTopSheen: { position:'absolute', top:0, left:18, right:18, height:1, zIndex:2 },

  // ── TRUST ────────────────────────────────────────────────────
  trustBar:     { height:46, flexDirection:'row', alignItems:'center', paddingHorizontal:8 },
  trustCell:    { flex:1, minWidth:0, flexDirection:'row', alignItems:'center', justifyContent:'center', gap:6, paddingHorizontal:4 },
  trustDivider: { width:StyleSheet.hairlineWidth, height:15, backgroundColor:D.w07 },
  trustTxt:     { fontSize:12.5, lineHeight:16, fontWeight:'600', color:'rgba(255, 255, 255, 0.88)', letterSpacing:-0.1, flexShrink:1 },

  // ── EYEBROW ──────────────────────────────────────────────────
  eyeRow: { flexDirection:'row', justifyContent:'space-between', alignItems:'center', marginBottom:SPACE.md },
  eyeL:   { flexDirection:'row', alignItems:'center', gap:SPACE.sm },
  eyeDash:{ width:2, height:12, borderRadius:1, backgroundColor:D.A },
  eyeLabel:{ fontSize:10, lineHeight:12, color:D.w55, fontWeight:'800', letterSpacing:TYPE.sectionTracking, textTransform:'uppercase' },
  eyeCta: { fontSize:12, color:D.A, fontWeight:'700', letterSpacing:0.2 },

  // ── QUICK ACTIONS ────────────────────────────────────────────
  qaGrid:       { flexDirection:'row', flexWrap:'wrap', gap:SPACE.md },
  qaGridItem:   { width:'48%', minHeight:86 },
  qaPressable:  { flex:1 },
  qaCardShadow: { flex:1, ...sh('#000',0.28,12,4) },
  qaCardBody:   { flex:1, padding:12 },
  qaCardTop:    { flexDirection:'row', alignItems:'center', justifyContent:'space-between', marginBottom:7 },
  qaTopRight:   { flexDirection:'row', alignItems:'center', gap:6 },
  qaSubLbl:     { fontSize:9.5, color:TYPE.supportingColor, fontWeight:'500', marginTop:SPACE.xs },
  qaSmIcon:     { width:30, height:30, borderRadius:11, backgroundColor:'rgba(255,255,255,0.045)', borderWidth:1, borderColor:'rgba(255,255,255,0.08)', alignItems:'center', justifyContent:'center' },
  qaSmName:     { fontSize:13.5, fontWeight:'700', color:D.w92, letterSpacing:-0.15 },
  qaBadge:      { minWidth:22, height:20, paddingHorizontal:6, borderRadius:999, backgroundColor:'rgba(255, 124, 30, 0.14)', borderWidth:1, borderColor:'rgba(255, 168, 96, 0.28)', alignItems:'center', justifyContent:'center' },
  qaBadgeTxt:   { color:'#FFB470', fontSize:10, fontWeight:'700' },

  // ── SERVICES ─────────────────────────────────────────────────
  svcWrap:  { width:SERVICE_CARD_WIDTH, marginLeft:14, borderRadius:RADIUS.card, overflow:'hidden', ...sh('#000',0.28,12,5) },
  svcCard:  { height:198, padding:14, justifyContent:'flex-start', borderWidth:1, borderColor:D.w07 },
  svcCardNarrow:{ height:226 },
  svcLoadingRow:{ flexDirection:'row', gap:14 },
  svcStateCard:{ minHeight:112, borderRadius:20, borderWidth:1, borderColor:D.w07, backgroundColor:D.w04, padding:18, flexDirection:'row', alignItems:'center', gap:12 },
  svcStateText:{ flex:1, color:D.w55, fontSize:12, fontWeight:'600', lineHeight:18 },
  svcRetry:{ color:D.A, fontSize:12, fontWeight:'800' },
  svcOrb:   { position:'absolute', top:-60, right:-60, width:126, height:126, borderRadius:63, backgroundColor:'rgba(255,255,255,0.045)' },
  svcTop:   { minHeight:38, flexDirection:'row', alignItems:'flex-start', justifyContent:'space-between', gap:8, marginBottom:10 },
  svcBadgeSlot:{ flex:1, minWidth:0, minHeight:21, alignItems:'flex-end', justifyContent:'flex-start' },
  svcBadgePill:{ alignSelf:'flex-start', paddingHorizontal:7, paddingVertical:4, borderRadius:7, backgroundColor:D.Af },
  svcBadgeRecommended:{ backgroundColor:D.Gf, borderWidth:1, borderColor:D.Gb },
  svcBadge: { color:D.AL, fontSize:8, fontWeight:'900', letterSpacing:1 },
  svcBadgeRecommendedText:{ color:D.G },
  svcName:  { minHeight:40, fontSize:16.5, fontWeight:'800', color:'#fff', lineHeight:20, letterSpacing:-0.35 },
  svcTag:   { minHeight:28, fontSize:10, lineHeight:14, color:'rgba(255,255,255,0.62)', fontWeight:'600', letterSpacing:0.15, marginBottom:6 },
  svcFoot:  { flexDirection:'row', alignItems:'center', width:'100%', gap:6 },
  svcFootNarrow:{ flexDirection:'column', alignItems:'stretch' },
  svcPrBadge:{ flex:1, minWidth:0, backgroundColor:'rgba(0,0,0,0.20)', paddingHorizontal:7, paddingVertical:5, borderRadius:10 },
  svcPrBadgeNarrow:{ flex:0, alignSelf:'stretch' },
  svcPr:    { fontSize:11, color:'rgba(255,255,255,0.80)', fontWeight:'700' },
  svcBookPill:{ flexShrink:0, minHeight:32, backgroundColor:D.A, borderWidth:1, borderColor:D.A, paddingHorizontal:10, paddingVertical:6, borderRadius:12, alignItems:'center', justifyContent:'center' },
  svcBookPillNarrow:{ alignSelf:'stretch' },
  svcBookTxt: { fontSize:10, fontWeight:'800', color:'#fff', letterSpacing:0.6 },

  // ── PROMO ────────────────────────────────────────────────────
  promoBody:   { flexDirection:'row', alignItems:'center', padding:14, gap:SPACE.md },
  promoLeft:   { flex:1 },
  promoBadge:  { flexDirection:'row', alignItems:'center', gap:5, backgroundColor:D.Go, paddingHorizontal:8, paddingVertical:3, borderRadius:8, alignSelf:'flex-start' },
  promoBadgeTxt:{ fontSize:8.5, color:D.bg, fontWeight:'900', letterSpacing:1.25 },
  promoTitle:  { fontSize:16, fontWeight:'800', color:D.w92, letterSpacing:-0.3, marginTop:6 },
  promoSub:    { fontSize:11.5, lineHeight:15, color:TYPE.bodyColor, fontWeight:'500', marginTop:3 },
  promoSaveRow:{ flexDirection:'row', alignItems:'center', gap:5, marginTop:6 },
  promoSaveTxt:{ fontSize:11, color:D.AL, fontWeight:'700' },
  promoRight:  { alignItems:'center' },
  promoArrow:  { width:36, height:36, borderRadius:12, backgroundColor:D.Gof, alignItems:'center', justifyContent:'center', borderWidth:1, borderColor:D.Gob },

  // ── HISTORY ──────────────────────────────────────────────────
  histSkRow:  { flexDirection:'row', alignItems:'center', padding:18 },
  histHdr:    { flexDirection:'row', justifyContent:'space-between', alignItems:'center', padding:18, paddingBottom:14 },
  histHdrEye: { fontSize:9, color:D.w38, fontWeight:'800', letterSpacing:2.8, marginBottom:4 },
  histHdrAmt: { fontSize:28, fontWeight:'900', color:D.w100, letterSpacing:-0.6 },
  histHdrRight:{ alignItems:'flex-end' },
  histHdrBadge:{ backgroundColor:D.w07, paddingHorizontal:10, paddingVertical:5, borderRadius:10, borderWidth:1, borderColor:D.w10 },
  histHdrBadgeTxt:{ fontSize:11, color:D.w55, fontWeight:'600' },
  histDivHdr: { height:1, backgroundColor:D.w07, marginHorizontal:18 },
  histDiv:    { height:1, backgroundColor:D.w07, marginHorizontal:18 },
  histRow:    { flexDirection:'row', alignItems:'center', paddingHorizontal:18, paddingVertical:16 },
  histBubble: { width:44, height:44, borderRadius:15, backgroundColor:D.Gf, alignItems:'center', justifyContent:'center', marginRight:14, flexShrink:0 },
  histInfo:   { flex:1, gap:5 },
  histName:   { color:D.w92, fontSize:14, fontWeight:'700', letterSpacing:-0.2 },
  histMeta:   { flexDirection:'row', alignItems:'center', gap:4 },
  histDate:   { color:D.w38, fontSize:11, fontWeight:'500' },
  histEnd:    { alignItems:'flex-end', gap:7, flexShrink:0 },
  histPrice:  { color:D.w100, fontSize:15, fontWeight:'800' },
  rebookPill: { paddingHorizontal:10, paddingVertical:4, borderRadius:9, borderWidth:1, borderColor:D.Ab, backgroundColor:D.Af },
  rebookTxt:  { color:D.A, fontSize:10, fontWeight:'800', letterSpacing:0.3 },
  histFoot:   { borderTopWidth:1, borderTopColor:D.w07, paddingVertical:14, paddingHorizontal:18 },
  histFootBtn:{ flexDirection:'row', alignItems:'center', gap:6 },
  histFootTxt:{ fontSize:12, color:D.w38, fontWeight:'600' },

  // ── EMPTY STATE ───────────────────────────────────────────────
  emptyInner:   { minHeight:232, alignItems:'center', justifyContent:'center', padding:SPACE.xl },
  emptyIconOuter:{ marginBottom:SPACE.md },
  emptyIconBg:  { width:52, height:52, borderRadius:RADIUS.icon, alignItems:'center', justifyContent:'center' },
  emptyH:       { color:D.w75, fontSize:17, fontWeight:'700', marginBottom:8 },
  emptySub:     { color:TYPE.supportingColor, fontSize:12.5, fontWeight:'500', textAlign:'center', lineHeight:18, marginBottom:SPACE.lg, maxWidth:260 },
  emptyBtn:     { minHeight:44, flexDirection:'row', alignItems:'center', gap:9, paddingHorizontal:20, paddingVertical:11, borderRadius:15 },
  emptyBtnTxt:  { color:'#fff', fontSize:14, fontWeight:'800', letterSpacing:0.2 },

});
