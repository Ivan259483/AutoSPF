import React, { useEffect, useState } from 'react';
import { Alert, Image, Linking, Modal, Text, TouchableOpacity, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { chatbotService } from '@/services/api/chatbotService';

const speeds = {
  idle: 2200,
  listening: 980,
  processing: 580,
  generating: 760,
  connecting: 420,
  interrupted: 0,
};
export function ConciergeMark({ state }: { state: keyof typeof speeds }) {
  const light = useSharedValue(1);
  const reduced = useReducedMotion();
  useEffect(() => {
    const duration = speeds[state];
    light.value = 1;
    if (duration && !reduced) light.value = withRepeat(withTiming(0.48, { duration }), -1, true);
    return () => cancelAnimation(light);
  }, [state, reduced, light]);
  const glow = useAnimatedStyle(() => ({ opacity: light.value }));
  const lamp = {
    height: 3,
    width: 9,
    borderRadius: 3,
    backgroundColor: state === 'interrupted' ? '#b5b5ba' : '#ff883f',
  };
  return (
    <View
      accessible={false}
      style={{
        width: 36,
        height: 36,
        borderRadius: 13,
        backgroundColor: '#18181b',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Animated.View style={[{ flexDirection: 'row', gap: 6 }, glow]}>
        <View style={[lamp, { transform: [{ rotate: '13deg' }] }]} />
        <View style={[lamp, { transform: [{ rotate: '-13deg' }] }]} />
      </Animated.View>
      <View style={{ width: 12, height: 2, marginTop: 5, borderRadius: 2, backgroundColor: '#b84e20' }} />
    </View>
  );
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
