'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, FlaskConical, HeartPulse, Thermometer, Droplets, Plus } from 'lucide-react';
import { fetchApi, formatIstTime } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { ErrorRetryCard, PageSkeleton } from '@/components/ui/state-panels';

interface VitalRecord {
  id: string;
  systolicBp?: number | null;
  diastolicBp?: number | null;
  heartRate?: number | null;
  spO2?: string | number | null;
  temperatureF?: string | number | null;
  bloodGlucose?: string | number | null;
  recordedAt: string;
}

interface LabOrderRecord {
  id: string;
  testName: string;
  testCode: string;
  urgency: 'ROUTINE' | 'URGENT' | 'STAT';
  instructions?: string | null;
  status: string;
  createdAt: string;
}

export function VitalsLabsPanel({
  appointmentId,
  isDoctor,
}: {
  appointmentId: string;
  isDoctor: boolean;
}) {
  const queryClient = useQueryClient();

  const [systolicBp, setSystolicBp] = useState('120');
  const [diastolicBp, setDiastolicBp] = useState('80');
  const [heartRate, setHeartRate] = useState('74');
  const [spO2, setSpO2] = useState('98.5');
  const [temperatureF, setTemperatureF] = useState('98.6');
  const [bloodGlucose, setBloodGlucose] = useState('104');

  const [testName, setTestName] = useState('Complete Blood Count (CBC)');
  const [testCode, setTestCode] = useState('CBC-001');
  const [urgency, setUrgency] = useState<'ROUTINE' | 'URGENT' | 'STAT'>('ROUTINE');
  const [instructions, setInstructions] = useState('Morning sample preferred');

  const [vitalsError, setVitalsError] = useState<string | null>(null);
  const [labError, setLabError] = useState<string | null>(null);
  const [resultDrafts, setResultDrafts] = useState<Record<string, string>>({});

  const vitalsQuery = useQuery({
    queryKey: ['consultation-vitals', appointmentId],
    queryFn: () => fetchApi<VitalRecord[]>(`/consultations/${appointmentId}/vitals`),
  });

  const labsQuery = useQuery({
    queryKey: ['consultation-labs', appointmentId],
    queryFn: () => fetchApi<LabOrderRecord[]>(`/consultations/${appointmentId}/lab-orders`),
  });

  const recordVitalsMutation = useMutation({
    mutationFn: () => {
      const payload = {
        systolicBp: Number(systolicBp) || undefined,
        diastolicBp: Number(diastolicBp) || undefined,
        heartRate: Number(heartRate) || undefined,
        spO2: Number(spO2) || undefined,
        temperatureF: Number(temperatureF) || undefined,
        bloodGlucose: Number(bloodGlucose) || undefined,
      };
      if (Object.values(payload).every((v) => v === undefined)) {
        throw new Error('Please enter at least one clinical vital sign reading');
      }
      return fetchApi<VitalRecord>(`/consultations/${appointmentId}/vitals`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setVitalsError(null);
      queryClient.invalidateQueries({ queryKey: ['consultation-vitals', appointmentId] });
    },
    onError: (err: Error) => {
      setVitalsError(err.message);
    },
  });

  const createLabMutation = useMutation({
    mutationFn: () =>
      fetchApi<LabOrderRecord>(`/consultations/${appointmentId}/lab-orders`, {
        method: 'POST',
        body: JSON.stringify({
          testName,
          testCode,
          urgency,
          instructions: instructions.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      setLabError(null);
      queryClient.invalidateQueries({ queryKey: ['consultation-labs', appointmentId] });
    },
    onError: (err: Error) => {
      setLabError(err.message);
    },
  });

  const updateLabMutation = useMutation({
    mutationFn: ({
      orderId,
      status,
      results,
    }: {
      orderId: string;
      status: 'SAMPLE_COLLECTED' | 'PROCESSING' | 'COMPLETED' | 'CANCELLED';
      results?: string;
    }) =>
      fetchApi<LabOrderRecord>(`/lab-orders/${orderId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          ...(results ? { results, resultNotes: results } : {}),
        }),
      }),
    onSuccess: () => {
      setLabError(null);
      queryClient.invalidateQueries({ queryKey: ['consultation-labs', appointmentId] });
    },
    onError: (err: Error) => {
      setLabError(err.message);
    },
  });

  const latest = vitalsQuery.data?.[0];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Vitals Telemetry Column */}
      <section className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-[#14533C] dark:text-emerald-400 flex items-center justify-center">
              <HeartPulse className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#132238] dark:text-white">
                Patient Vitals Telemetry
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">Live clinical readings synced to consultation</p>
            </div>
          </div>
          {latest && (
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950 text-[#14533C] dark:text-emerald-300">
              Latest: {formatIstTime(latest.recordedAt)}
            </span>
          )}
        </div>

        {/* Latest Vitals Bento */}
        {vitalsQuery.isLoading ? (
          <PageSkeleton rows={1} label="Loading patient vitals..." />
        ) : vitalsQuery.isError ? (
          <ErrorRetryCard
            message="Failed to load patient vitals for this consultation."
            onRetry={() => vitalsQuery.refetch()}
          />
        ) : latest ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 tabular-nums">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1">
                <Activity className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" /> Blood Pressure
              </span>
              <p className="text-lg font-bold mt-1">
                {latest.systolicBp ?? '--'}/{latest.diastolicBp ?? '--'}{' '}
                <span className="text-xs font-normal text-slate-500">mmHg</span>
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1">
                <HeartPulse className="w-3.5 h-3.5 text-[#14533C] dark:text-emerald-400" aria-hidden="true" /> Heart Rate
              </span>
              <p className="text-lg font-bold mt-1">
                {latest.heartRate ?? '--'}{' '}
                <span className="text-xs font-normal text-slate-500">bpm</span>
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <Droplets className="w-3.5 h-3.5 text-cyan-500" /> SpO₂
              </span>
              <p className="text-lg font-bold mt-1">
                {latest.spO2 ?? '--'}
                <span className="text-xs font-normal text-slate-500">%</span>
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <Thermometer className="w-3.5 h-3.5 text-amber-500" /> Temp
              </span>
              <p className="text-lg font-bold mt-1">
                {latest.temperatureF ?? '--'}{' '}
                <span className="text-xs font-normal text-slate-500">°F</span>
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60 col-span-2 sm:col-span-2">
              <span className="text-[11px] text-slate-500">Blood Glucose</span>
              <p className="text-lg font-bold mt-1">
                {latest.bloodGlucose ?? '--'}{' '}
                <span className="text-xs font-normal text-slate-500">mg/dL</span>
              </p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500 py-4 text-center rounded-2xl bg-slate-50 dark:bg-slate-800/40">
            No vitals recorded for this consultation yet.
          </p>
        )}

        {/* Record Vitals Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            recordVitalsMutation.mutate();
          }}
          className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Log New Reading
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500 block">Systolic (mmHg)</span>
              <input
                type="number"
                value={systolicBp}
                onChange={(e) => setSystolicBp(e.target.value)}
                className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">Diastolic (mmHg)</span>
              <input
                type="number"
                value={diastolicBp}
                onChange={(e) => setDiastolicBp(e.target.value)}
                className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">Heart Rate (bpm)</span>
              <input
                type="number"
                value={heartRate}
                onChange={(e) => setHeartRate(e.target.value)}
                className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">SpO₂ (%)</span>
              <input
                type="number"
                step="0.1"
                value={spO2}
                onChange={(e) => setSpO2(e.target.value)}
                className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">Temp (°F)</span>
              <input
                type="number"
                step="0.1"
                value={temperatureF}
                onChange={(e) => setTemperatureF(e.target.value)}
                className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">Glucose (mg/dL)</span>
              <input
                type="number"
                step="0.5"
                value={bloodGlucose}
                onChange={(e) => setBloodGlucose(e.target.value)}
                className="w-full p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </label>
          </div>
          <Button
            type="submit"
            variant="primary"
            loading={recordVitalsMutation.isPending}
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{recordVitalsMutation.isPending ? 'Recording...' : 'Record Vitals'}</span>
          </Button>
          {vitalsError && (
            <p role="alert" className="text-xs font-semibold text-rose-700 dark:text-rose-300">
              {vitalsError}
            </p>
          )}
        </form>
      </section>

      {/* Diagnostic Lab Orders Column */}
      <section className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg space-y-6">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-[#14533C] dark:text-emerald-400 flex items-center justify-center">
            <FlaskConical className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#132238] dark:text-white">
              Diagnostic Lab Orders
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">Pathology &amp; diagnostic tests prescribed</p>
          </div>
        </div>

        <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
          {labsQuery.isLoading ? (
            <PageSkeleton rows={2} label="Loading diagnostic lab orders..." />
          ) : labsQuery.isError ? (
            <ErrorRetryCard
              message="Failed to load diagnostic lab orders."
              onRetry={() => labsQuery.refetch()}
            />
          ) : labsQuery.data && labsQuery.data.length > 0 ? (
            labsQuery.data.map((order) => (
              <div
                key={order.id}
                className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#132238] dark:text-white">
                        {order.testName}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                        {order.testCode}
                      </span>
                    </div>
                    {order.instructions && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{order.instructions}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0 space-y-1 flex flex-col items-end">
                    <span
                      className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        order.urgency === 'STAT'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                          : order.urgency === 'URGENT'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                          : 'bg-emerald-100 text-[#14533C] dark:bg-emerald-950 dark:text-emerald-300'
                      }`}
                    >
                      {order.urgency}
                    </span>
                    <StatusPill status={order.status} />
                  </div>
                </div>

                {isDoctor && order.status !== 'COMPLETED' && order.status !== 'CANCELLED' && (
                  <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/60 space-y-2 text-xs">
                    {order.status === 'ORDERED' && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          loading={updateLabMutation.isPending}
                          onClick={() =>
                            updateLabMutation.mutate({ orderId: order.id, status: 'SAMPLE_COLLECTED' })
                          }
                        >
                          Mark Sample Collected
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          loading={updateLabMutation.isPending}
                          onClick={() =>
                            updateLabMutation.mutate({ orderId: order.id, status: 'CANCELLED' })
                          }
                        >
                          Cancel Order
                        </Button>
                      </div>
                    )}
                    {order.status === 'SAMPLE_COLLECTED' && (
                      <Button
                        type="button"
                        variant="secondary"
                        loading={updateLabMutation.isPending}
                        onClick={() =>
                          updateLabMutation.mutate({ orderId: order.id, status: 'PROCESSING' })
                        }
                      >
                        Start Lab Processing
                      </Button>
                    )}
                    {order.status === 'PROCESSING' && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <label htmlFor={`lab-res-${order.id}`} className="visually-hidden">
                          Result notes for {order.testName}
                        </label>
                        <input
                          id={`lab-res-${order.id}`}
                          type="text"
                          value={resultDrafts[order.id] || ''}
                          onChange={(e) =>
                            setResultDrafts((prev) => ({ ...prev, [order.id]: e.target.value }))
                          }
                          placeholder="Summary findings (e.g. Hemoglobin 13.8 g/dL, normal)"
                          className="flex-1 min-h-[44px] p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                        <Button
                          type="button"
                          variant="primary"
                          loading={updateLabMutation.isPending}
                          onClick={() =>
                            updateLabMutation.mutate({
                              orderId: order.id,
                              status: 'COMPLETED',
                              results: resultDrafts[order.id]?.trim() || 'Within normal reference range',
                            })
                          }
                        >
                          Record Results &amp; Complete
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          ) : (
            <p className="text-xs text-slate-500 py-4 text-center rounded-2xl bg-slate-50 dark:bg-slate-800/40">
              No diagnostic lab orders issued yet.
            </p>
          )}
        </div>

        {isDoctor && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createLabMutation.mutate();
            }}
            className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs"
          >
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Order Diagnostic Test
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label htmlFor="lab-test-name" className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Test Name
                </label>
                <input
                  id="lab-test-name"
                  type="text"
                  required
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  aria-describedby={labError ? 'lab-form-error' : undefined}
                  placeholder="Test Name"
                  className="w-full min-h-[44px] p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label htmlFor="lab-test-code" className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Code
                </label>
                <input
                  id="lab-test-code"
                  type="text"
                  required
                  value={testCode}
                  onChange={(e) => setTestCode(e.target.value)}
                  placeholder="Code"
                  className="w-full min-h-[44px] p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="lab-urgency" className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Urgency
                </label>
                <select
                  id="lab-urgency"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as 'ROUTINE' | 'URGENT' | 'STAT')}
                  className="w-full min-h-[44px] p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  <option value="ROUTINE">ROUTINE</option>
                  <option value="URGENT">URGENT</option>
                  <option value="STAT">STAT</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="lab-instructions" className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Instructions
                </label>
                <input
                  id="lab-instructions"
                  type="text"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Patient instructions"
                  className="w-full min-h-[44px] p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>
            <Button
              type="submit"
              variant="primary"
              loading={createLabMutation.isPending}
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{createLabMutation.isPending ? 'Ordering...' : 'Issue Lab Order'}</span>
            </Button>
            {labError && (
              <p id="lab-form-error" role="alert" className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                {labError}
              </p>
            )}
          </form>
        )}
      </section>
    </div>
  );
}
