'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle,
  RotateCcw,
  Users,
  AlertTriangle,
  CreditCard,
  Video,
  ShieldCheck,
  UserCheck,
  Database,
  Sparkles,
  FileSearch,
} from 'lucide-react';
import { fetchApi } from '@/lib/api';
import { formatPaise } from '@/lib/utils';
import { resolveAuthViewState } from '@/lib/auth-gate';
import { useAuth } from '@/lib/auth-context';
import { RoleGuard } from '@/components/role-guard';
import { useToast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { ModalDialog } from '@/components/ui/dialog';
import { EmptyStateCard, ErrorRetryCard, PageSkeleton } from '@/components/ui/state-panels';

interface AdminStats {
  pendingDoctorsCount: number;
  stuckPaymentsCount: number;
  totalPlatformRevenuePaise: number;
  activeConsultations: number;
  totalDoctors: number;
  totalPatients: number;
}

interface PendingDoctor {
  id: string;
  name: string;
  email: string;
  specialty: string;
  licenseNumber: string;
  yearsOfExperience: number;
  submittedAt: string;
}

interface LedgerItem {
  id: string;
  transactionId: string;
  reference: string;
  description: string;
  accountType: string;
  entryType: 'DEBIT' | 'CREDIT';
  amountPaise: number;
  createdAt: string;
}

interface AuditLogItem {
  id: string;
  action: string;
  actor: string;
  resource: string;
  patientId?: string;
  createdAt?: string;
  timestamp?: string;
  ip: string;
}

export default function AdminPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user, isLoading: isAuthLoading } = useAuth();
  const authViewState = resolveAuthViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
  });
  const isAdmin = authViewState === 'authenticated' && user?.role === 'ADMIN';
  const [activeTab, setActiveTab] = useState<'stats' | 'verification' | 'ledger' | 'audit' | 'search'>('stats');
  const [verifyDialog, setVerifyDialog] = useState<{
    doc: PendingDoctor;
    status: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [verifyReason, setVerifyReason] = useState('');
  const [verifyReasonError, setVerifyReasonError] = useState<string | null>(null);

  // Stats query
  const {
    data: stats,
    isLoading: statsLoading,
    error: statsError,
    refetch: refetchStats,
  } = useQuery<AdminStats>({
    queryKey: ['admin-stats'],
    queryFn: () => fetchApi('/admin/stats'),
    enabled: isAdmin,
    refetchInterval: 30000,
  });

  // Pending doctors query
  const {
    data: pendingDoctors = [],
    isLoading: doctorsLoading,
    error: doctorsError,
    refetch: refetchDoctors,
  } = useQuery<PendingDoctor[]>({
    queryKey: ['admin-pending-doctors'],
    enabled: isAdmin,
    queryFn: async () => {
      const res = await fetchApi<any[] | { doctors: any[] }>('/admin/doctors/pending');
      const docs = Array.isArray(res) ? res : res?.doctors || [];
      return docs.map((d: any) => ({
        id: d.id,
        name: d.user?.name || 'Dr. ' + (d.specialty || 'Physician'),
        email: d.user?.email || '',
        specialty: d.specialty || 'General Medicine',
        licenseNumber: d.licenseNumber || 'PENDING_VERIF',
        yearsOfExperience: d.experienceYears || 5,
        submittedAt: d.user?.createdAt || d.createdAt ? new Date(d.user?.createdAt || d.createdAt).toLocaleString() : '—',
      }));
    },
  });

  // Ledger entries query
  const {
    data: ledgerEntries = [],
    isLoading: ledgersLoading,
    error: ledgersError,
    refetch: refetchLedgers,
  } = useQuery<LedgerItem[]>({
    queryKey: ['admin-ledgers'],
    enabled: isAdmin,
    queryFn: () => fetchApi('/admin/ledgers'),
  });

  // Audit logs query
  const {
    data: auditLogs = [],
    isLoading: auditLoading,
    error: auditError,
    refetch: refetchAudit,
  } = useQuery<AuditLogItem[]>({
    queryKey: ['admin-audit-logs'],
    enabled: isAdmin,
    queryFn: () => fetchApi('/admin/audit-logs'),
  });

  // Verification mutations
  const verifyMutation = useMutation({
    mutationFn: ({ id, status, rejectionReason }: { id: string; status: 'APPROVED' | 'REJECTED'; rejectionReason?: string }) =>
      fetchApi(`/admin/doctors/${id}/verify`, {
        method: 'POST',
        body: JSON.stringify({ status, rejectionReason }),
      }),
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['admin-pending-doctors'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
      toast.success(
        vars.status === 'APPROVED'
          ? 'Doctor successfully verified and activated.'
          : `Doctor application rejected${vars.rejectionReason ? `: ${vars.rejectionReason}` : '.'}`,
      );
      setVerifyDialog(null);
      setVerifyReason('');
      setVerifyReasonError(null);
    },
    onError: (err: any) => {
      toast.error(`Error updating verification status: ${err.message || 'Action failed'}`);
    },
  });

  // Reconciliation mutation
  const reconcileMutation = useMutation({
    mutationFn: () => fetchApi<{ reconciledCount: number; message?: string }>('/admin/payments/reconcile', { method: 'POST' }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
      queryClient.invalidateQueries({ queryKey: ['admin-ledgers'] });
      const count = res?.reconciledCount ?? 0;
      toast.success(`Payment reconciliation finished: ${count} transaction(s) reconciled.`);
    },
    onError: (err: any) => {
      toast.error(`Reconciliation error: ${err.message || 'Operation failed'}`);
    },
  });

  const searchStatusQuery = useQuery<any>({
    queryKey: ['admin-search-status'],
    enabled: isAdmin,
    queryFn: () => fetchApi('/admin/search/status'),
  });

  const reindexSearchMutation = useMutation({
    mutationFn: () => fetchApi<any>('/admin/search/reindex', { method: 'POST' }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin-search-status'] });
      toast.success(
        `Reindexed ${res?.indexedPostgresCount ?? 0} doctors into pgvector HNSW (${res?.indexedElasticsearchCount ?? 0} in Elasticsearch).`,
      );
    },
    onError: (err: any) => {
      toast.error(`Reindex error: ${err.message || 'Operation failed'}`);
    },
  });

  const openVerifyModal = (doc: PendingDoctor, status: 'APPROVED' | 'REJECTED') => {
    setVerifyDialog({ doc, status });
    setVerifyReason('');
    setVerifyReasonError(null);
  };

  const handleConfirmVerify = (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyDialog) return;
    const trimmed = verifyReason.trim();
    if (verifyDialog.status === 'REJECTED' && trimmed.length < 3) {
      setVerifyReasonError('Please provide a clear rejection reason (at least 3 characters).');
      return;
    }
    setVerifyReasonError(null);
    verifyMutation.mutate({
      id: verifyDialog.doc.id,
      status: verifyDialog.status,
      ...(trimmed ? { rejectionReason: trimmed } : {}),
    });
  };

  if (authViewState === 'loading') {
    return (
      <RoleGuard allowedRoles={['ADMIN']}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <PageSkeleton rows={4} label="Loading admin portal..." />
        </div>
      </RoleGuard>
    );
  }

  return (
    <RoleGuard allowedRoles={['ADMIN']}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#132238] dark:text-white">Admin Operations Portal</h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Doctor verification audit, double-entry financial ledger integrity, and immutable compliance logs
          </p>
        </div>

        {/* Tab switchers */}
        <div
          role="tablist"
          aria-label="Admin portal sections"
          className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold w-full sm:w-auto"
        >
          {(
            [
              { id: 'stats', label: 'Overview Stats' },
              { id: 'verification', label: `Verification (${pendingDoctors.length})` },
              { id: 'ledger', label: 'Double-Entry Ledger' },
              { id: 'audit', label: 'Audit Trail' },
              { id: 'search', label: 'Search & Vector DB' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-slate-900 text-[#14533C] dark:text-emerald-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#132238] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Overview Stats Tab */}
      {activeTab === 'stats' && (
        <div className="space-y-6">
          {statsError ? (
            <ErrorRetryCard
              message="Failed to load platform overview statistics."
              onRetry={() => refetchStats()}
            />
          ) : statsLoading ? (
            <PageSkeleton rows={3} label="Loading overview statistics..." />
          ) : !stats ? (
            <EmptyStateCard
              icon={<Users className="w-8 h-8 text-slate-400" />}
              title="No statistics available"
              description="Platform operational counters will appear once activity is recorded."
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-amber-50 dark:bg-amber-950/50 rounded-xl text-amber-600">
                  <Users className="w-6 h-6" aria-hidden="true" />
                </div>
                <div>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Pending Doctors</span>
                  <p className="text-2xl font-bold text-[#132238] dark:text-white">
                    {stats.pendingDoctorsCount ?? 0}
                  </p>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-rose-50 dark:bg-rose-950/50 rounded-xl text-rose-600">
                  <AlertTriangle className="w-6 h-6" aria-hidden="true" />
                </div>
                <div>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Stuck Payments (&gt;15m)</span>
                  <p className="text-2xl font-bold text-[#132238] dark:text-white">
                    {stats.stuckPaymentsCount ?? 0}
                  </p>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-[#198754] dark:text-emerald-400">
                  <CreditCard className="w-6 h-6" aria-hidden="true" />
                </div>
                <div>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Total Captured Revenue</span>
                  <p className="text-2xl font-bold text-[#198754] dark:text-emerald-400">
                    {formatPaise(stats.totalPlatformRevenuePaise ?? 0)}
                  </p>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-[#14533C] dark:text-emerald-400">
                  <Video className="w-6 h-6" aria-hidden="true" />
                </div>
                <div>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Active Live Consultations</span>
                  <p className="text-2xl font-bold text-[#132238] dark:text-white">
                    {stats.activeConsultations ?? 0}
                  </p>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 rounded-xl text-[#14533C] dark:text-emerald-400">
                  <ShieldCheck className="w-6 h-6" aria-hidden="true" />
                </div>
                <div>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Verified Doctors</span>
                  <p className="text-2xl font-bold text-[#132238] dark:text-white">
                    {stats.totalDoctors ?? 0}
                  </p>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
                <div className="p-3 bg-slate-100 dark:bg-slate-800 rounded-xl text-[#132238] dark:text-slate-200">
                  <UserCheck className="w-6 h-6" aria-hidden="true" />
                </div>
                <div>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Registered Patients</span>
                  <p className="text-2xl font-bold text-[#132238] dark:text-white">
                    {stats.totalPatients ?? 0}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Verification Queue */}
      {activeTab === 'verification' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#132238] dark:text-white">Pending Doctor Verification Applications</h2>
            <span className="text-xs text-slate-600 dark:text-slate-400">Strict NMC registration check required</span>
          </div>

          {doctorsError ? (
            <ErrorRetryCard
              message="Failed to load pending doctor verification applications."
              onRetry={() => refetchDoctors()}
            />
          ) : doctorsLoading ? (
            <PageSkeleton rows={3} label="Loading verification queue..." />
          ) : pendingDoctors.length === 0 ? (
            <EmptyStateCard
              icon={<CheckCircle className="w-8 h-8 text-[#198754]" />}
              title="All doctors verified"
              description="No pending verification requests in the queue."
            />
          ) : (
            <div className="space-y-3">
              {pendingDoctors.map((doc) => (
                <div
                  key={doc.id}
                  className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-base text-[#132238] dark:text-white">{doc.name}</h3>
                      <span className="text-xs font-mono font-semibold bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-700 dark:text-slate-300">
                        {doc.licenseNumber}
                      </span>
                      <StatusPill status="PENDING" />
                    </div>
                    <p className="text-xs text-[#14533C] dark:text-emerald-400 font-semibold">{doc.specialty}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 break-words">
                      Email: {doc.email} • Experience: {doc.yearsOfExperience} Years • Submitted: {doc.submittedAt}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 sm:pt-0 w-full sm:w-auto">
                    <Button
                      type="button"
                      variant="danger"
                      onClick={() => openVerifyModal(doc, 'REJECTED')}
                      disabled={verifyMutation.isPending}
                      className="flex-1 sm:flex-initial"
                    >
                      Reject
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => openVerifyModal(doc, 'APPROVED')}
                      disabled={verifyMutation.isPending}
                      className="flex-1 sm:flex-initial"
                    >
                      <CheckCircle className="w-4 h-4" aria-hidden="true" />
                      <span>Approve &amp; Verify</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Ledger Explorer */}
      {activeTab === 'ledger' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#132238] dark:text-white">Double-Entry Ledger Integrity</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Invariant: <span className="font-mono text-[#198754] dark:text-emerald-400">Debits === Credits</span> in integer paise
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => reconcileMutation.mutate()}
              loading={reconcileMutation.isPending}
            >
              <RotateCcw className={`w-4 h-4 text-[#14533C] dark:text-emerald-400 ${reconcileMutation.isPending ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Run Reconciliation Job</span>
            </Button>
          </div>

          {ledgersError ? (
            <ErrorRetryCard
              message="Failed to load double-entry ledger entries."
              onRetry={() => refetchLedgers()}
            />
          ) : ledgersLoading ? (
            <PageSkeleton rows={4} label="Loading double-entry ledger..." />
          ) : ledgerEntries.length === 0 ? (
            <EmptyStateCard
              icon={<CreditCard className="w-8 h-8 text-slate-400" />}
              title="No ledger transactions recorded yet"
              description="Double-entry settlement postings appear here once payments or refunds settle."
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 font-bold text-[#132238] dark:text-slate-200">
                  <tr>
                    <th className="p-3.5">Reference</th>
                    <th className="p-3.5">Description</th>
                    <th className="p-3.5">Account Type</th>
                    <th className="p-3.5">Entry Type</th>
                    <th className="p-3.5">Amount</th>
                    <th className="p-3.5">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ledgerEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 font-mono text-[11px]">
                      <td className="p-3.5 font-semibold text-[#14533C] dark:text-emerald-400">{entry.reference}</td>
                      <td className="p-3.5 font-sans">{entry.description}</td>
                      <td className="p-3.5 font-sans font-medium text-[#132238] dark:text-slate-200">{entry.accountType}</td>
                      <td className="p-3.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            entry.entryType === 'CREDIT'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : 'bg-slate-100 text-[#132238] dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {entry.entryType}
                        </span>
                      </td>
                      <td className="p-3.5 font-bold text-[#132238] dark:text-white">
                        {formatPaise(entry.amountPaise)}
                      </td>
                      <td className="p-3.5 text-slate-500 font-sans">
                        {new Date(entry.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Audit Trail */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#132238] dark:text-white">Immutable Security & PHI Read Audit Trail</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">All data mutations and medical record reads are logged</p>
            </div>
          </div>

          {auditError ? (
            <ErrorRetryCard
              message="Failed to load audit trail logs."
              onRetry={() => refetchAudit()}
            />
          ) : auditLoading ? (
            <PageSkeleton rows={4} label="Loading audit trail..." />
          ) : auditLogs.length === 0 ? (
            <EmptyStateCard
              icon={<FileSearch className="w-8 h-8 text-slate-400" />}
              title="No audit logs recorded yet"
              description="Security and PHI read events are recorded automatically."
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 font-bold text-[#132238] dark:text-slate-200">
                  <tr>
                    <th className="p-3.5">Timestamp</th>
                    <th className="p-3.5">Action</th>
                    <th className="p-3.5">Actor</th>
                    <th className="p-3.5">Resource</th>
                    <th className="p-3.5">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 font-mono text-[11px]">
                      <td className="p-3.5 text-slate-500">
                        {new Date(log.createdAt || log.timestamp || Date.now()).toLocaleString()}
                      </td>
                      <td className="p-3.5">
                        <span className="font-bold text-[#14533C] dark:text-emerald-400">{log.action}</span>
                      </td>
                      <td className="p-3.5 text-[#132238] dark:text-slate-200 font-sans">{log.actor}</td>
                      <td className="p-3.5 font-sans">{log.resource}</td>
                      <td className="p-3.5 text-slate-500">{log.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Search & Vector Index Health Tab */}
      {activeTab === 'search' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#132238] dark:text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
                <span>Elasticsearch (Lucene) &amp; pgvector HNSW Indexes</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Real-time synchronization for semantic symptom discovery and clinical knowledge RAG
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              onClick={() => reindexSearchMutation.mutate()}
              loading={reindexSearchMutation.isPending}
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>{reindexSearchMutation.isPending ? 'Reindexing...' : 'Rebuild Vector & Search Index'}</span>
            </Button>
          </div>

          {searchStatusQuery.error ? (
            <ErrorRetryCard
              message="Failed to inspect search and vector index health."
              onRetry={() => searchStatusQuery.refetch()}
            />
          ) : searchStatusQuery.isLoading ? (
            <PageSkeleton rows={2} label="Loading search index metrics..." />
          ) : !searchStatusQuery.data ? (
            <EmptyStateCard
              icon={<Database className="w-8 h-8 text-slate-400" />}
              title="No index telemetry available"
              description="Run a reindex to populate search and vector index metrics."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <span className="text-xs text-slate-600 dark:text-slate-400 font-semibold">Active Hybrid Engine</span>
                <p className="text-sm font-mono font-bold text-[#14533C] dark:text-emerald-300">
                  {searchStatusQuery.data?.engine || 'pgvector-hybrid'}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Lucene/ES Connected: {searchStatusQuery.data?.searchEngine?.connected ? 'Yes' : 'Fallback (Postgres tsvector + pg_trgm)'}
                </p>
              </div>
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <span className="text-xs text-slate-600 dark:text-slate-400 font-semibold">Vector Index (pgvector)</span>
                <p className="text-lg font-bold text-[#132238] dark:text-white">
                  {searchStatusQuery.data?.indexes?.indexedDoctors ?? 0} / {searchStatusQuery.data?.indexes?.verifiedActiveDoctors ?? 0} Doctors
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {searchStatusQuery.data?.vectorDatabase?.indexType} • {searchStatusQuery.data?.vectorDatabase?.dimensions || 384}-d
                </p>
              </div>
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <span className="text-xs text-slate-600 dark:text-slate-400 font-semibold">Clinical RAG Knowledge Chunks</span>
                <p className="text-lg font-bold text-[#132238] dark:text-white">
                  {searchStatusQuery.data?.indexes?.knowledgeChunks ?? 0} Chunks
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  PostgreSQL `ai_knowledge_chunks` HNSW + GIN
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      <ModalDialog
        open={Boolean(verifyDialog)}
        onClose={() => !verifyMutation.isPending && setVerifyDialog(null)}
        titleId="admin-verify-dialog-title"
        title={
          verifyDialog?.status === 'APPROVED'
            ? `Approve ${verifyDialog.doc.name}`
            : `Reject ${verifyDialog?.doc.name ?? 'Doctor Application'}`
        }
      >
        {verifyDialog && (
          <form onSubmit={handleConfirmVerify} className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1">
              <p className="font-bold text-[#132238] dark:text-white">{verifyDialog.doc.name}</p>
              <p className="text-slate-600 dark:text-slate-300">
                Specialty: {verifyDialog.doc.specialty} • License: <span className="font-mono">{verifyDialog.doc.licenseNumber}</span>
              </p>
            </div>

            <div>
              <label htmlFor="verify-reason" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                {verifyDialog.status === 'REJECTED' ? 'Rejection Reason (Required)' : 'Verification Note (Optional)'}
              </label>
              <textarea
                id="verify-reason"
                rows={3}
                value={verifyReason}
                onChange={(e) => {
                  setVerifyReason(e.target.value);
                  setVerifyReasonError(null);
                }}
                aria-describedby={verifyReasonError ? 'verify-reason-error' : undefined}
                placeholder={
                  verifyDialog.status === 'REJECTED'
                    ? 'e.g. Medical registration number could not be matched on NMC registry'
                    : 'e.g. NMC registration verified against state medical council'
                }
                className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-[#132238] dark:text-white"
              />
              {verifyReasonError && (
                <p id="verify-reason-error" role="alert" className="text-rose-700 dark:text-rose-300 font-medium mt-1">
                  {verifyReasonError}
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={verifyMutation.isPending}
                onClick={() => setVerifyDialog(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={verifyDialog.status === 'REJECTED' ? 'danger' : 'primary'}
                loading={verifyMutation.isPending}
              >
                {verifyDialog.status === 'REJECTED' ? 'Confirm Rejection' : 'Confirm Approval'}
              </Button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
    </RoleGuard>
  );
}
