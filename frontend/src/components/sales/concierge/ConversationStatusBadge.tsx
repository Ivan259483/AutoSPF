import { CheckCircle2 } from 'lucide-react';
import type { ConversationStatus } from './conciergeTypes';
import type { DerivedConciergeTurnState } from './conciergeState';

type Tone = DerivedConciergeTurnState['badgeTone'];

type ConversationStatusBadgeProps = {
  status: ConversationStatus;
  label?: string;
  tone?: Tone;
  compact?: boolean;
  detail?: string;
};

const TONE_CLASSES: Record<Tone, string> = {
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  orange: 'border-orange-200 bg-orange-50 text-orange-800',
  blue: 'border-blue-200 bg-blue-50 text-blue-700',
  violet: 'border-violet-200 bg-violet-50 text-violet-700',
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  slate: 'border-slate-200 bg-slate-100 text-slate-600',
};

const STATUS_TO_TONE: Record<ConversationStatus, Tone> = {
  'Needs Sales': 'amber',
  'In Conversation': 'blue',
  'Waiting for Customer': 'violet',
  'Booking Created': 'emerald',
  Resolved: 'slate',
};

export default function ConversationStatusBadge({
  status,
  label,
  tone,
  compact = false,
  detail,
}: ConversationStatusBadgeProps) {
  const resolvedLabel = label || status;
  const resolvedTone = tone || STATUS_TO_TONE[status];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold whitespace-nowrap ${TONE_CLASSES[resolvedTone]} ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      }`}
    >
      {status === 'Resolved' ? (
        <CheckCircle2 size={compact ? 11 : 12} className="text-emerald-600" />
      ) : null}
      {resolvedLabel}
      {detail ? <span aria-hidden="true">·</span> : null}
      {detail ? <span>{detail}</span> : null}
    </span>
  );
}
