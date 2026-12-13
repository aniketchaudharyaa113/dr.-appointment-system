'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  Video,
  AlertTriangle,
  Clock,
  CheckCircle,
  DollarSign,
  Star,
  Users,
  ShieldAlert,
  ShieldCheck,
  Save,
  Briefcase,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { fetchApi } from '@/lib/api';
import { formatPaise } from '@/lib/utils';
import { resolveAuthViewState } from '@/lib/auth-gate';
import { RoleGuard } from '@/components/role-guard';
import { useToast } from '@/components/toast';
import { useAuth } from '@/lib/auth-context';
import { ClientTime } from '@/components/client-time';
import { Button, buttonClasses } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { ModalDialog } from '@/components/ui/dialog';
import { EmptyStateCard, ErrorRetryCard, PageSkeleton } from '@/components/ui/state-panels';

interface DoctorDashboardData {
  doctorId: string;
  doctorName: string;
  specialty: string;
  isVerified: boolean;
  verificationStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  licenseNumber: string | null;
  photoUrl: string | null;
  stats: {
    totalEarningsPaise: number;
    totalConsultations: number;
    todayQueueCount: number;
    upcomingCount: number;
    cancelledCount: number;
  };
  earningsChart: Array<{ day: string; earnings: number }>;
  todayQueue: Array<{
    id: string;
    bookingRef: string | null;
    patientName: string;
    patientPhone?: string;
    slotTime: string;
    consultationMode: string;
    status: string;
    chiefComplaint: string;
    sessionStatus: string;
  }>;
  leaves: Array<{
    id: string;
    startDate: string;
    endDate: string;
    reason: string;
  }>;
  reviews: Array<{
    id: string;
    rating: number;
    comment: string | null;
    patientName: string;
    createdAt: string;
  }>;
}

interface DoctorProfileData {
  id: string;
  name: string;
  email: string;
  specialty: string;
  qualifications: string | null;
  experienceYears: number;
  clinicName: string | null;
  clinicAddress: string | null;
  consultationFeePaise: number;
  licenseNumber: string | null;
  isVerified: boolean;
  verificationStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  availability: Array<{
    id: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    slotDurationMinutes: number;
  }>;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function DoctorDashboardPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user, isLoading: isAuthLoading } = useAuth();
  const isDoctorUser = user?.role === 'DOCTOR';
  const [activeTab, setActiveTab] = useState<'queue' | 'availability' | 'earnings'>('queue');

  const [newLeaveStart, setNewLeaveStart] = useState('');
  const [newLeaveEnd, setNewLeaveEnd] = useState('');
  const [newLeaveReason, setNewLeaveReason] = useState('');
  const [dryRunImpact, setDryRunImpact] = useState<number | null>(null);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [leaveFormError, setLeaveFormError] = useState<string | null>(null);

  // Profile Form States
  const [licenseInput, setLicenseInput] = useState('');
  const [specialtyInput, setSpecialtyInput] = useState('');
  const [qualificationsInput, setQualificationsInput] = useState('');
  const [experienceInput, setExperienceInput] = useState(5);
  const [feeRupeesInput, setFeeRupeesInput] = useState(500);

  // Schedule Editor States
  const [weeklySchedule, setWeeklySchedule] = useState<
    Array<{ dayOfWeek: number; enabled: boolean; startTime: string; endTime: string; slotDurationMinutes: number }>
  >(
    DAYS.map((_, i) => ({
      dayOfWeek: i,
      enabled: i >= 1 && i <= 5, // Mon-Fri default
      startTime: '09:00',
      endTime: '17:00',
      slotDurationMinutes: 15,
    }))
  );

  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
  });

  const { data, isLoading, error, refetch } = useQuery<DoctorDashboardData>({
    queryKey: ['doctor-dashboard'],
    queryFn: () => fetchApi('/doctors/me/dashboard'),
    enabled: authViewState === 'authenticated' && isDoctorUser,
  });

  const { data: profile } = useQuery<DoctorProfileData>({
    queryKey: ['doctor-profile'],
    queryFn: () => fetchApi('/doctors/me/profile'),
    enabled: authViewState === 'authenticated' && isDoctorUser,
  });

  useEffect(() => {
    if (profile) {
      setLicenseInput(profile.licenseNumber || '');
      setSpecialtyInput(profile.specialty || 'General Medicine');
      setQualificationsInput(profile.qualifications || '');
      setExperienceInput(profile.experienceYears || 5);
      setFeeRupeesInput(Math.round((profile.consultationFeePaise || 50000) / 100));

      if (profile.availability && profile.availability.length > 0) {
        setWeeklySchedule((prev) =>
          prev.map((day) => {
            const matched = profile.availability.find((a) => a.dayOfWeek === day.dayOfWeek);
            if (matched) {
              return {
                dayOfWeek: day.dayOfWeek,
                enabled: true,
                startTime: matched.startTime.slice(0, 5),
                endTime: matched.endTime.slice(0, 5),
                slotDurationMinutes: matched.slotDurationMinutes || 15,
              };
            }
            return { ...day, enabled: false };
          })
        );
      }
    }
  }, [profile]);

  const previewMutation = useMutation({
    mutationFn: (body: { startDate: string; endDate: string; openModal?: boolean }) => {
      if (!data?.doctorId) throw new Error('Doctor profile not loaded');
      return fetchApi<{ affectedCount?: number; conflictCount?: number }>(`/doctors/${data.doctorId}/leaves/preview`, {
        method: 'POST',
        body: JSON.stringify({ startDate: body.startDate, endDate: body.endDate }),
      });
    },
    onSuccess: (res, variables) => {
      setLeaveFormError(null);
      setDryRunImpact(res.affectedCount ?? res.conflictCount ?? 0);
      if (variables.openModal) {
        setLeaveConfirmOpen(true);
      }
    },
    onError: (err: any) => {
      const msg = err?.message || 'Unable to check leave impact';
      setLeaveFormError(msg);
      toast.error(`Leave preview failed: ${msg}`);
    },
  });

  const applyLeaveMutation = useMutation({
    mutationFn: (body: { startDate: string; endDate: string; reason: string }) => {
      if (!data?.doctorId) throw new Error('Doctor profile not loaded');
      return fetchApi(`/doctors/${data.doctorId}/leaves`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ['doctor-dashboard'] });
      const cancelled = res?.cancelledCount ?? res?.cancelledAppointmentsCount ?? 0;
      toast.success(
        `Leave applied. ${cancelled} conflicting appointment(s) cancelled and full patient refunds queued.`
      );
      setLeaveConfirmOpen(false);
      setLeaveFormError(null);
      setNewLeaveStart('');
      setNewLeaveEnd('');
      setNewLeaveReason('');
      setDryRunImpact(null);
    },
    onError: (err: any) => {
      const msg = err?.message || 'Operation failed';
      setLeaveFormError(msg);
      toast.error(`Failed to apply leave: ${msg}`);
    },
  });

  const updateProfileMutation = useMutation({
    mutationFn: (body: any) =>
      fetchApi('/doctors/me/profile', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['doctor-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['doctor-profile'] });
      toast.success('Doctor license and professional profile successfully saved.');
    },
    onError: (err: any) => {
      toast.error(`Failed to update profile: ${err.message || 'Validation error'}`);
    },
  });

  const updateScheduleMutation = useMutation({
    mutationFn: (slots: any[]) =>
      fetchApi('/doctors/me/availability', {
        method: 'PUT',
        body: JSON.stringify({ slots }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['doctor-profile'] });
      toast.success('Weekly schedule and recurring working hours saved.');
    },
    onError: (err: any) => {
      toast.error(`Failed to save availability schedule: ${err.message || 'Validation error'}`);
    },
  });

  const validateLeaveDates = () => {
    if (!newLeaveStart || !newLeaveEnd) {
      const msg = 'Please select both start and end dates.';
      setLeaveFormError(msg);
      toast.error(msg);
      return false;
    }
    if (newLeaveEnd < newLeaveStart) {
      const msg = 'End date must be on or after the start date.';
      setLeaveFormError(msg);
      toast.error(msg);
      return false;
    }
    setLeaveFormError(null);
    return true;
  };

  const handleDryRunLeave = () => {
    if (!validateLeaveDates()) return;
    previewMutation.mutate({ startDate: newLeaveStart, endDate: newLeaveEnd, openModal: false });
  };

  const handleRequestLeaveConfirmation = () => {
    if (!validateLeaveDates()) return;
    previewMutation.mutate({ startDate: newLeaveStart, endDate: newLeaveEnd, openModal: true });
  };

  const handleConfirmApplyLeave = () => {
    if (!validateLeaveDates()) return;
    applyLeaveMutation.mutate({
      startDate: newLeaveStart,
      endDate: newLeaveEnd,
      reason: newLeaveReason.trim() || 'Personal Leave',
    });
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfileMutation.mutate({
      licenseNumber: licenseInput,
      specialty: specialtyInput,
      qualifications: qualificationsInput,
      experienceYears: Number(experienceInput),
      consultationFeePaise: Math.round(Number(feeRupeesInput) * 100),
    });
  };

  const handleSaveSchedule = () => {
    const activeSlots = weeklySchedule
      .filter((s) => s.enabled)
      .map((s) => ({
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        slotDurationMinutes: s.slotDurationMinutes,
      }));
    updateScheduleMutation.mutate(activeSlots);
  };

  if (authViewState === 'loading' || (authViewState === 'authenticated' && isDoctorUser && isLoading)) {
    return (
      <RoleGuard allowedRoles={['DOCTOR']}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <PageSkeleton rows={4} label="Loading clinical dashboard..." />
        </div>
      </RoleGuard>
    );
  }

  if (error || !data) {
    return (
      <RoleGuard allowedRoles={['DOCTOR']}>
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <ErrorRetryCard
            message="Unable to load your doctor dashboard. Please ensure your Doctor account is active and try refreshing."
            onRetry={() => refetch()}
          />
        </div>
      </RoleGuard>
    );
  }

  const { stats, todayQueue, earningsChart, reviews } = data;
  const isRejected = data.verificationStatus === 'REJECTED';
  const isPending = !data.isVerified && !isRejected;

  return (
    <RoleGuard allowedRoles={['DOCTOR']}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Verification Status Banner */}
      {isPending && (
        <div className="p-4 sm:p-5 rounded-3xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 flex items-start gap-3.5">
          <ShieldAlert className="w-6 h-6 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-amber-900 dark:text-amber-200">
              Medical Practitioner Verification Pending
            </h3>
            <p className="text-xs text-amber-800 dark:text-amber-300">
              Your medical registration (<span className="font-mono font-semibold">{data.licenseNumber || 'License Under Review'}</span>) is currently being audited by administrators. You can update your practice information and configure your weekly schedule below; your public booking profile will become active upon approval.
            </p>
          </div>
        </div>
      )}

      {isRejected && (
        <div className="p-4 sm:p-5 rounded-3xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 flex items-start gap-3.5">
          <AlertTriangle className="w-6 h-6 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-rose-900 dark:text-rose-200">
              Verification Needs Revision
            </h3>
            <p className="text-xs text-rose-800 dark:text-rose-300">
              Your medical license verification was rejected. Please review and update your license details or qualifications below to re-submit for review.
            </p>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
              {data.doctorName}
            </h1>
            {data.isVerified ? (
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> NMC Verified
              </span>
            ) : (
              <span className="text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 px-2.5 py-0.5 rounded-full">
                Verification Pending
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Specialty: {data.specialty} • Real-time clinical queue & automated scheduling
          </p>
        </div>

        {/* Workspace Tabs */}
        <div
          role="tablist"
          aria-label="Doctor workspace sections"
          className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold w-full sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            onClick={() => setActiveTab('queue')}
            className={`min-h-[44px] px-3.5 py-2 rounded-lg transition-colors flex-1 sm:flex-initial ${
              activeTab === 'queue'
                ? 'bg-white dark:bg-slate-900 text-[#14533C] dark:text-emerald-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#132238] dark:hover:text-white'
            }`}
          >
            Today&apos;s Queue ({todayQueue.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'availability'}
            onClick={() => setActiveTab('availability')}
            className={`min-h-[44px] px-3.5 py-2 rounded-lg transition-colors flex-1 sm:flex-initial ${
              activeTab === 'availability'
                ? 'bg-white dark:bg-slate-900 text-[#14533C] dark:text-emerald-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#132238] dark:hover:text-white'
            }`}
          >
            Leaves & Schedule
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'earnings'}
            onClick={() => setActiveTab('earnings')}
            className={`min-h-[44px] px-3.5 py-2 rounded-lg transition-colors flex-1 sm:flex-initial ${
              activeTab === 'earnings'
                ? 'bg-white dark:bg-slate-900 text-[#14533C] dark:text-emerald-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#132238] dark:hover:text-white'
            }`}
          >
            Earnings & Reviews
          </button>
        </div>
      </div>

      {/* KPI Stats Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5 font-medium">
            <Clock className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" /> Today&apos;s Patients
          </span>
          <p className="text-xl font-bold text-[#132238] dark:text-white mt-1">{stats.todayQueueCount}</p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5 font-medium">
            <Users className="w-3.5 h-3.5 text-[#198754]" /> Upcoming
          </span>
          <p className="text-xl font-bold text-[#132238] dark:text-white mt-1">{stats.upcomingCount}</p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5 font-medium">
            <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> Completed
          </span>
          <p className="text-xl font-bold text-[#132238] dark:text-white mt-1">{stats.totalConsultations}</p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5 font-medium">
            <DollarSign className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" /> Total Earnings
          </span>
          <p className="text-xl font-bold text-[#198754] dark:text-emerald-400 mt-1">{formatPaise(stats.totalEarningsPaise)}</p>
        </div>
      </div>

      {/* Queue Tab */}
      {activeTab === 'queue' && (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-[#132238] dark:text-white">Scheduled Appointments (Asia/Kolkata)</h2>
          {todayQueue.length === 0 ? (
            <EmptyStateCard
              icon={<CheckCircle className="w-8 h-8 text-[#14533C] dark:text-emerald-400" />}
              title="No more patients for today"
              description="All scheduled consultation slots for today are clear."
            />
          ) : (
            <div className="space-y-3">
              {todayQueue.map((apt) => (
                <div
                  key={apt.id}
                  className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-xs text-[#14533C] dark:text-emerald-400">
                        <ClientTime datetime={apt.slotTime} mode="time" />
                      </span>
                      <span className="text-slate-400" aria-hidden="true">•</span>
                      <h3 className="font-bold text-base text-[#132238] dark:text-white truncate">
                        {apt.patientName}
                      </h3>
                      {apt.bookingRef && (
                        <span className="text-xs font-mono text-slate-500">({apt.bookingRef})</span>
                      )}
                      <StatusPill status={apt.status} />
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Chief Complaint: {apt.chiefComplaint} • Mode: {apt.consultationMode}
                    </p>
                  </div>

                  <Link
                    href={`/consultation/${apt.id}`}
                    className={buttonClasses({ variant: 'primary', size: 'md', className: 'w-full sm:w-auto shrink-0' })}
                  >
                    <Video className="w-4 h-4" aria-hidden="true" />
                    <span>Enter Consultation Room</span>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Leaves & Schedule Tab */}
      {activeTab === 'availability' && (
        <div className="space-y-6">
          {/* Weekly Schedule Availability Editor */}
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#132238] dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#14533C] dark:text-emerald-400" /> Weekly Working Hours & Schedule Availability
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Configure your standard consultation hours per day of the week (IST). Slots are generated in 15-minute intervals.
                </p>
              </div>
              <Button
                type="button"
                variant="primary"
                onClick={handleSaveSchedule}
                loading={updateScheduleMutation.isPending}
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>{updateScheduleMutation.isPending ? 'Saving...' : 'Save Schedule'}</span>
              </Button>
            </div>

            <div className="space-y-2 pt-2">
              {weeklySchedule.map((day, idx) => (
                <div
                  key={day.dayOfWeek}
                  className={`p-3.5 rounded-2xl border transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                    day.enabled
                      ? 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                      : 'bg-slate-100/40 dark:bg-slate-900/40 border-dashed border-slate-200 dark:border-slate-800 opacity-70'
                  }`}
                >
                  <div className="flex items-center gap-3 w-36">
                    <input
                      type="checkbox"
                      id={`day-${day.dayOfWeek}`}
                      checked={day.enabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setWeeklySchedule((prev) =>
                          prev.map((d, i) => (i === idx ? { ...d, enabled } : d)),
                        );
                      }}
                      className="rounded text-[#14533C] focus:ring-[#198754] w-4 h-4"
                    />
                    <label htmlFor={`day-${day.dayOfWeek}`} className="text-xs font-bold text-[#132238] dark:text-slate-200 cursor-pointer">
                      {DAYS[day.dayOfWeek]}
                    </label>
                  </div>

                  {day.enabled ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Hours:</span>
                      <input
                        type="time"
                        aria-label={`${DAYS[day.dayOfWeek]} start time`}
                        value={day.startTime}
                        onChange={(e) => {
                          const startTime = e.target.value;
                          setWeeklySchedule((prev) =>
                            prev.map((d, i) => (i === idx ? { ...d, startTime } : d)),
                          );
                        }}
                        className="p-2 min-h-[44px] rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200"
                      />
                      <span className="text-slate-600 dark:text-slate-400">to</span>
                      <input
                        type="time"
                        aria-label={`${DAYS[day.dayOfWeek]} end time`}
                        value={day.endTime}
                        onChange={(e) => {
                          const endTime = e.target.value;
                          setWeeklySchedule((prev) =>
                            prev.map((d, i) => (i === idx ? { ...d, endTime } : d)),
                          );
                        }}
                        className="p-2 min-h-[44px] rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200"
                      />
                      <span className="text-slate-600 dark:text-slate-400 ml-1">Slot: 15 min</span>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-600 dark:text-slate-400 italic">Off duty / Unavailable</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Apply Leave Card */}
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <h3 className="text-base font-bold text-[#132238] dark:text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#14533C] dark:text-emerald-400" /> Apply Doctor Leave
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Preview impacted bookings first, then confirm leave. Any paid appointments inside the window are cancelled and queued for a 100% patient refund; live video sessions cannot be interrupted mid-call.
              </p>

              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="leave-start" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Start Date
                  </label>
                  <input
                    id="leave-start"
                    type="date"
                    value={newLeaveStart}
                    onChange={(e) => {
                      setNewLeaveStart(e.target.value);
                      setDryRunImpact(null);
                      setLeaveFormError(null);
                    }}
                    aria-describedby={leaveFormError ? 'leave-form-error' : undefined}
                    className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div>
                  <label htmlFor="leave-end" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    End Date
                  </label>
                  <input
                    id="leave-end"
                    type="date"
                    value={newLeaveEnd}
                    onChange={(e) => {
                      setNewLeaveEnd(e.target.value);
                      setDryRunImpact(null);
                      setLeaveFormError(null);
                    }}
                    aria-describedby={leaveFormError ? 'leave-form-error' : undefined}
                    className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div>
                  <label htmlFor="leave-reason" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Reason
                  </label>
                  <input
                    id="leave-reason"
                    type="text"
                    value={newLeaveReason}
                    onChange={(e) => setNewLeaveReason(e.target.value)}
                    placeholder="e.g. Medical Conference, Personal Leave"
                    className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>

                {leaveFormError && (
                  <p id="leave-form-error" role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
                    {leaveFormError}
                  </p>
                )}

                {dryRunImpact !== null && (
                  <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-600" /> Leave Impact Preview
                    </div>
                    <p>
                      <span className="font-bold">{dryRunImpact} booked appointment(s)</span> fall inside this window. Confirming leave will cancel them, queue a 100% patient refund, and notify affected patients.
                    </p>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2 pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleDryRunLeave}
                    loading={previewMutation.isPending}
                    className="flex-1"
                  >
                    Preview Impact
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    onClick={handleRequestLeaveConfirmation}
                    loading={previewMutation.isPending || applyLeaveMutation.isPending}
                    className="flex-1"
                  >
                    Review &amp; Apply Leave
                  </Button>
                </div>
              </div>
            </div>

            {/* Profile & License Credentials Card */}
            <form onSubmit={handleSaveProfile} className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#132238] dark:text-white flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-[#14533C] dark:text-emerald-400" /> License & Credentials
                </h3>
                <Button
                  type="submit"
                  variant="primary"
                  loading={updateProfileMutation.isPending}
                >
                  {updateProfileMutation.isPending ? 'Updating...' : 'Update Details'}
                </Button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="profile-license" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Medical License / Registration No.
                  </label>
                  <input
                    id="profile-license"
                    type="text"
                    required
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    placeholder="e.g. WBMC/88219"
                    className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div>
                  <label htmlFor="profile-specialty" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Specialty
                  </label>
                  <input
                    id="profile-specialty"
                    type="text"
                    required
                    value={specialtyInput}
                    onChange={(e) => setSpecialtyInput(e.target.value)}
                    className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div>
                  <label htmlFor="profile-qualifications" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Qualifications / Degrees
                  </label>
                  <input
                    id="profile-qualifications"
                    type="text"
                    value={qualificationsInput}
                    onChange={(e) => setQualificationsInput(e.target.value)}
                    placeholder="e.g. MBBS, MD (General Medicine)"
                    className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="profile-experience" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Experience (Years)
                    </label>
                    <input
                      id="profile-experience"
                      type="number"
                      min={0}
                      value={experienceInput}
                      onChange={(e) => setExperienceInput(Number(e.target.value))}
                      className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-fee" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Fee (INR)
                    </label>
                    <input
                      id="profile-fee"
                      type="number"
                      min={100}
                      step={50}
                      value={feeRupeesInput}
                      onChange={(e) => setFeeRupeesInput(Number(e.target.value))}
                      className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    />
                  </div>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Earnings & Reviews Tab */}
      {activeTab === 'earnings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#132238] dark:text-white">Weekly Consultation Revenue (IST)</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">Double-entry settlement bucketed in Asia/Kolkata (INR)</p>
              </div>
              <span className="text-xl font-extrabold text-[#14533C] dark:text-emerald-400">
                {formatPaise(stats.totalEarningsPaise)}
              </span>
            </div>

            <div className="h-60 pt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={earningsChart}>
                  <XAxis dataKey="day" stroke="#64748b" fontSize={11} />
                  <YAxis stroke="#64748b" fontSize={11} />
                  <Tooltip />
                  <Bar dataKey="earnings" fill="#198754" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <h3 className="text-base font-bold text-[#132238] dark:text-white">Recent Verified Patient Reviews</h3>
            {reviews.length === 0 ? (
              <EmptyStateCard
                icon={<Star className="w-6 h-6 text-slate-400" />}
                title="No patient reviews yet"
                description="Verified reviews appear here once patients complete consultations."
              />
            ) : (
              <div className="space-y-3 text-xs">
                {reviews.map((r) => (
                  <div
                    key={r.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#132238] dark:text-slate-200">{r.patientName}</span>
                      <span className="flex items-center gap-1 text-amber-600 font-bold">
                        <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                        {r.rating.toFixed(1)}
                      </span>
                    </div>
                    {r.comment && <p className="text-slate-600 dark:text-slate-300">{r.comment}</p>}
                    <span className="text-[10px] text-slate-500 block pt-0.5">
                      <ClientTime datetime={r.createdAt} mode="datetime" />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <ModalDialog
        open={leaveConfirmOpen}
        onClose={() => !applyLeaveMutation.isPending && setLeaveConfirmOpen(false)}
        titleId="confirm-leave-dialog-title"
        title="Confirm Doctor Leave Schedule"
      >
        <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300">
          <p>
            You are scheduling leave from <strong className="text-[#132238] dark:text-white">{newLeaveStart}</strong> to{' '}
            <strong className="text-[#132238] dark:text-white">{newLeaveEnd}</strong>.
          </p>
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-bold">
              Impacted bookings: {dryRunImpact ?? 0} appointment(s)
            </p>
            <p>
              Affected confirmed appointments will be cancelled and queued for a 100% patient refund. Active live video calls cannot be terminated mid-session.
            </p>
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={applyLeaveMutation.isPending}
              onClick={() => setLeaveConfirmOpen(false)}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={applyLeaveMutation.isPending}
              onClick={handleConfirmApplyLeave}
            >
              Confirm Leave &amp; Queue Refunds
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
    </RoleGuard>
  );
}
