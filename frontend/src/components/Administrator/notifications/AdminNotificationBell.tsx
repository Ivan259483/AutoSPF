import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { SystemNotification } from '@/lib/notification-service';
import { AdminNotificationIcon, NotificationSeverityPill } from './AdminNotificationVisuals';
import {
  getAbsoluteNotificationTime,
  getGroupCount,
  getNotificationActionLabel,
  getNotificationDate,
  getNotificationDateTime,
  getNotificationId,
  getNotificationLink,
  getNotificationSeverity,
  getNotificationSource,
  getRelativeNotificationTime,
  groupNotificationsByTime,
  isNotificationActionRequired,
  matchesFlyoutTab,
  NOTIFICATION_TIME_GROUPS,
  type NotificationFlyoutTab,
} from '@/lib/notification-presentation';
import './admin-notifications.css';

interface AdminNotificationBellProps {
  notifications: SystemNotification[];
  unreadCount?: number;
  onRefresh?: () => Promise<unknown> | unknown;
  onSetRead: (id: string, isRead: boolean) => Promise<unknown> | unknown;
  onMarkAllRead: () => Promise<unknown> | unknown;
  onOpenNotification: (notification: SystemNotification) => Promise<unknown> | unknown;
  onViewAll: () => void;
  onOpenSettings?: () => void;
  className?: string;
  theme?: 'light' | 'dark';
  loading?: boolean;
  error?: string | null;
  onRetry?: () => Promise<unknown> | unknown;
  contentClassName?: string;
  onOpenChange?: (open: boolean) => void;
  /** 'preview' renders the streamlined Admin header popover (latest 5, no tabs). */
  variant?: 'default' | 'preview';
  maxItems?: number;
  /** True when the user is currently on the full Notifications page. */
  isActive?: boolean;
  /** Unresolved critical count for urgent cue & header summary in preview mode. */
  criticalCount?: number;
  /** Unresolved action-required count for urgent cue & header summary in preview mode. */
  actionRequiredCount?: number;
  /** Closing trigger value (e.g. current pathname + search) to close on route change. */
  closeSignal?: string;
}

const FLYOUT_TABS: Array<{ id: NotificationFlyoutTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'action', label: 'Action Required' },
  { id: 'system', label: 'System' },
];

function mutationFailed(result: unknown): boolean {
  return result === false || Boolean(
    result && typeof result === 'object' && 'success' in result && !(result as { success?: boolean }).success,
  );
}

export default function AdminNotificationBell({
  notifications,
  unreadCount: unreadCountProp,
  onRefresh,
  onSetRead,
  onMarkAllRead,
  onOpenNotification,
  onViewAll,
  onOpenSettings,
  className = '',
  theme = 'light',
  loading = false,
  error = null,
  onRetry,
  contentClassName = '',
  onOpenChange,
  variant = 'default',
  maxItems,
  isActive = false,
  criticalCount,
  actionRequiredCount,
  closeSignal,
}: AdminNotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<NotificationFlyoutTab>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [announcement, setAnnouncement] = useState('');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastCloseSignalRef = useRef(closeSignal);

  const isPreview = variant === 'preview';
  const itemLimit = maxItems ?? (isPreview ? 5 : 20);
  const retryHandler = onRetry || onRefresh;

  useEffect(() => {
    if (closeSignal === lastCloseSignalRef.current) return;
    lastCloseSignalRef.current = closeSignal;
    setOpen(false);
  }, [closeSignal]);

  const unreadCount = unreadCountProp ?? notifications.filter((item) => !item.isRead).length;
  const hasUnreadCritical = notifications.some(
    (item) => !item.isRead && getNotificationSeverity(item) === 'critical',
  );
  const resolvedCriticalCount = useMemo(
    () => criticalCount ?? notifications.filter(
      (item) => !item.isResolved && getNotificationSeverity(item) === 'critical',
    ).length,
    [criticalCount, notifications],
  );
  const resolvedActionRequiredCount = useMemo(
    () => actionRequiredCount ?? notifications.filter(
      (item) => !item.isResolved && isNotificationActionRequired(item),
    ).length,
    [actionRequiredCount, notifications],
  );
  const urgentParts = useMemo(() => {
    const parts: string[] = [];
    if (resolvedCriticalCount > 0) parts.push(`${resolvedCriticalCount.toLocaleString()} critical`);
    if (resolvedActionRequiredCount > 0) {
      parts.push(`${resolvedActionRequiredCount.toLocaleString()} action required`);
    }
    return parts;
  }, [resolvedActionRequiredCount, resolvedCriticalCount]);
  const showUrgentDot = isPreview && unreadCount === 0 && urgentParts.length > 0;
  const triggerAriaLabel = unreadCount > 0
    ? `Notifications, ${unreadCount} unread`
    : showUrgentDot
      ? `Notifications, all read, ${urgentParts.join(', ')}`
      : 'Notifications';

  const tabCounts = useMemo(() => ({
    all: notifications.length,
    unread: notifications.filter((item) => !item.isRead).length,
    action: notifications.filter(isNotificationActionRequired).length,
    system: notifications.filter((item) => matchesFlyoutTab(item, 'system')).length,
  }), [notifications]);

  const visibleNotifications = useMemo(() => {
    if (isPreview) {
      return [...notifications]
        .sort((a, b) => getNotificationDate(b).getTime() - getNotificationDate(a).getTime())
        .slice(0, itemLimit);
    }
    return notifications.filter((item) => matchesFlyoutTab(item, activeTab)).slice(0, itemLimit);
  }, [activeTab, isPreview, itemLimit, notifications]);
  const groupedNotifications = useMemo(
    () => (isPreview ? { Now: [], Today: [], Earlier: [] } : groupNotificationsByTime(visibleNotifications)),
    [isPreview, visibleNotifications],
  );

  const handleOpenChange = async (nextOpen: boolean) => {
    setOpen(nextOpen);
    onOpenChange?.(nextOpen);
    if (!nextOpen || !onRefresh) return;
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSetRead = async (notification: SystemNotification, isRead: boolean) => {
    const id = getNotificationId(notification);
    if (!id || pendingIds.has(id)) return;
    setPendingIds((current) => new Set(current).add(id));
    try {
      const result = await onSetRead(id, isRead);
      if (mutationFailed(result)) {
        setAnnouncement('Notification status could not be updated.');
        return;
      }
      setAnnouncement(`Notification marked as ${isRead ? 'read' : 'unread'}.`);
    } finally {
      setPendingIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  };

  const handleOpenNotification = async (notification: SystemNotification) => {
    const result = await onOpenNotification(notification);
    if (result === false) return;
    setOpen(false);
  };

  const handleMarkAll = async () => {
    if (isMarkingAll || unreadCount === 0) return;
    setIsMarkingAll(true);
    try {
      const result = await onMarkAllRead();
      setAnnouncement(
        mutationFailed(result)
          ? 'Notifications could not be updated.'
          : 'All notifications marked as read.',
      );
    } finally {
      setIsMarkingAll(false);
    }
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    let nextIndex = index;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + FLYOUT_TABS.length) % FLYOUT_TABS.length;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % FLYOUT_TABS.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = FLYOUT_TABS.length - 1;
    setActiveTab(FLYOUT_TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`anc-bell-trigger anc-theme--${theme} ${hasUnreadCritical ? 'has-critical' : ''} ${isActive ? 'is-active' : ''} ${className}`.trim()}
          aria-label={triggerAriaLabel}
          title={showUrgentDot ? `${urgentParts.join(' · ')} (unresolved)` : undefined}
          data-active={isActive ? 'true' : undefined}
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <Bell size={18} strokeWidth={1.8} aria-hidden />
          {unreadCount > 0 ? (
            <span className="anc-bell-badge" aria-hidden>
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          ) : showUrgentDot ? (
            <span
              className={`anc-bell-urgent-dot ${resolvedCriticalCount > 0 ? 'is-critical' : 'is-warning'}`}
              aria-hidden
            />
          ) : null}
          {hasUnreadCritical ? <span className="anc-bell-critical-ring" aria-hidden /> : null}
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={10}
        collisionPadding={12}
        className={`anc-flyout anc-theme--${theme} ${isPreview ? 'anc-flyout--preview' : ''} ${contentClassName}`.trim()}
        role="dialog"
        aria-labelledby="anc-flyout-title"
        aria-describedby="anc-flyout-summary"
      >
        <span className="anc-sr-only" aria-live="polite">{announcement}</span>

        <header className="anc-flyout-header">
          <div className="anc-flyout-header-text">
            <div className="anc-flyout-heading-row">
              <h2 id="anc-flyout-title">Notifications</h2>
              {isRefreshing && notifications.length > 0 ? <LoaderCircle className="anc-spin" size={14} aria-label="Refreshing" /> : null}
            </div>
            <p id="anc-flyout-summary">
              {isPreview ? (
                <>
                  <span>
                    {unreadCount > 0
                      ? `${unreadCount.toLocaleString()} unread`
                      : urgentParts.length > 0
                        ? 'All read'
                        : 'All caught up'}
                  </span>
                  {urgentParts.length > 0 ? (
                    <>
                      <span aria-hidden> · </span>
                      <span className={`anc-summary-urgent ${resolvedCriticalCount > 0 ? 'anc-summary-urgent--critical' : 'anc-summary-urgent--warning'}`}>
                        {urgentParts.join(' · ')}
                      </span>
                    </>
                  ) : null}
                </>
              ) : (
                unreadCount > 0 ? `${unreadCount.toLocaleString()} unread updates` : 'You’re all caught up'
              )}
            </p>
          </div>
          <button
            type="button"
            className="anc-text-action"
            onClick={handleMarkAll}
            disabled={unreadCount === 0 || isMarkingAll}
            aria-label="Mark all read"
            title="Mark all read"
          >
            {isMarkingAll
              ? <LoaderCircle className="anc-spin" size={14} aria-hidden />
              : <CheckCheck size={15} aria-hidden />}
            <span>{isMarkingAll ? 'Marking…' : 'Mark all read'}</span>
          </button>
        </header>

        {!isPreview ? (
          <div className="anc-flyout-tabs" role="tablist" aria-label="Notification filters">
            {FLYOUT_TABS.map((tab, index) => (
              <button
                key={tab.id}
                ref={(node) => { tabRefs.current[index] = node; }}
                type="button"
                role="tab"
                id={`anc-tab-${tab.id}`}
                aria-selected={activeTab === tab.id}
                aria-controls="anc-flyout-tabpanel"
                tabIndex={activeTab === tab.id ? 0 : -1}
                className={activeTab === tab.id ? 'is-active' : ''}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                <span>{tab.label}</span>
                {tabCounts[tab.id] > 0 ? <small>{tabCounts[tab.id] > 99 ? '99+' : tabCounts[tab.id]}</small> : null}
              </button>
            ))}
          </div>
        ) : null}

        <div
          id={isPreview ? 'anc-flyout-preview-list' : 'anc-flyout-tabpanel'}
          role={isPreview ? 'region' : 'tabpanel'}
          aria-labelledby={isPreview ? 'anc-flyout-title' : `anc-tab-${activeTab}`}
          className="anc-flyout-list"
        >
          {error && notifications.length > 0 ? (
            <div className="anc-flyout-inline-error" role="status">
              <span>Showing saved updates. Refresh failed.</span>
              {retryHandler ? (
                <button type="button" onClick={() => { void retryHandler(); }}>
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}
          {loading && notifications.length === 0 ? (
            <div className="anc-flyout-skeleton" role="status" aria-label="Loading notifications">
              {[0, 1, 2, 3].map((item) => (
                <div key={item} className="anc-flyout-skeleton-row">
                  <span className="anc-flyout-skeleton-icon" />
                  <span className="anc-flyout-skeleton-lines">
                    <span className="is-title" />
                    <span className="is-body" />
                    <span className="is-meta" />
                  </span>
                </div>
              ))}
            </div>
          ) : error && notifications.length === 0 ? (
            <div className="anc-empty anc-empty--flyout" role="alert">
              <span className="anc-empty-icon anc-empty-icon--error"><Bell size={22} aria-hidden /></span>
              <strong>Notifications couldn&apos;t be loaded</strong>
              <p>{error}</p>
              {retryHandler ? (
                <button type="button" className="anc-quick-action" onClick={() => { void retryHandler(); }}>
                  <RefreshCw size={13} aria-hidden />
                  Try again
                </button>
              ) : null}
            </div>
          ) : visibleNotifications.length === 0 ? (
            <div className="anc-empty anc-empty--flyout">
              <span className="anc-empty-icon"><Check size={22} aria-hidden /></span>
              <strong>{isPreview ? 'All caught up' : activeTab === 'all' ? 'You’re all caught up' : 'No notifications here'}</strong>
              <p>{isPreview ? 'No notifications yet.' : activeTab === 'all' ? 'No notifications need your attention right now.' : `There are no ${FLYOUT_TABS.find((tab) => tab.id === activeTab)?.label.toLowerCase()} notifications.`}</p>
            </div>
          ) : isPreview ? (
            <div className="anc-preview-list">
              {visibleNotifications.map((notification) => {
                const id = getNotificationId(notification);
                const severity = getNotificationSeverity(notification);
                const groupCount = getGroupCount(notification);
                const isPending = pendingIds.has(id);
                const hasContextualAction = Boolean(
                  notification.action?.label?.trim() || getNotificationLink(notification),
                );
                return (
                  <article
                    key={id}
                    className={`anc-flyout-item anc-flyout-item--preview ${notification.isRead ? 'is-read' : 'is-unread'} anc-notification--${severity}`}
                    onClick={() => { void handleOpenNotification(notification); }}
                  >
                    <AdminNotificationIcon notification={notification} />
                    <div className="anc-flyout-item-content">
                      <div className="anc-flyout-item-title-row">
                        <button
                          type="button"
                          className="anc-flyout-title-button"
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleOpenNotification(notification);
                          }}
                        >
                          {notification.title}
                        </button>
                        {!notification.isRead ? <span className="anc-unread-dot" aria-label="Unread" /> : null}
                      </div>
                      <p>{notification.message}</p>
                      <div className="anc-item-meta">
                        <span>{getNotificationSource(notification)}</span>
                        <span aria-hidden>•</span>
                        <time
                          dateTime={getNotificationDateTime(notification)}
                          title={getAbsoluteNotificationTime(notification)}
                        >
                          {getRelativeNotificationTime(notification)}
                        </time>
                      </div>
                      <div className="anc-item-actions anc-item-actions--preview">
                        <NotificationSeverityPill severity={severity} />
                        {groupCount > 1 ? <span className="anc-group-count">{groupCount} related</span> : null}
                        {hasContextualAction ? (
                          <button
                            type="button"
                            className="anc-quick-action"
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleOpenNotification(notification);
                            }}
                          >
                            {getNotificationActionLabel(notification)}
                            <ExternalLink size={12} aria-hidden />
                          </button>
                        ) : null}
                        {!notification.isResolved ? (
                          <button
                            type="button"
                            className="anc-preview-read-btn"
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleSetRead(notification, !notification.isRead);
                            }}
                            disabled={isPending}
                            aria-label={`Mark “${notification.title}” as ${notification.isRead ? 'unread' : 'read'}`}
                          >
                            {isPending ? <LoaderCircle className="anc-spin" size={11} aria-hidden /> : null}
                            {notification.isRead ? 'Mark unread' : 'Mark read'}
                          </button>
                        ) : (
                          <span className="anc-preview-resolved">Resolved</span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            NOTIFICATION_TIME_GROUPS.map((group) => {
              const groupItems = groupedNotifications[group];
              if (groupItems.length === 0) return null;
              return (
                <section key={group} className="anc-time-group" aria-labelledby={`anc-time-${group.toLowerCase()}`}>
                  <h3 id={`anc-time-${group.toLowerCase()}`}>{group}</h3>
                  <div>
                    {groupItems.map((notification) => {
                      const id = getNotificationId(notification);
                      const severity = getNotificationSeverity(notification);
                      const groupCount = getGroupCount(notification);
                      const isPending = pendingIds.has(id);
                      return (
                        <article
                          key={id}
                          className={`anc-flyout-item ${notification.isRead ? 'is-read' : 'is-unread'} anc-notification--${severity}`}
                        >
                          <AdminNotificationIcon notification={notification} />
                          <div className="anc-flyout-item-content">
                            <div className="anc-flyout-item-title-row">
                              <button
                                type="button"
                                className="anc-flyout-title-button"
                                onClick={() => handleOpenNotification(notification)}
                              >
                                {notification.title}
                              </button>
                              {!notification.isRead ? <span className="anc-unread-dot" aria-label="Unread" /> : null}
                            </div>
                            <p>{notification.message}</p>
                            <div className="anc-item-meta">
                              <span>{getNotificationSource(notification)}</span>
                              <span aria-hidden>•</span>
                              <time
                                dateTime={getNotificationDateTime(notification)}
                                title={getAbsoluteNotificationTime(notification)}
                              >
                                {getRelativeNotificationTime(notification)}
                              </time>
                            </div>
                            <div className="anc-item-actions">
                              <NotificationSeverityPill severity={severity} />
                              {groupCount > 1 ? <span className="anc-group-count">{groupCount} related</span> : null}
                              <button
                                type="button"
                                className="anc-quick-action"
                                onClick={() => handleOpenNotification(notification)}
                              >
                                {getNotificationActionLabel(notification)}
                                <ExternalLink size={12} aria-hidden />
                              </button>
                            </div>
                          </div>
                          {!notification.isResolved ? (
                            <button
                              type="button"
                              className="anc-read-toggle"
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleSetRead(notification, !notification.isRead);
                              }}
                              disabled={isPending}
                              aria-label={`Mark “${notification.title}” as ${notification.isRead ? 'unread' : 'read'}`}
                              title={notification.isRead ? 'Mark as unread' : 'Mark as read'}
                            >
                              {isPending
                                ? <LoaderCircle className="anc-spin" size={14} aria-hidden />
                                : notification.isRead
                                  ? <span className="anc-read-hollow" aria-hidden />
                                  : <Check size={14} aria-hidden />}
                            </button>
                          ) : <span className="anc-read-toggle" aria-label="Resolved notification"><Check size={14} aria-hidden /></span>}
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>

        <footer className="anc-flyout-footer">
          {onOpenSettings ? (
            <button
              type="button"
              className="anc-footer-secondary"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
            >
              <Settings2 size={15} aria-hidden />
              Settings
            </button>
          ) : <span />}
          <button
            type="button"
            className="anc-view-all"
            onClick={() => {
              setOpen(false);
              onViewAll();
            }}
          >
            View all notifications
            <ArrowRight size={15} aria-hidden />
          </button>
        </footer>
      </PopoverContent>
    </Popover>
  );
}
