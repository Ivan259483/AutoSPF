import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Polygon } from 'react-native-svg';
import type { AiScanDamage } from '@/services/api/aiService';
import { scannerColors } from './PremiumScanner';

type Size = { width: number; height: number };
type Transform = { scale: number; x: number; y: number };
const identity = { scale: 1, x: 0, y: 0 };
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

function ZoomPhoto({ aspect, children }: { aspect: number; children: React.ReactNode }) {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [transform, setTransform] = useState<Transform>(identity);
  const current = useRef(identity);
  const last = useRef<{ count: number; x: number; y: number; distance: number } | null>(null);
  const width = Math.min(viewport.width, viewport.height * aspect);
  const height = width / aspect;

  const move = (event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    const a = touches[0];
    if (!a) { last.current = null; return; }
    const b = touches[1] ?? a;
    // This viewport never transforms. Its local focal point remains stable as
    // the shared photo-and-polygon child moves underneath the fingers.
    const point = { count: touches.length, x: (a.locationX + b.locationX - viewport.width) / 2,
      y: (a.locationY + b.locationY - viewport.height) / 2,
      distance: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) };
    const previous = last.current;
    last.current = point;
    if (!previous || previous.count !== point.count) return;
    const old = current.current;
    const scale = previous.distance > 0
      ? Math.max(1, Math.min(6, old.scale * point.distance / previous.distance)) : old.scale;
    const ratio = scale / old.scale;
    current.current = {
      scale,
      x: clamp(point.x - (previous.x - old.x) * ratio, Math.max(0, (width * scale - viewport.width) / 2)),
      y: clamp(point.y - (previous.y - old.y) * ratio, Math.max(0, (height * scale - viewport.height) / 2)),
    };
    setTransform(current.current);
  };

  return <View testID="zoom-viewport" style={styles.viewport} onLayout={({ nativeEvent: { layout } }) => {
    setViewport(layout);
    current.current = identity;
    setTransform(identity);
    last.current = null;
  }} onStartShouldSetResponder={() => true} onResponderGrant={move} onResponderMove={move}
    onResponderRelease={() => { last.current = null; }} onResponderTerminate={() => { last.current = null; }}>
    <View testID="zoom-content" pointerEvents="none" style={{ width, height, transform: [
      { translateX: transform.x }, { translateY: transform.y }, { scale: transform.scale },
    ] }}>{children}</View>
  </View>;
}

export function DiagnosisPhoto({ uri, damage, initialSize }: {
  uri: string; damage?: AiScanDamage; initialSize?: Size;
}) {
  const insets = useSafeAreaInsets();
  const [size, setSize] = useState(initialSize);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    // Native image load events report decoded dimensions. RN Web emits a DOM
    // load event, so read its intrinsic size through the platform image loader.
    if (Platform.OS !== 'web') return;
    let active = true;
    Image.getSize(uri, (width, height) => {
      if (active && width && height) setSize({ width, height });
    }, () => {});
    return () => { active = false; };
  }, [uri]);
  const frame = damage?.detectedArea;
  const aspect = size?.width && size.height ? size.width / size.height : 1;
  const aligned = loaded && size && frame && frame.imageWidth > 1 && frame.imageHeight > 1
    && Math.abs(frame.imageWidth / frame.imageHeight / aspect - 1) <= 2 / Math.min(frame.imageWidth, frame.imageHeight);
  const photo = <>
    <Image testID="diagnosis-photo" source={{ uri }} resizeMode="contain" style={styles.image}
      accessibilityLabel="Inspection source photo"
      onError={() => { setFailed(true); setLoaded(false); }}
      onLoad={event => {
        const source = event.nativeEvent?.source;
        setFailed(false);
        if (source && source.width > 0 && source.height > 0) setSize({ width: source.width, height: source.height });
        setLoaded(true);
      }} />
    {aligned && damage && damage.segmentation.points.length >= 3 &&
      <Svg testID="diagnosis-outline" accessibilityLabel="Detected region outline" pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill}
        viewBox={`0 0 ${frame.imageWidth} ${frame.imageHeight}`} preserveAspectRatio="xMidYMid meet">
        <Polygon points={damage.segmentation.points.map(p =>
          `${p.x * frame.imageWidth},${p.y * frame.imageHeight}`).join(' ')}
          fill="rgba(255,107,53,0.18)" stroke={scannerColors.orange} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </Svg>}
  </>;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Open fullscreen photo"
      style={{ width: '100%', aspectRatio: aspect }} onPress={() => setFullscreen(true)}>{photo}</Pressable>
    {failed ? <Text style={styles.hint}>Source photo unavailable.</Text>
      : <Pressable onPress={() => setFullscreen(true)}><Text style={styles.hint}>View fullscreen</Text></Pressable>}
    {damage && loaded && (!aligned || damage.segmentation.points.length < 3) &&
      <Text style={styles.hint}>An aligned polygon is unavailable for this region.</Text>}
    {fullscreen && <Modal visible animationType="fade" onRequestClose={() => setFullscreen(false)}>
      <View style={[styles.modal, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <Pressable accessibilityRole="button" onPress={() => setFullscreen(false)}><Text style={styles.close}>Close</Text></Pressable>
        <ZoomPhoto aspect={aspect}>{photo}</ZoomPhoto>
        <Text style={styles.hint}>Pinch to zoom · Drag to pan</Text>
      </View>
    </Modal>}
  </>;
}
const styles = StyleSheet.create({
  image: { width: '100%', height: '100%' },
  modal: { flex: 1, backgroundColor: '#060708' },
  viewport: { flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  hint: { color: scannerColors.textMuted, padding: 9, textAlign: 'center' },
  close: { color: scannerColors.orange, fontWeight: '700', padding: 16, textAlign: 'right' },
});
