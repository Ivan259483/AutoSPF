import React, { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

// The face occupies 0..100. Leave room around it for the glow and sparkle
// so neither depends on platform-specific elevation or clipping.
const Face = memo(function Face() {
  return (
    <Svg width="100%" height="100%" viewBox="-40 -40 180 180">
      <Defs>
        <RadialGradient id="halo" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#ff9900" stopOpacity={0.7} />
          <Stop offset="0.55" stopColor="#ff9100" stopOpacity={0.4} />
          <Stop offset="0.78" stopColor="#ff9900" stopOpacity={0.1} />
          <Stop offset="1" stopColor="#ff9900" stopOpacity={0} />
        </RadialGradient>
        {/* Scale the web gradient's 110% end stop to SVG's unit interval. */}
        <RadialGradient id="face" cx="49%" cy="41%" rx="61.6%" ry="62.7%">
          <Stop offset="0" stopColor="#100e18" />
          <Stop offset="0.255" stopColor="#171019" />
          <Stop offset="0.464" stopColor="#34170e" />
          <Stop offset="0.664" stopColor="#7e390b" />
          <Stop offset="0.855" stopColor="#f27304" />
          <Stop offset="1" stopColor="#ff9e19" />
        </RadialGradient>
        <LinearGradient id="reflection" x1="12%" y1="0%" x2="56%" y2="68%">
          <Stop offset="0" stopColor="#fff" />
          <Stop offset="0.42" stopColor="#fff" stopOpacity={0.6} />
          <Stop offset="1" stopColor="#fff" stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Ellipse cx={50} cy={56} rx={89} ry={84} fill="url(#halo)" />
      <Rect width={100} height={100} rx={35} fill="url(#face)" />
      <Rect
        x={1.5} y={1.5} width={97} height={97} rx={34}
        fill="none" stroke="#ff9e19" strokeOpacity={0.52} strokeWidth={3}
      />
      <Rect
        x={3} y={3} width={94} height={94} rx={32}
        fill="none" stroke="#ff9e19" strokeOpacity={0.18} strokeWidth={6}
      />
      <Path d="M6 40Q6 6 42 6H53Q65 6 58 18L21 49Q6 55 6 40Z" fill="url(#reflection)" />
      <Path
        transform="translate(82 -20) scale(1.125)"
        d="M12 0C14 9 15 10 24 12C15 14 14 15 12 24C10 15 9 14 0 12C9 10 10 9 12 0Z"
        fill="#ff7900"
      />
    </Svg>
  );
});

export default function SPFie({ size = 86, typing = false }: { size?: number; typing?: boolean }) {
  const reduced = useReducedMotion();
  const float = useSharedValue(0);
  const openness = useSharedValue(1);
  const gaze = useSharedValue(0);

  useEffect(() => {
    if (reduced) return;
    float.value = withRepeat(withTiming(-3, { duration: 2300, easing: Easing.inOut(Easing.sin) }), -1, true);
    openness.value = withRepeat(
      withSequence(
        withDelay(4176, withTiming(0.09, { duration: 116 })),
        withTiming(1, { duration: 116 }),
        withTiming(1, { duration: 1392 }),
      ),
      -1,
    );
    return () => {
      cancelAnimation(float);
      cancelAnimation(openness);
    };
  }, [float, openness, reduced]);

  useEffect(() => {
    gaze.value = reduced ? 0 : withTiming(typing ? size * 0.0294 : 0, { duration: 240 });
    return () => cancelAnimation(gaze);
  }, [gaze, reduced, size, typing]);

  const floating = useAnimatedStyle(() => ({ transform: [{ translateY: float.value }] }));
  const eyes = useAnimatedStyle(() => ({
    transform: [{ translateY: gaze.value }, { scaleY: openness.value }],
  }));

  return (
    <Animated.View
      accessible
      accessibilityRole="image"
      accessibilityLabel="SPFie"
      pointerEvents="none"
      style={[{ width: size, height: size }, floating]}
    >
      <View style={styles.art}>
        <Face />
      </View>
      <Animated.View style={[styles.eyes, eyes]}>
        <View style={styles.eye} />
        <View style={styles.eye} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  art: { position: 'absolute', width: '180%', height: '180%', top: '-40%', left: '-40%' },
  eyes: {
    position: 'absolute',
    top: '29.5%',
    height: '21%',
    left: '29%',
    right: '29%',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  eye: { width: '28.57%', height: '100%', backgroundColor: '#fff', borderRadius: 99 },
});
