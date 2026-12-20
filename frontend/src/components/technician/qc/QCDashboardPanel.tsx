import React, { useState, useCallback, useEffect } from 'react';
import { CheckCircle2, AlertTriangle, TrendingUp, RefreshCw, Sparkles, Receipt, XCircle, ScanSearch, Clock } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { QCScanDamageMapData, QCScanMapDamage } from '@/lib/qc-scan-review';
import QCScanDamageMap from './QCScanDamageMap';
import { QCScanPhotoDialog } from './QCScanReviewDetails';
import QCSidebar from './QCSidebar';
import QCTopbar from './QCTopbar';
import QCDashboardView from './QCDashboardView';
import QCJobsTable from './QCJobsTable';
import QCJobDetailView from './QCJobDetailView';
import QCChecklistPanel from './QCChecklistPanel';
import QCAIDetectionCard from './QCAIDetectionCard';
import QCLiveTrackerView from './QCLiveTrackerView';
import QCNotificationCenter from './QCNotificationCenter';
import {
  getQCJobWorkflowAction,
  stashLiveTrackerDeepLinkJobId,
} from '@/lib/qc-job-workflow';
import { useQCData } from '@/hooks/useQCData';
import { useQCWorkspace } from '@/hooks/useQCWorkspace';
import { DEFAULT_QC_QUERY, type QCQueueQuery } from '@/lib/qc-workspace';
import { useQualityNotifications } from '@/hooks/useQualityNotifications';
import type { SystemNotification } from '@/lib/notification-service';

type QCView = 'dashboard' | 'jobs' | 'job-detail' | 'ai-detection' | 'live-tracker';

// ─── AI Detection View — types ────────────────────────────────────────────────
interface ScanDmg extends QCScanMapDamage {
  type: string;
  damageSubtype?: string;
  component?: string;
  severity: 'unassessed' | 'high' | 'medium' | 'low';
  confidence: number;   // 0–1
  affectedArea: string;
  description: string;
  urgency: string;
}
interface AiScanDoc extends QCScanDamageMapData {
  _id: string;
  customer?: { _id?: string; name?: string; firstName?: string; lastName?: string; email?: string };
  overallCondition: string;
  summary: string;
  damages: ScanDmg[];
  createdAt: string;
}

const AI_SCANS_CACHE_TTL_MS = 20_000;
let aiScansCache: { data?: AiScanDoc[]; updatedAt: number; inFlight?: Promise<AiScanDoc[]> } = {
  updatedAt: 0,
};

const fetchQcAiScans = async (force = false): Promise<AiScanDoc[]> => {
  const now = Date.now();
  if (!force && aiScansCache.inFlight) return aiScansCache.inFlight;
  if (!force && aiScansCache.data && now - aiScansCache.updatedAt < AI_SCANS_CACHE_TTL_MS) {
    return aiScansCache.data;
  }

  const inFlight = api.get('/ai/scans', {
    params: { limit: 20, includeTotal: false },
  }).then((response) => response.data.data || []);
  aiScansCache = { ...aiScansCache, inFlight };
  try {
    const data = await inFlight;
    if (aiScansCache.inFlight === inFlight) {
      aiScansCache = { data, updatedAt: Date.now() };
    }
    return data;
  } catch (error) {
    if (aiScansCache.inFlight === inFlight) {
      aiScansCache = { ...aiScansCache, inFlight: undefined };
    }
    throw error;
  }
};

// ─── Confidence helpers ───────────────────────────────────────────────────────
// Note: `!border-*` is required in the QC workspace — the global `* { border-color }`
// rule in index.css is unlayered and otherwise overrides Tailwind border colors.
const confidenceTone = (pct: number) =>
  pct >= 80 ? { bar: 'bg-emerald-500', text: 'text-emerald-700', label: 'High' }
  : pct >= 65 ? { bar: 'bg-amber-500', text: 'text-amber-700', label: 'Medium' }
  : { bar: 'bg-rose-500', text: 'text-rose-700', label: 'Low' };

function ConfBar({ value }: { value: number }) {
  const pct = Math.round((value || 0) * 100);
  const tone = confidenceTone(pct);
  return (
    <div className="flex items-center gap-3">
      <div
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/70"
        role="progressbar"
        aria-label="AI confidence"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className={`h-full rounded-full ${tone.bar} transition-all duration-500`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`w-[84px] text-right text-[11px] font-semibold tabular-nums ${tone.text}`}>
        {pct}% · {tone.label}
      </span>
    </div>
  );
}

const sevBadge = (s: string) =>
  s === 'high'   ? 'bg-rose-50 text-rose-700 !border-rose-200' :
  s === 'medium' ? 'bg-amber-50 text-amber-700 !border-amber-200' :
  s === 'low'    ? 'bg-emerald-50 text-emerald-700 !border-emerald-200' :
                   'bg-white text-slate-600 !border-slate-200';

const sectionLabel = 'text-[11px] font-semibold uppercase tracking-wider text-slate-500';

// ─── Single scan card ─────────────────────────────────────────────────────────
function ScanCard({
  scan, decision, onDecide,
}: {
  scan: AiScanDoc;
  decision?: 'confirmed';
  onDecide: (id: string, d: 'confirmed' | 'rejected') => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  const customerName =
    scan.customer
      ? [scan.customer.name, scan.customer.firstName, scan.customer.lastName]
          .filter(Boolean).join(' ').trim() || scan.customer.email || 'Anonymous'
      : 'Anonymous';
  const initials = customerName.split(/\s+/).filter(Boolean).slice(0, 2)
    .map(part => part[0]?.toUpperCase()).join('') || '?';
  const shortId   = scan._id.slice(-6).toUpperCase();
  const scanDate  = new Date(scan.createdAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
  const isConfirmed = decision === 'confirmed';
  const damageCount = scan.damages.length;

  const handleDecide = async (d: 'confirmed' | 'rejected') => {
    setSubmitting(true);
    try {
      if (d === 'rejected') {
        await api.put(`/ai/scans/${encodeURIComponent(scan._id)}/rejection`);
        aiScansCache = { updatedAt: 0 };
        onDecide(scan._id, d);
        toast.success('Scan rejected and removed from review.');
        return;
      }

      await new Promise(resolve => setTimeout(resolve, 600));
      onDecide(scan._id, d);
      toast.warning('Damage confirmed — flagged for service', { duration: 4000 });
    } catch {
      toast.error(d === 'rejected' ? 'Could not reject the scan. Please try again.' : 'Could not confirm the scan. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <article
      className={`overflow-hidden rounded-2xl border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_rgba(15,23,42,0.04)] transition-shadow duration-200 hover:shadow-[0_2px_4px_rgba(15,23,42,0.05),0_14px_32px_rgba(15,23,42,0.07)] ${
        isConfirmed ? '!border-emerald-200' : '!border-slate-200'
      }`}
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-3 border-b !border-slate-100 px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
            {initials}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">{customerName}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500">
              <span className="font-mono text-slate-600">#{shortId}</span>
              <span aria-hidden className="text-slate-300">•</span>
              <span>{scanDate}</span>
            </p>
          </div>
        </div>
        {isConfirmed ? (
          <span className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border !border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
            <CheckCircle2 size={12} /> Damage confirmed
          </span>
        ) : (
          <span className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border !border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> Pending review
          </span>
        )}
      </header>

      {/* Body */}
      <div className="grid grid-cols-1 gap-6 p-5 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <QCScanDamageMap scan={scan} />

        <div className="min-w-0 space-y-4">
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className={sectionLabel}>Detected damage</h3>
              <span className="text-[11px] font-medium text-slate-400">
                {damageCount} region{damageCount !== 1 ? 's' : ''}
              </span>
            </div>
            {damageCount ? (
              <ul className="space-y-2">
                {scan.damages.map((d, i) => (
                  <li key={i} className="rounded-xl border !border-slate-100 bg-slate-50/70 px-3.5 py-3">
                    <div className="mb-2.5 flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">
                        {d.component && d.component !== 'Unknown Vehicle Panel' ? d.component : d.affectedArea}
                      </span>
                      <span className={`flex-shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${sevBadge(d.severity)}`}>
                        {d.damageSubtype && d.damageSubtype !== 'Unknown Damage' ? d.damageSubtype : d.type}
                      </span>
                    </div>
                    <ConfBar value={d.confidence} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-xl bg-slate-50 px-3.5 py-3 text-xs text-slate-500">No damage regions were detected in this scan.</p>
            )}
          </section>

          {scan.summary && (
            <section className="flex gap-3 rounded-xl border !border-blue-100 bg-blue-50/50 px-3.5 py-3">
              <Sparkles size={15} className="mt-0.5 flex-shrink-0 text-blue-500" />
              <div className="min-w-0">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">AI recommendation</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{scan.summary}</p>
              </div>
            </section>
          )}

          <section className="flex items-center gap-3 rounded-xl border !border-slate-200 px-3.5 py-3">
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
              <Receipt size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-slate-500">Repair quote</p>
              <p className="text-sm font-semibold text-slate-900">Pending inspection</p>
            </div>
          </section>

          {isConfirmed && (
            <section className="flex items-center gap-3 rounded-xl border !border-emerald-100 bg-emerald-50/70 px-3.5 py-3">
              <CheckCircle2 size={16} className="flex-shrink-0 text-emerald-600" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-emerald-800">Confirmed &amp; flagged</p>
                <p className="text-[11px] text-emerald-700">Queued for service review</p>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Actions */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t !border-slate-100 bg-slate-50/60 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <QCScanPhotoDialog scanId={scan._id} />
          {!decision && (
            <button
              type="button"
              onClick={() => handleDecide('rejected')}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl border !border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:!border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
            >
              <XCircle size={13} /> Reject
            </button>
          )}
        </div>
        {!decision && (
          <button
            type="button"
            onClick={() => handleDecide('confirmed')}
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 transition-colors hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50"
          >
            {submitting
              ? <span className="h-3 w-3 animate-spin rounded-full border-2 !border-white/30 !border-t-white" />
              : <CheckCircle2 size={13} />}
            Confirm &amp; Send to Customer
          </button>
        )}
      </footer>
    </article>
  );
}

function ScanCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border !border-slate-200 bg-white" aria-hidden>
      <div className="flex items-center gap-3 border-b !border-slate-100 px-5 py-4">
        <div className="h-9 w-9 animate-pulse rounded-full bg-slate-100" />
        <div className="space-y-2">
          <div className="h-3 w-32 animate-pulse rounded bg-slate-100" />
          <div className="h-2.5 w-44 animate-pulse rounded bg-slate-100" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 p-5 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="h-52 animate-pulse rounded-xl bg-slate-100" />
        <div className="space-y-3">
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
        </div>
      </div>
    </div>
  );
}

// ─── AI Detection View ────────────────────────────────────────────────────────
function AIDetectionView({ jobs: _jobs }: { jobs: unknown[] }) {
  const [scans, setScans]       = useState<AiScanDoc[]>([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState<string | null>(null);
  const [filter, setFilter]     = useState<'all'|'pending'|'high'|'low'>('all');
  const [decisions, setDecisions] = useState<Record<string, 'confirmed'|'rejected'>>({});

  const loadScans = useCallback((force = false) => {
    setLoading(true);
    setError(null);
    fetchQcAiScans(force).then((data) => {
      setScans(data);
    }).catch(() => {
      setError('Failed to load AI scan detections. Check the backend is running.');
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { void loadScans(); }, [loadScans]);

  const handleDecide = useCallback((id: string, d: 'confirmed' | 'rejected') => {
    setDecisions(prev => ({ ...prev, [id]: d }));
  }, []);

  const activeScans    = scans.filter(scan => decisions[scan._id] !== 'rejected');
  const pendingCount   = activeScans.filter(s => !decisions[s._id]).length;
  const confirmedCount = Object.values(decisions).filter(d => d === 'confirmed').length;
  const allDmg         = activeScans.flatMap(s => s.damages);
  const avgConf        = allDmg.length
    ? Math.round(allDmg.reduce((a, d) => a + (d.confidence || 0), 0) / allDmg.length * 100) : 0;

  const matchesFilter = (s: AiScanDoc, key: typeof filter) => {
    if (key === 'pending') return !decisions[s._id];
    if (key === 'high')    return s.damages.some(d => (d.confidence || 0) >= 0.8);
    if (key === 'low')     return s.damages.some(d => (d.confidence || 0) < 0.65);
    return true;
  };
  const visible = activeScans.filter(s => matchesFilter(s, filter));

  const FILTERS: [typeof filter, string][] = [
    ['all','All'], ['pending','Pending'], ['high','High confidence'], ['low','Low confidence'],
  ];

  const STATS = [
    { icon: <Clock size={18} />,        label: 'Pending review',    value: pendingCount,   chip: 'bg-amber-50 text-amber-600' },
    { icon: <CheckCircle2 size={18} />, label: 'Confirmed today',   value: confirmedCount, chip: 'bg-emerald-50 text-emerald-600' },
    { icon: <TrendingUp size={18} />,   label: 'Avg AI confidence', value: `${avgConf}%`,  chip: 'bg-blue-50 text-blue-600' },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <ScanSearch size={14} /> Quality control
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">AI Detection Review</h1>
          <p className="mt-1 text-sm text-slate-500">
            {loading ? 'Loading detections…' : `${pendingCount} detection${pendingCount !== 1 ? 's' : ''} awaiting your decision`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadScans(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border !border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {/* Stats strip */}
      {!loading && activeScans.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {STATS.map(stat => (
            <div key={stat.label} className="flex items-center gap-4 rounded-2xl border !border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${stat.chip}`}>{stat.icon}</div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">{stat.label}</p>
                <p className="mt-0.5 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{stat.value}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filter tabs */}
      {!loading && activeScans.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Filter detections" className="inline-flex flex-wrap gap-1 rounded-xl border !border-slate-200 bg-white p-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            {FILTERS.map(([key, label]) => {
              const active = filter === key;
              const count = activeScans.filter(s => matchesFilter(s, key)).length;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(key)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                  <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    active ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-500'
                  }`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          <span className="text-xs text-slate-400">Newest first</span>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading AI scan detections">
          <ScanCardSkeleton />
          <ScanCardSkeleton />
        </div>
      ) : error ? (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border !border-rose-200 bg-rose-50/60 px-6 py-10 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
            <AlertTriangle size={20} />
          </div>
          <p className="text-sm font-semibold text-rose-800">{error}</p>
          <button
            type="button"
            onClick={() => loadScans(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border !border-rose-200 bg-white px-3.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50"
          >
            <RefreshCw size={13} /> Try again
          </button>
        </div>
      ) : visible.length > 0 ? (
        <div className="space-y-5">
          {visible.map(scan => (
            <ScanCard key={scan._id} scan={scan} decision={decisions[scan._id] === 'confirmed' ? 'confirmed' : undefined} onDecide={handleDecide} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-2xl border !border-dashed !border-slate-300 bg-white px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
            <ScanSearch size={22} />
          </div>
          <p className="text-sm font-semibold text-slate-700">
            {filter !== 'all' ? 'No detections match this filter' : 'No AI detections pending'}
          </p>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            {filter !== 'all'
              ? 'Try another filter to see the rest of the queue.'
              : 'AI damage detections appear automatically when vehicles are scanned via the mobile app.'}
          </p>
          {filter !== 'all' && (
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="mt-4 rounded-xl border !border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Show all detections
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Main QCDashboardPanel ────────────────────────────────────────────────────
const QC_VIEW_KEY = 'autospf_qc_active_view';
const VALID_QC_VIEWS: QCView[] = ['dashboard', 'jobs', 'job-detail', 'ai-detection', 'live-tracker'];

export default function QCDashboardPanel() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [statsRangeDays, setStatsRangeDays] = useState<1 | 7 | 30>(7);
  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [activeView, setActiveView] = useState<QCView>(() => {
    try {
      const saved = sessionStorage.getItem(QC_VIEW_KEY) as QCView | null;
      // Don't restore job-detail without knowing which job is selected
      if (saved && VALID_QC_VIEWS.includes(saved) && saved !== 'job-detail') return saved;
    } catch { /* sessionStorage unavailable */ }
    return 'dashboard';
  });
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [notificationCenterOpen, setNotificationCenterOpen] = useState(false);
  const [qcQuery, setQcQuery] = useState<QCQueueQuery>(DEFAULT_QC_QUERY);
  const loadQcSummary = activeView === 'dashboard';
  const qualityNotifications = useQualityNotifications();

  const {
    data: qcWorkspaceData,
    loading: qcWorkspaceLoading,
    error: qcWorkspaceError,
    connected: qcWorkspaceConnected,
    settled: qcWorkspaceSettled,
    refresh: refreshQcWorkspace,
  } = useQCWorkspace(qcQuery, globalSearch, scope, statsRangeDays);

  const {
    jobs,
    jobsLoading,
    stats,
    statsLoading,
    activity,
    activityLoading,
    approveJob,
    returnJob,
    updateChecklist,
    updateServiceStatus,
    uploadTrackerStagePhoto,
    deleteTrackerStagePhoto,
    assignServiceStaff,
    saveQCHandoffSheet,
    addStaffNote,
    ensureJobLoaded,
    loadJobDetails,
  } = useQCData({
    loadSummary: loadQcSummary,
    statsRangeDays,
    scope,
  });

  // Persist active view so remounts don't reset to dashboard
  const navigateTo = useCallback((view: QCView) => {
    try { sessionStorage.setItem(QC_VIEW_KEY, view); } catch { /* ignore */ }
    setActiveView(view);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedView = params.get('qcv');
    const orderId = params.get('orderId');
    if (!orderId || !['live-tracker', 'job-detail'].includes(requestedView || '')) return;
    setSelectedJobId(orderId);
    void ensureJobLoaded(orderId);
    if (requestedView === 'job-detail') {
      navigateTo('job-detail');
      return;
    }
    stashLiveTrackerDeepLinkJobId({
      jobId: orderId,
      stage: params.get('stage') || undefined,
      action: params.get('action') || undefined,
      evidenceId: params.get('evidenceId') || undefined,
      qcId: params.get('qcId') || undefined,
    });
    navigateTo('live-tracker');
  }, [ensureJobLoaded, navigateTo]);

  const handleOpenQualityNotification = useCallback(async (notification: SystemNotification) => {
    const notificationId = notification.id || notification._id || '';
    if (!notification.isRead && notificationId) {
      void qualityNotifications.setRead(notificationId, true);
    }

    const metadata = notification.metadata || {};
    const actionTarget = metadata.actionTarget && typeof metadata.actionTarget === 'object'
      ? metadata.actionTarget as Record<string, unknown>
      : {};
    const orderId = String(metadata.orderId || notification.actionId || actionTarget.orderId || '').trim();
    let targetView = String(actionTarget.view || '').trim();
    let stage = String(actionTarget.stage || metadata.stage || '').trim();
    let action = String(actionTarget.action || notification.actionType || '').trim();
    const slot = String(metadata.slot || '').trim();
    let evidenceId = String(metadata.evidenceId || '').trim();
    let qcId = String(metadata.qcId || '').trim();
    const link = notification.action?.link || notification.link;
    let safeLink = '';
    if (link) {
      try {
        const target = new URL(link, window.location.origin);
        if (target.origin === window.location.origin && target.pathname === '/detailer/dashboard') {
          safeLink = `${target.pathname}${target.search}${target.hash}`;
          targetView ||= target.searchParams.get('qcv') || '';
          stage ||= target.searchParams.get('stage') || '';
          action ||= target.searchParams.get('action') || '';
          evidenceId ||= target.searchParams.get('evidenceId') || '';
          qcId ||= target.searchParams.get('qcId') || '';
        }
      } catch {
        // Ignore malformed legacy links; structured metadata remains authoritative.
      }
    }

    if (!orderId) return false;
    const loaded = await ensureJobLoaded(orderId);
    if (!loaded) {
      toast.error('This job is no longer available in your Quality queue.');
      return false;
    }
    if (safeLink) window.history.pushState({}, '', safeLink);
    setNotificationCenterOpen(false);
    setSelectedJobId(orderId);
    if (targetView === 'job-detail') {
      navigateTo('job-detail');
      return true;
    }
    stashLiveTrackerDeepLinkJobId({
      jobId: orderId,
      stage: stage || undefined,
      action: action || undefined,
      slot: slot || undefined,
      evidenceId: evidenceId || undefined,
      qcId: qcId || undefined,
    });
    navigateTo('live-tracker');
    return true;
  }, [ensureJobLoaded, navigateTo, qualityNotifications.setRead]);

  // Pending count for sidebar badge — only jobs not yet approved
  const pendingCount = jobs.filter((j) => j.status === 'pending-review' || j.status === 'in-review').length;
  const aiPendingCount = jobs.filter((j) => j.aiFlag).length;

  const handleSelectJob = (jobId: string | null) => {
    if (!jobId) {
      setSelectedJobId(null);
      return;
    }

    // QCJobsTable renders from the workspace query (useQCWorkspace), which is
    // scoped/paginated independently of the dashboard's own `jobs` list — a
    // job visible there may not be present in `jobs` yet.
    const job =
      jobs.find((j) => j.id === jobId) ||
      qcWorkspaceData?.jobs.find((j) => j.id === jobId);
    if (!job) return;

    setSelectedJobId(jobId);

    if (getQCJobWorkflowAction(job) === 'live-tracker') {
      stashLiveTrackerDeepLinkJobId(jobId);
      navigateTo('live-tracker');
      return;
    }

    navigateTo('job-detail');
  };

  const handleOpenJobInLiveTracker = (jobId: string) => {
    setSelectedJobId(jobId);
    stashLiveTrackerDeepLinkJobId(jobId);
    navigateTo('live-tracker');
  };

  const renderContent = () => {
    switch (activeView) {
      case 'dashboard':
        return (
          <QCDashboardView
            onNavigate={navigateTo}
            stats={stats}
            statsLoading={statsLoading}
            jobs={jobs}
            activity={activity}
            activityLoading={activityLoading}
            onSelectJob={handleSelectJob}
            selectedRangeDays={statsRangeDays}
            selectedScope={scope}
            onRangeChange={setStatsRangeDays}
            onScopeChange={setScope}
          />
        );

      case 'jobs':
        return (
          <div className="space-y-5">
            <div className="qc-review-header qc-dash-surface flex flex-col gap-4 rounded-2xl bg-white px-5 py-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <span className="inline-flex rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.16)]">
                  Quality Control
                </span>
                <h1 className="mt-3 text-2xl font-bold text-slate-950">QC Review Desk</h1>
                <p className="mt-1 max-w-2xl text-sm text-slate-500">
                  Final QC decision desk for prioritizing evidence, AI risks, and approval work. Use{' '}
                  <span className="font-semibold text-slate-700">Live Tracker</span> to move customer-facing stages and upload
                  gate photos, then <span className="font-semibold text-slate-700">Sign off</span> here when the vehicle is
                  ready for approve or return ({pendingCount} pending).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex h-10 items-center gap-2 rounded-xl bg-orange-50 px-3 text-sm font-semibold text-orange-700 shadow-[inset_0_0_0_1px_rgba(249,115,22,0.2)]">
                  <span className={`h-2 w-2 rounded-full ${pendingCount > 0 ? 'bg-orange-400' : 'bg-slate-300'}`} />
                  <span className="tabular-nums">{pendingCount}</span> Pending Review
                </span>
                <span className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-50 px-3 text-sm font-semibold text-rose-700 shadow-[inset_0_0_0_1px_rgba(244,63,94,0.2)]">
                  <AlertTriangle size={14} />
                  <span className="tabular-nums">{aiPendingCount}</span> AI Flagged
                </span>
                <span className="inline-flex h-10 items-center rounded-xl bg-slate-50 px-3 text-sm font-semibold text-slate-600 shadow-[inset_0_0_0_1px_rgba(148,163,184,0.16)]">
                  <span className="tabular-nums">{jobs.length}</span>&nbsp;Total Jobs
                </span>
              </div>
            </div>
            <QCJobsTable
              data={qcWorkspaceData}
              loading={qcWorkspaceLoading}
              settled={qcWorkspaceSettled}
              error={qcWorkspaceError}
              connected={qcWorkspaceConnected}
              query={qcQuery}
              onQueryChange={setQcQuery}
              selectedJobId={selectedJobId}
              onSelectJob={handleSelectJob}
              searchQuery={globalSearch}
              onSearchQueryChange={setGlobalSearch}
              onRetry={refreshQcWorkspace}
              onApprove={approveJob}
              onReturn={returnJob}
              onOpenLiveTracker={handleOpenJobInLiveTracker}
              scope={scope}
            />
          </div>
        );

      case 'job-detail':
        return (
          <QCJobDetailView
            jobId={selectedJobId}
            jobs={jobs}
            onBack={() => navigateTo('jobs')}
            onApprove={approveJob}
            onReturn={returnJob}
            onOpenLiveTracker={() => selectedJobId && handleOpenJobInLiveTracker(selectedJobId)}
            onLoadDetails={loadJobDetails}
          />
        );

      case 'ai-detection':
        return <AIDetectionView jobs={jobs as any} />;

      case 'live-tracker':
        return (
          <QCLiveTrackerView
            jobs={jobs}
            searchQuery={globalSearch}
            // Only block the whole view before the first /qc/jobs payload — refetches stay silent (no pulse skeleton).
            loading={jobsLoading && jobs.length === 0}
            onAdvance={updateServiceStatus}
            onUploadStagePhoto={uploadTrackerStagePhoto}
            onDeleteTrackerStagePhoto={deleteTrackerStagePhoto}
            onAddStaffNote={addStaffNote}
            onSaveQCHandoffSheet={saveQCHandoffSheet}
            onPersistQcChecklist={(orderId, items) => updateChecklist(orderId, items, { quiet: true })}
            onLoadJobDetails={loadJobDetails}
          />
        );

      default:
        return null;
    }
  };

  return (
    <div
      className="qc-dashboard-root flex h-screen min-h-screen overflow-hidden"
      style={{ background: '#F5F7FA', colorScheme: 'light' }}
    >
      <QCSidebar
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
        activeView={activeView}
        onNavigate={navigateTo}
        pendingCount={pendingCount}
        aiPendingCount={aiPendingCount}
        connected={qcWorkspaceConnected}
        dataError={qcWorkspaceError}
        hasData={Boolean(qcWorkspaceData)}
      />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <QCTopbar
          sidebarCollapsed={sidebarCollapsed}
          jobs={jobs}
          searchQuery={globalSearch}
          onSearchQueryChange={setGlobalSearch}
          onSelectJob={handleSelectJob}
          notifications={qualityNotifications.notifications}
          unreadNotificationsCount={qualityNotifications.unreadCount}
          notificationsLoading={qualityNotifications.loading}
          notificationsError={qualityNotifications.error}
          onRefreshNotifications={() => qualityNotifications.refresh(false)}
          onSetNotificationRead={qualityNotifications.setRead}
          onMarkAllNotificationsRead={qualityNotifications.markAllRead}
          onOpenNotification={handleOpenQualityNotification}
          onViewAllNotifications={() => setNotificationCenterOpen(true)}
        />
        <main
          className="flex-1 overflow-y-auto px-3 py-4 sm:px-5 lg:px-6 lg:py-5"
          style={{ background: activeView === 'dashboard' ? '#F5F7FA' : activeView === 'live-tracker' ? '#F7F9FB' : '#F7F8FA' }}
        >
          {renderContent()}
        </main>
      </div>
      <QCNotificationCenter
        open={notificationCenterOpen}
        onOpenChange={setNotificationCenterOpen}
        notifications={qualityNotifications.notifications}
        unreadCount={qualityNotifications.unreadCount}
        pagination={qualityNotifications.pagination}
        loading={qualityNotifications.loading}
        loadingMore={qualityNotifications.loadingMore}
        error={qualityNotifications.error}
        onRefresh={() => qualityNotifications.refresh(false)}
        onLoadMore={qualityNotifications.loadMore}
        onSetRead={qualityNotifications.setRead}
        onMarkAllRead={qualityNotifications.markAllRead}
        onOpenNotification={handleOpenQualityNotification}
      />
    </div>
  );
}
