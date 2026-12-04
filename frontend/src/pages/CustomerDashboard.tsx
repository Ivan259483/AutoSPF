import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useAuth } from '../contexts/AuthContext';
import { useLocation, useNavigate } from 'react-router-dom';
import { NotificationService, SystemNotification } from '../lib/notification-service';
import { toast } from 'sonner';
import { invalidate } from '../lib/queryCache';
import { fetchSlotRange } from '@/components/sales/calendar/calendarService';
import {
  AVAILABILITY_UPDATED_EVENT,
  ensureAvailabilityRealtimeSync,
  mapRangeSummaryToCustomerDay,
} from '@/lib/availabilitySync';
import { getAvailabilityBadge } from '@/lib/availabilityBadge';
import {
  BOOKING_NOT_SUBMITTED_LABEL,
  BOOKING_TIME_CONFLICT_MESSAGE,
  buildBookingConflictEventId,
  buildBookingTransportEventId,
  createBookingFailureNotificationGuard,
  createBookingRequestId,
  type BookingFailureEvent,
  type BookingFailureSource,
} from '@/lib/booking-failure';
import api, { BACKEND_API_URL, ensureBackendAuthToken, getStoredAuthToken } from '../lib/api';
import { resolveMediaUrl } from '../lib/media-url';
import { useLiveJobs, type BookingStatusEvent } from '../hooks/useLiveJobs';
import { isValidPhilippineMobileInput, isValidPhilippineBookingContact, formatContactNoInputFromProfile, normalizePhilippineMobileForBooking, normalizePhilippineMobileInput, resolveProfilePhoneDisplay } from '../lib/phone';
import { normalizePlateNumber } from '../lib/plate';
import { resolveProfileImage } from '../lib/profile-image';
import { getPasswordPolicyError } from '../lib/password-policy';
import { usePublishedBookingPackages, type VehiclePriceKey } from '../lib/customer-booking-catalog';
import {
  BOOKING_TERMS_DOCUMENT_TITLE,
  BOOKING_TERMS_INTRO,
  BOOKING_TERMS_LAST_UPDATED,
  BOOKING_TERMS_SECTIONS,
  BOOKING_TERMS_SUMMARY,
  BOOKING_TERMS_VERSION,
} from '../lib/booking-terms';
import {
  DASHBOARD_TRACKER_STEP_MEDIA_STAGE,
  getCustomerStageSlotPhotos,
  resolveTrackerStageDescription,
} from '../lib/customer-tracker-stage-media';
import { resolveCustomerTrackerStage } from '../lib/customer-tracker-stage';
import {
  bookingShowsCustomerLiveTracker,
  isForwardTrackerStageTransition,
  normTrackerStr,
  pickCustomerLiveTrackerBooking,
  bookingCustomerTrackingState,
  bookingHasCompletedCustomerHandover,
  bookingTrackingIsCompleted,
  pickCustomerCompletedTrackerBooking,
} from '../lib/customer-live-tracker-pick';
import { toCloudinaryHighResDeliveryUrl, toCloudinaryEvidenceThumbUrl } from '../lib/cloudinary-delivery-url';
import { CustomerDashboardServicesShowcase } from '../components/customer/CustomerDashboardServicesShowcase';
import { CustomerServiceCompleteCard } from '../components/customer/CustomerServiceCompleteCard';
import { CustomerDashboardOverviewStrip } from '../components/customer/CustomerDashboardOverviewStrip';
import CustomerGarageVehicleSilhouette from '../components/customer/CustomerGarageVehicleSilhouette';
import { CustomerPaymentHistorySection } from '../components/customer/CustomerPaymentHistorySection';
import CustomerNotificationCenter from '../components/customer/notifications/CustomerNotificationCenter';
import {
  CustomerDashboardHomeSkeleton,
  CustomerDocumentsSkeleton,
  CustomerRewardsSkeleton,
  CustomerServicesSkeleton,
} from '../components/customer/CustomerSkeleton';
import { compressImageForBookingProof, compressProfilePhoto } from '../lib/compress-image-for-upload';
import VehicleGarageForm from '@/components/shared/VehicleGarageForm';
import { CustomerSidebarAnimatedIcon } from '@/components/customer/CustomerSidebarAnimatedIcon';
import {
  CUSTOMER_LIVE_TRACKER_HORIZONTAL_STEPS,
  CustomerLiveTrackerHorizontalStepper,
} from '@/components/customer/CustomerLiveTrackerHorizontalStepper';
import {
  ADD_VEHICLE_TYPE_LABELS,
  BOOKING_YEAR_OPTIONS,
  CAR_BRANDS,
  getVehiclePriceKey,
  getVehiclePriceKeyForPricingCategory,
  getVehiclePricingCategoryLabel,
  validateVehicleGarageForm,
  type VehicleGarageFormValues,
} from '@/components/shared/vehicle-garage-constants';
import { garageFormToApiPayload, getVehicleClassificationCorrection, normalizeVehicleColorDisplay } from '@/lib/vehicle-service';
import { getVehicleAccentTheme, getVehicleCardTheme } from '@/lib/vehicle-card-theme';
import {
  type CustomerGarageLoadState,
  getCatalogBookingVehicleAction,
  getLoadedCustomerGarageState,
  getFunnelVehicleId,
  isCustomerGarageLoaded,
  readCustomerBookingFunnelDraft,
  resetCustomerBookingPackageIntent,
  resolveFunnelVehicleId,
  shouldShowGarageOnboarding,
  updateCustomerBookingFunnelDraft,
} from '@/lib/customer-booking-funnel';

type DashboardSection = 'dashboard' | 'scan' | 'services' | 'settings' | 'documents' | 'rewards' | 'tracker' | 'payments';
type CustomerVehicleFetchResult =
  | { status: 'loaded'; count: number }
  | { status: 'error'; message: string }
  | { status: 'stale' };
const CUSTOMER_BOOKINGS_DATA_SECTIONS: readonly DashboardSection[] = ['dashboard', 'services', 'documents', 'rewards', 'tracker', 'payments'];
const CUSTOMER_SKELETON_SECTIONS: readonly DashboardSection[] = ['dashboard', 'services', 'documents', 'rewards', 'payments'];

type ScanUpload = {
  id: string;
  name: string;
  size: number;
  preview: string;
};

/** When false, AI Inspection History shows a Soon badge, is not clickable, and ?section=scan is redirected away. */
const AI_INSPECTION_HISTORY_ENABLED = false;
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'sidebar_collapsed';
const CUSTOMER_UI = {
  primary: '#2563EB',
  primaryDark: '#1D4ED8',
  gold: '#F59E0B',
  success: '#10B981',
  successDark: '#059669',
  warning: '#F97316',
  danger: '#EF4444',
  heading: '#0F172A',
  subtext: '#64748B',
  card: '#FFFFFF',
  page: '#F8FAFC',
  border: '#E2E8F0',
  hover: '#F1F5F9',
} as const;
const CUSTOMER_SECTION_LABEL = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500';
const CUSTOMER_PRIMARY_BUTTON = 'rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700';
const CUSTOMER_SETTINGS_LABEL_CLASS = 'block text-xs font-semibold text-slate-700';
const CUSTOMER_SETTINGS_INPUT_CLASS = 'w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500';
const CUSTOMER_SETTINGS_SELECT_CLASS = 'w-full appearance-none rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 pr-10 text-sm font-medium text-slate-800 shadow-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10';

function normalizeInternationalPhoneInput(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

function isValidInternationalPhoneInput(raw: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(normalizeInternationalPhoneInput(raw));
}

function resolveCustomerDashboardSection(pathname: string, searchString: string): DashboardSection {
  if (pathname === '/customer/services') return 'services';
  if (pathname === '/customer/book') return 'dashboard';

  const search = new URLSearchParams(searchString);
  const s = search.get('section');
  return s === 'settings'
    ? 'settings'
    : s === 'services'
        ? 'services'
        : s === 'scan' && AI_INSPECTION_HISTORY_ENABLED
          ? 'scan'
          : s === 'documents'
            ? 'documents'
            : s === 'payments'
              ? 'payments'
              : s === 'rewards'
                ? 'rewards'
                : s === 'tracker'
                  ? 'tracker'
                  : 'dashboard';
}

function getStoredSidebarCollapsed() {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

// ---- STATIC DATA FOR BOOKING ----
/** Preset names matching Add Vehicle color swatches (custom colors use free-text). */
const EDIT_VEHICLE_COLOR_PRESETS = ['White', 'Black', 'Silver', 'Gray', 'Blue', 'Red', 'Green', 'Yellow', 'Orange', 'Brown', 'Gold', 'Purple', 'Pink', 'Beige', 'Bronze', 'Two-Tone'] as const;

const CUSTOMER_VEHICLE_TYPE_ICONS: Record<string, string> = {
  hatchback: 'solar:car-2-bold',
  sedan: 'solar:car-bold',
  midsized: 'solar:car-bold',
  suv: 'solar:bus-bold',
  'pick up': 'solar:bus-bold',
  pickup: 'solar:bus-bold',
  'large suv / van': 'solar:bus-bold',
  highend: 'solar:car-bold',
  'highend sedan': 'solar:car-bold',
};

const BOOKING_PACKAGE_ACCENTS: Record<string, { border: string; tint: string; badge: string; text: string }> = {
  spf80: { border: '#3B82F6', tint: '#EFF6FF', badge: '#DBEAFE', text: '#1D4ED8' },
  spf89: { border: CUSTOMER_UI.primary, tint: '#EFF6FF', badge: '#DBEAFE', text: '#1D4ED8' },
  spf99: { border: CUSTOMER_UI.gold, tint: '#FFFBEB', badge: '#FEF3C7', text: '#B45309' },
  spf101: { border: CUSTOMER_UI.gold, tint: '#FFFBEB', badge: '#FEF3C7', text: '#B45309' },
};

function getCustomerVehicleTypeIcon(type?: string | null): string {
  return CUSTOMER_VEHICLE_TYPE_ICONS[(type || '').toLowerCase()] || 'solar:car-bold';
}

function getBookingPackageAccent(packageId?: string | null) {
  return BOOKING_PACKAGE_ACCENTS[packageId || ''] || BOOKING_PACKAGE_ACCENTS.spf80;
}

const VEHICLE_OPTIONS = [
  { type: "hatchback", label: "Hatchback", icon: "lucide:car-front" },
  { type: "sedan", label: "Sedan", icon: "lucide:car" },
  { type: "midsized", label: "Midsize", icon: "lucide:car" },
  { type: "suv", label: "SUV", icon: "lucide:truck" },
  { type: "pickup", label: "Pickup", icon: "lucide:truck" },
  { type: "largesuv", label: "Large SUV / Van", icon: "lucide:truck" },
  { type: "highend", label: "High-end Sedan", icon: "lucide:crown" },
];

const SCAN_FLOW_STEPS = [
  {
    title: 'AI Inspection History',
    desc: 'Upload a clean exterior photo set or a quick walkaround capture.',
    icon: 'solar:camera-add-linear',
    tag: 'Input',
  },
  {
    title: 'AI detects defects',
    desc: 'Scratches, dents, swirl marks, chips, and paint inconsistencies are isolated panel by panel.',
    icon: 'solar:scanner-linear',
    tag: 'Vision',
  },
  {
    title: 'System identifies problem areas',
    desc: 'Severity is grouped into priority zones with repair recommendations for each section.',
    icon: 'solar:danger-triangle-linear',
    tag: 'Severity',
  },
  {
    title: '3D vehicle model generation',
    desc: 'A digital body map is assembled to anchor every detected issue in a clear layout.',
    icon: 'solar:car-linear',
    tag: '3D',
  },
  {
    title: 'AR repair simulation',
    desc: 'Before and after visualization helps you inspect the expected repair outcome in context.',
    icon: 'solar:routing-2-linear',
    tag: 'AR',
  },
  {
    title: 'System calculates price',
    desc: 'Labor, materials, and suggested services are bundled into a guided cost estimate.',
    icon: 'solar:document-text-linear',
    tag: 'Estimate',
  },
  {
    title: 'Customer confirms',
    desc: 'Approve the recommendation and proceed to booking with the generated estimate.',
    icon: 'solar:check-circle-linear',
    tag: 'Confirm',
  },
] as const;

const SCAN_HIGHLIGHTS = [
  { value: '14', label: 'repair zones mapped' },
  { value: '<45s', label: 'AI review target' },
  { value: '3D + AR', label: 'visual output layers' },
] as const;

const SCAN_DAMAGE_ZONES = [
  { title: 'Front bumper', note: 'Impact scuffs and lower lip abrasion', tone: '#ef4444', bg: '#fef2f2' },
  { title: 'Driver fender', note: 'Light crease with paint disruption', tone: '#f59e0b', bg: '#fffbeb' },
  { title: 'Hood edge', note: 'Stone chip cluster and swirl build-up', tone: '#0ea5e9', bg: '#eff6ff' },
] as const;

const SCAN_PRICING: Record<string, { low: number; recommended: number; high: number }> = {
  hatchback: { low: 18500, recommended: 21400, high: 26800 },
  sedan: { low: 20500, recommended: 23600, high: 29800 },
  midsized: { low: 21900, recommended: 24700, high: 31200 },
  suv: { low: 23800, recommended: 27200, high: 34600 },
  pickup: { low: 24400, recommended: 28100, high: 35800 },
  largesuv: { low: 26900, recommended: 30500, high: 39200 },
  highend: { low: 31200, recommended: 34800, high: 46500 },
};

const formatPeso = (amount: number) => `₱${amount.toLocaleString()}`;

const toTitleCase = (str: string) =>
  str.replace(/\w\S*/g, (txt) => txt.charAt(0).toUpperCase() + txt.slice(1).toLowerCase());

const formatTitleCaseDisplay = (value: unknown, fallback = '—') => {
  const raw = String(value ?? '').trim();
  if (raw.toLowerCase() === 'not specified') return 'Not specified';
  const formatted = toTitleCase(raw);
  return formatted || fallback;
};

const formatPlateDisplay = (value: unknown, fallback = '—') => {
  const formatted = String(value ?? '').trim().toUpperCase();
  return formatted || fallback;
};

function normalizeTrackerDeepLinkStage(value: unknown) {
  const stage = normTrackerStr(value);
  const aliases: Record<string, string> = {
    completed: 'quality_check',
    paid: 'ready_pickup',
    ready_for_pickup: 'ready_pickup',
    ready_for_payment: 'payment_due',
  };
  return aliases[stage] || stage;
}

function parseClockTimeToMinutes(value: unknown): number | null {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '--') return null;
  const match = raw.match(/(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?/i);
  if (!match) return null;

  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridiem = match[3]?.toLowerCase().replace(/\./g, '');

  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (hour === 12) hour = 0;
    if (meridiem === 'pm') hour += 12;
  } else if (hour > 23) {
    return null;
  }

  return hour * 60 + minute;
}

function formatMinutesAsLocaleTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const date = new Date(2026, 0, 1, Math.floor(normalized / 60), normalized % 60);
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true });
}

function formatTrackerClockLabel(value: unknown, fallback = '--'): string {
  const minutes = parseClockTimeToMinutes(value);
  if (minutes == null) {
    const raw = String(value ?? '').trim();
    return raw && raw !== '--' ? raw : fallback;
  }
  return formatMinutesAsLocaleTime(minutes);
}

function formatTrackerUpdatedLabel(value: unknown): string {
  if (!value) return 'Live sync active';
  const d = new Date(value as string);
  if (Number.isNaN(d.getTime())) return 'Live sync active';
  return `Updated ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true })}`;
}

const formatVehicleMakeModelDisplay = (make: unknown, model: unknown) =>
  [
    formatTitleCaseDisplay(make, ''),
    formatTitleCaseDisplay(model, ''),
  ].filter(Boolean).join(' ') || '—';

const formatFileSize = (size: number) => {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

/** Long hex / opaque IDs should not appear as “plates” or titles in customer UI. */
function looksLikeOpaqueTechnicalId(value: unknown): boolean {
  const s = String(value ?? '').trim();
  if (s.length < 16) return false;
  if (/^[a-f0-9]{16,}$/i.test(s)) return true;
  if (/^[a-f0-9-]{20,}$/i.test(s)) return true;
  // e.g. Firebase-style "hex32:hex32" wrongly stored as plate
  if (/^[a-f0-9]{16,}:[a-f0-9]{16,}$/i.test(s)) return true;
  return false;
}

function displayVehicleLabel(plate: unknown, fallback = 'Your vehicle'): string {
  if (plate == null || String(plate).trim() === '') return fallback;
  const s = String(plate).trim();
  if (looksLikeOpaqueTechnicalId(s)) return fallback;
  if (s.length > 14) return `${s.slice(0, 12)}…`;
  return s;
}

function displayServiceTitle(raw: unknown, fallback = 'Service'): string {
  const s = String(raw ?? '').trim();
  if (!s || looksLikeOpaqueTechnicalId(s)) return fallback;
  return s;
}

function parseBookingCalendarDate(dateRaw: unknown): Date | null {
  if (!dateRaw) return null;
  const raw = String(dateRaw).trim();
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const parsed = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatBookingDayLabel(dateRaw: unknown): string {
  const d = parseBookingCalendarDate(dateRaw);
  if (!d) return 'Date to be confirmed';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function humanizeBookingStatus(statusRaw: unknown): string {
  const raw = String(statusRaw || 'pending').toLowerCase().replace(/-/g, '_');
  const map: Record<string, string> = {
    pending: 'Pending',
    pending_confirmation: 'Awaiting confirmation',
    approved: 'Approved',
    confirmed: 'Confirmed',
    assigned: 'Detailer assigned',
    received: 'Vehicle received',
    in_progress: 'Service in progress',
    completed: 'Quality check',
    paid: 'Payment received',
    ready_pickup: 'Ready for pickup',
    released: 'Vehicle returned',
    rejected: 'Not approved',
    cancelled: 'Cancelled',
  };
  if (map[raw]) return map[raw];
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatActivityWhen(booking: any): string {
  const d = new Date(booking.updatedAt || booking.createdAt || Date.now());
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Plate string from garage API record or UI object (supports plate / plateNumber / licensePlate). */
function resolveGarageVehiclePlate(v: any): string {
  if (!v || typeof v !== 'object') return '';
  const raw = v.plate ?? v.plateNumber ?? v.licensePlate;
  return String(raw ?? '').trim();
}

function normalizeVehicleYear(value: any): string {
  return String(value ?? '').trim();
}

/** Normalize API vehicle → garage / booking UI shape (single source of truth). */
function mapCustomerVehicleApiRecord(v: any) {
  const year = normalizeVehicleYear(v.year);
  return {
    _id: v._id || v.id,
    id: v._id || v.id,
    plate: resolveGarageVehiclePlate(v) || '',
    year,
    make: v.make || '',
    model: v.model || '',
    name: [year, v.make, v.model].filter(Boolean).join(' ') || v.name || '',
    color: normalizeVehicleColorDisplay(v.color),
    standardColor: v.standardColor || null,
    factoryColorName: v.factoryColorName || '',
    paintCode: v.paintCode || '',
    finishType: v.finishType || '',
    colorHex: v.colorHex || '',
    colorSource: v.colorSource || null,
    type: v.vehicleType || v.type || '',
    transmission: v.transmission || '',
    fuelType: v.fuelType || '',
    pricingCategory: v.pricingCategory ?? null,
    pricingCategorySource: v.pricingCategorySource ?? null,
    pricingCategoryNeedsReview: Boolean(v.pricingCategoryNeedsReview),
    generation: v.generation || '',
    facelift: v.facelift || '',
    drivetrain: v.drivetrain || '',
  };
}

function finiteCustomerPrice(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

type CustomerResolvedBookingPackage = {
  id?: string | null;
  serviceId?: string | null;
  name: string;
  packageKey: string;
  packageCode: string;
  available: boolean;
  promoPrice: number | null;
  srp: number | null;
  savings: number | null;
  protectionYears?: number | null;
  duration?: string | null;
  shortDescription?: string | null;
  description?: string | null;
  inclusions?: string[];
  badge?: string | null;
};

type CatalogBookingIntent = {
  packageId: string;
  browsedPriceTier: VehiclePriceKey | null;
  browsedPrice: number | null;
};

function mapCustomerResolvedPackage(raw: any): CustomerResolvedBookingPackage | null {
  const packageCode = String(raw?.packageCode || '').trim().toUpperCase();
  const packageKey = String(raw?.packageKey || packageCode).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const name = String(raw?.name || '').trim();
  if (!packageKey || !name) return null;
  return {
    id: raw?.id || raw?._id || null,
    serviceId: raw?.serviceId || raw?.id || raw?._id || null,
    name,
    packageKey,
    packageCode,
    available: raw?.available === true,
    promoPrice: finiteCustomerPrice(raw?.promoPrice),
    srp: finiteCustomerPrice(raw?.srp),
    savings: finiteCustomerPrice(raw?.savings),
    protectionYears: finiteCustomerPrice(raw?.protectionYears),
    duration: typeof raw?.duration === 'string' ? raw.duration : null,
    shortDescription: typeof raw?.shortDescription === 'string' ? raw.shortDescription : null,
    description: typeof raw?.description === 'string' ? raw.description : null,
    inclusions: Array.isArray(raw?.inclusions) ? raw.inclusions.filter((item: unknown) => typeof item === 'string') : [],
    badge: typeof raw?.badge === 'string' ? raw.badge : null,
  };
}

function bookingRowId(booking: any): string {
  return String(booking?.id || booking?._id || '').trim();
}

const MONGO_OBJECT_ID_RE = /^[a-f\d]{24}$/i;

function resolveCustomerReceiptOrderId(orderId: string, bookings: any[]): string {
  const trimmed = String(orderId || '').trim();
  if (MONGO_OBJECT_ID_RE.test(trimmed)) return trimmed;
  const match = bookings.find((booking) => {
    const row = booking as Record<string, unknown>;
    return (
      String(row.orderNumber || '') === trimmed ||
      String(row.bookingReference || '') === trimmed
    );
  });
  const resolved = match ? bookingRowId(match) : trimmed;
  return MONGO_OBJECT_ID_RE.test(resolved) ? resolved : trimmed;
}

function hasTrackerStageMediaField(booking: any): boolean {
  return Boolean(booking && Object.prototype.hasOwnProperty.call(booking, 'trackerStageMedia'));
}

/** Backend-owned tracking lifecycle fields (see backend constants/orderLifecycle.js). */
const CUSTOMER_TRACKING_FIELDS = [
  'customerTrackingState',
  'customerTrackingLive',
  'customerTrackingCompletedAt',
  'customerReceiptInvoiceId',
  'customerAssignedTeam',
  'liveTracking',
] as const;

function pickCustomerTrackingFields(source: any): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const field of CUSTOMER_TRACKING_FIELDS) {
    if (source?.[field] !== undefined) fields[field] = source[field];
  }
  return fields;
}

function formatTrackingCompletedAt(value: unknown): string {
  const date = new Date(String(value || ''));
  return Number.isNaN(date.getTime())
    ? 'Time unavailable'
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function mergeTrackerMediaPayload<T extends Record<string, any> | null | undefined>(
  booking: T,
  payload: any
): T {
  if (!booking || !payload) return booking;
  // This payload comes from a plain GET (tracker media hydration) that can resolve after a
  // newer `booking:status` socket event already advanced the stage — never regress it.
  const allowStagePatch = isForwardTrackerStageTransition(booking, {
    serviceTrackingStage: payload.serviceTrackingStage,
    status: payload.status,
    customerTrackingState: payload.customerTrackingState,
  });
  return {
    ...booking,
    ...(allowStagePatch ? pickCustomerTrackingFields(payload) : {}),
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

function mergeBookingsPreservingTrackerMedia(previous: any[], incoming: any[]): any[] {
  if (!previous.length) return incoming;
  const previousById = new Map(previous.map((booking) => [bookingRowId(booking), booking]));
  return incoming.map((booking) => {
    const previousBooking = previousById.get(bookingRowId(booking));
    const previousMedia = Array.isArray(previousBooking?.trackerStageMedia)
      ? previousBooking.trackerStageMedia
      : [];
    const incomingMedia = Array.isArray(booking?.trackerStageMedia)
      ? booking.trackerStageMedia
      : [];
    // A slow/backup GET can resolve after a newer `booking:status` socket event already
    // advanced this booking's stage — never let it regress serviceTrackingStage/status back.
    const stagePatch = previousBooking && !isForwardTrackerStageTransition(previousBooking, booking)
      ? {
          serviceTrackingStage: previousBooking.serviceTrackingStage,
          status: previousBooking.status,
          ...pickCustomerTrackingFields(previousBooking),
        }
      : null;
    if (
      !previousBooking ||
      !hasTrackerStageMediaField(previousBooking) ||
      (hasTrackerStageMediaField(booking) && (incomingMedia.length > 0 || previousMedia.length === 0))
    ) {
      return stagePatch ? { ...booking, ...stagePatch } : booking;
    }
    return {
      ...booking,
      trackerStageMedia: previousMedia,
      ...stagePatch,
    };
  });
}

export default function CustomerDashboard() {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(getStoredSidebarCollapsed);
  const [sidebarLabelsHidden, setSidebarLabelsHidden] = useState(getStoredSidebarCollapsed);
  const [sidebarTransitionsReady, setSidebarTransitionsReady] = useState(false);
  const sidebarTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const location = useLocation();
  const targetTrackerBookingId = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return String(params.get('bookingId') || '').trim();
  }, [location.search]);
  const targetTrackerStage = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return normalizeTrackerDeepLinkStage(params.get('stage'));
  }, [location.search]);
  const [activeSection, setActiveSection] = useState<DashboardSection>(() =>
    resolveCustomerDashboardSection(location.pathname, location.search)
  );
  const needsCustomerBookings = CUSTOMER_BOOKINGS_DATA_SECTIONS.includes(activeSection);
  const needsGarageOnboarding = activeSection === 'dashboard';
  const { user, logout, updateUser } = useAuth();
  const navigate = useNavigate();
  const bookingPackages = usePublishedBookingPackages();
  const [recommendedPackageId, setRecommendedPackageId] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileSubMenu, setProfileSubMenu] = useState<null | 'display' | 'help'>(null);
  const [darkMode, setDarkMode] = useState<'off' | 'on' | 'auto'>('off');
  const [compactMode, setCompactMode] = useState(false);

  // Notifications
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(true);

  // Bookings & Documents
  const [pendingConfirmationBooking, setPendingConfirmationBooking] = useState<any>(null);
  const [approvedBooking, setApprovedBooking] = useState<any>(null);
  const [rejectedBooking, setRejectedBooking] = useState<any>(null);
  const [documents, setDocuments] = useState<any[]>([]);
  const [activities, setActivities] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [garageLoadState, setGarageLoadState] = useState<CustomerGarageLoadState>('idle');
  const [garageLoadError, setGarageLoadError] = useState('');
  const vehiclesLoading = garageLoadState === 'idle' || garageLoadState === 'loading';
  const [servicesVehicleId, setServicesVehicleId] = useState(() => (
    readCustomerBookingFunnelDraft(typeof window !== 'undefined' ? window.sessionStorage : null).selectedVehicleId || ''
  ));
  const [servicesPackages, setServicesPackages] = useState<CustomerResolvedBookingPackage[]>([]);
  const bookingWizardResumeRef = useRef(false);
  const catalogBookingIntentRef = useRef<CatalogBookingIntent | null>(null);
  /** Bumps when we mutate garage or need to ignore stale in-flight GET list responses (fixes race with initial fetch). */
  const vehiclesFetchGenRef = useRef(0);
  const [scanVehicleId, setScanVehicleId] = useState('');
  const [scanUploads, setScanUploads] = useState<ScanUpload[]>([]);
  const [scanDragActive, setScanDragActive] = useState(false);
  const scanFileInputRef = useRef<HTMLInputElement | null>(null);
  const [scanAnalyzing, setScanAnalyzing] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanActiveStep, setScanActiveStep] = useState(-1);
  const [scanComplete, setScanComplete] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanMode, setScanMode] = useState<'auto' | 'highend'>('auto');
  const scanProgressIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scanTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Customer booking records shared by the dashboard, tracker, documents, and payments.
  const [myBookings, setMyBookings] = useState<any[]>([]);
  const myBookingsRef = useRef<any[]>([]);
  const [myBookingsLoading, setMyBookingsLoading] = useState(false);
  const [customerBookingsLoadedOnce, setCustomerBookingsLoadedOnce] = useState(false);
  const customerBookingsLoadedOnceRef = useRef(false);
  const [highlightedTrackerStage, setHighlightedTrackerStage] = useState('');
  const trackerStageCardRefs = useRef<Record<string, HTMLElement | null>>({});
  const trackerDetailPanelRef = useRef<HTMLDivElement | null>(null);
  // Order receipt preview for booking and document links.
  const [orderReceiptPdfUrl, setOrderReceiptPdfUrl] = useState<string | null>(null);
  const [orderReceiptPdfName, setOrderReceiptPdfName] = useState('AutoSPF-Official-Receipt.pdf');
  const orderReceiptPdfUrlRef = useRef<string | null>(null);
  /** Tracker evidence photos — in-page gallery (arrow keys + prev/next). */
  const [trackerEvidenceLightbox, setTrackerEvidenceLightbox] = useState<{
    stepTitle: string;
    items: { url: string; label: string }[];
    index: number;
  } | null>(null);

  /** Socket-driven silent refetch — avoids full page reload; see bookings `load()` effect. */
  const loadBookingsRef = useRef<((opts?: { silent?: boolean }) => Promise<void>) | null>(null);
  const silentBookingsRefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trackerMediaHydrationKeysRef = useRef<Set<string>>(new Set());

  const scheduleSilentBookingsRefetch = useCallback(() => {
    if (silentBookingsRefetchTimerRef.current) clearTimeout(silentBookingsRefetchTimerRef.current);
    silentBookingsRefetchTimerRef.current = setTimeout(() => {
      silentBookingsRefetchTimerRef.current = null;
      loadBookingsRef.current?.({ silent: true });
    }, 400);
  }, []);

  useEffect(() => {
    myBookingsRef.current = myBookings;
  }, [myBookings]);

  const closeCustomerOrderReceiptPdf = useCallback(() => {
    setOrderReceiptPdfName('AutoSPF-Official-Receipt.pdf');
    setOrderReceiptPdfUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      orderReceiptPdfUrlRef.current = null;
      return null;
    });
  }, []);

  const openCustomerOrderReceiptPdf = useCallback(async (orderId: string) => {
    const resolvedOrderId = resolveCustomerReceiptOrderId(orderId, myBookingsRef.current);
    if (!MONGO_OBJECT_ID_RE.test(resolvedOrderId)) {
      toast.error('Could not open receipt', {
        description: 'This booking reference is invalid. Try refreshing Payment History.',
      });
      return;
    }

    const t = toast.loading('Opening receipt…');
    try {
      await ensureBackendAuthToken();
      const { BillingService } = await import('../lib/billing-service');
      const pdfBlob = await BillingService.getOrderReceiptPdfBlob(resolvedOrderId);
      toast.dismiss(t);
      setOrderReceiptPdfName(`AutoSPF-Receipt-${resolvedOrderId}.pdf`);
      setOrderReceiptPdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        const next = URL.createObjectURL(pdfBlob);
        orderReceiptPdfUrlRef.current = next;
        return next;
      });
    } catch (e: unknown) {
      toast.dismiss(t);
      const msg = e instanceof Error ? e.message : 'Could not open receipt';
      toast.error(msg);
    }
  }, []);

  const receiptDeepLinkHandledRef = useRef<string | null>(null);

  useEffect(() => {
    const search = new URLSearchParams(location.search);
    const receiptOrderId = search.get('receiptOrderId')?.trim();
    if (!receiptOrderId || !user) return;
    if (receiptDeepLinkHandledRef.current === receiptOrderId) return;
    receiptDeepLinkHandledRef.current = receiptOrderId;

    setActiveSection('payments');
    void openCustomerOrderReceiptPdf(receiptOrderId);

    search.delete('receiptOrderId');
    const section = search.get('section') || 'payments';
    navigate(`/customer/dashboard?section=${section}`, { replace: true });
  }, [location.search, user, navigate, openCustomerOrderReceiptPdf]);

  useEffect(() => {
    orderReceiptPdfUrlRef.current = orderReceiptPdfUrl;
  }, [orderReceiptPdfUrl]);

  useEffect(() => () => {
    const u = orderReceiptPdfUrlRef.current;
    if (u) URL.revokeObjectURL(u);
  }, []);

  useEffect(() => {
    if (!orderReceiptPdfUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCustomerOrderReceiptPdf();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [orderReceiptPdfUrl, closeCustomerOrderReceiptPdf]);

  useEffect(() => {
    if (!trackerEvidenceLightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setTrackerEvidenceLightbox(null);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setTrackerEvidenceLightbox((prev) => {
          if (!prev || prev.index <= 0) return prev;
          return { ...prev, index: prev.index - 1 };
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setTrackerEvidenceLightbox((prev) => {
          if (!prev || prev.index >= prev.items.length - 1) return prev;
          return { ...prev, index: prev.index + 1 };
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trackerEvidenceLightbox !== null]);

  // ── Real-time tracker updates via useLiveJobs socket ─────────────────────────
  // When QC advances a stage, the backend emits booking:status to user:${id} room.
  // When QC/POS emits status (e.g. ready_for_payment) or payment fields, merge so the tracker stays in sync between polls.
  const handleBookingStatus = useCallback((event: BookingStatusEvent) => {
    const { bookingId, serviceTrackingStage, serviceStaffAssignments, trackerStageMedia, status, paymentStatus, customerStatus, completedAt, invoiceId } = event;
    if (!bookingId) return;
    const bid = String(bookingId ?? '');
    const knownBooking = myBookingsRef.current.find((b: any) => String(b.id ?? b._id ?? '') === bid);
    // The backend already ended tracking for this order: ignore its realtime traffic entirely
    // (no state patch, no bookings refetch).
    if (knownBooking && bookingHasCompletedCustomerHandover(knownBooking)) return;
    setMyBookings((prev: any[]) => {
      const next = prev.map((b: any) => {
        const id = String(b.id ?? b._id ?? '');
        if (id !== bid) return b;
        // Realtime events can arrive out of order (reconnects, retries). Never let a stale
        // `arrived` event downgrade a tracker that already reached `service_in_progress` or later.
        const allowStagePatch = isForwardTrackerStageTransition(b, {
          serviceTrackingStage,
          status,
          customerTrackingState: event.customerTrackingState,
        });
        return {
          ...b,
          ...(allowStagePatch ? pickCustomerTrackingFields(event) : {}),
          ...(allowStagePatch && serviceTrackingStage !== undefined ? { serviceTrackingStage } : {}),
          ...(allowStagePatch && status !== undefined ? { status } : {}),
          ...(paymentStatus !== undefined ? { paymentStatus } : {}),
          ...(allowStagePatch && customerStatus !== undefined ? { customerStatus } : {}),
          ...(completedAt !== undefined ? { completedAt } : {}),
          ...(invoiceId !== undefined ? { invoiceId } : {}),
          ...(serviceStaffAssignments?.length ? { serviceStaffAssignments } : {}),
          ...(trackerStageMedia !== undefined ? { trackerStageMedia } : {}),
        };
      });
      myBookingsRef.current = next;
      return next;
    });
    invalidate('/bookings');
  }, []);

  // useLiveJobs manages the singleton socket, room joining, and the booking:status listener.
  // orderUpdated → same debounced silent bookings refetch (no reload).
  // onNotification fires when a notification:customer socket event arrives — prepend to bell list.
  const handleIncomingNotification = useCallback((notif: any) => {
    if (!notif || !notif.id) return;
    setNotifications((prev: any[]) => {
      // Avoid duplicates if the server emits more than once
      const incomingKey = String(notif.metadata?.idempotencyKey || '');
      if (
        prev.some((n: any) =>
          n.id === notif.id ||
          n._id === notif.id ||
          (incomingKey && String(n.metadata?.idempotencyKey || '') === incomingKey)
        )
      ) {
        return prev;
      }
      return [{ ...notif, isRead: notif.isRead ?? false }, ...prev].sort((a: any, b: any) => {
        const bt = new Date(b.updatedAt || b.createdAt || 0).getTime();
        const at = new Date(a.updatedAt || a.createdAt || 0).getTime();
        return bt - at;
      });
    });
    if (notif.metadata?.kind === 'receipt_ready') {
      const orderId = String(notif.metadata?.orderId || '').trim();
      toast.success(notif.title || 'Your receipt is ready', {
        description: notif.message,
        duration: 10000,
        action: orderId
          ? {
              label: 'View receipt',
              onClick: () => {
                navigate(
                  `/customer/dashboard?section=payments&receiptOrderId=${encodeURIComponent(orderId)}`
                );
              },
            }
          : undefined,
      });
    }
  }, [navigate]);
  // Socket events only: this page loads its own bookings list and never used the jobs poll.
  useLiveJobs(user, handleBookingStatus, handleIncomingNotification, scheduleSilentBookingsRefetch, { pollJobs: false });

  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => setSidebarTransitionsReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, sidebarCollapsed ? 'true' : 'false');
    } catch {
      // localStorage can be unavailable in private or restricted contexts.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    return () => {
      if (sidebarTransitionTimerRef.current) clearTimeout(sidebarTransitionTimerRef.current);
    };
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    if (sidebarTransitionTimerRef.current) clearTimeout(sidebarTransitionTimerRef.current);

    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      sidebarTransitionTimerRef.current = setTimeout(() => {
        setSidebarLabelsHidden(false);
        sidebarTransitionTimerRef.current = null;
      }, 250);
      return;
    }

    setSidebarLabelsHidden(true);
    sidebarTransitionTimerRef.current = setTimeout(() => {
      setSidebarCollapsed(true);
      sidebarTransitionTimerRef.current = null;
    }, 150);
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (vehicles.length === 0) {
      setScanVehicleId('');
      return;
    }

    setScanVehicleId((current) => {
      if (current && vehicles.some((vehicle) => (vehicle._id || vehicle.id) === current)) {
        return current;
      }
      return vehicles[0]?._id || vehicles[0]?.id || '';
    });
  }, [vehicles]);

  useEffect(() => () => {
    scanUploads.forEach((upload) => URL.revokeObjectURL(upload.preview));
  }, [scanUploads]);

  useEffect(() => () => {
    if (scanProgressIntervalRef.current) {
      clearInterval(scanProgressIntervalRef.current);
      scanProgressIntervalRef.current = null;
    }
    scanTimeoutsRef.current.forEach((timeoutId) => clearTimeout(timeoutId));
    scanTimeoutsRef.current = [];
  }, []);

  // ── Customer Stats (fetched from backend) ──
  const [customerStats, setCustomerStats] = useState({
    currentStatus: '' as string,
    nextAppointment: '' as string,
    lastService: '' as string,
    loyaltyPoints: 0,
  });

  useEffect(() => {
    if (!user) return;

    const myOrders = [...myBookings].sort(
      (a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );

    const norm = (s: unknown) => String(s || '').toLowerCase();

    const activeStatuses = ['in-progress', 'assigned', 'checked-in', 'processing', 'confirmed', 'approved', 'in_progress', 'received', 'completed', 'ready_for_payment'];
    const activeOrder = myOrders.find((o: any) => activeStatuses.includes(norm(o.status)));
    let currentStatus = '';
    if (activeOrder) {
      const statusMap: Record<string, string> = {
        'in-progress': 'In Shop — In Progress', 'in_progress': 'In Shop — In Progress',
        'assigned': 'Assigned — Waiting', 'checked-in': 'Checked In',
        'processing': 'Processing', 'confirmed': 'Confirmed — Scheduled',
        'approved': 'Approved — Scheduled', 'received': 'Vehicle Received',
        'ready_for_payment': 'Balance due at shop',
        'completed': 'Ready for Pickup ✓',
      };
      currentStatus = statusMap[norm(activeOrder.status)] || activeOrder.status;
      if (activeOrder.serviceName && activeOrder.serviceName !== 'Service') {
        currentStatus = `In Shop — ${activeOrder.serviceName}`;
      }
    }

    const upcomingStatuses = ['pending_confirmation', 'pending', 'confirmed', 'approved', 'assigned'];
    const upcoming = myOrders
      .filter((o: any) => upcomingStatuses.includes(norm(o.status)) && (o.date || o.bookingDate))
      .sort((a: any, b: any) => (
        (parseBookingCalendarDate(a.date || a.bookingDate)?.getTime() || 0)
        - (parseBookingCalendarDate(b.date || b.bookingDate)?.getTime() || 0)
      ));
    let nextAppointment = '';
    if (upcoming.length > 0) {
      const d = parseBookingCalendarDate(upcoming[0].date || upcoming[0].bookingDate);
      const timeStr = upcoming[0].time || upcoming[0].bookingTime || '';
      nextAppointment = `${d?.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) || 'Date to be confirmed'}${timeStr ? `, ${timeStr}` : ''}`;
    }

    const doneStatuses = ['completed', 'released', 'done', 'delivered'];
    const completed = myOrders
      .filter((o: any) => doneStatuses.includes(norm(o.status)))
      .sort((a: any, b: any) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());
    let lastService = '';
    if (completed.length > 0) {
      const ls = completed[0];
      const dateStr = new Date(ls.updatedAt || ls.createdAt).toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
      lastService = `${ls.serviceName || 'Service'} (${dateStr})`;
    }

    const loyaltyPoints = completed.length * 50;

    const approvedOrder = myOrders.find((o: any) => ['approved', 'confirmed', 'assigned'].includes(norm(o.status)));
    setApprovedBooking(approvedOrder || null);

    // Pending GCash: show only when nothing is on the live tracker path yet (same gate as approved/rejected cards).
    const pendingOrder = myOrders.find((o: any) => norm(o.status) === 'pending_confirmation');
    setPendingConfirmationBooking(pendingOrder || null);

    const mostRecent = myOrders[0];
    const rejected = norm(mostRecent?.status) === 'rejected' ? mostRecent : null;
    setRejectedBooking(rejected);

    setCustomerStats({ currentStatus, nextAppointment, lastService, loyaltyPoints });
  }, [myBookings, user]);

  const [addVehicleOpen, setAddVehicleOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [garageOnboardingSeen, setGarageOnboardingSeen] = useState<boolean | null>(null);
  const [newVehicle, setNewVehicle] = useState<VehicleGarageFormValues>({ plate: '', year: '', brand: '', model: '', color: '', type: '', transmission: '', fuelType: '' });
  const [newVehicleShowColorInput, setNewVehicleShowColorInput] = useState(false);
  const [vehicleErrors, setVehicleErrors] = useState<Record<string, string>>({});
  const [vehicleApiError, setVehicleApiError] = useState('');
  // Booking Modal
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingStep, setBookingStep] = useState(1);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);
  const [bookingSubmitStage, setBookingSubmitStage] = useState<'idle' | 'uploading' | 'processing' | 'saving' | 'done'>('idle');
  const [bookingUploadPercent, setBookingUploadPercent] = useState(0);
  const [bookingDone, setBookingDone] = useState(false);
  const [bookingVehicleType, setBookingVehicleType] = useState<string>('');
  const [bookingSelectedVehicleIdx, setBookingSelectedVehicleIdx] = useState<number>(-1);
  const [bookingAgreed, setBookingAgreed] = useState(false);
  const [bookingTermsReachedEnd, setBookingTermsReachedEnd] = useState(false);
  const [bookingDownpaymentProof, setBookingDownpaymentProof] = useState<string | null>(null);
  const bookingBodyRef = useRef<HTMLDivElement | null>(null);
  const packageListRef = useRef<HTMLDivElement | null>(null);
  const packageScrollFrameRef = useRef<number | null>(null);
  const packageScrollInteractedRef = useRef(false);
  const [packageScrollState, setPackageScrollState] = useState({
    overflow: false,
    atStart: true,
    atEnd: false,
    interacted: false,
  });

  // Vehicle History Modal
  const [vehicleHistoryOpen, setVehicleHistoryOpen] = useState(false);
  const [vehicleHistoryVehicle, setVehicleHistoryVehicle] = useState<any>(null);
  const [vehicleHistoryOrders, setVehicleHistoryOrders] = useState<any[]>([]);
  const [vehicleHistoryLoading, setVehicleHistoryLoading] = useState(false);
  // Edit Vehicle Modal
  const [editVehicleOpen, setEditVehicleOpen] = useState(false);
  const [editVehicleIndex, setEditVehicleIndex] = useState<number>(-1);
  const [editVehicleForm, setEditVehicleForm] = useState<VehicleGarageFormValues>({
    plate: '', brand: '', model: '', year: '', color: '', type: '', transmission: '', fuelType: '',
    generation: '', facelift: '', drivetrain: '',
  });
  const [editVehicleShowColorInput, setEditVehicleShowColorInput] = useState(false);
  const [editVehicleErrors, setEditVehicleErrors] = useState<Record<string, string>>({});
  const [editVehicleApiError, setEditVehicleApiError] = useState('');
  const [deleteConfirmIdx, setDeleteConfirmIdx] = useState<number>(-1);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deletingVehicleId, setDeletingVehicleId] = useState<string | null>(null);
  const [addVehiclePending, setAddVehiclePending] = useState(false);
  const [editVehiclePending, setEditVehiclePending] = useState(false);
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
  const [recentlyEditedId, setRecentlyEditedId] = useState<string | null>(null);
  const recentlyAddedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recentlyEditedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (recentlyAddedTimerRef.current) clearTimeout(recentlyAddedTimerRef.current);
      if (recentlyEditedTimerRef.current) clearTimeout(recentlyEditedTimerRef.current);
    };
  }, []);

  const fetchVehiclesAndApply = useCallback(async (expectedGen: number): Promise<CustomerVehicleFetchResult> => {
    try {
      const { VehicleService } = await import('../lib/vehicle-service');
      const res = await VehicleService.getVehicles();
      if (expectedGen !== vehiclesFetchGenRef.current) return { status: 'stale' };
      if (res.success && Array.isArray(res.data)) {
        const mapped = res.data.map(mapCustomerVehicleApiRecord);
        setVehicles(mapped);
        return { status: 'loaded', count: mapped.length };
      }
      return {
        status: 'error',
        message: res?.message || 'We couldn\'t load your garage. Try again.',
      };
    } catch (err) {
      console.warn('[Garage] Failed to fetch vehicles:', err);
      if (expectedGen !== vehiclesFetchGenRef.current) return { status: 'stale' };
      return {
        status: 'error',
        message: (err as any)?.response?.data?.message || 'We couldn\'t load your garage. Try again.',
      };
    }
  }, []);

  const refetchVehiclesAfterMutation = useCallback(async (): Promise<boolean> => {
    vehiclesFetchGenRef.current += 1;
    const gen = vehiclesFetchGenRef.current;
    invalidate('/customers/vehicles');
    const result = await fetchVehiclesAndApply(gen);
    if (result.status !== 'loaded') return false;
    setGarageLoadState(getLoadedCustomerGarageState(result.count));
    setGarageLoadError('');
    return true;
  }, [fetchVehiclesAndApply]);

  const vehicleOwnerId = String(user?._id || user?.id || '').trim();
  const garageOnboardingLoadedFor = useRef('');

  useEffect(() => {
    if (!vehicleOwnerId) {
      garageOnboardingLoadedFor.current = '';
      setGarageOnboardingSeen(null);
      setShowOnboarding(false);
      return;
    }
    if (!needsGarageOnboarding || garageOnboardingLoadedFor.current === vehicleOwnerId) return;

    const controller = new AbortController();
    setGarageOnboardingSeen(null);
    setShowOnboarding(false);

    void api.get('/customers/me', { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        garageOnboardingLoadedFor.current = vehicleOwnerId;
        setGarageOnboardingSeen(response.data?.data?.garageOnboardingSeen === true);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.warn('[Garage] Failed to load onboarding status:', error);
        setGarageOnboardingSeen(null);
      });

    return () => controller.abort();
  }, [vehicleOwnerId, needsGarageOnboarding]);

  useEffect(() => {
    if (!vehicleOwnerId) {
      vehiclesFetchGenRef.current += 1;
      setVehicles([]);
      setGarageLoadState('idle');
      setGarageLoadError('');
      return;
    }
    let active = true;
    vehiclesFetchGenRef.current += 1;
    const gen = vehiclesFetchGenRef.current;
    setVehicles([]);
    setAddVehicleOpen(false);
    setGarageLoadState('loading');
    setGarageLoadError('');
    void fetchVehiclesAndApply(gen).then((result) => {
      if (!active || gen !== vehiclesFetchGenRef.current || result.status === 'stale') return;
      if (result.status === 'loaded') {
        setGarageLoadState(getLoadedCustomerGarageState(result.count));
        return;
      }
      setGarageLoadError(result.message);
      setGarageLoadState('error');
    });
    return () => {
      active = false;
    };
  }, [vehicleOwnerId, fetchVehiclesAndApply]);

  useEffect(() => {
    const shouldShow = activeSection === 'dashboard'
      && shouldShowGarageOnboarding(garageLoadState, garageOnboardingSeen);
    setShowOnboarding(shouldShow);
  }, [activeSection, garageLoadState, garageOnboardingSeen]);

  const persistGarageOnboardingSeen = useCallback(async () => {
    setGarageOnboardingSeen(true);
    try {
      await api.patch('/customers/me/garage-onboarding');
    } catch (error) {
      console.warn('[Garage] Failed to persist onboarding status:', error);
      setGarageOnboardingSeen(null);
      toast.error('Could not save your Garage setup preference. Please try again.');
    }
  }, []);

  const selectedServicesVehicle = useMemo(
    () => vehicles.find((vehicle) => getFunnelVehicleId(vehicle) === servicesVehicleId) || null,
    [servicesVehicleId, vehicles],
  );

  useEffect(() => {
    if (!isCustomerGarageLoaded(garageLoadState)) return;
    const resolvedId = resolveFunnelVehicleId(vehicles, servicesVehicleId);
    if (resolvedId !== servicesVehicleId) {
      setServicesVehicleId(resolvedId);
      updateCustomerBookingFunnelDraft(
        typeof window !== 'undefined' ? window.sessionStorage : null,
        { selectedVehicleId: resolvedId || null },
      );
    }

    if (activeSection === 'services') setShowOnboarding(false);
  }, [activeSection, garageLoadState, location.pathname, servicesVehicleId, vehicles]);

  useEffect(() => {
    const vehicleId = getFunnelVehicleId(selectedServicesVehicle);
    if (!vehicleId) {
      setServicesPackages([]);
      return;
    }

    let active = true;
    void api.get('/services/booking-options', {
      params: { vehicleId },
      meta: { suppressErrorToast: true },
    } as any).then((response) => {
      if (!active) return;
      const data = response.data?.data || {};
      const packages = Array.isArray(data.packages)
        ? data.packages.map(mapCustomerResolvedPackage).filter(Boolean) as CustomerResolvedBookingPackage[]
        : [];
      setServicesPackages(packages);

      const draft = readCustomerBookingFunnelDraft(window.sessionStorage);
      if (draft.selectedPackageId && !packages.some((pkg) => pkg.available && pkg.packageKey === draft.selectedPackageId)) {
        resetCustomerBookingPackageIntent(window.sessionStorage, vehicleId);
      }
    }).catch((requestError: any) => {
      if (!active) return;
      setServicesPackages([]);
      console.warn('[customer-services] Authoritative vehicle pricing unavailable:', requestError?.message || requestError);
    });

    return () => {
      active = false;
    };
  }, [selectedServicesVehicle]);

  const openEditVehicle = (v: any, idx: number) => {
    setEditVehicleIndex(idx);
    const rawColor = (v.color || '').trim() === 'Not specified' ? '' : (v.color || '').trim();
    const presetMatch = EDIT_VEHICLE_COLOR_PRESETS.find(c => c.toLowerCase() === rawColor.toLowerCase());
    setEditVehicleShowColorInput(Boolean(rawColor && !presetMatch));
    setEditVehicleForm({
      vehicleId: v._id || v.id,
      plate: v.plate || '',
      brand: (v.make || '').trim(),
      model: (v.model || '').trim(),
      year: v.year != null && v.year !== '' ? String(v.year) : '',
      color: presetMatch || rawColor,
      type: (v.type || '').trim(),
      pricingCategory: v.pricingCategory ?? null,
      classificationStatus: 'loading',
      transmission: (v.transmission || '').trim(),
      fuelType: (v.fuelType || '').trim(),
      generation: v.generation || '',
      facelift: v.facelift || '',
      drivetrain: v.drivetrain || '',
    });
    setEditVehicleErrors({});
    setEditVehicleApiError('');
    setEditVehicleOpen(true);
  };
  const saveEditVehicle = async () => {
    if (editVehiclePending) return;
    const errors = validateVehicleGarageForm(editVehicleForm);
    if (Object.keys(errors).length > 0) {
      setEditVehicleErrors(errors);
      return;
    }
    const plateRaw = editVehicleForm.plate.trim();
    const plateNorm = normalizePlateNumber(plateRaw);
    const targetVehicle = vehicles[editVehicleIndex];
    const vehicleId = editVehicleForm.vehicleId || targetVehicle?._id || targetVehicle?.id;
    setEditVehicleApiError('');
    setEditVehiclePending(true);

    try {
      const { VehicleService } = await import('../lib/vehicle-service');
      const res = await VehicleService.updateVehicle(
        vehicleId,
        garageFormToApiPayload(editVehicleForm, plateNorm),
      );
      if (!res.success || !res.data) {
        setEditVehicleApiError(res.message || 'Failed to update vehicle.');
        return;
      }

      // Immediately patch the vehicle in state so the card updates smoothly without waiting for an extra round trip
      const updatedVehicle = mapCustomerVehicleApiRecord(res.data);
      setVehicles(prev => prev.map(v => (String(v._id || v.id) === String(vehicleId) ? updatedVehicle : v)));

      if (vehicleId) {
        setRecentlyEditedId(String(vehicleId));
        if (recentlyEditedTimerRef.current) clearTimeout(recentlyEditedTimerRef.current);
        recentlyEditedTimerRef.current = setTimeout(() => setRecentlyEditedId(null), 850);
      }

      setEditVehicleOpen(false);
      setEditVehicleApiError('');

      // Background synchronization
      void refetchVehiclesAfterMutation();
    } catch (err: any) {
      const correction = getVehicleClassificationCorrection(err);
      if (correction) setEditVehicleForm((previous) => ({ ...previous, ...correction }));
      setEditVehicleApiError(err?.response?.data?.message || 'Failed to update. Please check your details.');
    } finally {
      setEditVehiclePending(false);
    }
  };

  const deleteVehicle = async (idx: number) => {
    const target = vehicles[idx];
    const vehicleId = target?._id || target?.id;
    if (!vehicleId || deletingVehicleId) return;
    setDeletingVehicleId(String(vehicleId));

    try {
      const { VehicleService } = await import('../lib/vehicle-service');
      const res = await VehicleService.deleteVehicle(vehicleId);
      if (!res.success) {
        toast.error(res.message || 'Failed to delete vehicle.');
        setDeletingVehicleId(null);
        return;
      }

      // Remove vehicle from state immediately so AnimatePresence exit animation triggers without delay
      setVehicles(prev => {
        const next = prev.filter(v => String(v._id || v.id) !== String(vehicleId));
        setGarageLoadState(getLoadedCustomerGarageState(next.length));
        return next;
      });

      setDeleteConfirmIdx(-1);
      setDeleteConfirmId(null);
      setDeletingVehicleId(null);

      // Background authoritative synchronization
      void refetchVehiclesAfterMutation();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to delete vehicle.');
      setDeletingVehicleId(null);
    }
  };
  const [bookingForm, setBookingForm] = useState({
    service: '', serviceName: '', servicePrice: 0,
    vehicleMake: '', vehicleModel: '', vehicleYear: '', vehicleColor: '', vehiclePlate: '',
    vehicleCategory: '', vehicleTransmission: '', vehicleFuelType: '',
    contactNo: '',
    date: '', time: '', notes: '',
  });
  const bookingFormRef = useRef(bookingForm);
  const bookingOpenRef = useRef(bookingOpen);
  const bookingDoneRef = useRef(bookingDone);
  const bookingSubmissionInFlightRef = useRef(false);
  const bookingAvailabilityRefreshQueuedRef = useRef(false);
  const bookingSelectionRevisionRef = useRef(0);
  const bookingRequestRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const bookingFailureGuardRef = useRef<ReturnType<typeof createBookingFailureNotificationGuard> | null>(null);
  if (!bookingFailureGuardRef.current) {
    bookingFailureGuardRef.current = createBookingFailureNotificationGuard((event) => {
      toast.error(event.title, {
        id: event.notificationId ?? event.eventId,
        description: event.message,
        duration: 5000,
        action: event.action,
      });
    });
  }
  bookingFormRef.current = bookingForm;
  bookingOpenRef.current = bookingOpen;
  bookingDoneRef.current = bookingDone;

  const beginNewBookingSelection = useCallback(() => {
    bookingSelectionRevisionRef.current += 1;
    bookingRequestRef.current = null;
    bookingFailureGuardRef.current?.reset();
  }, []);

  const updatePackageScrollState = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (packageScrollFrameRef.current !== null) return;

    packageScrollFrameRef.current = window.requestAnimationFrame(() => {
      packageScrollFrameRef.current = null;
      const list = packageListRef.current;
      if (!list) {
        setPackageScrollState({
          overflow: false,
          atStart: true,
          atEnd: false,
          interacted: packageScrollInteractedRef.current,
        });
        return;
      }

      const threshold = 3;
      const overflow = list.scrollWidth - list.clientWidth > threshold;
      const atStart = !overflow || list.scrollLeft <= threshold;
      const atEnd = overflow
        ? list.scrollLeft + list.clientWidth >= list.scrollWidth - threshold
        : false;
      const next = {
        overflow,
        atStart,
        atEnd,
        interacted: packageScrollInteractedRef.current,
      };

      setPackageScrollState((prev) => (
        prev.overflow === next.overflow &&
        prev.atStart === next.atStart &&
        prev.atEnd === next.atEnd &&
        prev.interacted === next.interacted
          ? prev
          : next
      ));
    });
  }, []);

  const handlePackageListScroll = useCallback(() => {
    const list = packageListRef.current;
    if (list && Math.abs(list.scrollLeft) > 3) {
      packageScrollInteractedRef.current = true;
    }
    updatePackageScrollState();
  }, [updatePackageScrollState]);

  useLayoutEffect(() => {
    if (!bookingOpen || bookingDone || bookingStep !== 1) {
      packageScrollInteractedRef.current = false;
      setPackageScrollState({
        overflow: false,
        atStart: true,
        atEnd: false,
        interacted: false,
      });
      return;
    }

    const list = packageListRef.current;
    if (!list) return;

    packageScrollInteractedRef.current = false;
    list.scrollLeft = 0;
    updatePackageScrollState();
    window.addEventListener('resize', updatePackageScrollState);
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(updatePackageScrollState)
      : null;
    resizeObserver?.observe(list);

    return () => {
      window.removeEventListener('resize', updatePackageScrollState);
      resizeObserver?.disconnect();
      if (packageScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(packageScrollFrameRef.current);
        packageScrollFrameRef.current = null;
      }
    };
  }, [bookingDone, bookingOpen, bookingPackages.length, bookingStep, updatePackageScrollState]);

  useLayoutEffect(() => {
    if (!bookingOpen || bookingDone) return;
    const body = bookingBodyRef.current;
    if (!body) return;
    const frame = requestAnimationFrame(() => {
      body.scrollTo({ top: 0, behavior: 'auto' });
    });
    return () => cancelAnimationFrame(frame);
  }, [bookingDone, bookingOpen, bookingStep]);

  const [bookingCalMonth, setBookingCalMonth] = useState(() => {
    const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), 1);
  });
  const bookingCalMonthRef = useRef(bookingCalMonth);
  bookingCalMonthRef.current = bookingCalMonth;
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [step2Errors, setStep2Errors] = useState<Record<string, string>>({});
  // Structured per-slot statuses for the selected date
  type SlotStatus = 'AVAILABLE' | 'FULL' | 'CLOSED';
  type TimeSlot = { time: string; label?: string; status: SlotStatus; blockedByDailyCapacity?: boolean };
  type DayAvailabilityStatus = 'available' | 'full' | 'closed';
  type AvailableSlotsPayload = {
    success?: boolean;
    businessDate?: string;
    businessTimeZone?: string;
    slots?: {
      time?: string;
      label?: string;
      status?: string;
      available?: number;
      booked?: number;
      capacity?: number;
      blockedByDailyCapacity?: boolean;
    }[];
    unavailable?: boolean;
    errorCode?: string | null;
    message?: string | null;
    error?: string | null;
  };
  type DayAvailabilityInfo = {
    status: DayAvailabilityStatus;
    unavailable: boolean;
    reason: string;
    errorCode: string | null;
    remaining: number | null;
    booked: number | null;
    capacity: number | null;
  };
  const [slotStatuses, setSlotStatuses] = useState<TimeSlot[]>([]);
  const [slotError, setSlotError] = useState<string>('');
  const [monthAvailability, setMonthAvailability] = useState<Record<string, DayAvailabilityInfo>>({});
  const [monthAvailLoading, setMonthAvailLoading] = useState(false);
  const [bookingBusinessDate, setBookingBusinessDate] = useState(() => new Date().toLocaleDateString('en-CA'));

  const parseAvailableSlotsPayload = (payload: AvailableSlotsPayload): {
    unavailable: boolean;
    errorCode: string | null;
    message: string;
    slots: NonNullable<AvailableSlotsPayload['slots']>;
  } => {
    const slots = Array.isArray(payload?.slots) ? payload.slots : [];
    const unavailable = !!payload?.unavailable;
    const errorCode = typeof payload?.errorCode === 'string' ? payload.errorCode : null;
    const message = (payload?.message || payload?.error || '').toString().trim();
    return { unavailable, errorCode, message, slots };
  };

  const normalizeBookingTimeKey = (value: string) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const twentyFour = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (twentyFour) {
      return `${String(Number(twentyFour[1])).padStart(2, '0')}:${twentyFour[2]}`;
    }
    const twelveHour = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!twelveHour) return raw.toLowerCase();
    let hour = Number(twelveHour[1]);
    const minute = twelveHour[2];
    const period = twelveHour[3].toUpperCase();
    if (period === 'AM' && hour === 12) hour = 0;
    if (period === 'PM' && hour !== 12) hour += 12;
    return `${String(hour).padStart(2, '0')}:${minute}`;
  };

  const resolveCatalogBookingPackage = async (v: any, intent: CatalogBookingIntent) => {
    const vehicleId = getFunnelVehicleId(v);
    if (!vehicleId) {
      toast.error('Vehicle unavailable', {
        description: 'Select a saved vehicle before continuing.',
      });
      return null;
    }

    try {
      const response = await api.get('/services/booking-options', {
        params: { vehicleId },
        meta: { suppressErrorToast: true },
      } as any);
      const data = response.data?.data || {};
      const packages = Array.isArray(data.packages)
        ? data.packages.map(mapCustomerResolvedPackage).filter(Boolean) as CustomerResolvedBookingPackage[]
        : [];
      const resolvedPackage = packages.find((pkg) => pkg.packageKey === intent.packageId);
      const resolvedVehicle = { ...v, ...(data.vehicle || {}) };
      const vehicleName = [resolvedVehicle.make, resolvedVehicle.model].filter(Boolean).join(' ')
        || resolvedVehicle.name
        || 'your vehicle';

      if (!resolvedPackage?.available || typeof resolvedPackage.promoPrice !== 'number') {
        const validOptions = packages
          .filter((pkg) => pkg.available && typeof pkg.promoPrice === 'number')
          .map((pkg) => pkg.packageCode || pkg.name)
          .join(', ');
        toast.error(`This package isn’t available for your ${vehicleName}.`, {
          description: validOptions
            ? `Available packages: ${validOptions}`
            : 'No alternative packages are currently configured for this vehicle.',
          duration: 7000,
        });
        return null;
      }

      if (intent.browsedPrice !== null && resolvedPackage.promoPrice !== intent.browsedPrice) {
        const categoryLabel = getVehiclePricingCategoryLabel(resolvedVehicle.pricingCategory) || 'vehicle';
        const confirmed = window.confirm([
          `Pricing for your ${vehicleName}`,
          '',
          resolvedPackage.name,
          '',
          `Catalog price viewed: ₱${intent.browsedPrice.toLocaleString()}`,
          `Your ${categoryLabel} price: ₱${resolvedPackage.promoPrice.toLocaleString()}`,
          '',
          'Pricing has been updated for your vehicle.',
          '',
          'Continue with the updated price?',
        ].join('\n'));
        if (!confirmed) return null;
      }

      return { resolvedPackage, resolvedVehicle };
    } catch (requestError: any) {
      toast.error('Vehicle pricing unavailable', {
        description: requestError?.response?.data?.message
          || 'We could not verify authoritative pricing for this vehicle. Please try again.',
      });
      return null;
    }
  };

  function applyBookingGarageSelection(v: any, idx: number) {
    const vKey = getVehiclePriceKeyForPricingCategory(v.pricingCategory) as VehiclePriceKey | null;
    if (!vKey) {
      toast.error('Vehicle pricing unavailable', {
        description: 'This saved vehicle does not have a valid pricing category. No fallback category was used.',
      });
      return;
    }
    setBookingSelectedVehicleIdx(idx);
    setBookingVehicleType(vKey);
    setBookingForm((f) => {
      const next = {
        ...f,
        vehicleMake: v.make || '',
        vehicleModel: v.model || '',
        vehicleYear: normalizeVehicleYear(v.year),
        vehiclePlate: resolveGarageVehiclePlate(v),
        vehicleColor: v.color || '',
        vehicleCategory: v.type || '',
        vehicleTransmission: v.transmission || '',
        vehicleFuelType: v.fuelType || '',
      };
      if (f.service) {
        const svc = bookingPackages.find((p) => p.id === f.service);
        const price = svc?.prices[vKey as keyof typeof svc.prices];
        if (price != null) {
          next.servicePrice = price;
        } else {
          next.service = '';
          next.serviceName = '';
          next.servicePrice = 0;
        }
      }
      return next;
    });
    setServicesVehicleId(getFunnelVehicleId(v));

    const intent = catalogBookingIntentRef.current;
    if (intent) void continueCatalogBookingForVehicle(v, intent);
  }

  function startBookingFunnel(preSelectedVehicle?: any) {
    beginNewBookingSelection();
    const requestedVehicleId = getFunnelVehicleId(preSelectedVehicle);
    const autoSelectedVehicle = preSelectedVehicle
      || (garageLoadState === 'loaded_one' ? vehicles[0] : null);
    const resolvedId = getFunnelVehicleId(autoSelectedVehicle);
    catalogBookingIntentRef.current = null;
    resetCustomerBookingPackageIntent(window.sessionStorage, resolvedId || null);
    setServicesVehicleId(resolvedId);
    setShowOnboarding(false);
    dismissCustomerOverlaysForBooking();
    bookingOpenRef.current = true;
    bookingDoneRef.current = false;
    setBookingOpen(true);
    setBookingStep(1);
    setBookingDone(false);
    setBookingAgreed(false);
    setBookingTermsReachedEnd(false);
    setBookingDownpaymentProof(null);
    setBookingSelectedVehicleIdx(-1);
    setBookingVehicleType('');
    setSlotStatuses([]);
    setSlotError('');
    setMonthAvailability({});
    setBookingForm({
      service: '',
      serviceName: '',
      servicePrice: 0,
      vehicleMake: '',
      vehicleModel: '',
      vehicleYear: '',
      vehicleColor: '',
      vehiclePlate: '',
      vehicleCategory: '',
      vehicleTransmission: '',
      vehicleFuelType: '',
      contactNo: formatContactNoInputFromProfile(profile.phone || (user as any)?.phone || ''),
      date: '',
      time: '',
      notes: '',
    });

    if (autoSelectedVehicle) {
      const selectedIdx = requestedVehicleId
        ? vehicles.findIndex((vehicle) => getFunnelVehicleId(vehicle) === requestedVehicleId)
        : 0;
      applyBookingGarageSelection(autoSelectedVehicle, Math.max(0, selectedIdx));
    }
  }

  const openBookingModal = async (
    preSelectedVehicle?: any,
    options?: { presetPackageId?: string; presetPrice?: number | null },
  ) => {
    if (!options?.presetPackageId) {
      startBookingFunnel(preSelectedVehicle);
      return;
    }
    const targetVehicle = preSelectedVehicle ?? null;
    if (!targetVehicle) {
      startBookingFunnel();
      return;
    }
    const detectedKey = getVehiclePriceKeyForPricingCategory(targetVehicle.pricingCategory) as VehiclePriceKey | null;
    if (!detectedKey) {
      toast.error('Vehicle pricing unavailable', {
        description: 'This vehicle needs a valid pricing category before booking. No fallback category was used.',
      });
      return;
    }
    const presetPkg = bookingPackages.find((p) => p.id === options.presetPackageId);
    const presetPrice = finiteCustomerPrice(options.presetPrice ?? presetPkg?.prices[detectedKey]);
    if (!presetPkg || presetPrice === null || presetPrice <= 0) {
      toast.error('Package unavailable', {
        description: 'This package is not currently available for the selected vehicle.',
      });
      return;
    }

    beginNewBookingSelection();
    dismissCustomerOverlaysForBooking();
    bookingOpenRef.current = true; bookingDoneRef.current = false;
    setBookingOpen(true); setBookingStep(1); setBookingDone(false);
    setBookingAgreed(false); setBookingTermsReachedEnd(false); setBookingDownpaymentProof(null);
    setSlotStatuses([]); setSlotError(''); setMonthAvailability({});
    setBookingVehicleType(detectedKey);
    const targetId = targetVehicle?._id || targetVehicle?.id;
    const targetIdx = targetVehicle
      ? (targetId
          ? vehicles.findIndex((v) => (v._id || v.id) === targetId)
          : vehicles.findIndex(
              (v) =>
                v.make === targetVehicle.make &&
                v.model === targetVehicle.model &&
                resolveGarageVehiclePlate(v) === resolveGarageVehiclePlate(targetVehicle),
            ))
      : -1;
    setBookingSelectedVehicleIdx(targetIdx >= 0 ? targetIdx : -1);
    setServicesVehicleId(getFunnelVehicleId(targetVehicle));
    updateCustomerBookingFunnelDraft(window.sessionStorage, {
      selectedVehicleId: getFunnelVehicleId(targetVehicle),
      selectedPackageId: presetPkg.id,
      wizardStarted: true,
    });
    setBookingForm({
      service: presetPkg.id,
      serviceName: presetPkg.name,
      servicePrice: presetPrice,
      // Populate individual vehicle fields from the garage record
      vehicleMake: targetVehicle ? (targetVehicle.make || '') : '',
      vehicleModel: targetVehicle ? (targetVehicle.model || '') : '',
      vehicleYear: targetVehicle ? normalizeVehicleYear(targetVehicle.year) : '',
      vehicleColor: targetVehicle ? (targetVehicle.color || '') : '',
      vehiclePlate: targetVehicle ? resolveGarageVehiclePlate(targetVehicle) : '',
      vehicleCategory: targetVehicle ? (targetVehicle.type || '') : '',
      vehicleTransmission: targetVehicle ? (targetVehicle.transmission || '') : '',
      vehicleFuelType: targetVehicle ? (targetVehicle.fuelType || '') : '',
      contactNo: formatContactNoInputFromProfile(profile.phone || (user as any)?.phone || ''),
      date: '', time: '', notes: '',
    });
  };

  async function continueCatalogBookingForVehicle(vehicle: any, intent: CatalogBookingIntent) {
    const resolved = await resolveCatalogBookingPackage(vehicle, intent);
    if (!resolved) return;
    catalogBookingIntentRef.current = null;
    await openBookingModal(resolved.resolvedVehicle, {
      presetPackageId: resolved.resolvedPackage.packageKey,
      presetPrice: resolved.resolvedPackage.promoPrice,
    });
  }

  function openCatalogVehicleChooser(intent: CatalogBookingIntent) {
    catalogBookingIntentRef.current = intent;
    updateCustomerBookingFunnelDraft(window.sessionStorage, {
      selectedVehicleId: null,
      selectedPackageId: intent.packageId,
      wizardStarted: true,
    });
    setServicesVehicleId('');
    dismissCustomerOverlaysForBooking();
    setBookingOpen(true);
    setBookingStep(1);
    setBookingDone(false);
    setBookingAgreed(false);
    setBookingTermsReachedEnd(false);
    setBookingDownpaymentProof(null);
    setBookingSelectedVehicleIdx(-1);
    setSlotStatuses([]);
    setSlotError('');
    setMonthAvailability({});
    setBookingForm((current) => ({
      ...current,
      service: '',
      serviceName: '',
      servicePrice: 0,
      vehicleMake: '',
      vehicleModel: '',
      vehicleYear: '',
      vehicleColor: '',
      vehiclePlate: '',
      vehicleCategory: '',
      vehicleTransmission: '',
      vehicleFuelType: '',
      date: '',
      time: '',
      notes: '',
    }));
  }

  function beginCatalogPackageBooking(packageId: string, browsedPriceTier: VehiclePriceKey) {
    const catalogPackage = bookingPackages.find((pkg) => pkg.id === packageId);
    const browsedPrice = finiteCustomerPrice(catalogPackage?.prices[browsedPriceTier]);
    if (!catalogPackage || browsedPrice === null || browsedPrice <= 0) {
      toast.error('Package unavailable', {
        description: 'This package is not configured for the selected browsing class.',
      });
      return;
    }

    const intent: CatalogBookingIntent = { packageId, browsedPriceTier, browsedPrice };
    catalogBookingIntentRef.current = intent;
    updateCustomerBookingFunnelDraft(window.sessionStorage, {
      selectedVehicleId: null,
      selectedPackageId: packageId,
      wizardStarted: true,
    });

    const vehicleAction = getCatalogBookingVehicleAction(garageLoadState);

    if (vehicleAction === 'garage_error') {
      toast.error('We couldn’t verify your saved vehicles.', {
        description: 'Your catalog remains available. Retry the booking when your Garage connection is restored.',
      });
      return;
    }

    openCatalogVehicleChooser(intent);
  }

  function resetBookingModalState() {
    setBookingAgreed(false);
    setBookingTermsReachedEnd(false);
    setBookingDownpaymentProof(null);
    packageScrollInteractedRef.current = false;
    setPackageScrollState({
      overflow: false,
      atStart: true,
      atEnd: false,
      interacted: false,
    });
  }

  function closeBookingModal() {
    if (bookingSubmissionInFlightRef.current) return;
    beginNewBookingSelection();
    bookingAvailabilityRefreshQueuedRef.current = false;
    bookingOpenRef.current = false;
    setBookingOpen(false);
    resetCustomerBookingPackageIntent(
      window.sessionStorage,
      servicesVehicleId || getFunnelVehicleId(selectedServicesVehicle) || null,
    );
    resetBookingModalState();
    if (bookingDone || location.pathname === '/customer/book') navigate('/customer/dashboard');
  }

  function dismissCustomerOverlaysForBooking() {
    setNotificationsOpen(false);
    setProfileMenuOpen(false);
    setProfileSubMenu(null);
    setTrackerEvidenceLightbox(null);
    closeCustomerOrderReceiptPdf();
    setAddVehicleOpen(false);
    setVehicleHistoryOpen(false);
    setEditVehicleOpen(false);
    setDeleteConfirmIdx(-1);
    setShowOnboarding(false);
    setFeedbackOpen(false);
  }

  const bookingPrevStepRef = useRef(bookingStep);
  const bookingTcScrollRef = useRef<HTMLDivElement | null>(null);

  /** Step 5 T&C: reset agreement when (re)entering; if content fits without scrolling, treat as “read”. */
  useLayoutEffect(() => {
    const prev = bookingPrevStepRef.current;
    bookingPrevStepRef.current = bookingStep;
    if (bookingStep !== 5) return;

    const el = bookingTcScrollRef.current;
    if (prev !== 5) {
      setBookingTermsReachedEnd(false);
      setBookingAgreed(false);
    }

    const measureBottom = () => {
      if (!el) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 28) setBookingTermsReachedEnd(true);
    };

    const id = requestAnimationFrame(measureBottom);
    let ro: ResizeObserver | undefined;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measureBottom);
      ro.observe(el);
    }
    return () => {
      cancelAnimationFrame(id);
      ro?.disconnect();
    };
  }, [bookingStep]);

  const handleBookingFailureOnce = useCallback((
    event: BookingFailureEvent,
    options: { clearTime?: boolean; returnToSchedule?: boolean } = {},
  ) => {
    const handled = bookingFailureGuardRef.current?.notifyOnce(event) ?? false;
    if (!handled) return false;

    if (options.clearTime !== false) {
      setBookingForm((current) => (
        !event.date || current.date === event.date
          ? { ...current, time: '' }
          : current
      ));
    }
    setSlotError(
      options.clearTime === false
        ? event.message
        : `${BOOKING_NOT_SUBMITTED_LABEL}. ${event.message}`,
    );
    if (options.returnToSchedule !== false) setBookingStep(3);
    return true;
  }, []);

  const fetchSlotsForDate = async (
    dateIso: string,
    currentSelectedTime?: string,
    options: { silent?: boolean; source?: BookingFailureSource; preserveFailureMessage?: boolean } = {},
  ) => {
    if (!dateIso) return;
    setSlotsLoading(true);
    if (!options.preserveFailureMessage) setSlotError('');
    try {
      const slotHeaders: HeadersInit = { Accept: 'application/json' };
      const slotToken = getStoredAuthToken();
      if (slotToken) slotHeaders.Authorization = `Bearer ${slotToken}`;
      const res = await fetch(`/api/orders/available-slots?date=${dateIso}`, {
        headers: slotHeaders,
      });
      const data = await res.json();
      if (!res.ok || data?.success === false) {
        throw new Error(data?.message || data?.error || 'Could not load available times.');
      }
      const {
        unavailable,
        errorCode,
        message: availabilityMessage,
        slots: apiSlots,
      } = parseAvailableSlotsPayload(data);

      if (typeof data?.businessDate === 'string') {
        setBookingBusinessDate(data.businessDate);
      }

      if (unavailable) {
        const message = errorCode === 'EMERGENCY_CLOSED'
          ? 'Bookings for today have been temporarily closed. Please select another available date.'
          : availabilityMessage || 'This date is unavailable for booking.';
        if (currentSelectedTime) {
          handleBookingFailureOnce({
            eventId: buildBookingConflictEventId({
              bookingRequestId: null,
              selectionRevision: bookingSelectionRevisionRef.current,
              date: dateIso,
              time: currentSelectedTime,
            }),
            selectionRevision: bookingSelectionRevisionRef.current,
            date: dateIso,
            time: currentSelectedTime,
            errorCode,
            source: options.source || 'availability',
            title: BOOKING_NOT_SUBMITTED_LABEL,
            message,
          });
        } else {
          if (!options.preserveFailureMessage) setSlotError(message);
          setBookingStep((current) => (current > 3 ? 3 : current));
        }
      }

      // Derive AVAILABLE / FULL / CLOSED for every slot
      const deriveStatusFromApiSlot = (slot: NonNullable<AvailableSlotsPayload['slots']>[number]): SlotStatus => {
        if (unavailable && errorCode !== 'DATE_FULL') return 'CLOSED';
        const status = String(slot.status || '').toUpperCase();
        if (status === 'ELAPSED') return 'CLOSED';
        const available = Number(slot.available);
        if (
          status === 'FULL'
          || status === 'OVER_CAPACITY'
          || !Number.isFinite(available)
          || available <= 0
        ) {
          return 'FULL';
        }
        return 'AVAILABLE';
      };

      const derived: TimeSlot[] = apiSlots.reduce<TimeSlot[]>((rows, slot) => {
        const status = String(slot.status || '').toUpperCase();
        if (
          typeof slot.time !== 'string'
          || !slot.time.trim()
          || !['AVAILABLE', 'ALMOST_FULL', 'FULL', 'OVER_CAPACITY', 'ELAPSED'].includes(status)
          || !Number.isFinite(Number(slot.capacity))
          || !Number.isFinite(Number(slot.booked))
          || !Number.isFinite(Number(slot.available))
        ) return rows;
        const displayTime = String(slot.label || slot.time || '').trim();
        if (!displayTime) return rows;
        rows.push({
          time: displayTime,
          label: displayTime,
          status: deriveStatusFromApiSlot(slot),
          blockedByDailyCapacity: slot.blockedByDailyCapacity === true,
        });
        return rows;
      }, []);
      setSlotStatuses(derived.filter((slot) => slot.status === 'AVAILABLE'));

      // Check if the currently selected time became unavailable
      if (currentSelectedTime) {
        const nowStatus = derived.find(
          s => normalizeBookingTimeKey(s.time) === normalizeBookingTimeKey(currentSelectedTime)
        )?.status;
        if (nowStatus !== 'AVAILABLE' && !unavailable) {
          handleBookingFailureOnce({
            eventId: buildBookingConflictEventId({
              bookingRequestId: null,
              selectionRevision: bookingSelectionRevisionRef.current,
              date: dateIso,
              time: currentSelectedTime,
            }),
            selectionRevision: bookingSelectionRevisionRef.current,
            date: dateIso,
            time: currentSelectedTime,
            errorCode: 'SLOT_FULL',
            source: options.source || 'availability',
            title: BOOKING_NOT_SUBMITTED_LABEL,
            message: BOOKING_TIME_CONFLICT_MESSAGE,
          });
        }
      }
    } catch (error) {
      setSlotStatuses([]);
      if (!options.preserveFailureMessage) {
        setSlotError(error instanceof Error ? error.message : 'Could not verify available times.');
      }
      if (!options.silent) {
        const attemptId = createBookingRequestId('web-availability');
        handleBookingFailureOnce({
          eventId: buildBookingTransportEventId(attemptId),
          selectionRevision: bookingSelectionRevisionRef.current,
          date: dateIso,
          time: currentSelectedTime || '',
          errorCode: 'AVAILABILITY_UNVERIFIED',
          source: 'transport',
          title: 'Could not load available times',
          message: 'Booking is paused until live availability can be verified. Please try again.',
        }, { clearTime: false, returnToSchedule: false });
      }
    } finally {
      setSlotsLoading(false);
    }
  };

  const fetchMonthAvailability = async (
    year: number,
    month: number,
    options: { silent?: boolean } = {},
  ) => {
    setMonthAvailLoading(true);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const start = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const end = `${year}-${String(month + 1).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
    const result: Record<string, DayAvailabilityInfo> = {};

    let summaries: Awaited<ReturnType<typeof fetchSlotRange>> = [];
    try {
      summaries = await fetchSlotRange(start, end);
    } catch {
      if (!options.silent) {
        const attemptId = createBookingRequestId('web-calendar');
        handleBookingFailureOnce({
          eventId: buildBookingTransportEventId(attemptId),
          selectionRevision: bookingSelectionRevisionRef.current,
          date: bookingFormRef.current.date,
          time: bookingFormRef.current.time,
          errorCode: 'AVAILABILITY_UNVERIFIED',
          source: 'transport',
          title: 'Could not load calendar availability',
          message: 'Showing limited dates. Please try again.',
        }, { clearTime: false, returnToSchedule: false });
      }
    }

    const serverBusinessDate = summaries.find((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.businessDate || ''))
      ?.businessDate;
    if (serverBusinessDate && serverBusinessDate !== bookingBusinessDate) {
      const [businessYear, businessMonth] = serverBusinessDate.split('-').map(Number);
      setBookingBusinessDate(serverBusinessDate);
      if (year !== businessYear || month !== businessMonth - 1) {
        const authoritativeMonth = new Date(businessYear, businessMonth - 1, 1);
        setBookingCalMonth(authoritativeMonth);
        setMonthAvailLoading(false);
        void fetchMonthAvailability(businessYear, businessMonth - 1);
        return;
      }
    }
    const effectiveBusinessDate = serverBusinessDate || bookingBusinessDate;
    const byDate = new Map(summaries.map((summary) => [summary.date, summary]));

    for (let d = 1; d <= daysInMonth; d += 1) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (iso < effectiveBusinessDate) {
        result[iso] = {
          status: 'closed',
          unavailable: true,
          errorCode: 'PAST_DATE',
          reason: 'Past date is no longer available for booking.',
          remaining: 0,
          booked: null,
          capacity: null,
        };
        continue;
      }
      const summary = byDate.get(iso);
      result[iso] = summary
        ? mapRangeSummaryToCustomerDay(summary)
        : {
            status: 'closed',
            unavailable: true,
            errorCode: 'AVAILABILITY_UNVERIFIED',
            reason: 'Live availability could not be verified for this date.',
            remaining: 0,
            booked: null,
            capacity: null,
          };
    }

    setMonthAvailability(result);
    setMonthAvailLoading(false);
  };
  const fetchSlotsForDateRef = useRef(fetchSlotsForDate);
  const fetchMonthAvailabilityRef = useRef(fetchMonthAvailability);
  fetchSlotsForDateRef.current = fetchSlotsForDate;
  fetchMonthAvailabilityRef.current = fetchMonthAvailability;

  useEffect(() => {
    ensureAvailabilityRealtimeSync();
  }, []);

  useEffect(() => {
    const refreshFromAvailability = () => {
      if (!bookingOpenRef.current || bookingDoneRef.current) return;
      if (bookingSubmissionInFlightRef.current) {
        bookingAvailabilityRefreshQueuedRef.current = true;
        return;
      }
      const currentMonth = bookingCalMonthRef.current;
      const currentForm = bookingFormRef.current;
      void fetchMonthAvailabilityRef.current(
        currentMonth.getFullYear(),
        currentMonth.getMonth(),
        { silent: true },
      );
      if (currentForm.date) {
        void fetchSlotsForDateRef.current(currentForm.date, currentForm.time, {
          silent: true,
          source: 'realtime',
        });
      }
    };
    window.addEventListener(AVAILABILITY_UPDATED_EVENT, refreshFromAvailability);
    return () => window.removeEventListener(AVAILABILITY_UPDATED_EVENT, refreshFromAvailability);
  }, []);

  const openVehicleHistory = async (v: any) => {
    setVehicleHistoryVehicle(v);
    setVehicleHistoryOpen(true);
    setVehicleHistoryLoading(true);
    setVehicleHistoryOrders([]);
    try {
      const { OrderService } = await import('../lib/order-service');
      const res = await OrderService.getAllOrders({ suppressErrorToast: true, limit: 100 });
      if (res.success && Array.isArray(res.data)) {
        const myOrders = res.data.filter((o: any) => {
          const custId = o.customerId || o.customer?._id || o.customer;
          const isMine = custId === user?.id || custId === user?._id || o.customerName === user?.name;
          const matchesPlate =
            v.plate &&
            normalizePlateNumber(String(o.vehiclePlate || '')) === normalizePlateNumber(String(v.plate));
          return isMine && (matchesPlate || !v.plate);
        });
        setVehicleHistoryOrders(myOrders.sort((a: any, b: any) =>
          new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        ));
      }
    } catch (err) {
      console.warn('[VehicleHistory] Failed to fetch:', err);
    }
    setVehicleHistoryLoading(false);
  };
  const submitBooking = async () => {
    if (!user || bookingSubmissionInFlightRef.current) return;
    const requestFingerprint = [
      bookingForm.service,
      bookingSelectedVehicleIdx >= 0 ? String(vehicles[bookingSelectedVehicleIdx]?._id || vehicles[bookingSelectedVehicleIdx]?.id || '') : '',
      bookingForm.date,
      bookingForm.time,
    ].join('|');
    if (bookingRequestRef.current?.fingerprint !== requestFingerprint) {
      bookingRequestRef.current = {
        fingerprint: requestFingerprint,
        id: createBookingRequestId('web-booking'),
      };
    }
    const bookingRequestId = bookingRequestRef.current.id;
    const submissionAttemptId = createBookingRequestId('web-booking-attempt');
    const loadingId = `booking-submit:${submissionAttemptId}`;
    bookingSubmissionInFlightRef.current = true;
    bookingAvailabilityRefreshQueuedRef.current = false;
    setBookingSubmitting(true);
    setBookingSubmitStage('uploading');
    setBookingUploadPercent(0);
    toast.loading('Submitting your booking…', { id: loadingId });
    try {
      const { OrderService } = await import('../lib/order-service');
      const garageForSubmit =
        bookingSelectedVehicleIdx >= 0 && bookingSelectedVehicleIdx < vehicles.length
          ? vehicles[bookingSelectedVehicleIdx]
          : undefined;
      const plateForSubmit = normalizePlateNumber(
        (bookingForm.vehiclePlate || '').trim() || resolveGarageVehiclePlate(garageForSubmit) || ''
      );
      const payload = {
        customer: user.id,
        customerName: user.name || '',
        customerPhone: (() => {
          const raw = (bookingForm.contactNo || '').trim().replace(/\s/g, '');
          if (!raw) return '';
          if (isValidPhilippineBookingContact(bookingForm.contactNo || '')) {
            return normalizePhilippineMobileForBooking(bookingForm.contactNo || '');
          }
          return raw;
        })(),
        vehicleYear: bookingForm.vehicleYear, vehicleMake: bookingForm.vehicleMake,
        vehicleModel: bookingForm.vehicleModel, vehicleColor: bookingForm.vehicleColor,
        vehiclePlate: plateForSubmit,
        vehicle: garageForSubmit?._id || garageForSubmit?.id,
        price: bookingForm.servicePrice, bookingDate: bookingForm.date,
        bookingTime: bookingForm.time, notes: bookingForm.notes,
        // Catalog package IDs (spf80, …) are NOT Mongo product IDs — backend needs serviceType
        // to use the custom-package path (items without Product refs). See order.controller createOrder.
        serviceType: bookingForm.serviceName || '',
        serviceName: bookingForm.serviceName || '',
        items: JSON.stringify([{ product: bookingForm.service, quantity: 1, price: bookingForm.servicePrice }]),
        // GCash proof — single field keeps JSON body small (backend copies to paymentProofUrl if needed)
        downpaymentProof: bookingDownpaymentProof || undefined,
        reservationPaymentAmount: 500,
        bookingRequestId,
      };
      const res = await OrderService.createOrder(payload, {
        idempotencyKey: bookingRequestId,
        onUploadProgress: (percent) => {
          setBookingUploadPercent(percent);
          if (percent >= 100) {
            setBookingSubmitStage('processing');
            toast.loading('Processing…', { id: loadingId });
          } else {
            setBookingSubmitStage('uploading');
            toast.loading(`Uploading payment proof… ${percent}%`, { id: loadingId });
          }
        },
      });

      if (res?.success) {
        setBookingSubmitStage('saving');
        setBookingSubmitStage('done');
        toast.success('Booking submitted! 📩', {
          id: loadingId,
          description: res.data?.bookingReference
            ? `Ref: ${res.data.bookingReference} — Your GCash payment is being reviewed. We'll confirm within 1–3 minutes.`
            : 'Booking submitted! Our team will verify your payment shortly.',
          duration: 7000,
        });
        bookingDoneRef.current = true;
        bookingAvailabilityRefreshQueuedRef.current = false;
        bookingFailureGuardRef.current?.reset();
        setBookingDone(true);
        invalidate('/bookings');
        const created = res.data as any;
        if (created) {
          setMyBookings((prev) => {
            const id = created.id || created._id;
            const idStr = id != null ? String(id) : '';
            const next = prev.filter((b: any) => String(b.id || b._id || '') !== idStr);
            const merged = [created, ...next];
            myBookingsRef.current = merged;
            return merged;
          });
          if (created.status === 'pending_confirmation') {
            setPendingConfirmationBooking(created);
          }
        }

      } else if (res?.status === 409 || res?.errorCode || res?.error) {
        const errorCode = String(res?.errorCode || '').toUpperCase();
        const serverMsg = errorCode === 'SLOT_FULL'
          ? BOOKING_TIME_CONFLICT_MESSAGE
          : res?.message || res?.error || 'This booking date is no longer available.';
        handleBookingFailureOnce({
          eventId: buildBookingConflictEventId({
            bookingRequestId,
            selectionRevision: bookingSelectionRevisionRef.current,
            date: bookingForm.date,
            time: bookingForm.time,
          }),
          notificationId: loadingId,
          bookingRequestId,
          selectionRevision: bookingSelectionRevisionRef.current,
          date: bookingForm.date,
          time: bookingForm.time,
          errorCode,
          source: 'submit',
          title: BOOKING_NOT_SUBMITTED_LABEL,
          message: serverMsg,
        });
        bookingAvailabilityRefreshQueuedRef.current = false;
        const currentMonth = bookingCalMonthRef.current;
        void fetchMonthAvailabilityRef.current(currentMonth.getFullYear(), currentMonth.getMonth(), { silent: true });
        if (bookingForm.date) {
          void fetchSlotsForDateRef.current(bookingForm.date, undefined, { silent: true, preserveFailureMessage: true });
        }
      } else {
        handleBookingFailureOnce({
          eventId: buildBookingTransportEventId(submissionAttemptId),
          notificationId: loadingId,
          bookingRequestId,
          selectionRevision: bookingSelectionRevisionRef.current,
          date: bookingForm.date,
          time: bookingForm.time,
          source: 'transport',
          title: 'Booking failed',
          message: res?.message || 'Something went wrong. Please try again.',
          action: { label: 'Retry', onClick: () => { void submitBooking(); } },
        }, { clearTime: false, returnToSchedule: false });
      }
    } catch (e: any) {
      const serverData = e?.response?.data || {};
      const msg = serverData?.message || serverData?.error || e?.message || '';
      const errorCode = String(serverData?.errorCode || '').toUpperCase();
      const isAvailabilityConflict = e?.response?.status === 409
        && errorCode !== 'BOOKING_REQUEST_REUSED';
      if (isAvailabilityConflict) {
        const conflictMessage = errorCode === 'SLOT_FULL'
          ? BOOKING_TIME_CONFLICT_MESSAGE
          : msg || 'This booking date is no longer available. Please select another schedule.';
        handleBookingFailureOnce({
          eventId: buildBookingConflictEventId({
            bookingRequestId,
            selectionRevision: bookingSelectionRevisionRef.current,
            date: bookingForm.date,
            time: bookingForm.time,
          }),
          notificationId: loadingId,
          bookingRequestId,
          selectionRevision: bookingSelectionRevisionRef.current,
          date: bookingForm.date,
          time: bookingForm.time,
          errorCode,
          source: 'submit',
          title: BOOKING_NOT_SUBMITTED_LABEL,
          message: conflictMessage,
        });
        bookingAvailabilityRefreshQueuedRef.current = false;
        const currentMonth = bookingCalMonthRef.current;
        void fetchMonthAvailabilityRef.current(currentMonth.getFullYear(), currentMonth.getMonth(), { silent: true });
        if (bookingForm.date) {
          void fetchSlotsForDateRef.current(bookingForm.date, undefined, { silent: true, preserveFailureMessage: true });
        }
      } else {
        handleBookingFailureOnce({
          eventId: buildBookingTransportEventId(submissionAttemptId),
          notificationId: loadingId,
          bookingRequestId,
          selectionRevision: bookingSelectionRevisionRef.current,
          date: bookingForm.date,
          time: bookingForm.time,
          errorCode,
          source: 'transport',
          title: 'Booking failed',
          message: msg || 'An unexpected error occurred. Please try again.',
          action: { label: 'Retry', onClick: () => { void submitBooking(); } },
        }, { clearTime: false, returnToSchedule: false });
        console.error('[submitBooking]', e);
      }
    } finally {
      bookingSubmissionInFlightRef.current = false;
      setBookingSubmitting(false);
      setBookingSubmitStage('idle');
      if (bookingAvailabilityRefreshQueuedRef.current && !bookingDoneRef.current) {
        bookingAvailabilityRefreshQueuedRef.current = false;
        const currentMonth = bookingCalMonthRef.current;
        const currentForm = bookingFormRef.current;
        void fetchMonthAvailabilityRef.current(currentMonth.getFullYear(), currentMonth.getMonth(), { silent: true });
        if (currentForm.date) {
          void fetchSlotsForDateRef.current(currentForm.date, undefined, { silent: true, preserveFailureMessage: true });
        }
      }
    }
  };


  const handleAddVehicleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addVehiclePending) return;
    const errors = validateVehicleGarageForm(newVehicle);
    if (Object.keys(errors).length > 0) {
      setVehicleErrors(errors);
      return;
    }

    const plate = newVehicle.plate.trim();
    const plateNorm = normalizePlateNumber(plate);
    const vehiclePayload = garageFormToApiPayload(newVehicle, plateNorm);
    setVehicleApiError('');
    setAddVehiclePending(true);

    try {
      const jwt = await ensureBackendAuthToken();
      if (!jwt) {
        setVehicleApiError(
          'Could not verify your login with the server. Please sign out and sign in again, then add your vehicle.',
        );
        return;
      }
      const { VehicleService } = await import('../lib/vehicle-service');
      const res = await VehicleService.addVehicle(vehiclePayload);
      if (res.success && res.data) {
        const savedVehicleId = getFunnelVehicleId(res.data);
        if (savedVehicleId) {
          setServicesVehicleId(savedVehicleId);
          updateCustomerBookingFunnelDraft(window.sessionStorage, {
            selectedVehicleId: savedVehicleId,
          });
        }

        // Insert returned vehicle directly into state immediately so the new card animates in without extra round trip
        const newVehicleRecord = mapCustomerVehicleApiRecord(res.data);
        const newVehicleId = newVehicleRecord._id || newVehicleRecord.id;
        setVehicles(prev => {
          if (newVehicleId && prev.some(x => String(x._id || x.id) === String(newVehicleId))) return prev;
          const next = [...prev, newVehicleRecord];
          setGarageLoadState(getLoadedCustomerGarageState(next.length));
          return next;
        });
        setGarageLoadError('');
        setGarageOnboardingSeen(true);
        setShowOnboarding(false);

        if (newVehicleId) {
          setRecentlyAddedId(String(newVehicleId));
          if (recentlyAddedTimerRef.current) clearTimeout(recentlyAddedTimerRef.current);
          recentlyAddedTimerRef.current = setTimeout(() => setRecentlyAddedId(null), 1100);
        }

        setAddVehicleOpen(false);
        setNewVehicle({ plate: '', year: '', brand: '', model: '', color: '', type: '', transmission: '', fuelType: '' });
        setNewVehicleShowColorInput(false);
        setVehicleErrors({});
        setVehicleApiError('');

        // Authoritative background synchronization
        void refetchVehiclesAfterMutation();
      } else {
        setVehicleApiError(res.message || 'Failed to add vehicle. Please try again.');
      }
    } catch (err: any) {
      const correction = getVehicleClassificationCorrection(err);
      if (correction) setNewVehicle((previous) => ({ ...previous, ...correction }));
      setVehicleApiError(err?.response?.data?.message || 'Failed to add vehicle. Please check your details.');
    } finally {
      setAddVehiclePending(false);
    }
  };

  useEffect(() => {
    const fetchNotifications = async () => {
      setNotificationsLoading(true);
      const res = await NotificationService.getNotifications();
      if (res.success) {
        // Validation: Ensure it's an array, or fallback to empty array
        const rows = Array.isArray(res.data) ? res.data : [];
        setNotifications(
          [...rows].sort((a: any, b: any) => {
            const bt = new Date(b.updatedAt || b.createdAt || 0).getTime();
            const at = new Date(a.updatedAt || a.createdAt || 0).getTime();
            return bt - at;
          })
        );
      }
      setNotificationsLoading(false);
    };
    fetchNotifications();
  }, []);

  // Feedback
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackHover, setFeedbackHover] = useState(0);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackVehicle, setFeedbackVehicle] = useState('Tesla Model 3');
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState(false);
  const [rewardRedeemMessage, setRewardRedeemMessage] = useState('');
  const customerModalOpen = Boolean(
    bookingOpen ||
    addVehicleOpen ||
    editVehicleOpen ||
    vehicleHistoryOpen ||
    showOnboarding ||
    trackerEvidenceLightbox ||
    feedbackOpen ||
    orderReceiptPdfUrl,
  );

  useEffect(() => {
    if (typeof document === 'undefined' || !customerModalOpen) return;

    const root = document.documentElement;
    const body = document.body;
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverscroll = root.style.overscrollBehavior;

    body.classList.add('customer-modal-scroll-locked');
    body.style.overflow = 'hidden';
    root.style.overscrollBehavior = 'none';

    return () => {
      body.classList.remove('customer-modal-scroll-locked');
      body.style.overflow = previousBodyOverflow;
      root.style.overscrollBehavior = previousRootOverscroll;
    };
  }, [customerModalOpen]);

  // Settings — Profile
  const [profile, setProfile] = useState({
    fullName: user?.name || '',
    email: user?.email || '',
    phone: resolveProfilePhoneDisplay((user as any)?.phone),
    avatarPreview: '',
    avatarFile: null as File | null,
    avatarRemoved: false,
  });
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileSubmitting, setProfileSubmitting] = useState(false);
  const [profilePhotoPreparing, setProfilePhotoPreparing] = useState(false);
  const [regionalPrefs, setRegionalPrefs] = useState(() => ({
    language: 'English',
    region: 'Philippines',
    timezone:
      typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Manila'
        : 'Asia/Manila',
    dateFormat: 'DD MMM YYYY',
  }));

  useEffect(() => {
    if (!user) return;
    const syncedPhone = resolveProfilePhoneDisplay((user as any).phone);
    setProfile((p) => ({
      ...p,
      fullName: user.name || '',
      email: user.email || '',
      // Only overwrite the field when auth has a valid phone — never clear a saved/edited value.
      phone: syncedPhone || p.phone,
    }));
  }, [user]);

  // Booking Step 2: keep Contact No. in sync when auth/profile gains a phone after modal opened (or field still empty).
  useEffect(() => {
    if (!bookingOpen || !user) return;
    const pref = formatContactNoInputFromProfile(profile.phone || (user as any)?.phone || '');
    if (!pref.trim()) return;
    setBookingForm(f => {
      if ((f.contactNo || '').trim()) return f;
      return { ...f, contactNo: pref };
    });
  }, [bookingOpen, user, profile.phone]);

  // Settings — Password
  const [passwords, setPasswords] = useState({ current: '', newPass: '', confirm: '' });
  const [passwordErrors, setPasswordErrors] = useState<Record<string, string>>({});
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [showPass, setShowPass] = useState({ current: false, newPass: false, confirm: false });

  // Settings — Notifications
  const [notifs, setNotifs] = useState({ bookingUpdates: true, serviceStatus: true, promotions: false, reminders: true });

  function validateProfile() {
    const errs: Record<string, string> = {};
    if (!(profile.fullName || '').trim() || (profile.fullName || '').trim().length < 2) errs.fullName = 'Full name must be at least 2 characters.';
    if (
      !(profile.phone || '').trim() ||
      (!isValidPhilippineMobileInput(profile.phone || '') && !isValidInternationalPhoneInput(profile.phone || ''))
    ) {
      errs.phone = 'Use +country code for international numbers, or 09 for Philippine mobile.';
    }
    setProfileErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleProfileSave(e: React.FormEvent) {
    e.preventDefault();
    if (!validateProfile()) return;

    if (!user) {
      logout();
      navigate('/login');
      return;
    }

    const phoneToSave = isValidPhilippineMobileInput(profile.phone)
      ? normalizePhilippineMobileInput(profile.phone)
      : normalizeInternationalPhoneInput(profile.phone);

    setProfileSubmitting(true);
    setProfileErrors((current) => ({ ...current, form: '' }));
    try {
      const result = await updateUser({
        ...user,
        name: profile.fullName,
        email: profile.email,
        phone: phoneToSave,
        avatar: profile.avatarRemoved
          ? ''
          : resolveProfileImage(user as unknown as Record<string, unknown>) || undefined,
      }, {
        profilePhoto: profile.avatarFile,
      });

      if (result.success && !result.offline) {
        const savedPhone = resolveProfilePhoneDisplay(result.phone, phoneToSave, profile.phone);
        setProfile((current) => ({
          ...current,
          phone: savedPhone || current.phone,
          avatarPreview: '',
          avatarFile: null,
          avatarRemoved: false,
        }));
        setProfileSaved(true);
        setTimeout(() => setProfileSaved(false), 3000);
      } else if (result.offline) {
        setProfileErrors({ form: 'Changes saved locally but failed to sync with server. Please try again.' });
      } else {
        setProfileErrors({ form: result.message || 'Failed to update profile' });
      }
    } catch (err) {
      setProfileErrors({ form: 'An error occurred while saving.' });
    } finally {
      setProfileSubmitting(false);
    }
  }

  function validatePasswords() {
    const errs: Record<string, string> = {};
    if (!passwords.current) errs.current = 'Current password is required.';
    const passwordPolicyError = getPasswordPolicyError(passwords.newPass);
    if (passwordPolicyError) errs.newPass = `${passwordPolicyError}.`;
    if (passwords.newPass && passwords.current && passwords.newPass === passwords.current) {
      errs.newPass = 'New password must be different from your current password.';
    }
    if (passwords.newPass !== passwords.confirm) errs.confirm = 'Passwords do not match.';
    setPasswordErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handlePasswordSave(e: React.FormEvent) {
    e.preventDefault();
    setPasswordSaved(false);
    if (!validatePasswords()) return;
    if (!user) {
      logout();
      navigate('/login');
      return;
    }
    setPasswordSubmitting(true);
    try {
      const { UserService } = await import('../lib/user-service');
      const result = await UserService.changePassword(passwords.current, passwords.newPass, { suppressErrorToast: true });
      if (result?.success) {
        setPasswords({ current: '', newPass: '', confirm: '' });
        setPasswordErrors({});
        setPasswordSaved(true);
        toast.success('Password updated', { description: 'You can use your new password next time you sign in.' });
        setTimeout(() => setPasswordSaved(false), 4000);
      } else {
        const msg = (result as any)?.message || 'Could not update password.';
        setPasswordErrors({ form: msg });
        toast.error('Password update failed', { description: msg });
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Could not update password. Please try again.';
      const code = err?.response?.data?.code || err?.response?.data?.errorCode;
      const lower = String(msg).toLowerCase();
      if (code === 'PASSWORD_REUSE') {
        setPasswordErrors({ newPass: msg });
      } else if (lower.includes('incorrect') && lower.includes('password')) {
        setPasswordErrors({ current: msg });
      } else if (lower.includes('password must contain') || lower.includes('different from')) {
        setPasswordErrors({ newPass: msg });
      } else {
        setPasswordErrors({ form: msg });
      }
      toast.error('Password update failed', { description: msg });
    } finally {
      setPasswordSubmitting(false);
    }
  }

  useLayoutEffect(() => {
    const search = new URLSearchParams(location.search);
    const s = search.get('section');
    if (location.pathname === '/customer/dashboard' && s === 'bookings') {
      setActiveSection('dashboard');
      navigate('/customer/dashboard', { replace: true });
      return;
    }
    if (location.pathname === '/customer/dashboard' && s === 'scan' && !AI_INSPECTION_HISTORY_ENABLED) {
      setActiveSection('dashboard');
      navigate('/customer/dashboard', { replace: true });
      return;
    }
    const nextSection = resolveCustomerDashboardSection(location.pathname, location.search);
    if (CUSTOMER_BOOKINGS_DATA_SECTIONS.includes(nextSection) && !customerBookingsLoadedOnceRef.current) {
      setMyBookingsLoading(true);
    }
    setActiveSection(nextSection);
  }, [location.pathname, location.search, navigate]);

  // Share the booking list across sections that use it, including the sidebar tracker shortcut.
  const bookingCustomerId = String(user?.id || user?._id || '');
  const bookingCustomerName = user?.name;
  useEffect(() => {
    if (!needsCustomerBookings || !bookingCustomerId) return;

    let disposed = false;
    let loading = false;
    let refreshQueued = false;

    const load = async (opts?: { silent?: boolean }) => {
      const silent = !!opts?.silent;
      if (loading) {
        refreshQueued = refreshQueued || silent;
        return;
      }
      loading = true;

      const showBlockingLoader = !silent && !customerBookingsLoadedOnceRef.current;
      if (showBlockingLoader) setMyBookingsLoading(true);
      try {
        const { OrderService } = await import('../lib/order-service');
        if (disposed) return;
        const res = await OrderService.getAllOrders({
          suppressErrorToast: true,
          fresh: silent,
          limit: 50,
          sortBy: 'createdAt',
          sortOrder: 'desc',
        });
        if (disposed) return;
        if (res.success && Array.isArray(res.data)) {
          const mine = res.data
            .filter((o: any) => {
              // Normalize both sides to strings — ObjectId from DB serializes as string
              const cid = String(o.customerId || o.customer?._id || o.customer || '');
              return cid === bookingCustomerId || o.customerName === bookingCustomerName;
            })
            .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          const mergedMine = mergeBookingsPreservingTrackerMedia(myBookingsRef.current, mine);
          myBookingsRef.current = mergedMine;
          setMyBookings(mergedMine);

          const nextDocuments = mergedMine.slice(0, 8).map((booking: any, index: number) => {
            const serviceName = displayServiceTitle(booking.serviceName || booking.serviceType);
            const status = (booking.status || '').toLowerCase();
            const docType = status === 'completed' || status === 'released' ? 'report' : 'waiver';
            const plate = displayVehicleLabel(booking.vehiclePlate);
            return {
              id: booking._id || booking.id || `${serviceName}-${index}`,
              type: docType,
              icon: docType === 'report' ? 'solar:file-text-bold' : 'solar:document-add-bold',
              title: docType === 'report' ? `${serviceName} · completion report` : `${serviceName} · service intake`,
              desc: `${plate} · ${formatBookingDayLabel(booking.date)}`,
              date: booking.date ? formatBookingDayLabel(booking.date) : 'Date to be confirmed',
              status: docType === 'waiver' ? 'Pending signature' : 'Signed',
            };
          });
          setDocuments(nextDocuments);

          const nextActivities = mergedMine.slice(0, 8).map((booking: any) => ({
            id: booking._id || booking.id,
            title: displayServiceTitle(booking.serviceName || booking.serviceType),
            statusLabel: humanizeBookingStatus(booking.status),
            plate: displayVehicleLabel(booking.vehiclePlate),
            time: formatActivityWhen(booking),
          }));
          setActivities(nextActivities);
        }
      } catch (e) {
        if (!disposed) console.warn('[MyBookings]', e);
      } finally {
        loading = false;
        if (!disposed) {
          if (showBlockingLoader) {
            customerBookingsLoadedOnceRef.current = true;
            setCustomerBookingsLoadedOnce(true);
            setMyBookingsLoading(false);
          }
          if (refreshQueued) {
            refreshQueued = false;
            void load({ silent: true });
          }
        }
      }
    };

    // Expose load so socket handlers can trigger a silent refetch (no loading spinner).
    loadBookingsRef.current = load;

    load();
    // Slow backup poll only; socket events are the primary live update path. It runs only while
    // some booking is still live — once the backend ends tracking there is nothing to request.
    const interval = setInterval(() => {
      if (document.hidden || !myBookingsRef.current.some((booking) => bookingCustomerTrackingState(booking) === 'live')) return;
      load({ silent: true });
    }, 60_000);

    return () => {
      disposed = true;
      loadBookingsRef.current = null;
      clearInterval(interval);
      if (silentBookingsRefetchTimerRef.current) {
        clearTimeout(silentBookingsRefetchTimerRef.current);
        silentBookingsRefetchTimerRef.current = null;
      }
    };
  }, [needsCustomerBookings, bookingCustomerId, bookingCustomerName]);

  const activeTrackerBooking = useMemo(() => {
    if (targetTrackerBookingId) {
      const targeted = myBookings.find((booking) => bookingRowId(booking) === targetTrackerBookingId);
      if (targeted && bookingShowsCustomerLiveTracker(targeted)) return targeted;
    }
    return pickCustomerLiveTrackerBooking(myBookings);
  }, [myBookings, targetTrackerBookingId]);
  const stableTrackerBookingRef = useRef<any | undefined>(undefined);
  useEffect(() => {
    if (activeTrackerBooking) {
      stableTrackerBookingRef.current = activeTrackerBooking;
    } else if (customerBookingsLoadedOnce && !myBookingsLoading) {
      stableTrackerBookingRef.current = undefined;
    }
  }, [activeTrackerBooking, customerBookingsLoadedOnce, myBookingsLoading]);
  // Keep last known tracker booking during refetch/remount so sidebar + tracker section do not flicker.
  // Once a completed fetch confirms there is no trackable job, never revive the released booking.
  const displayedTrackerBooking = activeTrackerBooking ?? (
    !customerBookingsLoadedOnce || myBookingsLoading ? stableTrackerBookingRef.current : undefined
  );
  const displayedTrackerBookingId = bookingRowId(displayedTrackerBooking);
  const hasActiveTrackerBooking = Boolean(
    displayedTrackerBooking && bookingShowsCustomerLiveTracker(displayedTrackerBooking)
  );
  // Nothing live: the most recent job whose tracking session the backend closed is shown as a
  // Service Complete summary (receipt + payment history). It is never rendered as a tracker.
  const completedTrackerBooking = useMemo(
    () => (hasActiveTrackerBooking ? undefined : pickCustomerCompletedTrackerBooking(myBookings)),
    [hasActiveTrackerBooking, myBookings]
  );
  // Only an open session (liveTracking active + customer-visible) drives the live tracker UI.
  const trackerCardBooking = hasActiveTrackerBooking ? displayedTrackerBooking : undefined;

  useEffect(() => {
    if (
      activeSection !== 'tracker' ||
      !targetTrackerStage ||
      !displayedTrackerBookingId ||
      !customerBookingsLoadedOnce ||
      myBookingsLoading
    ) {
      return;
    }

    setHighlightedTrackerStage(targetTrackerStage);

    const scrollTimer = window.setTimeout(() => {
      const el = trackerStageCardRefs.current[targetTrackerStage] || trackerDetailPanelRef.current;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 220);

    const clearTimer = window.setTimeout(() => {
      setHighlightedTrackerStage((current) => current === targetTrackerStage ? '' : current);
    }, 6500);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [
    activeSection,
    targetTrackerStage,
    displayedTrackerBookingId,
    displayedTrackerBooking?.serviceTrackingStage,
    displayedTrackerBooking?.updatedAt,
    customerBookingsLoadedOnce,
    myBookingsLoading,
  ]);

  useEffect(() => {
    const activeId = bookingRowId(activeTrackerBooking);
    if (!activeId || !CUSTOMER_BOOKINGS_DATA_SECTIONS.includes(activeSection)) return;

    const hydrationKey = [
      activeId,
      activeTrackerBooking?.updatedAt || '',
      activeTrackerBooking?.serviceTrackingStage || '',
    ].join(':');
    if (trackerMediaHydrationKeysRef.current.has(hydrationKey)) return;
    trackerMediaHydrationKeysRef.current.add(hydrationKey);

    let cancelled = false;
    void (async () => {
      try {
        const { OrderService } = await import('../lib/order-service');
        const response = await OrderService.getTrackerMedia(activeId);
        const payload = response?.success ? response.data : null;
        if (cancelled || !payload) return;

        setMyBookings((prev) => {
          const next = prev.map((booking) =>
            bookingRowId(booking) === activeId
              ? mergeTrackerMediaPayload(booking, payload)
              : booking
          );
          myBookingsRef.current = next;
          return next;
        });
      } catch (error) {
        console.warn('[CustomerTrackerMedia] Failed to hydrate tracker media:', error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeSection,
    activeTrackerBooking?.id,
    activeTrackerBooking?._id,
    activeTrackerBooking?.updatedAt,
    activeTrackerBooking?.serviceTrackingStage,
  ]);

  // A closed tracking session renders no photo evidence, so completed jobs never request tracker
  // media here; the evidence stays on the order for records and audit.

  useEffect(() => {
    if (location.pathname !== '/customer/book') {
      bookingWizardResumeRef.current = false;
      return;
    }
    if (bookingOpen || bookingWizardResumeRef.current) return;
    const draft = readCustomerBookingFunnelDraft(window.sessionStorage);
    if (!draft.wizardStarted || !draft.selectedPackageId) {
      bookingWizardResumeRef.current = true;
      startBookingFunnel();
      return;
    }

    const catalogIntent = catalogBookingIntentRef.current;
    if (catalogIntent) {
      if (!isCustomerGarageLoaded(garageLoadState) || garageLoadState === 'loaded_empty') return;
      if (garageLoadState === 'loaded_many' && !selectedServicesVehicle) {
        openCatalogVehicleChooser(catalogIntent);
        return;
      }
      if (!selectedServicesVehicle) return;
      bookingWizardResumeRef.current = true;
      void continueCatalogBookingForVehicle(selectedServicesVehicle, catalogIntent);
      return;
    }

    openCatalogVehicleChooser({
      packageId: draft.selectedPackageId,
      browsedPriceTier: null,
      browsedPrice: null,
    });
  }, [bookingOpen, garageLoadState, location.pathname, selectedServicesVehicle]);

  useEffect(() => {
    if (!bookingOpen || garageLoadState !== 'loaded_one' || bookingSelectedVehicleIdx >= 0 || !vehicles[0]) return;
    applyBookingGarageSelection(vehicles[0], 0);
  }, [bookingOpen, bookingSelectedVehicleIdx, garageLoadState, vehicles]);

  // Keep bookingVehicleType in sync when the user has explicitly selected a garage vehicle
  useEffect(() => {
    if (vehicles.length === 0 || bookingSelectedVehicleIdx < 0) return;
    const selectedV = vehicles[bookingSelectedVehicleIdx];
    if (selectedV?.pricingCategory) {
      const correctKey = getVehiclePriceKeyForPricingCategory(selectedV.pricingCategory);
      if (!correctKey) return;
      setBookingVehicleType(correctKey);
    }
  }, [vehicles, bookingSelectedVehicleIdx]);

  // If the form lost plate but the selected garage row has one, copy it so Step 2 / Sales see the real plate.
  useEffect(() => {
    if (!bookingOpen || bookingSelectedVehicleIdx < 0 || bookingSelectedVehicleIdx >= vehicles.length) return;
    const fromGarage = resolveGarageVehiclePlate(vehicles[bookingSelectedVehicleIdx]);
    if (!fromGarage) return;
    setBookingForm(f => {
      if ((f.vehiclePlate || '').trim()) return f;
      return { ...f, vehiclePlate: String(fromGarage).toUpperCase() };
    });
  }, [bookingOpen, bookingSelectedVehicleIdx, vehicles]);

  const nav = (section: DashboardSection) => {
    if (section === 'scan' && !AI_INSPECTION_HISTORY_ENABLED) return;
    if (CUSTOMER_BOOKINGS_DATA_SECTIONS.includes(section) && !customerBookingsLoadedOnceRef.current) {
      setMyBookingsLoading(true);
    }
    setActiveSection(section);
    setIsSidebarOpen(false);
    const urlMap: Record<DashboardSection, string> = {
      dashboard: '/customer/dashboard',
      scan: '/customer/dashboard?section=scan',
      services: '/customer/dashboard?section=services',
      settings: '/customer/dashboard?section=settings',
      documents: '/customer/dashboard?section=documents',
      payments: '/customer/dashboard?section=payments',
      rewards: '/customer/dashboard?section=rewards',
      tracker: '/customer/dashboard?section=tracker',
    };
    navigate(urlMap[section]);
  };

  const openScanStudio = (vehicle?: any) => {
    if (!AI_INSPECTION_HISTORY_ENABLED) return;
    const targetId = vehicle?._id || vehicle?.id;
    if (targetId) setScanVehicleId(targetId);
    nav('scan');
  };

  const handleScanUploadFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;

    setScanError('');
    if (scanUploads.length > 0) {
      scanUploads.forEach((upload) => URL.revokeObjectURL(upload.preview));
    }

    const nextUploads = Array.from(files)
      .filter((file) => file.type.startsWith('image/'))
      .slice(0, 6)
      .map((file, index) => ({
        id: `${file.name}-${file.size}-${index}-${Date.now()}`,
        name: file.name,
        size: file.size,
        preview: URL.createObjectURL(file),
      }));

    if (nextUploads.length === 0) return;
    setScanUploads(nextUploads);
    setScanDragActive(false);
    setScanAnalyzing(false);
    setScanProgress(0);
    setScanActiveStep(-1);
    setScanComplete(false);
  };

  const handleScanUploadChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    handleScanUploadFiles(event.target.files);
  };

  const handleScanDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setScanDragActive(false);
    handleScanUploadFiles(event.dataTransfer.files);
  };

  const openScanFilePicker = () => {
    if (!scanFileInputRef.current) return;
    scanFileInputRef.current.value = '';
    scanFileInputRef.current.click();
  };

  const clearScanUploads = () => {
    if (scanProgressIntervalRef.current) {
      clearInterval(scanProgressIntervalRef.current);
      scanProgressIntervalRef.current = null;
    }
    scanTimeoutsRef.current.forEach((timeoutId) => clearTimeout(timeoutId));
    scanTimeoutsRef.current = [];
    scanUploads.forEach((upload) => URL.revokeObjectURL(upload.preview));
    setScanUploads([]);
    setScanAnalyzing(false);
    setScanProgress(0);
    setScanActiveStep(-1);
    setScanComplete(false);
    setScanError('');
    if (scanFileInputRef.current) scanFileInputRef.current.value = '';
  };

  const startScanAnalysis = () => {
    if (scanAnalyzing) return;
    if (!selectedScanVehicle) {
      setScanError('Select or add a vehicle profile before running analysis.');
      return;
    }
    if (scanUploads.length === 0) {
      setScanError('Upload at least 1 vehicle image to start AI analysis.');
      return;
    }

    if (scanProgressIntervalRef.current) {
      clearInterval(scanProgressIntervalRef.current);
      scanProgressIntervalRef.current = null;
    }
    scanTimeoutsRef.current.forEach((timeoutId) => clearTimeout(timeoutId));
    scanTimeoutsRef.current = [];

    setScanError('');
    setScanAnalyzing(true);
    setScanProgress(0);
    setScanActiveStep(0);
    setScanComplete(false);
    const vehiclePriceKey = getVehiclePriceKey(selectedScanVehicle?.type || '');
    const isHighendScanRun = scanMode === 'highend' || vehiclePriceKey === 'highend';
    const stepDelays = isHighendScanRun
      ? [1000, 1400, 1200, 1500, 1300, 1000, 700]
      : [1200, 1800, 1400, 2000, 1600, 1200, 800];
    const totalTime = stepDelays.reduce((a, b) => a + b, 0);
    let elapsed = 0;
    // Progress bar animation
    scanProgressIntervalRef.current = setInterval(() => {
      setScanProgress(prev => {
        if (prev >= 100) {
          if (scanProgressIntervalRef.current) {
            clearInterval(scanProgressIntervalRef.current);
            scanProgressIntervalRef.current = null;
          }
          return 100;
        }
        return Math.min(prev + 1, 100);
      });
    }, totalTime / 100);
    // Step progression
    stepDelays.forEach((delay, i) => {
      elapsed += delay;
      const timeoutId = setTimeout(() => {
        setScanActiveStep(i + 1);
        if (i === stepDelays.length - 1) {
          if (scanProgressIntervalRef.current) {
            clearInterval(scanProgressIntervalRef.current);
            scanProgressIntervalRef.current = null;
          }
          setScanProgress(100);
          setScanAnalyzing(false);
          setScanComplete(true);
        }
      }, elapsed);
      scanTimeoutsRef.current.push(timeoutId);
    });
  };

  function handleFeedbackSubmit() {
    if (feedbackRating === 0 || !feedbackText.trim()) return;
    setFeedbackSubmitted(true);
    // In production, POST to API: { rating, text, vehicle, userId }
    setTimeout(() => {
      setFeedbackOpen(false);
      setFeedbackSubmitted(false);
      setFeedbackRating(0);
      setFeedbackHover(0);
      setFeedbackText('');
      setFeedbackToast(true);
      setTimeout(() => setFeedbackToast(false), 4000);
    }, 1500);
  }

  const downloadDocument = (doc: any) => {
    const dateLabel = doc.date || new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
    const payload = [
      `AutoSPF+ Document`,
      `Title: ${doc.title || 'Service Document'}`,
      `Description: ${doc.desc || 'Generated from your dashboard'}`,
      `Date: ${dateLabel}`,
      `Status: ${doc.status || 'Ready'}`,
    ].join('\n');
    const blob = new Blob([payload], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(doc.title || 'autospf-document').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const redeemReward = async (reward: { points: number; code: string; title: string }) => {
    if (customerStats.loyaltyPoints < reward.points) {
      setRewardRedeemMessage(`Need ${reward.points - customerStats.loyaltyPoints} more points to redeem ${reward.title}.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(reward.code);
      setRewardRedeemMessage(`${reward.title} redeemed! Code ${reward.code} copied.`);
    } catch {
      setRewardRedeemMessage(`${reward.title} redeemed! Use code: ${reward.code}`);
    }
  };

  const markNotificationAsRead = async (id: string) => {
    await NotificationService.markAsRead(id);
    setNotifications((prev) =>
      prev.map((n) => (n.id === id || n._id === id ? { ...n, isRead: true } : n))
    );
  };

  const handleCustomerNotificationClick = useCallback(
    async (n: SystemNotification) => {
      const id = n.id || n._id || '';
      if (id) await markNotificationAsRead(id);
      setNotificationsOpen(false);

      const meta = n.metadata as { kind?: string; orderId?: string } | undefined;
      const orderId = meta?.orderId ? String(meta.orderId).trim() : '';

      if (meta?.kind === 'receipt_ready' && orderId) {
        receiptDeepLinkHandledRef.current = orderId;
        setActiveSection('payments');
        navigate(
          `/customer/dashboard?section=payments&receiptOrderId=${encodeURIComponent(orderId)}`
        );
        return;
      }

      if (n.link) {
        const path = n.link.startsWith('/') ? n.link : `/${n.link}`;
        navigate(path);
      }
    },
    [navigate]
  );

  const markAllNotificationsAsRead = async () => {
    await NotificationService.markAllAsRead();
    setNotifications(notifications.map(n => ({ ...n, isRead: true })));
  };

  const selectedScanVehicle = vehicles.find((vehicle) => (vehicle._id || vehicle.id) === scanVehicleId) || vehicles[0] || null;
  const selectedScanVehicleType = getVehiclePriceKey(selectedScanVehicle?.type || 'sedan');
  const scanPricing = SCAN_PRICING[selectedScanVehicleType] || SCAN_PRICING.sedan;
  const scanIsHighend = selectedScanVehicleType === 'highend';
  const highendScanEnabled = scanMode === 'highend' || scanIsHighend;
  const scanEstimateItems = [
    { label: 'AI defect mapping & panel tagging', amount: 0, included: true },
    { label: 'Localized panel refinishing', amount: Math.round(scanPricing.recommended * 0.48) },
    { label: 'Paint correction blend', amount: Math.round(scanPricing.recommended * 0.26) },
    { label: 'Final calibration & finishing', amount: scanPricing.recommended - Math.round(scanPricing.recommended * 0.48) - Math.round(scanPricing.recommended * 0.26) },
  ];
  const scanEstimateTotal = scanEstimateItems.reduce((total, item) => total + item.amount, 0);
  const scanUploadTotalSize = scanUploads.reduce((total, upload) => total + upload.size, 0);
  const rewardTier =
    customerStats.loyaltyPoints >= 1000 ? 'Platinum' : customerStats.loyaltyPoints >= 500 ? 'Gold' : customerStats.loyaltyPoints >= 200 ? 'Silver' : 'Starter';
  const rewardTierLevels = [
    { name: 'Starter', min: 0 },
    { name: 'Silver', min: 200 },
    { name: 'Gold', min: 500 },
    { name: 'Platinum', min: 1000 },
  ] as const;
  const currentRewardTierIndex = Math.max(0, rewardTierLevels.findIndex((tier) => tier.name === rewardTier));
  const currentRewardTier = rewardTierLevels[currentRewardTierIndex] || rewardTierLevels[0];
  const nextRewardTier = rewardTierLevels[currentRewardTierIndex + 1] || null;
  const pointsToNextRewardTier = nextRewardTier ? Math.max(0, nextRewardTier.min - customerStats.loyaltyPoints) : 0;
  const rewardTierProgressPct = nextRewardTier
    ? Math.min(100, Math.max(0, Math.round(((customerStats.loyaltyPoints - currentRewardTier.min) / (nextRewardTier.min - currentRewardTier.min)) * 100)))
    : 100;
  const formattedLoyaltyPoints = new Intl.NumberFormat(undefined).format(customerStats.loyaltyPoints);
  const rewardBannerNextTier = { name: 'Silver', min: 150 };
  const rewardBannerProgressPct = Math.min(100, Math.round((customerStats.loyaltyPoints / rewardBannerNextTier.min) * 100));
  const rewardBannerPointsRemaining = Math.max(0, rewardBannerNextTier.min - customerStats.loyaltyPoints);
  const recommendationVehicleLabel = selectedServicesVehicle
    ? [selectedServicesVehicle.make, selectedServicesVehicle.model].filter(Boolean).join(' ') || selectedServicesVehicle.name || 'Selected vehicle'
    : 'Select a vehicle';
  const recommendationOptions = useMemo(() => {
    return servicesPackages.flatMap((pkg) => (
      pkg.available && typeof pkg.promoPrice === 'number' && pkg.promoPrice > 0
        ? [{
            id: pkg.packageKey,
            name: pkg.name,
            duration: pkg.shortDescription || pkg.duration || '',
            price: pkg.promoPrice,
          }]
        : []
    ));
  }, [servicesPackages]);
  const recommendedPackage = useMemo(
    () => recommendationOptions.find((pkg) => pkg.id === recommendedPackageId) || recommendationOptions[0] || null,
    [recommendationOptions, recommendedPackageId],
  );
  const recommendationBadge = recommendedPackage
    ? ({
        spf80: 'Best entry',
        spf89: 'Most chosen',
        spf99: 'Best value',
        spf101: 'All-in',
      } as Record<string, string>)[recommendedPackage.id] || 'Featured'
    : 'Featured';

  useEffect(() => {
    if (activeSection !== 'dashboard' || recommendationOptions.length === 0) return;

    setRecommendedPackageId((currentId) => {
      if (currentId && recommendationOptions.some((pkg) => pkg.id === currentId)) return currentId;
      return recommendationOptions[Math.floor(Math.random() * recommendationOptions.length)].id;
    });

    if (recommendationOptions.length === 1) return;

    const rotationTimer = setInterval(() => {
      setRecommendedPackageId((currentId) => {
        const nextOptions = recommendationOptions.filter((pkg) => pkg.id !== currentId);
        return nextOptions[Math.floor(Math.random() * nextOptions.length)].id;
      });
    }, 4000);

    return () => clearInterval(rotationTimer);
  }, [activeSection, recommendationOptions]);
  const dashboardOverviewCards = [
    {
      key: 'status',
      label: 'Current Status',
      value: customerStats.currentStatus || 'No active service',
      helper: 'Live queue and service progress',
      icon: 'solar:shield-check-linear',
      tone: 'blue',
      borderClass: 'border-l-blue-500',
      iconClass: 'bg-blue-50 text-blue-600 ring-blue-100',
      glowClass: 'from-blue-500/10',
      valueClass: customerStats.currentStatus ? 'text-blue-700' : 'text-slate-900',
      showPulse: !!customerStats.currentStatus,
    },
    {
      key: 'appointment',
      label: 'Next Appointment',
      value: customerStats.nextAppointment || 'None scheduled',
      helper: 'Confirmed bookings appear here',
      icon: 'solar:calendar-mark-linear',
      tone: 'sky',
      borderClass: 'border-l-sky-500',
      iconClass: 'bg-sky-50 text-sky-600 ring-sky-100',
      glowClass: 'from-sky-500/10',
      valueClass: customerStats.nextAppointment ? 'text-slate-900' : 'text-slate-500',
      showPulse: false,
    },
    {
      key: 'lastService',
      label: 'Last Service',
      value: customerStats.lastService || 'No past services',
      helper: 'Most recent completed visit',
      icon: 'solar:history-2-linear',
      tone: 'indigo',
      borderClass: 'border-l-indigo-500',
      iconClass: 'bg-indigo-50 text-indigo-600 ring-indigo-100',
      glowClass: 'from-indigo-500/10',
      valueClass: customerStats.lastService ? 'text-slate-900' : 'text-slate-500',
      showPulse: false,
    },
    {
      key: 'loyalty',
      label: 'Loyalty Points',
      value: `${formattedLoyaltyPoints} pts`,
      helper: nextRewardTier ? `${new Intl.NumberFormat(undefined).format(pointsToNextRewardTier)} pts to ${nextRewardTier.name}` : 'Top rewards tier active',
      icon: 'solar:star-linear',
      tone: 'blue',
      borderClass: 'border-l-blue-400',
      iconClass: 'bg-blue-50 text-blue-600 ring-blue-100',
      glowClass: 'from-blue-500/10',
      valueClass: 'text-slate-900',
      showPulse: false,
    },
  ] as const;
  const rewardCatalog = [
    { id: 'rw-1', title: 'Free Premium Wash', points: 150, code: 'WASH150', desc: 'Use on any maintenance wash booking.' },
    { id: 'rw-2', title: '10% Coating Discount', points: 300, code: 'COAT10', desc: 'Applies to selected coating services.' },
    { id: 'rw-3', title: 'Priority Booking Slot', points: 500, code: 'FASTLANE', desc: 'Get priority queue schedule access.' },
  ];
  const rewardEarnCards = [
    { title: 'Book a Service', value: '+50 pts', icon: 'solar:calendar-add-linear', tone: 'text-blue-600 bg-blue-50 ring-blue-100' },
    { title: 'Refer a Friend', value: '+30 pts', icon: 'solar:users-group-rounded-linear', tone: 'text-emerald-600 bg-emerald-50 ring-emerald-100' },
    { title: 'Complete Survey', value: '+10 pts', icon: 'solar:chat-square-check-linear', tone: 'text-amber-600 bg-amber-50 ring-amber-100' },
  ] as const;
  const rewardCardAccents: Record<string, { border: string; icon: string; label: string }> = {
    'rw-1': { border: '#10B981', icon: 'solar:dropper-minimalistic-bold', label: 'Easy' },
    'rw-2': { border: '#2563EB', icon: 'solar:ticket-sale-bold', label: 'Medium' },
    'rw-3': { border: '#F59E0B', icon: 'solar:medal-star-bold', label: 'Premium' },
  };
  const sidebarDisplayName = (user?.name || 'Customer').trim() || 'Customer';
  const sidebarUserEmail = (user?.email || '').trim();
  const sidebarUsername = sidebarUserEmail.includes('@')
    ? sidebarUserEmail.split('@')[0]
    : sidebarDisplayName.toLowerCase().replace(/\s+/g, '') || 'customer';
  const customerSectionDataLoading =
    Boolean(user) &&
    CUSTOMER_SKELETON_SECTIONS.includes(activeSection) &&
    (myBookingsLoading || !customerBookingsLoadedOnce);
  const dashboardSectionLoading = activeSection === 'dashboard' && (customerSectionDataLoading || vehiclesLoading);
  const documentsSectionLoading = activeSection === 'documents' && customerSectionDataLoading;
  const rewardsSectionLoading = activeSection === 'rewards' && customerSectionDataLoading;
  const servicesSectionLoading = false;
  const settingsInitial = (profile.fullName || user?.name || user?.email || 'C').charAt(0).toUpperCase();
  const savedProfileImage = profile.avatarRemoved
    ? ''
    : resolveProfileImage(user as unknown as Record<string, unknown>);
  const settingsProfileImage = profile.avatarPreview || savedProfileImage;
  const settingsAccountStatus = profile.phone ? 'Profile ready' : 'Add phone';
  const settingsProfileCompletion = [
    profile.fullName?.trim(),
    profile.email?.trim(),
    profile.phone?.trim(),
  ].filter(Boolean).length;
  const settingsProfileCompletionPct = Math.round((settingsProfileCompletion / 3) * 100);
  const passwordRuleChecks = [
    { label: '8+ characters', met: passwords.newPass.length >= 8 },
    { label: 'Uppercase', met: /[A-Z]/.test(passwords.newPass) },
    { label: 'Lowercase', met: /[a-z]/.test(passwords.newPass) },
    { label: 'Number', met: /[0-9]/.test(passwords.newPass) },
    { label: 'Special', met: /[!@#$%^&*()_+\-=\[\]{}|;:,.<>?]/.test(passwords.newPass) },
  ];
  const passwordStrengthScore = passwordRuleChecks.filter((rule) => rule.met).length;
  const passwordStrengthLabel = !passwords.newPass
    ? 'Awaiting new password'
    : passwordStrengthScore <= 2
      ? 'Weak'
      : passwordStrengthScore <= 4
        ? 'Good'
        : 'Strong';
  const passwordStrengthTone =
    passwordStrengthScore <= 2 ? 'bg-rose-500' : passwordStrengthScore <= 4 ? 'bg-amber-500' : 'bg-emerald-500';
  const settingsRegionalFields = [
    {
      key: 'language',
      label: 'Preferred Language',
      icon: 'solar:global-linear',
      options: ['English', 'Filipino', 'Japanese', 'Korean'],
    },
    {
      key: 'region',
      label: 'Country / Region',
      icon: 'solar:map-point-linear',
      options: ['Philippines', 'Singapore', 'United States', 'United Arab Emirates'],
    },
    {
      key: 'timezone',
      label: 'Time Zone',
      icon: 'solar:clock-circle-linear',
      options: ['Asia/Manila', 'Asia/Singapore', 'UTC', 'America/Los_Angeles', 'Europe/London'],
    },
    {
      key: 'dateFormat',
      label: 'Date Format',
      icon: 'solar:calendar-date-linear',
      options: ['DD MMM YYYY', 'MMM DD, YYYY', 'YYYY-MM-DD'],
    },
  ] as const;

  return (
    <>
      <div className="h-screen flex overflow-hidden text-sm bg-white" style={{ '--border': '214 32% 91%', color: CUSTOMER_UI.heading } as React.CSSProperties}>

        {/* Mobile Sidebar Overlay */}
        {isSidebarOpen && (
          <div
            className="fixed inset-0 bg-slate-900/20 z-20 md:hidden transition-opacity"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}

        {/* Sidebar — warm pearl customer dashboard rail */}
        <aside
          className={`customer-sidebar ${sidebarCollapsed ? 'is-collapsed' : 'is-expanded'} ${sidebarLabelsHidden ? 'is-labels-hidden' : ''} ${sidebarTransitionsReady ? 'is-transition-ready' : 'is-initial'} fixed inset-y-0 left-0 z-30 flex flex-col bg-white ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
            }`}
        >
          <div className="customer-sidebar-header customer-sidebar-brand-row" title="">
            <div className="customer-sidebar-user-header" title="">
              <div className="customer-sidebar-avatar" aria-hidden title="">
                {savedProfileImage ? (
                  <img src={savedProfileImage} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  (sidebarUsername || sidebarUserEmail || '?').charAt(0).toUpperCase()
                )}
              </div>
              {!sidebarCollapsed && (
                <span className="customer-sidebar-profile-copy">
                  <span className="customer-sidebar-profile-name">{sidebarDisplayName}</span>
                  <span className="customer-sidebar-profile-email">Private customer garage</span>
                </span>
              )}
            </div>
          </div>

          <nav className="customer-sidebar-nav">
            <button
              onClick={() => nav('dashboard')}
              type="button"
              className={`customer-sidebar-item ${activeSection === 'dashboard' ? 'is-active' : ''}`}
              aria-label="Dashboard"
              data-sidebar-tooltip="Dashboard"
            >
              <CustomerSidebarAnimatedIcon name="dashboard" size={18} />
              <span className="customer-sidebar-label flex-1 min-w-0 text-left">Dashboard</span>
            </button>
            <button
              type="button"
              disabled={!AI_INSPECTION_HISTORY_ENABLED}
              onClick={() => nav('scan')}
              title={!sidebarCollapsed && !AI_INSPECTION_HISTORY_ENABLED ? 'Coming soon' : undefined}
              aria-label="AI Inspection History"
              data-sidebar-tooltip="AI Inspection"
              className={`customer-sidebar-item customer-sidebar-item--soon ${AI_INSPECTION_HISTORY_ENABLED && activeSection === 'scan' ? 'is-active' : ''}`}
            >
              <CustomerSidebarAnimatedIcon name="scan" size={18} />
              <span className="customer-sidebar-label min-w-0 flex-1 text-left">AI Inspection</span>
              <span className={`customer-sidebar-extra customer-sidebar-soon-badge ml-auto ${AI_INSPECTION_HISTORY_ENABLED ? 'uppercase tracking-wider' : ''}`}>
                {AI_INSPECTION_HISTORY_ENABLED ? 'AI Lab' : 'Soon'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => nav('services')}
              className={`customer-sidebar-item ${activeSection === 'services' ? 'is-active' : ''}`}
              aria-label="Services"
              data-sidebar-tooltip="Services"
            >
              <CustomerSidebarAnimatedIcon name="services" size={18} />
              <span className="customer-sidebar-label flex-1 min-w-0 text-left">Services</span>
            </button>
            {hasActiveTrackerBooking && (
              <button
                type="button"
                onClick={() => nav('tracker')}
                className={`customer-sidebar-item ${activeSection === 'tracker' ? 'is-active' : ''}`}
                aria-label="Live Tracker"
                data-sidebar-tooltip="Live Tracker"
              >
                <CustomerSidebarAnimatedIcon name="tracker" size={18} />
                <span className="customer-sidebar-label flex-1 min-w-0 text-left">Live Tracker</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => nav('documents')}
              className={`customer-sidebar-item ${activeSection === 'documents' ? 'is-active' : ''}`}
              aria-label="Documents"
              data-sidebar-tooltip="Documents"
            >
              <CustomerSidebarAnimatedIcon name="documents" size={18} />
              <span className="customer-sidebar-label flex-1 min-w-0 text-left">Documents</span>
            </button>

            <button
              type="button"
              onClick={() => nav('payments')}
              className={`customer-sidebar-item ${activeSection === 'payments' ? 'is-active' : ''}`}
              aria-label="Payment History"
              data-sidebar-tooltip="Payment History"
            >
              <CustomerSidebarAnimatedIcon name="payments" size={18} />
              <span className="customer-sidebar-label flex-1 min-w-0 text-left">Payment History</span>
            </button>

            <button
              type="button"
              onClick={() => nav('rewards')}
              className={`customer-sidebar-item ${activeSection === 'rewards' ? 'is-active' : ''}`}
              aria-label="Rewards"
              data-sidebar-tooltip="Rewards"
            >
              <CustomerSidebarAnimatedIcon name="rewards" size={18} />
              <span className="customer-sidebar-label flex-1 min-w-0 text-left">Rewards</span>
            </button>
          </nav>

          <div
            className={`customer-sidebar-footer ${sidebarCollapsed ? 'customer-sidebar-footer--collapsed' : ''}`}
          >
            <button
              type="button"
              className={`customer-sidebar-collapse-btn ${sidebarCollapsed ? 'customer-sidebar-collapse-btn--icon' : ''}`}
              onClick={toggleSidebarCollapsed}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <iconify-icon
                icon="solar:sidebar-minimalistic-outline"
                width={sidebarCollapsed ? '20' : '16'}
                className={`shrink-0 text-slate-500 ${sidebarCollapsed ? 'customer-sidebar-collapse-icon--expand' : ''}`}
              ></iconify-icon>
              {!sidebarCollapsed && (
                <span className="customer-sidebar-label text-sm font-normal">Collapse</span>
              )}
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <div className={`customer-main-shell ${sidebarCollapsed ? 'is-sidebar-collapsed' : 'is-sidebar-expanded'} ${sidebarTransitionsReady ? 'is-transition-ready' : 'is-initial'} ${bookingOpen ? 'is-booking-modal-open' : ''} ${customerModalOpen ? 'is-customer-modal-open' : ''} flex flex-1 flex-col min-w-0`}>

          {/* Header */}
          <header className="customer-dashboard-header bg-white border-b border-slate-200 flex items-center justify-between px-4 sm:px-8 shrink-0 z-10">
            <div className="flex items-center gap-4">
              <button
                className="md:hidden text-slate-500 hover:text-slate-900"
                onClick={() => setIsSidebarOpen(true)}
              >
                <iconify-icon icon="solar:hamburger-menu-linear" width="24"></iconify-icon>
              </button>
              <div className="customer-dashboard-heading hidden sm:block">
                <h1 className="text-xl font-medium tracking-tight text-slate-900" style={{ color: '#0f172a' }}>
                  {(() => {
                    const h = new Date().getHours();
                    const greeting = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : h >= 17 && h < 21 ? 'Good evening' : 'Good night';
                    const firstName = (user?.name || 'Customer').split(' ')[0];
                    return `${greeting}, ${firstName}`;
                  })()}
                </h1>
                <p>Your garage, bookings, and service progress at a glance.</p>
              </div>
            </div>

            <div className="customer-dashboard-actions flex items-center gap-2">
              <button
                onClick={() => void openBookingModal()}
                className="customer-dashboard-header-action hidden sm:inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25"
              >
                <iconify-icon icon="solar:calendar-add-bold" width="17" height="17" className="shrink-0"></iconify-icon>
                Book Service
              </button>

              <CustomerNotificationCenter
                notifications={notifications}
                loading={notificationsLoading}
                onMarkAllAsRead={markAllNotificationsAsRead}
                onOpenNotification={handleCustomerNotificationClick}
                onOpenSettings={() => nav('settings')}
                open={notificationsOpen}
                onOpenChange={setNotificationsOpen}
              />

              <div className="relative">
                <button
                  onClick={() => setProfileMenuOpen(!profileMenuOpen)}
                  className="customer-profile-trigger relative flex h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white py-1 pl-1 pr-2 text-[#1d4ed8] shadow-[0_6px_18px_-16px_rgba(15,23,42,0.34)] transition-colors hover:border-blue-200 hover:bg-blue-50/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25"
                  aria-label="Open profile menu"
                  aria-expanded={profileMenuOpen}
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-blue-50 text-sm font-bold text-blue-700 ring-1 ring-blue-100">
                    {savedProfileImage ? (
                      <img src={savedProfileImage} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      (user?.name || 'C').charAt(0).toUpperCase()
                    )}
                  </div>
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-slate-500 transition-transform ${profileMenuOpen ? 'rotate-180' : ''}`}>
                    <iconify-icon icon="solar:alt-arrow-down-linear" width="13" height="13"></iconify-icon>
                  </span>
                </button>

                {profileMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => { setProfileMenuOpen(false); setProfileSubMenu(null); }} />
                    <div className="absolute right-0 top-11 w-[360px] bg-white rounded-xl z-50 max-h-[calc(100vh-80px)] overflow-y-auto" style={{ boxShadow: '0 4px 24px rgba(0,0,0,.12), 0 0 0 1px rgba(0,0,0,.04)' }}>

                      {!profileSubMenu && (
                        <div className="py-1.5">
                          <div className="px-2 pt-1 pb-1.5">
                            <button onClick={() => { setProfileMenuOpen(false); setProfileSubMenu(null); nav('settings'); }} className="w-full flex items-center gap-3 p-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-100 shadow-sm transition-all group">
                              <div className="w-12 h-12 rounded-full bg-[#eff6ff] flex items-center justify-center text-[#1d4ed8] font-bold text-[17px] shrink-0 overflow-hidden">
                                {savedProfileImage ? (
                                  <img src={savedProfileImage} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                ) : (
                                  (user?.name || 'C').charAt(0).toUpperCase()
                                )}
                              </div>
                              <div className="text-left flex-1">
                                <p className="font-bold text-[15px] text-slate-900 leading-tight">{user?.name || 'Customer'}</p>
                                <p className="text-[13px] text-slate-600 leading-tight mt-0.5">{user?.email || 'customer@email.com'}</p>
                              </div>
                              <div className="bg-[#eff6ff] group-hover:bg-[#dbeafe] text-[#1d4ed8] px-3 py-1.5 rounded-full text-[13px] font-medium transition-colors flex items-center gap-0.5">
                                Edit <span className="text-[16px] leading-none mb-[1px]">›</span>
                              </div>
                            </button>
                          </div>
                          <div className="h-px bg-slate-100 mx-2 my-0.5"></div>
                          <div className="px-1.5 py-0.5">


                            <button onClick={() => setProfileSubMenu('help')} className="w-full flex items-center gap-2.5 px-2.5 py-[7px] rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0"><iconify-icon icon="solar:question-circle-linear" width="18" style={{ color: '#475569' }}></iconify-icon></div>
                              <span className="flex-1 text-left text-[13px] font-medium text-slate-800">Help & support</span>
                              <iconify-icon icon="solar:alt-arrow-right-linear" width="16" style={{ color: '#94a3b8' }}></iconify-icon>
                            </button>
                            <button onClick={() => setProfileSubMenu('display')} className="w-full flex items-center gap-2.5 px-2.5 py-[7px] rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0"><iconify-icon icon="solar:moon-linear" width="18" style={{ color: '#475569' }}></iconify-icon></div>
                              <span className="flex-1 text-left text-[13px] font-medium text-slate-800">Display & accessibility</span>
                              <iconify-icon icon="solar:alt-arrow-right-linear" width="16" style={{ color: '#94a3b8' }}></iconify-icon>
                            </button>
                            <button onClick={() => { setProfileMenuOpen(false); setFeedbackOpen(true); }} className="w-full flex items-center gap-2.5 px-2.5 py-[7px] rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0"><iconify-icon icon="solar:chat-square-like-linear" width="18" style={{ color: '#475569' }}></iconify-icon></div>
                              <span className="flex-1 text-left text-[13px] font-medium text-slate-800">Give feedback</span>
                            </button>
                          </div>
                          <div className="h-px bg-slate-100 mx-2 my-0.5"></div>
                          <div className="px-1.5 py-0.5">
                            <button onClick={async () => { setProfileMenuOpen(false); await logout(); navigate('/login'); }} className="w-full flex items-center gap-2.5 px-2.5 py-[7px] rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0"><iconify-icon icon="solar:logout-2-linear" width="18" style={{ color: '#475569' }}></iconify-icon></div>
                              <span className="flex-1 text-left text-[13px] font-medium text-slate-800">Log out</span>
                            </button>
                          </div>
                          <div className="px-3 pt-2 pb-1.5">
                            <p className="text-[11px] text-slate-400 leading-tight">Privacy · Terms · Cookies · AutoSPF+ © 2026</p>
                          </div>
                        </div>
                      )}

                      {/* Display & Accessibility Sub-panel */}
                      {profileSubMenu === 'display' && (
                        <div className="py-3">
                          <div className="flex items-center gap-3 px-4 pb-1">
                            <button onClick={() => setProfileSubMenu(null)} className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center transition-colors shrink-0" style={{ border: '1px solid #e2e8f0' }}>
                              <iconify-icon icon="solar:arrow-left-linear" width="20" style={{ color: '#0f172a' }}></iconify-icon>
                            </button>
                            <h3 className="font-bold text-[20px] text-slate-900 tracking-tight">Display & accessibility</h3>
                          </div>

                          <div className="px-4 space-y-4 pb-3">
                            {/* Dark Mode */}
                            <div className="flex gap-3">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0 mt-0.5"><iconify-icon icon="solar:moon-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <div className="flex-1">
                                <p className="font-bold text-[14px] text-slate-900">Dark mode</p>
                                <p className="text-[12px] text-slate-500 mt-0.5 leading-snug">Adjust the appearance of AutoSPF+ to reduce glare and give your eyes a break.</p>
                                <div className="mt-3 space-y-0.5">
                                  {(['off', 'on', 'auto'] as const).map((val) => {
                                    const labels = { off: 'Off', on: 'On', auto: 'Automatic' };
                                    const descs: Record<string, string> = { auto: "We'll automatically adjust the display based on your device's system settings." };
                                    return (
                                      <label key={val} className="flex items-center justify-between py-2 px-1 -mx-1 rounded-md cursor-pointer hover:bg-slate-50 transition-colors">
                                        <div>
                                          <span className="text-[13px] font-medium text-slate-800 block">{labels[val]}</span>
                                          {descs[val] && <span className="text-[11px] text-slate-400 block mt-0.5 leading-snug pr-4">{descs[val]}</span>}
                                        </div>
                                        <div className={`w-[18px] h-[18px] rounded-full border-[2.5px] flex items-center justify-center shrink-0 transition-all ${darkMode === val ? 'border-slate-900 bg-white' : 'border-slate-300'}`}>
                                          {darkMode === val && <div className="w-[8px] h-[8px] rounded-full bg-slate-900"></div>}
                                        </div>
                                        <input type="radio" name="darkMode" className="sr-only" checked={darkMode === val} onChange={() => setDarkMode(val)} />
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>

                            <div className="h-px bg-slate-100 -mx-1"></div>

                            {/* Compact Mode */}
                            <div className="flex gap-3">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0 mt-0.5"><iconify-icon icon="solar:minimize-square-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <div className="flex-1">
                                <p className="font-bold text-[14px] text-slate-900">Compact mode</p>
                                <p className="text-[12px] text-slate-500 mt-0.5 leading-snug">Make your font size smaller so more content can fit on the screen.</p>
                                <div className="mt-3 space-y-0.5">
                                  {[false, true].map((val) => (
                                    <label key={String(val)} className="flex items-center justify-between py-2 px-1 -mx-1 rounded-md cursor-pointer hover:bg-slate-50 transition-colors">
                                      <span className="text-[13px] font-medium text-slate-800">{val ? 'On' : 'Off'}</span>
                                      <div className={`w-[18px] h-[18px] rounded-full border-[2.5px] flex items-center justify-center shrink-0 transition-all ${compactMode === val ? 'border-slate-900 bg-white' : 'border-slate-300'}`}>
                                        {compactMode === val && <div className="w-[8px] h-[8px] rounded-full bg-slate-900"></div>}
                                      </div>
                                      <input type="radio" name="compactMode" className="sr-only" checked={compactMode === val} onChange={() => setCompactMode(val)} />
                                    </label>
                                  ))}
                                </div>
                              </div>
                            </div>

                            <div className="h-px bg-slate-100 -mx-1"></div>

                            {/* Keyboard */}
                            <button className="w-full flex items-center gap-3 py-1.5 hover:bg-slate-50 -mx-1 px-1 rounded-md transition-colors">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0"><iconify-icon icon="solar:keyboard-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <span className="flex-1 text-left text-[14px] font-bold text-slate-900">Keyboard</span>
                              <iconify-icon icon="solar:alt-arrow-right-linear" width="18" style={{ color: '#94a3b8' }}></iconify-icon>
                            </button>

                            <div className="h-px bg-slate-100 -mx-1"></div>

                            {/* Accessibility */}
                            <button className="w-full flex items-center gap-3 py-1.5 hover:bg-slate-50 -mx-1 px-1 rounded-md transition-colors">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0"><iconify-icon icon="solar:accessibility-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <span className="flex-1 text-left text-[14px] font-bold text-slate-900">Accessibility settings</span>
                            </button>
                          </div>
                        </div>
                      )}
                      {/* Help & Support Sub-panel */}
                      {profileSubMenu === 'help' && (
                        <div className="py-3">
                          <div className="flex items-center gap-3 px-4 pb-1">
                            <button onClick={() => setProfileSubMenu(null)} className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center transition-colors shrink-0" style={{ border: '1px solid #e2e8f0' }}>
                              <iconify-icon icon="solar:arrow-left-linear" width="20" style={{ color: '#0f172a' }}></iconify-icon>
                            </button>
                            <h3 className="font-bold text-[20px] text-slate-900 tracking-tight">Help & support</h3>
                          </div>

                          <div className="px-4 space-y-1 pb-2 pt-2">
                            <a href="https://autospf.com/help" target="_blank" rel="noopener noreferrer" className="w-full flex items-center gap-3 py-2 px-1 -mx-1 rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0"><iconify-icon icon="solar:book-2-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <div className="flex-1">
                                <span className="text-[14px] font-bold text-slate-900 block">Help Center</span>
                                <span className="text-[11px] text-slate-500">Browse FAQs, guides, and tutorials</span>
                              </div>
                              <iconify-icon icon="solar:square-arrow-right-up-linear" width="16" style={{ color: '#94a3b8' }}></iconify-icon>
                            </a>

                            <div className="h-px bg-slate-100 -mx-1"></div>

                            <button onClick={() => { setProfileMenuOpen(false); setProfileSubMenu(null); }} className="w-full flex items-center gap-3 py-2 px-1 -mx-1 rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0"><iconify-icon icon="solar:chat-round-dots-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <div className="flex-1 text-left">
                                <span className="text-[14px] font-bold text-slate-900 block">Contact Us</span>
                                <span className="text-[11px] text-slate-500">Chat with our support team</span>
                              </div>
                            </button>

                            <div className="h-px bg-slate-100 -mx-1"></div>

                            <button onClick={() => { setProfileMenuOpen(false); setProfileSubMenu(null); setFeedbackOpen(true); }} className="w-full flex items-center gap-3 py-2 px-1 -mx-1 rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0"><iconify-icon icon="solar:bug-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <div className="flex-1 text-left">
                                <span className="text-[14px] font-bold text-slate-900 block">Report a Problem</span>
                                <span className="text-[11px] text-slate-500">Let us know if something isn't working</span>
                              </div>
                            </button>

                            <div className="h-px bg-slate-100 -mx-1"></div>

                            <a href="https://autospf.com/community" target="_blank" rel="noopener noreferrer" className="w-full flex items-center gap-3 py-2 px-1 -mx-1 rounded-md hover:bg-slate-50 transition-colors">
                              <div className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0"><iconify-icon icon="solar:users-group-two-rounded-bold" width="18" style={{ color: '#fff' }}></iconify-icon></div>
                              <div className="flex-1">
                                <span className="text-[14px] font-bold text-slate-900 block">Community Forum</span>
                                <span className="text-[11px] text-slate-500">Connect with other car enthusiasts</span>
                              </div>
                              <iconify-icon icon="solar:square-arrow-right-up-linear" width="16" style={{ color: '#94a3b8' }}></iconify-icon>
                            </a>
                          </div>
                        </div>
                      )}

                    </div>
                  </>
                )}
              </div>
            </div>
          </header>

          {/* Scrollable Area */}
          <main
            className={`customer-dashboard-scroll-root customer-dashboard-main min-w-0 w-full flex-1 overflow-y-auto bg-slate-50 p-3 sm:p-4 lg:p-5 ${
              activeSection === 'dashboard' ? 'is-dashboard-home' : ''
            }`}
          >

            {activeSection === 'services' ? (
              servicesSectionLoading ? (
                <CustomerServicesSkeleton />
              ) : (
              <div className="customer-content-fade-in pb-10">
                <CustomerDashboardServicesShowcase
                  packages={bookingPackages}
                  onOpenBooking={(options) => {
                    if (options?.presetPackageId && options.priceTier) {
                      beginCatalogPackageBooking(options.presetPackageId, options.priceTier);
                      return;
                    }
                    void openBookingModal();
                  }}
                />
              </div>
              )
            ) : activeSection === 'scan' ? (
              <div className="space-y-8 pb-10">
                <section
                  className={`relative overflow-hidden rounded-[32px] border bg-white shadow-[0_24px_80px_rgba(15,23,42,0.06)] ${highendScanEnabled ? 'border-[#60a5fa]/40' : 'border-slate-200'}`}
                  style={{
                    background: highendScanEnabled
                      ? 'linear-gradient(145deg, #0c0a1e 0%, #172554 15%, #1e40af 30%, #1d4ed8 45%, #1a1636 70%, #0f0d1a 100%)'
                      : 'linear-gradient(135deg, #ffffff 0%, #f8fafc 45%, #eef6ff 100%)'
                  }}
                >
                  <div className="pointer-events-none absolute -left-16 top-10 h-44 w-44 rounded-full bg-amber-200/20 blur-3xl" style={{ animation: 'heroFloatA 8s ease-in-out infinite' }} />
                  <div className="pointer-events-none absolute right-0 top-0 h-56 w-56 rounded-full bg-sky-200/25 blur-3xl" style={{ animation: 'heroFloatB 10s ease-in-out infinite' }} />
                  <div className="pointer-events-none absolute bottom-0 right-20 h-48 w-48 rounded-full bg-slate-200/40 blur-3xl" style={{ animation: 'heroFloatA 9s ease-in-out infinite reverse' }} />
                  <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(110deg, transparent 25%, rgba(255,255,255,0.45) 45%, transparent 65%)', transform: 'translateX(-120%)', animation: 'heroSweep 7s ease-in-out infinite' }} />
                  {highendScanEnabled && (
                    <>
                      <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-gradient-to-br from-blue-500/20 via-blue-500/15 to-amber-500/10 blur-3xl" style={{ animation: 'heroFloatA 14s ease-in-out infinite' }} />
                      <div className="pointer-events-none right-10 top-0 h-64 w-64 rounded-full bg-gradient-to-bl from-amber-400/10 via-rose-400/5 to-transparent blur-3xl" style={{ animation: 'heroFloatB 11s ease-in-out infinite reverse' }} />
                      <div className="pointer-events-none absolute -right-20 bottom-20 h-56 w-56 rounded-full bg-gradient-to-tl from-blue-600/15 to-transparent blur-3xl" style={{ animation: 'heroFloatA 9s ease-in-out infinite' }} />
                      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(139,92,246,0.12) 0%, transparent 60%)' }} />
                      <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(180deg, transparent 0%, rgba(251,191,36,0.02) 50%, transparent 100%)' }} />
                      <div className="pointer-events-none absolute inset-0 border rounded-[32px]" style={{ borderColor: 'rgba(251,191,36,0.08)' }} />
                    </>
                  )}

                  <div className="relative grid gap-8 p-6 sm:p-8 lg:grid-cols-[1.15fr,0.85fr] lg:p-10">
                    <div className="max-w-3xl">
                      <div className={`inline-flex items-center gap-3 rounded-full border px-5 py-2 text-[10px] font-semibold uppercase tracking-[0.32em] shadow-sm backdrop-blur ${highendScanEnabled ? 'border-blue-500/40 bg-blue-950/60 text-blue-200' : 'border-slate-200 bg-white/80 text-slate-500'}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${highendScanEnabled ? 'bg-amber-400 shadow-[0_0_8px_#fbbf24] animate-pulse' : 'bg-emerald-500'}`} />
                        {highendScanEnabled ? 'Concierge AI Suite • Global Standards • Bespoke Analysis' : 'AI Based Damage Detection • Cost Estimation • AR Visualization'}
                      </div>
                      {highendScanEnabled && (
                        <div className="mt-4 flex flex-wrap items-center gap-3">
                          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-gradient-to-r from-amber-950/70 to-amber-900/50 px-5 py-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-amber-300 shadow-[0_0_30px_rgba(251,191,36,0.2),inset_0_1px_0_rgba(255,255,255,0.1)]" style={{ animation: 'glowPulse 2.5s ease-in-out infinite' }}>
                            <iconify-icon icon="solar:crown-bold" width="13" className="text-amber-400" />
                            <span className="text-amber-200">Maison Class</span>
                            <span className="ml-1 text-amber-500/60">|</span>
                            <span className="text-amber-400/80">International</span>
                          </div>
                          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-950/40 px-3 py-1.5 text-[9px] font-medium uppercase tracking-[0.16em] text-emerald-400">
                            <iconify-icon icon="solar:shield-check-linear" width="11" />
                            <span>White-Glove Service</span>
                          </div>
                        </div>
                      )}

                      <h2 className={`mt-6 max-w-2xl font-semibold leading-[0.92] tracking-[-0.05em] ${highendScanEnabled ? 'text-white sm:text-[48px] text-[32px]' : 'text-slate-950 sm:text-[44px]'}`}>
                        {highendScanEnabled
                          ? 'Bespoke vehicle intelligence. Concierge-grade precision.'
                          : 'Scan your vehicle, map the damage, and preview the repair outcome in one premium flow.'}
                      </h2>

                      <p className={`mt-5 max-w-2xl text-[16px] leading-[1.7] ${highendScanEnabled ? 'text-blue-300/80' : 'text-slate-600'}`}>
                        {highendScanEnabled
                          ? (
                            <>
                              Our proprietary AI suite delivers museum-grade assessment for discerning clients. Each scan is personally overseen by our master technicians with discrete, confidential service befitting the world's finest vehicles.
                            </>
                          )
                          : 'Upload your vehicle photos, let AI isolate the affected panels, generate a 3D repair view, and review an estimated service cost before you confirm.'}
                      </p>

                      {highendScanEnabled && (
                        <div className="mt-6 flex flex-wrap gap-4">
                          {[
                            { icon: 'solar:user-star-bold', label: 'Dedicated Specialist', desc: 'Personal concierge assigned' },
                            { icon: 'solar:clock-square-bold', label: '24/7 Availability', desc: 'Around the clock booking' },
                            { icon: 'solar:certificate-bold', label: 'Lifetime Guarantee', desc: 'Service warranty included' },
                          ].map((item) => (
                            <div key={item.label} className="flex items-center gap-2.5 rounded-2xl border border-blue-500/25 bg-blue-950/30 px-3.5 py-2.5">
                              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-600/10 border border-amber-500/30">
                                <iconify-icon icon={item.icon} width="16" className="text-amber-400" />
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300/90">{item.label}</p>
                                <p className="text-[9px] text-blue-400/60">{item.desc}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="mt-6 flex flex-wrap items-center gap-3">
                        <div className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 shadow-sm ${highendScanEnabled ? 'border-blue-500/30 bg-blue-950/40' : 'border-slate-200 bg-white'}`}>
                          <div className={`flex h-11 w-11 items-center justify-center rounded-2xl ${highendScanEnabled ? 'bg-gradient-to-br from-amber-400 via-amber-500 to-amber-600 text-white shadow-lg' : 'bg-slate-900 text-white'}`}>
                            <iconify-icon icon="solar:car-linear" width="20"></iconify-icon>
                          </div>
                          <div>
                            <p className={`text-[10px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-blue-300' : 'text-slate-400'}`}>Selected Vehicle</p>
                            <p className={`text-[15px] font-semibold ${highendScanEnabled ? 'text-white' : 'text-slate-900'}`}>
                              {selectedScanVehicle ? selectedScanVehicle.name : 'No vehicle selected'}
                            </p>
                            <p className={`text-[11px] ${highendScanEnabled ? 'text-blue-400/60' : 'text-slate-500'}`}>
                              {selectedScanVehicle ? [selectedScanVehicle.plate, selectedScanVehicle.type].filter(Boolean).join(' • ') : 'Add a vehicle to begin'}
                            </p>
                          </div>
                        </div>

                        {SCAN_HIGHLIGHTS.map((highlight) => (
                          <div key={highlight.label} className={`rounded-2xl border px-4 py-3 shadow-sm backdrop-blur ${highendScanEnabled ? 'border-blue-500/30 bg-blue-950/40' : 'border-slate-200 bg-white/85'}`}>
                            <p className={`text-xl font-semibold tracking-[-0.03em] ${highendScanEnabled ? 'text-amber-400' : 'text-slate-950'}`}>{highlight.value}</p>
                            <p className={`text-[10px] uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-blue-300/70' : 'text-slate-400'}`}>{highlight.label}</p>
                          </div>
                        ))}
                        <button
                          type="button"
                          disabled={scanAnalyzing || scanIsHighend}
                          onClick={() => setScanMode((prev) => (prev === 'highend' ? 'auto' : 'highend'))}
                          className={`rounded-2xl border px-4 py-3 text-left transition-all group ${highendScanEnabled
                            ? 'border-amber-500/40 bg-gradient-to-br from-amber-950/60 via-blue-950/40 to-blue-900/30 text-amber-200 hover:border-amber-400 hover:shadow-[0_0_25px_rgba(251,191,36,0.25)]'
                            : 'border-slate-200 bg-white text-slate-600 hover:-translate-y-0.5 hover:border-blue-300 hover:text-blue-700'} ${scanAnalyzing || scanIsHighend ? 'cursor-not-allowed opacity-70' : 'hover:-translate-y-0.5'}`}
                          title={scanIsHighend ? 'Auto enabled for high-end vehicle' : 'Toggle premium scan profile'}
                        >
                          <div className="flex items-center gap-2.5">
                            <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${highendScanEnabled ? 'bg-gradient-to-br from-amber-500/30 to-amber-600/10 border border-amber-500/30' : 'bg-slate-100'}`}>
                              <iconify-icon icon="solar:crown-bold" width="15" className={highendScanEnabled ? 'text-amber-400' : 'text-slate-400'}></iconify-icon>
                            </div>
                            <div>
                              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-slate-500">Scan Profile</p>
                              <p className="text-sm font-semibold">{highendScanEnabled ? 'Maison Class' : 'Standard'}</p>
                            </div>
                          </div>
                        </button>
                      </div>

                      <div className="mt-8 flex flex-wrap gap-3">
                        <button
                          onClick={openScanFilePicker}
                          className={`inline-flex items-center gap-2.5 rounded-2xl px-6 py-3.5 text-sm font-semibold shadow-[0_16px_32px_rgba(15,23,42,0.18)] transition-all hover:-translate-y-1 hover:shadow-[0_20px_40px_rgba(15,23,42,0.22)] ${highendScanEnabled
                            ? 'bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 text-slate-950 hover:from-amber-300 hover:via-amber-400 hover:to-amber-500'
                            : 'bg-slate-950 text-white hover:bg-slate-800'}`}
                        >
                          <iconify-icon icon="solar:camera-add-linear" width="18"></iconify-icon>
                          {highendScanEnabled ? 'Schedule Private Scan' : 'Upload Scan Set'}
                        </button>
                        <button
                          onClick={() => openBookingModal(selectedScanVehicle || undefined)}
                          className={`inline-flex items-center gap-2.5 rounded-2xl border px-5 py-3.5 text-sm font-semibold shadow-sm transition-all hover:-translate-y-1 ${highendScanEnabled
                            ? 'border-amber-500/40 bg-gradient-to-br from-blue-950/50 via-blue-900/40 to-blue-800/30 text-amber-200 hover:border-amber-400 hover:bg-blue-900/50'
                            : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:text-slate-900'}`}
                        >
                          <iconify-icon icon="solar:calendar-add-linear" width="18"></iconify-icon>
                          Private Appointment
                        </button>
                        {highendScanEnabled && (
                          <button
                            className="inline-flex items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-xs font-semibold text-emerald-400/90"
                          >
                            <iconify-icon icon="solar:phone-rounded-bold" width="14" />
                            <span>Concierge Line</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className={`rounded-[28px] border p-5 shadow-[0_20px_60px_rgba(15,23,42,0.05)] backdrop-blur sm:col-span-2 ${highendScanEnabled ? 'border-blue-500/30 bg-blue-950/30' : 'border-slate-200 bg-white/90'}`}>
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <p className={`text-[10px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-blue-300' : 'text-slate-400'}`}>AI Detection Engine</p>
                            <p className={`mt-2 text-[36px] font-semibold tracking-[-0.06em] ${highendScanEnabled ? 'text-amber-400' : 'text-slate-950'}`}>99.7%</p>
                            <p className={`mt-1 text-sm leading-6 ${highendScanEnabled ? 'text-blue-300/70' : 'text-slate-500'}`}>{highendScanEnabled ? 'Museum-grade precision for luxury and exotic vehicles. Sub-micron scratch detection with OEM-matched paint calibration.' : 'High-confidence visual segmentation for dents, scratches, paint fade, and chip clusters.'}</p>
                          </div>
                          <div className={`flex h-14 w-14 items-center justify-center rounded-[22px] shadow-lg ${highendScanEnabled ? 'bg-gradient-to-br from-amber-400 to-amber-600 text-white' : 'bg-slate-950 text-white'}`}>
                            <iconify-icon icon="solar:scanner-linear" width="24"></iconify-icon>
                          </div>
                        </div>
                        <div className="mt-5 h-2 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full" style={{
                            width: '97%',
                            background: highendScanEnabled
                              ? 'linear-gradient(90deg, #f59e0b 0%, #fbbf24 50%, #fcd34d 100%)'
                              : 'linear-gradient(90deg, #0f172a 0%, #0ea5e9 100%)',
                            backgroundSize: '200% 100%',
                            animation: 'gradientMove 2.8s linear infinite'
                          }} />
                        </div>
                        <div className={`mt-2 flex items-center justify-between text-[11px] ${highendScanEnabled ? 'text-amber-300/70' : 'text-slate-500'}`}>
                          <span>{highendScanEnabled ? 'Precision calibration status' : 'Panel recognition'}</span>
                          <span className="font-medium">97% scan completeness</span>
                        </div>
                      </div>

                      <div className={`rounded-[28px] border p-5 shadow-sm ${highendScanEnabled ? 'border-blue-500/30 bg-blue-950/30' : 'border-slate-200 bg-white/85'}`}>
                        <p className={`text-[11px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-blue-300' : 'text-slate-400'}`}>3D Body Graph</p>
                        <div className={`relative mt-4 flex h-32 items-center justify-center overflow-hidden rounded-[24px] border ${highendScanEnabled ? 'border-blue-500/30 bg-slate-900' : 'border-slate-100 bg-slate-50'}`}>
                          <div className={`absolute h-24 w-24 rounded-full border ${highendScanEnabled ? 'border-blue-500/40' : 'border-sky-200'}`} />
                          <div className={`absolute h-16 w-16 rounded-full border ${highendScanEnabled ? 'border-blue-400/60' : 'border-slate-300'}`} />
                          <div className={`flex h-12 w-12 items-center justify-center rounded-full shadow-md ${highendScanEnabled ? 'bg-gradient-to-br from-amber-500 to-amber-600 text-white' : 'bg-white text-slate-900'}`}>
                            <iconify-icon icon="solar:car-linear" width="22" style={{ color: highendScanEnabled ? '#fff' : '#0f172a' }}></iconify-icon>
                          </div>
                        </div>
                        <p className={`mt-4 text-sm font-semibold ${highendScanEnabled ? 'text-white' : 'text-slate-900'}`}>{highendScanEnabled ? 'Precision 3D body mapping' : '3D vehicle model generation'}</p>
                        <p className={`mt-1 text-xs leading-5 ${highendScanEnabled ? 'text-blue-300/70' : 'text-slate-500'}`}>{highendScanEnabled ? 'Sub-millimeter accuracy with OEM geometry matching for luxury vehicles.' : 'Body geometry clusters detected issues into an easy-to-review digital repair map.'}</p>
                      </div>

                      <div className={`rounded-[28px] border p-5 shadow-sm ${highendScanEnabled ? 'border-blue-500/30 bg-blue-950/20' : 'border-slate-200 bg-white/85'}`}>
                        <div className="flex items-center justify-between">
                          <p className={`text-[10px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-blue-300' : 'text-slate-400'}`}>3D Body Matrix</p>
                          {highendScanEnabled && (
                            <div className="flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-950/30 px-2 py-0.5">
                              <span className="h-1 w-1 rounded-full bg-amber-400 animate-pulse" />
                              <span className="text-[8px] font-semibold uppercase tracking-[0.1em] text-amber-400">Live</span>
                            </div>
                          )}
                        </div>
                        <div className={`relative mt-4 flex h-32 items-center justify-center overflow-hidden rounded-[24px] border ${highendScanEnabled ? 'border-blue-500/30 bg-slate-950/50' : 'border-slate-100 bg-slate-50'}`}>
                          {highendScanEnabled ? (
                            <>
                              <div className="absolute h-28 w-28 rounded-full border border-blue-500/30 animate-[spin_12s_linear_infinite]" />
                              <div className="absolute h-20 w-20 rounded-full border border-amber-500/20 animate-[spin_8s_linear_infinite_reverse]" />
                              <div className="absolute h-14 w-14 rounded-full border border-blue-400/40" />
                            </>
                          ) : (
                            <>
                              <div className="absolute h-24 w-24 rounded-full border border-sky-200" />
                              <div className="absolute h-16 w-16 rounded-full border border-slate-300" />
                            </>
                          )}
                          <div className={`flex h-12 w-12 items-center justify-center rounded-full shadow-lg ${highendScanEnabled ? 'bg-gradient-to-br from-amber-400 to-amber-600 text-white' : 'bg-white text-slate-900'}`}>
                            <iconify-icon icon="solar:car-linear" width="22"></iconify-icon>
                          </div>
                        </div>
                        <p className={`mt-4 text-sm font-semibold ${highendScanEnabled ? 'text-white' : 'text-slate-900'}`}>{highendScanEnabled ? 'Precision 3D Digital Twin' : '3D vehicle model generation'}</p>
                        <p className={`mt-1 text-xs leading-5 ${highendScanEnabled ? 'text-blue-300/70' : 'text-slate-500'}`}>{highendScanEnabled ? 'Sub-millimeter geometry with OEM database matching.' : 'Body geometry clusters detected issues into an easy-to-review digital repair map.'}</p>
                      </div>

                      <div className={`rounded-[28px] border p-5 shadow-sm ${highendScanEnabled ? 'border-blue-500/30 bg-blue-950/20' : 'border-slate-200 bg-white/85'}`}>
                        <div className="flex items-center justify-between">
                          <p className={`text-[10px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-blue-300' : 'text-slate-400'}`}>AR Visualization</p>
                          {highendScanEnabled && (
                            <span className="text-[8px] font-semibold uppercase tracking-[0.1em] text-emerald-400">Real-time</span>
                          )}
                        </div>
                        <div className="mt-4 grid grid-cols-2 gap-2.5">
                          <div className={`rounded-2xl border p-3 ${highendScanEnabled ? 'border-rose-500/30 bg-rose-950/20' : 'border-rose-100 bg-rose-50'}`}>
                            <div className="flex items-center justify-between">
                              <p className={`text-[9px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-rose-400' : 'text-rose-500'}`}>Before</p>
                              <span className={`text-[8px] px-1.5 py-0.5 rounded ${highendScanEnabled ? 'bg-rose-950/50 text-rose-500' : 'bg-rose-100 text-rose-600'}`}>Original</span>
                            </div>
                            <div className={`mt-3 flex h-16 items-center justify-center rounded-2xl ${highendScanEnabled ? 'bg-slate-900/60 border border-rose-500/20' : 'bg-white'}`}>
                              <iconify-icon icon="solar:car-linear" width="26" style={{ color: '#ef4444' }}></iconify-icon>
                            </div>
                          </div>
                          <div className={`rounded-2xl border p-3 ${highendScanEnabled ? 'border-emerald-500/30 bg-emerald-950/20' : 'border-emerald-100 bg-emerald-50'}`}>
                            <div className="flex items-center justify-between">
                              <p className={`text-[9px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-emerald-400' : 'text-emerald-500'}`}>After</p>
                              <span className={`text-[8px] px-1.5 py-0.5 rounded ${highendScanEnabled ? 'bg-emerald-950/50 text-emerald-500' : 'bg-emerald-100 text-emerald-600'}`}>Restored</span>
                            </div>
                            <div className={`mt-3 flex h-16 items-center justify-center rounded-2xl ${highendScanEnabled ? 'bg-slate-900/60 border border-emerald-500/20' : 'bg-white'}`}>
                              <iconify-icon icon="solar:car-linear" width="26" style={{ color: '#10b981' }}></iconify-icon>
                            </div>
                          </div>
                        </div>
                        <p className={`mt-4 text-sm font-semibold ${highendScanEnabled ? 'text-white' : 'text-slate-900'}`}>{highendScanEnabled ? 'Augmented Reality Simulation' : 'Before and after visualization'}</p>
                        <p className={`mt-1 text-xs leading-5 ${highendScanEnabled ? 'text-blue-300/70' : 'text-slate-500'}`}>{highendScanEnabled ? 'Factory-finish quality preview with color-matched rendering.' : 'AR shows the projected finish quality before you approve the work.'}</p>
                      </div>
                    </div>
                  </div>
                </section>

                <div className="grid gap-6 xl:grid-cols-[1.08fr,0.92fr]">
                  <section className={`rounded-[30px] border p-6 shadow-[0_20px_60px_rgba(15,23,42,0.05)] ${highendScanEnabled ? 'border-blue-500/30 bg-slate-950/70' : 'border-slate-200 bg-white'}`}>
                    <div className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: highendScanEnabled ? 'rgba(139,92,246,0.2)' : '#f1f5f9' }}>
                      <div>
                        <p className={`text-[10px] font-bold uppercase tracking-[0.08em] ${highendScanEnabled ? 'text-blue-300' : 'text-slate-400'}`}>{highendScanEnabled ? 'Private Image Transfer' : 'AI Inspection (upload)'}</p>
                        <h3 className={`mt-2 text-[28px] font-semibold tracking-[-0.04em] ${highendScanEnabled ? 'text-white' : 'text-slate-950'}`}>{highendScanEnabled ? 'Secure Image Upload' : 'Upload your scan set'}</h3>
                        <p className={`mt-1 text-sm leading-6 ${highendScanEnabled ? 'text-blue-300/70' : 'text-slate-500'}`}>{highendScanEnabled ? 'Encrypted transfer. Your privacy is paramount.' : 'Use clear front, rear, side, and angled shots. Upload up to 6 images for the best AI analysis.'}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {vehicles.length > 0 ? (
                          vehicles.slice(0, 4).map((vehicle) => {
                            const vehicleId = vehicle._id || vehicle.id;
                            const isActive = vehicleId === (selectedScanVehicle?._id || selectedScanVehicle?.id);
                            return (
                              <button
                                key={vehicleId}
                                onClick={() => setScanVehicleId(vehicleId)}
                                className={`rounded-2xl border px-4 py-2 text-left transition-all ${isActive
                                  ? highendScanEnabled
                                    ? 'border-amber-500/50 bg-amber-950/40 text-amber-200'
                                    : 'border-slate-900 bg-slate-900 text-white shadow-lg'
                                  : highendScanEnabled
                                    ? 'border-blue-500/30 bg-blue-950/30 text-blue-300'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'}`}
                              >
                                <p className="text-xs font-semibold">{vehicle.plate || 'Vehicle'}</p>
                                <p className={`text-[11px] ${isActive ? (highendScanEnabled ? 'text-amber-300/80' : 'text-slate-300') : (highendScanEnabled ? 'text-blue-400/60' : 'text-slate-400')}`}>{vehicle.name || vehicle.type || 'Vehicle profile'}</p>
                              </button>
                            );
                          })
                        ) : (
                          <button
                            onClick={() => setAddVehicleOpen(true)}
                            className={`rounded-2xl border border-dashed px-4 py-2 text-sm font-semibold transition-colors ${highendScanEnabled
                              ? 'border-blue-500/40 bg-blue-950/20 text-blue-300 hover:border-blue-400 hover:bg-blue-900/30'
                              : 'border-slate-300 bg-slate-50 text-slate-600 hover:border-slate-400 hover:text-slate-900'}`}
                          >
                            Add vehicle profile
                          </button>
                        )}
                      </div>
                    </div>

                    <div
                      className={`mt-6 block overflow-hidden rounded-[30px] border-2 border-dashed p-5 transition-all sm:p-6 ${scanUploads.length === 0 ? 'cursor-pointer' : ''} ${scanDragActive ? 'border-slate-900 bg-slate-100 shadow-lg' : 'border-slate-200 bg-[linear-gradient(145deg,#ffffff_0%,#f8fafc_100%)] hover:border-slate-300 hover:bg-slate-50'}`}
                      onDragOver={(event) => { event.preventDefault(); setScanDragActive(true); }}
                      onDragEnter={() => setScanDragActive(true)}
                      onDragLeave={() => setScanDragActive(false)}
                      onDrop={handleScanDrop}
                    >
                      <input
                        ref={scanFileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="sr-only"
                        onChange={handleScanUploadChange}
                      />

                      {scanUploads.length === 0 ? (
                        <button
                          type="button"
                          onClick={openScanFilePicker}
                          className={`flex min-h-[320px] w-full flex-col items-center justify-center rounded-[26px] border px-6 text-center shadow-inner transition-transform hover:-translate-y-1 ${highendScanEnabled
                            ? 'border-blue-500/30 bg-gradient-to-b from-slate-900/80 to-slate-950/60'
                            : 'border-slate-100 bg-white'}`}
                        >
                          <div className={`flex h-16 w-16 items-center justify-center rounded-[24px] shadow-lg ${highendScanEnabled
                            ? 'bg-gradient-to-br from-amber-400 to-amber-600 text-white'
                            : 'bg-slate-900 text-white'}`}>
                            <iconify-icon icon="solar:camera-add-linear" width="28"></iconify-icon>
                          </div>
                          <h4 className={`mt-5 text-xl font-semibold tracking-[-0.03em] ${highendScanEnabled ? 'text-white' : 'text-slate-950'}`}>{highendScanEnabled ? 'Securely transfer your images' : 'Drop your vehicle photos here'}</h4>
                          <p className={`mt-2 max-w-md text-sm leading-6 ${highendScanEnabled ? 'text-blue-300/70' : 'text-slate-500'}`}>
                            {highendScanEnabled
                              ? 'Private, encrypted transfer. Your images are processed with strict confidentiality.'
                              : 'AI detects defects, identifies problem areas, and prepares your 3D and AR preview from the uploaded scan set.'}
                          </p>
                          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                            {highendScanEnabled ? (
                              <>
                                <span className="rounded-full border border-blue-500/30 bg-blue-950/30 px-3 py-1 text-[11px] font-semibold text-blue-300">Front</span>
                                <span className="rounded-full border border-blue-500/30 bg-blue-950/30 px-3 py-1 text-[11px] font-semibold text-blue-300">Rear</span>
                                <span className="rounded-full border border-blue-500/30 bg-blue-950/30 px-3 py-1 text-[11px] font-semibold text-blue-300">Sides</span>
                                <span className="rounded-full border border-blue-500/30 bg-blue-950/30 px-3 py-1 text-[11px] font-semibold text-blue-300">Detail</span>
                              </>
                            ) : (
                              <>
                                {['Front angle', 'Rear angle', 'Left side', 'Right side', 'Close-up damage'].map((item) => (
                                  <span key={item} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-500">
                                    {item}
                                  </span>
                                ))}
                              </>
                            )}
                          </div>
                          <span className={`mt-6 inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold uppercase tracking-[0.08em] ${highendScanEnabled
                            ? 'bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950'
                            : 'bg-slate-950 text-white'}`}>
                            <iconify-icon icon="solar:scanner-linear" width="16"></iconify-icon>
                            {highendScanEnabled ? 'Begin Private Scan' : 'Start scan'}
                          </span>
                        </button>
                      ) : (
                        <div className="space-y-5">
                          <div className="grid gap-3 sm:grid-cols-3">
                            {scanUploads.map((upload, index) => (
                              <div
                                key={upload.id}
                                className={`${index === 0 ? 'sm:col-span-2 sm:row-span-2 min-h-[280px]' : 'min-h-[132px]'} group relative overflow-hidden rounded-[24px] border border-slate-200 bg-slate-100`}
                                style={{ animation: `floatCard ${3.2 + (index * 0.45)}s ease-in-out infinite` }}
                              >
                                <img src={upload.preview} alt={upload.name} className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
                                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-950/10 to-transparent" />

                                {/* Scanning overlay animation */}
                                {scanAnalyzing && (
                                  <div className="absolute inset-0 z-10">
                                    <div className="absolute inset-0 bg-slate-950/30 backdrop-blur-[1px]" />
                                    <div className="absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-cyan-400 to-transparent"
                                      style={{ animation: 'scanLine 2s ease-in-out infinite', top: '0%' }} />
                                    <div className="absolute left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-blue-300 to-transparent opacity-80"
                                      style={{ animation: 'scanLine 2.7s ease-in-out infinite', top: '0%' }} />
                                    <div className="absolute inset-0 flex items-center justify-center">
                                      <div className="flex items-center gap-2 rounded-full bg-white/90 px-4 py-2 backdrop-blur shadow-lg">
                                        <iconify-icon icon="line-md:loading-twotone-loop" width="16" style={{ color: '#0f172a' }}></iconify-icon>
                                        <span className="text-xs font-bold text-slate-900">Analyzing...</span>
                                      </div>
                                    </div>
                                  </div>
                                )}
                                {scanComplete && (
                                  <div className="absolute inset-0 z-10 flex items-center justify-center">
                                    <div className="flex items-center gap-2 rounded-full bg-emerald-500/90 px-4 py-2 backdrop-blur shadow-lg" style={{ animation: 'fadeInScale 0.4s ease-out' }}>
                                      <iconify-icon icon="solar:check-circle-bold" width="16" style={{ color: '#fff' }}></iconify-icon>
                                      <span className="text-xs font-bold text-white">Analyzed</span>
                                    </div>
                                  </div>
                                )}

                                <div className="absolute left-4 right-4 top-4 flex items-start justify-between gap-3">
                                  <span className="rounded-full bg-white/85 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-slate-700 backdrop-blur">
                                    {index === 0 ? 'Primary angle' : `Panel ${index + 1}`}
                                  </span>
                                  <span className="rounded-full bg-slate-950/70 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-white backdrop-blur">
                                    {formatFileSize(upload.size)}
                                  </span>
                                </div>
                                <div className="absolute bottom-4 left-4 right-4">
                                  <p className="truncate text-sm font-semibold text-white">{upload.name}</p>
                                  <p className="text-xs text-white/75">{scanComplete ? '✓ Defects mapped' : scanAnalyzing ? 'Scanning...' : 'Queued for AI analysis'}</p>
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="space-y-3">
                            {/* Progress bar */}
                            {(scanAnalyzing || scanComplete) && (
                              <div className="overflow-hidden rounded-full bg-slate-200 h-2">
                                <div className="h-full rounded-full transition-all duration-300 ease-out"
                                  style={{
                                    width: `${scanProgress}%`,
                                    background: scanComplete ? 'linear-gradient(90deg, #10b981, #34d399)' : 'linear-gradient(90deg, #0f172a, #0ea5e9)',
                                  }} />
                              </div>
                            )}

                            <div className="flex flex-col gap-4 rounded-[26px] border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                                <span className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-2 font-semibold text-slate-900 shadow-sm">
                                  <iconify-icon icon="solar:folder-with-files-linear" width="16"></iconify-icon>
                                  {scanUploads.length} image{scanUploads.length > 1 ? 's' : ''} uploaded
                                </span>
                                <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-600">
                                  Total size {formatFileSize(scanUploadTotalSize)}
                                </span>
                                {scanAnalyzing && (
                                  <span className="inline-flex items-center gap-2 rounded-full bg-cyan-50 border border-cyan-200 px-3 py-2 font-bold text-cyan-700 text-xs">
                                    <iconify-icon icon="line-md:loading-twotone-loop" width="14"></iconify-icon>
                                    Analyzing {scanProgress}%
                                  </span>
                                )}
                                {scanComplete && (
                                  <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-2 font-bold text-emerald-700 text-xs">
                                    <iconify-icon icon="solar:check-circle-bold" width="14"></iconify-icon>
                                    Analysis complete
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {!scanAnalyzing && !scanComplete && (
                                  <button
                                    onClick={startScanAnalysis}
                                    className="inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-bold text-white shadow-lg transition-all hover:-translate-y-0.5 hover:shadow-xl"
                                    style={{ background: highendScanEnabled ? 'linear-gradient(135deg, #1d4ed8, #1d4ed8)' : 'linear-gradient(135deg, #0ea5e9, #2563eb)' }}
                                  >
                                    <iconify-icon icon="solar:scanner-linear" width="16"></iconify-icon>
                                    {highendScanEnabled ? 'Run High-End AI Analysis' : 'Run AI Analysis'}
                                  </button>
                                )}
                                {scanComplete && (
                                  <button
                                    onClick={startScanAnalysis}
                                    className="rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900"
                                  >
                                    Re-analyze
                                  </button>
                                )}
                                <button
                                  onClick={openScanFilePicker}
                                  disabled={scanAnalyzing}
                                  className={`rounded-2xl px-4 py-2.5 text-sm font-semibold transition-all ${scanAnalyzing ? 'bg-slate-200 text-slate-400 cursor-not-allowed' : 'bg-slate-950 text-white hover:-translate-y-0.5 hover:bg-slate-800'}`}
                                >
                                  Replace Uploads
                                </button>
                                <button
                                  onClick={clearScanUploads}
                                  disabled={scanAnalyzing}
                                  className={`rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold transition-colors ${scanAnalyzing ? 'text-slate-300 cursor-not-allowed' : 'text-slate-600 hover:text-slate-900'}`}
                                >
                                  Clear
                                </button>
                              </div>
                            </div>
                            {scanError && (
                              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
                                {scanError}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </section>

                  <section className="rounded-[30px] border border-slate-200 bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.05)]">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">System Automatically</p>
                        <h3 className="mt-2 text-[26px] font-semibold tracking-[-0.04em] text-slate-950">AI analysis pipeline</h3>
                      </div>
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-right">
                        <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-emerald-500">Status</p>
                        <p className="text-sm font-semibold text-emerald-700">
                          {scanAnalyzing
                            ? 'Analyzing in progress'
                            : scanComplete
                              ? 'Analysis complete'
                              : scanUploads.length > 0
                                ? 'Ready to analyze'
                                : 'Waiting for upload'}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 space-y-3">
                      {SCAN_FLOW_STEPS.map((step, index) => {
                        const isComplete = scanActiveStep > index;
                        const isActive = scanActiveStep === index;

                        return (
                          <div
                            key={step.title}
                            className={`rounded-[24px] border p-4 transition-all duration-500 ${isComplete ? 'border-emerald-200 bg-emerald-50/80' : isActive ? 'border-slate-900 bg-slate-950 text-white shadow-xl' : 'border-slate-200 bg-slate-50/70 text-slate-700'}`}
                            style={{ animation: isActive ? 'activePulse 1.2s ease-in-out infinite' : 'none' }}
                          >
                            <div className="flex items-start gap-4">
                              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-all duration-500 ${isComplete ? 'bg-emerald-600 text-white' : isActive ? 'bg-white text-slate-950' : 'bg-white text-slate-500'}`}>
                                {isComplete ? (
                                  <iconify-icon icon="solar:check-circle-bold" width="20"></iconify-icon>
                                ) : isActive && scanAnalyzing ? (
                                  <iconify-icon icon="line-md:loading-twotone-loop" width="20"></iconify-icon>
                                ) : (
                                  <iconify-icon icon={step.icon} width="20"></iconify-icon>
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-3">
                                  <p className={`text-sm font-semibold ${isActive ? 'text-white' : isComplete ? 'text-emerald-900' : 'text-slate-900'}`}>{step.title}</p>
                                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] ${isActive ? 'bg-white/15 text-white' : isComplete ? 'bg-emerald-100 text-emerald-700' : 'bg-white text-slate-400'}`}>
                                    {isComplete ? 'Done' : isActive ? (scanAnalyzing ? 'Running' : step.tag) : step.tag}
                                  </span>
                                </div>
                                <p className={`mt-1 text-xs leading-5 ${isActive ? 'text-white/75' : isComplete ? 'text-emerald-800/80' : 'text-slate-500'}`}>{step.desc}</p>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {scanError && (
                      <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
                        {scanError}
                      </div>
                    )}
                  </section>
                </div>

                <div className="grid gap-6 xl:grid-cols-[0.9fr,0.9fr,0.85fr]">
                  <section className="rounded-[30px] border border-slate-200 bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.05)]">
                    <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">AI Based Damage Detection</p>
                    <h3 className="mt-2 text-[24px] font-semibold tracking-[-0.04em] text-slate-950">Detected problem areas</h3>
                    <p className="mt-2 text-sm leading-6 text-slate-500">The system automatically identifies affected panels and suggests the recommended repair areas.</p>

                    <div className="relative mt-6 h-48 overflow-hidden rounded-[28px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff_0%,#f8fafc_100%)]">
                      <div className="absolute left-1/2 top-1/2 h-28 w-56 -translate-x-1/2 -translate-y-1/2 rounded-[42px] border border-slate-300 bg-white shadow-inner" />
                      <div className="absolute left-1/2 top-1/2 h-20 w-40 -translate-x-1/2 -translate-y-1/2 rounded-[34px] border border-slate-200" />
                      <div className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950 text-white shadow-lg">
                        <iconify-icon icon="solar:car-linear" width="22"></iconify-icon>
                      </div>
                      {[
                        { top: '32%', left: '24%', color: '#ef4444' },
                        { top: '46%', left: '70%', color: '#f59e0b' },
                        { top: '58%', left: '44%', color: '#0ea5e9' },
                      ].map((point, index) => (
                        <div key={index} className="absolute" style={{ top: point.top, left: point.left }}>
                          <span className="absolute -inset-2 rounded-full opacity-20" style={{ background: point.color }} />
                          <span className="relative block h-3.5 w-3.5 rounded-full border-2 border-white shadow-lg" style={{ background: point.color }} />
                        </div>
                      ))}
                    </div>

                    <div className="mt-5 space-y-3">
                      {SCAN_DAMAGE_ZONES.map((zone) => (
                        <div key={zone.title} className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                          <span className="mt-1 h-2.5 w-2.5 rounded-full" style={{ background: zone.tone }} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-sm font-semibold text-slate-900">{zone.title}</p>
                              <span className="rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-[0.08em]" style={{ background: zone.bg, color: zone.tone }}>
                                Recommended
                              </span>
                            </div>
                            <p className="mt-1 text-xs leading-5 text-slate-500">{zone.note}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="rounded-[30px] border border-slate-200 bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.05)]">
                    <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">AR Shows Repair Simulation</p>
                    <h3 className="mt-2 text-[24px] font-semibold tracking-[-0.04em] text-slate-950">Before and after visualization</h3>
                    <p className="mt-2 text-sm leading-6 text-slate-500">Review the projected finish quality after repainting, blending, and final correction.</p>

                    <div className="mt-6 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-[26px] border border-rose-100 bg-rose-50 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-rose-500">Before</p>
                          <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-rose-500">Damage visible</span>
                        </div>
                        <div className="mt-4 flex h-32 items-center justify-center rounded-[22px] border border-white/80 bg-white shadow-sm">
                          <iconify-icon icon="solar:car-linear" width="48" style={{ color: '#ef4444' }}></iconify-icon>
                        </div>
                        <div className="mt-4 flex flex-wrap gap-2">
                          {['Scratch', 'Dent', 'Paint chip'].map((tag) => (
                            <span key={tag} className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-rose-500 shadow-sm">{tag}</span>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-[26px] border border-emerald-100 bg-emerald-50 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-emerald-500">After</p>
                          <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-emerald-500">Repair simulation</span>
                        </div>
                        <div className="mt-4 flex h-32 items-center justify-center rounded-[22px] border border-white/80 bg-white shadow-sm">
                          <iconify-icon icon="solar:car-linear" width="48" style={{ color: '#10b981' }}></iconify-icon>
                        </div>
                        <div className="mt-4 flex flex-wrap gap-2">
                          {['Surface restored', 'Color blend', 'Gloss finish'].map((tag) => (
                            <span key={tag} className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-emerald-600 shadow-sm">{tag}</span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="mt-5 rounded-[26px] border border-slate-200 bg-slate-50 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">3D vehicle model generation</p>
                          <p className="mt-1 text-xs text-slate-500">Anchors every repair recommendation to a precise panel location.</p>
                        </div>
                        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-900 text-white">
                          <iconify-icon icon="solar:scanner-linear" width="20"></iconify-icon>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="rounded-[30px] border border-slate-200 bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.05)]">
                    <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">System Calculates Price</p>
                    <h3 className="mt-2 text-[24px] font-semibold tracking-[-0.04em] text-slate-950">Estimate and confirm</h3>
                    <p className="mt-2 text-sm leading-6 text-slate-500">A guided estimate is prepared from the detected damage severity and recommended service mix.</p>

                    <div className="mt-5 rounded-[28px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff_0%,#f8fafc_100%)] p-5">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-slate-400">Estimated range</p>
                          <p className="mt-2 text-[30px] font-semibold tracking-[-0.05em] text-slate-950">
                            {formatPeso(scanPricing.low)} - {formatPeso(scanPricing.high)}
                          </p>
                        </div>
                        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-right">
                          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-amber-600">Recommended</p>
                          <p className="text-sm font-semibold text-amber-700">{formatPeso(scanEstimateTotal)}</p>
                        </div>
                      </div>

                      <div className="mt-5 space-y-3">
                        {scanEstimateItems.map((item) => (
                          <div key={item.label} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
                            <div>
                              <p className="text-sm font-semibold text-slate-900">{item.label}</p>
                              <p className="text-xs text-slate-500">Aligned to the uploaded damage map and panel severity</p>
                            </div>
                            <p className="text-sm font-semibold text-slate-900">{item.included ? 'Included' : formatPeso(item.amount)}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="mt-5 rounded-[28px] border border-slate-200 bg-slate-950 p-5 text-white shadow-xl">
                      <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-slate-400">Customer Confirms</p>
                      <h4 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Ready to move forward?</h4>
                      <p className="mt-2 text-sm leading-6 text-slate-300">
                        Confirm the AI recommendation to continue to booking with the selected vehicle and estimated cost context.
                      </p>

                      <div className="mt-5 flex flex-col gap-3">
                        <button
                          onClick={() => openBookingModal(selectedScanVehicle || undefined)}
                          disabled={!scanComplete}
                          className={`rounded-2xl px-4 py-3 text-sm font-semibold transition-all ${!scanComplete ? 'cursor-not-allowed bg-white/10 text-slate-500' : 'bg-white text-slate-950 shadow-lg hover:-translate-y-0.5'}`}
                        >
                          {scanComplete ? '✓ Confirm and Book Service' : scanAnalyzing ? 'Analysis in progress...' : 'Complete AI analysis to proceed'}
                        </button>
                        <button
                          onClick={() => setAddVehicleOpen(true)}
                          className="rounded-2xl border border-white/15 px-4 py-3 text-sm font-semibold text-white/85 transition-colors hover:border-white/30 hover:text-white"
                        >
                          Update vehicle profile
                        </button>
                      </div>

                      <p className="mt-4 text-xs text-slate-400">
                        {scanUploads.length > 0
                          ? `Estimate prepared for ${selectedScanVehicle?.name || 'your selected vehicle'}.`
                          : 'Upload at least one vehicle image to unlock the AI estimate flow.'}
                      </p>
                    </div>
                  </section>
                </div>
              </div>
	            ) : activeSection === 'documents' ? (
              documentsSectionLoading ? (
                <CustomerDocumentsSkeleton />
              ) : (
		              (() => {
	                const signedCount = documents.filter((doc) => String(doc.status || '').toLowerCase().includes('signed')).length;
	                const pendingCount = documents.length - signedCount;
	                const summaryCopy = documents.length === 0
	                  ? 'No documents yet'
	                  : pendingCount === 0
	                    ? `${documents.length} document${documents.length !== 1 ? 's' : ''} · All signed`
	                    : `${signedCount} signed · ${pendingCount} pending`;
	                return (
	                  <div className="customer-content-fade-in customer-documents-section flex min-h-[calc(100dvh-8rem)] flex-col gap-4 pb-6">
	                    <div className="flex flex-wrap items-start justify-between gap-3">
	                      <div className="min-w-0">
	                        <h2 className="text-[26px] font-bold tracking-tight text-slate-900 sm:text-[28px]">Documents</h2>
	                        <p className="mt-0.5 text-sm text-slate-500">Download service records, intake forms, and generated reports.</p>
	                      </div>
	                      <div className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">
	                        <iconify-icon icon="solar:check-circle-bold" width="17"></iconify-icon>
	                        {summaryCopy}
	                      </div>
	                    </div>

	                    <div className="grid grid-cols-3 gap-3">
	                      {[
	                        { label: 'Total', value: documents.length, icon: 'solar:folder-with-files-bold', tone: 'border-slate-200 bg-white text-slate-700' },
	                        { label: 'Signed', value: signedCount, icon: 'solar:check-circle-bold', tone: 'border-emerald-100 bg-emerald-50/80 text-emerald-700' },
	                        { label: 'Pending', value: pendingCount, icon: 'solar:clock-circle-bold', tone: 'border-blue-100 bg-blue-50/80 text-blue-700' },
	                      ].map((stat) => (
	                        <div key={stat.label} className={`flex items-center gap-3 rounded-xl border px-3 py-3 shadow-sm ${stat.tone}`}>
	                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/80 ring-1 ring-black/5">
	                            <iconify-icon icon={stat.icon} width="18"></iconify-icon>
	                          </span>
	                          <div className="min-w-0">
	                            <p className="text-[10px] font-bold uppercase tracking-[0.08em] opacity-80">{stat.label}</p>
	                            <p className="text-xl font-bold tabular-nums leading-none">{stat.value}</p>
	                          </div>
	                        </div>
	                      ))}
	                    </div>

	                    <div className="flex flex-wrap items-center justify-between gap-3">
	                      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
	                        {[
	                          { label: 'All', active: true },
	                          { label: 'Signed', active: false },
	                          { label: 'Pending', active: false },
	                        ].map((tab) => (
	                          <button
	                            key={tab.label}
	                            type="button"
	                            disabled={!tab.active}
	                            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
	                              tab.active
	                                ? 'bg-blue-600 text-white shadow-sm'
	                                : 'cursor-not-allowed text-slate-500 hover:bg-slate-50'
	                            }`}
	                          >
	                            {tab.label}
	                          </button>
	                        ))}
	                      </div>
	                      <p className="text-xs text-slate-500">New files appear after each completed service.</p>
	                    </div>

	                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
	                      {documents.length === 0 ? (
	                        <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
	                          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-50 ring-1 ring-slate-100">
	                            <iconify-icon icon="solar:document-text-linear" width="28" className="text-slate-300"></iconify-icon>
	                          </div>
	                          <p className="text-base font-semibold text-slate-900">No documents available yet</p>
	                          <p className="mt-1 max-w-sm text-sm text-slate-500">Book a service or run a scan to generate your first document.</p>
	                          <button
	                            type="button"
	                            onClick={() => void openBookingModal()}
	                            className={`${CUSTOMER_PRIMARY_BUTTON} mt-5`}
	                          >
	                            Book Service
	                          </button>
	                        </div>
	                      ) : (
	                        <>
	                          <div className="hidden border-b border-slate-100 bg-slate-50/80 px-4 py-2.5 text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 lg:grid lg:grid-cols-[minmax(0,1fr)_140px_120px_100px] lg:gap-4">
	                            <span>Document</span>
	                            <span>Vehicle</span>
	                            <span>Date</span>
	                            <span className="text-right">Action</span>
	                          </div>
	                          <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
	                            {documents.map((doc) => {
	                              const status = String(doc.status || '').toLowerCase();
	                              const isSigned = status.includes('signed');
	                              const isPending = status.includes('pending');
	                              const tone = isSigned
	                                ? { border: CUSTOMER_UI.success, icon: 'bg-emerald-50 text-emerald-600 ring-emerald-100', pill: 'bg-emerald-50 text-emerald-700 border-emerald-100' }
	                                : isPending
	                                  ? { border: CUSTOMER_UI.primary, icon: 'bg-blue-50 text-blue-600 ring-blue-100', pill: 'bg-blue-50 text-blue-700 border-blue-100' }
	                                  : { border: '#94A3B8', icon: 'bg-slate-50 text-slate-500 ring-slate-100', pill: 'bg-slate-50 text-slate-600 border-slate-200' };
	                              return (
	                                <div
	                                  key={doc.id}
	                                  className="group grid gap-3 border-l-4 px-4 py-3 transition-colors hover:bg-slate-50 lg:grid-cols-[minmax(0,1fr)_140px_120px_100px] lg:items-center lg:gap-4 lg:py-2.5"
	                                  style={{ borderLeftColor: tone.border }}
	                                >
	                                  <div className="flex min-w-0 items-center gap-3">
	                                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${tone.icon}`}>
	                                      <iconify-icon icon={doc.icon || 'solar:file-text-bold'} width="18"></iconify-icon>
	                                    </div>
	                                    <div className="min-w-0">
	                                      <div className="flex flex-wrap items-center gap-2">
	                                        <p className="truncate text-sm font-semibold text-slate-900 sm:text-[15px]">{doc.title}</p>
	                                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] ${tone.pill}`}>
	                                          {doc.status || 'Draft'}
	                                        </span>
	                                      </div>
	                                      <p className="mt-0.5 truncate text-xs text-slate-500 lg:hidden">{doc.desc}</p>
	                                      <p className="mt-0.5 text-xs text-slate-400 lg:hidden">{doc.date}</p>
	                                    </div>
	                                  </div>
	                                  <p className="hidden truncate text-xs text-slate-600 lg:block lg:text-sm">{doc.desc}</p>
	                                  <p className="hidden text-xs text-slate-500 lg:block lg:text-sm">{doc.date}</p>
	                                  <div className="flex lg:justify-end">
	                                    <button
	                                      type="button"
	                                      onClick={() => downloadDocument(doc)}
	                                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 lg:w-auto"
	                                    >
	                                      <iconify-icon icon="solar:download-linear" width="14"></iconify-icon>
	                                      Download
	                                    </button>
	                                  </div>
	                                </div>
	                              );
	                            })}
	                          </div>
	                        </>
	                      )}
	                      <div className="flex shrink-0 items-center gap-2.5 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-500">
	                        <iconify-icon icon="solar:folder-with-files-linear" width="16" className="shrink-0 text-blue-600"></iconify-icon>
	                        <span>More documents will appear here as you complete services.</span>
	                      </div>
	                    </div>
	                  </div>
	                );
		              })()
              )
            ) : activeSection === 'payments' ? (
              <div className="customer-content-fade-in">
                <CustomerPaymentHistorySection />
              </div>
            ) : activeSection === 'rewards' ? (
              rewardsSectionLoading ? (
                <CustomerRewardsSkeleton />
              ) : (
		              <div className="customer-content-fade-in space-y-6 pb-10">
	                <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
	                  <div className="relative p-6 sm:p-7">
	                    <div className="absolute right-0 top-0 h-32 w-32 rounded-full bg-amber-100/70 blur-3xl" aria-hidden />
	                    <p className={CUSTOMER_SECTION_LABEL}>Loyalty</p>
	                    <div className="relative mt-2 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
	                      <div>
	                        <h2 className="text-[28px] font-bold tracking-tight text-slate-900">Rewards Center</h2>
	                        <p className="mt-1 text-sm leading-relaxed text-slate-500">Earn points from completed services and redeem premium perks.</p>
	                      </div>
	                      <div className="flex flex-wrap items-center gap-3">
	                        <span className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-700">
	                          <iconify-icon icon="solar:star-bold" width="16"></iconify-icon>
	                          {formattedLoyaltyPoints} points
	                        </span>
	                        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-700">
	                          Tier: {rewardTier}
	                        </span>
	                      </div>
	                    </div>
	                    <div className="relative mt-6 rounded-xl border border-amber-100 bg-amber-50/70 p-4">
	                      <div className="mb-3 flex items-center justify-between gap-4">
	                        <div>
	                          <p className="text-sm font-semibold text-slate-900">Silver at {rewardBannerNextTier.min} points</p>
	                          <p className="text-xs text-slate-500">
	                            {rewardBannerPointsRemaining > 0
	                              ? `${rewardBannerPointsRemaining} points until ${rewardBannerNextTier.name}`
	                              : `${rewardBannerNextTier.name} milestone reached`}
	                          </p>
	                        </div>
	                        <p className="text-2xl font-bold tabular-nums text-amber-600">{formattedLoyaltyPoints}</p>
	                      </div>
	                      <div className="h-3 overflow-hidden rounded-full bg-white ring-1 ring-amber-100">
	                        <div
	                          className="h-full rounded-full bg-amber-500 transition-all"
	                          style={{ width: `${rewardBannerProgressPct}%` }}
	                        />
	                      </div>
	                    </div>
	                  </div>
	                </section>

	                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
	                  <p className={CUSTOMER_SECTION_LABEL}>How to earn points</p>
	                  <div className="mt-4 grid gap-3 md:grid-cols-3">
	                    {rewardEarnCards.map((card) => (
	                      <div key={card.title} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:bg-slate-50">
	                        <div className={`mb-3 flex h-10 w-10 items-center justify-center rounded-xl ring-1 ring-inset ${card.tone}`}>
	                          <iconify-icon icon={card.icon} width="19"></iconify-icon>
	                        </div>
	                        <h3 className="text-[18px] font-semibold text-slate-900">{card.title}</h3>
	                        <p className="mt-1 text-sm font-semibold text-amber-600">{card.value}</p>
	                      </div>
	                    ))}
	                  </div>
	                </section>

	                <div className="grid gap-4 md:grid-cols-3">
	                  {rewardCatalog.map((reward) => {
	                    const canRedeem = customerStats.loyaltyPoints >= reward.points;
	                    const accent = rewardCardAccents[reward.id] || rewardCardAccents['rw-1'];
	                    return (
	                      <div
	                        key={reward.id}
	                        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-colors hover:bg-slate-50"
	                        style={{ borderTop: `4px solid ${accent.border}` }}
	                      >
	                        <div className="mb-4 flex items-center justify-between gap-3">
	                          <span className="rounded-full bg-slate-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
	                            {reward.points} pts
	                          </span>
	                          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500">
	                            <iconify-icon icon={accent.icon} width="13" style={{ color: accent.border }}></iconify-icon>
	                            {accent.label}
	                          </span>
	                        </div>
	                        <h3 className="text-[18px] font-semibold text-slate-900">{reward.title}</h3>
	                        <p className="mt-1 text-sm leading-relaxed text-slate-500">{reward.desc}</p>
	                        <button
	                          onClick={() => redeemReward(reward)}
	                          disabled={!canRedeem}
	                          className={`mt-5 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors ${
	                            canRedeem
	                              ? 'bg-blue-600 text-white hover:bg-blue-700'
	                              : 'cursor-not-allowed border border-slate-200 bg-white text-slate-500'
	                          }`}
	                        >
	                          {!canRedeem && <iconify-icon icon="solar:lock-keyhole-linear" width="15"></iconify-icon>}
	                          {canRedeem ? `Redeem (${reward.code})` : 'Not enough points'}
	                        </button>
	                      </div>
	                    );
	                  })}
	                </div>
	                {rewardRedeemMessage && (
	                  <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-700">
	                    {rewardRedeemMessage}
	                  </div>
	                )}
		              </div>
              )
            ) : activeSection === 'tracker' ? (
              /* ═══ Live Tracker ═══ */
              (() => {
                const activeBooking = trackerCardBooking;
                const trackingCompleted = bookingTrackingIsCompleted(activeBooking);
                const TRACKER_STEPS = CUSTOMER_LIVE_TRACKER_HORIZONTAL_STEPS;
                // Match premium dashboard tracker: QC `serviceTrackingStage` drives substeps; status is fallback.
                // Same canonical resolver as the home tracker card — one stage drives the
                // highlighted step everywhere, so the two surfaces can never disagree.
                const currentStep = activeBooking
                  ? resolveCustomerTrackerStage(activeBooking as any).stageIndex
                  : -1;

                return (
                  <div className="customer-content-fade-in min-w-0 w-full flex-1 space-y-6 pb-12">
                    <div>
                      <h2 className="text-xl font-semibold text-slate-900 mb-1">Live Tracker</h2>
                      <p className="text-sm text-slate-500">Track your vehicle service in real time.</p>
                    </div>

                    {!activeBooking && completedTrackerBooking ? (
                      <CustomerServiceCompleteCard
                        booking={completedTrackerBooking}
                        completedAtLabel={formatTrackingCompletedAt(completedTrackerBooking.customerTrackingCompletedAt)}
                        onViewReceipt={() => void openCustomerOrderReceiptPdf(bookingRowId(completedTrackerBooking))}
                        onPaymentHistory={() => nav('payments')}
                        onServiceHistory={() => nav('documents')}
                      />
                    ) : !activeBooking ? (
                      <div className="w-full bg-white rounded-xl border border-slate-200 shadow-sm p-10 text-center">
                        <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                          <iconify-icon icon="solar:routing-2-linear" width="28" style={{ color: '#94a3b8' }}></iconify-icon>
                        </div>
                        <h3 className="text-lg font-semibold text-slate-900 mb-1">No Active Service</h3>
                        <p className="text-sm text-slate-500 mb-4">You don't have a vehicle currently being serviced. Book a service to start tracking.</p>
                        <button onClick={() => void openBookingModal()} className="px-5 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-colors">
                          Book a Service
                        </button>
                      </div>
                    ) : (
                      <>
                        {/* Status Banner */}
                        <div className="w-full min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                            {trackingCompleted ? (
                              <>
                                <div className="flex items-center gap-3">
                                  <iconify-icon icon="solar:check-circle-bold" width="20" style={{ color: '#059669' }}></iconify-icon>
                                  <div>
                                    <p className="text-sm font-semibold text-slate-900">
                                      Service {normTrackerStr(activeBooking.status) === 'released' ? 'Released' : 'Completed'}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      Completed {formatTrackingCompletedAt(activeBooking.customerTrackingCompletedAt)} · Live tracking ended
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void openCustomerOrderReceiptPdf(bookingRowId(activeBooking))}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  <iconify-icon icon="solar:bill-list-linear" width="14"></iconify-icon>
                                  View receipt
                                </button>
                              </>
                            ) : (
                              <>
                                <div className="flex items-center gap-3">
                                  <div className="relative">
                                    <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                                    <div className="absolute inset-0 w-3 h-3 rounded-full bg-emerald-400 animate-ping"></div>
                                  </div>
                                  <div>
                                    <p className="text-sm font-semibold text-slate-900">Service In Progress</p>
                                    <p className="text-xs text-slate-500">Live updates enabled</p>
                                  </div>
                                </div>
                                <span className="text-xs font-medium text-emerald-700 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-100">LIVE</span>
                              </>
                            )}
                          </div>

                          {/* Vehicle Info */}
                          <div className="px-6 py-4 flex items-center justify-between border-b border-slate-50">
                            <div>
                              <p className="text-xs text-slate-400 uppercase tracking-wider font-bold mb-1">Vehicle</p>
                              <p className="text-sm font-semibold text-slate-900">{[activeBooking.vehicleYear, activeBooking.vehicleMake, activeBooking.vehicleModel].filter(Boolean).join(' ') || activeBooking.vehicleInfo || '—'}</p>
                              <p className="text-xs text-slate-500">{activeBooking.vehicleColor || ''} {activeBooking.vehiclePlate ? `• ${activeBooking.vehiclePlate}` : ''}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-xs text-slate-400 uppercase tracking-wider font-bold mb-1">Service</p>
                              <p className="text-sm font-semibold text-slate-900">{activeBooking.serviceName || '—'}</p>
                            </div>
                          </div>

                          {/* Progress Steps — horizontal stepper */}
                          <div ref={trackerDetailPanelRef} className="px-4 py-5 sm:px-6">
                            <CustomerLiveTrackerHorizontalStepper currentStep={currentStep} />
                          </div>
                        </div>

                        {/* Detailer Info */}
                        {activeBooking.assignedDetailer && typeof activeBooking.assignedDetailer === 'object' && (
                          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                            <p className="text-xs text-slate-400 uppercase tracking-wider font-bold mb-3">Assigned Specialist</p>
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-full bg-blue-50 flex items-center justify-center text-blue-600 font-bold text-sm">
                                {((activeBooking.assignedDetailer as any).name || 'S').charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <p className="text-sm font-semibold text-slate-900">{(activeBooking.assignedDetailer as any).name || 'Specialist'}</p>
                                <p className="text-xs text-slate-500 capitalize">{(activeBooking.assignedDetailer as any).role || 'Detailer'}</p>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Notes */}
                        {activeBooking.notes && (
                          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
                            <p className="text-xs text-slate-400 uppercase tracking-wider font-bold mb-2">Staff Notes</p>
                            <p className="text-sm text-slate-700 leading-relaxed">{activeBooking.notes}</p>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })()
            ) : activeSection === 'settings' ? (
              <div className="customer-content-fade-in mx-auto w-full max-w-6xl space-y-6 pb-12">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                  <div className="min-w-0">
                    <p className={CUSTOMER_SECTION_LABEL}>Customer Profile</p>
                    <h2 className="mt-2 text-[28px] font-bold text-slate-950">Account Settings</h2>
                    <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">
                      Keep your contact details, sign-in security, notifications, and regional preferences current.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      {settingsAccountStatus}
                    </span>
                    <span className="inline-flex items-center gap-2 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700">
                      <iconify-icon icon="solar:global-linear" width="15"></iconify-icon>
                      {regionalPrefs.timezone}
                    </span>
                  </div>
                </div>

                <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
                  <div className="min-w-0 space-y-6">
                    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                      <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 ring-1 ring-blue-100">
                            <iconify-icon icon="solar:user-circle-linear" width="20"></iconify-icon>
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-semibold text-slate-950">Profile Information</h3>
                            <p className="text-xs text-slate-500">Name, photo, and reachable contact number.</p>
                          </div>
                        </div>
                        {profileSaved && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
                            <iconify-icon icon="solar:check-circle-linear" width="15"></iconify-icon>
                            Saved
                          </span>
                        )}
                      </div>

                      <form onSubmit={handleProfileSave} className="p-5 sm:p-6" noValidate>
                        <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
                          <div className="space-y-4">
                            <input
                              id="avatar-upload-input"
                              type="file"
                              accept="image/jpeg,image/png,image/heic,image/heif"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  if (!user) {
                                    setProfileErrors((current) => ({ ...current, form: 'Your session expired. Please sign in again.' }));
                                    e.target.value = '';
                                    return;
                                  }
                                  if (!file.type.startsWith('image/')) {
                                    setProfileErrors((current) => ({ ...current, form: 'Choose a valid image.' }));
                                    e.target.value = '';
                                    return;
                                  }
                                  setProfilePhotoPreparing(true);
                                  setProfileErrors((current) => ({ ...current, form: '' }));
                                  let uploadFile: File;
                                  try {
                                    uploadFile = await compressProfilePhoto(file);
                                  } catch {
                                    setProfileErrors((current) => ({ ...current, form: 'Could not prepare this image. Please choose another photo.' }));
                                    setProfilePhotoPreparing(false);
                                    e.target.value = '';
                                    return;
                                  }
                                  if (!['image/jpeg', 'image/png'].includes(uploadFile.type) || uploadFile.size > 2 * 1024 * 1024) {
                                    setProfileErrors((current) => ({ ...current, form: 'This photo could not be optimized. Please choose a JPG or PNG image.' }));
                                    setProfilePhotoPreparing(false);
                                    e.target.value = '';
                                    return;
                                  }
                                  try {
                                    const preview = await new Promise<string>((resolve, reject) => {
                                      const reader = new FileReader();
                                      reader.onload = () => typeof reader.result === 'string'
                                        ? resolve(reader.result)
                                        : reject(new Error('image-preview-failed'));
                                      reader.onerror = () => reject(new Error('image-preview-failed'));
                                      reader.readAsDataURL(uploadFile);
                                    });
                                    setProfile((current) => ({
                                      ...current,
                                      avatarPreview: preview,
                                      avatarFile: uploadFile,
                                      avatarRemoved: false,
                                    }));

                                    const result = await updateUser(user, { profilePhoto: uploadFile });
                                    if (!result.success || result.offline) {
                                      throw new Error(result.message || 'Could not update the profile photo. Please try again.');
                                    }

                                    setProfile((current) => ({
                                      ...current,
                                      avatarPreview: '',
                                      avatarFile: null,
                                      avatarRemoved: false,
                                    }));
                                    setProfileErrors((current) => ({ ...current, form: '' }));
                                    setProfileSaved(true);
                                    setTimeout(() => setProfileSaved(false), 3000);
                                  } catch (error) {
                                    setProfile((current) => ({
                                      ...current,
                                      avatarPreview: '',
                                      avatarFile: null,
                                    }));
                                    setProfileErrors((current) => ({
                                      ...current,
                                      form: error instanceof Error ? error.message : 'Could not update the profile photo. Please try again.',
                                    }));
                                  } finally {
                                    setProfilePhotoPreparing(false);
                                  }
                                }
                                e.target.value = '';
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => document.getElementById('avatar-upload-input')?.click()}
                              disabled={profilePhotoPreparing}
                              className="group flex w-full flex-col items-center rounded-lg border border-slate-200 bg-slate-50 px-4 py-5 text-center transition hover:border-blue-200 hover:bg-blue-50/50 focus:outline-none focus:ring-4 focus:ring-blue-500/10"
                            >
                              <span className="relative mb-3 flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border border-white bg-white text-2xl font-bold text-blue-700 shadow-sm ring-1 ring-slate-200">
                                {settingsInitial}
                                {settingsProfileImage && (
                                  <img
                                    key={settingsProfileImage}
                                    src={settingsProfileImage}
                                    alt=""
                                    className="absolute inset-0 h-full w-full object-cover"
                                    referrerPolicy="no-referrer"
                                    onError={(event) => { event.currentTarget.hidden = true; }}
                                  />
                                )}
                                <span className="absolute inset-0 flex items-center justify-center bg-slate-950/45 opacity-0 transition group-hover:opacity-100">
                                  <iconify-icon icon="solar:camera-add-linear" width="22" style={{ color: 'white' }}></iconify-icon>
                                </span>
                              </span>
                              <span className="text-sm font-semibold text-slate-900">{profilePhotoPreparing ? 'Updating photo...' : 'Profile Photo'}</span>
                              <span className="mt-1 text-xs leading-5 text-slate-500">Phone photos are optimized automatically.</span>
                            </button>
                            {settingsProfileImage && (
                              <button
                                type="button"
                                onClick={() => {
                                  setProfile((current) => ({
                                    ...current,
                                    avatarPreview: '',
                                    avatarFile: null,
                                    avatarRemoved: true,
                                  }));
                                  setProfileErrors((current) => ({ ...current, form: '' }));
                                }}
                                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                              >
                                Remove Photo
                              </button>
                            )}
                          </div>

                          <div className="min-w-0 space-y-5">
                            {(profileErrors.form || profileSaved) && (
                              <div
                                className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
                                  profileErrors.form
                                    ? 'border-rose-100 bg-rose-50 text-rose-700'
                                    : 'border-emerald-100 bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                <iconify-icon icon={profileErrors.form ? 'solar:danger-circle-linear' : 'solar:check-circle-linear'} width="18"></iconify-icon>
                                {profileErrors.form || 'Profile saved successfully.'}
                              </div>
                            )}

                            <div className="grid gap-4 sm:grid-cols-2">
                              <div className="space-y-1.5">
                                <label htmlFor="settings-full-name" className={CUSTOMER_SETTINGS_LABEL_CLASS}>Full Name</label>
                                <div className="relative">
                                  <iconify-icon icon="solar:user-linear" width="16" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}></iconify-icon>
                                  <input
                                    id="settings-full-name"
                                    value={profile.fullName}
                                    onChange={e => { setProfile(p => ({ ...p, fullName: e.target.value })); setProfileErrors(er => ({ ...er, fullName: '', form: '' })); }}
                                    className={`${CUSTOMER_SETTINGS_INPUT_CLASS} pl-10 ${profileErrors.fullName ? 'border-rose-300 bg-rose-50 focus:border-rose-400 focus:ring-rose-500/10' : ''}`}
                                    placeholder="Your full name"
                                  />
                                </div>
                                {profileErrors.fullName && <p className="text-xs font-medium text-rose-600">{profileErrors.fullName}</p>}
                              </div>

                              <div className="space-y-1.5">
                                <label htmlFor="settings-phone" className={CUSTOMER_SETTINGS_LABEL_CLASS}>Phone Number</label>
                                <div className="relative">
                                  <iconify-icon icon="solar:phone-linear" width="16" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}></iconify-icon>
                                  <input
                                    id="settings-phone"
                                    type="tel"
                                    value={profile.phone}
                                    onChange={e => { setProfile(p => ({ ...p, phone: e.target.value })); setProfileErrors(er => ({ ...er, phone: '', form: '' })); }}
                                    className={`${CUSTOMER_SETTINGS_INPUT_CLASS} pl-10 ${profileErrors.phone ? 'border-rose-300 bg-rose-50 focus:border-rose-400 focus:ring-rose-500/10' : ''}`}
                                    placeholder="+63 912 000 0000"
                                    autoComplete="tel"
                                  />
                                </div>
                                {profileErrors.phone ? (
                                  <p className="text-xs font-medium text-rose-600">{profileErrors.phone}</p>
                                ) : (
                                  <p className="text-xs text-slate-400">Use E.164 format for numbers outside the Philippines.</p>
                                )}
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <label htmlFor="settings-email" className={CUSTOMER_SETTINGS_LABEL_CLASS}>Email Address</label>
                              <div className="relative">
                                <iconify-icon icon="solar:mailbox-linear" width="16" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}></iconify-icon>
                                <input
                                  id="settings-email"
                                  type="email"
                                  value={profile.email}
                                  readOnly
                                  disabled
                                  className={`${CUSTOMER_SETTINGS_INPUT_CLASS} pl-10 pr-10`}
                                  placeholder="you@example.com"
                                />
                                <iconify-icon icon="solar:lock-keyhole-bold" width="14" style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', color: '#cbd5e1' }}></iconify-icon>
                              </div>
                              <p className="text-xs text-slate-400">Email is managed from your sign-in account.</p>
                            </div>

                            <div className="flex justify-end border-t border-slate-100 pt-4">
                              <button
                                type="submit"
                                disabled={profileSubmitting || profilePhotoPreparing}
                                className={`${CUSTOMER_PRIMARY_BUTTON} inline-flex items-center gap-2 disabled:pointer-events-none disabled:opacity-60`}
                              >
                                <iconify-icon icon="solar:diskette-linear" width="16"></iconify-icon>
                                {profilePhotoPreparing ? 'Preparing photo...' : profileSubmitting ? 'Saving...' : 'Save Changes'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </form>
                    </section>

                    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                      <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 ring-1 ring-slate-200">
                            <iconify-icon icon="solar:lock-password-linear" width="20"></iconify-icon>
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-semibold text-slate-950">Security</h3>
                            <p className="text-xs text-slate-500">Update your password and review strength before saving.</p>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600">
                          <span className={`h-2 w-2 rounded-full ${passwordStrengthScore >= 5 ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          {passwordStrengthLabel}
                        </span>
                      </div>

                      <form onSubmit={handlePasswordSave} className="p-5 sm:p-6" noValidate>
                        <div className="space-y-5">
                          {passwordSaved && (
                            <div className="flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                              <iconify-icon icon="solar:check-circle-linear" width="18"></iconify-icon>
                              Password changed successfully.
                            </div>
                          )}
                          {passwordErrors.form && !passwordSaved && (
                            <div className="flex items-center gap-2 rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                              <iconify-icon icon="solar:danger-circle-linear" width="18"></iconify-icon>
                              {passwordErrors.form}
                            </div>
                          )}

                          <div className="grid gap-4 lg:grid-cols-3">
                            {(['current', 'newPass', 'confirm'] as const).map((key) => {
                              const labels = { current: 'Current Password', newPass: 'New Password', confirm: 'Confirm Password' };
                              return (
                                <div key={key} className="space-y-1.5">
                                  <label className={CUSTOMER_SETTINGS_LABEL_CLASS}>{labels[key]}</label>
                                  <div className="relative">
                                    <input
                                      type={showPass[key] ? 'text' : 'password'}
                                      value={passwords[key]}
                                      onChange={e => { setPasswords(p => ({ ...p, [key]: e.target.value })); setPasswordErrors(er => ({ ...er, [key]: '', form: '' })); }}
                                      className={`${CUSTOMER_SETTINGS_INPUT_CLASS} pr-10 ${passwordErrors[key] ? 'border-rose-300 bg-rose-50 focus:border-rose-400 focus:ring-rose-500/10' : ''}`}
                                      placeholder="********"
                                      autoComplete={key === 'current' ? 'current-password' : 'new-password'}
                                    />
                                    <button
                                      type="button"
                                      aria-label={showPass[key] ? 'Hide password' : 'Show password'}
                                      onClick={() => setShowPass(p => ({ ...p, [key]: !p[key] }))}
                                      className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                                    >
                                      <iconify-icon icon={showPass[key] ? 'solar:eye-closed-linear' : 'solar:eye-linear'} width="16"></iconify-icon>
                                    </button>
                                  </div>
                                  {passwordErrors[key] && <p className="text-xs font-medium text-rose-600">{passwordErrors[key]}</p>}
                                </div>
                              );
                            })}
                          </div>

                          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                            <div className="mb-3 flex items-center justify-between gap-3">
                              <p className="text-xs font-semibold text-slate-700">Password Strength</p>
                              <p className="text-xs font-semibold text-slate-500">{passwordStrengthScore}/5 checks</p>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-white ring-1 ring-slate-200">
                              <div
                                className={`h-full rounded-full transition-all ${passwordStrengthTone}`}
                                style={{ width: `${Math.max(8, (passwordStrengthScore / passwordRuleChecks.length) * 100)}%` }}
                              />
                            </div>
                            <div className="mt-3 flex flex-wrap gap-2">
                              {passwordRuleChecks.map((rule) => (
                                <span
                                  key={rule.label}
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                                    rule.met
                                      ? 'border-emerald-100 bg-emerald-50 text-emerald-700'
                                      : 'border-slate-200 bg-white text-slate-500'
                                  }`}
                                >
                                  <iconify-icon icon={rule.met ? 'solar:check-circle-linear' : 'solar:minus-circle-linear'} width="14"></iconify-icon>
                                  {rule.label}
                                </span>
                              ))}
                            </div>
                          </div>

                          <div className="flex justify-end border-t border-slate-100 pt-4">
                            <button
                              type="submit"
                              disabled={passwordSubmitting}
                              className={`${CUSTOMER_PRIMARY_BUTTON} inline-flex items-center gap-2 disabled:pointer-events-none disabled:opacity-60`}
                            >
                              <iconify-icon icon="solar:shield-check-linear" width="16"></iconify-icon>
                              {passwordSubmitting ? 'Updating...' : 'Update Password'}
                            </button>
                          </div>
                        </div>
                      </form>
                    </section>
                  </div>

                  <aside className="min-w-0 space-y-6">
                    <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                      <div className="flex items-center gap-3">
                        <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-blue-50 text-xl font-bold text-blue-700 ring-1 ring-blue-100">
                          {settingsInitial}
                          {settingsProfileImage && (
                            <img
                              key={settingsProfileImage}
                              src={settingsProfileImage}
                              alt=""
                              className="absolute inset-0 h-full w-full object-cover"
                              referrerPolicy="no-referrer"
                              onError={(event) => { event.currentTarget.hidden = true; }}
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-base font-bold text-slate-950">{profile.fullName || 'Customer'}</p>
                          <p className="truncate text-xs text-slate-500">{profile.email || 'No email on file'}</p>
                        </div>
                      </div>

                      <div className="mt-5">
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-600">Profile completion</span>
                          <span className="font-bold text-slate-900">{settingsProfileCompletionPct}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${settingsProfileCompletionPct}%` }} />
                        </div>
                      </div>

                      <dl className="mt-5 divide-y divide-slate-100 text-sm">
                        {[
                          { label: 'Account Type', value: 'Customer' },
                          { label: 'Region', value: regionalPrefs.region },
                          { label: 'Language', value: regionalPrefs.language },
                        ].map((item) => (
                          <div key={item.label} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                            <dt className="text-slate-500">{item.label}</dt>
                            <dd className="min-w-0 truncate font-semibold text-slate-900">{item.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>

                    <section className="rounded-lg border border-slate-200 bg-white shadow-sm">
                      <div className="border-b border-slate-100 px-5 py-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600 ring-1 ring-amber-100">
                            <iconify-icon icon="solar:bell-linear" width="19"></iconify-icon>
                          </div>
                          <div>
                            <h3 className="font-semibold text-slate-950">Communication</h3>
                            <p className="text-xs text-slate-500">Choose which updates reach you.</p>
                          </div>
                        </div>
                      </div>
                      <div className="divide-y divide-slate-100 px-5">
                        {([
                          { key: 'bookingUpdates', icon: 'solar:calendar-mark-linear', label: 'Booking Updates', desc: 'Confirmations and schedule changes.' },
                          { key: 'serviceStatus', icon: 'solar:map-arrow-square-linear', label: 'Live Service Status', desc: 'Progress while your vehicle is in service.' },
                          { key: 'reminders', icon: 'solar:alarm-linear', label: 'Service Reminders', desc: 'Upcoming appointments and maintenance.' },
                          { key: 'promotions', icon: 'solar:ticket-sale-linear', label: 'Promotions & Offers', desc: 'Seasonal deals and loyalty rewards.' },
                        ] as const).map(({ key, icon, label, desc }) => (
                          <div key={key} className="flex items-center gap-3 py-4">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-50 text-slate-500 ring-1 ring-slate-100">
                              <iconify-icon icon={icon} width="17"></iconify-icon>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-slate-900">{label}</p>
                              <p className="mt-0.5 text-xs leading-5 text-slate-500">{desc}</p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={notifs[key]}
                              onClick={() => setNotifs(n => ({ ...n, [key]: !n[key] }))}
                              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-200 focus:outline-none focus:ring-4 focus:ring-blue-500/10 ${notifs[key] ? 'bg-blue-600' : 'bg-slate-200'}`}
                            >
                              <span className={`inline-block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow transition-transform duration-200 ${notifs[key] ? 'translate-x-5' : 'translate-x-0.5'}`} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>

                    <section className="rounded-lg border border-slate-200 bg-white shadow-sm">
                      <div className="border-b border-slate-100 px-5 py-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
                            <iconify-icon icon="solar:global-linear" width="19"></iconify-icon>
                          </div>
                          <div>
                            <h3 className="font-semibold text-slate-950">Language & Region</h3>
                            <p className="text-xs text-slate-500">International formats for your dashboard.</p>
                          </div>
                        </div>
                      </div>
                      <div className="space-y-4 p-5">
                        {settingsRegionalFields.map((field) => (
                          <div key={field.key} className="space-y-1.5">
                            <label className={CUSTOMER_SETTINGS_LABEL_CLASS}>{field.label}</label>
                            <div className="relative">
                              <iconify-icon icon={field.icon} width="16" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}></iconify-icon>
                              <select
                                value={regionalPrefs[field.key]}
                                onChange={(e) => setRegionalPrefs((p) => ({ ...p, [field.key]: e.target.value }))}
                                className={`${CUSTOMER_SETTINGS_SELECT_CLASS} pl-10`}
                              >
                                {field.options.map((option) => (
                                  <option key={option} value={option}>{option}</option>
                                ))}
                              </select>
                              <iconify-icon icon="solar:alt-arrow-down-linear" width="16" style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', pointerEvents: 'none' }}></iconify-icon>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    <button
                      type="button"
                      onClick={async () => { await logout(); navigate('/login'); }}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-4 py-2.5 text-sm font-semibold text-rose-600 shadow-sm transition hover:bg-rose-50 focus:outline-none focus:ring-4 focus:ring-rose-500/10"
                    >
                      <iconify-icon icon="solar:logout-2-linear" width="17"></iconify-icon>
                      Sign Out
                    </button>
                  </aside>
                </div>
              </div>
            ) : dashboardSectionLoading ? (
              <CustomerDashboardHomeSkeleton />
            ) : (
              <div className="customer-content-fade-in customer-dashboard-home w-full max-w-none space-y-4">

                {/* Service Overview Strip */}
                <CustomerDashboardOverviewStrip cards={dashboardOverviewCards} rewardTierProgressPct={rewardTierProgressPct} />

                {/* ── PENDING CONFIRMATION card ── */}
                {pendingConfirmationBooking && !hasActiveTrackerBooking && (() => {
                  const ref = pendingConfirmationBooking.bookingReference || pendingConfirmationBooking.orderNumber || '—';
                  const dateStr = pendingConfirmationBooking.bookingDate
                    ? parseBookingCalendarDate(pendingConfirmationBooking.bookingDate)?.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) || '—'
                    : '—';
                  return (
                    <section style={{ marginBottom: 32 }} aria-labelledby="payment-review-title">
                      <style dangerouslySetInnerHTML={{
                        __html: `
                        @keyframes paymentReviewEnter{from{opacity:0;transform:translate3d(0,10px,0)}to{opacity:1;transform:translate3d(0,0,0)}}
                        @keyframes paymentReviewStatusBreath{0%,100%{opacity:.5;transform:scale(.82)}50%{opacity:0;transform:scale(1.9)}}
                        @keyframes paymentReviewCompleteBreath{0%,100%{opacity:.16;transform:scale(.92)}50%{opacity:.3;transform:scale(1.08)}}
                        @keyframes paymentReviewActiveBreath{0%,100%{opacity:.2;transform:scale(.94)}50%{opacity:.42;transform:scale(1.08)}}
                        @keyframes paymentReviewRipple{0%{opacity:0;transform:scale(.72)}18%{opacity:.34}100%{opacity:0;transform:scale(1.62)}}
                        @keyframes paymentReviewOrbit{to{transform:rotate(360deg)}}
                        @keyframes paymentReviewParticle{0%,100%{opacity:.2;transform:scale(.75)}45%{opacity:.75;transform:scale(1.16)}}
                        @keyframes paymentReviewLineSweep{0%{opacity:0;transform:translate3d(-130%,0,0)}10%{opacity:.9}86%{opacity:.6}100%{opacity:0;transform:translate3d(630%,0,0)}}
                        @keyframes paymentReviewReferenceGlint{0%,62%{opacity:0;transform:translate3d(-150%,0,0) skewX(-18deg)}69%{opacity:.34}83%{opacity:.2}88%,100%{opacity:0;transform:translate3d(760%,0,0) skewX(-18deg)}}
                        @keyframes paymentReviewGridDrift{from{transform:translate3d(0,0,0)}to{transform:translate3d(16px,0,0)}}
                        @keyframes paymentReviewFooterBreath{0%,100%{opacity:.46;transform:scale(.84)}50%{opacity:1;transform:scale(1.12)}}
                        .customer-payment-review{position:relative;isolation:isolate;overflow:hidden;border:1px solid rgba(255,255,255,.09);border-radius:24px;background:linear-gradient(138deg,#111317 0%,#0d1015 48%,#090b0f 100%);box-shadow:0 24px 54px -34px rgba(2,6,23,.92),0 12px 28px -22px rgba(15,23,42,.74),0 0 38px -28px rgba(245,127,23,.38),inset 0 1px 0 rgba(255,255,255,.05);animation:paymentReviewEnter .45s cubic-bezier(.22,1,.36,1)}
                        .customer-payment-review::before{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(115deg,rgba(255,255,255,.03),transparent 28%,transparent 68%,rgba(245,127,23,.03))}
                        .customer-payment-review-ambient{position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
                        .customer-payment-review-ambient::before{content:"";position:absolute;width:430px;height:250px;right:-110px;top:-150px;border-radius:999px;background:radial-gradient(circle,rgba(245,127,23,.105),transparent 69%);filter:blur(4px)}
                        .customer-payment-review-ambient::after{content:"";position:absolute;width:360px;height:240px;left:-120px;bottom:-180px;border-radius:999px;background:radial-gradient(circle,rgba(34,197,94,.052),transparent 70%);filter:blur(6px)}
                        .customer-payment-review-body{position:relative;z-index:1;padding:28px}
                        .customer-payment-review-top{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:24px;margin-bottom:22px}
                        .customer-payment-review-heading{min-width:0;padding-top:1px}
                        .customer-payment-review-eyebrow{display:inline-flex;align-items:center;gap:9px;margin:0 0 10px;color:#ff9a3c;font-size:10px;font-weight:800;line-height:1;text-transform:uppercase;letter-spacing:.16em}
                        .customer-payment-review-status-dot{position:relative;display:inline-flex;width:18px;height:18px;align-items:center;justify-content:center;border:1px solid rgba(245,127,23,.36);border-radius:999px;background:rgba(245,127,23,.08)}
                        .customer-payment-review-status-dot::before{content:"";position:absolute;width:10px;height:10px;border-radius:999px;background:rgba(245,127,23,.28);animation:paymentReviewStatusBreath 2.1s ease-in-out infinite}
                        .customer-payment-review-status-dot::after{content:"";position:relative;width:5px;height:5px;border-radius:999px;background:#f57f17;box-shadow:0 0 8px rgba(245,127,23,.68)}
                        .customer-payment-review-heading h2{margin:0;color:#f8fafc;font-size:clamp(22px,2vw,27px);font-weight:850;line-height:1.1;letter-spacing:-.035em}
                        .customer-payment-review-heading>p:last-child{max-width:720px;margin:8px 0 0;color:rgba(226,232,240,.68);font-size:13px;font-weight:500;line-height:1.55}
                        .customer-payment-review-reference{position:relative;display:flex;min-width:260px;overflow:hidden;align-items:center;gap:11px;padding:12px 15px;border:1px solid rgba(245,127,23,.27);border-radius:16px;background:linear-gradient(145deg,rgba(245,127,23,.1),rgba(245,127,23,.035));box-shadow:inset 0 1px 0 rgba(255,255,255,.04),0 14px 30px -24px rgba(245,127,23,.58)}
                        .customer-payment-review-reference::after{content:"";position:absolute;inset:-20% auto -20% 0;width:18%;pointer-events:none;background:linear-gradient(90deg,transparent,rgba(255,211,169,.34),transparent);opacity:0;animation:paymentReviewReferenceGlint 7.2s ease-in-out infinite}
                        .customer-payment-review-reference-icon{position:relative;z-index:1;display:flex;width:34px;height:34px;flex:0 0 auto;align-items:center;justify-content:center;border:1px solid rgba(255,154,60,.2);border-radius:11px;background:rgba(245,127,23,.09);color:#ff9a3c}
                        .customer-payment-review-reference-copy{min-width:0;text-align:left}
                        .customer-payment-review-reference-copy span{display:block;margin-bottom:3px;color:rgba(255,205,157,.6);font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.14em}
                        .customer-payment-review-reference-copy strong{display:block;overflow-wrap:anywhere;color:#ff9a3c;font-size:13px;font-weight:800;line-height:1.35;letter-spacing:.015em}
                        .customer-payment-review-details{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:20px}
                        .customer-payment-review-detail{display:flex;min-width:0;min-height:64px;align-items:center;gap:12px;padding:14px 15px;border:1px solid rgba(255,255,255,.075);border-radius:15px;background:linear-gradient(145deg,rgba(255,255,255,.04),rgba(255,255,255,.016));box-shadow:inset 0 1px 0 rgba(255,255,255,.024)}
                        .customer-payment-review-detail-icon{display:flex;width:34px;height:34px;flex:0 0 auto;align-items:center;justify-content:center;border:1px solid rgba(245,127,23,.15);border-radius:11px;background:rgba(245,127,23,.07);color:#ff9a3c}
                        .customer-payment-review-detail-copy{min-width:0}
                        .customer-payment-review-detail-copy span{display:block;margin-bottom:4px;color:rgba(203,213,225,.5);font-size:9px;font-weight:800;line-height:1;text-transform:uppercase;letter-spacing:.13em}
                        .customer-payment-review-detail-copy strong{display:block;overflow-wrap:anywhere;color:#f1f5f9;font-size:13px;font-weight:750;line-height:1.35}
                        .customer-payment-review-progress{position:relative;overflow:hidden;padding:19px 18px 16px;border:1px solid rgba(255,255,255,.07);border-radius:17px;background:linear-gradient(105deg,rgba(10,16,17,.58),rgba(5,8,13,.48) 46%,rgba(20,12,6,.38))}
                        .customer-payment-review-progress::before{content:"";position:absolute;width:28%;height:150%;right:-6%;top:-30%;pointer-events:none;background:radial-gradient(circle,rgba(245,127,23,.09),transparent 66%)}
                        .customer-payment-review-progress::after{content:"";position:absolute;width:25%;height:145%;left:-5%;top:-25%;pointer-events:none;background:radial-gradient(circle,rgba(34,197,94,.055),transparent 66%)}
                        .customer-payment-review-progress-grid{position:absolute;inset:48% -16px -16px -16px;pointer-events:none;background-image:radial-gradient(rgba(245,127,23,.13) .7px,transparent .7px);background-size:16px 16px;-webkit-mask-image:linear-gradient(to bottom,transparent,rgba(0,0,0,.7));mask-image:linear-gradient(to bottom,transparent,rgba(0,0,0,.7));opacity:.22;animation:paymentReviewGridDrift 8s linear infinite}
                        .customer-payment-review-progress-line{position:absolute;z-index:2;top:39px;left:25%;right:25%;height:2px;overflow:hidden;border-radius:999px;background:linear-gradient(90deg,#22c55e 0%,#b9b947 48%,#f57f17 100%);box-shadow:0 0 12px rgba(245,127,23,.14)}
                        .customer-payment-review-progress-line::after{content:"";position:absolute;inset:0 auto 0 0;width:20%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.92),rgba(255,176,94,.7),transparent);opacity:0;will-change:transform,opacity;animation:paymentReviewLineSweep 3.4s ease-in-out infinite}
                        .customer-payment-review-steps{position:relative;z-index:1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
                        .customer-payment-review-step{display:flex;min-width:0;flex-direction:column;align-items:center;text-align:center}
                        .customer-payment-review-marker{position:relative;display:flex;width:42px;height:42px;align-items:center;justify-content:center;border-radius:999px;background:#11151b;isolation:isolate;box-shadow:0 0 0 5px #0c1015}
                        .customer-payment-review-marker iconify-icon{position:relative;z-index:4}
                        .customer-payment-review-step.is-complete .customer-payment-review-marker{border:1px solid rgba(167,243,208,.48);background:linear-gradient(145deg,#16a36a,#22c986);color:#fff;box-shadow:0 0 0 5px #0c1015,0 8px 20px -12px rgba(34,197,94,.72)}
                        .customer-payment-review-step.is-complete .customer-payment-review-marker::before{content:"";position:absolute;inset:-8px;z-index:-1;border:1px solid rgba(74,222,128,.26);border-radius:inherit;background:rgba(34,197,94,.1);animation:paymentReviewCompleteBreath 2.6s ease-in-out infinite}
                        .customer-payment-review-step.is-active .customer-payment-review-marker{border:1px solid rgba(255,160,75,.62);background:linear-gradient(145deg,rgba(245,127,23,.24),rgba(123,54,8,.18));color:#ff9a3c;box-shadow:0 0 0 5px #0c1015,0 0 0 7px rgba(245,127,23,.065),0 10px 24px -14px rgba(245,127,23,.84)}
                        .customer-payment-review-step.is-active .customer-payment-review-marker::before{content:"";position:absolute;inset:-9px;z-index:-2;border:1px solid rgba(245,127,23,.36);border-radius:inherit;background:rgba(245,127,23,.08);animation:paymentReviewActiveBreath 1.9s ease-in-out infinite}
                        .customer-payment-review-step.is-active .customer-payment-review-marker::after{content:"";position:absolute;inset:-13px;z-index:-3;border:1px dashed rgba(255,160,75,.48);border-radius:inherit;animation:paymentReviewOrbit 6.8s linear infinite}
                        .customer-payment-review-ripple-secondary{position:absolute!important;inset:-16px;z-index:-4;margin:0!important;border:1px solid rgba(245,127,23,.3);border-radius:999px;animation:paymentReviewRipple 2.7s cubic-bezier(.16,1,.3,1) infinite}
                        .customer-payment-review-orbit-highlight{position:absolute!important;inset:-13px;z-index:3;margin:0!important;border-radius:999px;animation:paymentReviewOrbit 5.9s linear infinite}
                        .customer-payment-review-orbit-highlight::after{content:"";position:absolute;top:-2px;left:50%;width:5px;height:5px;border-radius:999px;background:#ffd0a3;box-shadow:0 0 7px rgba(245,127,23,.78);transform:translateX(-50%)}
                        .customer-payment-review-particle{position:absolute!important;z-index:3;width:3px;height:3px;margin:0!important;border-radius:999px;background:#ff9a3c;animation:paymentReviewParticle 2.3s ease-in-out infinite}
                        .customer-payment-review-particle--one{right:-13px;top:1px}.customer-payment-review-particle--two{left:-15px;bottom:4px;animation-delay:-.7s}.customer-payment-review-particle--three{right:-8px;bottom:-8px;width:2px;height:2px;animation-delay:-1.2s}
                        .customer-payment-review-step strong{margin-top:10px;color:rgba(203,213,225,.38);font-size:9px;font-weight:800;line-height:1.25;text-transform:uppercase;letter-spacing:.075em}
                        .customer-payment-review-step.is-complete strong{color:#4ade80}
                        .customer-payment-review-step.is-active strong{color:#ff9a3c}
                        .customer-payment-review-step-helper{margin-top:3px;color:rgba(148,163,184,.52);font-size:9px;font-weight:600;line-height:1.3}
                        .customer-payment-review-step.is-complete .customer-payment-review-step-helper{color:rgba(134,239,172,.56)}
                        .customer-payment-review-step.is-active .customer-payment-review-step-helper{color:rgba(255,205,157,.58)}
                        .customer-payment-review-footer{position:relative;z-index:1;display:flex;align-items:center;gap:9px;padding:14px 28px;border-top:1px solid rgba(255,255,255,.075);background:linear-gradient(90deg,rgba(13,16,21,.9),rgba(245,127,23,.028));color:rgba(226,232,240,.68)}
                        .customer-payment-review-footer-icon{display:flex;width:27px;height:27px;flex:0 0 auto;align-items:center;justify-content:center;border:1px solid rgba(245,127,23,.14);border-radius:9px;background:rgba(245,127,23,.065);color:#ff9a3c}
                        .customer-payment-review-footer-dot{width:4px;height:4px;flex:0 0 auto;border-radius:999px;background:#f57f17;animation:paymentReviewFooterBreath 2.35s ease-in-out infinite}
                        .customer-payment-review-footer-message{font-size:11px;font-weight:550;line-height:1.5}
                        @media(max-width:780px){.customer-payment-review-body{padding:24px}.customer-payment-review-top{grid-template-columns:1fr;gap:16px}.customer-payment-review-reference{width:100%;min-width:0}.customer-payment-review-details{grid-template-columns:repeat(2,minmax(0,1fr))}.customer-payment-review-detail:last-child{grid-column:1/-1}.customer-payment-review-footer{padding:14px 24px}}
                        @media(max-width:560px){.customer-payment-review{border-radius:20px}.customer-payment-review-body{padding:20px 16px}.customer-payment-review-heading h2{font-size:22px}.customer-payment-review-details{grid-template-columns:1fr}.customer-payment-review-detail:last-child{grid-column:auto}.customer-payment-review-progress{padding:19px 6px 15px}.customer-payment-review-progress-line{top:39px;left:24%;right:24%}.customer-payment-review-marker{width:40px;height:40px;box-shadow:0 0 0 4px #0c1015}.customer-payment-review-step.is-complete .customer-payment-review-marker,.customer-payment-review-step.is-active .customer-payment-review-marker{box-shadow:0 0 0 4px #0c1015}.customer-payment-review-step strong{max-width:112px;font-size:8px;letter-spacing:.045em}.customer-payment-review-step-helper{font-size:8px}.customer-payment-review-footer{align-items:flex-start;padding:13px 16px}}
                        @media(prefers-reduced-motion:reduce){.customer-payment-review,.customer-payment-review-status-dot::before,.customer-payment-review-reference::after,.customer-payment-review-progress-grid,.customer-payment-review-progress-line::after,.customer-payment-review-step.is-complete .customer-payment-review-marker::before,.customer-payment-review-step.is-active .customer-payment-review-marker::before,.customer-payment-review-step.is-active .customer-payment-review-marker::after,.customer-payment-review-ripple-secondary,.customer-payment-review-orbit-highlight,.customer-payment-review-particle,.customer-payment-review-footer-dot{animation:none!important}.customer-payment-review-reference::after,.customer-payment-review-progress-line::after,.customer-payment-review-ripple-secondary,.customer-payment-review-particle{display:none}}
                      `}} />
                      <div className="customer-payment-review">
                        <div className="customer-payment-review-ambient" aria-hidden />
                        <div className="customer-payment-review-body">
                          <div className="customer-payment-review-top">
                            <div className="customer-payment-review-heading">
                              <p className="customer-payment-review-eyebrow">
                                <span className="customer-payment-review-status-dot" aria-hidden />
                                Awaiting Confirmation
                              </p>
                              <h2 id="payment-review-title">Payment Under Review</h2>
                              <p>Our team is reviewing your GCash payment.</p>
                            </div>
                            <div className="customer-payment-review-reference" aria-label={`Booking reference ${ref}`}>
                              <span className="customer-payment-review-reference-icon" aria-hidden>
                                <iconify-icon icon="solar:ticket-sale-linear" width="18"></iconify-icon>
                              </span>
                              <div className="customer-payment-review-reference-copy">
                                <span>Reference</span>
                                <strong>{ref}</strong>
                              </div>
                            </div>
                          </div>

                          <div className="customer-payment-review-details">
                            {[
                              { icon: 'solar:calendar-bold', label: 'Date', value: dateStr },
                              { icon: 'solar:clock-circle-bold', label: 'Time', value: pendingConfirmationBooking.bookingTime || '—' },
                              { icon: 'solar:shield-star-bold', label: 'Service', value: pendingConfirmationBooking.serviceType || pendingConfirmationBooking.serviceName || '—' },
                            ].map((item) => (
                              <div key={item.label} className="customer-payment-review-detail">
                                <span className="customer-payment-review-detail-icon" aria-hidden>
                                  <iconify-icon icon={item.icon} width="16"></iconify-icon>
                                </span>
                                <div className="customer-payment-review-detail-copy">
                                  <span>{item.label}</span>
                                  <strong title={item.value}>{item.value}</strong>
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="customer-payment-review-progress" aria-label="Payment verification progress">
                            <div className="customer-payment-review-progress-grid" aria-hidden />
                            <div className="customer-payment-review-progress-line" aria-hidden />
                            <div className="customer-payment-review-steps">
                              {[
                                { label: 'Payment Received', helper: 'Proof submitted', state: 'complete', icon: 'solar:check-circle-bold' },
                                { label: 'Verifying Payment', helper: 'Under review', state: 'active', icon: 'solar:shield-check-linear' },
                              ].map((step) => (
                                <div key={step.label} className={`customer-payment-review-step is-${step.state}`}>
                                  <span className="customer-payment-review-marker" aria-hidden>
                                    {step.state === 'active' && (
                                      <>
                                        <span className="customer-payment-review-ripple-secondary" />
                                        <span className="customer-payment-review-orbit-highlight" />
                                        <span className="customer-payment-review-particle customer-payment-review-particle--one" />
                                        <span className="customer-payment-review-particle customer-payment-review-particle--two" />
                                        <span className="customer-payment-review-particle customer-payment-review-particle--three" />
                                      </>
                                    )}
                                    <iconify-icon icon={step.icon} width="17"></iconify-icon>
                                  </span>
                                  <strong>{step.label}</strong>
                                  <span className="customer-payment-review-step-helper">{step.helper}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="customer-payment-review-footer">
                          <span className="customer-payment-review-footer-icon" aria-hidden>
                            <iconify-icon icon="solar:bell-bing-linear" width="15"></iconify-icon>
                          </span>
                          <span className="customer-payment-review-footer-dot" aria-hidden />
                          <span className="customer-payment-review-footer-message">We’ll automatically move your booking to Live Tracking once verification is complete.</span>
                        </div>
                      </div>
                    </section>
                  );
                })()}

                {/* ── REJECTED booking card ── */}
                {rejectedBooking && !hasActiveTrackerBooking && !pendingConfirmationBooking && (
                  <section className="customer-booking-alert customer-booking-alert--rejected" aria-labelledby="rejected-booking-title">
                    <div className="customer-booking-alert-icon">
                      <iconify-icon icon="solar:danger-triangle-bold" width="20"></iconify-icon>
                    </div>
                    <div className="customer-booking-alert-copy">
                      <div>
                        <p className="customer-booking-alert-eyebrow">Action needed</p>
                        <h2 id="rejected-booking-title">Booking not confirmed</h2>
                        <p>
                          {rejectedBooking.rejectionReason || 'Your payment proof could not be verified.'}
                          {' '}You can start a new service request when you are ready.
                        </p>
                      </div>
                      <div className="customer-booking-alert-actions">
                        <button
                          type="button"
                          onClick={() => void openBookingModal()}
                          className="customer-booking-alert-button customer-booking-alert-button--primary"
                        >
                          <iconify-icon icon="solar:restart-bold" width="14"></iconify-icon>
                          Book Again
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {/* ── APPROVED / CONFIRMED — Bring your vehicle card ── */}
                {approvedBooking && !hasActiveTrackerBooking && (() => {
                  const ref = approvedBooking.bookingReference || approvedBooking.orderNumber || '—';
                  const dateStr = approvedBooking.bookingDate
                    ? parseBookingCalendarDate(approvedBooking.bookingDate)?.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) || '—'
                    : '—';
                  return (
                    <section style={{ marginBottom: 32 }}>
                      <div style={{ background: 'linear-gradient(145deg,#052e16 0%,#064e3b 50%,#022c22 100%)', borderRadius: 24, overflow: 'hidden', boxShadow: '0 32px 64px -16px rgba(0,0,0,.65), 0 0 0 1px rgba(255,255,255,.08)', position: 'relative', padding: '28px 28px 20px' }}>
                        {/* Glows */}
                        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
                          <div style={{ position: 'absolute', top: -80, right: -60, width: 300, height: 300, borderRadius: '50%', background: 'radial-gradient(circle,rgba(34,197,94,.15) 0%,transparent 65%)' }} />
                        </div>
                        {/* Header */}
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20, position: 'relative', zIndex: 2 }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                              <div style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e', boxShadow: '0 0 0 3px rgba(34,197,94,.2)' }} />
                              <span style={{ fontSize: 9, fontWeight: 800, color: '#22c55e', textTransform: 'uppercase', letterSpacing: '.14em' }}>Booking Confirmed</span>
                            </div>
                            <h2 style={{ fontSize: 20, fontWeight: 900, color: '#fff', margin: '0 0 4px', letterSpacing: '-.03em', lineHeight: 1.1 }}>Please Bring Your Vehicle</h2>
                            <p style={{ fontSize: 12, color: 'rgba(255,255,255,.5)', margin: 0, fontWeight: 500 }}>Your GCash payment has been verified. We're ready for you!</p>
                          </div>
                          <div style={{ background: 'rgba(34,197,94,.1)', border: '1px solid rgba(34,197,94,.3)', borderRadius: 12, padding: '10px 16px', textAlign: 'center', flexShrink: 0 }}>
                            <p style={{ fontSize: 9, color: 'rgba(34,197,94,.7)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em', margin: '0 0 2px' }}>Reference</p>
                            <p style={{ fontSize: 13, color: '#4ade80', fontWeight: 800, margin: 0, letterSpacing: '.02em' }}>{ref}</p>
                          </div>
                        </div>
                        {/* Date/Time/Service row */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 20, position: 'relative', zIndex: 2 }}>
                          {[
                            { icon: 'solar:calendar-bold', label: 'Appointment', value: dateStr },
                            { icon: 'solar:clock-circle-bold', label: 'Time', value: approvedBooking.bookingTime || '—' },
                            { icon: 'solar:shield-star-bold', label: 'Service', value: approvedBooking.serviceType || approvedBooking.serviceName || '—' },
                          ].map((item) => (
                            <div key={item.label} style={{ background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.07)', borderRadius: 12, padding: '12px 14px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                                <iconify-icon icon={item.icon} width="12" style={{ color: '#22c55e' }}></iconify-icon>
                                <span style={{ fontSize: 9, color: 'rgba(255,255,255,.35)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em' }}>{item.label}</span>
                              </div>
                              <p style={{ fontSize: 12, fontWeight: 700, color: '#e5e7eb', margin: 0, letterSpacing: '-.01em' }}>{item.value}</p>
                            </div>
                          ))}
                        </div>
                        {/* CTA */}
                        <div style={{ position: 'relative', zIndex: 2 }}>
                          <button
                            onClick={() => { setActiveSection('tracker'); }}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: 'linear-gradient(135deg,#16a34a,#22c55e)', border: 'none', borderRadius: 12, padding: '11px 20px', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 20px rgba(34,197,94,.3)' }}
                          >
                            <iconify-icon icon="solar:routing-2-bold" width="16"></iconify-icon>
                            Open Live Tracker
                          </button>
                        </div>
                      </div>
                    </section>
                  );
                })()}

                {/* ── Service Complete (tracking session closed by the backend) ── */}
                {!trackerCardBooking && completedTrackerBooking && (
                  <section style={{ marginBottom: 32 }}>
                    <CustomerServiceCompleteCard
                      booking={completedTrackerBooking}
                      completedAtLabel={formatTrackingCompletedAt(completedTrackerBooking.customerTrackingCompletedAt)}
                      onViewReceipt={() => void openCustomerOrderReceiptPdf(bookingRowId(completedTrackerBooking))}
                      onPaymentHistory={() => nav('payments')}
                      onServiceHistory={() => nav('documents')}
                    />
                  </section>
                )}

                {/* ── Live Service Tracker ── */}
                {trackerCardBooking && (() => {
                  const activeBooking = trackerCardBooking;
                  const trackingCompleted = bookingTrackingIsCompleted(activeBooking);
                  const status = activeBooking ? String(activeBooking.status || '').toLowerCase() : '';
                  const trackingStage = (activeBooking as any)?.serviceTrackingStage;
                  const tsKey = normTrackerStr(trackingStage);
                  const paymentPaid = String(activeBooking?.paymentStatus || '').toLowerCase() === 'paid';
                  // The backend decides when tracking is over; this card only renders that state.
                  const postPayComplete = trackingCompleted;
                  // Label, step and percentage all come from ONE canonical stage so a card can
                  // never render e.g. "Quality Check + 50%" or "Service In Progress + step 4/5".
                  const canonicalStage = resolveCustomerTrackerStage(activeBooking as any);
                  const currentStepIdx = canonicalStage.stageIndex;

                  const isFullyComplete = status === 'completed' || status === 'paid' || status === 'released'
                    || tsKey === 'ready_pickup' || tsKey === 'completed';
                  const STEPS = [
                    { id: 'confirmed', label: 'Appointment Confirmed', short: 'Confirmed', sub: 'Booking secured', detail: 'Appointment locked and ready for shop intake.', icon: 'solar:calendar-bold', time: formatTrackerClockLabel(activeBooking?.bookingTime), mediaId: 'confirmed' },
                    { id: 'received', label: 'Vehicle Arrived', short: 'Arrived', sub: 'Shop intake complete', detail: 'Vehicle is checked in and prepared for the service bay.', icon: 'solar:garage-bold', time: '25%', mediaId: 'received' },
                    { id: 'in_progress', label: 'Service In Progress', short: 'In Service', sub: 'Technician working now', detail: 'Certified technicians are working on your vehicle now.', icon: 'solar:wrench-bold', time: '50%', mediaId: 'in_progress' },
                    { id: 'completed', label: 'Quality Check', short: 'QC Review', sub: 'Final inspection', detail: 'QC verifies finish quality before pickup readiness.', icon: 'solar:shield-check-bold', time: '75%', mediaId: 'completed' },
                    { id: 'paid', label: 'Ready for Pickup', short: 'Pickup', sub: 'Handover ready', detail: 'Final handover is ready for customer pickup.', icon: 'solar:car-bold', time: '100%', mediaId: 'paid' },
                  ] as const;

                  const displayStepIdx = currentStepIdx;
                  const activeIdx = Math.min(Math.max(displayStepIdx, 0), STEPS.length - 1);
                  const pct = postPayComplete ? 100 : canonicalStage.progress;
                  const activeStep = STEPS[activeIdx] || STEPS[0];
                  const nextStep = postPayComplete || isFullyComplete || activeIdx >= STEPS.length - 1
                    ? null
                    : STEPS[activeIdx + 1];
                  const updatedLabel = formatTrackerUpdatedLabel(activeBooking?.serviceTrackingUpdatedAt || activeBooking?.updatedAt || activeBooking?.createdAt);
                  const serviceTitle = displayServiceTitle(activeBooking?.serviceName || activeBooking?.serviceType || activeBooking?.packageName, 'AutoSPF+ service');
                  const vehicleTitle = [
                    activeBooking?.vehicleYear,
                    activeBooking?.vehicleMake,
                    activeBooking?.vehicleModel,
                  ].filter(Boolean).join(' ') || activeBooking?.vehicleInfo || 'Your vehicle';
                  const vehicleMeta = [
                    displayVehicleLabel(activeBooking?.vehiclePlate, ''),
                    formatTitleCaseDisplay(activeBooking?.vehicleColor, ''),
                  ].filter(Boolean).join(' / ') || 'Vehicle profile syncing';
                  const reference = activeBooking?.bookingReference || activeBooking?.orderNumber || activeBooking?._id || '';
                  const referenceLabel = reference && !looksLikeOpaqueTechnicalId(reference) ? reference : 'Confirmed job';
                  const assignments: { slot?: string; name?: string; role?: string }[] = activeBooking?.serviceStaffAssignments || [];
                  const assigned = assignments.filter(a => a.name?.trim());
                  // Current owner comes from the backend (e.g. "Sales team" once handed off at pickup).
                  const specialistLabel = activeBooking?.customerAssignedTeam || (assigned.length > 0
                    ? `${assigned.length} specialist${assigned.length === 1 ? '' : 's'} assigned`
                    : (activeBooking?.assignedDetailerName || activeBooking?.technicianName || activeBooking?.technician || 'Assignment pending'));
                  const rewardProgressLabel = nextRewardTier
                    ? `${new Intl.NumberFormat(undefined).format(pointsToNextRewardTier)} pts to ${nextRewardTier.name}`
                    : 'Top tier active';
                  const stageNote = postPayComplete
                    ? 'Payment confirmed — thank you for choosing AutoSPF+. Your digital receipt reference is below.'
                    : nextStep
                    ? `${activeStep.detail} Next checkpoint: ${nextStep.label}.`
                    : activeStep.detail;
                  const trackerMotionStyle = {
                    '--tracker-progress': `${pct}%`,
                    '--tracker-progress-angle': `${pct * 3.6}deg`,
                  } as React.CSSProperties;

                  const atBookingConfirmedStage =
                    !postPayComplete && !isFullyComplete && activeIdx === 0;

                  return (
                    <section className="customer-live-tracker-section">
                      <div
                        className={`customer-live-tracker${atBookingConfirmedStage ? ' customer-live-tracker--at-booking-confirmed' : ''}`}
                        style={trackerMotionStyle}
                      >
                        <div className="customer-live-tracker-header">
                          <div className="customer-live-title-block">
                            <div className="customer-live-eyebrow">
                              {trackingCompleted ? (
                                <iconify-icon icon="solar:check-circle-bold" width="12"></iconify-icon>
                              ) : (
                                <span className="customer-live-dot" />
                              )}
                              <span>{trackingCompleted ? 'Service Complete' : 'Live Tracking'}</span>
	                            </div>
	                            <h2>{postPayComplete ? 'Service complete' : isFullyComplete ? 'Ready for pickup' : activeStep.label}</h2>
	                            <p>{serviceTitle} / {vehicleTitle}</p>
	                            <div className="customer-live-chip-row" aria-label="Live tracker details">
	                              <span>
	                                <iconify-icon icon="solar:bolt-circle-bold" width="13"></iconify-icon>
	                                {activeStep.short}
	                              </span>
	                              <span>
	                                <iconify-icon icon="solar:refresh-circle-bold" width="13"></iconify-icon>
	                                {updatedLabel}
	                              </span>
	                              <span>
	                                <iconify-icon icon="solar:hashtag-square-bold" width="13"></iconify-icon>
	                                {referenceLabel}
	                              </span>
	                            </div>
	                          </div>
	                          <div className="customer-live-header-actions">
	                            <button
	                              type="button"
	                              onClick={() => nav('tracker')}
	                              className="customer-live-open-button"
	                              aria-label="Open full live tracker"
	                              title="Open full live tracker"
	                            >
	                              <iconify-icon icon="solar:routing-2-bold" width="18"></iconify-icon>
	                              <span>Full Tracker</span>
	                            </button>
	                          </div>
	                        </div>

                        {trackingCompleted ? (
                          <div className="customer-live-command-grid" role="region" aria-label="Completed service summary">
                            <div className="customer-live-progress-panel">
                              <div
                                className="customer-live-progress-ring customer-live-progress-ring--complete"
                                aria-label="Service 100% complete"
                              >
                                <div>
                                  <strong>100%</strong>
                                  <span>complete</span>
                                </div>
                              </div>
                              <div className="customer-live-progress-caption">
                                <span className="customer-live-status-chip-done">
                                  <iconify-icon icon="solar:check-circle-bold" width="12"></iconify-icon>
                                  Completed
                                </span>
                              </div>

                              <div className="customer-live-summary-list">
                                <div>
                                  <span>Vehicle</span>
                                  <strong>{vehicleMeta}</strong>
                                </div>
                                <div>
                                  <span>Reference</span>
                                  <strong>{referenceLabel}</strong>
                                </div>
                                <div>
                                  <span>Receipt</span>
                                  <strong>{activeBooking?.customerReceiptInvoiceId || 'Issued'}</strong>
                                </div>
                              </div>

                              <button
                                type="button"
                                className="customer-live-open-button customer-live-open-button--block"
                                onClick={() => void openCustomerOrderReceiptPdf(bookingRowId(activeBooking))}
                              >
                                <iconify-icon icon="solar:bill-list-bold" width="18"></iconify-icon>
                                <span>View receipt</span>
                              </button>
                            </div>

                            <div className="customer-live-status-panel">
                              <div className="customer-live-status-topline">
                                <div>
                                  <span>Final Status</span>
                                  <strong>{normTrackerStr(activeBooking?.status) === 'released' ? 'Released' : 'Completed'}</strong>
                                </div>
                                <div>
                                  <span>Completed</span>
                                  <strong>{formatTrackingCompletedAt(activeBooking?.customerTrackingCompletedAt)}</strong>
                                </div>
                              </div>
                              <p className="customer-live-stage-note">
                                Payment settled and receipt issued. Live tracking has ended; your service timeline and photo evidence remain below.
                              </p>

                              <div className="customer-live-rail" aria-hidden="true">
                                <div className="customer-live-rail-fill customer-live-rail-fill--complete" style={{ width: '100%' }} />
                                <div className="customer-live-rail-markers">
                                  {STEPS.map((step) => (
                                    <span key={step.id} className="customer-live-rail-marker is-done">
                                      <iconify-icon icon="solar:check-circle-bold" width="13"></iconify-icon>
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <div className="customer-live-rail-labels" aria-hidden="true">
                                {STEPS.map((step) => (
                                  <span key={step.id} className="is-done">{step.short}</span>
                                ))}
                              </div>

                              <div className="customer-live-reward-panel">
                                <div>
                                  <span>Rewards Balance</span>
                                  <strong>{formattedLoyaltyPoints} pts</strong>
                                </div>
                                <div className="customer-live-reward-progress">
                                  <span style={{ width: `${rewardTierProgressPct}%` }} />
                                </div>
                                <p>{rewardTier} tier / {rewardProgressLabel}</p>
                              </div>
                            </div>
                          </div>
                        ) : (
                        <div className="customer-live-command-grid">
                          <div className="customer-live-progress-panel">
	                            <div
	                              className="customer-live-progress-ring"
	                              aria-label={`Service ${pct}% complete`}
	                            >
                              <div>
                                <strong>{pct}%</strong>
	                                <span>complete</span>
	                              </div>
	                            </div>
	                            <div className="customer-live-progress-caption">
	                              <strong>{postPayComplete ? 'Service complete' : activeStep.label}</strong>
	                              <span>{postPayComplete ? 'Receipt issued' : nextStep ? `Next: ${nextStep.short}` : 'Pickup ready'}</span>
	                            </div>

	                            <div className="customer-live-summary-list">
                              <div>
                                <span>Vehicle</span>
                                <strong>{vehicleMeta}</strong>
                              </div>
                              <div>
                                <span>Team</span>
                                <strong>{specialistLabel}</strong>
                              </div>
                              <div>
                                <span>Reference</span>
                                <strong>{referenceLabel}</strong>
                              </div>
                            </div>
                          </div>

                          <div className="customer-live-status-panel">
                            <div className="customer-live-status-topline">
                              <div>
                                <span>Current Stage</span>
                                <strong>{postPayComplete ? 'Service complete' : isFullyComplete ? 'Ready for Pickup' : activeStep.label}</strong>
                              </div>
                              <div>
                                <span>Step</span>
	                                <strong>{activeIdx + 1} / {STEPS.length}</strong>
	                              </div>
	                            </div>
	                            <p className="customer-live-stage-note">{stageNote}</p>

	                            <div className="customer-live-rail" aria-hidden="true">
                              <div className="customer-live-rail-fill" style={{ width: `${pct}%` }} />
                              <div className="customer-live-rail-markers">
                                {STEPS.map((step, i) => {
                                  const isDone = postPayComplete || i < activeIdx || (isFullyComplete && i === activeIdx);
                                  const isActive = !postPayComplete && !isFullyComplete && i === activeIdx;
                                  return (
                                    <span
                                      key={step.id}
                                      className={`customer-live-rail-marker ${isDone ? 'is-done' : ''} ${isActive ? 'is-active' : ''}`}
                                      style={{ '--live-step-delay': `${i * 90}ms` } as React.CSSProperties}
                                    >
                                      <iconify-icon icon={isDone ? 'solar:check-circle-bold' : step.icon} width="13"></iconify-icon>
                                    </span>
                                  );
	                                })}
	                              </div>
	                            </div>
	                            <div className="customer-live-rail-labels" aria-hidden="true">
	                              {STEPS.map((step, i) => {
	                                const isDone = postPayComplete || i < activeIdx || (isFullyComplete && i === activeIdx);
	                                const isActive = !postPayComplete && !isFullyComplete && i === activeIdx;
	                                return (
	                                  <span
	                                    key={step.id}
	                                    className={`${isDone ? 'is-done' : ''} ${isActive ? 'is-active' : ''}`}
	                                    style={{ '--live-step-delay': `${i * 90}ms` } as React.CSSProperties}
	                                  >
	                                    {step.short}
	                                  </span>
	                                );
	                              })}
	                            </div>

	                            <div className="customer-live-reward-panel">
                              <div>
                                <span>Rewards Balance</span>
                                <strong>{formattedLoyaltyPoints} pts</strong>
                              </div>
                              <div className="customer-live-reward-progress">
                                <span style={{ width: `${rewardTierProgressPct}%` }} />
                              </div>
                              <p>{rewardTier} tier / {rewardProgressLabel}</p>
                            </div>
                          </div>
                        </div>
                        )}

                        <div className="customer-live-step-grid">
                          {STEPS.map((step, i) => {
                            const isDone = postPayComplete || i < activeIdx || (isFullyComplete && i === activeIdx);
                            const isActive = !postPayComplete && !isFullyComplete && i === activeIdx;
                            const mediaStageKey = DASHBOARD_TRACKER_STEP_MEDIA_STAGE[step.mediaId];
                            // Signed evidence URLs are root-relative API paths; resolve them against the backend origin.
                            const shots = (mediaStageKey ? getCustomerStageSlotPhotos(activeBooking as any, mediaStageKey) : [])
                              .map((shot) => ({ ...shot, url: resolveMediaUrl(shot.url, BACKEND_API_URL) }));
                            const thumbDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
                            const caption = resolveTrackerStageDescription(activeBooking as any, mediaStageKey);
                            const statusLabel = isDone ? 'Complete' : isActive ? 'Live now' : 'Upcoming';
                            const hasPhotos = shots.length > 0;
                            const isQcEvidence = mediaStageKey === 'quality_check';
                            const stageKey = normalizeTrackerDeepLinkStage(mediaStageKey || step.id);
                            const isDeepLinkedStage = highlightedTrackerStage === stageKey;
                            /** Booking confirmation is informational only — no customer photo slot or "awaiting" state. */
                            const suppressEvidencePanel = step.id === 'confirmed' && !hasPhotos;
                            const evidenceGridClass = isQcEvidence
                              ? 'customer-live-evidence-grid mt-2 grid max-w-xs grid-cols-1 gap-2'
                              : 'customer-live-evidence-grid mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3';

                            return (
	                              <article
	                                key={step.id}
	                                ref={(node) => {
	                                  trackerStageCardRefs.current[stageKey] = node;
	                                }}
	                                data-tracker-stage={stageKey}
	                                className={`customer-live-step ${isDone ? 'is-done' : ''} ${isActive ? 'is-active' : ''}${suppressEvidencePanel ? ' customer-live-step--confirmation' : ''} ${
	                                  isDeepLinkedStage
	                                    ? 'ring-2 ring-amber-300/80 shadow-[0_0_0_4px_rgba(245,158,11,0.16)]'
	                                    : ''
	                                }`}
	                                aria-current={isActive ? 'step' : undefined}
	                                style={{ '--live-step-delay': `${i * 95}ms` } as React.CSSProperties}
	                              >
	                                <div className="customer-live-step-main">
                                  <div className="customer-live-step-icon">
                                    <iconify-icon icon={isDone ? 'solar:check-read-bold' : step.icon} width="17"></iconify-icon>
                                  </div>
                                  <div className="customer-live-step-copy">
                                    <div>
                                      <h3>{step.label}</h3>
                                      <span>{statusLabel}</span>
                                    </div>
	                                    <p>{step.sub}</p>
	                                  </div>
	                                  <div className="customer-live-step-time">{step.time}</div>
	                                </div>

	                                {suppressEvidencePanel ? (
	                                  <div className="customer-live-confirm-summary" role="region" aria-label="Booking confirmation details">
	                                    <p className="customer-live-confirm-summary-lead">{caption || step.detail}</p>
	                                    <dl className="customer-live-confirm-summary-grid">
	                                      <div className="customer-live-confirm-summary-tile">
	                                        <dt>Service</dt>
	                                        <dd>{serviceTitle}</dd>
	                                      </div>
	                                      <div className="customer-live-confirm-summary-tile">
	                                        <dt>Vehicle</dt>
	                                        <dd>{vehicleTitle}</dd>
	                                        {vehicleMeta && vehicleMeta !== 'Vehicle profile syncing' ? (
	                                          <dd className="customer-live-confirm-summary-meta">{vehicleMeta}</dd>
	                                        ) : null}
	                                      </div>
	                                      <div className="customer-live-confirm-summary-tile">
	                                        <dt>Schedule</dt>
	                                        <dd>
	                                          {[
	                                            activeBooking?.bookingDate || (activeBooking as any)?.date,
	                                            activeBooking?.bookingTime || (activeBooking as any)?.time,
	                                          ]
	                                            .map((x) => String(x || '').trim())
	                                            .filter(Boolean)
	                                            .join(' · ') || 'We will remind you before your slot'}
	                                        </dd>
	                                      </div>
	                                      <div className="customer-live-confirm-summary-tile">
	                                        <dt>Reference</dt>
	                                        <dd className="customer-live-confirm-summary-ref">{referenceLabel}</dd>
	                                      </div>
	                                    </dl>
	                                    <p className="customer-live-confirm-summary-foot">
	                                      Bring your reference to reception for a quick check-in.
	                                    </p>
	                                  </div>
	                                ) : (hasPhotos || isDone || isActive) ? (
	                                  <div className="customer-live-step-evidence">
	                                    <div className="customer-live-evidence-meta">
	                                      <span>{isQcEvidence ? 'QC Form' : 'Customer Evidence'}</span>
	                                      <strong>
                                        {hasPhotos
                                          ? isQcEvidence
                                            ? '1 photo'
                                            : `${shots.length} photo${shots.length === 1 ? '' : 's'}`
                                          : isActive
                                            ? 'Upload pending'
                                            : 'Awaiting photo'}
                                      </strong>
	                                    </div>
	                                    <p>{caption || (hasPhotos ? 'Vehicle photos received.' : step.detail)}</p>
	                                    {hasPhotos ? (
                                      <div className={evidenceGridClass}>
                                        {shots.map((shot, shotIdx) => (
                                          <div key={shot.label} className="min-w-0">
                                            <p className="text-[10px] font-semibold text-slate-500 truncate mb-1">{shot.label}</p>
                                            <button
                                              type="button"
                                              className="customer-live-evidence-thumb cursor-zoom-in"
                                              aria-label={`${step.label} — ${shot.label} — enlarge`}
                                              onClick={() =>
                                                setTrackerEvidenceLightbox({
                                                  stepTitle: step.label,
                                                  items: shots.map((x) => ({ url: x.url, label: x.label })),
                                                  index: shotIdx,
                                                })
                                              }
                                            >
                                              <img src={toCloudinaryEvidenceThumbUrl(shot.url, thumbDpr)} alt="" />
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <div className="customer-live-photo-placeholder">
                                        <iconify-icon icon="solar:camera-minimalistic-bold" width="18"></iconify-icon>
                                        <span>Awaiting photo</span>
                                      </div>
                                    )}
                                  </div>
	                                ) : null}
                              </article>
                            );
                          })}
                        </div>

                        <div className="customer-live-footer">
                          <span>
                            <iconify-icon icon="solar:shield-star-bold" width="14"></iconify-icon>
                            {trackingCompleted ? 'Service history' : 'QC verified live tracker'}
                          </span>
                          <strong>{pct}% complete</strong>
                        </div>
                      </div>
                    </section>
                  );
                })()}



                {/* Your Vehicles */}
                <section className="customer-home-section customer-garage-section rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-[0_12px_40px_-32px_rgba(15,23,42,0.28)] sm:p-5">
                  <div className="customer-section-header mb-4 flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <p className="text-[11px] font-bold tracking-[0.08em] text-slate-500">Garage</p>
                      <h2 className="mt-1 text-lg font-semibold tracking-tight text-slate-900">Your Garage</h2>
                    </div>
                    <motion.button
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setAddVehicleOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-700 ring-1 ring-blue-100 transition-colors hover:bg-blue-100 cursor-pointer"
                    >
                      <iconify-icon icon="solar:add-circle-linear"></iconify-icon>
                      Add Vehicle
                    </motion.button>
                  </div>

                  <div className={`customer-garage-layout grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(280px,320px)] 2xl:grid-cols-[minmax(0,1fr)_minmax(292px,328px)] ${vehicles.length === 0 ? 'customer-garage-layout--empty xl:items-stretch' : 'xl:items-start'}`}>
                    <div className={`customer-garage-grid-column min-w-0 ${vehicles.length === 0 ? 'customer-garage-grid-column--empty h-full flex flex-col' : ''}`}>
                  <AnimatePresence mode="wait">
                    {vehicles.length === 0 ? (
	                    <motion.div
                        key="customer-garage-empty-state"
                        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                        className="customer-garage-empty-state rounded-3xl overflow-hidden flex-1 flex flex-col h-full"
                      >
	                      <div className="customer-garage-empty-state-content relative flex flex-1 flex-col items-center justify-center text-center px-6 py-8 sm:px-8 overflow-hidden w-full h-full">
	                        <div className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-blue-300/45 to-transparent" aria-hidden />
	                        <div className="relative z-10 mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-blue-200/60 bg-gradient-to-br from-white to-blue-100 text-blue-600 shadow-[0_12px_28px_-22px_rgba(37,99,235,0.35),inset_0_1px_0_rgba(255,255,255,0.9)]">
	                          <span className="absolute inset-1 rounded-[14px] border border-white/70" aria-hidden />
	                          <iconify-icon icon="solar:garage-bold" width="27" className="relative"></iconify-icon>
	                        </div>
	                        <h3 className="text-slate-950 font-black text-[18px] mb-2">Set Up Your Garage</h3>
	                        <p className="text-slate-500 text-[13px] font-medium mb-5 max-w-[330px] leading-relaxed">
	                          Add your first vehicle to unlock faster bookings, service history, and live tracking.
	                        </p>
	                        {/* Steps hint */}
	                        <div className="flex flex-wrap items-center justify-center gap-2 mb-5">
	                          {['Add Vehicle', 'Book Service', 'Track Live'].map((s, i) => (
	                            <div key={s} className="flex items-center gap-2">
	                              <div
	                                className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]"
	                                style={i === 0
	                                  ? {
	                                    background: 'linear-gradient(135deg, rgba(239,246,255,0.96), rgba(219,234,254,0.88))',
	                                    border: '1px solid rgba(37,99,235,0.22)',
	                                    boxShadow: '0 12px 28px -24px rgba(37,99,235,0.35), inset 0 1px 0 rgba(255,255,255,0.72)',
	                                  }
	                                  : {
	                                    background: 'rgba(255,255,255,0.82)',
	                                    border: '1px solid rgba(203,213,225,0.72)',
	                                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.7)',
	                                  }}
	                              >
	                                <span
	                                  className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-black"
	                                  style={i === 0 ? { background: '#2563eb', color: '#ffffff' } : { background: '#f1f5f9', color: '#64748b' }}
	                                >
	                                  {i + 1}
	                                </span>
	                                <span className="text-[11px] font-semibold" style={{ color: i === 0 ? '#1d4ed8' : '#64748b' }}>{s}</span>
	                              </div>
	                              {i < 2 && <iconify-icon icon="solar:arrow-right-bold" width="12" style={{ color: '#94a3b8' }}></iconify-icon>}
	                            </div>
	                          ))}
	                        </div>
	                        <motion.button
                            type="button"
	                          whileTap={{ scale: 0.98 }}
	                          onClick={() => setAddVehicleOpen(true)}
	                          className="customer-garage-empty-cta relative flex items-center gap-2 rounded-2xl px-6 py-3 text-[14px] font-bold text-white transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 cursor-pointer"
	                        >
	                          <iconify-icon icon="solar:add-circle-bold" width="18"></iconify-icon>
	                          Set Up My Garage
	                        </motion.button>
	                      </div>
	                    </motion.div>
                  ) : (
                    <div className="customer-garage-grid relative grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      <AnimatePresence mode="popLayout">
                      {vehicles.map((v, i) => {
                        const theme = getVehicleCardTheme(v.color, v.standardColor);
                        const vehicleKey = String(v._id || v.id || v.plate || i);
                        const isRecentlyAdded = recentlyAddedId === String(v._id || v.id);
                        const isRecentlyEdited = recentlyEditedId === String(v._id || v.id);
                        const isDeleteConfirmOpen = deleteConfirmId === String(v._id || v.id) || deleteConfirmIdx === i;
                        const isDeleting = deletingVehicleId === String(v._id || v.id);

                        return (
                          <motion.div
                            key={vehicleKey}
                            layout
                            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -6 }}
                            transition={prefersReducedMotion ? { duration: 0.1 } : {
                              duration: 0.32,
                              ease: [0.22, 1, 0.36, 1],
                              layout: { type: 'spring', damping: 28, stiffness: 350 },
                            }}
                            className={`customer-garage-card overflow-hidden flex flex-col group ${isRecentlyAdded ? 'customer-garage-card--just-added' : ''} ${isRecentlyEdited ? 'customer-garage-card--just-edited' : ''}`}
                            style={{
                              '--vehicle-accent': theme.from,
                              '--vehicle-accent-strong': theme.to,
                              '--vehicle-accent-glow': theme.glow,
                              '--vehicle-accent-border': theme.border,
                              '--vehicle-card-tint': theme.tint,
                              '--vehicle-header-base-from': theme.headerBaseFrom,
                              '--vehicle-header-base-to': theme.headerBaseTo,
                              '--vehicle-header-from-strength': `${theme.headerFromStrength}%`,
                              '--vehicle-header-to-strength': `${theme.headerToStrength}%`,
                              '--vehicle-glow-layer-opacity': theme.glowLayerOpacity,
                              '--vehicle-badge-tint-strength': `${theme.badgeTintStrength}%`,
                              '--vehicle-decoration-opacity': theme.decorationOpacity,
                            } as React.CSSProperties}
                          >
                            <div className="customer-garage-card-frame">
                            {/* ── Card Banner ── */}
                            <div
                              className={`customer-garage-card-banner relative flex items-center justify-center overflow-hidden transition-[height] duration-200 ease-out ${isDeleteConfirmOpen ? 'h-[8.25rem]' : 'h-[6.75rem]'}`}
                              style={{ background: `linear-gradient(135deg, ${theme.from}e6 0%, ${theme.to}d9 100%)` }}
                            >
                              {/* Decorative circles */}
                              <div className="absolute -top-6 -right-6 w-32 h-32 rounded-full opacity-20" style={{ background: 'rgba(255,255,255,0.3)' }}></div>
                              <div className="absolute -bottom-8 -left-8 w-28 h-28 rounded-full opacity-10" style={{ background: 'rgba(255,255,255,0.4)' }}></div>
	                              {/* Car silhouette — bundled side-profile SVG per body type */}
	                              <div className="customer-garage-card-banner-icon customer-garage-vehicle-visual relative z-[3] flex flex-col items-center justify-center">
	                                <CustomerGarageVehicleSilhouette type={v.type} color={v.standardColor || v.color} />
	                              </div>
                              {/* Edit pencil — top-left */}
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.92 }}
                                onClick={() => openEditVehicle(v, i)}
                                className="absolute top-3 left-3 w-7 h-7 rounded-full flex items-center justify-center transition-all cursor-pointer"
                                style={{ background: 'rgba(255,255,255,0.28)', backdropFilter: 'blur(14px) saturate(170%)', WebkitBackdropFilter: 'blur(14px) saturate(170%)', border: '1px solid rgba(255,255,255,0.42)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.42), 0 10px 28px -20px rgba(15,23,42,0.45)' }}
                                title="Edit vehicle"
                              >
                                <iconify-icon icon="solar:pen-bold" width="13" style={{ color: theme.text }}></iconify-icon>
                              </motion.button>
                              {/* Delete button — top-right */}
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.92 }}
                                onClick={() => {
                                  setDeleteConfirmIdx(i);
                                  setDeleteConfirmId(String(v._id || v.id));
                                }}
                                className="absolute top-3 right-3 w-7 h-7 rounded-full flex items-center justify-center transition-all cursor-pointer"
                                style={{ background: 'rgba(255,255,255,0.28)', backdropFilter: 'blur(14px) saturate(170%)', WebkitBackdropFilter: 'blur(14px) saturate(170%)', border: '1px solid rgba(255,255,255,0.42)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.42), 0 10px 28px -20px rgba(15,23,42,0.45)' }}
                                title="Delete vehicle"
                              >
                                <iconify-icon icon="solar:trash-bin-minimalistic-bold" width="13" style={{ color: theme.text }}></iconify-icon>
                              </motion.button>
                              {/* Plate number bottom-left */}
                              <div className="customer-garage-plate-badge absolute bottom-3 left-3 bg-white/78 backdrop-blur-xl border border-white/70 px-2.5 py-1 rounded-xl text-xs font-bold text-slate-800 tracking-widest shadow-[0_12px_28px_-20px_rgba(15,23,42,0.45),inset_0_1px_0_rgba(255,255,255,0.8)]">
                                {v.plate}
                              </div>
                              {/* Type badge bottom-right */}
                              {v.type && (
                                <div className="customer-garage-type-badge absolute bottom-3 right-3 px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase"
                                  style={{ background: 'rgba(255,255,255,0.28)', color: theme.text, backdropFilter: 'blur(14px) saturate(170%)', WebkitBackdropFilter: 'blur(14px) saturate(170%)', border: '1px solid rgba(255,255,255,0.42)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.42), 0 10px 28px -22px rgba(15,23,42,0.45)' }}>
                                  {v.type}
                                </div>
                              )}

                              {/* ── Delete Confirm Overlay ── */}
                              <AnimatePresence>
                                {isDeleteConfirmOpen && (
                                  <motion.div
                                    key="delete-overlay"
                                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                                    transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                                    className="absolute inset-0 flex flex-col items-center justify-center z-20"
                                    style={{
                                      background: 'rgba(15,10,10,0.74)',
                                      backdropFilter: 'blur(10px)',
                                      WebkitBackdropFilter: 'blur(10px)',
                                    }}
                                  >
                                    <motion.div
                                      initial={prefersReducedMotion ? { y: 0 } : { y: 8 }}
                                      animate={{ y: 0 }}
                                      exit={prefersReducedMotion ? { y: 0 } : { y: 8 }}
                                      transition={{ duration: 0.18, ease: [0.4, 0, 0.2, 1] }}
                                      className="flex w-full flex-col items-center gap-3.5 px-5 py-1"
                                    >
                                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ background: 'rgba(239,68,68,0.2)', border: '1px solid rgba(239,68,68,0.4)' }}>
                                        <iconify-icon icon="solar:trash-bin-minimalistic-bold" width="20" style={{ color: '#f87171' }}></iconify-icon>
                                      </div>
                                      <p className="text-white text-[13px] font-semibold text-center leading-snug">Remove <span style={{ color: '#f87171' }}>{v.plate}</span>?</p>
                                      <div className="flex w-full items-center justify-center gap-4">
                                        <motion.button
                                          type="button"
                                          disabled={Boolean(deletingVehicleId)}
                                          whileTap={{ scale: 0.98 }}
                                          onClick={() => {
                                            setDeleteConfirmIdx(-1);
                                            setDeleteConfirmId(null);
                                          }}
                                          className="inline-flex min-h-10 min-w-20 items-center justify-center rounded-lg px-4 py-2 text-xs font-semibold text-white transition-all disabled:opacity-50 cursor-pointer"
                                          style={{ background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)' }}
                                        >
                                          Cancel
                                        </motion.button>
                                        <motion.button
                                          type="button"
                                          disabled={Boolean(deletingVehicleId)}
                                          whileTap={{ scale: 0.98 }}
                                          onClick={() => void deleteVehicle(i)}
                                          className="inline-flex min-h-10 min-w-20 items-center justify-center rounded-lg px-4 py-2 text-xs font-bold text-white transition-all disabled:opacity-75 cursor-pointer"
                                          style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)', boxShadow: '0 2px 12px rgba(239,68,68,0.4)' }}
                                        >
                                          {isDeleting ? (
                                            <span className="flex items-center justify-center gap-1.5">
                                              <svg className="animate-spin h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none">
                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                                              </svg>
                                              <span>Deleting...</span>
                                            </span>
                                          ) : (
                                            'Delete'
                                          )}
                                        </motion.button>
                                      </div>
                                    </motion.div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>

                            {/* ── Card Body ── */}
                            <div className="customer-garage-card-body flex flex-col p-3.5">
                              <h3 className="font-bold text-[15px] text-slate-900 leading-tight">{v.name}</h3>
                              <div className="flex items-center gap-1.5 mt-1">
                                <div className="customer-garage-color-dot w-3 h-3 rounded-full border border-slate-200 shadow-sm" style={{ background: theme.border }}></div>
                                <p className="text-xs text-slate-400">{v.color || 'Not specified'}</p>
                              </div>

                              {/* Actions */}
                              <div className="customer-garage-actions mt-3 grid grid-cols-2 gap-2 pt-3">
	                                <motion.button
	                                  type="button"
	                                  whileTap={{ scale: 0.98 }}
	                                  onClick={() => openBookingModal(v)}
                                    className="customer-garage-book-button flex min-h-10 items-center justify-center gap-1.5 px-2 py-2 font-medium text-white transition-all hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 cursor-pointer"
                                  >
                                    <iconify-icon icon="solar:calendar-add-linear" width="16"></iconify-icon>
                                    <span className="text-[11px] font-semibold text-center leading-tight">Book Service</span>
                                  </motion.button>
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.98 }}
                                    onClick={() => openVehicleHistory(v)}
                                    className="flex min-h-10 items-center justify-center gap-1.5 px-2 py-2 text-slate-500 transition-colors hover:text-slate-700 cursor-pointer"
                                  >
                                    <iconify-icon icon="solar:history-linear" width="16"></iconify-icon>
                                    <span className="text-[11px] font-semibold text-center leading-tight">History</span>
                                  </motion.button>
                              </div>
                            </div>
                            </div>
                          </motion.div>
                        );
                      })}
                      {vehicles.length < 3 && (
                        <motion.button
                          key="customer-garage-add-card-slot"
                          layout
                          type="button"
                          whileTap={{ scale: 0.98 }}
                          transition={prefersReducedMotion ? { duration: 0.1 } : {
                            layout: { type: 'spring', damping: 28, stiffness: 350 },
                          }}
                          onClick={() => setAddVehicleOpen(true)}
                          className="customer-garage-add-card flex h-full min-h-0 w-full cursor-pointer flex-col overflow-hidden text-left transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                        >
                          <div className="relative flex h-[6.75rem] items-center justify-center">
                            <iconify-icon
                              icon="solar:add-circle-linear"
                              width="48"
                              style={{ color: '#94a3b8' }}
                            ></iconify-icon>
                          </div>
                          <div className="flex flex-1 flex-col items-center justify-center px-4 pb-4 pt-2 text-center">
                            <p className="text-[15px] font-semibold text-slate-700">Add a Vehicle</p>
                            <p className="mt-1 max-w-[200px] text-xs leading-relaxed text-slate-400">
                              Register another car to your garage
                            </p>
                            <div className="mt-2 min-h-10 w-full" aria-hidden="true" />
                          </div>
                        </motion.button>
                      )}
                      </AnimatePresence>
                    </div>
                  )}
                  </AnimatePresence>
                    </div>

                    <aside className="customer-garage-rail grid h-fit content-start items-start gap-3 self-start lg:grid-cols-2 xl:grid-cols-1">
                      <div className="customer-side-card customer-recommendation-card relative overflow-hidden p-4">
                        <div className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-blue-100/80 blur-3xl" />
                        <AnimatePresence initial={false} mode="wait">
                          <motion.div
                            key={recommendedPackage?.id || 'recommendation-fallback'}
                            className="relative transform-gpu"
                            initial={prefersReducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, y: 12, scale: 0.985, filter: 'blur(5px)' }}
                            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                            exit={prefersReducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, y: -8, scale: 0.99, filter: 'blur(4px)' }}
                            transition={prefersReducedMotion
                              ? { duration: 0.15 }
                              : { duration: 0.48, ease: [0.22, 1, 0.36, 1] }}
                            style={{ willChange: 'transform, opacity, filter' }}
                          >
                          <div className="mb-2.5 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Recommended for You</p>
                              <h3 className="mt-0.5 text-[15px] font-black tracking-tight text-slate-950">
                                {recommendedPackage?.name || 'SPF protection packages'}
                              </h3>
                            </div>
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-blue-100">
                              <iconify-icon icon="solar:shield-star-bold" width="17"></iconify-icon>
                            </div>
                          </div>
                          <p className="text-xs leading-relaxed text-slate-600">Ready to protect your ride?</p>
                          <ul className="customer-recommendation-benefits mt-2.5">
                            {[
                              'Paint-safe prep and inspection',
                              'Premium protection consultation',
                              'Priority-ready booking handoff',
                            ].map((item) => (
                              <li key={item}>
                                <iconify-icon icon="solar:check-circle-bold" width="13"></iconify-icon>
                                <span>{item}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="mt-2.5 rounded-2xl bg-slate-50/90 p-2.5 ring-1 ring-slate-100">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                                  From · {recommendationVehicleLabel}
                                </p>
	                                <p className="mt-0.5 text-[21px] font-bold tracking-tight text-blue-600">
                                  {recommendedPackage ? `₱${recommendedPackage.price.toLocaleString()}` : 'See pricing'}
                                </p>
                              </div>
                              <span className="customer-recommendation-badge inline-flex w-auto shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[10px] font-bold leading-none text-blue-700 shadow-sm ring-1 ring-blue-100">
                                {recommendationBadge}
                              </span>
                            </div>
                            {recommendedPackage?.duration && (
                              <p className="mt-1 text-xs font-medium text-slate-500">{recommendedPackage.duration}</p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => nav('services')}
	                            className="customer-recommendation-service-button mt-2.5 inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition-all hover:-translate-y-0.5 hover:bg-blue-700"
                          >
                            View Services
                            <iconify-icon icon="solar:arrow-right-linear" width="17"></iconify-icon>
                          </button>
                          </motion.div>
                        </AnimatePresence>
                      </div>

                      <div className="customer-side-card customer-quick-actions-card p-4">
                        <div className="mb-3 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Shortcuts</p>
                            <h3 className="mt-0.5 text-sm font-black tracking-tight text-slate-900">Quick Actions</h3>
                          </div>
                          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-50 text-slate-600 ring-1 ring-slate-100">
                            <iconify-icon icon="solar:bolt-circle-bold" width="17"></iconify-icon>
                          </div>
                        </div>
                        <div className="grid gap-2">
                          {[
                            { label: 'Book a Service', icon: 'solar:calendar-add-linear', onClick: () => void openBookingModal() },
                            { label: 'Explore Services', icon: 'solar:tag-price-linear', onClick: () => nav('services') },
                          ].map((action) => (
                            <button
                              key={action.label}
                              type="button"
                              onClick={action.onClick}
                              className="customer-quick-action group flex min-h-11 items-center justify-between px-3 py-2 text-left transition-all"
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white text-blue-600 shadow-sm ring-1 ring-slate-100 transition-colors group-hover:ring-blue-100">
                                  <iconify-icon icon={action.icon} width="14"></iconify-icon>
                                </span>
                                <span className="truncate text-[13px] font-bold text-slate-800 group-hover:text-blue-800">{action.label}</span>
                              </span>
                              <iconify-icon icon="solar:alt-arrow-right-linear" width="15" className="text-slate-300 transition-colors group-hover:text-blue-500"></iconify-icon>
                            </button>
                          ))}
                        </div>
                      </div>
                    </aside>
                  </div>
                </section>

              </div>
            )}

          </main>
        </div>
      </div>
	      {/* ── First-Time Onboarding Modal ── */}
	      {showOnboarding && (
	        <div
	          className="customer-modal-layer fixed inset-0 z-[110] flex items-center justify-center p-4"
	          style={{ backgroundColor: 'rgba(3,7,18,0.48)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)' }}
	        >
	          <div
	            className="customer-modal-panel w-full max-w-md overflow-hidden rounded-[28px] border text-white shadow-2xl"
	            style={{
	              background: 'rgba(8,13,24,0.92)',
	              borderColor: 'rgba(251,191,36,0.16)',
	              boxShadow: '0 32px 100px -42px rgba(0,0,0,0.95), 0 0 54px -36px rgba(245,158,11,0.9), inset 0 1px 0 rgba(255,255,255,0.08)',
	              backdropFilter: 'blur(24px)',
	              WebkitBackdropFilter: 'blur(24px)',
	            }}
	          >

	            {/* Header banner */}
	            <div className="relative overflow-hidden px-8 pb-10 pt-8 text-center" style={{ background: 'linear-gradient(135deg, #070A12 0%, #101827 48%, #1f2937 100%)' }}>
	              <div className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-amber-200/35 to-transparent" aria-hidden />
	              <div className="absolute -left-12 -top-14 h-44 w-44 rounded-full opacity-25 blur-3xl" style={{ background: '#f59e0b' }} aria-hidden />
	              <div className="absolute -right-16 -bottom-16 h-48 w-48 rounded-full opacity-[0.18] blur-3xl" style={{ background: '#e86f1e' }} aria-hidden />
	              {/* Brand logo — no glass frame, image only */}
	              <div className="relative z-10 mx-auto mb-4 flex justify-center">
	                <img
	                  src="/images/autospf-logo.png"
                  alt="AutoSPF+"
	                  className="h-16 w-auto max-w-[200px] object-contain"
	                />
	              </div>
	              <h2 className="relative z-10 mb-1 text-[22px] font-black tracking-tight text-white">Welcome to AutoSPF+</h2>
	              <p className="relative z-10 text-[13px] font-medium text-slate-300">Let’s set up your premium garage experience.</p>
	            </div>

	            {/* Steps */}
	            <div className="space-y-3 px-6 py-6">

	              {/* Step 1 — Active */}
	              <div
	                className="flex items-start gap-4 rounded-2xl border p-4"
	                style={{
	                  background: 'linear-gradient(135deg, rgba(245,158,11,0.16), rgba(232,111,30,0.08))',
	                  borderColor: 'rgba(251,191,36,0.42)',
	                  boxShadow: '0 18px 42px -32px rgba(245,158,11,0.85), inset 0 1px 0 rgba(255,255,255,0.08)',
	                }}
	              >
	                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[14px] font-black" style={{ background: 'linear-gradient(135deg, #fde68a, #f59e0b 58%, #e86f1e)', color: '#070A12', boxShadow: '0 12px 26px -18px rgba(245,158,11,0.9)' }}>1</div>
	                <div className="flex-1">
	                  <p className="text-[14px] font-bold text-white">Add Your Vehicle</p>
	                  <p className="mt-0.5 text-[12px] leading-relaxed text-slate-400">Register your car so we can pre-fill it when you book a service.</p>
	                </div>
	                <iconify-icon icon="solar:arrow-right-bold" width="18" style={{ color: '#fbbf24', marginTop: '10px', flexShrink: 0 }}></iconify-icon>
	              </div>

	              {/* Connector */}
	              <div className="flex items-center gap-3 px-2">
	                <div className="ml-[28px] h-6 w-[1px]" style={{ background: 'linear-gradient(to bottom, rgba(245,158,11,0.72), rgba(148,163,184,0.18))' }} />
	              </div>

	              {/* Step 2 — Locked */}
	              <div className="flex items-start gap-4 rounded-2xl border border-white/10 bg-white/[0.035] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
	                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-[14px] font-black text-slate-500 ring-1 ring-white/10">2</div>
	                <div className="flex-1">
	                  <p className="text-[14px] font-bold text-slate-400">Book a Service</p>
	                  <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500">Choose a service — your vehicle info auto-fills instantly.</p>
	                </div>
	                <iconify-icon icon="solar:lock-keyhole-bold" width="16" style={{ color: '#64748b', marginTop: '12px', flexShrink: 0 }}></iconify-icon>
	              </div>

	              {/* Connector */}
	              <div className="flex items-center gap-3 px-2">
	                <div className="ml-[28px] h-6 w-[1px]" style={{ background: 'rgba(148,163,184,0.18)' }} />
	              </div>

	              {/* Step 3 — Locked */}
	              <div className="flex items-start gap-4 rounded-2xl border border-white/10 bg-white/[0.035] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
	                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-[14px] font-black text-slate-500 ring-1 ring-white/10">3</div>
	                <div className="flex-1">
	                  <p className="text-[14px] font-bold text-slate-400">Track in Real-Time</p>
	                  <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500">Watch your car's service status live on the tracker.</p>
	                </div>
	                <iconify-icon icon="solar:lock-keyhole-bold" width="16" style={{ color: '#64748b', marginTop: '12px', flexShrink: 0 }}></iconify-icon>
	              </div>
	            </div>

	            {/* CTA */}
	            <div className="px-6 pb-6 space-y-2">
	              <button
	                onClick={() => {
	                  setShowOnboarding(false);
	                  setAddVehicleOpen(true);
	                  void persistGarageOnboardingSeen();
	                }}
	                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-bold transition-all hover:-translate-y-0.5"
	                style={{
	                  background: 'linear-gradient(135deg, rgba(255,222,142,0.98), rgba(245,166,35,0.94) 45%, rgba(232,111,30,0.9))',
	                  color: '#070A12',
	                  boxShadow: '0 18px 46px -20px rgba(245,158,11,0.95), inset 0 1px 0 rgba(255,255,255,0.42)',
	                }}
	              >
	                <iconify-icon icon="solar:add-circle-bold" width="18"></iconify-icon>
	                Set Up My Garage
	              </button>
	              <button
	                onClick={() => {
	                  setShowOnboarding(false);
	                  void persistGarageOnboardingSeen();
	                }}
	                className="w-full py-2.5 text-[13px] font-medium text-slate-500 transition-colors hover:text-amber-200"
	              >
	                I’ll do this later
	              </button>
	            </div>
	          </div>
	        </div>
	      )}

	      {/* Add Vehicle Modal */}
      <AnimatePresence>
        {addVehicleOpen && (
          <motion.div
            key="customer-add-vehicle-modal-layer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="customer-modal-layer fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xl sm:p-5"
            onClick={() => {
              if (addVehiclePending) return;
              setAddVehicleOpen(false);
              setVehicleErrors({});
              setNewVehicle({ plate: '', year: '', brand: '', model: '', color: '', type: '', transmission: '', fuelType: '' });
              setNewVehicleShowColorInput(false);
            }}
          >
            <motion.div
              key="customer-add-vehicle-modal-panel"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985, y: 8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="customer-modal-panel customer-vehicle-modal customer-vehicle-modal--premium customer-add-vehicle-modal flex w-full max-w-3xl flex-col overflow-hidden rounded-[1.75rem] border-0 bg-white"
              onClick={e => e.stopPropagation()}
              style={{ maxHeight: '94vh' }}
            >

              {/* Header */}
              <div className="customer-vehicle-header flex shrink-0 items-center justify-between gap-4 border-0 px-5 py-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="customer-vehicle-header-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white">
                    <iconify-icon icon="solar:garage-bold" width="22"></iconify-icon>
                  </div>
                  <div className="min-w-0">
                    <p className="customer-vehicle-eyebrow">My garage</p>
                    <h3 className="text-lg font-bold tracking-tight text-slate-950">{location.pathname === '/customer/book' ? 'Add your vehicle' : 'Add Vehicle'}</h3>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">
                      {location.pathname === '/customer/book'
                        ? 'Tell us what you drive so we can show the correct packages and pricing.'
                        : 'Create a clean profile for faster booking.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={addVehiclePending}
                  onClick={() => {
                    if (addVehiclePending) return;
                    setAddVehicleOpen(false);
                    setVehicleErrors({});
                    setNewVehicle({ plate: '', year: '', brand: '', model: '', color: '', type: '', transmission: '', fuelType: '' });
                    setNewVehicleShowColorInput(false);
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border-0 bg-white text-slate-500 shadow-md shadow-slate-900/10 transition-all duration-200 hover:bg-slate-50 hover:text-slate-900 hover:shadow-lg disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  aria-label="Close"
                >
                  <iconify-icon icon="solar:close-circle-linear" width="18"></iconify-icon>
                </button>
              </div>

              {/* Form */}
              <form
                onSubmit={handleAddVehicleSubmit}
                className="customer-modal-scroll customer-vehicle-form min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 sm:py-6 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
                noValidate
              >

                <VehicleGarageForm
                  variant="customer-rich"
                  values={newVehicle}
                  onChange={setNewVehicle}
                  errors={vehicleErrors}
                  onClearError={(field) => setVehicleErrors((er) => ({ ...er, [field]: '' }))}
                  showCustomColorInput={newVehicleShowColorInput}
                  onShowCustomColorInput={setNewVehicleShowColorInput}
                  apiError={vehicleApiError}
                  bookingPackages={bookingPackages}
                  enableVehicleDatabase
                  experience="customer-add"
                  footerHint={
                    <>
                      {location.pathname === '/customer/book'
                        ? 'After saving, we will continue to personalized packages for this vehicle.'
                        : <>After you save, open <span className="font-semibold text-slate-800">Book</span> on your vehicle card to schedule a service with these details pre-filled.</>}
                    </>
                  }
                />

                {/* Actions */}
                <div className="customer-modal-sticky customer-vehicle-actions sticky bottom-0 -mx-5 flex flex-col gap-3 border-0 bg-white px-5 py-4 sm:-mx-6 sm:flex-row sm:px-6">
                  <motion.button
                    type="button"
                    disabled={addVehiclePending}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => {
                      if (addVehiclePending) return;
                      setAddVehicleOpen(false);
                      setVehicleErrors({});
                      setNewVehicle({ plate: '', year: '', brand: '', model: '', color: '', type: '', transmission: '', fuelType: '' });
                      setNewVehicleShowColorInput(false);
                    }}
                    className="customer-vehicle-cancel-button flex-1 rounded-2xl border border-slate-200/75 bg-white py-3 text-sm font-medium text-slate-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Cancel
                  </motion.button>
                  <motion.button
                    type="submit"
                    disabled={addVehiclePending}
                    whileTap={{ scale: 0.98 }}
                    className="customer-vehicle-btn-primary flex flex-1 items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-semibold text-white transition-all duration-200 disabled:opacity-80 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {addVehiclePending ? (
                      <span className="flex items-center justify-center gap-2">
                        <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                        </svg>
                        <span>Adding Vehicle...</span>
                      </span>
                    ) : (
                      <>
                        <iconify-icon icon="solar:add-circle-bold" width="17"></iconify-icon>
                        <span>Add Vehicle</span>
                      </>
                    )}
                  </motion.button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Book Service Modal */}
      {bookingOpen && (
        <div className="customer-modal-layer customer-booking-modal-backdrop fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/50 p-3 sm:p-5" onClick={closeBookingModal}>
          <div
            className={`customer-modal-panel customer-booking-modal flex w-full min-h-0 max-h-[94vh] flex-col overflow-hidden rounded-[1.75rem] border border-slate-200/70 bg-white shadow-2xl shadow-slate-900/10 ring-1 ring-slate-100/80 ${
              !bookingDone && bookingStep === 3
                ? 'max-w-[920px]'
                : !bookingDone && (bookingStep === 4 || bookingStep === 5 || bookingStep === 6)
                  ? 'max-w-4xl'
                  : 'max-w-3xl'
            } ${!bookingDone && bookingStep === 1 ? 'customer-booking-modal--service' : ''} ${!bookingDone && bookingStep === 3 ? 'customer-booking-modal--schedule' : ''} ${!bookingDone && bookingStep === 6 ? 'customer-booking-modal--payment' : ''}`}
            onClick={e => e.stopPropagation()}
            style={{
              animation: 'customerModalPanelIn .18s cubic-bezier(0.22,1,0.36,1) both',
            }}
          >

            {/* Header - hidden when success screen is active (hero fills the top) */}
            {!bookingDone && (
              <div className="customer-booking-header flex shrink-0 items-center justify-between gap-4 border-0 px-5 py-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-sky-500 text-white shadow-lg shadow-blue-600/20">
                    <iconify-icon icon="solar:calendar-add-bold" width="20"></iconify-icon>
                  </div>
                  <div className="min-w-0">
                    <div className="text-base font-bold text-slate-900">Book a Service</div>
                    <div className="mt-0.5 text-xs font-medium text-slate-500">
                      Step {bookingStep} of 6 · {
                        bookingStep === 1 ? 'Choose Service' :
                        bookingStep === 2 ? 'Your Details' :
                        bookingStep === 3 ? 'Pick Date & Time' :
                        bookingStep === 4 ? 'Review Booking' :
                        bookingStep === 5 ? 'Terms & Conditions' :
                        'GCash Downpayment'
                      }
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full border-0 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 shadow-sm shadow-blue-600/12">
                        <iconify-icon icon="solar:wallet-money-bold" width="11"></iconify-icon>
                        Transparent pricing
                      </span>
                    </div>
                  </div>
                </div>
                {!bookingSubmitting && (
                  <button
                    onClick={closeBookingModal}
                    aria-label="Close"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 shadow-sm transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-600 hover:shadow"
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <line x1="2" y1="2" x2="12" y2="12" />
                      <line x1="12" y1="2" x2="2" y2="12" />
                    </svg>
                  </button>
                )}
              </div>
            )}

            {/* Progress bar */}
            {!bookingDone && (
              <div className={`shrink-0 border-0 border-t border-slate-100 bg-slate-50/90 ${bookingStep === 3 ? 'px-4 py-2 sm:px-5' : 'px-5 py-3 sm:px-6'}`}>
                <div className={`grid grid-cols-6 ${bookingStep === 3 ? 'gap-1' : 'gap-1.5'}`} aria-label={`Booking step ${bookingStep} of 6`}>
                  {Array.from({ length: 6 }, (_, index) => {
                    const stepNumber = index + 1;
                    const isCompleted = stepNumber < bookingStep;
                    const isActive = stepNumber === bookingStep;
                    return (
                      <div
                        key={index}
                        className={`${bookingStep === 3 ? 'h-1' : 'h-1.5'} rounded-full transition-all duration-300`}
                        style={{
                          background: isCompleted ? CUSTOMER_UI.success : isActive ? CUSTOMER_UI.primary : '#DBEAFE',
                          boxShadow: isCompleted
                            ? '0 4px 12px rgba(16,185,129,0.28)'
                            : isActive
                              ? '0 4px 12px rgba(37,99,235,0.35)'
                              : 'none',
                        }}
                      />
                    );
                  })}
                </div>
                <div className={`${bookingStep === 3 ? 'mt-1.5' : 'mt-2'} hidden grid-cols-6 gap-1.5 sm:grid`}>
                  {['Service', 'Details', 'Schedule', 'Review', 'Terms', 'Payment'].map((label, index) => {
                    const stepNumber = index + 1;
                    return (
                      <span
                        key={label}
                        className={`truncate text-center ${bookingStep === 3 ? 'text-[9px]' : 'text-[10px]'} font-bold ${stepNumber === bookingStep ? 'text-blue-700' : stepNumber < bookingStep ? 'text-emerald-600' : 'text-slate-300'}`}
                        >
                        {label}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Body */}
            <div
              ref={bookingBodyRef}
              className={`customer-modal-scroll booking-body min-h-0 flex-1 overflow-y-auto overscroll-contain ${!bookingDone && bookingStep === 3 ? 'booking-body--schedule' : ''}`}
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              <style dangerouslySetInnerHTML={{ __html: `.booking-body::-webkit-scrollbar { display: none; } @keyframes spin { to { transform: rotate(360deg); } }` }} />
              {bookingDone ? (
                /* ── Success Receipt — Premium Dark Luxury ── */
                <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>

                  {/* Hero Header */}
                  <div style={{ background: 'linear-gradient(135deg,#0f172a 0%,#1e293b 60%,#0f172a 100%)', padding: '32px 24px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', overflow: 'hidden' }}>
                    {/* Decorative rings */}
                    <div style={{ position: 'absolute', top: -40, right: -40, width: 140, height: 140, borderRadius: '50%', border: '1px solid rgba(245,158,11,0.12)' }} />
                    <div style={{ position: 'absolute', bottom: -30, left: -30, width: 100, height: 100, borderRadius: '50%', border: '1px solid rgba(245,158,11,0.08)' }} />

                    {/* Animated check badge */}
                    <div style={{ position: 'relative', marginBottom: 14 }}>
                      <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'linear-gradient(135deg,#16a34a,#15803d)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 0 8px rgba(22,163,74,0.15), 0 8px 24px rgba(22,163,74,0.3)' }}>
                        <iconify-icon icon="solar:check-circle-bold" width="34" style={{ color: '#fff' }}></iconify-icon>
                      </div>
                      {/* Gold ring pulse */}
                      <div style={{ position: 'absolute', inset: -6, borderRadius: '50%', border: '2px solid rgba(245,158,11,0.4)', animation: 'ping 1.5s ease-out 1' }} />
                    </div>

                    <p style={{ fontSize: 18, fontWeight: 800, color: '#fff', margin: 0, letterSpacing: '-0.02em' }}>Booking Confirmed!</p>
                    <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', margin: '4px 0 0', fontWeight: 500 }}>We will confirm within 1–3 minutes</p>

                    {/* Status pill */}
                    <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.25)', borderRadius: 999, padding: '5px 14px' }}>
                      <div style={{ width: 6, height: 6, borderRadius: '50%', background: '#f59e0b', animation: 'pulse 2s infinite' }} />
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#f59e0b', letterSpacing: '0.04em', textTransform: 'uppercase' }}>Pending Confirmation</span>
                    </div>
                  </div>

                  {/* Receipt Body */}
                  <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px 20px', background: '#fff' }}>

                    {/* Schedule Card */}
                    <div style={{ border: '1px solid #f1f5f9', borderRadius: 14, overflow: 'hidden', marginBottom: 10 }}>
                      <div style={{ background: '#f8fafc', padding: '7px 14px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <iconify-icon icon="solar:calendar-bold" width="12" style={{ color: '#94a3b8' }}></iconify-icon>
                        <p style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>Schedule</p>
                      </div>
                      <div>
                        {[
                          { icon: 'solar:calendar-date-bold', label: 'Date', value: bookingForm.date ? new Date(bookingForm.date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '—' },
                          { icon: 'solar:clock-circle-bold', label: 'Time', value: bookingForm.time || '—' },
                        ].map(({ icon, label, value }) => (
                          <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: '1px solid #f8fafc' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                              <iconify-icon icon={icon} width="13" style={{ color: '#94a3b8' }}></iconify-icon>
                              <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 500 }}>{label}</span>
                            </div>
                            <span style={{ fontSize: 12, fontWeight: 700, color: '#111827', textAlign: 'right', maxWidth: '60%' }}>{value}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Vehicle Card */}
                    <div style={{ border: '1px solid #f1f5f9', borderRadius: 14, overflow: 'hidden', marginBottom: 10 }}>
                      <div style={{ background: '#f8fafc', padding: '7px 14px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <iconify-icon icon="solar:car-bold" width="12" style={{ color: '#94a3b8' }}></iconify-icon>
                        <p style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>Vehicle</p>
                      </div>
                      <div>
                        {[
                          { icon: 'solar:user-bold', label: 'Owner', value: user?.name || '—' },
                          { icon: 'solar:tag-bold', label: 'Plate number', value: formatPlateDisplay(bookingForm.vehiclePlate) },
                          { icon: 'solar:car-bold', label: 'Brand & model', value: formatVehicleMakeModelDisplay(bookingForm.vehicleMake, bookingForm.vehicleModel) },
                          {
                            icon: 'solar:calendar-date-bold',
                            label: 'Year',
                            value: (bookingForm.vehicleYear || '').trim() || '—',
                          },
                          {
                            icon: 'solar:clipboard-list-bold',
                            label: 'Vehicle type',
                            value: (bookingForm.vehicleCategory || '').trim()
                              ? formatTitleCaseDisplay(bookingForm.vehicleCategory)
                              : '—',
                          },
                          {
                            icon: 'solar:palette-bold',
                            label: 'Color',
                            value: (bookingForm.vehicleColor || '').trim()
                              ? formatTitleCaseDisplay(bookingForm.vehicleColor)
                              : '—',
                          },
                          {
                            icon: 'solar:settings-bold',
                            label: 'Transmission',
                            value: (bookingForm.vehicleTransmission || '').trim()
                              ? formatTitleCaseDisplay(bookingForm.vehicleTransmission)
                              : '—',
                          },
                          {
                            icon: 'solar:gas-station-bold',
                            label: 'Fuel type',
                            value: (bookingForm.vehicleFuelType || '').trim()
                              ? formatTitleCaseDisplay(bookingForm.vehicleFuelType)
                              : '—',
                          },
                        ].map(({ icon, label, value }) => (
                          <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: '1px solid #f8fafc' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                              <iconify-icon icon={icon} width="13" style={{ color: '#94a3b8' }}></iconify-icon>
                              <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 500 }}>{label}</span>
                            </div>
                            <span style={{ fontSize: 12, fontWeight: 700, color: '#111827' }}>{value}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Service + Price Banner */}
                    <div style={{ borderRadius: 14, overflow: 'hidden', border: '1px solid #1e293b' }}>
                      <div style={{ background: '#f8fafc', padding: '7px 14px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <iconify-icon icon="solar:shield-star-bold" width="12" style={{ color: '#94a3b8' }}></iconify-icon>
                        <p style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>Service</p>
                      </div>
                      <div style={{ padding: '10px 14px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 500 }}>Package</span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#111827' }}>{bookingForm.serviceName || '—'}</span>
                      </div>
                      {/* Price row — dark */}
                      <div style={{ background: 'linear-gradient(135deg,#1e293b,#0f172a)', padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <iconify-icon icon="solar:wallet-money-bold" width="16" style={{ color: '#f59e0b' }}></iconify-icon>
                          <span style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.65)' }}>Total Price</span>
                        </div>
                        <span style={{ fontSize: 22, fontWeight: 900, color: '#fff', letterSpacing: '-0.03em' }}>
                          ₱{bookingForm.servicePrice.toLocaleString()}
                        </span>
                      </div>
                    </div>

                    {/* Downpayment note */}
                    <div style={{ marginTop: 10, padding: '10px 14px', borderRadius: 12, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                      <iconify-icon icon="solar:info-circle-bold" width="14" style={{ color: '#d97706', flexShrink: 0, marginTop: 1 }}></iconify-icon>
                      <p style={{ fontSize: 11, color: '#92400e', margin: 0, lineHeight: 1.5 }}>
                        Your downpayment has been received. Our team will reach out to <strong>{bookingForm.contactNo}</strong> to confirm your appointment.
                      </p>
                    </div>
                  </div>

                  {/* CTA Footer */}
                  <div style={{ padding: '14px 20px', borderTop: '1px solid #f1f5f9', background: '#fff', flexShrink: 0 }}>
                    <button
                      onClick={closeBookingModal}
                      style={{ width: '100%', padding: '13px 0', borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#1e293b,#0f172a)', color: '#fff', fontSize: 14, fontWeight: 700, letterSpacing: '0.01em', cursor: 'pointer', boxShadow: '0 4px 16px rgba(15,23,42,0.2)', transition: 'all 0.2s' }}>
                      Done — Back to Dashboard
                    </button>
                  </div>
                </div>

              ) : bookingStep === 1 ? (
                /* ── Step 1: Service ── */
                <div className="booking-step1 space-y-4 p-4 pb-12 sm:p-5 sm:pb-14">
                  <section className="booking-service-panel rounded-[22px] border-0 bg-slate-50/60 p-4">
                    <div className="booking-service-vehicle-intro mb-4 min-w-0">
                      <p className="text-sm font-bold text-slate-950">Select your vehicle</p>
                      <p className="mt-1.5 text-xs font-medium leading-relaxed text-slate-500">
                        Pricing and available packages will adjust automatically based on your selected vehicle.
                      </p>
                    </div>

                    {vehiclesLoading ? (
                      <div className="booking-service-hint booking-service-hint--blue flex items-center gap-3 rounded-[22px] px-4 py-4" role="status">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/90 text-blue-600 shadow-sm shadow-blue-600/10">
                          <iconify-icon icon="solar:refresh-circle-linear" width="19" className="animate-spin"></iconify-icon>
                        </div>
                        <div>
                          <p className="text-sm font-bold text-blue-900">Loading your Garage</p>
                          <p className="mt-0.5 text-xs font-medium text-blue-800/90">Checking your saved vehicles before showing booking prices.</p>
                        </div>
                      </div>
                    ) : vehicles.length === 0 ? (
                      <div className="booking-service-hint booking-service-hint--blue flex items-start gap-3 rounded-[22px] px-4 py-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/90 text-blue-600 shadow-sm shadow-blue-600/10">
                          <iconify-icon icon="solar:info-circle-bold" width="18"></iconify-icon>
                        </div>
                        <div>
                          <p className="text-sm font-bold text-blue-900">No vehicle saved yet</p>
                          <p className="mt-0.5 text-xs font-medium text-blue-800/90">Add a vehicle to see accurate pricing. No default category will be used.</p>
                          <button type="button" onClick={() => setAddVehicleOpen(true)} className="mt-2 text-xs font-bold text-blue-700 underline underline-offset-2">Add Vehicle</button>
                        </div>
                      </div>
                    ) : (
	                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
	                        {vehicles.map((v: any, i: number) => {
	                          const isActive = bookingSelectedVehicleIdx === i;
	                          const theme = getVehicleAccentTheme(v.color, v.standardColor);
	                          const typeBadgeLabel = (v.type || 'Vehicle').toUpperCase();
	                          return (
	                            <button
	                              key={i}
	                              type="button"
	                              aria-pressed={isActive}
	                              onClick={() => applyBookingGarageSelection(v, i)}
	                              className={`booking-service-vehicle-card flex min-w-0 items-center gap-3 rounded-2xl border-0 px-3.5 py-3 text-left transition-all ${isActive
	                                ? 'is-active text-slate-900'
	                                : 'bg-white text-slate-700 hover:bg-white'
	                                }`}
	                                  style={{
	                                    '--booking-vehicle-accent': theme.border,
	                                    background: isActive
	                                      ? `linear-gradient(90deg, ${theme.tint} 0%, #ffffff 58%)`
	                                      : '#ffffff',
	                                  } as React.CSSProperties}
	                            >
	                              <div
                                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                                    style={{
                                      background: theme.tint,
                                      color: theme.border,
                                      boxShadow: `inset 0 0 0 1px ${theme.border}26`,
                                    }}
                                  >
	                                <CustomerGarageVehicleSilhouette
	                                  type={v.type}
	                                  size="chip"
	                                  accentColor={theme.border}
	                                />
	                              </div>
	                              <div className="min-w-0 flex-1">
	                                {isActive ? (
	                                  <span className="booking-service-selected-badge">
	                                    <iconify-icon icon="solar:check-circle-bold" width="11" aria-hidden="true"></iconify-icon>
	                                    Selected
	                                  </span>
	                                ) : null}
	                                <p className="truncate text-sm font-bold">{v.name}</p>
	                                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
                                      <span
                                        className="booking-service-vehicle-type-badge inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em]"
                                        style={{
                                          background: theme.tint,
                                          color: theme.border,
                                          border: `1px solid ${theme.border}33`,
                                        }}
                                      >
                                        {typeBadgeLabel}
                                      </span>
                                      <span className="truncate text-xs font-medium text-slate-400">
                                        {v.color ? formatTitleCaseDisplay(v.color) : 'Not specified'}
                                      </span>
                                    </div>
	                              </div>
	                            </button>
	                          );
	                        })}
                      </div>
                      )}
                    </section>

                  <div>
                    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-950">Select a protection package</p>
                          <p className="mt-1 text-xs font-medium text-slate-500">
                            {bookingSelectedVehicleIdx >= 0
                              ? 'Prices reflect your selected vehicle class.'
                              : 'Select a saved vehicle before package pricing can be shown.'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-500">
                            {bookingPackages.length} packages
                          </span>
                          {packageScrollState.overflow && !packageScrollState.interacted ? (
                            <span
                              id="booking-package-scroll-hint"
                              className="booking-package-scroll-hint"
                            >
                              <span className="booking-package-scroll-hint-desktop">Scroll sideways to view more packages</span>
                              <span className="booking-package-scroll-hint-mobile">Swipe or scroll sideways to view more packages</span>
                              <iconify-icon icon="solar:arrow-right-linear" width="14" aria-hidden="true"></iconify-icon>
                            </span>
                          ) : null}
                        </div>
                    </div>

                    <div
                      className={`booking-package-carousel ${
                        packageScrollState.overflow ? 'is-overflowing' : ''
                      } ${packageScrollState.atStart ? 'is-at-start' : ''} ${
                        packageScrollState.atEnd ? 'is-at-end' : ''
                      } ${packageScrollState.interacted ? 'is-interacted' : ''}`}
                    >
                      <div
                        ref={packageListRef}
                        className="booking-package-carousel-track"
                        onScroll={handlePackageListScroll}
                        role="region"
                        aria-label="Protection packages"
                        aria-describedby={packageScrollState.overflow && !packageScrollState.interacted ? 'booking-package-scroll-hint' : undefined}
                        tabIndex={packageScrollState.overflow ? 0 : -1}
                      >
                        {bookingPackages.map((svc: any) => {
                          if (bookingSelectedVehicleIdx < 0) return null;
                          const currentPrice = svc.prices[bookingVehicleType] ?? null;
                          if (currentPrice === null) return null;
                          const selected = bookingForm.service === svc.id;
	                        const packageBadge =
	                          svc.id === 'spf89' ? 'Most chosen' :
	                          svc.id === 'spf101' ? 'All-in package' :
	                          svc.id === 'spf99' ? 'Best value' :
	                          'Essential care';
	                        const packageAccent = getBookingPackageAccent(svc.id);
	                        const vehicleLabel = VEHICLE_OPTIONS.find(o => o.type === bookingVehicleType)?.label || bookingVehicleType;
	                        return (
	                          <button
                              key={svc.id}
	                            type="button"
	                            aria-pressed={selected}
	                            onClick={() => setBookingForm(f => ({ ...f, service: svc.id, serviceName: svc.name, servicePrice: currentPrice }))}
	                            className={`booking-service-package-card booking-service-package-slide rounded-[22px] border-0 p-4 text-left transition-all ${selected ? 'is-selected border-0' : 'border-0 bg-white'}`}
	                                style={{
	                                  '--booking-package-accent': packageAccent.border,
	                                  '--booking-package-ring': `${packageAccent.border}29`,
	                                  background: selected
	                                    ? `linear-gradient(90deg, ${packageAccent.tint} 0%, #ffffff 58%)`
	                                    : '#ffffff',
                                } as React.CSSProperties}
	                          >
                            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0 flex-1">
                                <div className="mb-2 flex flex-wrap items-center gap-2">
	                                  <span
                                      className="rounded-full px-2.5 py-1 text-[11px] font-bold"
                                      style={{
                                        background: selected ? packageAccent.badge : '#F1F5F9',
                                        color: selected ? packageAccent.text : '#64748B',
                                      }}
                                    >
	                                    {packageBadge}
	                                  </span>
	                                    {selected ? (
	                                      <span
                                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-white shadow-sm"
                                        style={{
                                          background: packageAccent.border,
                                          boxShadow: `0 2px 10px ${packageAccent.border}3d`,
                                        }}
                                      >
	                                        <iconify-icon icon="solar:check-circle-bold" width="13"></iconify-icon>
	                                        Selected
	                                      </span>
                                    ) : null}
                                </div>
                                <p className="text-base font-black text-slate-950">{svc.name}</p>
                                <p className="mt-1 text-sm font-semibold text-slate-500">{svc.duration}</p>
                                <p className="mt-3 max-w-[34rem] text-sm font-medium leading-relaxed text-slate-600">{svc.description}</p>
                              </div>

                              <div className="booking-service-price-box flex shrink-0 flex-row items-center justify-between gap-3 rounded-2xl border-0 bg-white px-4 py-3 sm:w-[170px] sm:flex-col sm:items-start">
                                <div className="min-w-0">
                                  <span className="mt-1 block text-xl font-black text-slate-950">₱{currentPrice.toLocaleString()}</span>
                                  <span className="mt-0.5 block truncate text-[10px] font-semibold text-slate-400">For {vehicleLabel}</span>
                                </div>
	                                <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${selected ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-500'}`}
                                    style={selected ? { background: packageAccent.border, boxShadow: `0 2px 10px ${packageAccent.border}33` } : undefined}
                                  >
	                                  {selected ? 'Chosen' : 'Select'}
	                                  <iconify-icon icon={selected ? 'solar:check-circle-bold' : 'solar:arrow-right-linear'} width="13"></iconify-icon>
	                                </span>
                              </div>
                            </div>

                              {svc.features && (
                                <div className="mt-4 border-0 pt-4 shadow-[inset_0_1px_0_0_rgba(241,245,249,0.85)]">
                                  <div className="mb-2 flex items-center gap-2 text-xs font-bold text-blue-800">
                                    <iconify-icon icon="solar:verified-check-bold" width="16" className="text-blue-600"></iconify-icon>
                                    Inclusions
                                  </div>
                                  <div className="grid gap-2 sm:grid-cols-3">
                                    {svc.features.map((f: string, i: number) => (
                                      <div key={i} className="booking-service-feature flex items-start gap-2 rounded-xl border-0 bg-white/90 px-3 py-3">
                                        <span
                                          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-blue-500 text-white shadow-[0_2px_10px_rgba(37,99,235,0.35)]"
                                          aria-hidden
                                        >
                                          <iconify-icon icon="solar:verified-check-bold" width="15"></iconify-icon>
                                        </span>
                                        <span className="min-w-0 text-xs font-bold leading-snug text-slate-700">{f}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                          </button>
                        );
                        })}
                      </div>
                      <div
                        className={`booking-package-edge booking-package-edge--left ${
                          packageScrollState.overflow && !packageScrollState.atStart ? 'is-visible' : ''
                        }`}
                        aria-hidden="true"
                      />
                      <div
                        className={`booking-package-edge booking-package-edge--right ${
                          packageScrollState.overflow && !packageScrollState.atEnd ? 'is-visible' : ''
                        } ${
                          packageScrollState.overflow && !packageScrollState.atEnd && !packageScrollState.interacted
                            ? 'is-emphasized'
                            : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </div>
              ) : bookingStep === 2 ? (
                /* ── Step 2: Vehicle Details ── */
                <div className="booking-step2 space-y-4 p-4 sm:p-5">
                  {/* Locked Customer Name */}
                  <div>
                    <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-2">Full Name</p>
                    <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                      <iconify-icon icon="solar:user-bold" width="16" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                      <span className="text-sm font-semibold text-gray-700 flex-1">{user?.name || '—'}</span>
                      <iconify-icon icon="solar:lock-keyhole-bold" width="14" style={{ color: '#d1d5db' }}></iconify-icon>
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1 pl-1">Auto-filled from your profile</p>
                  </div>

                  {/* Contact No */}
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Contact No. <span className="text-red-500">*</span></label>
                    <input
                      type="tel"
                      placeholder="09XXXXXXXXX"
                      value={bookingForm.contactNo}
                      onChange={e => {
                        setBookingForm(f => ({ ...f, contactNo: e.target.value }));
                        if (step2Errors.contactNo) setStep2Errors(err => ({ ...err, contactNo: '' }));
                      }}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 ${step2Errors.contactNo ? 'border-red-400 bg-red-50 ring-0' : 'border-slate-200/90 bg-white'}`}
                    />
                    {step2Errors.contactNo
                      ? <p className="text-[10px] text-red-500 mt-1 pl-1">{step2Errors.contactNo}</p>
                      : (() => {
                          const src = formatContactNoInputFromProfile(profile.phone || (user as any)?.phone || '');
                          return src && formatContactNoInputFromProfile(bookingForm.contactNo) === src ? (
                        <p className="text-[10px] text-gray-400 mt-1 pl-1">Auto-filled from your profile</p>
                          ) : null;
                        })()}
                  </div>

                  {/* Vehicle Fields — read-only from garage, or editable if not pre-selected */}
                  {bookingSelectedVehicleIdx >= 0 && bookingSelectedVehicleIdx < vehicles.length ? (
                    /* ── Read-only vehicle info from garage ── */
	                    <div className="space-y-3">
	                      <div className="flex items-center justify-between">
	                        <p className="booking-step2-section-label">Vehicle Details</p>
	                        <button
	                          type="button"
	                          onClick={closeBookingModal}
                          className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 transition-colors"
                        >
                          <iconify-icon icon="solar:pen-linear" width="12"></iconify-icon>
	                          Edit Vehicle
	                        </button>
	                      </div>
                        <div className="booking-step2-vehicle-panel space-y-3">
	                      <div className="grid grid-cols-2 gap-3">
                        {/* Brand */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Brand</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:car-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 truncate">{formatTitleCaseDisplay(bookingForm.vehicleMake)}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                        {/* Model */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Model</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:car-2-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 truncate">{formatTitleCaseDisplay(bookingForm.vehicleModel)}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                        {/* Color */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Color</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:palette-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 truncate">{formatTitleCaseDisplay(bookingForm.vehicleColor)}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                        {/* Plate */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Plate No.</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:tag-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 tracking-widest">{formatPlateDisplay(bookingForm.vehiclePlate)}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                        {/* Year */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Year</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:calendar-date-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 truncate">{bookingForm.vehicleYear || '—'}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                        {/* Type */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Type</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:clipboard-list-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 truncate">{bookingForm.vehicleCategory || '—'}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        {/* Transmission */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Transmission</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:settings-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 truncate">{bookingForm.vehicleTransmission || '—'}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                        {/* Fuel */}
                        <div>
                          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Fuel Type</p>
                          <div className="booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-slate-50/95 to-white">
                            <iconify-icon icon="solar:gas-station-bold" width="14" style={{ color: '#9ca3af', flexShrink: 0 }}></iconify-icon>
                            <span className="text-sm font-semibold text-gray-700 flex-1 truncate">{bookingForm.vehicleFuelType || '—'}</span>
                            <iconify-icon icon="solar:lock-keyhole-bold" width="12" style={{ color: '#d1d5db' }}></iconify-icon>
                          </div>
                        </div>
                      </div>
	                      <p className="text-[10px] text-gray-400 pl-1">Auto-filled from your garage · <button type="button" onClick={closeBookingModal} className="text-blue-600 hover:underline">Go to garage to update</button></p>
                        </div>
	                    </div>
	                  ) : (
	                    /* ── Manual entry when not opened from a vehicle card ── */
	                    <>
                        <div className="flex items-center justify-between">
                          <p className="booking-step2-section-label">Vehicle Details</p>
                        </div>
                        <div className="booking-step2-vehicle-panel space-y-3">
	                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Brand <span className="text-red-500">*</span></label>
                          <select
                            value={bookingForm.vehicleMake}
                            onChange={e => {
                              setBookingForm(f => ({ ...f, vehicleMake: e.target.value }));
                              if (step2Errors.vehicleMake) setStep2Errors(err => ({ ...err, vehicleMake: '' }));
                            }}
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 appearance-none ${step2Errors.vehicleMake ? 'border-red-400 bg-red-50 ring-0' : 'border-slate-200/90 bg-white'}`}
                          >
                            <option value="">Select brand</option>
                            {CAR_BRANDS.map(b => <option key={b} value={b}>{b}</option>)}
                          </select>
                          {step2Errors.vehicleMake && <p className="text-[10px] text-red-500 mt-1 pl-1">{step2Errors.vehicleMake}</p>}
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Model <span className="text-red-500">*</span></label>
                          <input
                            type="text"
                            placeholder="e.g. Vios, Civic"
                            value={bookingForm.vehicleModel}
                            onChange={e => {
                              setBookingForm(f => ({ ...f, vehicleModel: e.target.value }));
                              if (step2Errors.vehicleModel) setStep2Errors(err => ({ ...err, vehicleModel: '' }));
                            }}
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 ${step2Errors.vehicleModel ? 'border-red-400 bg-red-50 ring-0' : 'border-slate-200/90 bg-white'}`}
                          />
                          {step2Errors.vehicleModel && <p className="text-[10px] text-red-500 mt-1 pl-1">{step2Errors.vehicleModel}</p>}
                        </div>
                      </div>

	                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Color <span className="text-red-500">*</span></label>
                          <select
                            value={bookingForm.vehicleColor}
                            onChange={e => {
                              setBookingForm(f => ({ ...f, vehicleColor: e.target.value }));
                              if (step2Errors.vehicleColor) setStep2Errors(err => ({ ...err, vehicleColor: '' }));
                            }}
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 appearance-none ${step2Errors.vehicleColor ? 'border-red-400 bg-red-50 ring-0' : 'border-slate-200/90 bg-white'}`}
                          >
                            <option value="">Select color</option>
                            {['White', 'Black', 'Silver', 'Gray', 'Blue', 'Red', 'Green', 'Yellow', 'Orange', 'Brown', 'Other'].map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                          {step2Errors.vehicleColor && <p className="text-[10px] text-red-500 mt-1 pl-1">{step2Errors.vehicleColor}</p>}
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Plate No. <span className="text-red-500">*</span></label>
                          <input
                            type="text"
                            placeholder="ABC 1234"
                            value={bookingForm.vehiclePlate}
                            onChange={e => {
                              setBookingForm(f => ({ ...f, vehiclePlate: e.target.value.toUpperCase() }));
                              if (step2Errors.vehiclePlate) setStep2Errors(err => ({ ...err, vehiclePlate: '' }));
                            }}
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 uppercase tracking-widest font-mono ${step2Errors.vehiclePlate ? 'border-red-400 bg-red-50 ring-0' : 'border-slate-200/90 bg-white'}`}
                          />
                          {step2Errors.vehiclePlate
                            ? <p className="text-[10px] text-red-500 mt-1 pl-1">{step2Errors.vehiclePlate}</p>
                            : <p className="text-[10px] text-gray-400 mt-1 pl-1">4–9 letters/numbers (spaces ignored)</p>}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Year <span className="text-gray-400 font-normal">(optional)</span></label>
                          <select
                            value={bookingForm.vehicleYear}
                            onChange={e => { setBookingForm(f => ({ ...f, vehicleYear: e.target.value })); }}
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white text-sm text-slate-900 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 appearance-none"
                          >
                            <option value="">Year</option>
                            {BOOKING_YEAR_OPTIONS.map(y => <option key={y} value={y}>{y}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Type <span className="text-red-500">*</span></label>
                          <select
                            value={bookingForm.vehicleCategory}
                            onChange={e => {
                              const type = e.target.value;
                              setBookingVehicleType(getVehiclePriceKey(type));
                              setBookingForm(f => ({
                                ...f,
                                vehicleCategory: type,
                                service: '',
                                serviceName: '',
                                servicePrice: 0,
                              }));
                              if (step2Errors.vehicleCategory) setStep2Errors(err => ({ ...err, vehicleCategory: '' }));
                            }}
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 appearance-none ${step2Errors.vehicleCategory ? 'border-red-400 bg-red-50 ring-0' : 'border-slate-200/90 bg-white'}`}
                          >
                            <option value="">Select type</option>
                            {ADD_VEHICLE_TYPE_LABELS.map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                          {step2Errors.vehicleCategory && <p className="text-[10px] text-red-500 mt-1 pl-1">{step2Errors.vehicleCategory}</p>}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Transmission <span className="text-gray-400 font-normal">(optional)</span></label>
                          <select
                            value={bookingForm.vehicleTransmission}
                            onChange={e => setBookingForm(f => ({ ...f, vehicleTransmission: e.target.value }))}
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white text-sm text-slate-900 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 appearance-none"
                          >
                            <option value="">Select...</option>
                            <option value="Automatic">Automatic</option>
                            <option value="Manual">Manual</option>
                            <option value="CVT">CVT</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Fuel Type <span className="text-gray-400 font-normal">(optional)</span></label>
                          <select
                            value={bookingForm.vehicleFuelType}
                            onChange={e => setBookingForm(f => ({ ...f, vehicleFuelType: e.target.value }))}
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200/90 bg-white text-sm text-slate-900 outline-none transition-all duration-200 shadow-[0_1px_4px_rgba(15,23,42,0.04)] focus:ring-2 focus:ring-blue-500/20 focus:border-slate-300 appearance-none"
                          >
                            <option value="">Select...</option>
                            <option value="Gasoline">Gasoline</option>
                            <option value="Diesel">Diesel</option>
                            <option value="Electric">Electric</option>
                            <option value="Hybrid">Hybrid</option>
                          </select>
	                        </div>
	                      </div>
                        </div>
	                    </>
	                  )}

	                  {/* Service - with Edit button */}
	                  <div>
	                    <div className="flex items-center justify-between mb-2">
	                      <p className="booking-step2-section-label">Car Service</p>
	                      <button type="button" onClick={() => setBookingStep(1)} className="text-[11px] font-semibold text-gray-500 hover:text-gray-900 flex items-center gap-1 transition-colors">
	                        <iconify-icon icon="solar:pen-linear" width="13"></iconify-icon>
	                        Edit Service
	                      </button>
	                    </div>
	                    <div className="booking-step2-service-card booking-readonly-surface flex items-center gap-2 px-3.5 py-2.5 bg-gradient-to-b from-emerald-50/80 to-white">
	                      <iconify-icon icon="solar:shield-check-bold" width="16" style={{ color: '#10B981', flexShrink: 0 }}></iconify-icon>
	                      <span className="text-sm font-semibold text-gray-700 flex-1">{bookingForm.serviceName || '—'}</span>
	                      <span className="text-xs font-bold text-emerald-700">₱{bookingForm.servicePrice.toLocaleString()}</span>
	                    </div>
	                  </div>
                </div>

              ) : bookingStep === 3 ? (
                (() => {
                  const monthLabel = bookingCalMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
                  const selectedDate = bookingForm.date ? new Date(`${bookingForm.date}T00:00:00`) : null;
                  const selectedDateFullLabel = selectedDate
                    ? selectedDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
                    : 'Select from calendar';
                  const vehicleLabel = formatVehicleMakeModelDisplay(bookingForm.vehicleMake, bookingForm.vehicleModel);
                  const plateLabel = formatPlateDisplay(bookingForm.vehiclePlate, 'Vehicle ready');
                  const serviceLabel = bookingForm.serviceName || 'Protection package';
                  const availableTimeOptions = slotStatuses.filter(slot => slot.status === 'AVAILABLE').length;
                  const selectedDayInfo = bookingForm.date ? monthAvailability[bookingForm.date] : undefined;
                  const selectedDateEmergencyClosed = selectedDayInfo?.errorCode === 'EMERGENCY_CLOSED';
                  const selectedDayAvailabilityBadge = selectedDayInfo
                    ? getAvailabilityBadge({
                        remaining: selectedDayInfo.remaining,
                        capacity: selectedDayInfo.capacity,
                        isClosed: selectedDayInfo.status === 'closed',
                        isEmergencyClosed: selectedDateEmergencyClosed,
                        unit: 'appointment',
                      })
                    : null;
                  const availableDays = Object.values(monthAvailability).filter(day => day.status === 'available' && !day.unavailable).length;
                  const fullDays = Object.values(monthAvailability).filter(day => day.status === 'full').length;
                  const closedDays = Object.values(monthAvailability).filter(day => day.status === 'closed' && day.errorCode !== 'PAST_DATE').length;
                  const bookingContextLabel = [serviceLabel, vehicleLabel, plateLabel].filter(Boolean).join(' · ');
                  const timeOptionStatusLabel =
                    !bookingForm.date ? 'Waiting for date' :
                      slotsLoading ? 'Checking available times' :
                        selectedDayInfo?.status === 'full' ? 'No time options — date is fully booked' :
                          selectedDateEmergencyClosed ? 'No time options — Emergency Closed' :
                            selectedDayInfo?.status === 'closed' ? 'No time options — date is closed' :
                            slotStatuses.length === 0 ? 'No time options available' :
                              `${availableTimeOptions} available time option${availableTimeOptions === 1 ? '' : 's'}`;
                  const timeOptionFillPct = slotStatuses.length > 0 && availableTimeOptions > 0
                    ? Math.max(8, Math.round((availableTimeOptions / slotStatuses.length) * 100))
                    : 0;
                  const selectedDateAvailabilityLabel = !bookingForm.date
                    ? ''
                    : selectedDayInfo?.status === 'full'
                      ? 'Fully Booked'
                      : selectedDateEmergencyClosed
                        ? 'Emergency Closed'
                        : selectedDayInfo?.status === 'closed'
                          ? 'Closed'
                        : typeof selectedDayInfo?.remaining === 'number'
                          ? `${selectedDayInfo.remaining} appointment${selectedDayInfo.remaining === 1 ? '' : 's'} remaining`
                          : 'Checking daily availability';
                  const selectedDateCapacityDetail = (
                    typeof selectedDayInfo?.booked === 'number'
                    && typeof selectedDayInfo?.capacity === 'number'
                  )
                    ? `${selectedDayInfo.booked} / ${selectedDayInfo.capacity} booked`
                    : '';

                  const renderCalendarCells = () => {
                    const year = bookingCalMonth.getFullYear();
                    const month = bookingCalMonth.getMonth();
                    const firstDay = new Date(year, month, 1).getDay();
                    const daysInMonth = new Date(year, month + 1, 0).getDate();
                    const todayIso = bookingBusinessDate;
                    const cells: React.ReactNode[] = [];

                    for (let i = 0; i < firstDay; i += 1) {
                      cells.push(<div key={`blank-${i}`} className="booking-step3-day is-blank" aria-hidden />);
                    }

                    for (let day = 1; day <= daysInMonth; day += 1) {
                      const date = new Date(year, month, day);
                      date.setHours(0, 0, 0, 0);
                      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                      const isToday = iso === todayIso;
                      const dayInfo = monthAvailability[iso];
                      const status: DayAvailabilityStatus = dayInfo?.status || 'closed';
                      const errorCode = dayInfo?.errorCode || null;
                      const isPast = errorCode === 'PAST_DATE';
                      const isEmergencyClosed = errorCode === 'EMERGENCY_CLOSED';
                      const isShopClosed = !isPast && status === 'closed';
                      const isFullyBooked = status === 'full';
                      const disabled = !!dayInfo?.unavailable || status === 'closed' || status === 'full';
                      const isSelected = bookingForm.date === iso;
                      const availabilityBadge = isPast
                        ? null
                        : getAvailabilityBadge({
                            remaining: isFullyBooked ? 0 : dayInfo?.remaining,
                            capacity: dayInfo?.capacity,
                            isClosed: isShopClosed,
                            isEmergencyClosed,
                            unit: 'appointment',
                          });
                      const unavailableReason = isPast
                        ? 'Past date is no longer available.'
                        : isFullyBooked
                          ? (dayInfo?.reason || 'All appointment times for this date are booked.')
                          : isShopClosed
                            ? (dayInfo?.reason || 'Shop is closed on this day.')
                            : '';
                      const availabilityLabel = availabilityBadge?.label || '';
                      const dayClassName = [
                        'booking-step3-day',
                        status === 'available' && !disabled ? 'is-available' : '',
                        isSelected ? 'is-selected' : '',
                        isToday ? 'is-today' : '',
                        isPast ? 'is-past' : '',
                        isShopClosed ? 'is-closed' : '',
                        isEmergencyClosed ? 'is-emergency-closed' : '',
                        isFullyBooked ? 'is-full' : '',
                        monthAvailLoading ? 'is-loading' : '',
                      ].filter(Boolean).join(' ');

                      cells.push(
                        <button
                          key={iso}
                          type="button"
                          disabled={disabled}
                          title={disabled ? unavailableReason : undefined}
                          aria-label={disabled ? `Unavailable: ${unavailableReason}` : `Select ${date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}; ${availabilityLabel}`}
                          className={dayClassName}
                          data-date={iso}
                          onClick={() => {
                            if (disabled) return;
                            beginNewBookingSelection();
                            setBookingForm(f => ({ ...f, date: iso, time: '' }));
                            setSlotStatuses([]);
                            setSlotError('');
                            void fetchSlotsForDate(iso);
                          }}
                        >
                          <span className="booking-step3-day-number">{day}</span>
                          {isToday && <span className="booking-step3-day-tag">Today</span>}
                          {availabilityLabel && (
                            <span className={`booking-step3-day-availability availability-tone-${availabilityBadge?.tone || 'unavailable'}`}>
                              {availabilityLabel}
                            </span>
                          )}
                        </button>
                      );
                    }

                    return cells;
                  };

                  return (
                    <div className="booking-step3" data-testid="booking-step3">
                      <section className="booking-step3-hero" aria-labelledby="booking-step3-title">
                        <div className="booking-step3-hero-copy">
                          <h3 id="booking-step3-title">Choose Date &amp; Time</h3>
                          <span className="booking-step3-context">{bookingContextLabel}</span>
                          <p>Select an available date, then choose your preferred time.</p>
                        </div>
                      </section>

                      <div className="booking-step3-layout">
                        <div className="booking-step3-main-column">
                          <section className="booking-step3-calendar-shell" aria-label="Appointment calendar">
                            <div className="booking-step3-calendar-toolbar">
                              <button
                                type="button"
                                className="booking-step3-nav-button"
                                disabled={monthAvailLoading}
                                aria-label="Previous month"
                                onClick={() => {
                                  const prev = new Date(bookingCalMonth.getFullYear(), bookingCalMonth.getMonth() - 1, 1);
                                  setBookingCalMonth(prev);
                                  fetchMonthAvailability(prev.getFullYear(), prev.getMonth());
                                }}
                              >
                                <iconify-icon icon="solar:alt-arrow-left-linear" width="17"></iconify-icon>
                              </button>
                              <div className="booking-step3-month-title">
                                <span>Calendar</span>
                                <strong>{monthLabel}</strong>
                                {monthAvailLoading && <i aria-hidden />}
                              </div>
                              <button
                                type="button"
                                className="booking-step3-nav-button"
                                disabled={monthAvailLoading}
                                aria-label="Next month"
                                onClick={() => {
                                  const next = new Date(bookingCalMonth.getFullYear(), bookingCalMonth.getMonth() + 1, 1);
                                  setBookingCalMonth(next);
                                  fetchMonthAvailability(next.getFullYear(), next.getMonth());
                                }}
                              >
                                <iconify-icon icon="solar:alt-arrow-right-linear" width="17"></iconify-icon>
                              </button>
                            </div>

                            <div className="booking-step3-month-metrics">
                              {[
                                { label: 'Open days', value: monthAvailLoading ? '...' : String(availableDays), tone: 'open' },
                                { label: 'Fully booked', value: monthAvailLoading ? '...' : String(fullDays), tone: 'full' },
                                { label: 'Closed', value: monthAvailLoading ? '...' : String(closedDays), tone: 'closed' },
                              ].map(item => (
                                <div key={item.label} className={`booking-step3-month-metric is-${item.tone}`}>
                                  <span>{item.label}</span>
                                  <strong>{item.value}</strong>
                                </div>
                              ))}
                            </div>

                            <div className="booking-step3-weekdays" aria-hidden>
                              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                                <span key={day}>{day}</span>
                              ))}
                            </div>
                            <div className="booking-step3-calendar-grid">
                              {renderCalendarCells()}
                            </div>
                            <div className="booking-step3-legend" aria-label="Calendar availability legend">
                              {[
                                { className: 'open', label: 'Available' },
                                { className: 'full', label: 'Fully booked' },
                                { className: 'closed', label: 'Closed' },
                                { className: 'emergency', label: 'Emergency Closed' },
                              ].map(item => (
                                <span key={item.label} className={`is-${item.className}`}>
                                  <i aria-hidden />
                                  {item.label}
                                </span>
                              ))}
                            </div>
                          </section>

                          <section className="booking-step3-time-shell">
                            {bookingForm.date && (
                              <div className={`booking-step3-date-summary is-${selectedDayInfo?.status || 'checking'} availability-tone-${selectedDayAvailabilityBadge?.tone || 'unavailable'}`}>
                                <div className="booking-step3-date-summary-copy">
                                  <span>Selected appointment date</span>
                                  <strong>{selectedDateFullLabel}</strong>
                                </div>
                                <div className="booking-step3-date-summary-capacity">
                                  <span>Daily slot availability</span>
                                  <strong>{selectedDateAvailabilityLabel}</strong>
                                  {selectedDateCapacityDetail && <small>{selectedDateCapacityDetail}</small>}
                                </div>
                              </div>
                            )}

                            <div className="booking-step3-section-head">
                              <div>
                                <span>Preferred Time</span>
                                <strong>{timeOptionStatusLabel}</strong>
                              </div>
                              <em className={bookingForm.time ? 'is-picked' : ''}>{bookingForm.time ? 'Selected' : 'Required'}</em>
                            </div>

                            {slotError && (
                              <div className="booking-step3-alert" role="alert">
                                <iconify-icon icon="solar:danger-triangle-bold" width="16"></iconify-icon>
                                <span>{slotError}</span>
                              </div>
                            )}

                            {!bookingForm.date ? (
                              <div className="booking-step3-empty-state">
                                <iconify-icon icon="solar:calendar-search-bold" width="24"></iconify-icon>
                                <strong>Waiting for date</strong>
                                <span>Choose an available date above to see available times.</span>
                              </div>
                            ) : selectedDayInfo?.status === 'full' ? (
                              <div className="booking-step3-empty-state">
                                <iconify-icon icon="solar:calendar-minimalistic-bold" width="24"></iconify-icon>
                                <strong>Fully Booked</strong>
                                <span>All appointment times for this date are booked.</span>
                              </div>
                            ) : selectedDayInfo?.status === 'closed' ? (
                              <div className="booking-step3-empty-state">
                                <iconify-icon icon="solar:calendar-mark-bold" width="24"></iconify-icon>
                                <strong>{selectedDateEmergencyClosed ? 'Emergency Closed' : 'Closed'}</strong>
                                <span>
                                  {selectedDateEmergencyClosed
                                    ? 'Bookings for today have been temporarily closed. Please select another available date.'
                                    : 'No appointment times are offered on this date.'}
                                </span>
                              </div>
                            ) : slotsLoading ? (
                              <div className="booking-step3-time-grid" aria-label="Loading available times">
                                {Array.from({ length: 6 }, (_, index) => (
                                  <div key={index} className="booking-step3-time-skeleton" />
                                ))}
                              </div>
                            ) : slotStatuses.length === 0 ? (
                              <div className="booking-step3-empty-state">
                                <iconify-icon icon="solar:clock-circle-bold" width="24"></iconify-icon>
                                <strong>No time options available</strong>
                                <span>{selectedDateFullLabel}</span>
                              </div>
                            ) : (
                              <>
                                <div className="booking-step3-slot-meter" aria-hidden>
                                  <span style={{ width: `${timeOptionFillPct}%` }} />
                                </div>
                                <div className="booking-step3-time-grid">
                                  {slotStatuses.map(({ time: t, status, blockedByDailyCapacity }) => {
                                    const isDisabled = status !== 'AVAILABLE';
                                    const isActive = bookingForm.time === t && !isDisabled;
                                    const slotClassName = [
                                      'booking-step3-time-option',
                                      status === 'AVAILABLE' ? 'is-open' : '',
                                      status === 'FULL' ? 'is-full' : '',
                                      status === 'CLOSED' ? 'is-closed' : '',
                                      isActive ? 'is-selected' : '',
                                    ].filter(Boolean).join(' ');
                                    const label = status === 'FULL'
                                      ? blockedByDailyCapacity ? 'Daily cap reached' : 'Booked'
                                      : status === 'CLOSED' ? 'Closed' : isActive ? 'Selected' : 'Available';

                                    return (
                                      <button
                                        key={t}
                                        type="button"
                                        disabled={isDisabled}
                                        title={status === 'FULL'
                                          ? blockedByDailyCapacity
                                            ? 'The daily booking capacity has been reached'
                                            : 'This time has already been booked'
                                          : status === 'CLOSED' ? 'This time is unavailable' : t}
                                        className={slotClassName}
                                        onClick={() => {
                                          if (isDisabled) return;
                                          beginNewBookingSelection();
                                          setSlotError('');
                                          setBookingForm(f => ({ ...f, time: t }));
                                        }}
                                      >
                                        <span>{t}</span>
                                        <small>{label}</small>
                                      </button>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </section>

                          <section className="booking-step3-notes">
                            <div className="booking-step3-notes-head">
                              <span>Visit Notes <em>(optional)</em></span>
                              <strong className={bookingForm.notes.length > 180 ? 'is-limit' : ''}>{bookingForm.notes.length}/200</strong>
                            </div>
                            <textarea
                              rows={2}
                              maxLength={200}
                              value={bookingForm.notes}
                              onChange={e => setBookingForm(f => ({ ...f, notes: e.target.value }))}
                              placeholder="Preferred handoff contact, arrival notes, or special requests"
                            />
                          </section>
                        </div>

                      </div>
                    </div>
                  );
                })()
              ) : bookingStep === 4 ? (
                /* ── Step 4: Booking Summary ── */
                <div className="p-4 sm:p-5">
                  {/* Header */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
                    <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'linear-gradient(135deg,#1e293b,#0f172a)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <iconify-icon icon="solar:clipboard-check-bold" width="18" style={{ color: '#fff' }}></iconify-icon>
                    </div>
                    <div>
                      <p className="text-base font-bold leading-tight text-slate-900" style={{ margin: 0 }}>Review Your Booking</p>
                      <p className="mt-0.5 text-xs text-slate-500" style={{ margin: 0 }}>Please confirm all details before proceeding</p>
                    </div>
                  </div>

                  {/* Customer Card */}
                  <div style={{ border: '1px solid #f1f5f9', borderRadius: 14, overflow: 'hidden', marginBottom: 10 }}>
                    <div style={{ background: '#f8fafc', padding: '8px 14px', borderBottom: '1px solid #f1f5f9' }}>
                      <p style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>Customer</p>
                    </div>
                    <div style={{ padding: '4px 0' }}>
                      {[
                        { icon: 'solar:user-bold', label: 'Name', value: user?.name || '—' },
                        { icon: 'solar:phone-bold', label: 'Contact', value: bookingForm.contactNo || '—' },
	                      ].map(({ icon, label, value }, rowIndex) => (
	                        <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', borderBottom: '1px solid #f8fafc', background: rowIndex % 2 === 1 ? '#F8FAFC' : '#FFFFFF' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <iconify-icon icon={icon} width="13" style={{ color: '#94a3b8' }}></iconify-icon>
                            <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 500 }}>{label}</span>
                          </div>
                          <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>{value}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Vehicle Card */}
                  <div style={{ border: '1px solid #f1f5f9', borderRadius: 14, overflow: 'hidden', marginBottom: 10 }}>
	                    <div style={{ background: '#f8fafc', padding: '8px 14px 8px 11px', borderBottom: '1px solid #f1f5f9', borderLeft: `3px solid ${CUSTOMER_UI.primary}` }}>
	                      <p style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>Vehicle</p>
                    </div>
                    <div style={{ padding: '4px 0' }}>
                      {[
                        { icon: 'solar:tag-bold', label: 'Plate number', value: formatPlateDisplay(bookingForm.vehiclePlate) },
                        { icon: 'solar:car-bold', label: 'Brand & model', value: formatVehicleMakeModelDisplay(bookingForm.vehicleMake, bookingForm.vehicleModel) },
                        {
                          icon: 'solar:calendar-date-bold',
                          label: 'Year',
                          value: (bookingForm.vehicleYear || '').trim() || '—',
                        },
                        {
                          icon: 'solar:clipboard-list-bold',
                          label: 'Vehicle type',
                          value: (bookingForm.vehicleCategory || '').trim()
                            ? formatTitleCaseDisplay(bookingForm.vehicleCategory)
                            : '—',
                        },
                        {
                          icon: 'solar:palette-bold',
                          label: 'Color',
                          value: (bookingForm.vehicleColor || '').trim()
                            ? formatTitleCaseDisplay(bookingForm.vehicleColor)
                            : '—',
                        },
                        {
                          icon: 'solar:settings-bold',
                          label: 'Transmission',
                          value: (bookingForm.vehicleTransmission || '').trim()
                            ? formatTitleCaseDisplay(bookingForm.vehicleTransmission)
                            : '—',
                        },
                        {
                          icon: 'solar:gas-station-bold',
                          label: 'Fuel type',
                          value: (bookingForm.vehicleFuelType || '').trim()
                            ? formatTitleCaseDisplay(bookingForm.vehicleFuelType)
                            : '—',
                        },
	                      ].map(({ icon, label, value }, rowIndex) => (
	                        <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', borderBottom: '1px solid #f8fafc', background: rowIndex % 2 === 1 ? '#F8FAFC' : '#FFFFFF' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <iconify-icon icon={icon} width="13" style={{ color: '#94a3b8' }}></iconify-icon>
                            <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 500 }}>{label}</span>
                          </div>
                          <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>{value}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Service + Schedule Card */}
                  <div style={{ border: '1px solid #f1f5f9', borderRadius: 14, overflow: 'hidden', marginBottom: 10 }}>
	                    <div style={{ background: '#f8fafc', padding: '8px 14px 8px 11px', borderBottom: '1px solid #f1f5f9', borderLeft: `3px solid ${CUSTOMER_UI.primary}` }}>
	                      <p style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>Service & Schedule</p>
                    </div>
                    <div style={{ padding: '4px 0' }}>
                      {[
                        { icon: 'solar:shield-star-bold', label: 'Service', value: bookingForm.serviceName || '—' },
                        { icon: 'solar:calendar-bold', label: 'Date', value: bookingForm.date ? new Date(bookingForm.date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '—' },
                        { icon: 'solar:clock-circle-bold', label: 'Time', value: bookingForm.time || '—' },
	                      ].map(({ icon, label, value }, rowIndex) => (
	                        <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', borderBottom: '1px solid #f8fafc', background: rowIndex % 2 === 1 ? '#F8FAFC' : '#FFFFFF' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <iconify-icon icon={icon} width="13" style={{ color: '#94a3b8' }}></iconify-icon>
                            <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 500 }}>{label}</span>
                          </div>
                          <span style={{ fontSize: 12, fontWeight: 600, color: '#111827', textAlign: 'right', maxWidth: '60%' }}>{value}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Payment Breakdown Banner */}
                  {(() => {
                    const RESERVATION_FEE = 500;
                    const balance = bookingForm.servicePrice - RESERVATION_FEE;
                    return (
                      <div style={{ borderRadius: 16, overflow: 'hidden', marginBottom: bookingForm.notes ? 10 : 0 }}>
                        {/* Header */}
                        <div style={{ background: 'linear-gradient(135deg,#1e293b,#0f172a)', padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <iconify-icon icon="solar:wallet-money-bold" width="18" style={{ color: '#f59e0b' }}></iconify-icon>
                            <span style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.7)' }}>Total Service Price</span>
                          </div>
                          <span style={{ fontSize: 20, fontWeight: 800, color: '#fff', letterSpacing: '-0.03em' }}>₱{bookingForm.servicePrice.toLocaleString()}</span>
                        </div>
                        {/* Breakdown rows */}
                        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderTop: 'none', padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <iconify-icon icon="solar:smartphone-bold" width="14" style={{ color: '#d97706' }}></iconify-icon>
                            <div>
                              <p style={{ fontSize: 11, fontWeight: 700, color: '#92400e', margin: 0 }}>GCash Reservation Fee — Due Now</p>
                              <p style={{ fontSize: 10, color: '#b45309', margin: 0, marginTop: 1 }}>Fixed fee to secure your slot</p>
                            </div>
                          </div>
                          <span style={{ fontSize: 15, fontWeight: 800, color: '#d97706', letterSpacing: '-0.02em' }}>₱500</span>
                        </div>
                        <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderTop: 'none', padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <iconify-icon icon="solar:shop-bold" width="14" style={{ color: '#16a34a' }}></iconify-icon>
                            <div>
                              <p style={{ fontSize: 11, fontWeight: 700, color: '#166534', margin: 0 }}>Balance — Pay Onsite</p>
                              <p style={{ fontSize: 10, color: '#15803d', margin: 0, marginTop: 1 }}>Settle in full on your appointment day</p>
                            </div>
                          </div>
                          <span style={{ fontSize: 15, fontWeight: 800, color: '#16a34a', letterSpacing: '-0.02em' }}>₱{balance.toLocaleString()}</span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Notes */}
                  {bookingForm.notes && (
                    <div style={{ padding: '10px 14px', borderRadius: 12, background: '#fffbeb', border: '1px solid #fde68a' }}>
                      <p style={{ fontSize: 11, fontWeight: 600, color: '#92400e', marginBottom: 3 }}>Special Requests</p>
                      <p style={{ fontSize: 12, color: '#78350f', lineHeight: 1.5, margin: 0 }}>{bookingForm.notes}</p>
                    </div>
                  )}

                </div>

              ) : bookingStep === 5 ? (
                /* ── Step 5: Terms & Conditions ── */
                <div className="booking-step5 flex min-h-0 flex-col gap-4 px-4 pb-6 pt-4 sm:px-6">
                  <div className="booking-terms-surface bg-white p-4">
                    <h3 className="text-base font-semibold leading-snug tracking-tight text-slate-900">{BOOKING_TERMS_DOCUMENT_TITLE}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">{BOOKING_TERMS_INTRO}</p>
                    <p className="mt-3 text-xs text-slate-500">
                      Last updated {BOOKING_TERMS_LAST_UPDATED} · Version {BOOKING_TERMS_VERSION}
                    </p>
                  </div>

                  <div className="min-h-0 shrink-0">
                    <p className="booking-modal-label mb-2">Key points</p>
	                    <ul className="booking-terms-surface booking-terms-summary-card mb-4 list-disc space-y-1.5 bg-blue-50 py-3 pl-5 pr-4 text-sm leading-relaxed text-slate-700">
	                      {BOOKING_TERMS_SUMMARY.map((line, idx) => (
	                        <li key={idx} className="pl-0.5 marker:text-slate-400">{line}</li>
	                      ))}
                    </ul>

                    <p className="booking-modal-label mb-2">Full text (scroll to the end)</p>
                    <div
                      ref={bookingTcScrollRef}
                      id="tc-scroll-box"
                      role="region"
                      aria-label="Terms and conditions full text"
                      tabIndex={0}
                      onScroll={(e) => {
                        const el = e.currentTarget;
                        if (el.scrollHeight - el.scrollTop - el.clientHeight <= 28) setBookingTermsReachedEnd(true);
                      }}
                      className="booking-terms-surface booking-terms-scroll max-h-[min(420px,56vh)] min-h-[min(260px,36vh)] overflow-y-auto overscroll-contain bg-slate-50/90 px-4 py-3.5 text-sm leading-[1.65] text-slate-700 scroll-smooth outline-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
                      style={{ WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
                    >
	                      {BOOKING_TERMS_SECTIONS.map((sec) => (
	                        <section key={sec.id} className="mb-4 last:mb-1">
	                          <h4 className="mb-1.5 text-sm font-bold tracking-tight text-blue-600">{sec.title}</h4>
	                          <p className="leading-relaxed text-slate-600">{sec.body}</p>
	                        </section>
	                      ))}
                    </div>
                    {!bookingTermsReachedEnd ? (
                      <p className="mt-2 text-center text-xs font-medium text-blue-700" aria-live="polite">
                        Scroll to the bottom to enable the agreement checkbox.
                      </p>
                    ) : null}
                  </div>

                  <div
                    className={`booking-terms-agree flex flex-col gap-3 px-4 py-4 sm:px-4 ${
                      bookingTermsReachedEnd
                        ? 'is-active bg-white hover:shadow-md focus-within:ring-2 focus-within:ring-[color:var(--booking-focus-ring)]'
                        : 'is-locked bg-slate-50/90 opacity-75'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        id="tc-checkbox"
                        type="checkbox"
                        disabled={!bookingTermsReachedEnd}
                        checked={bookingAgreed}
                        onChange={(e) => {
                          if (!bookingTermsReachedEnd) return;
                          setBookingAgreed(e.target.checked);
                        }}
                        className="mt-[3px] h-4 w-4 shrink-0 rounded border-slate-300 accent-[color:var(--booking-focus)] focus:ring-2 focus:ring-[color:var(--booking-focus-ring)] enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                      />
                      <label
                        htmlFor="tc-checkbox"
                        className={`min-w-0 flex-1 text-sm leading-snug text-pretty ${bookingTermsReachedEnd ? 'cursor-pointer text-slate-600' : 'cursor-not-allowed text-slate-400'}`}
                      >
                        <span className="inline-flex flex-wrap items-baseline gap-x-1 gap-y-0.5">
                          <span>I have read and agree to the</span>
                          <strong className="font-semibold text-slate-900">Terms and Conditions</strong>
                          <span className="font-semibold text-red-600" aria-hidden>
                            *
                          </span>
                        </span>
                      </label>
                    </div>
                    {bookingTermsReachedEnd ? (
                      <div className="pl-7 sm:pl-7">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 text-left text-xs font-semibold text-blue-600 underline decoration-blue-500/35 underline-offset-[3px] transition-colors hover:text-blue-700 hover:decoration-blue-600"
                          onClick={() => {
                            setBookingTermsReachedEnd(false);
                            setBookingAgreed(false);
                            const box = document.getElementById('tc-scroll-box');
                            box?.scrollTo({ top: 0, behavior: 'smooth' });
                            box?.focus();
                          }}
                        >
                          <iconify-icon icon="solar:arrow-up-linear" width="14" className="shrink-0 translate-y-px" aria-hidden />
                          Jump to start of terms
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : (
                /* ── Step 6: GCash Downpayment ── */
                <div className="booking-step6 px-4 pb-6 pt-4 sm:px-6">
                  {(() => {
                    const RESERVATION_FEE = 500;
                    const total = Number(bookingForm.servicePrice || 0);
                    const balance = Math.max(total - RESERVATION_FEE, 0);
                    const selectedGarageVehicle =
                      bookingSelectedVehicleIdx >= 0 && bookingSelectedVehicleIdx < vehicles.length
                        ? vehicles[bookingSelectedVehicleIdx]
                        : null;
                    const vehicleTitle = [
                      bookingForm.vehicleYear || selectedGarageVehicle?.year,
                      bookingForm.vehicleMake || selectedGarageVehicle?.make,
                      bookingForm.vehicleModel || selectedGarageVehicle?.model,
                    ].filter(Boolean).join(' ') || 'Selected vehicle';
                    const vehiclePlate = displayVehicleLabel(
                      bookingForm.vehiclePlate || resolveGarageVehiclePlate(selectedGarageVehicle),
                      '',
                    );
                    const scheduleLabel = bookingForm.date
                      ? new Date(`${bookingForm.date}T00:00:00`).toLocaleDateString('en-US', {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                      })
                      : 'Date selected';
                    const paymentHighlights = [
                      { icon: 'solar:shield-check-bold', label: 'Secure upload' },
                      { icon: 'solar:verified-check-bold', label: 'Manual verification' },
                      { icon: 'solar:shop-bold', label: 'Balance onsite' },
                    ];
                    const reservationPreview = [
                      { icon: 'solar:shield-star-bold', label: 'Package', value: bookingForm.serviceName || 'Selected package' },
                      { icon: 'solar:car-bold', label: 'Vehicle', value: `${vehicleTitle}${vehiclePlate ? ` · ${vehiclePlate}` : ''}` },
                      { icon: 'solar:calendar-date-bold', label: 'Appointment', value: `${scheduleLabel}${bookingForm.time ? ` · ${bookingForm.time}` : ''}` },
                    ];
                    return (
                      <div className="booking-step6-payment-card">
                        <div className="booking-step6-hero">
                          <div className="booking-step6-hero-copy">
                            <div className="booking-step6-icon">
                              <iconify-icon icon="solar:smartphone-bold" width="22"></iconify-icon>
                            </div>
                            <div className="min-w-0">
                              <p className="booking-step6-eyebrow">Secure GCash reservation</p>
                              <h3 className="booking-step6-title">Pay the reservation fee to lock your slot.</h3>
                              <p className="booking-step6-subtitle">
                                Scan the QR, send the exact amount, then upload your GCash receipt for verification.
                              </p>
                              <div className="booking-step6-trust-row">
                                {paymentHighlights.map((item) => (
                                  <span key={item.label} className="booking-step6-trust-pill">
                                    <iconify-icon icon={item.icon} width="13"></iconify-icon>
                                    {item.label}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                          <div className="booking-step6-amount">
                            <span>Due now</span>
                            <strong>₱{RESERVATION_FEE.toLocaleString()}</strong>
                            <small>GCash reservation fee</small>
                          </div>
                        </div>

                        <div className="booking-step6-ledger">
                          <div className="booking-step6-ledger-item">
                            <div className="booking-step6-ledger-icon">
                              <iconify-icon icon="solar:bill-list-bold" width="15"></iconify-icon>
                            </div>
                            <div>
                              <span>Total service price</span>
                              <strong>₱{total.toLocaleString()}</strong>
                            </div>
                          </div>
                          <div className="booking-step6-ledger-item is-due">
                            <div className="booking-step6-ledger-icon">
                              <iconify-icon icon="solar:smartphone-2-bold" width="15"></iconify-icon>
                            </div>
                            <div>
                              <span>GCash downpayment</span>
                              <strong>₱{RESERVATION_FEE.toLocaleString()}</strong>
                            </div>
                          </div>
                          <div className="booking-step6-ledger-item">
                            <div className="booking-step6-ledger-icon">
                              <iconify-icon icon="solar:cash-out-bold" width="15"></iconify-icon>
                            </div>
                            <div>
                              <span>Remaining balance onsite</span>
                              <strong>₱{balance.toLocaleString()}</strong>
                            </div>
                          </div>
                        </div>

                        <div className="booking-step6-reservation-strip">
                          {reservationPreview.map((item) => (
                            <div key={item.label} className="booking-step6-reservation-item">
                              <iconify-icon icon={item.icon} width="15"></iconify-icon>
                              <div>
                                <span>{item.label}</span>
                                <strong>{item.value}</strong>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="booking-step6-flow" aria-label="GCash payment steps">
                          {[
                            { icon: 'solar:qr-code-bold', label: 'Scan QR' },
                            { icon: 'solar:wallet-money-bold', label: 'Send ₱500' },
                            { icon: 'solar:upload-minimalistic-bold', label: 'Upload receipt' },
                          ].map((item, index) => (
                            <div key={item.label} className="booking-step6-chip">
                              <span className="booking-step6-chip-index">{index + 1}</span>
                              <iconify-icon icon={item.icon} width="14"></iconify-icon>
                              <span>{item.label}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="booking-step6-grid">
                    {/* QR Code - do not change the actual QR asset */}
                    <section className="booking-step6-qr-card" aria-label="GCash QR payment">
                      <div className="booking-step6-section-head">
                        <div>
                          <p className="booking-step6-label">Scan to pay</p>
                          <h4>GCash QR</h4>
                        </div>
                        <span className="booking-step6-status-pill">Exact ₱500</span>
                      </div>
                      <div className="booking-step6-qr-meta">
                        <span><iconify-icon icon="solar:shield-check-bold" width="13"></iconify-icon> AutoSPF+ reservation</span>
                        <span><iconify-icon icon="solar:lock-keyhole-bold" width="13"></iconify-icon> Secure review</span>
                      </div>
                      <div className="booking-step6-qr-frame">
                        <img src="/gcash-qr.png" alt="GCash QR Code" className="h-48 w-48 rounded-2xl object-contain" onError={(e) => { e.currentTarget.src = 'https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=AutoSPFPayment'; }} />
                      </div>
                      <p className="booking-step6-helper">Open GCash, scan this QR, then save your receipt screenshot.</p>
                    </section>

                    {/* Upload Proof */}
                    <section className="booking-step6-upload-card">
                      <div className="booking-step6-section-head">
                        <div>
                          <p className="booking-step6-label">Payment proof</p>
                          <h4>Upload GCash receipt</h4>
                        </div>
                        {!bookingDownpaymentProof && <span className="booking-step6-required">Required</span>}
                        {bookingDownpaymentProof && (
                          <span className="booking-step6-uploaded">
                            <iconify-icon icon="solar:check-circle-bold" width="13"></iconify-icon>
                            Uploaded
                          </span>
                        )}
                      </div>

                      <label className={`booking-step6-upload-dropzone group ${bookingDownpaymentProof ? 'is-uploaded' : ''}`}>
                        <input type="file" accept="image/*" className="hidden" onChange={async (e) => {
                          const inputEl = e.target;
                          const file = inputEl.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressImageForBookingProof(file);
                            const reader = new FileReader();
                            reader.onloadend = () => setBookingDownpaymentProof(reader.result as string);
                            reader.readAsDataURL(compressed);
                          } catch {
                            const reader = new FileReader();
                            reader.onloadend = () => setBookingDownpaymentProof(reader.result as string);
                            reader.readAsDataURL(file);
                          }
                          inputEl.value = '';
                        }} />
                        {bookingDownpaymentProof ? (
                          <>
                            <img src={bookingDownpaymentProof} alt="GCash receipt proof" className="absolute inset-0 h-full w-full object-cover opacity-55 transition-opacity group-hover:opacity-35" />
                            <div className="booking-step6-upload-action">
                              <iconify-icon icon="solar:check-circle-bold" width="17"></iconify-icon>
                              <span>Receipt attached · tap to change</span>
                            </div>
                          </>
                        ) : (
                          <div className="booking-step6-upload-empty">
                            <div className="booking-step6-upload-icon">
                              <iconify-icon icon="solar:upload-minimalistic-bold" width="22"></iconify-icon>
                            </div>
                            <p>Tap to upload your GCash receipt</p>
                            <span>JPG or PNG screenshot of your successful transaction</span>
                          </div>
                        )}
                      </label>

                      <div className="booking-step6-proof-notes">
                        <span><iconify-icon icon="solar:check-circle-bold" width="13"></iconify-icon> Successful transaction screenshot</span>
                        <span><iconify-icon icon="solar:check-circle-bold" width="13"></iconify-icon> Exact ₱500 amount</span>
                      </div>

                      <div className="booking-step6-info-card">
                        <iconify-icon icon="solar:info-circle-bold" width="17"></iconify-icon>
                        <p>
                          Your booking stays <strong>pending confirmation</strong> until our team verifies your payment.
                          The remaining balance is collected <strong>on your appointment day</strong>.
                        </p>
                      </div>
                    </section>
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            {!bookingDone && (() => {
              // ── Per-step validity — single source of truth ──────────────────
              const contactCompact = (bookingForm.contactNo || '').replace(/\s/g, '');
              const contactOk =
                !!contactCompact &&
                (isValidPhilippineBookingContact(bookingForm.contactNo || '') ||
                  /^\+[1-9]\d{7,14}$/.test(contactCompact));
              const garageVForPlate =
                bookingSelectedVehicleIdx >= 0 && bookingSelectedVehicleIdx < vehicles.length
                  ? vehicles[bookingSelectedVehicleIdx]
                  : undefined;
              const effectivePlateRaw =
                (bookingForm.vehiclePlate || '').trim() ||
                resolveGarageVehiclePlate(garageVForPlate);
              const plateNormStep = normalizePlateNumber(effectivePlateRaw);
              const plateOk = plateNormStep.length >= 4 && plateNormStep.length <= 9;
              const bookingVehicleChosen = bookingSelectedVehicleIdx >= 0 && bookingSelectedVehicleIdx < vehicles.length;
              const step1Valid = !!bookingForm.service && bookingVehicleChosen;
              const vehicleFieldsValid =
                !!bookingForm.vehicleMake &&
                !!(bookingForm.vehicleModel || '').trim() &&
                !!bookingForm.vehicleColor &&
                plateOk &&
                !!bookingForm.vehicleCategory;
              const step2Valid = contactOk && vehicleFieldsValid;
              const selectedSlotStatus = slotStatuses.find(s => s.time === bookingForm.time)?.status;
              const step3Valid =
                !!bookingForm.date &&
                !!bookingForm.time &&
                selectedSlotStatus === 'AVAILABLE' &&
                !slotError;
              const step3FooterDateLabel = bookingForm.date
                ? new Date(`${bookingForm.date}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
                : '';
              const step3FooterHint =
                !bookingForm.date ? 'Select a date' :
                  !bookingForm.time ? 'Select a time' :
                    slotError ? 'Your selected time is no longer available' :
                      selectedSlotStatus !== 'AVAILABLE' ? 'Selected time is no longer available' :
                        `${step3FooterDateLabel} · ${bookingForm.time} selected`;
              const step4Valid = true; // Summary step — always passable, just review
              const step5Valid = bookingAgreed && bookingTermsReachedEnd;
              const step6Valid = !!bookingDownpaymentProof && !bookingSubmitting;

              const isStepInvalid =
                (bookingStep === 1 && !step1Valid) ||
                (bookingStep === 2 && !step2Valid) ||
                (bookingStep === 3 && !step3Valid) ||
                (bookingStep === 5 && !step5Valid);

              // Hint shown below button when blocked
	                const hintText =
	                  bookingStep === 1 ? (
	                    !bookingVehicleChosen ? 'Select a vehicle to continue' :
	                    !bookingForm.service ? 'Select a protection package to continue' : ''
	                  ) :
	                    bookingStep === 2 ? (!step2Valid ? 'Complete all required fields above' : '') :
	                      bookingStep === 3 ? step3FooterHint :
	                      bookingStep === 5
	                        ? !bookingTermsReachedEnd
	                          ? 'Scroll to the bottom of the terms to enable the checkbox.'
	                          : !bookingAgreed
	                            ? 'Check the box to agree to the Terms and Conditions.'
	                            : ''
	                          : bookingStep === 6 && !bookingDownpaymentProof
                                ? 'Upload your GCash receipt to submit your booking for payment review.'
                                : '';
                const selectedBookingService = bookingPackages.find((svc: any) => svc.id === bookingForm.service);
                const isStep3Footer = bookingStep === 3;

                return (
                  <div className={`booking-service-footer shrink-0 border-0 py-4 ${bookingStep === 3 ? 'booking-step3-footer relative z-10 border-t border-slate-100 px-6 sm:px-8' : 'customer-modal-sticky px-5'}`}>
                    <div className={bookingStep === 3 ? 'booking-step3-footer-inner' : undefined}>
                    {bookingStep === 1 && selectedBookingService && (
                      <div className="booking-service-footer-summary mb-3 rounded-2xl border-0 bg-white px-3.5 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-black text-slate-950">{selectedBookingService.name}</p>
                            <p className="mt-0.5 truncate text-xs font-semibold text-slate-500">{selectedBookingService.duration}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] font-bold text-slate-400">Total</p>
                            <p className="text-lg font-black text-slate-950">₱{bookingForm.servicePrice.toLocaleString()}</p>
                          </div>
                        </div>
                      </div>
                    )}
                    <div
                      style={{
                      display: 'grid',
                      gridTemplateColumns: bookingStep > 1 ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)',
                      gap: 10,
                      marginBottom: hintText ? 8 : 0,
                    }}
                  >
	                    {bookingStep > 1 && (
	                      <button type="button"
	                        onClick={() => { setSlotError(''); setStep2Errors({}); setBookingStep(s => s - 1); }}
	                        disabled={bookingSubmitting}
	                        style={{
                            width: '100%',
                            padding: '11px 16px',
                            borderRadius: 14,
                            border: 'none',
                            background: isStep3Footer ? 'linear-gradient(180deg,#ffffff,#eff6ff)' : 'linear-gradient(180deg,#ffffff,#f1f5f9)',
                            fontSize: 13,
                            fontWeight: 600,
                            color: isStep3Footer ? '#2563eb' : '#475569',
                            cursor: bookingSubmitting ? 'not-allowed' : 'pointer',
                            transition: 'all 0.2s ease',
                            boxShadow: isStep3Footer ? '0 8px 22px -16px rgba(37,99,235,0.28)' : '0 4px 16px -6px rgba(15,23,42,0.12)'
                          }}>
	                        Back
	                      </button>
	                    )}

                    {bookingStep < 6 ? (
                      <button type="button"
                        disabled={isStepInvalid}
                        onClick={() => {
                          if (bookingStep === 2) {
                            // Trigger inline errors on fields even if button was somehow clickable
                            const errs: Record<string, string> = {};
                            const cc = (bookingForm.contactNo || '').replace(/\s/g, '');
                            if (!(bookingForm.contactNo || '').trim()) errs.contactNo = 'Contact number is required.';
                            else if (!isValidPhilippineBookingContact(bookingForm.contactNo || '') && !/^\+[1-9]\d{7,14}$/.test(cc)) {
                              errs.contactNo = 'Enter a valid PH mobile (09…) or international number.';
                            }
                            {
                              const gv =
                                bookingSelectedVehicleIdx >= 0 && bookingSelectedVehicleIdx < vehicles.length
                                  ? vehicles[bookingSelectedVehicleIdx]
                                  : undefined;
                              const mergedPlate =
                                (bookingForm.vehiclePlate || '').trim() || resolveGarageVehiclePlate(gv);
                              if (!mergedPlate) errs.vehiclePlate = 'Plate number is required.';
                              else if (!plateOk) errs.vehiclePlate = 'Use 4–9 letters/numbers (spaces ignored).';
                            }
                            if (!(bookingSelectedVehicleIdx >= 0 && bookingSelectedVehicleIdx < vehicles.length)) {
                              if (!bookingForm.vehicleMake) errs.vehicleMake = 'Select a brand.';
                              if (!(bookingForm.vehicleModel || '').trim()) errs.vehicleModel = 'Model is required.';
                              if (!bookingForm.vehicleColor) errs.vehicleColor = 'Select a color.';
                              if (!bookingForm.vehicleCategory) errs.vehicleCategory = 'Select vehicle type.';
                            }
                            if (Object.keys(errs).length > 0) {
                              setStep2Errors(errs);
                              const firstErr = Object.values(errs)[0];
                              toast.warning('Please fix the form', { description: firstErr, duration: 3500 });
                              return;
                            }
                            setStep2Errors({});
                          }
                          // Guard: prevent Step 3 advance if slot is invalid
                          if (bookingStep === 3 && !step3Valid) return;
                          const nextStep = bookingStep + 1;
                          if (nextStep === 3) {
                            fetchMonthAvailability(bookingCalMonth.getFullYear(), bookingCalMonth.getMonth());
                          }
                          setBookingStep(nextStep);
                        }}
                        style={{
                          width: '100%',
                          padding: '12px 16px', borderRadius: 14, border: 'none',
	                          fontSize: 13, fontWeight: 700, letterSpacing: '0.01em', transition: 'all 0.25s ease',
	                          cursor: isStepInvalid ? 'not-allowed' : 'pointer',
	                          background: isStepInvalid ? (isStep3Footer ? '#eaf3ff' : '#e2e8f0') : 'linear-gradient(135deg,#2563EB,#1D4ED8)',
	                          color: isStepInvalid ? (isStep3Footer ? '#7da3d9' : '#94a3b8') : '#fff',
	                          boxShadow: isStepInvalid ? (isStep3Footer ? 'inset 0 1px 0 rgba(255,255,255,0.9)' : 'none') : '0 10px 32px -10px rgba(37,99,235,0.32)',
	                          opacity: isStepInvalid ? 0.7 : 1,
	                        }}>
                          Continue →
                      </button>
                    ) : (
	                      <button
                          type="button"
                          onClick={submitBooking}
                          disabled={!step6Valid}
                          className={`booking-step6-confirm-button ${step6Valid ? 'is-ready' : 'is-disabled'}`}
                        >
	                        {bookingSubmitting ? (
	                          <>
	                            <span style={{ width: 14, height: 14, border: '2px solid rgba(255,255,255,0.3)', borderTopColor: '#fff', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.7s linear infinite' }} />
	                            Submitting…
	                          </>
	                        ) : (
                            <>
                              <iconify-icon icon={step6Valid ? 'solar:shield-check-bold' : 'solar:lock-keyhole-bold'} width="17"></iconify-icon>
                              {step6Valid ? 'Confirm Booking for Review' : 'Upload Receipt to Continue'}
                            </>
                          )}
	                      </button>
                    )}
                  </div>

		                  {/* Inline hint — what's blocking the button */}
		                  {hintText && (
		                    <p style={{ fontSize: 11, color: isStep3Footer ? (step3Valid ? '#2563eb' : '#7da3d9') : '#94a3b8', textAlign: 'center', fontWeight: step3Valid && isStep3Footer ? 700 : 500, letterSpacing: '0.01em' }}>
		                      {hintText}
		                    </p>
	                  )}
                    </div>
                </div>
              );
            })()}

          </div>
        </div>
      )}

      {orderReceiptPdfUrl && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="fixed inset-0 z-[110] flex flex-col items-center justify-center bg-black/75 p-4"
              role="dialog"
              aria-modal="true"
              aria-label="Payment receipt"
              onClick={closeCustomerOrderReceiptPdf}
            >
              <div
                className="relative flex w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl max-h-[90vh]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3">
                  <div>
                    <p className="text-sm font-bold text-slate-800">Official AutoSPF+ Receipt</p>
                    <p className="text-[11px] text-slate-500">Professional digital copy</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <a
                      href={orderReceiptPdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                    >
                      Open in new tab
                    </a>
                    <a
                      href={orderReceiptPdfUrl}
                      download={orderReceiptPdfName}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                    >
                      Download
                    </a>
                    <button
                      type="button"
                      onClick={closeCustomerOrderReceiptPdf}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <iframe
                  title="Receipt PDF"
                  src={orderReceiptPdfUrl}
                  className="min-h-[70vh] w-full flex-1 border-0 bg-slate-100"
                />
              </div>
            </div>,
            document.body,
          )
        : null}

      {/* Tracker stage photos — in-page gallery */}
      {trackerEvidenceLightbox && (() => {
        const lb = trackerEvidenceLightbox;
        const current = lb.items[lb.index];
        if (!current) return null;
        const total = lb.items.length;
        const canPrev = lb.index > 0;
        const canNext = lb.index < total - 1;
        const ariaTitle = `${lb.stepTitle} — ${current.label}`;
        const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const hiResSrc = toCloudinaryHighResDeliveryUrl(current.url, dpr);
        return (
        <div
          className="customer-modal-layer fixed inset-0 z-[110] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label={ariaTitle}
          onClick={() => setTrackerEvidenceLightbox(null)}
        >
          <div className="customer-modal-panel relative max-w-4xl w-full max-h-[90vh] flex flex-col px-10 sm:px-12" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setTrackerEvidenceLightbox(null)}
              className="absolute -top-11 right-0 text-white/85 hover:text-white text-sm font-semibold flex items-center gap-1 z-10"
            >
              <iconify-icon icon="solar:close-circle-linear" width="20"></iconify-icon>
              Close
            </button>
            <div className="relative flex w-full items-center justify-center">
              {total > 1 && (
                <button
                  type="button"
                  disabled={!canPrev}
                  aria-label="Previous photo"
                  onClick={() =>
                    setTrackerEvidenceLightbox((p) =>
                      p && p.index > 0 ? { ...p, index: p.index - 1 } : p,
                    )
                  }
                  className="absolute left-0 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white shadow-lg transition hover:bg-black/60 disabled:pointer-events-none disabled:opacity-25 sm:h-11 sm:w-11"
                >
                  <iconify-icon icon="solar:alt-arrow-left-bold" width="22"></iconify-icon>
                </button>
              )}
              <img
                key={hiResSrc}
                src={hiResSrc}
                alt=""
                className="w-full max-h-[min(85vh,900px)] object-contain rounded-2xl shadow-2xl border border-white/10 bg-slate-950/40"
              />
              {total > 1 && (
                <button
                  type="button"
                  disabled={!canNext}
                  aria-label="Next photo"
                  onClick={() =>
                    setTrackerEvidenceLightbox((p) =>
                      p && p.index < p.items.length - 1 ? { ...p, index: p.index + 1 } : p,
                    )
                  }
                  className="absolute right-0 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white shadow-lg transition hover:bg-black/60 disabled:pointer-events-none disabled:opacity-25 sm:h-11 sm:w-11"
                >
                  <iconify-icon icon="solar:alt-arrow-right-bold" width="22"></iconify-icon>
                </button>
              )}
            </div>
            <p className="text-center text-white/85 text-xs mt-3 font-medium">{ariaTitle}</p>
            {total > 1 && (
              <p className="text-center text-white/50 text-[11px] mt-1 font-medium tabular-nums">
                {lb.index + 1} / {total} — use arrows or keys ← →
              </p>
            )}
          </div>
        </div>
        );
      })()}

      {/* Feedback Modal */}
      {feedbackOpen && (
        <div className="customer-modal-layer fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(15,23,42,.5)', backdropFilter: 'blur(4px)' }}>
          <div className="customer-modal-panel bg-white rounded-2xl w-full max-w-[440px] overflow-hidden" style={{ boxShadow: '0 25px 50px -12px rgba(0,0,0,.25), 0 0 0 1px rgba(0,0,0,.03)', animation: 'customerModalPanelIn .18s cubic-bezier(0.22,1,0.36,1) both' }} onClick={e => e.stopPropagation()}>
            {!feedbackSubmitted ? (
              <>
                {/* Gradient Header */}
                <div className="relative px-6 pt-6 pb-5" style={{ background: 'linear-gradient(135deg, #1d4ed8 0%, #1d4ed8 50%, #60a5fa 100%)' }}>
                  <button onClick={() => { setFeedbackOpen(false); setFeedbackRating(0); setFeedbackHover(0); setFeedbackText(''); }} className="absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center transition-colors" style={{ backgroundColor: 'rgba(255,255,255,.15)' }} onMouseOver={e => (e.currentTarget.style.backgroundColor = 'rgba(255,255,255,.25)')} onMouseOut={e => (e.currentTarget.style.backgroundColor = 'rgba(255,255,255,.15)')}>
                    <iconify-icon icon="solar:close-circle-linear" width="18" style={{ color: '#fff' }}></iconify-icon>
                  </button>
                  <div className="flex items-center gap-2 mb-2">
                    <div className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest" style={{ backgroundColor: 'rgba(255,255,255,.2)', color: '#fff' }}>Service Complete</div>
                  </div>
                  <h2 className="font-bold text-xl text-white leading-tight">How was your experience?</h2>
                  <p className="text-blue-100 text-sm mt-1 opacity-80">Your feedback helps us deliver the best service.</p>
                </div>

                <div className="px-6 py-5 space-y-5">
                  {/* Vehicle Chip */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50" style={{ border: '1px solid #e2e8f0' }}>
                    <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-blue-500 to-blue-500 flex items-center justify-center shrink-0">
                      <iconify-icon icon="solar:car-bold" width="20" style={{ color: '#fff' }}></iconify-icon>
                    </div>
                    <div className="flex-1 min-w-0">
                      <select value={feedbackVehicle} onChange={e => setFeedbackVehicle(e.target.value)} className="w-full text-sm font-semibold text-slate-900 bg-transparent border-none p-0 focus:outline-none focus:ring-0 cursor-pointer appearance-none">
                        <option>Tesla Model 3</option>
                        <option>Honda Civic</option>
                      </select>
                      <p className="text-[11px] text-slate-500">Detailing · Premium Package</p>
                    </div>
                    <iconify-icon icon="solar:alt-arrow-down-linear" width="16" style={{ color: '#94a3b8' }}></iconify-icon>
                  </div>

                  {/* Star Rating */}
                  <div className="text-center">
                    <div className="flex justify-center gap-2 mb-2">
                      {[1, 2, 3, 4, 5].map(star => (
                        <button key={star} type="button" onMouseEnter={() => setFeedbackHover(star)} onMouseLeave={() => setFeedbackHover(0)} onClick={() => setFeedbackRating(star)} className="transition-all duration-150" style={{ transform: star <= (feedbackHover || feedbackRating) ? 'scale(1.15)' : 'scale(1)' }}>
                          <iconify-icon icon={star <= (feedbackHover || feedbackRating) ? 'solar:star-bold' : 'solar:star-linear'} width="36" style={{ color: star <= (feedbackHover || feedbackRating) ? '#f59e0b' : '#d1d5db', filter: star <= (feedbackHover || feedbackRating) ? 'drop-shadow(0 2px 4px rgba(245,158,11,.3))' : 'none' }}></iconify-icon>
                        </button>
                      ))}
                    </div>
                    {feedbackRating > 0 && (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-100">
                        <span className="text-base">{feedbackRating === 5 ? '🤩' : feedbackRating === 4 ? '😊' : feedbackRating === 3 ? '😐' : feedbackRating === 2 ? '😕' : '😞'}</span>
                        <span className="text-xs font-semibold text-amber-700">{feedbackRating === 5 ? 'Outstanding!' : feedbackRating === 4 ? 'Great experience!' : feedbackRating === 3 ? 'It was okay' : feedbackRating === 2 ? 'Could be better' : 'Needs improvement'}</span>
                      </div>
                    )}
                  </div>

                  {/* Review text */}
                  <div>
                    <label className="text-[13px] font-semibold text-slate-700 block mb-1.5">Tell us more</label>
                    <div className="relative">
                      <textarea value={feedbackText} onChange={e => setFeedbackText(e.target.value)} rows={3} maxLength={500} placeholder="Share details about your experience — what went well, what we could improve..." className="w-full px-4 py-3 border border-slate-200 rounded-xl text-sm text-slate-900 bg-white resize-none focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all placeholder:text-slate-400" />
                      <div className="flex items-center justify-between mt-1.5 px-1">
                        <div className="flex gap-1">
                          {['😍', '👍', '🔥', '💯'].map(emoji => (
                            <button key={emoji} type="button" onClick={() => setFeedbackText(prev => prev + emoji)} className="w-7 h-7 rounded-md hover:bg-slate-100 flex items-center justify-center text-sm transition-colors">{emoji}</button>
                          ))}
                        </div>
                        <span className={`text-[11px] font-medium ${feedbackText.length > 450 ? 'text-amber-500' : 'text-slate-400'}`}>{feedbackText.length}/500</span>
                      </div>
                    </div>
                  </div>

                  {/* Submit */}
                  <button onClick={handleFeedbackSubmit} disabled={feedbackRating === 0 || !feedbackText.trim()} className={`w-full py-3 rounded-xl font-semibold text-sm transition-all flex items-center justify-center gap-2 ${feedbackRating > 0 && feedbackText.trim() ? 'text-white shadow-lg hover:shadow-xl hover:-translate-y-0.5' : 'bg-slate-100 text-slate-400 cursor-not-allowed'}`} style={feedbackRating > 0 && feedbackText.trim() ? { background: 'linear-gradient(135deg, #1d4ed8, #1d4ed8)' } : {}}>
                    <iconify-icon icon="solar:star-shine-bold" width="18"></iconify-icon>
                    Submit Review
                  </button>

                  <p className="text-[11px] text-slate-400 text-center leading-relaxed">Your review will be featured in our <span className="font-semibold text-blue-600">Trusted by Car Enthusiasts</span> section.</p>
                </div>
              </>
            ) : (
              /* Success state */
              <div className="px-6 py-14 text-center" style={{ animation: 'customerModalPanelIn .18s cubic-bezier(0.22,1,0.36,1) both' }}>
                <div className="w-20 h-20 rounded-full mx-auto mb-5 flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #d1fae5, #a7f3d0)' }}>
                  <iconify-icon icon="solar:check-circle-bold" width="48" style={{ color: '#059669' }}></iconify-icon>
                </div>
                <h3 className="font-bold text-xl text-slate-900 mb-2">Thank you, Alex! 🎉</h3>
                <p className="text-sm text-slate-500 max-w-[280px] mx-auto leading-relaxed">Your review has been submitted and will appear in our testimonials. We appreciate your support!</p>
                <div className="mt-5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-100">
                  <iconify-icon icon="solar:star-bold" width="14" style={{ color: '#f59e0b' }}></iconify-icon>
                  <span className="text-xs font-semibold text-emerald-700">{feedbackRating} Star Review Published</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Feedback Toast */}
      {feedbackToast && (
        <div className="fixed bottom-6 right-6 z-[110] flex items-center gap-3 bg-white px-5 py-3.5 rounded-xl shadow-lg border border-slate-200" style={{ animation: 'slideUp .3s ease-out' }}>
          <div className="w-8 h-8 rounded-full bg-emerald-50 flex items-center justify-center shrink-0">
            <iconify-icon icon="solar:check-circle-bold" width="20" style={{ color: '#10b981' }}></iconify-icon>
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">Feedback submitted!</p>
            <p className="text-xs text-slate-500">Your review is now live. Thank you!</p>
          </div>
          <button onClick={() => setFeedbackToast(false)} className="text-slate-400 hover:text-slate-600 ml-2">
            <iconify-icon icon="solar:close-circle-linear" width="18"></iconify-icon>
          </button>
        </div>
      )}

      <style>{`
      @keyframes slideUp {
        from { opacity: 0; transform: translateY(16px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes modalIn {
        from { opacity: 0; transform: scale(.95) translateY(8px); }
        to { opacity: 1; transform: scale(1) translateY(0); }
      }
      @keyframes ring {
        0% { transform: rotate(0); }
        5% { transform: rotate(15deg); }
        10% { transform: rotate(-10deg); }
        15% { transform: rotate(15deg); }
        20% { transform: rotate(-10deg); }
        25% { transform: rotate(0); }
        100% { transform: rotate(0); }
      }
      @keyframes scanLine {
        0% { top: 0%; opacity: 0; }
        10% { opacity: 1; }
        90% { opacity: 1; }
        100% { top: 100%; opacity: 0; }
      }
      @keyframes fadeInScale {
        from { opacity: 0; transform: scale(0.7); }
        to { opacity: 1; transform: scale(1); }
      }
      @keyframes heroFloatA {
        0%, 100% { transform: translate3d(0, 0, 0); }
        50% { transform: translate3d(0, -12px, 0); }
      }
      @keyframes heroFloatB {
        0%, 100% { transform: translate3d(0, 0, 0); }
        50% { transform: translate3d(-10px, 10px, 0); }
      }
      @keyframes heroSweep {
        0% { transform: translateX(-120%); opacity: 0; }
        20% { opacity: 1; }
        80% { opacity: 1; }
        100% { transform: translateX(120%); opacity: 0; }
      }
      @keyframes gradientMove {
        0% { background-position: 0% 50%; }
        100% { background-position: 100% 50%; }
      }
      @keyframes floatCard {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-4px); }
      }
      @keyframes activePulse {
        0%, 100% { box-shadow: 0 16px 30px rgba(15, 23, 42, 0.18); }
        50% { box-shadow: 0 24px 40px rgba(14, 165, 233, 0.28); }
      }
      @keyframes glowPulse {
        0%, 100% { box-shadow: 0 0 20px rgba(251, 191, 36, 0.25); }
        50% { box-shadow: 0 0 35px rgba(251, 191, 36, 0.45); }
      }
      @keyframes shimmerGlow {
        0% { background-position: -200% 0; }
        100% { background-position: 200% 0; }
      }
      @keyframes spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
    `}</style>

      {/* Edit Vehicle Modal — same shell + form as Add Vehicle */}
      <AnimatePresence>
        {editVehicleOpen && (
          <motion.div
            key="customer-edit-vehicle-modal-layer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="customer-modal-layer fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xl sm:p-5"
            onClick={() => {
              if (editVehiclePending) return;
              setEditVehicleOpen(false);
              setEditVehicleErrors({});
              setEditVehicleApiError('');
            }}
          >
            <motion.div
              key="customer-edit-vehicle-modal-panel"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985, y: 8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="customer-modal-panel customer-vehicle-modal customer-vehicle-modal--premium flex w-full max-w-3xl flex-col overflow-hidden rounded-[1.75rem] border-0 bg-white"
              onClick={e => e.stopPropagation()}
              style={{ maxHeight: '94vh' }}
            >
              <div className="customer-vehicle-header flex shrink-0 items-center justify-between gap-4 border-0 px-5 py-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="customer-vehicle-header-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white">
                    <iconify-icon icon="solar:garage-bold" width="22"></iconify-icon>
                  </div>
                  <div className="min-w-0">
                    <p className="customer-vehicle-eyebrow">My garage</p>
                    <h3 className="text-lg font-bold tracking-tight text-slate-950">Edit Vehicle</h3>
                    <p className="mt-0.5 text-xs font-medium text-slate-500">Update your garage profile for booking.</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={editVehiclePending}
                  onClick={() => {
                    if (editVehiclePending) return;
                    setEditVehicleOpen(false);
                    setEditVehicleErrors({});
                    setEditVehicleApiError('');
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border-0 bg-white text-slate-500 shadow-md shadow-slate-900/10 transition-all duration-200 hover:bg-slate-50 hover:text-slate-900 hover:shadow-lg disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  aria-label="Close"
                >
                  <iconify-icon icon="solar:close-circle-linear" width="18"></iconify-icon>
                </button>
              </div>

              <form
                className="customer-modal-scroll customer-vehicle-form min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 sm:py-6 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveEditVehicle();
                }}
              >
                <VehicleGarageForm
                  variant="customer-rich"
                  values={editVehicleForm}
                  experience="customer-edit"
                  onChange={setEditVehicleForm}
                  errors={editVehicleErrors}
                  onClearError={(field) => setEditVehicleErrors((er) => ({ ...er, [field]: '' }))}
                  showCustomColorInput={editVehicleShowColorInput}
                  onShowCustomColorInput={setEditVehicleShowColorInput}
                  apiError={editVehicleApiError}
                  showPricingPreview
                  bookingPackages={bookingPackages}
                  enableVehicleDatabase
                  footerHint={
                    <>
                      Changes apply to future bookings. Open <span className="font-semibold text-slate-800">Book</span> on this vehicle when you are ready to schedule.
                    </>
                  }
                />

                <div className="customer-modal-sticky customer-vehicle-actions sticky bottom-0 -mx-5 flex flex-col gap-3 border-0 bg-white/95 px-5 pt-4 shadow-[0_-12px_32px_-16px_rgba(15,23,42,0.08)] backdrop-blur sm:-mx-6 sm:flex-row sm:px-6">
                  <motion.button
                    type="button"
                    disabled={editVehiclePending}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => {
                      if (editVehiclePending) return;
                      setEditVehicleOpen(false);
                      setEditVehicleErrors({});
                      setEditVehicleApiError('');
                    }}
                    className="flex-1 rounded-2xl border border-slate-200/75 bg-gradient-to-b from-white to-slate-50/90 py-3 text-sm font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.9)] transition-all hover:border-slate-300/85 hover:shadow-[0_4px_14px_-6px_rgba(15,23,42,0.1)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Cancel
                  </motion.button>
                  <motion.button
                    type="submit"
                    disabled={editVehiclePending}
                    whileTap={{ scale: 0.98 }}
                    className="customer-vehicle-btn-primary flex-1 rounded-2xl py-3.5 text-sm font-semibold text-white transition-all duration-200 disabled:opacity-80 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
                  >
                    {editVehiclePending ? (
                      <span className="flex items-center justify-center gap-2">
                        <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                        </svg>
                        <span>Saving...</span>
                      </span>
                    ) : (
                      <span>Save Changes</span>
                    )}
                  </motion.button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Vehicle History Modal */}
      {vehicleHistoryOpen && vehicleHistoryVehicle && (
        <div
          className="customer-modal-layer fixed inset-0 z-[100] flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,.45)', backdropFilter: 'blur(5px)' }}
          onClick={() => setVehicleHistoryOpen(false)}
        >
          <div
            className="customer-modal-panel bg-white rounded-2xl w-full max-w-md shadow-2xl shadow-slate-900/15 overflow-hidden"
            onClick={e => e.stopPropagation()}
            style={{ animation: 'customerModalPanelIn .18s cubic-bezier(0.22,1,0.36,1) both', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 pt-5 pb-4 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center">
                  <iconify-icon icon="solar:car-bold" width="18" style={{ color: '#475569' }}></iconify-icon>
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold text-gray-900">{vehicleHistoryVehicle.name}</h3>
                  <p className="text-xs text-gray-400">{vehicleHistoryVehicle.plate} · {vehicleHistoryVehicle.type}</p>
                </div>
              </div>
              <button onClick={() => setVehicleHistoryOpen(false)} className="w-7 h-7 flex items-center justify-center rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors">
                <iconify-icon icon="solar:close-circle-linear" width="18"></iconify-icon>
              </button>
            </div>

            {/* Body */}
            <div className="customer-modal-scroll booking-body min-h-0 flex-1 overflow-y-auto" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
              {vehicleHistoryLoading ? (
                <div className="flex flex-col items-center justify-center py-12 gap-3">
                  <div className="w-8 h-8 border-2 border-gray-200 border-t-gray-600 rounded-full animate-spin"></div>
                  <p className="text-sm text-gray-400">Loading history...</p>
                </div>
              ) : vehicleHistoryOrders.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
                  <div className="w-14 h-14 bg-slate-50 rounded-full flex items-center justify-center mb-3">
                    <iconify-icon icon="solar:history-linear" width="26" style={{ color: '#94a3b8' }}></iconify-icon>
                  </div>
                  <p className="text-[14px] font-semibold text-gray-800">No service history yet</p>
                  <p className="text-xs text-gray-400 mt-1 mb-5">This vehicle has no bookings on record.</p>
                  <button
	                    onClick={() => { setVehicleHistoryOpen(false); openBookingModal(vehicleHistoryVehicle); }}
	                    className={CUSTOMER_PRIMARY_BUTTON}
                  >
                    Book a Service Now
                  </button>
                </div>
              ) : (
                <div className="p-5 space-y-3">
                  <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-3">
                    {vehicleHistoryOrders.length} service{vehicleHistoryOrders.length !== 1 ? 's' : ''} found
                  </p>
                  {vehicleHistoryOrders.map((order: any, i: number) => {
                    const statusColors: Record<string, string> = {
                      completed: 'bg-green-50 text-green-700',
                      released: 'bg-green-50 text-green-700',
                      done: 'bg-green-50 text-green-700',
                      pending: 'bg-amber-50 text-amber-700',
                      confirmed: 'bg-blue-50 text-blue-700',
                      'in-progress': 'bg-emerald-50 text-emerald-700',
                      cancelled: 'bg-red-50 text-red-600',
                    };
                    const statusColor = statusColors[order.status] || 'bg-gray-100 text-gray-600';
                    const dateStr = order.bookingDate || order.date
                      ? parseBookingCalendarDate(order.bookingDate || order.date)?.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) || '—'
                      : '—';
                    return (
                      <div
                        key={i}
                        className="rounded-2xl p-4 bg-gradient-to-br from-slate-50 to-slate-100/60 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.08)] hover:shadow-[0_6px_20px_-6px_rgba(15,23,42,0.12)] transition-shadow duration-200"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="text-[14px] font-semibold text-gray-900 truncate">{order.serviceType || order.serviceName || 'Service'}</p>
                            <p className="text-xs text-gray-400 mt-0.5">{dateStr}{order.bookingTime ? ` at ${order.bookingTime}` : ''}</p>
                          </div>
                          <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${statusColor}`}>
                            {order.status}
                          </span>
                        </div>
                        {order.price > 0 && (
                          <p className="text-sm font-bold text-gray-800 mt-2">₱{Number(order.price).toLocaleString()}</p>
                        )}
                        {order.notes && (
                          <p className="text-xs text-gray-400 mt-1 italic">"{order.notes}"</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            {!vehicleHistoryLoading && vehicleHistoryOrders.length > 0 && (
              <div className="px-5 pt-3 pb-5 shrink-0 bg-gradient-to-t from-white via-white to-slate-50/30">
                <button
                  onClick={() => { setVehicleHistoryOpen(false); openBookingModal(vehicleHistoryVehicle); }}
                  className="w-full py-2.5 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2 shadow-lg shadow-slate-900/20"
                >
                  <iconify-icon icon="solar:calendar-add-linear" width="16"></iconify-icon>
                  Book Again
                </button>
              </div>
            )}
          </div>
        </div>
      )}

    </>
  );
}
