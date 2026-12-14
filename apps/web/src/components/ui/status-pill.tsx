import React from 'react';
import {
  Clock,
  CheckCircle2,
  Video,
  XCircle,
  RotateCcw,
  AlertTriangle,
  Ambulance,
  Navigation,
  ShieldCheck,
  FlaskConical,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type KnownStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'NO_SHOW'
  | 'REQUESTED'
  | 'OFFERED'
  | 'ACCEPTED'
  | 'EN_ROUTE'
  | 'ARRIVED'
  | 'EXPIRED'
  | 'SCHEDULED'
  | 'WAITING'
  | 'LIVE'
  | 'ENDED'
  | 'ORDERED'
  | 'SAMPLE_COLLECTED'
  | 'PROCESSING';

const STATUS_META: Record<
  KnownStatus,
  { label: string; classes: string; icon: React.ComponentType<{ className?: string }> }
> = {
  PENDING_PAYMENT: {
    label: 'Pending Payment',
    classes:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    icon: Clock,
  },
  CONFIRMED: {
    label: 'Confirmed',
    classes:
      'bg-emerald-50 dark:bg-emerald-950/40 text-[#14533C] dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    icon: CheckCircle2,
  },
  IN_PROGRESS: {
    label: 'In Progress',
    classes:
      'bg-emerald-100 dark:bg-emerald-900/50 text-[#14533C] dark:text-emerald-200 border-emerald-300 dark:border-emerald-700',
    icon: Video,
  },
  COMPLETED: {
    label: 'Completed',
    classes:
      'bg-slate-100 dark:bg-slate-800 text-[#132238] dark:text-slate-200 border-slate-200 dark:border-slate-700',
    icon: ShieldCheck,
  },
  CANCELLED: {
    label: 'Cancelled',
    classes:
      'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    icon: XCircle,
  },
  REFUNDED: {
    label: 'Refunded',
    classes:
      'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/60',
    icon: RotateCcw,
  },
  NO_SHOW: {
    label: 'No Show',
    classes:
      'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    icon: AlertTriangle,
  },
  REQUESTED: {
    label: 'Requested',
    classes:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    icon: Clock,
  },
  OFFERED: {
    label: 'Offered',
    classes:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    icon: Ambulance,
  },
  ACCEPTED: {
    label: 'Accepted',
    classes:
      'bg-emerald-50 dark:bg-emerald-950/40 text-[#14533C] dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    icon: CheckCircle2,
  },
  EN_ROUTE: {
    label: 'En Route',
    classes:
      'bg-emerald-100 dark:bg-emerald-900/50 text-[#14533C] dark:text-emerald-200 border-emerald-300 dark:border-emerald-700',
    icon: Navigation,
  },
  ARRIVED: {
    label: 'Arrived',
    classes:
      'bg-emerald-100 dark:bg-emerald-900/50 text-[#14533C] dark:text-emerald-200 border-emerald-300 dark:border-emerald-700',
    icon: CheckCircle2,
  },
  EXPIRED: {
    label: 'Expired',
    classes:
      'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
    icon: Clock,
  },
  SCHEDULED: {
    label: 'Scheduled',
    classes:
      'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    icon: Clock,
  },
  WAITING: {
    label: 'Waiting Room',
    classes:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    icon: Clock,
  },
  LIVE: {
    label: 'Live Session',
    classes:
      'bg-emerald-100 dark:bg-emerald-900/50 text-[#14533C] dark:text-emerald-200 border-emerald-300 dark:border-emerald-700',
    icon: Video,
  },
  ENDED: {
    label: 'Session Ended',
    classes:
      'bg-slate-100 dark:bg-slate-800 text-[#132238] dark:text-slate-200 border-slate-200 dark:border-slate-700',
    icon: ShieldCheck,
  },
  ORDERED: {
    label: 'Ordered',
    classes:
      'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
    icon: FlaskConical,
  },
  SAMPLE_COLLECTED: {
    label: 'Sample Collected',
    classes:
      'bg-emerald-50 dark:bg-emerald-950/40 text-[#14533C] dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
    icon: FlaskConical,
  },
  PROCESSING: {
    label: 'Processing',
    classes:
      'bg-emerald-100 dark:bg-emerald-900/50 text-[#14533C] dark:text-emerald-200 border-emerald-300 dark:border-emerald-700',
    icon: Clock,
  },
};

export function StatusPill({
  status,
  className,
  'data-testid': testId,
}: {
  status: string;
  className?: string;
  'data-testid'?: string;
}) {
  const key = status?.toUpperCase() as KnownStatus;
  const meta = STATUS_META[key] || {
    label: status || 'Unknown',
    classes:
      'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    icon: Clock,
  };
  const Icon = meta.icon;

  return (
    <span
      data-testid={testId}
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-bold tracking-wide uppercase whitespace-nowrap',
        meta.classes,
        className,
      )}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
