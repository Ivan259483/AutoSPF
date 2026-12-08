import React from 'react';
import { expect, jest, test } from '@jest/globals';
import { Image, StyleSheet } from 'react-native';
import { render, fireEvent, within } from '@testing-library/react-native';
import { DiagnosisPhoto } from '../src/features/ai-scan/components/DiagnosisPhoto';

jest.mock('../src/features/ai-scan/components/PremiumScanner', () => ({
  scannerColors: { orange: '#ff6b35', textMuted: '#ccc' },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.spyOn(Image, 'getSize').mockImplementation(() => {});
const uri = 'file:///inspection.jpg';
const region = (width, height) => ({
  detectedArea: { imageWidth: width, imageHeight: height },
  segmentation: { points: [{ x: 0, y: 0.3 }, { x: 0.65, y: 1 }, { x: 0.8, y: 0.6 }] },
});

test.each([[960, 540], [540, 960], [720, 720]])('fits the entire %i by %i source and toggles its outline', async (width, height) => {
  const damage = region(width, height);
  const screen = await render(<DiagnosisPhoto uri={uri} damage={damage} />);
  const photo = screen.getByTestId('diagnosis-photo');
  await fireEvent(photo, 'load', { nativeEvent: { source: { width, height } } });
  expect(photo.props.resizeMode).toBe('contain');
  expect(StyleSheet.flatten(screen.getByLabelText('Open fullscreen photo').props.style).aspectRatio).toBe(width / height);
  expect(screen.getByTestId('diagnosis-outline')).toBeTruthy();
  await screen.rerender(<DiagnosisPhoto uri={uri} />);
  expect(screen.queryByTestId('diagnosis-outline')).toBeNull();
});

test('suppresses an outline from incompatible legacy dimensions', async () => {
  const screen = await render(<DiagnosisPhoto uri={uri} damage={region(960, 540)} />);
  await fireEvent(screen.getByTestId('diagnosis-photo'), 'load', { nativeEvent: { source: { width: 540, height: 960 } } });
  expect(screen.queryByTestId('diagnosis-outline')).toBeNull();
  expect(screen.getByText(/aligned polygon is unavailable/)).toBeTruthy();
});

test('fullscreen pinch and pan transform the photo and outline together', async () => {
  const screen = await render(<DiagnosisPhoto uri={uri} damage={region(800, 400)} />);
  await fireEvent(screen.getByTestId('diagnosis-photo'), 'load', { nativeEvent: { source: { width: 800, height: 400 } } });
  await fireEvent.press(screen.getByText('View fullscreen'));
  const viewport = screen.getByTestId('zoom-viewport');
  await fireEvent(viewport, 'layout', { nativeEvent: { layout: { width: 400, height: 600 } } });
  const touch = (x) => ({ locationX: x, locationY: 300, pageX: x, pageY: 300 });
  const move = (...xs) => fireEvent(viewport, 'responderMove', { nativeEvent: { touches: xs.map(touch) } });
  await move(150, 250);
  await move(100, 300);
  await move(200);
  await move(235);
  const group = screen.getByTestId('zoom-content');
  expect(StyleSheet.flatten(group.props.style)).toMatchObject({
    width: 400, height: 200, transform: [{ translateX: 35 }, { translateY: 0 }, { scale: 2 }],
  });
  expect(within(group).getByTestId('diagnosis-photo')).toBeTruthy();
  expect(within(group).getByTestId('diagnosis-outline')).toBeTruthy();
  await fireEvent.press(screen.getByText('Close'));
  expect(screen.queryByTestId('zoom-content')).toBeNull();
});
