import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getSharedSocket } from '@/hooks/useRealtimeSync';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  LogOut,
  MapPin,
  Menu,
  Navigation,
  Settings,
  Sparkles,
  Wrench,
  Camera,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { NotificationService, type SystemNotification } from '@/lib/notification-service';
import { getNotificationId, getNotificationLink } from '@/lib/notification-presentation';
import CustomerNotificationCenter from '@/components/customer/notifications/CustomerNotificationCenter';
import { OrderService } from '@/lib/order-service';
import { UserService } from '@/lib/user-service';
import type { Booking, User } from '@/types';
import {
  LIVE_TRACKER_STEP_MEDIA_STAGE,
  resolveTrackerStageDescription,
  type LiveTrackerStepId,
  getCustomerStageSlotPhotos,
} from '@/lib/customer-tracker-stage-media';
import { getLiveTrackerStepIndex } from '@/lib/customer-live-tracker-step';
import { resolveCustomerTrackerStage } from '@/lib/customer-tracker-stage';
import {
  bookingHasCompletedCustomerHandover,
  bookingShowsCustomerLiveTracker,
  isForwardTrackerStageTransition,
  trackerStageRankOf,
} from '@/lib/customer-live-tracker-pick';
import {
  toCloudinaryHighResDeliveryUrl,
  toCloudinaryEvidenceSrcSet,
  toCloudinaryEvidenceThumbUrl,
} from '@/lib/cloudinary-delivery-url';
import { resolveProfileImage } from '@/lib/profile-image';
import { BACKEND_API_URL } from '@/lib/api';
import { resolveMediaUrl } from '@/lib/media-url';

const BRAND_ORANGE = '#F97316';
const LUXURY_EASE = [0.22, 1, 0.36, 1] as const;
const LIVE_STATUS_CUSTOMER_STATES = new Set(['washing', 'detailing', 'finishing', 'ready', 'in-progress']);

type TrackerStepId = 'awaiting_vehicle' | 'confirmed' | 'received' | 'in_progress' | 'completed' | 'paid';

type TrackerStep = {
  id: TrackerStepId;
  title: string;
};

type ResolvedTrackerStep = TrackerStep & {
  state: 'completed' | 'active' | 'pending';
  timestamp?: string;
  helperText?: string;
  customerDescription?: string;
  /** Up to five angle photos for this tracker step */
  stageSlotPhotos: { url: string; label: string }[];
};

type TrackerStagePhoto = ResolvedTrackerStep['stageSlotPhotos'][number];

const TRACKER_STEPS: TrackerStep[] = [
  { id: 'awaiting_vehicle', title: 'Waiting for Your Vehicle to Arrive' },
  { id: 'confirmed', title: 'Vehicle Check-In' },
  { id: 'received', title: 'Vehicle Received' },
  { id: 'in_progress', title: 'Service In Progress' },
  { id: 'completed', title: 'Quality Check' },
  { id: 'paid', title: 'Ready for Pickup' },
];

const navButtonClass = (active = false) =>
  `w-full flex items-center gap-3 px-3 py-2 rounded-md font-medium outline-none transition-colors ${active ? 'bg-white/[0.08] text-zinc-50 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]' : 'text-zinc-400 hover:text-zinc-50 hover:bg-white/[0.05]'
  }`;

const pageStagger = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.08,
      delayChildren: 0.04,
    },
  },
};

const revealUp = {
  hidden: { opacity: 0, y: 28, scale: 0.985 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.8,
      ease: LUXURY_EASE,
    },
  },
};

function AnimatedProgressValue({ value }: { value: number }) {
  const shouldReduceMotion = useReducedMotion();
  const motionValue = useMotionValue(value);
  const springValue = useSpring(motionValue, { stiffness: 84, damping: 20, mass: 0.65 });
  const rounded = useTransform(springValue, (latest) => `${Math.round(latest)}%`);

  useEffect(() => {
    motionValue.set(value);
  }, [motionValue, value]);

  if (shouldReduceMotion) return <>{Math.round(value)}%</>;

  return <motion.span>{rounded}</motion.span>;
}

function StagePhotoThumbnail({
  shot,
  shotIdx,
  stepTitle,
  onOpen,
}: {
  shot: TrackerStagePhoto;
  shotIdx: number;
  stepTitle: string;
  onOpen: () => void;
}) {
  const shouldReduceMotion = useReducedMotion();
  const [loaded, setLoaded] = useState(false);
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  return (
    <motion.div
      key={`${shot.label}-${shot.url}`}
      initial={shouldReduceMotion ? false : { opacity: 0, y: 10, scale: 0.965 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.42, delay: shouldReduceMotion ? 0 : shotIdx * 0.075, ease: LUXURY_EASE }}
      className="min-w-0"
    >
      <p className="truncate text-[10px] font-semibold text-slate-500 mb-1">
        {shot.label}
      </p>
      <motion.button
        type="button"
        whileHover={shouldReduceMotion ? undefined : { y: -2, scale: 1.012 }}
        whileTap={shouldReduceMotion ? undefined : { scale: 0.99 }}
        transition={{ duration: 0.2, ease: LUXURY_EASE }}
        className="group block w-full cursor-zoom-in rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-1 focus-visible:ring-offset-zinc-950"
        aria-label={`${stepTitle} — ${shot.label} — enlarge`}
        onClick={onOpen}
      >
        <span className="relative block overflow-hidden rounded-lg border border-white/10 bg-zinc-950/70 shadow-[0_16px_38px_rgba(0,0,0,0.22)]">
          <AnimatePresence>
            {!loaded && (
              <motion.span
                className="absolute inset-0 overflow-hidden rounded-lg bg-zinc-900"
                initial={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.28, ease: LUXURY_EASE }}
              >
                <motion.span
                  className="absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/10 to-transparent"
                  animate={shouldReduceMotion ? undefined : { x: ['0%', '310%'] }}
                  transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                />
              </motion.span>
            )}
          </AnimatePresence>
          <motion.img
            src={toCloudinaryEvidenceThumbUrl(shot.url, dpr)}
            srcSet={toCloudinaryEvidenceSrcSet(shot.url)}
            sizes="(min-width: 768px) 25vw, 45vw"
            loading="lazy"
            decoding="async"
            alt=""
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
            initial={false}
            animate={{ opacity: loaded ? 1 : 0, scale: loaded ? 1 : 1.025 }}
            transition={{ duration: 0.45, ease: LUXURY_EASE }}
            className="aspect-square w-full rounded-lg object-cover border border-white/10"
          />
          <span className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-t from-black/35 via-transparent to-white/5 opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        </span>
      </motion.button>
    </motion.div>
  );
}

function isBookingMine(booking: Booking, user: User) {
  const bookingCustomerId =
    booking.customerId
    || (typeof booking.customer === 'object' ? booking.customer?._id || booking.customer?.id : booking.customer)
    || '';

  return (
    bookingCustomerId === user.id
    || bookingCustomerId === user._id
    || booking.customerName === user.name
  );
}

function isLiveTrackableBooking(booking: Booking) {
  const customerStatus = String(booking.customerStatus || '').toLowerCase();

  if (bookingHasCompletedCustomerHandover(booking)) return false;
  return bookingShowsCustomerLiveTracker(booking) || LIVE_STATUS_CUSTOMER_STATES.has(customerStatus);
}

/** Ranks by the same canonical serviceTrackingStage-aware rank as the Dashboard picker — never by `status` alone (see customer-live-tracker-pick.ts). */
function sortByLivePriority(a: Booking, b: Booking) {
  const rankA = trackerStageRankOf(a as any);
  const rankB = trackerStageRankOf(b as any);

  if (rankA !== rankB) return rankB - rankA;

  return (
    new Date(b.updatedAt || b.createdAt || 0).getTime()
    - new Date(a.updatedAt || a.createdAt || 0).getTime()
  );
}

function selectActiveBooking(bookings: Booking[], user: User) {
  return bookings
    .filter((booking) => isBookingMine(booking, user) && isLiveTrackableBooking(booking))
    .sort(sortByLivePriority)[0] || null;
}

function hasTrackerStageMediaField(booking: unknown): boolean {
  return Boolean(
    booking &&
    typeof booking === 'object' &&
    Object.prototype.hasOwnProperty.call(booking, 'trackerStageMedia')
  );
}

function mergeTrackerMediaPayload<T extends Booking | null>(
  booking: T,
  payload: any
): T {
  if (!booking || !payload) return booking;
  // This payload comes from a plain GET (tracker media hydration) that can resolve after a
  // newer `booking:status` socket event already advanced the stage — never regress it.
  const allowStagePatch = isForwardTrackerStageTransition(booking, {
    serviceTrackingStage: payload.serviceTrackingStage,
    status: payload.status,
  });
  return {
    ...booking,
    ...(allowStagePatch && payload.status !== undefined ? { status: payload.status } : {}),
    ...(payload.paymentStatus !== undefined ? { paymentStatus: payload.paymentStatus } : {}),
    ...(allowStagePatch && payload.serviceTrackingStage !== undefined ? { serviceTrackingStage: payload.serviceTrackingStage } : {}),
    ...(payload.serviceStaffAssignments !== undefined ? { serviceStaffAssignments: payload.serviceStaffAssignments || [] } : {}),
    ...(hasTrackerStageMediaField(payload)
      ? { trackerStageMedia: Array.isArray(payload.trackerStageMedia) ? payload.trackerStageMedia : [] }
      : {}),
    ...(payload.updatedAt ? { updatedAt: payload.updatedAt } : {}),
  } as T;
}

function preserveExistingTrackerMedia(previous: Booking | null, incoming: Booking | null): Booking | null {
  if (!previous || !incoming) return incoming;
  if (String(previous.id || '') !== String(incoming.id || '')) return incoming;
  const previousMedia = Array.isArray(previous.trackerStageMedia) ? previous.trackerStageMedia : [];
  const incomingMedia = Array.isArray(incoming.trackerStageMedia) ? incoming.trackerStageMedia : [];
  // A slow/backup GET (initial load, 60s poll, visibility refetch) can resolve after a newer
  // `booking:status` socket event already advanced the stage — never let it regress back.
  const stagePatch = isForwardTrackerStageTransition(previous, incoming)
    ? null
    : { serviceTrackingStage: previous.serviceTrackingStage, status: previous.status };
  if (
    !hasTrackerStageMediaField(previous) ||
    (hasTrackerStageMediaField(incoming) && (incomingMedia.length > 0 || previousMedia.length === 0))
  ) {
    return stagePatch ? { ...incoming, ...stagePatch } : incoming;
  }
  return {
    ...incoming,
    trackerStageMedia: previousMedia,
    ...stagePatch,
  };
}

function titleCase(value?: string | null) {
  if (!value) return '';
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function getInitials(name?: string | null) {
  if (!name) return 'SP';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join('') || 'SP';
}

function parseDateCandidate(value?: string | null, baseDate?: string | null) {
  if (!value) return null;

  const directDate = new Date(value);
  if (!Number.isNaN(directDate.getTime())) return directDate;

  if (baseDate) {
    const combinedDate = new Date(`${baseDate} ${value}`);
    if (!Number.isNaN(combinedDate.getTime())) return combinedDate;
  }

  return null;
}

function formatTimeValue(value?: string | null, baseDate?: string | null) {
  if (!value) return '—';
  const parsed = parseDateCandidate(value, baseDate);
  if (!parsed) return value;
  return parsed.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function formatStepTimestamp(value?: string | null, baseDate?: string | null) {
  if (!value) return 'Timestamp pending';
  const parsed = parseDateCandidate(value, baseDate);
  if (!parsed) return value;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatEtaLabel(value?: string | null, baseDate?: string | null) {
  if (!value) return 'ETA pending';

  const parsed = parseDateCandidate(value, baseDate);
  if (!parsed) return `ETA ${value}`;

  const difference = parsed.getTime() - Date.now();
  if (difference <= 0) return 'Finishing soon';

  const totalMinutes = Math.max(1, Math.round(difference / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours > 0) return `~${hours}h ${minutes}m remaining`;
  return `~${minutes}m remaining`;
}

function getServiceNames(booking: Booking | null) {
  if (!booking) return [];

  const services = new Set<string>();

  if (booking.serviceName) services.add(booking.serviceName);
  if (booking.serviceType && booking.serviceType !== booking.serviceName) {
    services.add(titleCase(booking.serviceType));
  }

  const rawItems = Array.isArray(booking.items)
    ? booking.items
    : typeof booking.items === 'string'
      ? (() => {
        try {
          const parsed = JSON.parse(booking.items as unknown as string);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
      : [];

  rawItems.forEach((item: any) => {
    const product = item?.product;
    const productName =
      typeof product === 'string'
        ? product
        : product?.name || item?.name || item?.productName;

    if (productName) services.add(String(productName));
  });

  if (Array.isArray(booking.addons)) {
    booking.addons.forEach((addon) => services.add(titleCase(addon)));
  }

  return Array.from(services).filter(Boolean);
}

function getLatestStaffNote(booking: Booking | null) {
  if (!booking) return '';

  const sortedNotes = [...(booking.staffNotes || [])].sort(
    (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
  );

  return sortedNotes[0]?.content || booking.notes || '';
}

function getStepTimestamps(booking: Booking | null) {
  if (!booking) {
    return {
      awaiting_vehicle: '',
      confirmed: '',
      received: '',
      in_progress: '',
      completed: '',
      paid: '',
    };
  }

  const bookingBaseDate = booking.bookingDate || booking.date;
  const ingressTime = booking.jobOrder?.ingressDateTime || booking.updatedAt || booking.createdAt;
  const workStartedAt = booking.customerStatusUpdatedAt || booking.updatedAt || ingressTime;
  const qcAt = booking.qcCompletedAt || booking.updatedAt || workStartedAt;
  const readyAt = booking.paidAt || booking.updatedAt || qcAt;

  return {
    awaiting_vehicle: (booking as any).approvedAt || booking.createdAt || bookingBaseDate,
    confirmed: (booking as any).approvedAt || booking.createdAt || bookingBaseDate,
    received: ingressTime,
    in_progress: workStartedAt,
    completed: qcAt,
    paid: readyAt,
  };
}

function getResolvedSteps(booking: Booking | null, estimatedCompletion?: string | null) {
  const currentIndex = getLiveTrackerStepIndex(booking);
  const timestamps = getStepTimestamps(booking);
  const bookingBaseDate = booking?.bookingDate || booking?.date;

  return TRACKER_STEPS.map((step, index) => {
    const apiStage = LIVE_TRACKER_STEP_MEDIA_STAGE[step.id as LiveTrackerStepId];
    // Signed evidence URLs are root-relative API paths; resolve them against the backend origin.
    const stageSlotPhotos = (apiStage ? getCustomerStageSlotPhotos(booking as any, apiStage) : [])
      .map((shot) => ({ ...shot, url: resolveMediaUrl(shot.url, BACKEND_API_URL) }));
    let customerDescription = '';
    if (step.id === 'awaiting_vehicle') {
      customerDescription =
        'Your booking is approved. Please arrive on time with your vehicle for your scheduled appointment.';
    } else {
      customerDescription = resolveTrackerStageDescription(booking as any, apiStage);
    }

    if (index < currentIndex) {
      return {
        ...step,
        state: 'completed' as const,
        timestamp: formatStepTimestamp(timestamps[step.id as keyof typeof timestamps], bookingBaseDate),
        customerDescription,
        stageSlotPhotos,
      };
    }

    if (index === currentIndex) {
      let helperText: string;
      if (step.id === 'awaiting_vehicle') {
        helperText = `Please arrive by ${booking?.bookingTime || 'your scheduled time'} on ${booking?.bookingDate || 'your appointment date'}`;
      } else if (step.id === 'in_progress' || step.id === 'completed' || step.id === 'paid') {
        helperText = formatEtaLabel(estimatedCompletion, bookingBaseDate);
      } else {
        helperText = 'Live updates are enabled';
      }

      return {
        ...step,
        state: 'active' as const,
        timestamp: formatStepTimestamp(timestamps[step.id as keyof typeof timestamps], bookingBaseDate),
        helperText,
        customerDescription,
        stageSlotPhotos,
      };
    }

    return {
      ...step,
      state: 'pending' as const,
      customerDescription,
      stageSlotPhotos: [],
    };
  });
}

function getVehicleLabel(booking: Booking | null) {
  if (!booking) return 'Vehicle on file';
  return [booking.vehicleYear, booking.vehicleMake, booking.vehicleModel].filter(Boolean).join(' ') || booking.vehicleInfo || 'Vehicle on file';
}

function getVehicleColorAccent(color?: string | null) {
  const normalizedColor = String(color || '').trim().toLowerCase();

  const accentMap: Record<string, string> = {
    white: '#e2e8f0',
    black: '#0f172a',
    silver: '#94a3b8',
    gray: '#64748b',
    grey: '#64748b',
    blue: '#2563eb',
    red: '#dc2626',
    green: '#10B981',
    yellow: '#f59e0b',
    orange: '#ea580c',
    brown: '#8b5e3c',
    beige: '#d6d3d1',
  };

  return accentMap[normalizedColor] || '#cbd5e1';
}

function getBayAssignment(booking: Booking | null) {
  if (!booking) return 'Bay pending';
  return (booking as any).bayNumber || (booking as any).bayAssignment || 'Bay pending';
}

export default function CustomerLiveTrackerPage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const profileImage = resolveProfileImage(user as unknown as Record<string, unknown>);
  const shouldReduceMotion = useReducedMotion();

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  const [stagePhotoLightbox, setStagePhotoLightbox] = useState<{
    stepTitle: string;
    items: { url: string; label: string }[];
    index: number;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [activeBooking, setActiveBooking] = useState<Booking | null>(null);
  const [detailer, setDetailer] = useState<User | null>(null);
  const activeBookingIdRef = useRef<string | null>(null);
  const trackerMediaHydrationKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const fetchNotifications = async () => {
      setNotificationsLoading(true);
      const response = await NotificationService.getNotifications();
      if (response.success) {
        setNotifications(Array.isArray(response.data) ? response.data : []);
      }
      setNotificationsLoading(false);
    };

    fetchNotifications();
  }, []);

  useEffect(() => {
    if (!stagePhotoLightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setStagePhotoLightbox(null);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStagePhotoLightbox((prev) => {
          if (!prev || prev.index <= 0) return prev;
          return { ...prev, index: prev.index - 1 };
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setStagePhotoLightbox((prev) => {
          if (!prev || prev.index >= prev.items.length - 1) return prev;
          return { ...prev, index: prev.index + 1 };
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stagePhotoLightbox !== null]);

  useEffect(() => {
    if (!user) return;

    let isMounted = true;

    const applyBooking = (nextBooking: Booking | null) => {
      if (!isMounted) return;
      activeBookingIdRef.current = nextBooking?.id || null;
      setActiveBooking((previous) => preserveExistingTrackerMedia(previous, nextBooking));
      setIsLoading(false);
    };

    const fetchActiveBooking = async () => {
      try {
        const response = await OrderService.getAllOrders({
          suppressErrorToast: true,
          limit: 20,
          status: 'pending,pending_confirmation,confirmed,approved,assigned,received,in_progress,ready_for_payment,paid',
          sortBy: 'createdAt',
          sortOrder: 'desc',
        });
        const nextBooking = response.success && Array.isArray(response.data)
          ? selectActiveBooking(response.data, user)
          : null;
        applyBooking(nextBooking);
      } catch (error) {
        console.warn('[CustomerLiveTracker] Failed to fetch live booking:', error);
        applyBooking(null);
      }
    };

    fetchActiveBooking();
    // Socket events drive live updates; keep a slow safety poll for missed events.
    const refreshInterval = window.setInterval(fetchActiveBooking, 60_000);

    let socketBumpTimer: ReturnType<typeof setTimeout> | null = null;
    const bumpFromSocket = () => {
      if (socketBumpTimer) clearTimeout(socketBumpTimer);
      socketBumpTimer = setTimeout(() => {
        socketBumpTimer = null;
        fetchActiveBooking();
      }, 350);
    };

    const patchActiveBookingFromSocket = (event: {
      bookingId?: string;
      orderId?: string;
      serviceTrackingStage?: string | null;
      serviceStaffAssignments?: any[];
      trackerStageMedia?: any[];
      status?: string;
      paymentStatus?: string;
      invoiceId?: string | null;
      updatedAt?: string;
    }) => {
      const targetId = String(event.bookingId || event.orderId || '').trim();
      if (!targetId || activeBookingIdRef.current !== targetId) return false;

      setActiveBooking((prev) => {
        if (!prev) return prev;
        const prevId = String(prev.id || (prev as any)._id || '').trim();
        if (prevId !== targetId) return prev;
        // Realtime events can arrive out of order (reconnects, retries). Never let a stale
        // `arrived` event downgrade a tracker that already reached `service_in_progress` or later.
        const allowStagePatch = isForwardTrackerStageTransition(prev, {
          serviceTrackingStage: event.serviceTrackingStage,
          status: event.status,
        });
        const nextBooking = {
          ...prev,
          ...(allowStagePatch && event.serviceTrackingStage !== undefined
            ? { serviceTrackingStage: event.serviceTrackingStage }
            : {}),
          ...(event.serviceStaffAssignments !== undefined
            ? { serviceStaffAssignments: event.serviceStaffAssignments }
            : {}),
          ...(event.trackerStageMedia !== undefined
            ? { trackerStageMedia: event.trackerStageMedia }
            : {}),
          ...(allowStagePatch && event.status !== undefined ? { status: event.status } : {}),
          ...(event.paymentStatus !== undefined ? { paymentStatus: event.paymentStatus } : {}),
          ...(event.invoiceId !== undefined ? { invoiceId: event.invoiceId } : {}),
          ...(event.updatedAt ? { updatedAt: event.updatedAt } : {}),
        } as Booking;
        if (bookingHasCompletedCustomerHandover(nextBooking)) {
          activeBookingIdRef.current = null;
          return null;
        }
        return nextBooking;
      });

      return true;
    };

    // Shared socket: same events as dashboard — silent HTTP refetch (no reload)
    const socket = getSharedSocket();
    const handleDbChange = (payload: any) => {
      if (payload.collection !== 'orders') return;
      const changedId = String(payload.fullDocument?._id || payload.documentKey?._id || '').trim();
      if (activeBookingIdRef.current && changedId && changedId !== activeBookingIdRef.current) return;
      const patched = payload.fullDocument
        ? patchActiveBookingFromSocket({ ...payload.fullDocument, orderId: changedId })
        : false;
      if (!patched) bumpFromSocket();
    };
    socket.on('db_change', handleDbChange);
    const handleBookingStatus = (event: any) => {
      const patched = patchActiveBookingFromSocket(event || {});
      if (!patched) bumpFromSocket();
    };
    const handleOrderUpdated = (event: any) => {
      const patched = patchActiveBookingFromSocket(event || {});
      if (!patched) bumpFromSocket();
    };
    socket.on('booking:status', handleBookingStatus);
    socket.on('orderUpdated', handleOrderUpdated);

    // Refetch when tab becomes visible again — not on every window focus (file pickers fire focus).
    let visTimer: ReturnType<typeof setTimeout> | null = null;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (visTimer) clearTimeout(visTimer);
        visTimer = setTimeout(fetchActiveBooking, 1500);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const unsubscribe = OrderService.subscribeToCustomerBookings(user.id, (bookings) => {
      const nextBooking = selectActiveBooking(bookings, user);

      if (nextBooking) {
        applyBooking(nextBooking);
        return;
      }

      if (activeBookingIdRef.current && bookings.some((booking) => booking.id === activeBookingIdRef.current)) {
        applyBooking(null);
      }
    });

    return () => {
      isMounted = false;
      window.clearInterval(refreshInterval);
      if (socketBumpTimer) clearTimeout(socketBumpTimer);
      socket.off('db_change', handleDbChange);
      socket.off('booking:status', handleBookingStatus);
      socket.off('orderUpdated', handleOrderUpdated);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (visTimer) clearTimeout(visTimer);
      unsubscribe?.();
    };
  }, [user]);

  useEffect(() => {
    const activeId = String(activeBooking?.id || (activeBooking as any)?._id || '').trim();
    if (!activeId) return;

    const hydrationKey = [
      activeId,
      activeBooking?.updatedAt || '',
      (activeBooking as any)?.serviceTrackingStage || '',
    ].join(':');
    if (trackerMediaHydrationKeysRef.current.has(hydrationKey)) return;
    trackerMediaHydrationKeysRef.current.add(hydrationKey);

    let cancelled = false;
    void (async () => {
      try {
        const response = await OrderService.getTrackerMedia(activeId);
        const payload = response?.success ? response.data : null;
        if (cancelled || !payload) return;

        setActiveBooking((previous) => {
          const previousId = String(previous?.id || (previous as any)?._id || '').trim();
          if (!previous || previousId !== activeId) return previous;
          return mergeTrackerMediaPayload(previous, payload);
        });
      } catch (error) {
        console.warn('[CustomerLiveTracker] Failed to hydrate tracker media:', error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeBooking?.id, activeBooking?.updatedAt, (activeBooking as any)?.serviceTrackingStage]);

  useEffect(() => {
    const resolveDetailer = async () => {
      if (!activeBooking?.assignedDetailer) {
        setDetailer(null);
        return;
      }

      if (typeof activeBooking.assignedDetailer === 'object') {
        setDetailer(activeBooking.assignedDetailer as User);
        return;
      }

      try {
        const response = await UserService.getUserById(activeBooking.assignedDetailer);
        if (response.success && response.data) {
          setDetailer(response.data as User);
          return;
        }
      } catch (error) {
        console.warn('[CustomerLiveTracker] Failed to load detailer details:', error);
      }

      setDetailer(null);
    };

    resolveDetailer();
  }, [activeBooking?.assignedDetailer]);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'Good morning';
    if (hour >= 12 && hour < 17) return 'Good afternoon';
    if (hour >= 17 && hour < 21) return 'Good evening';
    return 'Good night';
  }, []);

  const estimatedCompletion = activeBooking?.estimatedCompletion || activeBooking?.jobOrder?.targetReleaseDate || '';
  const startTime = activeBooking?.jobOrder?.ingressDateTime
    || (activeBooking?.bookingDate && activeBooking?.bookingTime ? `${activeBooking.bookingDate} ${activeBooking.bookingTime}` : '')
    || activeBooking?.createdAt
    || '';
  const serviceNames = useMemo(() => getServiceNames(activeBooking), [activeBooking]);
  const latestStaffNote = useMemo(() => getLatestStaffNote(activeBooking), [activeBooking]);
  const resolvedSteps = useMemo(
    () => getResolvedSteps(activeBooking, estimatedCompletion),
    [activeBooking, estimatedCompletion]
  );
  const vehicleColorAccent = getVehicleColorAccent(activeBooking?.vehicleColor);
  const lastUpdatedLabel = activeBooking
    ? formatStepTimestamp(activeBooking.updatedAt || activeBooking.createdAt, activeBooking.bookingDate || activeBooking.date)
    : 'Awaiting next booking';
  const displayServices = serviceNames.length > 0
    ? serviceNames
    : [activeBooking?.serviceName || activeBooking?.serviceType || 'Service'];
  const detailerName = detailer?.name || detailer?.displayName || 'Assigned Specialist';
  const detailerRole = titleCase(detailer?.role || 'detailer') || 'Detailer';
  const vehicleLabel = getVehicleLabel(activeBooking);
  const bayAssignment = getBayAssignment(activeBooking);
  const currentStageTitle = resolvedSteps.find((step) => step.state === 'active')?.title || TRACKER_STEPS[0].title;
  // Percentage comes from the same canonical stage as the highlighted timeline row, so
  // "Quality Check" can never render next to 50%.
  const trackerProgress = activeBooking ? resolveCustomerTrackerStage(activeBooking as any).progress : 0;
  const isAwaitingVehicle = activeBooking && ['approved', 'confirmed', 'assigned'].includes(String(activeBooking.status || '').toLowerCase());
  const liveStatusMeta = isLoading
    ? {
      label: 'Syncing',
      description: 'Checking your latest service data',
      dotColor: '#2563EB',
      background: 'rgba(37,99,235,0.12)',
      border: 'rgba(96,165,250,0.32)',
      text: '#bfdbfe',
    }
    : isAwaitingVehicle
      ? {
        label: 'Booking Approved',
        description: `Please bring your vehicle on ${activeBooking?.bookingDate || 'your appointment date'} at ${activeBooking?.bookingTime || 'your scheduled time'}`,
        dotColor: '#10B981',
        background: 'rgba(16,185,129,0.12)',
        border: 'rgba(110,231,183,0.30)',
        text: '#a7f3d0',
      }
    : activeBooking
      ? {
        label: 'In Progress',
        description: estimatedCompletion
          ? `Estimated completion at ${formatTimeValue(estimatedCompletion, activeBooking.bookingDate || activeBooking.date)}`
          : 'Live progress is being monitored now',
        dotColor: BRAND_ORANGE,
        background: 'rgba(249,115,22,0.13)',
        border: 'rgba(251,146,60,0.35)',
        text: '#fed7aa',
      }
      : {
        label: 'Standby',
        description: 'No active vehicle inside the bay',
        dotColor: '#64748b',
        background: 'rgba(148,163,184,0.10)',
        border: 'rgba(203,213,225,0.24)',
        text: '#cbd5e1',
      };
  const trackerHighlights = [
    {
      icon: Navigation,
      label: 'Live bay visibility',
      value: activeBooking ? bayAssignment : 'Ready when you are',
    },
    {
      icon: ClipboardList,
      label: 'Quality checkpoints',
      value: activeBooking ? '5-stage customer tracker' : 'Check-in to pickup view',
    },
    {
      icon: Clock3,
      label: 'Service timing',
      value: activeBooking ? `Updated ${lastUpdatedLabel}` : 'Updates begin once checked in',
    },
  ];

  const markNotificationAsRead = async (id: string) => {
    await NotificationService.markAsRead(id);
    setNotifications((current) => current.map((notification) => (
      notification.id === id ? { ...notification, isRead: true } : notification
    )));
  };

  const markAllNotificationsAsRead = async () => {
    await NotificationService.markAllAsRead();
    setNotifications((current) => current.map((notification) => ({ ...notification, isRead: true })));
  };

  const handleOpenNotification = async (notification: SystemNotification) => {
    const id = getNotificationId(notification);
    if (id) await markNotificationAsRead(id);
    const link = getNotificationLink(notification);
    if (link) navigate(link.startsWith('/') ? link : `/${link}`);
  };

  return (
    <>
      <div className="customer-live-tracker-shell h-screen flex overflow-hidden text-sm bg-[#050505] text-zinc-100" style={{ '--border': '214 32% 91%' } as React.CSSProperties}>
        {isSidebarOpen && (
          <div
            className="fixed inset-0 bg-black/60 z-20 md:hidden transition-opacity backdrop-blur-sm"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}

        <aside
          className={`w-64 bg-[#070707]/95 border-r border-white/10 flex flex-col z-30 fixed inset-y-0 left-0 transform transition-transform duration-200 ease-in-out md:relative md:translate-x-0 ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full hidden md:flex'
            }`}
        >
          <div className="h-16 flex items-center px-6 border-b border-white/10 shrink-0">
            <span className="font-semibold text-base tracking-tight text-zinc-50">AutoSPF+</span>
          </div>

          <nav className="flex-1 py-6 px-3 space-y-1 overflow-y-auto">
            <button onClick={() => navigate('/customer/dashboard')} className={navButtonClass()}>
              <iconify-icon icon="solar:widget-linear" width="20"></iconify-icon>
              Dashboard
            </button>
            <button onClick={() => navigate('/customer/live-tracker')} className={navButtonClass(true)}>
              <iconify-icon icon="solar:routing-2-linear" width="20"></iconify-icon>
              Live Tracker
            </button>

            <button onClick={() => navigate('/customer/dashboard')} className={navButtonClass()}>
              <iconify-icon icon="solar:document-text-linear" width="20"></iconify-icon>
              Documents
            </button>
            <button onClick={() => navigate('/customer/dashboard')} className={navButtonClass()}>
              <iconify-icon icon="solar:star-linear" width="20"></iconify-icon>
              Rewards
            </button>
          </nav>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-16 bg-[#070707]/95 border-b border-white/10 flex items-center justify-between px-4 sm:px-8 shrink-0 z-10 backdrop-blur-xl">
            <div className="flex items-center gap-4">
              <button
                className="md:hidden text-zinc-400 hover:text-zinc-100"
                onClick={() => setIsSidebarOpen(true)}
              >
                <Menu size={24} />
              </button>
              <h1 className="text-xl font-medium tracking-tight text-zinc-50 hidden sm:block">
                {greeting}, {(user?.name || 'Customer').split(' ')[0]}
              </h1>
            </div>

            <div className="flex items-center gap-4">
              <button
                onClick={() => navigate('/customer/book')}
                className="hidden sm:flex items-center justify-center px-4 py-2 border border-white/10 text-zinc-200 bg-white/[0.04] hover:bg-white/[0.08] rounded-md font-medium transition-colors shadow-sm"
              >
                Book Service
              </button>

              <div className="w-px h-6 bg-slate-200 hidden sm:block mx-1"></div>

              <CustomerNotificationCenter
                notifications={notifications}
                loading={notificationsLoading}
                onMarkAllAsRead={markAllNotificationsAsRead}
                onOpenNotification={handleOpenNotification}
                onOpenSettings={() => navigate('/customer/dashboard?section=settings')}
              />

              <div className="relative">
                <button
                  onClick={() => setProfileMenuOpen((current) => !current)}
                  className="relative w-9 h-9 rounded-full bg-orange-500/10 border border-orange-300/30 flex items-center justify-center text-orange-200 font-bold text-sm ml-2 hover:ring-2 hover:ring-orange-300/25 transition-all overflow-visible"
                >
                  <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                    {profileImage ? (
                      <img src={profileImage} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      (user?.name || 'C').charAt(0).toUpperCase()
                    )}
                  </div>
                  <span className="absolute -bottom-0.5 -right-0.5 w-[14px] h-[14px] rounded-full bg-[#e2e5ea] border-2 border-white flex items-center justify-center shadow-sm">
                    <svg width="6" height="5" viewBox="0 0 6 5" fill="none">
                      <path d="M1 1.5L3 3.5L5 1.5" stroke="#1e293b" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </button>

                {profileMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setProfileMenuOpen(false)} />
                    <div className="absolute right-0 top-11 w-[320px] bg-white rounded-xl z-50 overflow-hidden" style={{ boxShadow: '0 4px 24px rgba(0,0,0,.12), 0 0 0 1px rgba(0,0,0,.04)' }}>
                      <div className="p-4 border-b border-slate-100">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 rounded-full bg-[#eff6ff] flex items-center justify-center text-[#1d4ed8] font-bold text-[17px] shrink-0 overflow-hidden">
                            {profileImage ? (
                              <img src={profileImage} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                            ) : (
                              (user?.name || 'C').charAt(0).toUpperCase()
                            )}
                          </div>
                          <div className="text-left flex-1 min-w-0">
                            <p className="font-bold text-[15px] text-slate-900 truncate">{user?.name || 'Customer'}</p>
                            <p className="text-[13px] text-slate-600 truncate">{user?.email || 'customer@email.com'}</p>
                          </div>
                        </div>
                      </div>
                      <div className="p-2">
                        <button
                          onClick={() => {
                            setProfileMenuOpen(false);
                            navigate('/customer/dashboard?section=settings');
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md hover:bg-slate-50 transition-colors text-slate-700"
                        >
                          <Settings size={16} />
                          Account Settings
                        </button>
                        <button
                          onClick={() => {
                            setProfileMenuOpen(false);
                            logout();
                            navigate('/login');
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md hover:bg-slate-50 transition-colors text-red-600"
                        >
                          <LogOut size={16} />
                          Sign Out
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </header>

          <main className="customer-live-tracker-cinema relative flex-1 overflow-y-auto p-4 sm:p-8 bg-[#050505]">
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              <motion.div
                className="absolute left-[8%] top-[-8rem] h-[28rem] w-[28rem] rounded-full bg-orange-500/[0.09] blur-3xl"
                animate={shouldReduceMotion ? undefined : { x: [0, 18, -10, 0], y: [0, 20, 8, 0], scale: [1, 1.12, 0.96, 1] }}
                transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
              />
              <motion.div
                className="absolute right-[4%] top-20 h-[24rem] w-[24rem] rounded-full bg-zinc-500/[0.08] blur-3xl"
                animate={shouldReduceMotion ? undefined : { x: [0, -18, 8, 0], y: [0, 16, -12, 0], scale: [1, 0.96, 1.08, 1] }}
                transition={{ duration: 24, repeat: Infinity, ease: 'easeInOut', delay: 1.2 }}
              />
              <div className="absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.045)_0%,transparent_22%,rgba(249,115,22,0.045)_52%,transparent_78%)]" />
            </div>

            <motion.div
              className="relative max-w-6xl mx-auto space-y-6 pb-10"
              variants={pageStagger}
              initial={shouldReduceMotion ? false : 'hidden'}
              animate="visible"
            >
              <motion.section
                variants={revealUp}
                className="group relative overflow-hidden rounded-[30px] border border-white/10 bg-zinc-950/78 shadow-[0_34px_110px_rgba(0,0,0,0.48)] backdrop-blur-xl"
              >
                <motion.div
                  className="absolute inset-0"
                  animate={shouldReduceMotion ? undefined : { opacity: [0.72, 0.95, 0.72] }}
                  transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
                  style={{
                    backgroundImage: 'radial-gradient(circle at top right, rgba(249,115,22,0.15), transparent 30%), radial-gradient(circle at left, rgba(255,255,255,0.07), transparent 26%)',
                  }}
                />
                <div
                  className="absolute inset-0 opacity-[0.07]"
                  style={{
                    backgroundImage: 'linear-gradient(rgba(255,255,255,0.28) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.28) 1px, transparent 1px)',
                    backgroundSize: '34px 34px',
                    maskImage: 'linear-gradient(180deg, rgba(0,0,0,0.8), transparent)',
                  }}
                ></div>
                <motion.div
                  className="absolute top-0 h-px w-40 bg-gradient-to-r from-transparent via-white to-transparent opacity-70"
                  animate={shouldReduceMotion ? undefined : { x: ['-20%', '150%'] }}
                  transition={{ duration: 5.8, repeat: Infinity, ease: 'easeInOut' }}
                />
                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-orange-300/45 to-transparent"></div>

                <div className="relative p-6 sm:p-7">
                  <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
                    <motion.div variants={revealUp}>
                      <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.20em] text-zinc-400 shadow-sm">
                        AutoSPF+ Concierge Feed
                      </span>
                      <h2 className="text-[36px] sm:text-[46px] font-semibold tracking-[-0.05em] text-zinc-50 mt-4">Live Tracker</h2>
                      <p className="text-sm sm:text-base text-zinc-400 mt-2">Track your vehicle service in real time</p>
                    </motion.div>

                    <motion.div variants={revealUp} className="flex flex-col items-start gap-2 xl:items-end">
                      <motion.div
                        className="inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold"
                        style={{
                          borderColor: liveStatusMeta.border,
                          backgroundColor: liveStatusMeta.background,
                          color: liveStatusMeta.text,
                          boxShadow: '0 12px 30px rgba(15,23,42,0.05)',
                        }}
                        whileHover={{ y: -1, scale: 1.01 }}
                        transition={{ type: 'spring', stiffness: 220, damping: 18 }}
                      >
                        <span className="relative flex h-2.5 w-2.5">
                          <span
                            className="absolute inline-flex h-full w-full rounded-full animate-ping opacity-70"
                            style={{ backgroundColor: liveStatusMeta.dotColor }}
                          ></span>
                          <span
                            className="relative inline-flex h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: liveStatusMeta.dotColor, boxShadow: `0 0 18px ${liveStatusMeta.dotColor}55` }}
                          ></span>
                        </span>
                        {liveStatusMeta.label}
                      </motion.div>
                      <AnimatePresence mode="wait">
                        <motion.p
                          key={liveStatusMeta.description}
                          initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                          transition={{ duration: 0.3, ease: LUXURY_EASE }}
                          className="text-xs text-zinc-400"
                        >
                          {liveStatusMeta.description}
                        </motion.p>
                      </AnimatePresence>
                    </motion.div>
                  </div>

                  <div className="mt-6 grid gap-3 md:grid-cols-3">
                    {trackerHighlights.map((highlight, index) => (
                      <motion.div
                        key={highlight.label}
                        variants={revealUp}
                        transition={{ delay: index * 0.05 }}
                        whileHover={{ y: -4, scale: 1.01 }}
                        className="rounded-[24px] border border-white/10 bg-white/[0.055] p-4 backdrop-blur-sm shadow-[0_16px_40px_rgba(0,0,0,0.24)]"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-2xl border border-white/10 bg-white/[0.06] flex items-center justify-center text-orange-200 shadow-sm">
                            <highlight.icon size={17} />
                          </div>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">{highlight.label}</p>
                            <AnimatePresence mode="wait">
                              <motion.p
                                key={highlight.value}
                                initial={shouldReduceMotion ? false : { opacity: 0, y: 5 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={shouldReduceMotion ? undefined : { opacity: 0, y: -5 }}
                                transition={{ duration: 0.32, ease: LUXURY_EASE }}
                                className="text-sm font-medium text-zinc-100 mt-1"
                              >
                                {highlight.value}
                              </motion.p>
                            </AnimatePresence>
                          </div>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                </div>
              </motion.section>

              <AnimatePresence mode="wait">
                {isLoading ? (
                  <motion.div
                    key="tracker-loading"
                    initial={shouldReduceMotion ? false : { opacity: 0, y: 24, scale: 0.985 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -16, scale: 0.985 }}
                    transition={{ duration: 0.6, ease: LUXURY_EASE }}
                    className="relative overflow-hidden rounded-[30px] border border-white/10 bg-zinc-950/80 shadow-[0_30px_96px_rgba(0,0,0,0.42)] p-10 flex flex-col items-center justify-center min-h-[360px] backdrop-blur-xl"
                  >
                    <motion.div
                      className="absolute inset-0"
                      animate={shouldReduceMotion ? undefined : { opacity: [0.55, 0.9, 0.55] }}
                      transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
                      style={{
                        backgroundImage: 'radial-gradient(circle at top, rgba(249,115,22,0.10), transparent 32%), radial-gradient(circle at bottom, rgba(255,255,255,0.06), transparent 30%)',
                      }}
                    />
                    <motion.div
                      className="absolute h-40 w-40 rounded-full border border-orange-300/20"
                      animate={shouldReduceMotion ? undefined : { scale: [1, 1.18, 1], opacity: [0.3, 0.08, 0.3] }}
                      transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                    />
                    <div className="relative w-12 h-12 border-2 border-white/10 rounded-full animate-spin mb-5" style={{ borderTopColor: BRAND_ORANGE }}></div>
                    <p className="relative text-sm font-semibold text-zinc-50">Loading live service data...</p>
                    <p className="relative text-xs text-zinc-500 mt-1">Checking your active booking and latest service updates.</p>
                  </motion.div>
                ) : !activeBooking ? (
                  <motion.section
                    key="tracker-empty"
                    initial={shouldReduceMotion ? false : { opacity: 0, y: 24, scale: 0.985 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -16, scale: 0.985 }}
                    transition={{ duration: 0.75, ease: LUXURY_EASE }}
                    className="relative overflow-hidden rounded-[30px] border border-white/10 bg-zinc-950/80 shadow-[0_30px_96px_rgba(0,0,0,0.42)] backdrop-blur-xl"
                  >
                    <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(12,12,13,0.96)_0%,rgba(18,18,20,0.92)_58%,rgba(249,115,22,0.11)_100%)]"></div>
                    <motion.div
                      className="absolute right-0 top-0 h-full w-[42%]"
                      animate={shouldReduceMotion ? undefined : { opacity: [0.45, 0.8, 0.45] }}
                      transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
                      style={{ background: 'radial-gradient(circle at center, rgba(249,115,22,0.12), transparent 70%)' }}
                    />
                    <motion.div
                      className="absolute -left-10 bottom-8 h-48 w-48 rounded-full border border-orange-300/20"
                      animate={shouldReduceMotion ? undefined : { y: [0, -12, 0], scale: [1, 1.08, 1] }}
                      transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
                    />
                    <div className="relative grid lg:grid-cols-[1.08fr_0.92fr]">
                      <div className="p-8 sm:p-10 lg:border-r lg:border-white/10">
                        <span className="inline-flex items-center gap-2 rounded-full border border-orange-300/25 bg-orange-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: '#fed7aa' }}>
                          Service visibility suite
                        </span>
                        <h3 className="text-[32px] sm:text-[40px] leading-none font-semibold tracking-[-0.05em] text-zinc-50 mt-5">
                          No active service at the moment.
                        </h3>
                        <p className="text-sm sm:text-base text-zinc-400 mt-4 max-w-xl leading-7">
                          Once your vehicle is checked in, the portal will surface bay progress, timing, and readiness updates in a luxury live command view.
                        </p>

                        <div className="mt-8 grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
                          {[
                            {
                              icon: Navigation,
                              title: 'Bay-level tracking',
                              copy: 'See where your vehicle is assigned the moment service begins.',
                            },
                            {
                              icon: ClipboardList,
                              title: 'Visible service milestones',
                              copy: 'Follow check-in, service progress, quality control, and pickup readiness.',
                            },
                            {
                              icon: Clock3,
                              title: 'Concierge timing updates',
                              copy: 'Estimated completion and live service timing appear automatically.',
                            },
                          ].map((item, index) => (
                            <motion.div
                              key={item.title}
                              initial={{ opacity: 0, x: -16 }}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: 0.12 + index * 0.08, duration: 0.55, ease: LUXURY_EASE }}
                              whileHover={{ x: 4, y: -2 }}
                              className="rounded-[22px] border border-white/10 bg-white/[0.05] p-4 shadow-[0_16px_40px_rgba(0,0,0,0.22)]"
                            >
                              <div className="w-10 h-10 rounded-2xl bg-white/[0.055] border border-white/10 flex items-center justify-center text-orange-200 mb-3">
                                <item.icon size={17} />
                              </div>
                              <p className="text-sm font-semibold text-zinc-50">{item.title}</p>
                              <p className="text-xs leading-6 text-zinc-500 mt-1">{item.copy}</p>
                            </motion.div>
                          ))}
                        </div>
                      </div>

                      <div className="p-8 sm:p-10 flex items-center">
                        <motion.div
                          initial={{ opacity: 0, y: 18 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: 0.18, duration: 0.7, ease: LUXURY_EASE }}
                          className="relative w-full rounded-[28px] border border-white/10 bg-white/[0.055] p-8 shadow-[0_22px_54px_rgba(0,0,0,0.28)] backdrop-blur-sm"
                        >
                          <motion.div
                            className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-orange-300/45 to-transparent"
                            animate={shouldReduceMotion ? undefined : { opacity: [0.35, 1, 0.35] }}
                            transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
                          />
                          <div className="relative w-20 h-20 rounded-[28px] mx-auto flex items-center justify-center border border-orange-300/25 bg-orange-500/10 shadow-[0_12px_30px_rgba(249,115,22,0.14)]" style={{ color: '#fed7aa' }}>
                            <motion.div
                              animate={shouldReduceMotion ? undefined : { rotate: [0, 8, -6, 0], y: [0, -2, 0] }}
                              transition={{ duration: 4.6, repeat: Infinity, ease: 'easeInOut' }}
                            >
                              <Navigation size={34} />
                            </motion.div>
                          </div>
                          <p className="text-center text-xl font-semibold tracking-tight text-zinc-50 mt-6">Ready for your next booking</p>
                          <p className="text-center text-sm text-zinc-500 mt-2 leading-7">
                            Book a service to unlock the full live tracker experience inside the customer portal.
                          </p>
                          <motion.button
                            whileHover={{ y: -2, scale: 1.01 }}
                            whileTap={{ scale: 0.99 }}
                            onClick={() => navigate('/customer/book')}
                            className="mt-6 w-full inline-flex items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold text-white transition-colors shadow-lg shadow-orange-600/20 bg-orange-600 hover:bg-orange-500"
                          >
                            <CalendarPlus size={16} />
                            Book a Service
                          </motion.button>
                        </motion.div>
                      </div>
                    </div>
                  </motion.section>
                ) : (
                  <motion.div
                    key="tracker-active"
                    variants={pageStagger}
                    initial={shouldReduceMotion ? false : 'hidden'}
                    animate="visible"
                    exit={{ opacity: 0, y: -16 }}
                    className="space-y-6"
                  >
                    <motion.section
                      variants={revealUp}
                      className="group relative overflow-hidden rounded-[30px] border border-white/10 bg-zinc-950/80 shadow-[0_34px_120px_rgba(0,0,0,0.50)] backdrop-blur-xl"
                    >
                      <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(12,12,13,0.96)_0%,rgba(18,18,20,0.92)_48%,rgba(7,7,8,0.96)_76%,rgba(249,115,22,0.12)_100%)]"></div>
                      <motion.div
                        className="absolute -right-16 -top-24 h-64 w-64 rounded-full bg-orange-500/[0.10] blur-3xl"
                        animate={shouldReduceMotion ? undefined : { x: [0, -14, 0], y: [0, 18, 0], scale: [1, 1.08, 1] }}
                        transition={{ duration: 10, repeat: Infinity, ease: 'easeInOut' }}
                      />
                      <motion.div
                        className="absolute -left-14 bottom-0 h-56 w-56 rounded-full bg-white/[0.06] blur-3xl"
                        animate={shouldReduceMotion ? undefined : { x: [0, 14, 0], y: [0, -10, 0], scale: [1, 0.96, 1] }}
                        transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
                      />
                      <div
                        className="absolute inset-0 opacity-[0.07]"
                        style={{
                          backgroundImage: 'linear-gradient(rgba(255,255,255,0.38) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.38) 1px, transparent 1px)',
                          backgroundSize: '38px 38px',
                          maskImage: 'radial-gradient(circle at center, rgba(0,0,0,0.9), transparent 85%)',
                        }}
                      ></div>
                      <motion.div
                        className="absolute inset-x-0 top-0 h-[3px]"
                        animate={shouldReduceMotion ? undefined : { opacity: [0.7, 1, 0.7] }}
                        transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
                        style={{ background: `linear-gradient(90deg, ${BRAND_ORANGE} 0%, #fb923c 42%, #cbd5e1 100%)` }}
                      />
                      <motion.div
                        className="absolute top-0 left-[-20%] h-full w-28 bg-gradient-to-r from-transparent via-white/60 to-transparent opacity-60 blur-xl"
                        animate={shouldReduceMotion ? undefined : { x: ['0%', '470%'] }}
                        transition={{ duration: 7.5, repeat: Infinity, ease: 'easeInOut' }}
                      />

                      <div className="relative p-6 sm:p-8">
                        <div className="grid gap-8 xl:grid-cols-[1.1fr_0.9fr]">
                          <motion.div variants={revealUp} className="space-y-6">
                            <div className="flex flex-wrap items-center gap-3">
                              <motion.div
                                whileHover={{ y: -2, scale: 1.01 }}
                                className="relative inline-flex items-center overflow-hidden rounded-[18px] border border-white/10 bg-white/[0.06] shadow-[0_18px_42px_rgba(0,0,0,0.25)]"
                              >
                                <motion.div
                                  className="absolute inset-y-0 left-0 w-12 opacity-60"
                                  animate={{ x: ['-100%', '300%'] }}
                                  transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                                  style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.9), transparent)' }}
                                />
                                <span className="px-2.5 py-2.5 text-[10px] font-bold tracking-[0.18em] text-white" style={{ backgroundColor: '#1d4ed8' }}>
                                  PH
                                </span>
                                <div className="px-4 py-2.5">
                                  <p className="text-[9px] font-semibold uppercase tracking-[0.24em] text-slate-400">Vehicle Plate</p>
                                  <span className="text-sm font-black tracking-[0.32em] text-slate-900">
                                    {(activeBooking.vehiclePlate || 'TBA').toUpperCase()}
                                  </span>
                                </div>
                              </motion.div>

                                <span className="inline-flex items-center gap-2 rounded-full border border-orange-300/25 bg-orange-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: '#fed7aa' }}>
                                <Sparkles size={13} />
                                Live service session
                              </span>
                            </div>

                            <div>
                              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">Vehicle in service</p>
                              <h3 className="text-[38px] sm:text-[48px] leading-none font-semibold tracking-[-0.06em] text-zinc-50 mt-3">
                                {vehicleLabel}
                              </h3>
                              <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-zinc-300">
                                <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 shadow-sm">
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-white shadow-sm"
                                    style={{ backgroundColor: vehicleColorAccent }}
                                  ></span>
                                  {activeBooking.vehicleColor || 'Color not specified'}
                                </span>
                                <span className="inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm" style={{ color: '#fed7aa', borderColor: 'rgba(251,146,60,0.35)', backgroundColor: 'rgba(249,115,22,0.11)' }}>
                                  <Wrench size={13} />
                                  {activeBooking.serviceName || activeBooking.serviceType || 'Active Service'}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {displayServices.map((serviceName) => (
                                <motion.span
                                  key={serviceName}
                                  whileHover={{ y: -1 }}
                                  className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-300 shadow-sm"
                                >
                                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: BRAND_ORANGE }}></span>
                                  {serviceName}
                                </motion.span>
                              ))}
                            </div>
                          </motion.div>

                          <motion.div variants={revealUp} className="space-y-4">
                            <div className="rounded-[28px] border border-white/10 bg-white/[0.055] p-5 shadow-[0_20px_54px_rgba(0,0,0,0.28)] backdrop-blur-sm">
                              <div className="flex items-start justify-between gap-4">
                                <div>
                                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">Estimated Completion</p>
                                  <motion.p
                                    initial={{ opacity: 0, y: 14 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.6, delay: 0.18, ease: LUXURY_EASE }}
                                    className="text-[42px] sm:text-[52px] font-semibold tracking-[-0.06em] text-zinc-50 mt-2"
                                  >
                                    {formatTimeValue(estimatedCompletion, activeBooking.bookingDate || activeBooking.date)}
                                  </motion.p>
                                </div>
                                <motion.div
                                  animate={{ y: [0, -4, 0], rotate: [0, 4, 0] }}
                                  transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
                                  className="w-12 h-12 rounded-2xl border border-orange-300/25 bg-orange-500/10 flex items-center justify-center"
                                  style={{ color: '#fed7aa' }}
                                >
                                  <Clock3 size={18} />
                                </motion.div>
                              </div>

                              <div className="mt-5 grid grid-cols-2 gap-3">
                                <div className="rounded-2xl border border-white/10 bg-white/[0.045] p-3.5">
                                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">Start Time</p>
                                  <p className="text-sm font-semibold text-zinc-100 mt-2">
                                    {formatTimeValue(startTime, activeBooking.bookingDate || activeBooking.date)}
                                  </p>
                                </div>
                                <div className="rounded-2xl border border-orange-300/25 bg-orange-500/10 p-3.5">
                                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: '#fed7aa' }}>Current Stage</p>
                                  <AnimatePresence mode="wait">
                                    <motion.p
                                      key={currentStageTitle}
                                      initial={shouldReduceMotion ? false : { opacity: 0, y: 5 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      exit={shouldReduceMotion ? undefined : { opacity: 0, y: -5 }}
                                      transition={{ duration: 0.34, ease: LUXURY_EASE }}
                                      className="text-sm font-semibold mt-2"
                                      style={{ color: '#ffedd5' }}
                                    >
                                      {currentStageTitle}
                                    </motion.p>
                                  </AnimatePresence>
                                </div>
                              </div>
                            </div>

                            <div className="rounded-[28px] border border-white/10 bg-white/[0.055] p-5 shadow-[0_18px_46px_rgba(0,0,0,0.25)]">
                              <div className="flex items-center justify-between gap-4">
                                <div>
                                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">Service Progress</p>
                                  <p className="text-sm text-zinc-400 mt-1">Premium 5-stage customer timeline</p>
                                </div>
                                <div className="text-right">
                                  <p className="text-[28px] font-semibold tracking-[-0.05em] text-zinc-50 tabular-nums">
                                    <AnimatedProgressValue value={trackerProgress} />
                                  </p>
                                </div>
                              </div>
                              <div className="mt-5 h-2.5 rounded-full bg-white/[0.08] overflow-hidden shadow-inner">
                                <motion.div
                                  className="h-full rounded-full"
                                  initial={shouldReduceMotion ? false : { width: 0 }}
                                  animate={{ width: `${trackerProgress}%` }}
                                  transition={{ duration: shouldReduceMotion ? 0 : 0.9, ease: LUXURY_EASE }}
                                  style={{ background: `linear-gradient(90deg, ${BRAND_ORANGE}, #fb923c, #facc15)` }}
                                />
                              </div>
                              <div className="mt-4 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
                                <span>Booking confirmed</span>
                                <span>Pickup ready</span>
                              </div>
                            </div>
                          </motion.div>
                        </div>

                        <div className="mt-8 grid gap-4 md:grid-cols-3">
                          {[
                            {
                              title: 'Assigned Detailer',
                              subtitle: detailerRole,
                              value: detailerName,
                              accent: 'slate',
                              icon: null,
                            },
                            {
                              title: 'Bay Assignment',
                              subtitle: 'Vehicle currently tracked in this service bay',
                              value: bayAssignment,
                              accent: 'orange',
                              icon: MapPin,
                            },
                            {
                              title: 'Last Update',
                              subtitle: 'Realtime refresh keeps this view current',
                              value: lastUpdatedLabel,
                              accent: 'slate-soft',
                              icon: Clock3,
                            },
                          ].map((meta, index) => (
                            <motion.div
                              key={meta.title}
                              variants={revealUp}
                              transition={{ delay: index * 0.06 }}
                              whileHover={{ y: -4, scale: 1.01 }}
                              className={`rounded-[24px] border p-4 shadow-[0_16px_40px_rgba(0,0,0,0.22)] ${meta.accent === 'orange'
                                  ? 'border-orange-300/25 bg-orange-500/10'
                                  : meta.accent === 'slate-soft'
                                    ? 'border-white/10 bg-white/[0.045]'
                                    : 'border-white/10 bg-white/[0.055]'
                                }`}
                            >
                              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">{meta.title}</p>
                              <div className="mt-3 flex items-center gap-3">
                                {meta.icon ? (
                                  <div
                                    className={`w-12 h-12 rounded-2xl border flex items-center justify-center ${meta.accent === 'orange'
                                        ? 'border-orange-300/25 bg-orange-500/10'
                                        : 'border-white/10 bg-white/[0.05]'
                                      }`}
                                    style={meta.accent === 'orange' ? { color: '#fed7aa' } : undefined}
                                  >
                                    <meta.icon size={18} />
                                  </div>
                                ) : (
                                  <div
                                    className="w-12 h-12 rounded-2xl flex items-center justify-center text-sm font-bold border"
                                    style={{ backgroundColor: 'rgba(249,115,22,0.12)', color: '#fed7aa', borderColor: 'rgba(251,146,60,0.32)' }}
                                  >
                                    {getInitials(detailerName)}
                                  </div>
                                )}
                                <div>
                                  <AnimatePresence mode="wait">
                                    <motion.p
                                      key={meta.value}
                                      initial={shouldReduceMotion ? false : { opacity: 0, y: 5 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      exit={shouldReduceMotion ? undefined : { opacity: 0, y: -5 }}
                                      transition={{ duration: 0.32, ease: LUXURY_EASE }}
                                      className="text-sm font-semibold text-zinc-50"
                                    >
                                      {meta.value}
                                    </motion.p>
                                  </AnimatePresence>
                                  <p className="text-xs text-zinc-500 mt-1">{meta.subtitle}</p>
                                </div>
                              </div>
                            </motion.div>
                          ))}
                        </div>
                      </div>
                    </motion.section>

                    <div className="grid grid-cols-1 xl:grid-cols-[1.2fr_0.8fr] gap-6">
                      <motion.section
                        variants={revealUp}
                        className="relative overflow-hidden rounded-[30px] border border-white/10 bg-zinc-950/78 shadow-[0_30px_96px_rgba(0,0,0,0.42)] p-6 sm:p-7 backdrop-blur-xl"
                      >
                        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-orange-300/45 to-transparent"></div>
                        <div className="relative flex items-start justify-between gap-4 mb-7">
                          <div>
                            <div className="flex items-center gap-2">
                              <ClipboardList size={18} className="text-orange-200" />
                              <h3 className="text-lg font-semibold tracking-tight text-zinc-50">Progress Stepper</h3>
                            </div>
                            <p className="text-sm text-zinc-400 mt-2">Customer-facing milestones from booking confirmation to pickup readiness.</p>
                          </div>
                          <span className="rounded-full bg-white/[0.05] border border-white/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
                            5-stage view
                          </span>
                        </div>

                        <div className="space-y-0">
                          {resolvedSteps.map((step, index) => {
                            const isCompleted = step.state === 'completed';
                            const isActive = step.state === 'active';
                            const isPickup = step.id === 'paid';

                            return (
                              <motion.div
                                key={step.id}
                                initial={shouldReduceMotion ? false : { opacity: 0, x: -20 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: shouldReduceMotion ? 0 : 0.16 + index * 0.08, duration: 0.55, ease: LUXURY_EASE }}
                                className="relative flex gap-4 pb-6 last:pb-0"
                              >
                                {index < resolvedSteps.length - 1 && (
                                  <>
                                    <span
                                      className="absolute left-[21px] top-11 w-[2px] h-[calc(100%-1rem)]"
                                      style={{ background: 'rgba(255,255,255,0.10)' }}
                                    ></span>
                                    {isCompleted && (
                                      <motion.span
                                        className="absolute left-[21px] top-11 w-[2px] origin-top"
                                        initial={shouldReduceMotion ? false : { height: 0 }}
                                        animate={{ height: 'calc(100% - 1rem)' }}
                                        transition={{ duration: shouldReduceMotion ? 0 : 0.75, delay: shouldReduceMotion ? 0 : 0.22 + index * 0.08, ease: LUXURY_EASE }}
                                        style={{ background: `linear-gradient(180deg, ${BRAND_ORANGE}, #fdba74)` }}
                                      ></motion.span>
                                    )}
                                  </>
                                )}

                                <div className="relative z-10 pt-1">
                                  {isCompleted ? (
                                    <motion.div
                                      initial={shouldReduceMotion ? false : { scale: 0.82, opacity: 0.72 }}
                                      animate={{ scale: 1, opacity: 1 }}
                                      transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                                      className="w-11 h-11 rounded-full flex items-center justify-center text-white shadow-[0_12px_30px_rgba(249,115,22,0.24)]"
                                      style={{ backgroundColor: BRAND_ORANGE }}
                                    >
                                      <Check size={16} />
                                    </motion.div>
                                  ) : isActive ? (
                                    <div className="relative w-11 h-11 flex items-center justify-center">
                                      <motion.span
                                        className="absolute inset-0 rounded-full border"
                                        animate={shouldReduceMotion ? undefined : { scale: [1, 1.18, 1], opacity: [0.32, 0.08, 0.32] }}
                                        transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
                                        style={{ borderColor: BRAND_ORANGE }}
                                      ></motion.span>
                                      <span className="absolute inset-[4px] rounded-full border bg-zinc-950" style={{ borderColor: '#fdba74' }}></span>
                                      <motion.span
                                        className="relative w-3.5 h-3.5 rounded-full"
                                        animate={shouldReduceMotion ? undefined : { scale: [1, 1.16, 1] }}
                                        transition={{ duration: 3.1, repeat: Infinity, ease: 'easeInOut' }}
                                        style={{ backgroundColor: BRAND_ORANGE }}
                                      ></motion.span>
                                    </div>
                                  ) : (
                                    <div className="w-11 h-11 rounded-full border-2 border-white/10 bg-white/[0.04] flex items-center justify-center text-xs font-semibold text-zinc-500">
                                      {index + 1}
                                    </div>
                                  )}
                                </div>

                                <motion.div
                                  whileHover={shouldReduceMotion ? undefined : { y: -3, scale: 1.006 }}
                                  transition={{ duration: 0.2, ease: LUXURY_EASE }}
                                  className={`customer-tracker-stage-card relative min-w-0 flex-1 overflow-hidden rounded-[24px] border p-4 transition-all duration-200 ${isPickup ? 'customer-tracker-stage-card--pickup' : ''} ${isActive
                                      ? 'customer-tracker-stage-card--active border-orange-300/30 bg-[linear-gradient(135deg,rgba(249,115,22,0.13)_0%,rgba(255,255,255,0.055)_100%)] shadow-[0_22px_54px_rgba(249,115,22,0.13)]'
                                      : isCompleted
                                        ? 'border-white/10 bg-white/[0.055]'
                                        : 'border-white/10 bg-white/[0.035]'
                                    }`}
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                      <p className={`text-sm font-semibold ${isCompleted ? 'text-zinc-100' : isActive ? '' : 'text-zinc-500'}`} style={isActive ? { color: '#fed7aa' } : undefined}>
                                        {step.title}
                                      </p>
                                      {step.state === 'pending' && (
                                        <p className="text-xs text-zinc-500 mt-2">Pending</p>
                                      )}
                                    </div>

                                    {isCompleted && (
                                      <span className="rounded-full bg-white/[0.05] border border-white/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
                                        Completed
                                      </span>
                                    )}

                                    {isActive && (
                                      <span
                                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em]"
                                        style={{ backgroundColor: 'rgba(249,115,22,0.13)', color: '#fed7aa' }}
                                      >
                                        Live
                                      </span>
                                    )}
                                  </div>

                                  {(isCompleted || isActive) && (
                                    <>
                                      <p className="text-xs text-zinc-400 mt-2 leading-relaxed">
                                        {step.customerDescription}
                                      </p>
                                      {step.stageSlotPhotos.length > 0 ? (
                                        <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-2">
                                          <div className="mb-2 flex items-center gap-2 px-1">
                                            <Camera size={14} className="text-zinc-500 shrink-0" aria-hidden />
                                            <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">
                                              {step.id === 'completed' ? 'QC Form' : 'Service photos'}
                                            </span>
                                          </div>
                                          <div
                                            className={
                                              step.id === 'completed'
                                                ? 'grid grid-cols-1 gap-2 max-w-xs'
                                                : 'grid grid-cols-2 gap-2 sm:grid-cols-3'
                                            }
                                          >
                                            {step.stageSlotPhotos.map((shot, shotIdx) => (
                                              <StagePhotoThumbnail
                                                key={`${shot.label}-${shot.url}`}
                                                shot={shot}
                                                shotIdx={shotIdx}
                                                stepTitle={step.title}
                                                onOpen={() =>
                                                  setStagePhotoLightbox({
                                                    stepTitle: step.title,
                                                    items: step.stageSlotPhotos.map((x) => ({ url: x.url, label: x.label })),
                                                    index: shotIdx,
                                                  })
                                                }
                                              />
                                            ))}
                                          </div>
                                        </div>
                                      ) : isActive && step.id === 'completed' ? (
                                        <p className="text-xs text-zinc-400 mt-3 leading-relaxed">
                                          Upload pending — awaiting QC form photo from the shop.
                                        </p>
                                      ) : null}
                                      <p className="text-[11px] text-zinc-500 mt-2">{step.timestamp}</p>
                                    </>
                                  )}

                                  {isActive && (
                                    <p className="text-xs font-medium mt-3" style={{ color: '#fed7aa' }}>
                                      {step.helperText}
                                    </p>
                                  )}
                                </motion.div>
                              </motion.div>
                            );
                          })}
                        </div>
                      </motion.section>

                      <motion.section
                        variants={revealUp}
                        className="relative overflow-hidden rounded-[30px] border border-white/10 bg-zinc-950/78 shadow-[0_30px_96px_rgba(0,0,0,0.42)] p-6 sm:p-7 backdrop-blur-xl"
                      >
                        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-orange-300/35 to-transparent"></div>
                        <div className="relative flex items-start justify-between gap-4 mb-7">
                          <div>
                            <div className="flex items-center gap-2">
                              <Wrench size={18} className="text-orange-200" />
                              <h3 className="text-lg font-semibold tracking-tight text-zinc-50">Service Details</h3>
                            </div>
                            <p className="text-sm text-zinc-400 mt-2">Booked services, bay placement, and customer-facing service notes.</p>
                          </div>
                          <span className="rounded-full bg-orange-500/10 border border-orange-300/25 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-orange-200">
                            Active booking
                          </span>
                        </div>

                        <div className="space-y-5">
                          <motion.div
                            variants={revealUp}
                            className="rounded-[24px] border border-white/10 bg-white/[0.04] p-4"
                          >
                            <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500 mb-3">Booked Services</p>
                            <div className="space-y-3">
                              {displayServices.map((serviceName, index) => (
                                <motion.div
                                  key={serviceName}
                                  initial={shouldReduceMotion ? false : { opacity: 0, x: 14 }}
                                  animate={{ opacity: 1, x: 0 }}
                                  transition={{ delay: shouldReduceMotion ? 0 : 0.12 + index * 0.06, duration: 0.45, ease: LUXURY_EASE }}
                                  whileHover={shouldReduceMotion ? undefined : { x: 4 }}
                                  className="flex items-start gap-3 rounded-2xl bg-white/[0.05] border border-white/10 px-4 py-3 shadow-sm"
                                >
                                  <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ backgroundColor: BRAND_ORANGE }}></span>
                                  <p className="text-sm text-zinc-300">{serviceName}</p>
                                </motion.div>
                              ))}
                            </div>
                          </motion.div>

                          <div className="grid gap-3 sm:grid-cols-2">
                            <motion.div variants={revealUp} className="rounded-[24px] border border-orange-300/25 bg-orange-500/10 p-4">
                              <p className="text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: '#fed7aa' }}>Bay Assignment</p>
                              <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-orange-300/25 bg-black/20 px-3 py-1.5 text-xs font-semibold" style={{ color: '#fed7aa' }}>
                                <MapPin size={13} />
                                {bayAssignment}
                              </div>
                            </motion.div>

                            <motion.div variants={revealUp} className="rounded-[24px] border border-white/10 bg-white/[0.04] p-4">
                              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">Vehicle Identity</p>
                              <div className="mt-3">
                                <p className="text-sm font-semibold text-zinc-50">{(activeBooking.vehiclePlate || 'TBA').toUpperCase()}</p>
                                <p className="text-xs text-zinc-500 mt-1">{activeBooking.vehicleColor || 'Color pending'} • {vehicleLabel}</p>
                              </div>
                            </motion.div>
                          </div>

                          <motion.div
                            variants={revealUp}
                            className={`rounded-[24px] border p-4 ${latestStaffNote ? 'border-orange-300/25 bg-orange-500/10' : 'border-white/10 bg-white/[0.04]'}`}
                          >
                            <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500 mb-3">Staff Notes</p>
                            {latestStaffNote ? (
                              <p className="text-sm leading-7 text-zinc-300">{latestStaffNote}</p>
                            ) : (
                              <p className="text-sm leading-7 text-zinc-500">
                                No staff note has been added yet. Any customer-safe remarks or readiness notes will appear here automatically.
                              </p>
                            )}
                          </motion.div>

                          <motion.div
                            variants={revealUp}
                            className="rounded-[24px] border border-white/10 bg-white/[0.045] p-4 shadow-sm"
                          >
                            <div className="flex items-start gap-3">
                              <div className="w-10 h-10 rounded-2xl bg-white/[0.055] border border-white/10 flex items-center justify-center text-orange-200 shrink-0">
                                <Clock3 size={16} />
                              </div>
                              <div>
                                <p className="text-sm font-semibold text-zinc-50">Live service timing</p>
                                <p className="text-xs text-zinc-500 mt-1 leading-6">
                                  ETA {formatTimeValue(estimatedCompletion, activeBooking.bookingDate || activeBooking.date)} • Started {formatTimeValue(startTime, activeBooking.bookingDate || activeBooking.date)}
                                </p>
                              </div>
                            </div>
                          </motion.div>
                        </div>
                      </motion.section>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </main>
        </div>
      </div>

      <AnimatePresence>
        {stagePhotoLightbox ? (() => {
          const lb = stagePhotoLightbox;
          const current = lb.items[lb.index];
          if (!current) return null;
          const total = lb.items.length;
          const canPrev = lb.index > 0;
          const canNext = lb.index < total - 1;
          const ariaTitle = `${lb.stepTitle} — ${current.label}`;
          const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
          const hiResSrc = toCloudinaryHighResDeliveryUrl(current.url, dpr);
          return (
            <motion.div
              className="fixed inset-0 z-[110] flex items-center justify-center bg-black/82 backdrop-blur-md p-4"
              role="dialog"
              aria-modal="true"
              aria-label={ariaTitle}
              onClick={() => setStagePhotoLightbox(null)}
              initial={shouldReduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={shouldReduceMotion ? undefined : { opacity: 0 }}
              transition={{ duration: 0.28, ease: LUXURY_EASE }}
            >
              <motion.div
                className="relative max-w-4xl w-full max-h-[90vh] flex flex-col px-10 sm:px-12"
                onClick={(e) => e.stopPropagation()}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 24, scale: 0.965 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, y: 16, scale: 0.975 }}
                transition={{ duration: 0.44, ease: LUXURY_EASE }}
              >
                <button
                  type="button"
                  onClick={() => setStagePhotoLightbox(null)}
                  className="absolute -top-11 right-0 text-white/85 hover:text-white text-sm font-semibold flex items-center gap-1 z-10"
                >
                  Close
                </button>
                <div className="relative flex w-full items-center justify-center">
                  {total > 1 && (
                    <motion.button
                      type="button"
                      disabled={!canPrev}
                      aria-label="Previous photo"
                      onClick={() =>
                        setStagePhotoLightbox((p) =>
                          p && p.index > 0 ? { ...p, index: p.index - 1 } : p,
                        )
                      }
                      whileHover={shouldReduceMotion ? undefined : { x: -2, scale: 1.03 }}
                      whileTap={shouldReduceMotion ? undefined : { scale: 0.97 }}
                      className="absolute left-0 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white shadow-lg transition hover:bg-black/60 disabled:pointer-events-none disabled:opacity-25 sm:h-11 sm:w-11"
                    >
                      <ChevronLeft size={22} strokeWidth={2.5} aria-hidden />
                    </motion.button>
                  )}
                  <AnimatePresence mode="wait">
                    <motion.img
                      key={hiResSrc}
                      src={hiResSrc}
                      alt=""
                      initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.975, filter: 'blur(8px)' }}
                      animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                      exit={shouldReduceMotion ? undefined : { opacity: 0, scale: 0.985, filter: 'blur(4px)' }}
                      transition={{ duration: 0.38, ease: LUXURY_EASE }}
                      className="w-full max-h-[min(85vh,900px)] object-contain rounded-2xl shadow-2xl border border-white/10 bg-slate-950/40"
                    />
                  </AnimatePresence>
                  {total > 1 && (
                    <motion.button
                      type="button"
                      disabled={!canNext}
                      aria-label="Next photo"
                      onClick={() =>
                        setStagePhotoLightbox((p) =>
                          p && p.index < p.items.length - 1 ? { ...p, index: p.index + 1 } : p,
                        )
                      }
                      whileHover={shouldReduceMotion ? undefined : { x: 2, scale: 1.03 }}
                      whileTap={shouldReduceMotion ? undefined : { scale: 0.97 }}
                      className="absolute right-0 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white shadow-lg transition hover:bg-black/60 disabled:pointer-events-none disabled:opacity-25 sm:h-11 sm:w-11"
                    >
                      <ChevronRight size={22} strokeWidth={2.5} aria-hidden />
                    </motion.button>
                  )}
                </div>
                <AnimatePresence mode="wait">
                  <motion.p
                    key={ariaTitle}
                    initial={shouldReduceMotion ? false : { opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={shouldReduceMotion ? undefined : { opacity: 0, y: -5 }}
                    transition={{ duration: 0.25, ease: LUXURY_EASE }}
                    className="text-center text-white/85 text-xs mt-3 font-medium"
                  >
                    {ariaTitle}
                  </motion.p>
                </AnimatePresence>
                {total > 1 && (
                  <p className="text-center text-white/50 text-[11px] mt-1 font-medium tabular-nums">
                    {lb.index + 1} / {total} - arrows or left/right keys
                  </p>
                )}
              </motion.div>
            </motion.div>
          );
        })() : null}
      </AnimatePresence>

      <style>{`
        @keyframes ring {
          0% { transform: rotate(0); }
          5% { transform: rotate(15deg); }
          10% { transform: rotate(-10deg); }
          15% { transform: rotate(15deg); }
          20% { transform: rotate(-10deg); }
          25% { transform: rotate(0); }
          100% { transform: rotate(0); }
        }

        @keyframes customerTrackerPickupSheen {
          0%, 42% { transform: translateX(-130%) skewX(-18deg); opacity: 0; }
          54% { opacity: 0.22; }
          72%, 100% { transform: translateX(180%) skewX(-18deg); opacity: 0; }
        }

        .customer-live-tracker-shell {
          color-scheme: dark;
        }

        .customer-live-tracker-cinema {
          background:
            radial-gradient(circle at 16% 0%, rgba(249,115,22,0.10), transparent 30%),
            radial-gradient(circle at 86% 12%, rgba(255,255,255,0.055), transparent 26%),
            linear-gradient(180deg, #050505 0%, #080808 48%, #050505 100%);
        }

        .customer-tracker-stage-card {
          transform: translateZ(0);
          will-change: transform, box-shadow, border-color;
        }

        .customer-tracker-stage-card::before {
          content: "";
          position: absolute;
          inset: 0;
          border-radius: inherit;
          pointer-events: none;
          background:
            radial-gradient(circle at top right, rgba(249,115,22,0.16), transparent 36%),
            linear-gradient(135deg, rgba(255,255,255,0.065), transparent 40%);
          opacity: 0;
          transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1);
        }

        .customer-tracker-stage-card:hover::before,
        .customer-tracker-stage-card--active::before {
          opacity: 1;
        }

        .customer-tracker-stage-card--pickup::after {
          content: "";
          position: absolute;
          top: -35%;
          bottom: -35%;
          left: 0;
          width: 32%;
          pointer-events: none;
          background: linear-gradient(90deg, transparent, rgba(251,191,36,0.22), transparent);
          filter: blur(10px);
          animation: customerTrackerPickupSheen 5.8s ease-in-out infinite;
        }

        .customer-tracker-stage-card--pickup.customer-tracker-stage-card--active {
          box-shadow:
            0 22px 58px rgba(249,115,22,0.14),
            inset 0 1px 0 rgba(255,255,255,0.08);
        }

        @media (prefers-reduced-motion: reduce) {
          .customer-live-tracker-shell *,
          .customer-live-tracker-shell *::before,
          .customer-live-tracker-shell *::after {
            animation-duration: 0.001ms !important;
            animation-iteration-count: 1 !important;
            scroll-behavior: auto !important;
            transition-duration: 0.001ms !important;
          }

          .customer-live-tracker-cinema {
            background: #050505;
          }
        }
      `}</style>
    </>
  );
}
