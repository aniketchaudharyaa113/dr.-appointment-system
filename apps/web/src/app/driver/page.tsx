'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ambulance,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  Phone,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import { fetchApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { resolveAuthViewState } from '@/lib/auth-gate';
import {
  DEFAULT_KOLKATA_PRESET,
  KOLKATA_PRESETS,
} from '@/lib/emergency-location';
import { RoleGuard } from '@/components/role-guard';
import { useToast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import {
  EmptyStateCard,
  ErrorRetryCard,
  PageSkeleton,
} from '@/components/ui/state-panels';
import { ClientTime } from '@/components/client-time';

interface DriverOfferTrip {
  id: string;
  status: 'OFFERED' | 'ACCEPTED' | 'EN_ROUTE' | 'ARRIVED' | 'COMPLETED' | string;
  pickupLat: number | string;
  pickupLng: number | string;
  pickupAddress: string;
  etaSeconds: number | null;
  offerExpiresAt?: string | null;
  createdAt: string;
  patient?: {
    id: string;
    name: string;
    phone?: string | null;
  } | null;
}

export default function DriverDispatchPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user, isLoading: isAuthLoading } = useAuth();
  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
  });
  const isDriver = authViewState === 'authenticated' && user?.role === 'DRIVER';

  const [isOnline, setIsOnline] = useState(true);
  const [latitude, setLatitude] = useState<number>(DEFAULT_KOLKATA_PRESET.lat);
  const [longitude, setLongitude] = useState<number>(DEFAULT_KOLKATA_PRESET.lng);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<string | null>(null);

  const offersQuery = useQuery<DriverOfferTrip[]>({
    queryKey: ['driver-offers'],
    queryFn: () => fetchApi<DriverOfferTrip[]>('/ambulance/driver/offers'),
    enabled: isDriver,
    refetchInterval: 5000,
  });

  const telemetryMutation = useMutation({
    mutationFn: (payload: { latitude: number; longitude: number; isOnline: boolean }) =>
      fetchApi('/ambulance/driver/telemetry', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setTelemetryError(null);
      setLastHeartbeatAt(new Date().toISOString());
    },
    onError: (err: any) => {
      const message = err?.message || 'Telemetry heartbeat failed';
      setTelemetryError(message);
    },
  });

  const acceptMutation = useMutation({
    mutationFn: (requestId: string) =>
      fetchApi(`/ambulance/requests/${requestId}/accept`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: () => {
      toast.success('Dispatch accepted. Proceed to pickup location.');
      queryClient.invalidateQueries({ queryKey: ['driver-offers'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Unable to accept offer');
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({
      requestId,
      status,
    }: {
      requestId: string;
      status: 'EN_ROUTE' | 'ARRIVED' | 'COMPLETED';
    }) =>
      fetchApi(`/ambulance/requests/${requestId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    onSuccess: (_data, vars) => {
      const label =
        vars.status === 'EN_ROUTE'
          ? 'En route to patient'
          : vars.status === 'ARRIVED'
            ? 'Arrived at pickup location'
            : 'Trip completed — ready for next dispatch';
      toast.success(label);
      queryClient.invalidateQueries({ queryKey: ['driver-offers'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Unable to update trip status');
    },
  });

  const telemetryMutateRef = useRef(telemetryMutation.mutate);
  telemetryMutateRef.current = telemetryMutation.mutate;

  // Stream telemetry while driver is on duty
  useEffect(() => {
    if (!isDriver || !isOnline) return;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

    telemetryMutateRef.current({ latitude, longitude, isOnline: true });

    const interval = setInterval(() => {
      telemetryMutateRef.current({ latitude, longitude, isOnline: true });
    }, 8000);

    return () => clearInterval(interval);
  }, [isDriver, isOnline, latitude, longitude]);

  const handleToggleDuty = () => {
    const nextOnline = !isOnline;
    setIsOnline(nextOnline);
    telemetryMutation.mutate(
      { latitude, longitude, isOnline: nextOnline },
      {
        onSuccess: () => {
          toast.info(nextOnline ? 'Driver is now ON DUTY & streaming GPS.' : 'Driver set OFF DUTY.');
        },
      },
    );
  };

  const handleUseBrowserGps = () => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setTelemetryError('Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(5));
        const nextLng = Number(pos.coords.longitude.toFixed(5));
        setLatitude(nextLat);
        setLongitude(nextLng);
        telemetryMutation.mutate({ latitude: nextLat, longitude: nextLng, isOnline });
        toast.success('GPS coordinates synchronized.');
      },
      () => {
        setTelemetryError('Unable to read browser GPS; adjust coordinates manually or use a Kolkata hub.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const renderNextAction = (trip: DriverOfferTrip) => {
    if (trip.status === 'OFFERED') {
      return (
        <Button
          type="button"
          variant="primary"
          onClick={() => acceptMutation.mutate(trip.id)}
          loading={acceptMutation.isPending && acceptMutation.variables === trip.id}
          className="w-full sm:w-auto"
        >
          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          <span>Accept Dispatch Offer</span>
        </Button>
      );
    }

    if (trip.status === 'ACCEPTED') {
      return (
        <Button
          type="button"
          variant="primary"
          onClick={() => statusMutation.mutate({ requestId: trip.id, status: 'EN_ROUTE' })}
          loading={statusMutation.isPending && statusMutation.variables?.requestId === trip.id}
          className="w-full sm:w-auto"
        >
          <Navigation className="w-4 h-4" aria-hidden="true" />
          <span>Start Trip (En Route)</span>
        </Button>
      );
    }

    if (trip.status === 'EN_ROUTE') {
      return (
        <Button
          type="button"
          variant="primary"
          onClick={() => statusMutation.mutate({ requestId: trip.id, status: 'ARRIVED' })}
          loading={statusMutation.isPending && statusMutation.variables?.requestId === trip.id}
          className="w-full sm:w-auto"
        >
          <MapPin className="w-4 h-4" aria-hidden="true" />
          <span>Mark Arrived</span>
        </Button>
      );
    }

    if (trip.status === 'ARRIVED') {
      return (
        <Button
          type="button"
          variant="primary"
          onClick={() => statusMutation.mutate({ requestId: trip.id, status: 'COMPLETED' })}
          loading={statusMutation.isPending && statusMutation.variables?.requestId === trip.id}
          className="w-full sm:w-auto"
        >
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <span>Complete Trip</span>
        </Button>
      );
    }

    return null;
  };

  if (authViewState === 'loading') {
    return (
      <RoleGuard allowedRoles={['DRIVER']}>
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <PageSkeleton rows={3} label="Loading driver dispatch console..." />
        </div>
      </RoleGuard>
    );
  }

  const offers = offersQuery.data ?? [];

  return (
    <RoleGuard allowedRoles={['DRIVER']}>
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Header & Duty Control */}
        <div className="p-6 rounded-2xl bg-[#14533C] text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/15 text-emerald-100">
              <Ambulance className="w-3.5 h-3.5" aria-hidden="true" /> EMS Driver Console
            </span>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Ambulance Dispatch &amp; Live Telemetry
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/90">
              Accept incoming emergency offers, update arrival milestones, and stream Redis GEO telemetry while on duty.
            </p>
          </div>

          <Button
            type="button"
            variant={isOnline ? 'secondary' : 'danger'}
            onClick={handleToggleDuty}
            className="shrink-0"
          >
            <Radio className="w-4 h-4" aria-hidden="true" />
            <span>{isOnline ? 'On Duty (Go Offline)' : 'Off Duty (Go Online)'}</span>
          </Button>
        </div>

        {/* Duty Telemetry Card */}
        <section
          aria-labelledby="driver-telemetry-heading"
          className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="driver-telemetry-heading" className="text-base font-bold text-[#132238] dark:text-white flex items-center gap-2">
                <Navigation className="w-4 h-4 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
                Live Unit Location &amp; Heartbeat
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Status:{' '}
                <strong className={isOnline ? 'text-[#198754] dark:text-emerald-400' : 'text-slate-500'}>
                  {isOnline ? 'Streaming every 8s' : 'Paused (Off Duty)'}
                </strong>
                {lastHeartbeatAt && (
                  <>
                    {' '}• Last ping: <ClientTime datetime={lastHeartbeatAt} mode="time" />
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={handleUseBrowserGps}>
                <MapPin className="w-4 h-4" aria-hidden="true" /> Sync Browser GPS
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => telemetryMutation.mutate({ latitude, longitude, isOnline })}
                loading={telemetryMutation.isPending}
              >
                Send Telemetry Ping
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label htmlFor="driver-lat" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Latitude
              </label>
              <input
                id="driver-lat"
                type="number"
                step="0.0001"
                value={latitude}
                onChange={(e) => setLatitude(Number(e.target.value))}
                aria-describedby={telemetryError ? 'driver-telemetry-error' : undefined}
                className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[#132238] dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="driver-lng" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Longitude
              </label>
              <input
                id="driver-lng"
                type="number"
                step="0.0001"
                value={longitude}
                onChange={(e) => setLongitude(Number(e.target.value))}
                aria-describedby={telemetryError ? 'driver-telemetry-error' : undefined}
                className="w-full p-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[#132238] dark:text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-600 dark:text-slate-400 font-medium">Kolkata hubs:</span>
            {KOLKATA_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setLatitude(preset.lat);
                  setLongitude(preset.lng);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {telemetryError && (
            <p id="driver-telemetry-error" role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
              {telemetryError}
            </p>
          )}
        </section>

        {/* Active Offers & Trips Queue */}
        <section aria-labelledby="driver-offers-heading" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 id="driver-offers-heading" className="text-base font-bold text-[#132238] dark:text-white">
              Assigned Offers &amp; Active Dispatches ({offers.length})
            </h2>
            <span className="text-xs text-slate-600 dark:text-slate-400">Auto-refreshes every 5s</span>
          </div>

          {offersQuery.error ? (
            <ErrorRetryCard
              message="Unable to load ambulance offers for your driver account."
              onRetry={() => offersQuery.refetch()}
            />
          ) : offersQuery.isLoading ? (
            <PageSkeleton rows={2} label="Loading driver dispatch queue..." />
          ) : offers.length === 0 ? (
            <EmptyStateCard
              icon={<Ambulance className="w-8 h-8 text-[#14533C] dark:text-emerald-400" />}
              title="No active offers or assigned dispatches"
              description={
                isOnline
                  ? 'You are on duty. Incoming emergency dispatch requests in your radius will appear here automatically.'
                  : 'Switch to On Duty above to receive nearby emergency dispatch requests.'
              }
            />
          ) : (
            <div className="space-y-3">
              {offers.map((trip) => (
                <div
                  key={trip.id}
                  className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill status={trip.status} />
                      <span className="font-mono text-xs text-slate-500">#{trip.id.slice(0, 8)}</span>
                      <span className="text-xs text-slate-500 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        <ClientTime datetime={trip.createdAt} mode="time" />
                      </span>
                    </div>

                    <h3 className="font-bold text-base text-[#132238] dark:text-white break-words">
                      {trip.pickupAddress}
                    </h3>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                      <span>
                        Patient: <strong className="text-[#132238] dark:text-slate-200">{trip.patient?.name || 'Patient'}</strong>
                      </span>
                      {trip.patient?.phone && (
                        <a
                          href={`tel:${trip.patient.phone}`}
                          className="inline-flex items-center gap-1 font-mono text-[#14533C] dark:text-emerald-400 underline"
                        >
                          <Phone className="w-3 h-3" aria-hidden="true" />
                          {trip.patient.phone}
                        </a>
                      )}
                      <span className="font-mono">
                        ({Number(trip.pickupLat).toFixed(4)}, {Number(trip.pickupLng).toFixed(4)})
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0">{renderNextAction(trip)}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </RoleGuard>
  );
}
