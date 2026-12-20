import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import api from '../lib/api';
import { getSharedSocket } from './useRealtimeSync';
import {
  dashboardClock, dashboardVisibility, mergeCard, sameEvent,
  type CardEvent, type CardKind, type DashboardSnapshot,
} from '../lib/dashboard-cards';

type Snapshot = DashboardSnapshot & { customer: string; received: number };

export function useDashboardCards(customer: string, enabled: boolean, refresh: () => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const requests = useRef(new Set<string>());
  const [wake, tick] = useState(0);

  useEffect(() => {
    setSnapshot(null);
    setPending([]);
  }, [customer]);

  const receive = useCallback((data?: DashboardSnapshot) => {
    const received = performance.now();
    setSnapshot(prev => {
      if (!data || !Number.isFinite(Date.parse(data.serverTime))) return null;
      const previous = prev?.customer === customer ? prev : null;
      return { ...data, customer, ...dashboardClock(previous, data.serverTime, received),
        rejection: mergeCard(previous?.rejection, data.rejection),
        completion: mergeCard(previous?.completion, data.completion) };
    });
  }, [customer]);

  // Anchor the clock to the response, never to the customer's configured time zone or wall clock.
  const current = snapshot?.customer === customer ? snapshot : null;
  const now = current ? Date.parse(current.serverTime) + performance.now() - current.received : NaN;
  const { rejection, completion, deadline } = dashboardVisibility(current, now);
  useEffect(() => {
    if (!enabled || !current || !Number.isFinite(deadline)) return;
    const remaining = deadline - Date.parse(current.serverTime) - (performance.now() - current.received);
    const timer = window.setTimeout(() => tick(n => n + 1), Math.ceil(Math.max(0, remaining)));
    return () => window.clearTimeout(timer);
  }, [enabled, deadline, current, wake]);

  useEffect(() => {
    if (!customer || !enabled) return;
    const resume = () => {
      if (document.hidden) return;
      tick(n => n + 1);
      refresh();
    };
    const socket = getSharedSocket();
    // The initial load already has an authenticated list request in progress.
    let connected = socket.connected;
    const onConnect = () => {
      if (connected) resume();
      connected = true;
    };
    socket.on('connect', onConnect);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    return () => {
      socket.off('connect', onConnect);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
    };
  }, [customer, enabled, refresh]);

  const save = useCallback(async (kind: CardKind, card: CardEvent, action: 'view' | 'dismiss') => {
    const key = [customer, kind, card.id, card.event, action].join('/');
    if (requests.current.has(key)) return false;
    requests.current.add(key);
    if (action === 'dismiss') setPending(keys => [...keys, key]);
    try {
      const config = { headers: { 'Content-Type': 'application/json' }, meta: { suppressErrorToast: true } };
      const { data } = await api.patch<{ card: CardEvent; serverTime: string }>(
        `/bookings/${encodeURIComponent(card.id)}/dashboard-card`, { kind, event: card.event, action }, config
      );
      if (!sameEvent(card, data.card) || !Number.isFinite(Date.parse(data.serverTime)) ||
          (action === 'dismiss' ? !data.card.hidden : !data.card.firstViewedAt && !data.card.hidden)) {
        throw new Error('Invalid dashboard response');
      }
      const received = performance.now();
      setSnapshot(prev => {
        if (prev?.customer !== customer || !sameEvent(prev[kind], card)) return prev;
        return { ...prev, [kind]: mergeCard(prev[kind], data.card), ...dashboardClock(prev, data.serverTime, received) };
      });
      if (action === 'dismiss') toast.success('Dismissed from dashboard');
      return true;
    } catch {
      if (action === 'dismiss') toast.error('Could not dismiss this card. Please try again.');
      else toast.error('Could not save your view. We’ll retry when connected.', { id: 'dashboard-view' });
      refresh();
      return false;
    } finally {
      requests.current.delete(key);
      if (action === 'dismiss') setPending(keys => keys.filter(item => item !== key));
    }
  }, [customer, refresh]);

  const dismiss = (kind: CardKind, card: CardEvent) => () => { void save(kind, card, 'dismiss'); };
  return {
    receive, rejection, completion,
    dismissRejection: rejection && dismiss('rejection', rejection),
    dismissCompletion: completion && dismiss('completion', completion),
    viewing: rejection && !rejection.firstViewedAt ? () => save('rejection', rejection, 'view') : undefined,
    dismissing: (kind: CardKind) => pending.some(key => key.startsWith(`${customer}/${kind}/`)),
  };
}

// Observe the actual mounted element. Backgrounding, scrolling out, a covering
// modal or removal cancels the dwell instead of counting partial views.
export function useRejectionView(element: HTMLElement | null, onViewed?: () => Promise<boolean>) {
  const callback = useRef(onViewed);
  callback.current = onViewed;
  const enabled = Boolean(onViewed);
  useEffect(() => {
    if (!element || !enabled || !('IntersectionObserver' in window)) return;
    let timer: number | undefined;
    let visible = false, stopped = false, saving = false, recorded = false;
    let retry = 1000;
    function schedule() {
      window.clearTimeout(timer);
      if (stopped || recorded || saving || !visible || document.visibilityState !== 'visible' || !navigator.onLine) return;
      timer = window.setTimeout(async () => {
        if (document.visibilityState !== 'visible' || !visible || !element.isConnected || !callback.current) return;
        const rect = element.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
        const visibleHeight = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
        if (visibleHeight < Math.min(rect.height / 2, 100) || !element.contains(document.elementFromPoint(x, y))) return;
        saving = true;
        recorded = await callback.current();
        saving = false;
        if (!recorded && !stopped) {
          retry = Math.min(retry * 4, 60_000);
          schedule();
        }
      }, retry);
    }
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      visible = entry.isIntersecting && (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= 100);
      schedule();
    }, { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] });
    function reconnect() {
      retry = 1000;
      schedule();
    }
    observer.observe(element);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('online', reconnect);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('online', reconnect);
    };
  }, [element, enabled]);
}
