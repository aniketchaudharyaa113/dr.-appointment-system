'use client';

import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from './button';

export function PageSkeleton({
  rows = 3,
  label = 'Loading content...',
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <div className="space-y-4" role="status" aria-label={label}>
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="h-24 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 animate-pulse"
        />
      ))}
    </div>
  );
}

export function EmptyStateCard({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="p-10 sm:p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-[#e3ece7] dark:border-slate-800 space-y-3">
      <div className="mx-auto w-fit text-slate-400">{icon}</div>
      <h3 className="font-bold text-sm sm:text-base text-[#132238] dark:text-white">{title}</h3>
      {description && (
        <p className="text-xs sm:text-sm text-[#52637a] dark:text-slate-400 max-w-md mx-auto">
          {description}
        </p>
      )}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function ErrorRetryCard({
  message,
  onRetry,
  retryLabel = 'Try Again',
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="p-6 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs sm:text-sm font-medium text-rose-800 dark:text-rose-200">
          {message}
        </p>
      </div>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{retryLabel}</span>
        </Button>
      )}
    </div>
  );
}
