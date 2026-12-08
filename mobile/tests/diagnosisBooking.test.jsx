import React from 'react';
import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import EstimateScreen from '../src/app/(customer)/scan/estimate';
import ConfirmScreen from '../src/app/(customer)/scan/confirm';
import { aiScanStore } from '../src/features/ai-scan/scanStore';

const mockNavigator = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockNavigator }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@/services/api/aiService', () => ({ recomputeAiScanEstimate: jest.fn() }));
jest.mock('@/services/api/vehicleService', () => ({
  vehicleService: { getMyVehicles: async () => [{ id: 'test-vehicle', year: 2020, make: 'Test', model: 'Vehicle' }] },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/components/ui/PremiumToast', () => ({ Toast: { show: jest.fn() } }));

test('a customer panel note survives same-scan hydration and reaches booking without a price or package', async () => {
  aiScanStore.reset();
  // Replay only the booking fields of the region classified as Scratch / Scuff
  // on audit photo 3. Shape/segmentation are exercised by the viewer tests.
  const damage = { id: 'r1', type: 'Vehicle Damage', damageSubtype: 'Scratch / Scuff',
    component: 'Unknown Vehicle Panel', affectedArea: 'Unknown Vehicle Panel',
    severity: 'unassessed', imageIndex: 0, confidence: 0.585 };
  const scan = { scanId: 'replayed-scan', summary: 'Damage region detected.', damages: [damage],
    noDamageDetected: false, estimate: { reviewRequired: true, lineItems: [], recommendedPackage: null,
      formattedTotal: 'Pending technician inspection', totalEstimate: null } };
  aiScanStore.setScan(scan);
  aiScanStore.reportPanel(damage, 'Rear door');
  aiScanStore.setScan(scan);

  const pricing = await render(<EstimateScreen />);
  expect(pricing.getByText('Estimate pending inspection')).toBeTruthy();
  expect(pricing.queryByText(/₱/)).toBeNull();
  await fireEvent.press(pricing.getByText('Continue to shop review'));
  expect(mockNavigator.push).toHaveBeenCalledWith('/(customer)/scan/confirm');
  await pricing.unmount();

  const review = await render(<ConfirmScreen />);
  await review.findByText('2020 Test Vehicle');
  await fireEvent.press(review.getByText('Continue to booking'));
  await waitFor(() => expect(mockNavigator.replace).toHaveBeenCalled());
  const handoff = mockNavigator.replace.mock.calls[0][0];
  expect(handoff.pathname).toBe('/(customer)/book');
  expect(handoff.params).toMatchObject({ vehicleId: 'test-vehicle', step: '0' });
  expect(handoff.params.pkg).toBeUndefined();
  expect(handoff.params.notes).toContain('Rear door (customer reported)');
  expect(handoff.params.notes).toContain('Pending technician inspection');
  expect(handoff.params.notes).not.toMatch(/₱|SPF 99/);
});
