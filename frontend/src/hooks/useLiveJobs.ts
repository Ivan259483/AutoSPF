import { useEffect, useRef, useState, useCallback } from 'react';
import { OrderService, normalizeBooking } from '@/lib/order-service';
import type { Booking, User } from '@/types';
import { isAdminDashboardRole, isServiceStaffRole, getSafeUserRole } from '@/lib/roles';
import { getSharedSocket } from './useRealtimeSync';

// ── Backup polling interval — socket is primary, this is a true last-resort ──
// 60 s is ample; db_change events handle all live updates with zero HTTP cost.
const SYNC_INTERVAL_MS = 60_000;

/** Shape of a booking:status socket event from the backend (QC stage advances) */
export interface BookingStatusEvent {
    bookingId: string;
    status?: string;
    serviceTrackingStage?: string | null;
    serviceStaffAssignments?: any[];
    trackerStageMedia?: any[];
    paymentStatus?: string;
    customerStatus?: string;
    completedAt?: string | null;
    invoiceId?: string | null;
    posQueueStatus?: string | null;
    /** Backend-owned tracking lifecycle (backend constants/orderLifecycle.js). */
    customerTrackingState?: 'live' | 'completed' | 'cancelled';
    customerTrackingLive?: boolean;
    customerTrackingCompletedAt?: string | null;
    customerReceiptInvoiceId?: string | null;
    customerAssignedTeam?: string;
    updatedAt?: string;
}

export function useLiveJobs(
    user?: User | null,
    /** Called immediately when a booking:status event arrives — use for instant tracker UI update */
    onBookingStatus?: (event: BookingStatusEvent) => void,
    /** Called when a notification:customer event arrives — prepend to notifications list */
    onNotification?: (notif: any) => void,
    /** Called when orderUpdated fires — silent HTTP refresh (no page reload) */
    onOrderRealtimeBump?: () => void,
    /** `pollJobs: false` — socket events only; never fetch or poll the jobs list. */
    options: { pollJobs?: boolean } = {},
) {
    const pollJobs = options.pollJobs !== false;
    const userId = user?.id;
    const alternateUserId = user?._id;
    const userRole = user?.role || '';
    const usesStaffQueue = isServiceStaffRole(userRole) && getSafeUserRole(userRole) !== 'staff_quality_checker';
    const [jobs, setJobs] = useState<Booking[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    // Keep stable refs so socket listeners never capture stale closures
    const onBookingStatusRef = useRef(onBookingStatus);
    const onNotificationRef  = useRef(onNotification);
    const onOrderRealtimeBumpRef = useRef(onOrderRealtimeBump);
    useEffect(() => { onBookingStatusRef.current = onBookingStatus; }, [onBookingStatus]);
    useEffect(() => { onNotificationRef.current  = onNotification;  }, [onNotification]);
    useEffect(() => { onOrderRealtimeBumpRef.current = onOrderRealtimeBump; }, [onOrderRealtimeBump]);

    // ── Shared fetch function — used for initial load + backup poll ───────────
    const fetchJobs = useCallback(async (silent = false) => {
        if (!silent) setIsLoading(true);
        try {
            if (usesStaffQueue) {
                const res = await OrderService.getStaffQueue();
                if (res.success && Array.isArray(res.data)) {
                    setJobs(res.data);
                    return;
                }
            } else {
                const res = await OrderService.getAllOrders({
                    limit: 100,
                    sortBy: 'createdAt',
                    sortOrder: 'desc',
                });
                if (res.success && Array.isArray(res.data)) {
                    setJobs(res.data);
                    return;
                }
            }
            if (!silent) setJobs([]);
        } catch (error) {
            console.error('[useLiveJobs] Error fetching jobs:', error);
            if (!silent) setJobs([]);
        } finally {
            if (!silent) setIsLoading(false);
        }
    }, [usesStaffQueue]);

    useEffect(() => {
        if (!userId && !alternateUserId) return;

        // ── Use the SHARED socket — no new io() connection ───────────────────
        const socket = getSharedSocket();

        // Join correct rooms — also fires on reconnect via 'connect' listener
        const joinRoom = () => {
            if (isAdminDashboardRole(userRole)) socket.emit('join_room', 'admin:chat');
            if (userId && usesStaffQueue) {
                socket.emit('join_room', `staff:${userId}`);
            }
            if (userId) socket.emit('join_room', `user:${userId}`);
            if (alternateUserId && alternateUserId !== userId) {
                socket.emit('join_room', `user:${alternateUserId}`);
            }
        };

        if (socket.connected) joinRoom();
        socket.on('connect', joinRoom);

        // ── booking:status — QC stage advances & staff assignments ────────────
        const handleBookingStatus = (event: BookingStatusEvent) => {
            console.log('[useLiveJobs] booking:status received:', event);
            onBookingStatusRef.current?.(event);
        };
        socket.on('booking:status', handleBookingStatus);

        const handleOrderUpdated = () => {
            onOrderRealtimeBumpRef.current?.();
        };
        socket.on('orderUpdated', handleOrderUpdated);

        // ── notification:customer — real-time bell notifications ──────────────
        const handleCustomerNotification = (notif: any) => {
            console.log('[useLiveJobs] notification:customer received:', notif);
            onNotificationRef.current?.(notif);
        };
        socket.on('notification:customer', handleCustomerNotification);

        const removeRealtimeListeners = () => {
            socket.off('connect', joinRoom);
            socket.off('booking:status', handleBookingStatus);
            socket.off('orderUpdated', handleOrderUpdated);
            socket.off('notification:customer', handleCustomerNotification);
        };
        if (!pollJobs) return removeRealtimeListeners;

        void fetchJobs();
        const syncInterval = setInterval(() => {
            console.log('[useLiveJobs] 60s backup poll');
            void fetchJobs(true);
        }, SYNC_INTERVAL_MS);

        // ── db_change — MongoDB Change Stream events ──────────────────────────
        // Patch local state directly from the fullDocument in the socket payload.
        // This eliminates the HTTP refetch that was previously triggered here.
        const handleDbChange = (payload: any) => {
            if (payload.collection !== 'orders') return;

            const { operationType, documentKey, fullDocument } = payload;

            // Fallback: if the server didn't include fullDocument (rare edge case
            // for very large documents exceeding the 16 MB BSON limit), do a
            // single silent HTTP fetch rather than showing stale data.
            if (!fullDocument && operationType !== 'delete') {
                console.warn('[useLiveJobs] db_change missing fullDocument — fallback HTTP fetch');
                fetchJobs(true);
                return;
            }

            const docId = String(fullDocument?._id || documentKey?._id || '');

            if (operationType === 'insert') {
                // Legacy staff queue roles: refetch; QC + admins use full-order path below
                if (usesStaffQueue) {
                    fetchJobs(true); // can't filter by assignment without fullDocument context
                    return;
                }
                const normalized = normalizeBooking(fullDocument);
                setJobs(prev => {
                    // Prevent duplicates if the job already exists (e.g., from optimistic update)
                    if (prev.some(j => (j.id || (j as any)._id) === normalized.id)) return prev;
                    return [normalized, ...prev];
                });
                console.log('[useLiveJobs] db_change insert → prepended job', normalized.id);

            } else if (operationType === 'update' || operationType === 'replace') {
                const normalized = normalizeBooking(fullDocument);
                setJobs(prev => {
                    const exists = prev.some(j => (j.id || (j as any)._id) === docId || j.id === normalized.id);
                    if (exists) {
                        return prev.map(j =>
                            ((j.id || (j as any)._id) === docId || j.id === normalized.id)
                                ? { ...normalized, id: normalized.id || docId }
                                : j
                        );
                    }
                    // Document doesn't exist locally yet — add it
                    return [normalized, ...prev];
                });
                console.log('[useLiveJobs] db_change update → patched job', docId);

            } else if (operationType === 'delete') {
                setJobs(prev => prev.filter(j =>
                    (j.id || (j as any)._id) !== docId
                ));
                console.log('[useLiveJobs] db_change delete → removed job', docId);
            }
        };
        socket.on('db_change', handleDbChange);

        // ── Optimistic state patch — legacy job events ────────────────────────
        const handleJobUpdate = (updatedJob: Booking) => {
            if (!updatedJob || typeof updatedJob !== 'object') return;
            const jobId = updatedJob.id || (updatedJob as any)._id;
            if (!jobId) return;

            setJobs((prev) => {
                const validJobs = prev.filter(j => j && (j.id || (j as any)._id));
                const exists = validJobs.find((j) => {
                    const existingId = j.id || (j as any)._id;
                    return existingId === jobId;
                });

                if (exists) {
                    return validJobs.map((j) => {
                        const existingId = j.id || (j as any)._id;
                        return existingId === jobId ? { ...updatedJob, id: jobId } : j;
                    });
                }

                if (
                    usesStaffQueue &&
                    (updatedJob.paymentStatus !== 'paid' || updatedJob.status === 'pending')
                ) {
                    return validJobs;
                }

                return [{ ...updatedJob, id: jobId }, ...validJobs];
            });
        };

        const jobEvents = [
            'order_paid',
            'job_assigned',
            'job_accepted',
            'job_started',
            'job_progress_updated',
            'job_completed',
        ] as const;

        for (const event of jobEvents) {
            socket.on(event, handleJobUpdate);
        }

        // ── Visibility & Focus refresh ────────────────────────────────────────
        let visibilityTimer: ReturnType<typeof setTimeout> | null = null;
        const handleVisibility = () => {
            if (document.visibilityState === 'visible') {
                if (visibilityTimer) clearTimeout(visibilityTimer);
                visibilityTimer = setTimeout(() => {
                    console.log('[useLiveJobs] Tab visible — silent refresh');
                    fetchJobs(true);
                }, 500);
            }
        };
        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('focus', handleVisibility);

        return () => {
            clearInterval(syncInterval);
            if (visibilityTimer) clearTimeout(visibilityTimer);

            // Remove only OUR listeners — do NOT disconnect the shared socket
            removeRealtimeListeners();
            socket.off('db_change', handleDbChange);
            for (const event of jobEvents) {
                socket.off(event, handleJobUpdate);
            }
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('focus', handleVisibility);
        };
    }, [userId, alternateUserId, userRole, usesStaffQueue, fetchJobs, pollJobs]);

    return { jobs, setJobs, isLoading };
}
