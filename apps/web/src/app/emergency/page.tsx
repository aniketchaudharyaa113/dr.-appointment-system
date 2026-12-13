'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io, Socket } from 'socket.io-client';
import {
  PhoneCall,
  AlertTriangle,
  Ambulance,
  MapPin,
  Clock,
  ShieldAlert,
  Navigation,
  XCircle,
} from 'lucide-react';
import { fetchApi, getAuthToken } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { useI18n } from '@/lib/i18n';
import { resolveAuthViewState } from '@/lib/auth-gate';
import { registerSocket } from '@/lib/socket-registry';
import { EmergencyMap } from '@/components/emergency-map';
import { Button, buttonClasses } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { ModalDialog } from '@/components/ui/dialog';
import { ErrorRetryCard, PageSkeleton } from '@/components/ui/state-panels';
import { useToast } from '@/components/toast';
import {
  DEFAULT_KOLKATA_PRESET,
  KOLKATA_MAX_SERVICE_RADIUS_KM,
  KOLKATA_PRESETS,
  checkKolkataServiceArea,
} from '@/lib/emergency-location';

interface EmergencyInfo {
  emergencyHotlines: { name: string; number: string; description: string }[];
  hospitals: {
    id: string;
    name: string;
    address: string;
    phone: string;
    emergencyPhone: string;
    latitude: number;
    longitude: number;
    distanceKm?: number;
    hasTraumaCenter: boolean;
  }[];
}

interface OnlineUnit {
  driverId: string;
  vehicleNumber?: string;
  driverName?: string;
  latitude: number | null;
  longitude: number | null;
  distanceKm: number | null;
}

interface AmbulanceTrip {
  id: string;
  status: string;
  pickupLat: number | string;
  pickupLng: number | string;
  pickupAddress: string;
  etaSeconds: number | null;
  driver?: {
    id: string;
    vehicleNumber: string;
    lastLat?: number | string | null;
    lastLng?: number | string | null;
    user?: { name: string; phone?: string };
  } | null;
}

export default function EmergencyPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();
  const { user, isLoading: isAuthLoading } = useAuth();
  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
  });
  const [pickupLat, setPickupLat] = useState(DEFAULT_KOLKATA_PRESET.lat);
  const [pickupLng, setPickupLng] = useState(DEFAULT_KOLKATA_PRESET.lng);
  const [pickupAddress, setPickupAddress] = useState(
    DEFAULT_KOLKATA_PRESET.address,
  );
  const [detectedGps, setDetectedGps] = useState<{
    lat: number;
    lng: number;
    withinServiceArea: boolean;
    distanceKm: number;
  } | null>(null);
  const [activeTrip, setActiveTrip] = useState<AmbulanceTrip | null>(null);
  const [liveCoords, setLiveCoords] = useState<{
    lat: number;
    lng: number;
    distanceKm?: number;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'locating' | 'ready' | 'denied' | 'timeout'>('locating');
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  const hasSession = authViewState === 'authenticated';
  const currentServiceAreaCheck = checkKolkataServiceArea(pickupLat, pickupLng);

  const restoreDefaultPreset = () => {
    setPickupAddress(DEFAULT_KOLKATA_PRESET.address);
    setPickupLat(DEFAULT_KOLKATA_PRESET.lat);
    setPickupLng(DEFAULT_KOLKATA_PRESET.lng);
    setActionError(null);
  };

  useEffect(() => {
    if (typeof window !== 'undefined' && navigator.geolocation) {
      const timer = setTimeout(() => {
        setGpsStatus((current) => (current === 'locating' ? 'timeout' : current));
      }, 10000);

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          if (Number.isFinite(pos.coords.latitude) && Number.isFinite(pos.coords.longitude)) {
            const lat = Number(pos.coords.latitude.toFixed(5));
            const lng = Number(pos.coords.longitude.toFixed(5));
            const serviceCheck = checkKolkataServiceArea(lat, lng);
            // Keep the working Kolkata preset until the user explicitly confirms GPS
            setDetectedGps({
              lat,
              lng,
              withinServiceArea: serviceCheck.withinServiceArea,
              distanceKm: serviceCheck.distanceKm,
            });
            setGpsStatus('ready');
          }
        },
        (err) => {
          clearTimeout(timer);
          if (err.code === 1) {
            setGpsStatus('denied');
          } else {
            setGpsStatus('timeout');
          }
        },
        { timeout: 10000, enableHighAccuracy: true },
      );

      return () => clearTimeout(timer);
    } else {
      setGpsStatus('denied');
    }
  }, []);

  const emergencyInfoQuery = useQuery<EmergencyInfo>({
    queryKey: ['emergency-info', pickupLat, pickupLng],
    queryFn: () =>
      fetchApi<EmergencyInfo>(
        `/ambulance/emergency?lat=${pickupLat}&lng=${pickupLng}`,
      ),
  });

  const paymentConfigQuery = useQuery<{
    provider: string;
    simulatorEnabled: boolean;
  }>({
    queryKey: ['payment-config'],
    queryFn: () => fetchApi('/payments/config'),
    staleTime: 60_000,
  });
  const canShowSimulator = paymentConfigQuery.data?.simulatorEnabled === true;

  const onlineDriversQuery = useQuery<OnlineUnit[]>({
    queryKey: ['online-ambulance-drivers', pickupLat, pickupLng],
    enabled: hasSession,
    queryFn: () =>
      fetchApi<OnlineUnit[]>(
        `/ambulance/drivers/online?lat=${pickupLat}&lng=${pickupLng}`,
      ),
    refetchInterval: 5000,
  });

  const activeTripQuery = useQuery<AmbulanceTrip | null>({
    queryKey: ['active-ambulance-request'],
    enabled: hasSession,
    queryFn: () => fetchApi<AmbulanceTrip | null>('/ambulance/requests/active'),
  });

  useEffect(() => {
    if (activeTripQuery.data) {
      setActiveTrip(activeTripQuery.data);
      if (
        activeTripQuery.data.driver?.lastLat &&
        activeTripQuery.data.driver?.lastLng
      ) {
        setLiveCoords({
          lat: Number(activeTripQuery.data.driver.lastLat),
          lng: Number(activeTripQuery.data.driver.lastLng),
        });
      }
    }
  }, [activeTripQuery.data]);

  // Real Socket.IO /ambulance subscription
  useEffect(() => {
    const token = getAuthToken();
    if (!token || !activeTrip?.id) return;

    const socketOrigin =
      process.env.NEXT_PUBLIC_SOCKET_URL ||
      (typeof window !== 'undefined' ? window.location.origin : '');
    const socket: Socket = io(`${socketOrigin}/ambulance`, {
      auth: (cb) => {
        cb({ token: getAuthToken() || '' });
      },
      transports: ['websocket', 'polling'],
    });
    const unregisterSocket = registerSocket(socket);

    socket.on('connect', () => {
      socket.emit('join_tracking', { requestId: activeTrip.id });
    });

    socket.on('ambulance_status', (payload: any) => {
      if (payload.requestId !== activeTrip.id) return;
      setActiveTrip((prev) =>
        prev
          ? {
              ...prev,
              status: payload.status ?? prev.status,
              etaSeconds:
                payload.etaSeconds !== undefined
                  ? payload.etaSeconds
                  : prev.etaSeconds,
              driver: payload.driver !== undefined ? payload.driver : prev.driver,
            }
          : prev,
      );
      if (payload.driver?.lastLat && payload.driver?.lastLng) {
        setLiveCoords({
          lat: Number(payload.driver.lastLat),
          lng: Number(payload.driver.lastLng),
        });
      }
    });

    socket.on('ambulance_location', (payload: any) => {
      if (payload.requestId !== activeTrip.id) return;
      setLiveCoords({
        lat: Number(payload.latitude),
        lng: Number(payload.longitude),
        distanceKm: payload.distanceKm,
      });
      if (payload.etaSeconds !== undefined) {
        setActiveTrip((prev) =>
          prev ? { ...prev, etaSeconds: payload.etaSeconds } : prev,
        );
      }
    });

    return () => {
      unregisterSocket();
      socket.disconnect();
    };
  }, [activeTrip?.id]);

  const dispatchMutation = useMutation({
    mutationFn: () =>
      fetchApi<{ request: AmbulanceTrip; matchedDriver: any }>(
        '/ambulance/requests',
        {
          method: 'POST',
          body: JSON.stringify({
            pickupLat,
            pickupLng,
            pickupAddress,
          }),
        },
      ),
    onSuccess: (res) => {
      setActionError(null);
      setActiveTrip(res.request);
      if (res.request.driver?.lastLat && res.request.driver?.lastLng) {
        setLiveCoords({
          lat: Number(res.request.driver.lastLat),
          lng: Number(res.request.driver.lastLng),
        });
      }
      queryClient.invalidateQueries({ queryKey: ['active-ambulance-request'] });
    },
    onError: (err: Error) => {
      setActionError(err.message);
    },
  });

  const simulateTripMutation = useMutation({
    mutationFn: (requestId: string) =>
      fetchApi<{ started: boolean }>(
        `/ambulance/dev/requests/${requestId}/simulate-trip`,
        { method: 'POST', body: JSON.stringify({}) },
      ),
    onError: (err: Error) => {
      setActionError(err.message);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (requestId: string) =>
      fetchApi<AmbulanceTrip>(`/ambulance/requests/${requestId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (updated) => {
      setActiveTrip(updated);
      setLiveCoords(null);
      setCancelConfirmOpen(false);
      toast.info('Emergency dispatch request cancelled.');
      queryClient.invalidateQueries({ queryKey: ['active-ambulance-request'] });
    },
    onError: (err: Error) => {
      setActionError(err.message);
      toast.error(err.message || 'Failed to cancel ambulance request');
    },
  });

  const hotlines = emergencyInfoQuery.data?.emergencyHotlines ?? [];
  const hospitals = emergencyInfoQuery.data?.hospitals ?? [];
  const onlineUnits = onlineDriversQuery.data ?? [];

  const isTerminal =
    activeTrip &&
    ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(activeTrip.status);

  const getStatusHelperText = (status: string) => {
    switch (status) {
      case 'REQUESTED':
        return t.emergency.statusRequested;
      case 'OFFERED':
        return t.emergency.statusOffered;
      case 'ACCEPTED':
        return t.emergency.statusAccepted;
      case 'EN_ROUTE':
        return t.emergency.statusEnRoute;
      case 'ARRIVED':
        return t.emergency.statusArrived;
      default:
        return status;
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f9f7] dark:bg-slate-950 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Emergency Banner — 112 / 108 first */}
        <div className="bg-rose-700 text-white rounded-2xl p-6 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="p-3 bg-white/20 rounded-xl shrink-0">
              <ShieldAlert className="w-8 h-8 text-white" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <span className="inline-block text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/15 text-rose-50">
                {t.emergency.badge}
              </span>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                {t.emergency.title}
              </h1>
              <p className="text-rose-100 text-xs sm:text-sm max-w-xl">
                {t.emergency.subtitle}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 w-full md:w-auto">
            <a
              href="tel:112"
              className="min-h-[44px] flex-1 md:flex-initial justify-center px-5 py-2.5 bg-white text-rose-700 font-bold rounded-xl shadow flex items-center gap-2 hover:bg-rose-50 transition-colors text-xs sm:text-sm whitespace-nowrap"
            >
              <PhoneCall className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.emergency.call112}</span>
            </a>
            <a
              href="tel:108"
              className="min-h-[44px] flex-1 md:flex-initial justify-center px-5 py-2.5 bg-rose-900 text-white font-bold rounded-xl shadow flex items-center gap-2 hover:bg-rose-950 transition-colors text-xs sm:text-sm whitespace-nowrap"
            >
              <PhoneCall className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.emergency.call108}</span>
            </a>
          </div>
        </div>

        {/* Live Leaflet Map + Dispatch Card */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <div className="lg:col-span-3 bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Navigation className="w-5 h-5 text-red-600" /> Live Dispatch
                Map (Kolkata)
              </h2>
              <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 font-semibold">
                {onlineUnits.length} Online Unit{onlineUnits.length === 1 ? '' : 's'}
              </span>
            </div>
            <EmergencyMap
              pickup={{
                lat: pickupLat,
                lng: pickupLng,
                label: pickupAddress,
              }}
              ambulance={
                liveCoords && activeTrip && !isTerminal
                  ? {
                      lat: liveCoords.lat,
                      lng: liveCoords.lng,
                      vehicleNumber: activeTrip.driver?.vehicleNumber,
                    }
                  : null
              }
              hospitals={hospitals}
              onlineUnits={onlineUnits}
            />
          </div>

          <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between space-y-4">
            {hasSession && activeTripQuery.isLoading ? (
              <div className="py-12 text-center text-xs text-slate-500 animate-pulse">
                Checking active ambulance dispatch...
              </div>
            ) : !activeTrip || isTerminal ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center">
                    <Ambulance className="w-6 h-6 text-red-600 dark:text-red-400" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-[#132238] dark:text-white">
                      Dispatch Nearest Ambulance
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {gpsStatus === 'locating'
                        ? t.emergency.locating
                        : 'Atomic single-winner claim & 20s cascade reassignment.'}
                    </p>
                  </div>
                </div>

                {activeTrip && isTerminal && (
                  <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300">
                    Previous request ended with status:{' '}
                    <strong>{activeTrip.status}</strong>
                  </div>
                )}

                {(gpsStatus === 'denied' || gpsStatus === 'timeout') && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>GPS Permission Unavailable — Manual Address Enabled</span>
                    </div>
                    <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                      Enter your address or tap a landmark below. For life-threatening emergencies, dial 112 / 108 immediately.
                    </p>
                  </div>
                )}

                {detectedGps && (
                  <div
                    className={`p-3 rounded-xl border text-xs space-y-2 ${
                      detectedGps.withinServiceArea
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                        : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      {detectedGps.withinServiceArea ? (
                        <span>
                          GPS location detected ({detectedGps.lat.toFixed(4)}, {detectedGps.lng.toFixed(4)}) within Kolkata service area.
                        </span>
                      ) : (
                        <span>
                          Detected GPS ({detectedGps.lat.toFixed(4)}, {detectedGps.lng.toFixed(4)}) is ~{Math.round(detectedGps.distanceKm)} km away — outside the {KOLKATA_MAX_SERVICE_RADIUS_KM} km Kolkata dispatch zone. Keeping your working preset.
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {detectedGps.withinServiceArea && (
                        <button
                          type="button"
                          onClick={() => {
                            setPickupLat(detectedGps.lat);
                            setPickupLng(detectedGps.lng);
                            setPickupAddress(`GPS (${detectedGps.lat.toFixed(4)}, ${detectedGps.lng.toFixed(4)})`);
                            setActionError(null);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold"
                        >
                          Use My Current GPS
                        </button>
                      )}
                      {!detectedGps.withinServiceArea && !currentServiceAreaCheck.withinServiceArea && (
                        <button
                          type="button"
                          onClick={restoreDefaultPreset}
                          className="px-2.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold"
                        >
                          Restore Kolkata Preset
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!currentServiceAreaCheck.withinServiceArea && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                    <p className="font-semibold">
                      Selected coordinates ({pickupLat.toFixed(4)}, {pickupLng.toFixed(4)}) are ~{Math.round(currentServiceAreaCheck.distanceKm)} km from Kolkata and outside the {KOLKATA_MAX_SERVICE_RADIUS_KM} km ambulance dispatch zone.
                    </p>
                    <button
                      type="button"
                      onClick={restoreDefaultPreset}
                      className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold"
                    >
                      Use Kolkata Preset (Park Street)
                    </button>
                  </div>
                )}

                <div className="space-y-2">
                  <label htmlFor="pickup-address" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Pickup Address
                  </label>
                  <input
                    id="pickup-address"
                    type="text"
                    value={pickupAddress}
                    onChange={(e) => setPickupAddress(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[10px] text-slate-400">Presets:</span>
                    {KOLKATA_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setPickupAddress(preset.address);
                          setPickupLat(preset.lat);
                          setPickupLng(preset.lng);
                          setActionError(null);
                        }}
                        className="text-[11px] px-2.5 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 transition"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs text-slate-500">
                  <div>
                    <label htmlFor="pickup-lat" className="block font-medium mb-1">Latitude</label>
                    <input
                      id="pickup-lat"
                      type="number"
                      step="0.0001"
                      value={pickupLat}
                      onChange={(e) => setPickupLat(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="pickup-lng" className="block font-medium mb-1">Longitude</label>
                    <input
                      id="pickup-lng"
                      type="number"
                      step="0.0001"
                      value={pickupLng}
                      onChange={(e) => setPickupLng(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                {actionError && (
                  <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/60 p-2.5 rounded-lg space-y-2">
                    <p>{actionError}</p>
                    {!currentServiceAreaCheck.withinServiceArea && (
                      <button
                        type="button"
                        onClick={restoreDefaultPreset}
                        className="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold"
                      >
                        Switch to Kolkata Preset (Park Street)
                      </button>
                    )}
                  </div>
                )}

                {authViewState === 'loading' ? (
                  <div className="w-full py-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-center text-xs font-semibold text-slate-500 animate-pulse">
                    Checking session...
                  </div>
                ) : hasSession ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="lg"
                    onClick={() => dispatchMutation.mutate()}
                    loading={dispatchMutation.isPending}
                    className="w-full"
                  >
                    {dispatchMutation.isPending
                      ? 'Searching Nearest Unit...'
                      : t.emergency.requestAmbulance}
                  </Button>
                ) : (
                  <Link
                    href="/auth/login?redirect=/emergency"
                    className={buttonClasses({ variant: 'danger', size: 'lg', className: 'w-full' })}
                  >
                    Sign In to Dispatch Ambulance
                  </Link>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <StatusPill
                    status={activeTrip.status}
                    data-testid="ambulance-status-badge"
                  />
                  <span className="text-xs font-mono text-slate-500">
                    #{activeTrip.id.slice(0, 8)}
                  </span>
                </div>

                <p className="text-xs font-medium text-[#14533C] dark:text-emerald-300">
                  {getStatusHelperText(activeTrip.status)}
                </p>

                <div>
                  <h3 className="font-bold text-[#132238] dark:text-white text-base">
                    {activeTrip.driver?.user?.name ||
                      'Searching / Awaiting Unit Assignment'}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Vehicle:{' '}
                    <span className="font-mono font-semibold text-[#132238] dark:text-slate-300">
                      {activeTrip.driver?.vehicleNumber || 'Pending offer...'}
                    </span>
                  </p>
                </div>

                <div
                  aria-live="polite"
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-sm"
                >
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-[#198754]" aria-hidden="true" /> {t.emergency.eta}
                    </span>
                    <span className="font-bold text-[#132238] dark:text-white">
                      {activeTrip.etaSeconds !== null
                        ? activeTrip.etaSeconds === 0
                          ? 'Arrived'
                          : `${Math.max(1, Math.ceil(activeTrip.etaSeconds / 60))} mins`
                        : 'Calculating...'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-rose-500" aria-hidden="true" /> Driver GPS
                    </span>
                    <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
                      {liveCoords
                        ? `${liveCoords.lat.toFixed(4)}, ${liveCoords.lng.toFixed(4)}`
                        : 'Awaiting telemetry'}
                    </span>
                  </div>
                </div>

                {actionError && (
                  <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/60 p-2.5 rounded-lg space-y-2">
                    <p>{actionError}</p>
                    {!currentServiceAreaCheck.withinServiceArea && (
                      <button
                        type="button"
                        onClick={restoreDefaultPreset}
                        className="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold"
                      >
                        Switch to Kolkata Preset (Park Street)
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  {canShowSimulator && (
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => simulateTripMutation.mutate(activeTrip.id)}
                      loading={simulateTripMutation.isPending}
                      disabled={activeTrip.status === 'ARRIVED'}
                      className="w-full"
                    >
                      {simulateTripMutation.isPending
                        ? 'Starting Live Driver Simulator...'
                        : 'Simulate Live Driver Telemetry (Dev)'}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setCancelConfirmOpen(true)}
                    disabled={cancelMutation.isPending}
                    className="w-full"
                  >
                    <XCircle className="w-4 h-4" aria-hidden="true" /> {t.emergency.cancel}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Emergency Hotlines */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {hotlines.map((h) => (
            <div
              key={h.number}
              className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between shadow-sm"
            >
              <div>
                <p className="text-xs font-semibold text-rose-700 dark:text-rose-400 uppercase tracking-wider">
                  {h.name}
                </p>
                <p className="text-2xl font-bold text-[#132238] dark:text-white">
                  {h.number}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">{h.description}</p>
              </div>
              <a
                href={`tel:${h.number}`}
                aria-label={`Call ${h.name} at ${h.number}`}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center p-3 bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-400 rounded-xl hover:bg-rose-100 transition-colors"
              >
                <PhoneCall aria-hidden="true" className="w-5 h-5" />
              </a>
            </div>
          ))}
        </div>

        {/* Nearest Hospitals */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-bold text-[#132238] dark:text-white flex items-center gap-2">
              <MapPin className="w-5 h-5 text-rose-600" aria-hidden="true" /> {t.emergency.nearbyHospitals}
            </h2>
            <span className="text-xs text-slate-600 dark:text-slate-400">
              {emergencyInfoQuery.isLoading ? 'Loading...' : 'Sorted by proximity'}
            </span>
          </div>
          {emergencyInfoQuery.error ? (
            <div className="p-5">
              <ErrorRetryCard
                message="Unable to load nearby hospitals and emergency trauma centers."
                onRetry={() => emergencyInfoQuery.refetch()}
              />
            </div>
          ) : emergencyInfoQuery.isLoading ? (
            <div className="p-5">
              <PageSkeleton rows={2} label="Loading nearby hospitals..." />
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {hospitals.map((hosp) => (
                <div
                  key={hosp.id}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-[#132238] dark:text-white">
                        {hosp.name}
                      </h3>
                      {hosp.hasTraumaCenter && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded uppercase">
                          Trauma Unit
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {hosp.address}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {hosp.distanceKm !== undefined ? `${hosp.distanceKm} km away • ` : ''}
                      Direct: {hosp.phone}
                    </p>
                  </div>
                  <a
                    href={`tel:${hosp.emergencyPhone}`}
                    className={buttonClasses({ variant: 'primary', size: 'md', className: 'self-start sm:self-center' })}
                  >
                    <PhoneCall className="w-4 h-4" aria-hidden="true" /> Call ({hosp.emergencyPhone})
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl flex gap-3 text-sm text-amber-900 dark:text-amber-300">
          <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
          <p>
            <strong>Medical Disclaimer:</strong> In life-threatening
            emergencies, call local emergency services (112 / 108) directly.
          </p>
        </div>

        <ModalDialog
          open={cancelConfirmOpen}
          onClose={() => !cancelMutation.isPending && setCancelConfirmOpen(false)}
          titleId="cancel-ambulance-title"
          title="Cancel Emergency Ambulance Request?"
        >
          <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300">
            <p>
              Are you sure you want to cancel ambulance dispatch request{' '}
              <span className="font-mono font-semibold text-[#132238] dark:text-white">
                #{activeTrip?.id.slice(0, 8)}
              </span>
              ? The assigned unit will be released for other patients.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={cancelMutation.isPending}
                onClick={() => setCancelConfirmOpen(false)}
              >
                Keep Active Dispatch
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={cancelMutation.isPending}
                onClick={() => activeTrip && cancelMutation.mutate(activeTrip.id)}
              >
                Confirm Cancellation
              </Button>
            </div>
          </div>
        </ModalDialog>
      </div>
    </div>
  );
}
