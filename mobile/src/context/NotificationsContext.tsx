import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/context/AuthContext';
import { isCustomerRole } from '@/services/api/roles';
import {
  normalizeNotification,
  notificationService,
} from '@/services/api/notificationService';
import type { NotificationPage, NotificationRecord } from '@/services/api/types';
import { getApiErrorMessage } from '@/services/api/client';
import { getSharedSocket } from '@/hooks/useRealtimeSync';
import { subscribeToPushNotificationRefresh } from '@/utils/notificationEvents';

const PAGE_SIZE = 20;

type NotificationsContextValue = {
  notifications: NotificationRecord[];
  unreadCount: number;
  importantUnread: number;
  promotionUnread: number;
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  markingAllRead: boolean;
  error: string | null;
  hasNextPage: boolean;
  refreshNotifications: () => Promise<void>;
  loadMore: () => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  setReadState: (id: string, isRead: boolean) => Promise<void>;
  clearNotification: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
};

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

const emptyPagination: NotificationPage['pagination'] = {
  page: 0,
  limit: PAGE_SIZE,
  total: 0,
  pages: 0,
  hasNextPage: false,
  hasPreviousPage: false,
};

function mergeUnique(
  current: NotificationRecord[],
  incoming: NotificationRecord[]
): NotificationRecord[] {
  const rows = new Map(current.map((notification) => [notification.id, notification]));
  incoming.forEach((notification) => rows.set(notification.id, notification));
  return [...rows.values()].sort((a, b) => {
    const aTime = new Date(a.createdAt || 0).getTime();
    const bTime = new Date(b.createdAt || 0).getTime();
    return bTime - aTime;
  });
}

// Keep page snapshots and writes in request order. Repeated taps share the
// same promise, and a refresh requested during a write reads its final state.
function createInboxRequests(customerId: string) {
  let tail = Promise.resolve();
  let running: Promise<void> | undefined;
  const pending = new Map<string, Promise<void>>();
  return {
    customerId,
    run(key: string, work: () => Promise<void>, afterCurrent = false) {
      const existing = pending.get(key);
      if (existing && !(afterCurrent && existing === running)) return existing;
      const task = tail.then(() => {
        running = task;
        return work();
      }).finally(() => {
        running = undefined;
        if (pending.get(key) === task) pending.delete(key);
      });
      pending.set(key, task);
      tail = task.catch(() => {});
      return task;
    },
    hasPending: () => pending.size > 0,
  };
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  const enabled = Boolean(profile?.id && isCustomerRole(profile.role));
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [promotionUnread, setPromotionUnread] = useState(0);
  const [pagination, setPagination] = useState(emptyPagination);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const records = useRef(new Map<string, NotificationRecord>());
  const appStateRef = useRef(AppState.currentState);
  const customerId = enabled ? String(profile?.id || '') : '';
  const requests = useMemo(() => createInboxRequests(customerId), [customerId]);
  const session = useRef<typeof requests | null>(null);
  const nextPage = useRef(0);
  useLayoutEffect(() => {
    session.current = requests;
    records.current.clear();
    nextPage.current = 0;
    return () => { session.current = null; };
  }, [requests]);

  const applyPage = useCallback((page: NotificationPage, replace: boolean) => {
    const next = mergeUnique(replace ? [] : [...records.current.values()], page.notifications);
    records.current = new Map(next.map(row => [row.id, row]));
    setNotifications(next);
    setUnreadCount(page.unreadCount);
    setPromotionUnread(Number(page.facets.unreadCategories.promotion || 0));
    nextPage.current = page.pagination.hasNextPage ? page.pagination.page + 1 : 0;
    setPagination(page.pagination);
    setError(null);
  }, []);

  const refreshNotifications = useCallback(async (afterCurrent = false) => {
    if (!enabled) return;
    return requests.run('refresh', async () => {
      if (session.current !== requests) return;
      const hasRows = records.current.size > 0;
      setRefreshing(hasRows);
      setLoading(!hasRows);
      try {
        const page = await notificationService.getNotifications(1, PAGE_SIZE);
        if (session.current === requests) applyPage(page, true);
      } catch (refreshError) {
        if (session.current === requests) {
          setError(getApiErrorMessage(refreshError, 'Unable to load notifications.'));
        }
      } finally {
        if (session.current === requests) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }, afterCurrent);
  }, [applyPage, enabled, requests]);

  const loadMore = useCallback(async () => {
    if (!enabled || !nextPage.current) return;
    return requests.run('more', async () => {
      if (session.current !== requests || !nextPage.current) return;
      setLoadingMore(true);
      try {
        const page = await notificationService.getNotifications(nextPage.current, PAGE_SIZE);
        if (session.current === requests) applyPage(page, false);
      } catch (loadError) {
        if (session.current === requests) {
          setError(getApiErrorMessage(loadError, 'Unable to load more notifications.'));
        }
      } finally {
        if (session.current === requests) setLoadingMore(false);
      }
    });
  }, [applyPage, enabled, requests]);

  const ingestRealtime = useCallback((raw: unknown) => {
    if (!requests.customerId || session.current !== requests) return;
    const notification = normalizeNotification(raw);
    if (!notification.id) return;
    const payloadCustomerId = String(
      notification.metadata?.customerId || notification.data?.customerId || ''
    );
    if (payloadCustomerId && payloadCustomerId !== requests.customerId) return;
    // A socket payload can predate a write or an outstanding page snapshot.
    // Reconcile with a fresh page after the pending requests settle.
    if (requests.hasPending()) {
      void refreshNotifications(true);
      return;
    }
    const previousState = records.current.get(notification.id);
    records.current.set(notification.id, notification);

    if (previousState) {
      setNotifications((current) =>
        current.map((row) => (row.id === notification.id ? notification : row))
      );
      if (previousState.isRead && !notification.isRead) {
        setUnreadCount((count) => count + 1);
        if (notification.category === 'promotion') setPromotionUnread((count) => count + 1);
      } else if (!previousState.isRead && notification.isRead) {
        setUnreadCount((count) => Math.max(0, count - 1));
        if (previousState.category === 'promotion') {
          setPromotionUnread((count) => Math.max(0, count - 1));
        }
      } else if (!notification.isRead && previousState.category !== notification.category) {
        if (previousState.category === 'promotion') {
          setPromotionUnread((count) => Math.max(0, count - 1));
        } else if (notification.category === 'promotion') {
          setPromotionUnread((count) => count + 1);
        }
      }
      return;
    }

    setNotifications((current) => mergeUnique(current, [notification]));
    if (!notification.isRead) {
      setUnreadCount((count) => count + 1);
      if (notification.category === 'promotion') {
        setPromotionUnread((count) => count + 1);
      }
    }
  }, [refreshNotifications, requests]);

  const setReadState = useCallback((id: string, isRead: boolean) => (
    requests.run(`read:${id}:${isRead}`, async () => {
      const row = records.current.get(id);
      if (session.current !== requests || row?.isRead === isRead) return;
      const count = await notificationService.setReadState(id, isRead);
      if (session.current !== requests) return;
      setUnreadCount(count);
      // A refresh can evict a paginated row while its action is queued.
      if (!row) {
        void refreshNotifications();
        return;
      }
      const updated = { ...row, isRead };
      records.current.set(id, updated);
      setNotifications(rows => rows.map(item => item.id === id ? updated : item));
      const delta = isRead ? -1 : 1;
      if (row.category === 'promotion') setPromotionUnread(count => Math.max(0, count + delta));
    })
  ), [refreshNotifications, requests]);

  const markAsRead = useCallback((id: string) => setReadState(id, true), [setReadState]);

  const clearNotification = useCallback((id: string) => (
    requests.run(`remove:${id}`, async () => {
      const row = records.current.get(id);
      if (session.current !== requests) return;
      const count = await notificationService.clearNotification(id);
      if (session.current !== requests) return;
      records.current.delete(id);
      setNotifications(rows => rows.filter(item => item.id !== id));
      setUnreadCount(count);
      if (!row) void refreshNotifications();
      else if (!row.isRead && row.category === 'promotion') {
        setPromotionUnread(count => Math.max(0, count - 1));
      }
    })
  ), [refreshNotifications, requests]);

  const markAllAsRead = useCallback(async () => {
    if (unreadCount === 0) return;
    setMarkingAllRead(true);
    try {
      await requests.run('all', async () => {
        if (session.current !== requests) return;
        const serverUnreadCount = await notificationService.markAllAsRead();
        if (session.current !== requests) return;
        const rows = mergeUnique([], [...records.current.values()]).map(row => row.isRead ? row : { ...row, isRead: true });
        records.current = new Map(rows.map(row => [row.id, row]));
        setNotifications(rows);
        setUnreadCount(serverUnreadCount);
        setPromotionUnread(0);
        if (serverUnreadCount > 0) void refreshNotifications();
      });
    } finally {
      if (session.current === requests) setMarkingAllRead(false);
    }
  }, [requests, refreshNotifications, unreadCount]);

  const [previousRequests, setPreviousRequests] = useState(requests);
  if (previousRequests !== requests) {
    setPreviousRequests(requests);
    setNotifications([]);
    setUnreadCount(0);
    setPromotionUnread(0);
    setPagination(emptyPagination);
    setError(null);
    setRefreshing(false);
    setLoadingMore(false);
    setMarkingAllRead(false);
    setLoading(enabled);
  }

  useEffect(() => {
    if (enabled) void refreshNotifications();
  }, [enabled, refreshNotifications]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let socketCleanup: (() => void) | null = null;

    void getSharedSocket().then((socket) => {
      if (cancelled) return;
      const onConnect = () => void refreshNotifications();
      socket.on('notification:new', ingestRealtime);
      socket.on('notification:customer', ingestRealtime);
      socket.on('connect', onConnect);
      socketCleanup = () => {
        socket.off('notification:new', ingestRealtime);
        socket.off('notification:customer', ingestRealtime);
        socket.off('connect', onConnect);
      };
    });

    return () => {
      cancelled = true;
      socketCleanup?.();
    };
  }, [enabled, ingestRealtime, refreshNotifications]);

  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasBackground = appStateRef.current === 'inactive' || appStateRef.current === 'background';
      appStateRef.current = nextState;
      if (wasBackground && nextState === 'active') void refreshNotifications();
    });
    const unsubscribePush = subscribeToPushNotificationRefresh(() => {
      void refreshNotifications();
    });
    return () => {
      subscription.remove();
      unsubscribePush();
    };
  }, [enabled, refreshNotifications]);

  const value = useMemo<NotificationsContextValue>(() => ({
    notifications,
    unreadCount,
    importantUnread: Math.max(0, unreadCount - promotionUnread),
    promotionUnread,
    loading,
    refreshing,
    loadingMore,
    markingAllRead,
    error,
    hasNextPage: pagination.hasNextPage,
    refreshNotifications,
    loadMore,
    markAsRead,
    setReadState,
    clearNotification,
    markAllAsRead,
  }), [
    error,
    loadMore,
    loading,
    loadingMore,
    clearNotification,
    markAllAsRead,
    markAsRead,
    setReadState,
    markingAllRead,
    notifications,
    pagination.hasNextPage,
    promotionUnread,
    refreshNotifications,
    refreshing,
    unreadCount,
  ]);

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext);
  if (!context) throw new Error('useNotifications must be used inside NotificationsProvider.');
  return context;
}

export function useOptionalNotifications(): NotificationsContextValue | null {
  return useContext(NotificationsContext);
}
