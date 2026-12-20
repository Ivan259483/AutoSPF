import React, { useEffect, useState } from 'react';
import { Alert, Image, Linking, Modal, Text, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { chatbotService } from '@/services/api/chatbotService';

export const AUTOSPF_LOGO = require('../../assets/images/autospf-logo.png');

const speeds = {
  idle: 3200,
  listening: 1400,
  processing: 900,
  generating: 1100,
  connecting: 750,
  interrupted: 0,
};

export function AutoSpfLogoBadge({
  size = 'sm',
  state = 'idle',
}: {
  size?: 'sm' | 'hero';
  state?: keyof typeof speeds;
}) {
  const pulse = useSharedValue(0);
  const float = useSharedValue(0);
  const reduced = useReducedMotion();

  useEffect(() => {
    const duration = speeds[state];
    pulse.value = 0;
    float.value = 0;
    if (duration && !reduced) {
      pulse.value = withRepeat(
        withTiming(1, { duration, easing: Easing.inOut(Easing.sin) }),
        -1,
        true,
      );
      if (size === 'hero') {
        float.value = withRepeat(
          withTiming(1, { duration: 3600, easing: Easing.inOut(Easing.sin) }),
          -1,
          true,
        );
      }
    }
    return () => {
      cancelAnimation(pulse);
      cancelAnimation(float);
    };
  }, [state, size, reduced, pulse, float]);

  const isHero = size === 'hero';
  const badgeStyle = useAnimatedStyle(() => ({
    transform: isHero
      ? [
          { translateY: -4 * float.value },
          { scale: 1 + 0.018 * pulse.value },
        ]
      : [{ scale: 1 + 0.03 * pulse.value }],
  }));
  const glowStyle = useAnimatedStyle(() => ({
    shadowOpacity: state === 'interrupted' ? 0.08 : (isHero ? 0.34 : 0.22) + (isHero ? 0.18 : 0.14) * pulse.value,
  }));

  const width = isHero ? 124 : 50;
  const height = isHero ? 82 : 34;
  const radius = isHero ? 24 : 11;

  return (
    <Animated.View
      accessible
      accessibilityRole="image"
      accessibilityLabel="AutoSPF+"
      style={[
        {
          width,
          height,
          borderRadius: radius,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#18181B',
          shadowColor: state === 'interrupted' ? '#18181B' : '#EA580C',
          shadowOffset: { width: 0, height: isHero ? 10 : 3 },
          shadowOpacity: isHero ? 0.36 : 0.24,
          shadowRadius: isHero ? 26 : 10,
          elevation: isHero ? 10 : 4,
        },
        badgeStyle,
        glowStyle,
      ]}
    >
      <LinearGradient
        colors={['#232329', '#141418']}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.85, y: 1 }}
        style={{
          width,
          height,
          borderRadius: radius,
          borderWidth: 1,
          borderColor: state === 'interrupted' ? 'rgba(255,255,255,0.12)' : 'rgba(251,146,60,0.28)',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: isHero ? 14 : 5,
          paddingVertical: isHero ? 10 : 4,
          overflow: 'hidden',
        }}
      >
        <Image
          source={AUTOSPF_LOGO}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
          style={{ width: '100%', height: '100%' }}
        />
      </LinearGradient>
    </Animated.View>
  );
}

export function ConciergeMark({ state = 'idle' }: { state?: keyof typeof speeds }) {
  return <AutoSpfLogoBadge size="sm" state={state} />;
}

export function assistantText(message: string) {
  if (!/\*\*|https:\/\//.test(message)) return message;
  return message.split(/(\*\*[^*\n]+\*\*|https:\/\/[^\s<>"*]+)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**'))
      return (
        <Text key={index} style={{ fontWeight: '700' }}>
          {part.slice(2, -2)}
        </Text>
      );
    if (part.startsWith('https://')) {
      const url = part.replace(/[.,;)]+$/, '');
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return part;
        return (
          <Text
            key={index}
            accessibilityRole="link"
            style={{ color: '#c2410c', textDecorationLine: 'underline' }}
            onPress={() => Linking.openURL(parsed.href).catch(() => Alert.alert('Unable to open link'))}
          >
            {part}
          </Text>
        );
      } catch {
        return part;
      }
    }
    return part;
  });
}

export async function preparePhoto(camera: boolean) {
  const picker = await import('expo-image-picker');
  if (camera && !(await picker.requestCameraPermissionsAsync()).granted)
    throw new Error('Camera unavailable');
  const open = camera ? picker.launchCameraAsync : picker.launchImageLibraryAsync;
  const result = await open({ mediaTypes: ['images'], quality: 0.9 });
  if (result.canceled) return;
  const { uri, width, height } = result.assets[0];
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const resize = width > height ? { width: 1800 } : { height: 1800 };
  const jpg = await manipulateAsync(uri, Math.max(width, height) > 1800 ? [{ resize }] : [], {
    format: SaveFormat.JPEG,
    compress: 0.83,
  });
  return jpg.uri;
}

// Fetch on demand so opening a long conversation never decodes every attachment at once.
export function ChatPhoto({ thread, id }: { thread: string; id: string }) {
  const [image, setImage] = useState('');
  const [loading, setLoading] = useState(false);
  const open = async () => {
    setLoading(true);
    try {
      setImage(await chatbotService.readPhoto(thread, id));
    } catch {
      Alert.alert('Could not open the photo', 'Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <TouchableOpacity
        accessibilityRole="button"
        disabled={loading}
        onPress={open}
        style={{ justifyContent: 'center', minHeight: 44 }}
      >
        <Text style={{ fontWeight: '600', color: '#c2410c' }}>
          {loading ? 'Opening…' : 'View vehicle photo'}
        </Text>
      </TouchableOpacity>
      {image && (
        <Modal onRequestClose={() => setImage('')} visible>
          <View style={{ flex: 1, backgroundColor: '#18181b', paddingVertical: 56 }}>
            <Image
              style={{ flex: 1 }}
              resizeMode="contain"
              accessibilityLabel="Vehicle photo"
              source={{ uri: image }}
            />
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => setImage('')}
              style={{ padding: 16, alignItems: 'center' }}
            >
              <Text style={{ color: 'white' }}>Close photo</Text>
            </TouchableOpacity>
          </View>
        </Modal>
      )}
    </>
  );
}
