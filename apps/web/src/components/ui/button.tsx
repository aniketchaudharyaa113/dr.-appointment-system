'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'lg' | 'icon';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#14533C] hover:bg-[#198754] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white shadow-sm',
  secondary:
    'bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-emerald-900/60 hover:bg-[#f4faf7] dark:hover:bg-emerald-950/40 text-[#132238] dark:text-emerald-50 shadow-sm',
  danger:
    'bg-rose-600 hover:bg-rose-700 dark:bg-rose-700 dark:hover:bg-rose-600 text-white shadow-sm',
  ghost:
    'bg-transparent hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-[#132238] dark:text-slate-200',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] min-w-[44px] px-4 py-2.5 text-xs sm:text-sm',
  lg: 'min-h-[48px] min-w-[48px] px-6 py-3 text-sm sm:text-base',
  icon: 'min-h-[44px] min-w-[44px] p-2.5',
};

export function buttonClasses({
  variant = 'primary',
  size = 'md',
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return cn(
    'inline-flex items-center justify-center gap-2 rounded-xl font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#198754] focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className,
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      disabled,
      type = 'button',
      className,
      children,
      ...rest
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={Boolean(disabled || loading)}
        className={buttonClasses({ variant, size, className })}
        {...rest}
      >
        {loading && <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />}
        {children}
      </button>
    );
  },
);

Button.displayName = 'Button';
