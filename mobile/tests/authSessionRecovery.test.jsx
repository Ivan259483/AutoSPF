import { beforeEach, expect, jest, test } from '@jest/globals';
import React from 'react';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { authService } from '@/services/api/authService';
import { authStorage } from '@/services/storage/authStorage';
import { clearQueue } from '@/services/offlineQueue';

const mockQueryClient = { clear: jest.fn() };
let mockFirebaseUser;
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }));
jest.mock('@react-native-async-storage/async-storage', () => ({ multiRemove: jest.fn() }));
jest.mock('@/config/firebase', () => ({ auth: {} }));
jest.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth, callback) => {
    void callback(mockFirebaseUser);
    return () => {};
  },
}));
jest.mock('@/services/api/client', () => ({
  clearApiCache: jest.fn(), setAuthInvalidHandler: jest.fn(), getApiErrorMessage: error => error.message,
}));
jest.mock('@/features/ai-scan/scanStore', () => ({ aiScanStore: { reset: jest.fn() } }));
jest.mock('@/services/offlineQueue', () => ({ clearQueue: jest.fn() }));
jest.mock('@/services/storage/authStorage', () => ({
  authStorage: {
    getToken: jest.fn(), getPendingLoginOtp: jest.fn(), isLoginOtpVerified: jest.fn(),
    clearPendingLoginOtp: jest.fn(),
  },
}));
jest.mock('@/services/api/authService', () => ({
  authService: {
    restoreStoredSession: jest.fn(), bootstrapFromFirebaseUser: jest.fn(),
    clearLocalSession: jest.fn(), signOut: jest.fn(),
  },
}));

const storedSession = {
  token: 'fixture-token',
  backendUser: { id: 'customer-1', role: 'customer', email: 'fixture@example.test' },
};
const httpError = (status, code) => Object.assign(new Error('fixture response'), { response: { status, data: { code } } });

function SessionProbe() {
  const auth = useAuth();
  return (
    <>
      <Text>{!auth.initialized ? 'Restoring' : auth.sessionRestoreUnavailable ? 'Retry required' :
        auth.token ? 'Authorized' : auth.pendingLoginOtp ? 'Verify OTP' : 'Signed out'}</Text>
      <Pressable onPress={auth.retrySessionRestore}><Text>Try again</Text></Pressable>
      <Pressable onPress={auth.refreshProfile}><Text>Refresh profile</Text></Pressable>
    </>
  );
}
const fixture = () => render(<AuthProvider><SessionProbe /></AuthProvider>);

beforeEach(() => {
  jest.resetAllMocks();
  mockFirebaseUser = null;
  authStorage.getToken.mockResolvedValue(storedSession.token);
  authStorage.isLoginOtpVerified.mockResolvedValue(true);
  authService.restoreStoredSession.mockResolvedValue(storedSession);
  authService.bootstrapFromFirebaseUser.mockResolvedValue(storedSession);
});

test.each([
  new Error('Network Error'),
  httpError(500),
  httpError(503),
  httpError(403, 'SYSTEM_WRITE_LOCKED'),
])('stores the session through an unavailable or blocked validation and requires a successful retry', async error => {
  authService.restoreStoredSession.mockRejectedValueOnce(error);
  await fixture();
  expect(await screen.findByText('Retry required')).toBeVisible();
  expect(screen.queryByText('Authorized')).toBeNull();
  expect(authService.clearLocalSession).not.toHaveBeenCalled();
  expect(clearQueue).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Try again'));
  expect(await screen.findByText('Authorized')).toBeVisible();
  expect(authService.restoreStoredSession).toHaveBeenCalledTimes(2);
});

test.each([[401, 'TOKEN_EXPIRED'], [403, 'ACCOUNT_INACTIVE'], [403, 'MOBILE_CUSTOMER_ONLY']])
('a definitive %s %s clears credentials and the offline queue', async (status, code) => {
  authService.restoreStoredSession.mockRejectedValueOnce(httpError(status, code));
  await fixture();
  expect(await screen.findByText('Signed out')).toBeVisible();
  expect(authService.clearLocalSession).toHaveBeenCalledTimes(1);
  expect(clearQueue).toHaveBeenCalledTimes(1);
});

test('a temporary profile refresh failure preserves the already validated session', async () => {
  await fixture();
  expect(await screen.findByText('Authorized')).toBeVisible();
  authService.restoreStoredSession.mockRejectedValueOnce(new Error('Network Error'));
  await fireEvent.press(screen.getByText('Refresh profile'));
  expect(screen.getByText('Authorized')).toBeVisible();
  expect(authService.signOut).not.toHaveBeenCalled();
  expect(clearQueue).not.toHaveBeenCalled();
});

test('Firebase restoration also waits for a successful backend check', async () => {
  mockFirebaseUser = { uid: 'fixture-firebase' };
  authService.bootstrapFromFirebaseUser.mockRejectedValueOnce(httpError(503));
  await fixture();
  expect(await screen.findByText('Retry required')).toBeVisible();
  expect(clearQueue).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Try again'));
  expect(await screen.findByText('Authorized')).toBeVisible();
});

test('a token without completed email OTP cannot restore protected routes', async () => {
  authStorage.isLoginOtpVerified.mockResolvedValue(false);
  authStorage.getPendingLoginOtp.mockResolvedValue({ challengeExpiresAt: Date.now() + 60000 });
  await act(async () => { await fixture(); });
  await waitFor(() => expect(screen.getByText('Verify OTP')).toBeVisible());
  expect(authService.restoreStoredSession).not.toHaveBeenCalled();
});
