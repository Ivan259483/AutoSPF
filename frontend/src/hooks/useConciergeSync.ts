import { useCallback, useEffect, useRef, useState } from 'react';
import { getSharedSocket } from './useRealtimeSync';
import { getChatGuestKey } from '@/lib/chat-threads';

export function useConciergeSync(
  id: string | null,
  staff: boolean,
  refresh: (event: string) => void,
  enabled = true,
) {
  const [typing, setTyping] = useState(false);
  const [offline, setOffline] = useState(false);
  const handler = useRef(refresh);
  const last = useRef(0);
  useEffect(() => {
    handler.current = refresh;
  }, [refresh]);
  useEffect(() => {
    setTyping(false);
    if (!enabled) return;
    const socket = getSharedSocket();
    let expires: number;
    let timer: number;
    const changed = (data: { conversationId: string; event: string }) => {
      if (!staff && data.conversationId !== id) return;
      if (['sales', 'customer', 'transfer', 'resolved', 'cancel'].includes(data.event)) setTyping(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => handler.current(data.event), 100);
    };
    const subscribe = () => {
      setOffline(false);
      if (id)
        socket.emit('chat:subscribe', {
          conversationId: id,
          ...(!staff ? { guestKey: getChatGuestKey() } : {}),
        });
    };
    const connect = () => {
      subscribe();
      handler.current('sync');
    };
    const disconnect = () => {
      setOffline(true);
      setTyping(false);
    };
    const onTyping = (event: { conversationId: string; sender: string; active: boolean }) => {
      if (event.conversationId !== id || event.sender !== (staff ? 'user' : 'sales')) return;
      clearTimeout(expires);
      setTyping(event.active);
      expires = window.setTimeout(() => setTyping(false), 3500);
    };
    if (socket.connected) subscribe();
    socket
      .on('connect', connect)
      .on('disconnect', disconnect)
      .on('chat:changed', changed)
      .on('chat:typing', onTyping);
    return () => {
      if (socket.connected && id) socket.emit('chat:unsubscribe', id);
      socket
        .off('connect', connect)
        .off('disconnect', disconnect)
        .off('chat:changed', changed)
        .off('chat:typing', onTyping);
      clearTimeout(timer);
      clearTimeout(expires);
    };
  }, [id, staff, enabled]);
  const signal = useCallback(
    (text: string) => {
      if (!id || !enabled || (text && Date.now() - last.current < 1200)) return;
      last.current = Date.now();
      getSharedSocket().volatile.emit('chat:typing', {
        conversationId: id,
        active: !!text,
        ...(!staff ? { guestKey: getChatGuestKey() } : {}),
      });
    },
    [id, staff, enabled],
  );
  return { typing, signal, offline };
}
