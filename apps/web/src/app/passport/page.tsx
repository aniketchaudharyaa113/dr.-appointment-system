'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  HeartPulse,
  FlaskConical,
  FileText,
  Printer,
  ShieldCheck,
  AlertCircle,
  Activity,
  Search,
  BookOpen,
} from 'lucide-react';
import { fetchApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { resolveAuthViewState } from '@/lib/auth-gate';
import { ClientTime } from '@/components/client-time';
import { buttonClasses } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { EmptyStateCard, ErrorRetryCard, PageSkeleton } from '@/components/ui/state-panels';

interface HealthPassportResponse {
  patient: { id: string; name: string; email: string; phone?: string | null } | null;
  latestVitals: {
    systolicBp?: number | null;
    diastolicBp?: number | null;
    heartRate?: number | null;
    spO2?: string | number | null;
    temperatureF?: string | number | null;
    bloodGlucose?: string | number | null;
    recordedAt: string;
  } | null;
  labOrders: Array<{
    id: string;
    testName: string;
    testCode: string;
    urgency: string;
    status: string;
    instructions?: string | null;
    resultsJson?: Record<string, any> | null;
    resultNotes?: string | null;
    completedAt?: string | null;
    doctorName: string;
    createdAt: string;
  }>;
  prescriptions: Array<{
    id: string;
    appointmentId: string;
    diagnosis: string;
    medicines: Array<{ name: string; dosage: string; frequency: string; durationDays: number }>;
    advice?: string | null;
    currentVersion: number;
    doctorName: string;
    createdAt: string;
  }>;
}

export default function HealthPassportPage() {
  const { user: currentUser, isLoading: isAuthLoading } = useAuth();
  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(currentUser),
  });
  const [knowledgeQueryText, setKnowledgeQueryText] = useState('telehealth video consultation');

  const passportQuery = useQuery({
    queryKey: ['patient-health-passport', currentUser?.id],
    enabled: authViewState === 'authenticated',
    queryFn: () => fetchApi<HealthPassportResponse>('/patients/health-passport'),
  });

  const protocolSearch = useQuery<{
    results: Array<{ id: string; source: string; title: string; excerpt: string }>;
  }>({
    queryKey: ['passport-knowledge', knowledgeQueryText],
    enabled: authViewState === 'authenticated' && knowledgeQueryText.trim().length >= 3,
    queryFn: () =>
      fetchApi(`/search/knowledge?q=${encodeURIComponent(knowledgeQueryText.trim())}&limit=3`),
  });

  if (authViewState === 'loading') {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <PageSkeleton rows={4} label="Loading Health Passport..." />
      </div>
    );
  }

  if (authViewState === 'unauthenticated') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-[#14533C] dark:text-emerald-400 mx-auto" />
        <h1 className="text-xl font-bold text-[#132238] dark:text-white">Sign In to View Your Health Passport</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Access your longitudinal vitals telemetry, diagnostic lab orders, and immutable digital prescriptions.
        </p>
        <Link
          href="/auth/login?redirect=/passport"
          className={buttonClasses({ variant: 'primary', size: 'md' })}
        >
          Sign In
        </Link>
      </div>
    );
  }

  const data = passportQuery.data;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14533C] dark:text-emerald-400 mb-1">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>ABDM-Ready Longitudinal Record</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#132238] dark:text-white">
            Patient Health Passport
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            {data?.patient ? `${data.patient.name} • ${data.patient.email}` : 'Loading patient profile...'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className={buttonClasses({ variant: 'primary', size: 'md', className: 'print:hidden self-start sm:self-center' })}
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          <span>Print Clinical Summary</span>
        </button>
      </div>

      {passportQuery.isLoading ? (
        <PageSkeleton rows={4} label="Fetching health passport records..." />
      ) : passportQuery.isError ? (
        <ErrorRetryCard
          message={`Failed to load Health Passport: ${(passportQuery.error as Error)?.message || 'Network error'}`}
          onRetry={() => passportQuery.refetch()}
        />
      ) : (
        <>
          {/* Latest Vitals */}
          <section className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#132238] dark:text-white flex items-center gap-2">
                <HeartPulse className="w-5 h-5 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
                Latest Recorded Vitals
              </h2>
              {data?.latestVitals && (
                <span className="text-xs text-slate-500">
                  Recorded <ClientTime datetime={data.latestVitals.recordedAt} mode="time" />
                </span>
              )}
            </div>
            {data?.latestVitals ? (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 tabular-nums">
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Activity className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" /> BP
                  </span>
                  <p className="text-lg font-bold mt-1">
                    {data.latestVitals.systolicBp ?? '--'}/{data.latestVitals.diastolicBp ?? '--'}
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-[11px] text-slate-500">Heart Rate</span>
                  <p className="text-lg font-bold mt-1">{data.latestVitals.heartRate ?? '--'} bpm</p>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-[11px] text-slate-500">SpO₂</span>
                  <p className="text-lg font-bold mt-1">{data.latestVitals.spO2 ?? '--'}%</p>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-[11px] text-slate-500">Temperature</span>
                  <p className="text-lg font-bold mt-1">{data.latestVitals.temperatureF ?? '--'} °F</p>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-[11px] text-slate-500">Blood Glucose</span>
                  <p className="text-lg font-bold mt-1">{data.latestVitals.bloodGlucose ?? '--'} mg/dL</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">No vitals recorded yet. Log vitals inside any consultation room.</p>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Diagnostic Lab Orders */}
            <section className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-4">
              <h2 className="text-lg font-bold text-[#132238] dark:text-white flex items-center gap-2">
                <FlaskConical className="w-5 h-5 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
                Diagnostic Lab Orders ({data?.labOrders.length ?? 0})
              </h2>
              {data?.labOrders && data.labOrders.length > 0 ? (
                <div className="space-y-3">
                  {data.labOrders.map((o) => (
                    <div key={o.id} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 space-y-2">
                      <div className="flex justify-between items-start gap-3">
                        <div>
                          <p className="font-bold text-sm text-[#132238] dark:text-white">
                            {o.testName} <span className="text-xs font-mono text-slate-500">({o.testCode})</span>
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">Ordered by {o.doctorName}</p>
                        </div>
                        <div className="text-right flex flex-col items-end gap-1">
                          <StatusPill status={o.status} />
                          <p className="text-[10px] text-slate-500">{o.urgency}</p>
                        </div>
                      </div>

                      {/* Diagnostic Results & Doctor Notes */}
                      {(o.resultsJson || o.resultNotes) && (
                        <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-1">
                          {o.resultsJson && (
                            <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono">
                              <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-400 block mb-1">
                                Laboratory Findings
                              </span>
                              {o.resultsJson.summary ? (
                                <p className="font-sans text-xs text-slate-700 dark:text-slate-200">{String(o.resultsJson.summary)}</p>
                              ) : (
                                <pre className="text-[11px] whitespace-pre-wrap text-[#14533C] dark:text-emerald-300">
                                  {JSON.stringify(o.resultsJson, null, 2)}
                                </pre>
                              )}
                            </div>
                          )}
                          {o.resultNotes && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 italic">
                              <span className="font-semibold not-italic text-slate-700 dark:text-slate-200">Doctor Note: </span>
                              {o.resultNotes}
                            </p>
                          )}
                          {o.completedAt && (
                            <span className="text-[10px] text-slate-500 block">
                              Completed <ClientTime datetime={o.completedAt} mode="time" />
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyStateCard
                  icon={<FlaskConical className="w-6 h-6 text-slate-400" />}
                  title="No diagnostic lab orders"
                  description="Prescribed lab panels and findings appear here after consultations."
                />
              )}
            </section>

            {/* Digital Prescriptions */}
            <section className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-4">
              <h2 className="text-lg font-bold text-[#132238] dark:text-white flex items-center gap-2">
                <FileText className="w-5 h-5 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
                Immutable Digital Prescriptions ({data?.prescriptions.length ?? 0})
              </h2>
              {data?.prescriptions && data.prescriptions.length > 0 ? (
                <div className="space-y-3">
                  {data.prescriptions.map((rx) => (
                    <div key={rx.id} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <p className="font-bold text-sm text-[#132238] dark:text-white">{rx.diagnosis}</p>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-[#14533C] dark:bg-emerald-950 dark:text-emerald-300">
                          v{rx.currentVersion}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">Issued by {rx.doctorName}</p>
                      <Link
                        href={`/consultation/${rx.appointmentId}?tab=prescription`}
                        className="inline-block text-xs font-semibold text-[#14533C] dark:text-emerald-400 hover:underline pt-1"
                      >
                        View full prescription &rarr;
                      </Link>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyStateCard
                  icon={<FileText className="w-6 h-6 text-slate-400" />}
                  title="No digital prescriptions yet"
                  description="Signed prescriptions issued after consultations appear here."
                />
              )}
            </section>
          </div>

          {/* Clinical Protocol Knowledge Lookup (pgvector RAG) */}
          <section className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm space-y-4 print:hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2 text-[#132238] dark:text-white">
                  <BookOpen className="w-5 h-5 text-[#198754]" aria-hidden="true" />
                  <span>Clinical Protocol &amp; Policy Lookup (pgvector RAG)</span>
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Search verified triage guidelines, lab prep instructions, and telehealth policies.
                </p>
              </div>
              <search className="w-full sm:w-80">
                <label htmlFor="passport-knowledge-search" className="visually-hidden">
                  Search clinical guidelines
                </label>
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <Search className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <input
                    id="passport-knowledge-search"
                    type="search"
                    value={knowledgeQueryText}
                    onChange={(e) => setKnowledgeQueryText(e.target.value)}
                    placeholder="e.g. chest pain, video consent, refund"
                    className="w-full min-h-[28px] bg-transparent text-xs text-[#132238] dark:text-white focus:outline-none"
                  />
                </div>
              </search>
            </div>
            {protocolSearch.isError ? (
              <ErrorRetryCard
                message="Unable to search clinical knowledge guidelines."
                onRetry={() => protocolSearch.refetch()}
              />
            ) : protocolSearch.isLoading ? (
              <PageSkeleton rows={1} label="Searching clinical guidelines..." />
            ) : protocolSearch.data && protocolSearch.data.results.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {protocolSearch.data.results.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 space-y-1.5"
                  >
                    <p className="text-xs font-bold text-[#14533C] dark:text-emerald-300">{item.title}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{item.excerpt}</p>
                    <span className="text-[10px] font-mono text-slate-500 block">{item.source}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Enter a clinical keyword (at least 3 characters) to retrieve indexed protocol excerpts.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
