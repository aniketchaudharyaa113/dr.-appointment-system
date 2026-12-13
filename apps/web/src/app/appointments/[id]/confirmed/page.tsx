'use client';

import React, { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { fetchApi, formatIstDateTime } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { resolveAuthViewState } from '@/lib/auth-gate';
import { formatPaise } from '@/lib/utils';
import { buttonClasses } from '@/components/ui/button';
import { PageSkeleton, ErrorRetryCard } from '@/components/ui/state-panels';
import { StatusPill } from '@/components/ui/status-pill';
import {
  CheckCircle2,
  Calendar,
  Video,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';

interface ConfirmedAppointment {
  id: string;
  bookingRef: string;
  doctorName: string;
  specialty: string;
  slotTime: string;
  consultationMode: string;
  status: string;
  consultationFeePaise: number;
  payment: {
    id: string;
    status: string;
    amountPaise: number;
  } | null;
}

export default function BookingConfirmedPage() {
  const params = useParams();
  const router = useRouter();
  const appointmentId = params?.id as string;
  const { user, isLoading: isAuthLoading } = useAuth();
  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
  });

  const { data: appt, isLoading, isError, error, refetch } = useQuery<ConfirmedAppointment>({
    queryKey: ['appointment', appointmentId],
    queryFn: () => fetchApi<ConfirmedAppointment>(`/appointments/${appointmentId}`),
    enabled: !!appointmentId && authViewState === 'authenticated',
  });

  const isConfirmedState =
    Boolean(appt) && ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(appt!.status);

  useEffect(() => {
    if (appt && !isConfirmedState) {
      router.replace(`/checkout/${appointmentId}`);
    }
  }, [appt, isConfirmedState, router, appointmentId]);

  if (authViewState === 'loading') {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12">
        <PageSkeleton rows={2} label="Verifying your session..." />
      </div>
    );
  }

  if (authViewState === 'unauthenticated') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-[#14533C] dark:text-emerald-400 mx-auto" />
        <h1 className="text-xl font-bold text-[#132238] dark:text-white">
          Sign In to View Booking Confirmation
        </h1>
        <Link
          href={`/auth/login?redirect=${encodeURIComponent(`/appointments/${appointmentId}/confirmed`)}`}
          className={buttonClasses({ variant: 'primary' })}
        >
          Sign In
        </Link>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12">
        <PageSkeleton rows={2} label="Verifying confirmed booking..." />
      </div>
    );
  }

  if (isError || !appt) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-4">
        <ErrorRetryCard
          message={(error as Error)?.message || 'Unable to load booking confirmation'}
          onRetry={() => refetch()}
        />
        <div className="text-center">
          <Link href="/appointments" className="no-touch-target text-xs font-semibold text-[#14533C] dark:text-emerald-400 underline">
            Go to My Appointments
          </Link>
        </div>
      </div>
    );
  }

  if (!isConfirmedState) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center text-sm text-slate-500">
        Appointment not confirmed yet — redirecting to checkout...
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="p-8 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-xl text-center space-y-6">
        <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950 text-[#14533C] dark:text-emerald-400 flex items-center justify-center mx-auto shadow-sm">
          <CheckCircle2 className="w-10 h-10" />
        </div>

        <div className="space-y-2">
          <StatusPill status={appt.status} />
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#132238] dark:text-white">
            You&apos;re All Set for Consultation!
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Your slot has been successfully confirmed. A receipt and consultation instructions have been issued.
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 max-w-lg mx-auto text-left space-y-3">
          <div className="flex justify-between items-center pb-3 border-b border-slate-200/60 dark:border-slate-700/60">
            <span className="text-xs text-slate-400">Booking Reference</span>
            <span className="font-mono font-bold text-sm text-[#14533C] dark:text-emerald-400">
              {appt.bookingRef || appt.id}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <span className="text-slate-400 block mb-0.5">Specialist</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">{appt.doctorName}</span>
              <span className="text-[11px] text-[#14533C] dark:text-emerald-400 block">{appt.specialty}</span>
            </div>
            <div>
              <span className="text-slate-400 block mb-0.5">Scheduled Slot</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {formatIstDateTime(appt.slotTime)}
              </span>
              <span className="text-[11px] text-slate-400 block">Asia/Kolkata (IST)</span>
            </div>
            <div>
              <span className="text-slate-400 block mb-0.5">Consultation Mode</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                <Video className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" /> {appt.consultationMode}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block mb-0.5">Payment Status</span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />{' '}
                {appt.payment?.status || appt.status} (
                {formatPaise(appt.payment?.amountPaise ?? appt.consultationFeePaise)})
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <Link
            href={`/consultation/${appointmentId}`}
            className={buttonClasses({ variant: 'primary', size: 'lg', className: 'w-full sm:w-auto' })}
          >
            <Video className="w-4 h-4" />
            <span>Join Consultation Room</span>
            <ArrowRight className="w-4 h-4" />
          </Link>

          <Link
            href="/appointments"
            className={buttonClasses({ variant: 'secondary', size: 'lg', className: 'w-full sm:w-auto' })}
          >
            <Calendar className="w-4 h-4" />
            <span>My Appointments</span>
          </Link>
        </div>

        <p className="text-[11px] text-slate-400">
          The video room opens 10 minutes prior to your scheduled consultation slot.
        </p>
      </div>
    </div>
  );
}
