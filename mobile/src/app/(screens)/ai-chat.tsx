import React from 'react';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import ChatScreen from '@/components/ChatOverlay';
export { ErrorBoundary } from 'expo-router';

/**
 * Opaque router-owned AI assistant screen.
 *
 * Keeping presentation in the root stack prevents iOS sheet detents and the
 * underlying tab screen from bleeding through at different vertical offsets.
 */
export default function AiChatRoute() {
  const { conversationId } = useLocalSearchParams<{ conversationId?: string }>();
  const router = useRouter();

  const handleClose = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/(customer)/settings');
  };

  return (
    <>
      <StatusBar style="dark" />
      <ChatScreen
        key={conversationId}
        initialId={conversationId}
        onClose={handleClose}
        navigate={(destination) => router.push(destination)}
      />
    </>
  );
}
