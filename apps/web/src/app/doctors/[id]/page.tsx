'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n';
import { fetchApi, getIstDateOffset } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { ClientTime } from '@/components/client-time';
import { formatPaise } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { PageSkeleton, ErrorRetryCard } from '@/components/ui/state-panels';
import {
  CheckCircle,
  Star,
  Video,
  Building,
  MessageSquare,
  Clock,
  ShieldCheck,
  ChevronRight,
  ArrowLeft,
  AlertCircle,
  Calendar as CalendarIcon,
} from 'lucide-react';

interface DoctorProfile {
  id: string;
  specialty: string;
  qualifications?: string | null;
  experienceYears: number;
  clinicName?: string | null;
  clinicAddress?: string | null;
  consultationFeePaise: number;
  licenseNumber?: string | null;
  averageRating: number;
  reviewCount: number;
  reviews?: Array<{
    id: string;
    rating: number;
    comment?: string | null;
    patientName: string;
    createdAt: string;
  }>;
  user: {
    id: string;
    name: string;
  };
}

interface GeneratedSlot {
  slotTime: string;
  displayTime: string;
  isAvailable: boolean;
  isHeld: boolean;
  isBooked: boolean;
  isOnLeave: boolean;
}

export default function DoctorProfilePage() {
  const { t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const doctorId = params?.id as string;
  const { user } = useAuth();
  const deepLinkSlot = searchParams.get('slot');
  const deepLinkHoldToken = searchParams.get('holdToken');
  const resumedDeepLinkRef = useRef(false);

  const dateTabs = [
    { key: getIstDateOffset(0), label: 'Today' },
    { key: getIstDateOffset(1), label: 'Tomorrow' },
    { key: getIstDateOffset(2), label: 'In 2 Days' },
  ];

  const [selectedDate, setSelectedDate] = useState<string>(dateTabs[1].key);
  const [consultationMode, setConsultationMode] = useState<'VIDEO' | 'IN_CLINIC' | 'CHAT'>('VIDEO');
  const [selectedSlot, setSelectedSlot] = useState<GeneratedSlot | null>(null);
  const [holdData, setHoldData] = useState<{
    holdToken: string;
    expiresAt: string;
    slotTime: string;
  } | null>(null);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState<number>(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [waitlistMsg, setWaitlistMsg] = useState<string | null>(null);

  const doctorQuery = useQuery<DoctorProfile>({
    queryKey: ['doctor', doctorId],
    queryFn: () => fetchApi<DoctorProfile>(`/doctors/${doctorId}`),
    enabled: !!doctorId,
  });

  const slotsQuery = useQuery<GeneratedSlot[]>({
    queryKey: ['doctor-slots', doctorId, selectedDate],
    queryFn: () => fetchApi<GeneratedSlot[]>(`/doctors/${doctorId}/slots?date=${selectedDate}`),
    enabled: !!doctorId && !!selectedDate,
  });

  const deepLinkExpiresAt = searchParams.get('expiresAt');

  // Resume deep-linked slot hold (?slot=&holdToken=) from AI assistant without burning another hold
  useEffect(() => {
    if (resumedDeepLinkRef.current || !deepLinkSlot || !deepLinkHoldToken) return;
    const parsedSlot = new Date(deepLinkSlot);
    if (Number.isNaN(parsedSlot.getTime())) return;

    resumedDeepLinkRef.current = true;
    const istDate = parsedSlot.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    setSelectedDate(istDate);
    const parsedExpires =
      deepLinkExpiresAt && !Number.isNaN(new Date(deepLinkExpiresAt).getTime())
        ? new Date(deepLinkExpiresAt).toISOString()
        : new Date(Date.now() + 10 * 60 * 1000).toISOString();
    setHoldData({
      holdToken: deepLinkHoldToken,
      slotTime: parsedSlot.toISOString(),
      expiresAt: parsedExpires,
    });
    setSelectedSlot({
      slotTime: parsedSlot.toISOString(),
      displayTime: parsedSlot.toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
      isAvailable: false,
      isHeld: true,
      isBooked: false,
      isOnLeave: false,
    });
  }, [deepLinkSlot, deepLinkHoldToken, deepLinkExpiresAt]);

  // Countdown from real server hold expiresAt
  useEffect(() => {
    if (!holdData) {
      setHoldSecondsLeft(0);
      return;
    }
    const updateTimer = () => {
      const diff = Math.max(0, Math.floor((new Date(holdData.expiresAt).getTime() - Date.now()) / 1000));
      setHoldSecondsLeft(diff);
      if (diff === 0) {
        setHoldData(null);
        setSelectedSlot(null);
        queryClient.invalidateQueries({ queryKey: ['doctor-slots', doctorId, selectedDate] });
      }
    };
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [holdData, doctorId, selectedDate, queryClient]);

  const holdMutation = useMutation({
    mutationFn: (slot: GeneratedSlot) =>
      fetchApi<{ holdToken: string; expiresAt: string; slotTime: string }>('/appointments/hold', {
        method: 'POST',
        body: JSON.stringify({
          doctorId,
          slotTime: slot.slotTime,
          consultationMode,
        }),
      }),
    onSuccess: (res, slot) => {
      setActionError(null);
      setSelectedSlot(slot);
      setHoldData(res);
      queryClient.invalidateQueries({ queryKey: ['doctor-slots', doctorId, selectedDate] });
    },
    onError: (err: Error) => {
      setActionError(err.message);
      queryClient.invalidateQueries({ queryKey: ['doctor-slots', doctorId, selectedDate] });
    },
  });

  const releaseHoldMutation = useMutation({
    mutationFn: () =>
      fetchApi<{ released: boolean }>('/appointments/hold', {
        method: 'DELETE',
        body: holdData ? JSON.stringify({ doctorId, slotTime: holdData.slotTime }) : undefined,
      }),
    onSuccess: () => {
      setHoldData(null);
      setSelectedSlot(null);
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ['doctor-slots', doctorId, selectedDate] });
    },
  });

  const bookMutation = useMutation({
    mutationFn: () => {
      if (!holdData) throw new Error('No active slot hold');
      return fetchApi<{ id: string; bookingRef: string; status: string }>('/appointments/book', {
        method: 'POST',
        body: JSON.stringify({
          doctorId,
          slotTime: holdData.slotTime,
          holdToken: holdData.holdToken,
          consultationMode,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
    },
    onSuccess: (appt) => {
      router.push(`/checkout/${appt.id}`);
    },
    onError: (err: Error) => {
      setActionError(err.message);
    },
  });

  const waitlistMutation = useMutation({
    mutationFn: () =>
      fetchApi<{ id: string; status: string }>('/waitlists/join', {
        method: 'POST',
        body: JSON.stringify({
          doctorId,
          slotDate: selectedDate,
        }),
      }),
    onSuccess: () => {
      setWaitlistMsg(`Joined priority waitlist for ${selectedDate}. We will notify you automatically if a slot frees up.`);
      setActionError(null);
    },
    onError: (err: Error) => {
      setActionError(err.message);
    },
  });

  const handleSelectSlot = (slot: GeneratedSlot) => {
    if (!slot.isAvailable) return;
    setActionError(null);
    if (!user) {
      router.push(`/auth/login?redirect=${encodeURIComponent(`/doctors/${doctorId}`)}`);
      return;
    }
    holdMutation.mutate(slot);
  };

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  if (doctorQuery.isLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <PageSkeleton rows={3} label="Loading doctor profile..." />
      </div>
    );
  }

  if (doctorQuery.isError || !doctorQuery.data) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-4">
        <ErrorRetryCard
          message={(doctorQuery.error as Error)?.message || 'Doctor not found'}
          onRetry={() => doctorQuery.refetch()}
        />
        <div className="text-center">
          <Link href="/doctors" className="no-touch-target text-xs font-semibold text-[#14533C] dark:text-emerald-400 underline">
            Return to Doctor Directory
          </Link>
        </div>
      </div>
    );
  }

  const doctor = doctorQuery.data;
  const slots = slotsQuery.data ?? [];
  const initials = doctor.user.name.replace(/^Dr\.\s*/i, '').slice(0, 2).toUpperCase();
  const minIstDate = getIstDateOffset(0);
  const maxIstDate = getIstDateOffset(30);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <Link
        href="/doctors"
        className="no-touch-target inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#14533C] dark:hover:text-emerald-400 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" /> Back to Doctor Directory
      </Link>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Column */}
        <div className="lg:col-span-2 space-y-6">
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row items-start gap-5">
              <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#198754] to-[#14533C] text-white font-extrabold text-2xl flex items-center justify-center shrink-0 shadow-md">
                {initials}
              </div>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-bold text-[#132238] dark:text-white">{doctor.user.name}</h1>
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#14533C] dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-full">
                    <CheckCircle className="w-3.5 h-3.5" /> NMC Verified ({doctor.licenseNumber || 'Verified'})
                  </span>
                </div>
                {doctor.qualifications && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">{doctor.qualifications}</p>
                )}
                <p className="text-sm font-semibold text-[#14533C] dark:text-emerald-400">
                  {doctor.specialty} • {doctor.experienceYears} Years Clinical Experience
                </p>
                <div className="flex items-center gap-4 text-xs pt-1">
                  <span className="flex items-center gap-1 font-bold text-amber-500">
                    <Star className="w-4 h-4 fill-current" />{' '}
                    {doctor.reviewCount > 0 ? doctor.averageRating.toFixed(1) : 'New'}
                    <span className="text-slate-400 font-normal">({doctor.reviewCount} verified reviews)</span>
                  </span>
                  {doctor.clinicName && (
                    <>
                      <span className="text-slate-400">•</span>
                      <span className="text-slate-500">{doctor.clinicName}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 mb-1">
                  <Building className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" /> Clinic Chamber
                </span>
                <p className="text-xs text-slate-500">{doctor.clinicAddress || 'Kolkata Telehealth Center'}</p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 mb-1">
                  <Video className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" /> Telehealth Facility
                </span>
                <p className="text-xs text-slate-500">HD Encrypted LiveKit Consultation with instant digital Rx</p>
              </div>
            </div>

            {/* Patient Reviews Section */}
            <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Star className="w-4 h-4 text-amber-500 fill-current" />
                  Verified Patient Reviews
                </h3>
                <span className="text-xs text-slate-400 font-medium">
                  {doctor.reviewCount > 0
                    ? `${doctor.averageRating.toFixed(1)} / 5.0 (${doctor.reviewCount} total)`
                    : 'No reviews yet'}
                </span>
              </div>

              {doctor.reviews && doctor.reviews.length > 0 ? (
                <div className="space-y-3">
                  {doctor.reviews.map((r: any) => (
                    <div
                      key={r.id}
                      className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          {r.patientName || 'Verified Patient'}
                        </span>
                        <div className="flex items-center gap-0.5 text-amber-500">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <Star
                              key={i}
                              className={`w-3 h-3 ${i < r.rating ? 'fill-current' : 'text-slate-300 dark:text-slate-600'}`}
                            />
                          ))}
                        </div>
                      </div>
                      {r.comment && (
                        <p className="text-xs text-slate-600 dark:text-slate-300">{r.comment}</p>
                      )}
                      <span className="text-[10px] text-slate-400 block">
                        <ClientTime datetime={r.createdAt} />
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic">
                  Be the first patient to review {/^dr\.?\s/i.test(doctor.user.name) ? doctor.user.name : `Dr. ${doctor.user.name}`} after your consultation!
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Slot Picker & Redis Hold */}
        <div className="space-y-6">
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Select Consultation Slot</h2>
                <p className="text-xs text-slate-400">Asia/Kolkata Timezone (IST)</p>
              </div>
              <div className="text-right">
                <span className="text-xs text-slate-400 block">Fee</span>
                <span className="text-xl font-extrabold text-[#14533C] dark:text-emerald-400 tabular-nums">
                  {formatPaise(doctor.consultationFeePaise)}
                </span>
              </div>
            </div>

            {/* Consultation Mode Selector */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                Consultation Mode
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setConsultationMode('VIDEO')}
                  className={`p-2.5 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1 transition-all ${
                    consultationMode === 'VIDEO'
                      ? 'border-[#14533C] bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300 ring-2 ring-[#198754]/25'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
                  }`}
                >
                  <Video className="w-4 h-4" />
                  <span>Video Call</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConsultationMode('IN_CLINIC')}
                  className={`p-2.5 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1 transition-all ${
                    consultationMode === 'IN_CLINIC'
                      ? 'border-[#14533C] bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300 ring-2 ring-[#198754]/25'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
                  }`}
                >
                  <Building className="w-4 h-4" />
                  <span>In-Clinic</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConsultationMode('CHAT')}
                  className={`p-2.5 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1 transition-all ${
                    consultationMode === 'CHAT'
                      ? 'border-[#14533C] bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300 ring-2 ring-[#198754]/25'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
                  }`}
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>Live Chat</span>
                </button>
              </div>
            </div>

            {/* Date Selection: IST Source of Truth */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doctor-slot-date" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  IST Date ({selectedDate})
                </label>
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <CalendarIcon className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
                  <input
                    id="doctor-slot-date"
                    type="date"
                    min={minIstDate}
                    max={maxIstDate}
                    value={selectedDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
                        const clamped =
                          val < minIstDate ? minIstDate : val > maxIstDate ? maxIstDate : val;
                        setSelectedDate(clamped);
                        setSelectedSlot(null);
                        setHoldData(null);
                        setActionError(null);
                      }
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#198754]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
                {dateTabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setSelectedDate(tab.key);
                      setSelectedSlot(null);
                      setHoldData(null);
                      setActionError(null);
                    }}
                    className={`py-2 rounded-lg text-center transition-all ${
                      selectedDate === tab.key
                        ? 'bg-white dark:bg-slate-900 text-[#14533C] dark:text-emerald-300 shadow-sm font-bold'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {actionError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {/* Slots Grid & Full 5-State Legend */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Available Time Slots ({selectedDate} IST)
                </span>
                {/* Slot Status Legend */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-600 dark:text-slate-400">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#198754] inline-block" aria-hidden="true" /> Available
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-400 inline-block" aria-hidden="true" /> Held
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-rose-400 inline-block" aria-hidden="true" /> Booked
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-violet-400 inline-block" aria-hidden="true" /> Leave
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600 inline-block" aria-hidden="true" /> Past
                  </span>
                </div>
              </div>

              {slotsQuery.isLoading ? (
                <div className="grid grid-cols-2 gap-2.5">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-11 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                  ))}
                </div>
              ) : slotsQuery.isError ? (
                <ErrorRetryCard
                  message={(slotsQuery.error as Error)?.message || 'Unable to load slots for selected IST date'}
                  onRetry={() => slotsQuery.refetch()}
                />
              ) : slots.length === 0 ? (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-center space-y-2.5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No open consultation slots on {selectedDate}.
                  </p>
                  {user?.role === 'PATIENT' && (
                    <Button
                      variant="primary"
                      loading={waitlistMutation.isPending}
                      onClick={() => waitlistMutation.mutate()}
                    >
                      {waitlistMutation.isPending ? 'Joining Waitlist...' : `Join Priority Waitlist (${selectedDate})`}
                    </Button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                  {slots.map((slot) => {
                    const isSelected = selectedSlot?.slotTime === slot.slotTime;
                    const slotState = slot.isOnLeave
                      ? 'Leave'
                      : slot.isBooked
                        ? 'Booked'
                        : slot.isHeld
                          ? 'Held'
                          : !slot.isAvailable
                            ? 'Past'
                            : 'Open';

                    const stateClasses = slot.isOnLeave
                      ? 'border-violet-200 dark:border-violet-900/60 text-violet-700 dark:text-violet-300 bg-violet-50/70 dark:bg-violet-950/30 cursor-not-allowed'
                      : slot.isBooked
                        ? 'border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 bg-rose-50/60 dark:bg-rose-950/20 cursor-not-allowed line-through'
                        : slot.isHeld
                          ? 'border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 cursor-not-allowed'
                          : !slot.isAvailable
                            ? 'border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-600 bg-slate-50 dark:bg-slate-900/40 cursor-not-allowed line-through'
                            : isSelected
                              ? 'border-[#14533C] bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300 ring-2 ring-[#198754]/30'
                              : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-[#198754] bg-white dark:bg-slate-900';

                    return (
                      <button
                        key={slot.slotTime}
                        type="button"
                        disabled={!slot.isAvailable || holdMutation.isPending}
                        onClick={() => handleSelectSlot(slot)}
                        className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition-all ${stateClasses}`}
                      >
                        <span>{slot.displayTime}</span>
                        {isSelected ? (
                          <CheckCircle className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" />
                        ) : !slot.isAvailable ? (
                          <span className="text-[10px] font-bold uppercase no-underline">
                            {slotState}
                          </span>
                        ) : (
                          <Clock className="w-3.5 h-3.5 opacity-40" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Redis Hold Banner */}
            {holdData && selectedSlot && holdSecondsLeft > 0 && (
              <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2 text-amber-900 dark:text-amber-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-600" />
                    Slot Held Temporarily
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => releaseHoldMutation.mutate()}
                      className="no-touch-target text-[11px] underline text-amber-700 dark:text-amber-300 hover:opacity-80 font-medium"
                    >
                      Release
                    </button>
                    <span
                      aria-live="polite"
                      className="text-sm font-mono font-extrabold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/60 px-2 py-0.5 rounded tabular-nums"
                    >
                      {formatTimer(holdSecondsLeft)}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 leading-relaxed">
                  Slot <span className="font-bold">{selectedSlot.displayTime} IST</span> is locked exclusively for you. Complete booking &amp; payment before expiration.
                </p>
              </div>
            )}

            {waitlistMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200">
                {waitlistMsg}
              </div>
            )}

            <Button
              variant="primary"
              size="lg"
              loading={bookMutation.isPending}
              disabled={!holdData || holdSecondsLeft === 0}
              onClick={() => bookMutation.mutate()}
              className="w-full"
            >
              <span>{bookMutation.isPending ? 'Creating Booking...' : t.doctors.proceedToPay}</span>
              <ChevronRight className="w-4 h-4" />
            </Button>

            <div className="text-[11px] text-slate-500 dark:text-slate-400 text-center flex items-center justify-center gap-1.5 leading-tight">
              <ShieldCheck className="w-4 h-4 text-[#14533C] dark:text-emerald-400 shrink-0" />
              <span>Policy: 100% refund &ge;24h before slot; 50% refund &lt;24h. Doctor cancellation is 100% refunded.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
