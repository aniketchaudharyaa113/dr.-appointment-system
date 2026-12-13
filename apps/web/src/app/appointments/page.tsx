'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  Video,
  Building,
  MessageSquare,
  FileText,
  AlertTriangle,
  XCircle,
  CreditCard,
  Calendar,
  Star,
} from 'lucide-react';
import { fetchApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { resolveAuthViewState } from '@/lib/auth-gate';
import { ClientTime } from '@/components/client-time';
import { formatPaise } from '@/lib/utils';
import { Button, buttonClasses } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { ModalDialog } from '@/components/ui/dialog';
import { PageSkeleton, EmptyStateCard, ErrorRetryCard } from '@/components/ui/state-panels';
import { useToast } from '@/components/toast';

interface AppointmentItem {
  id: string;
  bookingRef: string | null;
  doctorName: string;
  specialty: string;
  slotTime: string;
  consultationMode: 'VIDEO' | 'IN_CLINIC' | 'CHAT';
  status: string;
  consultationFeePaise: number;
  payment: {
    id: string;
    status: string;
    amountPaise: number;
  } | null;
  prescription: {
    id: string;
    currentVersion: number;
  } | null;
  review?: {
    id: string;
    rating: number;
    comment?: string;
  } | null;
}

interface AppointmentsPageResponse {
  items: AppointmentItem[];
  nextCursor: string | null;
}

function getJoinWindowState(slotTime: string, status: string, mode: string) {
  if (mode === 'IN_CLINIC') {
    return { canJoin: false, reason: 'In-Clinic Visit' };
  }
  if (status === 'IN_PROGRESS') {
    return { canJoin: true, reason: null };
  }
  const slotMs = new Date(slotTime).getTime();
  if (Number.isNaN(slotMs)) {
    return { canJoin: false, reason: 'Schedule unavailable' };
  }
  const now = Date.now();
  const opensAt = slotMs - 10 * 60 * 1000;
  const closesAt = slotMs + 45 * 60 * 1000;
  if (now < opensAt) {
    return { canJoin: false, reason: 'Opens 10m before slot' };
  }
  if (now > closesAt) {
    return { canJoin: false, reason: 'Consultation window closed' };
  }
  return { canJoin: true, reason: null };
}

export default function MyAppointmentsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedMode, setSelectedMode] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [cancelModalApt, setCancelModalApt] = useState<AppointmentItem | null>(null);
  const [reviewModalApt, setReviewModalApt] = useState<AppointmentItem | null>(null);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState<string>('');

  const { user, isLoading: isAuthLoading } = useAuth();
  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
  });

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery<AppointmentsPageResponse>({
    queryKey: ['my-appointments', selectedStatus, selectedMode, fromDate, toDate],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (selectedStatus !== 'ALL') params.set('status', selectedStatus);
      if (selectedMode !== 'ALL') params.set('mode', selectedMode);
      if (fromDate) params.set('fromDate', fromDate);
      if (toDate) params.set('toDate', toDate);
      if (pageParam && typeof pageParam === 'string') {
        params.set('cursor', pageParam);
      }
      params.set('limit', '15');

      const res = await fetchApi<any>(`/appointments/mine?${params.toString()}`);
      if (Array.isArray(res)) {
        return { items: res, nextCursor: null };
      }
      return res;
    },
    getNextPageParam: (lastPage) => lastPage?.nextCursor || undefined,
    enabled: authViewState === 'authenticated',
  });

  const appointments = data?.pages.flatMap((page) => page.items) || [];

  const reviewMutation = useMutation({
    mutationFn: async ({
      aptId,
      rating,
      comment,
    }: {
      aptId: string;
      rating: number;
      comment?: string;
    }) => {
      return fetchApi(`/appointments/${aptId}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating, comment: comment || undefined }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-appointments'] });
      setReviewModalApt(null);
      setReviewComment('');
      toast.success('Thank you! Your verified rating and review have been recorded.');
    },
    onError: (err: Error) => {
      toast.error(`Review error: ${err.message}`);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (apt: AppointmentItem) => {
      if (apt.payment?.status === 'CAPTURED') {
        return fetchApi(`/payments/${apt.payment.id}/refund`, {
          method: 'POST',
          body: JSON.stringify({ reason: 'Patient requested cancellation' }),
        });
      }
      return fetchApi(`/appointments/${apt.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Patient requested cancellation' }),
      });
    },
    onSuccess: () => {
      setCancelModalApt(null);
      toast.success('Appointment cancelled and refund processed via outbox.');
      queryClient.invalidateQueries({ queryKey: ['my-appointments'] });
    },
    onError: (err: Error) => {
      setCancelModalApt(null);
      toast.error(`Cancellation error: ${err.message}`);
    },
  });

  if (authViewState === 'loading') {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-4">
        <PageSkeleton rows={3} label="Loading your appointments..." />
      </div>
    );
  }

  if (authViewState === 'unauthenticated') {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <Calendar className="w-10 h-10 text-[#14533C] dark:text-emerald-400 mx-auto" />
        <h1 className="text-2xl font-bold text-[#132238] dark:text-white">
          Sign In to View Appointments
        </h1>
        <p className="text-xs text-slate-500">
          Your appointments are protected by JWT authentication.
        </p>
        <Link
          href="/auth/login?redirect=/appointments"
          className={buttonClasses({ variant: 'primary' })}
        >
          Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div>
        <h1 className="text-3xl font-extrabold text-[#132238] dark:text-white">
          My Appointments
        </h1>
        <p className="text-xs sm:text-sm text-[#52637a] dark:text-slate-400 mt-1">
          Manage your scheduled telehealth consultations, digital prescriptions, and refund status
        </p>
      </div>

      {/* Server Search & Filter Bar */}
      <search className="block p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label htmlFor="appt-filter-status" className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
              Status
            </label>
            <select
              id="appt-filter-status"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
            >
              <option value="ALL">All Statuses</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="PENDING_PAYMENT">Pending Payment</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="REFUNDED">Refunded</option>
              <option value="NO_SHOW">No Show</option>
            </select>
          </div>
          <div>
            <label htmlFor="appt-filter-mode" className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
              Consultation Mode
            </label>
            <select
              id="appt-filter-mode"
              value={selectedMode}
              onChange={(e) => setSelectedMode(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
            >
              <option value="ALL">All Modes</option>
              <option value="VIDEO">Video Consultation</option>
              <option value="IN_CLINIC">In-Clinic Visit</option>
              <option value="CHAT">Live Chat</option>
            </select>
          </div>
          <div>
            <label htmlFor="appt-filter-from" className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
              From Date (IST)
            </label>
            <input
              id="appt-filter-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
            />
          </div>
          <div>
            <label htmlFor="appt-filter-to" className="block text-slate-600 dark:text-slate-400 font-semibold mb-1">
              To Date (IST)
            </label>
            <input
              id="appt-filter-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
            />
          </div>
        </div>
        {(selectedStatus !== 'ALL' || selectedMode !== 'ALL' || fromDate || toDate) && (
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => {
                setSelectedStatus('ALL');
                setSelectedMode('ALL');
                setFromDate('');
                setToDate('');
              }}
              className="no-touch-target text-xs font-semibold text-rose-600 hover:underline"
            >
              Reset Filters
            </button>
          </div>
        )}
      </search>

      {isLoading ? (
        <PageSkeleton rows={3} label="Loading appointments..." />
      ) : isError ? (
        <ErrorRetryCard
          message={(error as Error)?.message || 'Failed to load appointments'}
          onRetry={() => refetch()}
        />
      ) : appointments.length === 0 ? (
        <EmptyStateCard
          icon={<Calendar className="w-10 h-10" aria-hidden="true" />}
          title="No appointments match these filters"
          description="Try clearing your date or status filters, or book a consultation with a verified specialist."
          action={
            <Link href="/doctors" className={buttonClasses({ variant: 'primary' })}>
              Find a Doctor
            </Link>
          }
        />
      ) : (
        <div className="space-y-4">
          {appointments.map((apt) => {
            const joinState = getJoinWindowState(
              apt.slotTime,
              apt.status,
              apt.consultationMode,
            );
            return (
              <div
                key={apt.id}
                className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold text-base text-[#132238] dark:text-white">
                      {apt.doctorName}
                    </h2>
                    {apt.bookingRef && (
                      <span className="text-[10px] font-mono bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-600 dark:text-slate-300">
                        {apt.bookingRef}
                      </span>
                    )}
                    <StatusPill status={apt.status} />
                  </div>
                  <p className="text-xs font-semibold text-[#14533C] dark:text-emerald-400">
                    {apt.specialty}
                  </p>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      <ClientTime datetime={apt.slotTime} suffix=" (IST)" />
                    </span>
                    <span className="flex items-center gap-1">
                      {apt.consultationMode === 'VIDEO' ? (
                        <>
                          <Video className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" />
                          <span>Video Consult</span>
                        </>
                      ) : apt.consultationMode === 'CHAT' ? (
                        <>
                          <MessageSquare className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" />
                          <span>Live Chat</span>
                        </>
                      ) : (
                        <>
                          <Building className="w-3.5 h-3.5" />
                          <span>In-Clinic</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-3 sm:pt-0 w-full sm:w-auto border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
                  {apt.status === 'PENDING_PAYMENT' && (
                    <>
                      <Link
                        href={`/checkout/${apt.id}`}
                        className={buttonClasses({ variant: 'primary' })}
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>Complete Payment</span>
                      </Link>
                      <Button variant="danger" onClick={() => setCancelModalApt(apt)}>
                        Cancel
                      </Button>
                    </>
                  )}

                  {(apt.status === 'CONFIRMED' || apt.status === 'IN_PROGRESS') && (
                    <>
                      {joinState.canJoin ? (
                        <Link
                          href={`/consultation/${apt.id}`}
                          className={buttonClasses({ variant: 'primary' })}
                        >
                          {apt.consultationMode === 'CHAT' ? (
                            <MessageSquare className="w-3.5 h-3.5" />
                          ) : (
                            <Video className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {apt.consultationMode === 'CHAT' ? 'Open Consultation Chat' : 'Join Call'}
                          </span>
                        </Link>
                      ) : (
                        <span className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold">
                          {joinState.reason}
                        </span>
                      )}

                      {apt.status === 'CONFIRMED' && (
                        <Button variant="danger" onClick={() => setCancelModalApt(apt)}>
                          Cancel
                        </Button>
                      )}
                    </>
                  )}

                  {apt.status === 'COMPLETED' && (
                    <div className="flex flex-wrap items-center gap-2">
                      {apt.prescription && (
                        <Link
                          href={`/consultation/${apt.id}?tab=prescription`}
                          className={buttonClasses({ variant: 'secondary' })}
                        >
                          <FileText className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" />
                          <span>View Digital Rx (v{apt.prescription.currentVersion})</span>
                        </Link>
                      )}
                      {apt.review ? (
                        <span className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400 font-bold px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                          <Star className="w-3.5 h-3.5 fill-current" />
                          Rated {apt.review.rating}/5
                        </span>
                      ) : (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setReviewRating(5);
                            setReviewComment('');
                            setReviewModalApt(apt);
                          }}
                        >
                          <Star className="w-3.5 h-3.5 text-amber-500" />
                          <span>Rate &amp; Review</span>
                        </Button>
                      )}
                    </div>
                  )}

                  {(apt.status === 'CANCELLED' || apt.status === 'REFUNDED') && (
                    <span className="text-xs text-rose-600 dark:text-rose-400 font-medium flex items-center gap-1">
                      <XCircle className="w-3.5 h-3.5" />
                      {apt.status === 'REFUNDED'
                        ? `Refunded (${formatPaise(apt.payment?.amountPaise ?? apt.consultationFeePaise)})`
                        : 'Cancelled'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          {hasNextPage && (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                loading={isFetchingNextPage}
                onClick={() => fetchNextPage()}
              >
                {isFetchingNextPage ? 'Loading more...' : 'Load More Appointments'}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Cancellation ModalDialog (focus-trapped + Escape) */}
      <ModalDialog
        open={Boolean(cancelModalApt)}
        onClose={() => setCancelModalApt(null)}
        titleId="cancel-dialog-title"
        title="Cancel Appointment?"
      >
        {cancelModalApt && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-xs text-slate-500">
                Your slot will be released immediately for waiting patients.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Consultation Fee:</span>
                <span className="font-semibold">
                  {formatPaise(cancelModalApt.payment?.amountPaise ?? cancelModalApt.consultationFeePaise)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment State:</span>
                <span className="font-semibold">{cancelModalApt.payment?.status || 'UNPAID'}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setCancelModalApt(null)}>
                Keep Appointment
              </Button>
              <Button
                variant="danger"
                loading={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate(cancelModalApt)}
              >
                Confirm Cancellation
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Review ModalDialog (focus-trapped + Escape) */}
      <ModalDialog
        open={Boolean(reviewModalApt)}
        onClose={() => setReviewModalApt(null)}
        titleId="review-dialog-title"
        title="Rate Your Consultation"
      >
        {reviewModalApt && (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">Consultation with {reviewModalApt.doctorName}</p>
            <div>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                Overall Rating
              </span>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setReviewRating(star)}
                    className="p-2 text-amber-500 hover:scale-110 transition-transform"
                    aria-label={`Rate ${star} out of 5 stars`}
                    aria-pressed={star <= reviewRating}
                  >
                    <Star
                      className={`w-6 h-6 ${star <= reviewRating ? 'fill-current' : 'text-slate-300 dark:text-slate-600'}`}
                      aria-hidden="true"
                    />
                  </button>
                ))}
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 ml-2">
                  {reviewRating} of 5 Stars
                </span>
              </div>
            </div>

            <div>
              <label
                htmlFor="review-comment-input"
                className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1"
              >
                Comments (Optional, max 1000 characters)
              </label>
              <textarea
                id="review-comment-input"
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value.slice(0, 1000))}
                placeholder="Share your experience regarding the doctor's communication, diagnosis, and care..."
                rows={4}
                className="w-full text-xs p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#198754]"
              />
              <span className="text-[10px] text-slate-400 block text-right">
                {reviewComment.length} / 1000
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setReviewModalApt(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={reviewMutation.isPending}
                onClick={() =>
                  reviewMutation.mutate({
                    aptId: reviewModalApt.id,
                    rating: reviewRating,
                    comment: reviewComment,
                  })
                }
              >
                Submit Review
              </Button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
