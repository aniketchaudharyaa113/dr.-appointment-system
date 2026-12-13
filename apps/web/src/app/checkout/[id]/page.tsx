'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n';
import { fetchApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { resolveAuthViewState } from '@/lib/auth-gate';
import { ClientTime } from '@/components/client-time';
import { formatPaise } from '@/lib/utils';
import { Button, buttonClasses } from '@/components/ui/button';
import { PageSkeleton, ErrorRetryCard } from '@/components/ui/state-panels';
import {
  CreditCard,
  ShieldCheck,
  Clock,
  ArrowLeft,
  Sparkles,
  Lock,
  AlertCircle,
} from 'lucide-react';

interface AppointmentDetail {
  id: string;
  bookingRef: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  consultationFeePaise: number;
  slotTime: string;
  consultationMode: 'VIDEO' | 'IN_CLINIC' | 'CHAT';
  status: string;
  createdAt: string;
  payment: {
    id: string;
    status: string;
    amountPaise: number;
    provider: string;
    providerOrderId: string;
  } | null;
}

interface CheckoutResponse {
  paymentId: string;
  providerOrderId: string;
  amountPaise: number;
  currency: string;
  status: string;
  provider: string;
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false);
    if ((window as any).Razorpay) return resolve(true);

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function CheckoutPage() {
  const { t } = useI18n();
  const { user, isLoading: isAuthLoading } = useAuth();
  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
  });
  const params = useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const appointmentId = params?.id as string;

  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' ? crypto.randomUUID() : `idem-${Date.now()}`,
  );

  const [paymentOrder, setPaymentOrder] = useState<CheckoutResponse | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(900);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const apptQuery = useQuery<AppointmentDetail>({
    queryKey: ['appointment', appointmentId],
    queryFn: () => fetchApi<AppointmentDetail>(`/appointments/${appointmentId}`),
    enabled: !!appointmentId && !isAuthLoading && Boolean(user),
  });

  const paymentConfigQuery = useQuery<{
    provider: string;
    simulatorEnabled: boolean;
    keyId?: string;
  }>({
    queryKey: ['payments-config'],
    queryFn: () => fetchApi<{ provider: string; simulatorEnabled: boolean; keyId?: string }>('/payments/config'),
  });

  const [isOpeningRazorpay, setIsOpeningRazorpay] = useState(false);
  const [isConfirmingPayment, setIsConfirmingPayment] = useState(false);

  const pollUntilConfirmed = async () => {
    setIsConfirmingPayment(true);
    try {
      for (let attempt = 0; attempt < 20; attempt++) {
        const fresh = await fetchApi<AppointmentDetail>(`/appointments/${appointmentId}`);
        queryClient.setQueryData(['appointment', appointmentId], fresh);
        if (fresh.status === 'CONFIRMED' || fresh.status === 'IN_PROGRESS' || fresh.status === 'COMPLETED') {
          queryClient.invalidateQueries({ queryKey: ['my-appointments'] });
          router.push(`/appointments/${appointmentId}/confirmed`);
          return;
        }
        if (fresh.status === 'CANCELLED' || fresh.status === 'REFUNDED' || fresh.status === 'NO_SHOW') {
          setCheckoutError(`Appointment became ${fresh.status}. Please check My Appointments or try again.`);
          return;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      setCheckoutError(
        'Payment received, awaiting confirmation webhook. Please refresh in a few seconds.',
      );
    } catch (err: any) {
      setCheckoutError(err?.message || 'Unable to verify payment confirmation status.');
    } finally {
      setIsConfirmingPayment(false);
    }
  };

  const handlePayWithRazorpay = async () => {
    if (!paymentOrder || isConfirmingPayment) return;
    const key = paymentConfigQuery.data?.keyId;
    if (!key) {
      setCheckoutError('Razorpay checkout key is not configured.');
      return;
    }
    setIsOpeningRazorpay(true);
    setCheckoutError(null);
    try {
      const scriptLoaded = await loadRazorpayScript();
      if (!scriptLoaded) {
        setCheckoutError('Failed to load Razorpay Checkout SDK. Please verify your internet connection.');
        setIsOpeningRazorpay(false);
        return;
      }

      const options = {
        key,
        amount: amountPaise,
        currency: paymentOrder.currency || 'INR',
        name: 'CuraBridge Telehealth',
        description: `Consultation with ${/^dr\.?\s/i.test(appt.doctorName) ? appt.doctorName : `Dr. ${appt.doctorName}`}`,
        order_id: paymentOrder.providerOrderId,
        prefill: {
          name: user?.name || '',
          email: user?.email || '',
          contact: user?.phone || '',
        },
        theme: {
          color: '#14533C',
        },
        handler: function () {
          void pollUntilConfirmed();
        },
        modal: {
          ondismiss: function () {
            setCheckoutError('Payment cancelled or dismissed. You can retry payment before expiration.');
          },
        },
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on('payment.failed', function (resp: any) {
        setCheckoutError(
          resp?.error?.description || 'Payment transaction failed. Please retry with another payment method.',
        );
      });
      rzp.open();
    } catch (err: any) {
      setCheckoutError(err.message || 'Error launching Razorpay checkout');
    } finally {
      setIsOpeningRazorpay(false);
    }
  };

  const canShowSimulator = paymentConfigQuery.data?.simulatorEnabled === true;
  const canPayWithRazorpay =
    paymentConfigQuery.data?.provider === 'RAZORPAY' && Boolean(paymentConfigQuery.data?.keyId);

  const createCheckoutMutation = useMutation({
    mutationFn: () =>
      fetchApi<CheckoutResponse>('/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({
          appointmentId,
          idempotencyKey: idempotencyKeyRef.current,
        }),
      }),
    onSuccess: (order) => {
      setCheckoutError(null);
      setPaymentOrder(order);
    },
    onError: (err: Error) => {
      setCheckoutError(err.message);
    },
  });

  const checkoutInitiatedRef = useRef(false);
  const { mutate: triggerCheckout, isPending: isCreatingCheckout, isError: isCheckoutError } =
    createCheckoutMutation;

  // Automatically create payment order once PENDING_PAYMENT appointment loads
  useEffect(() => {
    const appt = apptQuery.data;
    if (!appt) return;

    if (appt.status === 'CONFIRMED') {
      router.replace(`/appointments/${appointmentId}/confirmed`);
      return;
    }

    if (
      appt.payment &&
      appt.payment.status === 'INITIATED' &&
      !appt.payment.providerOrderId.startsWith('pending_')
    ) {
      setPaymentOrder({
        paymentId: appt.payment.id,
        providerOrderId: appt.payment.providerOrderId,
        amountPaise: appt.payment.amountPaise,
        currency: 'INR',
        status: appt.payment.status,
        provider: appt.payment.provider,
      });
      return;
    }

    if (
      appt.status === 'PENDING_PAYMENT' &&
      !paymentOrder &&
      !checkoutInitiatedRef.current &&
      !isCreatingCheckout &&
      !isCheckoutError
    ) {
      checkoutInitiatedRef.current = true;
      triggerCheckout();
    }
  }, [apptQuery.data, appointmentId, router, paymentOrder, isCreatingCheckout, isCheckoutError, triggerCheckout]);

  // Countdown from appointment createdAt + 15 minutes
  useEffect(() => {
    const appt = apptQuery.data;
    if (!appt) return;
    const expiryMs = new Date(appt.createdAt).getTime() + 15 * 60 * 1000;
    const update = () => {
      setSecondsLeft(Math.max(0, Math.floor((expiryMs - Date.now()) / 1000)));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [apptQuery.data]);

  const simulateWebhookMutation = useMutation({
    mutationFn: (event: 'payment.captured' | 'payment.failed') => {
      if (!paymentOrder) throw new Error('Payment order not initialized');
      return fetchApi<{ status: string }>('/payments/dev/simulate-webhook', {
        method: 'POST',
        body: JSON.stringify({
          paymentId: paymentOrder.paymentId,
          event,
        }),
      });
    },
    onSuccess: (res, event) => {
      if (event === 'payment.failed') {
        idempotencyKeyRef.current =
          typeof crypto !== 'undefined' ? crypto.randomUUID() : `idem-${Date.now()}`;
        checkoutInitiatedRef.current = false;
        setPaymentOrder(null);
        setCheckoutError(
          'Simulated payment failure: payment declined. Preparing a fresh payment order for retry.',
        );
        queryClient.invalidateQueries({ queryKey: ['appointment', appointmentId] });
        return;
      }
      if (res.status === 'CAPTURED' || res.status === 'ALREADY_CAPTURED') {
        queryClient.invalidateQueries({ queryKey: ['appointment', appointmentId] });
        queryClient.invalidateQueries({ queryKey: ['my-appointments'] });
        router.push(`/appointments/${appointmentId}/confirmed`);
      } else if (res.status === 'AUTO_REFUNDED') {
        setCheckoutError('Slot expired before payment captured — automatic refund initiated.');
      }
    },
    onError: (err: Error) => {
      setCheckoutError(err.message);
    },
  });

  const formatTimer = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  if (authViewState === 'loading') {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <PageSkeleton rows={2} label="Restoring your checkout session..." />
      </div>
    );
  }

  if (authViewState === 'unauthenticated') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center space-y-4">
        <Lock className="w-10 h-10 text-[#14533C] dark:text-emerald-400 mx-auto" />
        <h1 className="text-xl font-bold text-[#132238] dark:text-white">
          Sign In Required for Checkout
        </h1>
        <p className="text-xs sm:text-sm text-slate-500">
          Please sign in to complete payment and confirm your reservation.
        </p>
        <Link
          href={`/auth/login?redirect=${encodeURIComponent(`/checkout/${appointmentId}`)}`}
          className={buttonClasses({ variant: 'primary' })}
        >
          Sign In
        </Link>
      </div>
    );
  }

  if (apptQuery.isLoading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <PageSkeleton rows={3} label="Loading checkout details..." />
      </div>
    );
  }

  if (apptQuery.isError || !apptQuery.data) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-4">
        <ErrorRetryCard
          message={(apptQuery.error as Error)?.message || 'Unable to load appointment for checkout'}
          onRetry={() => apptQuery.refetch()}
        />
        <div className="text-center">
          <Link href="/doctors" className="no-touch-target text-xs font-semibold text-[#14533C] dark:text-emerald-400 underline">
            Return to Doctors
          </Link>
        </div>
      </div>
    );
  }

  const appt = apptQuery.data;
  const amountPaise = paymentOrder?.amountPaise ?? appt.consultationFeePaise;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 md:pb-8 space-y-8">
      <Link
        href="/doctors"
        className="no-touch-target inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#14533C] dark:hover:text-emerald-400 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" /> Back to Doctors
      </Link>

      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#132238] dark:text-white">
            {t.checkout.title}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Booking Ref: <span className="font-mono font-semibold">{appt.bookingRef || appt.id}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-bold">
          <Clock className="w-4 h-4 text-amber-600" />
          <span>Payment Window Remaining:</span>
          <span
            aria-live="polite"
            className="font-mono text-sm font-extrabold text-amber-700 dark:text-amber-300 tabular-nums"
          >
            {formatTimer(secondsLeft)}
          </span>
        </div>
      </div>

      {checkoutError && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-medium flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{checkoutError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        <div className="md:col-span-2 space-y-6">
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-6">
            <h2 className="text-base font-bold text-[#132238] dark:text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#14533C] dark:text-emerald-400" /> Payment Order Details
            </h2>

            {paymentOrder ? (
              <div className="p-4 rounded-2xl border border-[#14533C] bg-emerald-50/50 dark:bg-emerald-950/40 space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-[#132238] dark:text-white">
                    Provider: {paymentOrder.provider}
                  </span>
                  <span className="font-mono text-[11px] bg-emerald-100 text-[#14533C] dark:bg-emerald-900 dark:text-emerald-300 px-2 py-0.5 rounded font-bold">
                    {paymentOrder.status}
                  </span>
                </div>
                <p className="text-slate-500 font-mono">Order ID: {paymentOrder.providerOrderId}</p>
              </div>
            ) : (
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                Initializing payment order with backend...
              </div>
            )}

            {/* Payment Actions: Real Gateway or Dev Simulator */}
            {paymentConfigQuery.isLoading ? (
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
                Loading payment gateway configuration...
              </div>
            ) : canShowSimulator ? (
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <Button
                  variant="primary"
                  size="lg"
                  loading={simulateWebhookMutation.isPending}
                  disabled={!paymentOrder || isConfirmingPayment || secondsLeft === 0}
                  onClick={() => simulateWebhookMutation.mutate('payment.captured')}
                  className="w-full"
                >
                  {!simulateWebhookMutation.isPending && <Lock className="w-4 h-4" />}
                  <span>
                    {simulateWebhookMutation.isPending
                      ? 'Verifying Signed Webhook & Balancing Ledger...'
                      : `Simulate Payment (${formatPaise(amountPaise)}) via Signed Webhook`}
                  </span>
                </Button>

                <Button
                  variant="secondary"
                  disabled={!paymentOrder || simulateWebhookMutation.isPending || isConfirmingPayment}
                  onClick={() => simulateWebhookMutation.mutate('payment.failed')}
                  className="w-full"
                >
                  Simulate Payment Failure (Signed Failure Webhook)
                </Button>
              </div>
            ) : canPayWithRazorpay ? (
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <Button
                  variant="primary"
                  size="lg"
                  loading={isOpeningRazorpay || isConfirmingPayment}
                  disabled={!paymentOrder || secondsLeft === 0}
                  onClick={handlePayWithRazorpay}
                  className="w-full"
                >
                  {!isOpeningRazorpay && !isConfirmingPayment && <Lock className="w-4 h-4" />}
                  <span>
                    {isConfirmingPayment
                      ? 'Confirming Payment & Slot...'
                      : isOpeningRazorpay
                        ? 'Opening Razorpay Secure Checkout...'
                        : `Pay ${formatPaise(amountPaise)} with Razorpay`}
                  </span>
                </Button>
              </div>
            ) : (
              <div
                role="alert"
                className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs font-medium text-rose-600 dark:text-rose-400"
              >
                Online payment checkout is not currently configured for this environment. Please contact clinic support.
              </div>
            )}

            <div className="flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-[#198754] shrink-0" />
              <span>{t.checkout.guarantee}</span>
            </div>
          </div>
        </div>

        {/* Order Summary */}
        <div className="space-y-6">
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-4">
            <h2 className="text-base font-bold text-[#132238] dark:text-white">{t.checkout.orderSummary}</h2>

            <div className="space-y-2 pb-4 border-b border-slate-100 dark:border-slate-800 text-xs">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Doctor:</span>
                <span className="font-semibold text-[#132238] dark:text-white">{appt.doctorName}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Specialty:</span>
                <span className="font-semibold text-[#132238] dark:text-white">{appt.specialty}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Slot (IST):</span>
                <span className="font-semibold text-[#132238] dark:text-white">
                  <ClientTime datetime={appt.slotTime} />
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Mode:</span>
                <span className="font-semibold text-[#14533C] dark:text-emerald-400">{appt.consultationMode}</span>
              </div>
            </div>

            <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex justify-between">
                <span>{t.checkout.consultationFee}</span>
                <span className="font-medium text-[#132238] dark:text-white">{formatPaise(amountPaise)}</span>
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-between items-baseline font-bold text-base text-[#132238] dark:text-white">
                <span>{t.checkout.totalPayable}</span>
                <span className="text-xl text-[#14533C] dark:text-emerald-400 font-extrabold tabular-nums">
                  {formatPaise(amountPaise)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Checkout CTA */}
      {appt.status !== 'CONFIRMED' && (
        <div className="md:hidden fixed bottom-0 left-0 right-0 p-4 bg-white/95 dark:bg-slate-900/95 border-t border-[#e3ece7] dark:border-slate-800 shadow-xl backdrop-blur-md z-40 flex items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">{t.checkout.totalPayable}</span>
            <span className="text-lg font-extrabold text-[#14533C] dark:text-emerald-400 tabular-nums">{formatPaise(amountPaise)}</span>
          </div>
          {canShowSimulator ? (
            <Button
              variant="primary"
              loading={simulateWebhookMutation.isPending}
              disabled={!paymentOrder || isConfirmingPayment || secondsLeft === 0}
              onClick={() => simulateWebhookMutation.mutate('payment.captured')}
            >
              {!simulateWebhookMutation.isPending && <Lock className="w-3.5 h-3.5" />}
              <span>{simulateWebhookMutation.isPending ? 'Simulating...' : 'Simulate Pay'}</span>
            </Button>
          ) : canPayWithRazorpay ? (
            <Button
              variant="primary"
              loading={isOpeningRazorpay || isConfirmingPayment}
              disabled={!paymentOrder || secondsLeft === 0}
              onClick={handlePayWithRazorpay}
            >
              {!isOpeningRazorpay && !isConfirmingPayment && <Lock className="w-3.5 h-3.5" />}
              <span>{isConfirmingPayment ? 'Confirming...' : isOpeningRazorpay ? 'Opening...' : `Pay ${formatPaise(amountPaise)}`}</span>
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
