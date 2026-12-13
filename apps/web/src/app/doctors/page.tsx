'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n';
import { fetchApi, formatIstDateTime } from '@/lib/api';
import { formatPaise } from '@/lib/utils';
import { Button, buttonClasses } from '@/components/ui/button';
import { ModalDialog } from '@/components/ui/dialog';
import { PageSkeleton, EmptyStateCard, ErrorRetryCard } from '@/components/ui/state-panels';
import {
  Search,
  Filter,
  CheckCircle,
  Star,
  Video,
  ChevronRight,
  ChevronLeft,
  Clock,
  Sparkles,
  MapPin,
} from 'lucide-react';

interface DoctorApiItem {
  id: string;
  name: string;
  specialty: string;
  qualifications?: string | null;
  experienceYears: number;
  clinicName?: string | null;
  clinicAddress?: string | null;
  consultationFeePaise: number;
  averageRating: number;
  reviewCount: number;
  distanceKm: number | null;
  nextAvailableSlot: string | null;
  photoUrl?: string | null;
  scores?: {
    semanticScore: number;
    bm25Score: number;
    hybridScore: number;
  };
  highlights?: string[];
}

interface DoctorSearchResponse {
  engine?: string;
  data: DoctorApiItem[];
  facets?: {
    specialties: Array<{ specialty: string; count: number }>;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function renderSafeHighlight(snippet: string) {
  const parts = snippet.split(/(<em>.*?<\/em>)/gi);
  return parts.map((part, idx) => {
    const match = /^<em>(.*?)<\/em>$/i.exec(part);
    if (match) {
      return (
        <mark
          key={idx}
          className="bg-emerald-100 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-200 px-1 rounded font-semibold"
        >
          {match[1]}
        </mark>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function DoctorsListContent() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get('q') || '';
  const initialSpecialty = searchParams.get('specialty') || 'All';

  const MAX_FEE_SLIDER_ANY = 2000;
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [selectedSpecialty, setSelectedSpecialty] = useState(initialSpecialty);
  const [maxFeeInr, setMaxFeeInr] = useState<number>(MAX_FEE_SLIDER_ANY);
  const [sortBy, setSortBy] = useState<'RELEVANCE' | 'FEE_ASC' | 'RATING_DESC' | 'EXPERIENCE_DESC'>(
    initialQuery ? 'RELEVANCE' : 'EXPERIENCE_DESC',
  );
  const [page, setPage] = useState<number>(1);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Sync URL query params if user navigates via homepage cards
  useEffect(() => {
    const q = searchParams.get('q') || '';
    const spec = searchParams.get('specialty') || 'All';
    setQuery(q);
    setDebouncedQuery(q);
    setSelectedSpecialty(spec);
    setPage(1);
    if (q) setSortBy('RELEVANCE');
  }, [searchParams]);

  // Debounce search text to avoid redundant queries and jitter
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);

  const specialtiesList = [
    'All',
    'General Medicine',
    'Cardiology',
    'Dermatology',
    'Pediatrics',
    'Neurology',
    'Orthopedics',
  ];

  const { data, isLoading, isError, error, refetch } = useQuery<DoctorSearchResponse>({
    queryKey: ['doctors-search', debouncedQuery, selectedSpecialty, maxFeeInr, sortBy, page],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (debouncedQuery.trim()) qs.set('q', debouncedQuery.trim());
      if (selectedSpecialty !== 'All') qs.set('specialty', selectedSpecialty);
      if (maxFeeInr < MAX_FEE_SLIDER_ANY) {
        qs.set('maxFeePaise', String(maxFeeInr * 100));
      }
      qs.set('sortBy', sortBy);
      qs.set('page', String(page));
      qs.set('limit', '12');
      return fetchApi<DoctorSearchResponse>(`/search/doctors?${qs.toString()}`);
    },
  });

  const suggestionsQuery = useQuery<{
    symptoms: Array<{ symptom: string; specialty: string }>;
    specialties: string[];
  }>({
    queryKey: ['doctor-suggestions', debouncedQuery],
    enabled: debouncedQuery.trim().length >= 2,
    queryFn: () =>
      fetchApi(`/search/suggestions?q=${encodeURIComponent(debouncedQuery.trim())}&limit=5`),
  });

  const knowledgeQuery = useQuery<{
    results: Array<{ id: string; source: string; title: string; excerpt: string }>;
  }>({
    queryKey: ['doctor-knowledge', debouncedQuery],
    enabled: debouncedQuery.trim().length >= 3,
    queryFn: () =>
      fetchApi(`/search/knowledge?q=${encodeURIComponent(debouncedQuery.trim())}&limit=2`),
  });

  const facetCountMap = new Map(
    (data?.facets?.specialties || []).map((f) => [f.specialty, f.count]),
  );

  const doctors = data?.data ?? [];
  const pagination = data?.pagination ?? { page: 1, limit: 12, total: doctors.length, totalPages: 1 };
  const activeFilterCount =
    (selectedSpecialty !== 'All' ? 1 : 0) + (maxFeeInr < MAX_FEE_SLIDER_ANY ? 1 : 0);

  const resetFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setSelectedSpecialty('All');
    setMaxFeeInr(MAX_FEE_SLIDER_ANY);
    setPage(1);
  };

  const renderFilterControls = (idPrefix: string) => (
    <div className="space-y-6">
      <div className="flex items-center justify-between pb-3 border-b border-[#e3ece7] dark:border-slate-800">
        <div className="flex items-center gap-2 font-display font-bold text-[#132238] dark:text-white text-sm">
          <Filter className="w-4 h-4 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
          <span>Filter Specialists</span>
        </div>
        {(activeFilterCount > 0 || query) && (
          <button
            type="button"
            onClick={resetFilters}
            className="no-touch-target text-xs font-semibold text-[#14533C] dark:text-emerald-400 hover:underline"
          >
            Reset
          </button>
        )}
      </div>

      {/* Specialty */}
      <div>
        <span className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5">
          {t.doctors.filterSpecialty}
        </span>
        <div className="space-y-1">
          {specialtiesList.map((spec) => {
            const count = spec === 'All' ? data?.pagination?.total : facetCountMap.get(spec);
            return (
              <button
                key={spec}
                type="button"
                onClick={() => {
                  setSelectedSpecialty(spec);
                  setPage(1);
                }}
                className={`w-full flex items-center justify-between text-left px-3 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-colors ${
                  selectedSpecialty === spec
                    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-[#14533C] dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-800/70'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <span>{spec}</span>
                {count !== undefined && (
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">{count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sort */}
      <div>
        <label
          htmlFor={`${idPrefix}-sort-by`}
          className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2"
        >
          Sort By
        </label>
        <select
          id={`${idPrefix}-sort-by`}
          value={sortBy}
          onChange={(e) => {
            setSortBy(e.target.value as any);
            setPage(1);
          }}
          className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#e3ece7] dark:border-slate-700 text-xs sm:text-sm font-semibold text-[#132238] dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#198754]"
        >
          <option value="RELEVANCE">Best Vector + Keyword Match</option>
          <option value="EXPERIENCE_DESC">Most Experienced</option>
          <option value="FEE_ASC">Lowest Consultation Fee</option>
          <option value="RATING_DESC">Highest Rated</option>
        </select>
      </div>

      {/* Max Fee Slider (max = omit filter "Any") */}
      <div>
        <div className="flex justify-between items-center text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
          <label htmlFor={`${idPrefix}-max-fee`}>{t.doctors.filterFee}</label>
          <span className="font-mono text-[#14533C] dark:text-emerald-400 font-bold tabular-nums">
            {maxFeeInr >= MAX_FEE_SLIDER_ANY ? 'Any' : `Up to ₹${maxFeeInr}`}
          </span>
        </div>
        <input
          id={`${idPrefix}-max-fee`}
          type="range"
          min="300"
          max={String(MAX_FEE_SLIDER_ANY)}
          step="100"
          value={maxFeeInr}
          onChange={(e) => {
            setMaxFeeInr(Number(e.target.value));
            setPage(1);
          }}
          className="w-full accent-[#198754] cursor-pointer"
        />
        <div className="flex justify-between text-[11px] text-slate-400 mt-1 tabular-nums">
          <span>₹300</span>
          <span>Any</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="border-b border-[#e3ece7] dark:border-slate-800 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-[#14533C] dark:text-emerald-400">
            NMC Verified Directory
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-[#132238] dark:text-white mt-1">
            {t.doctors.title}
          </h1>
          <p className="text-sm text-[#52637a] dark:text-slate-400 mt-1.5 max-w-2xl">
            Book live HD video consultations or in-clinic visits with real-time slot locks and transparent pricing.
          </p>
        </div>

        {/* Mobile Search Filters Drawer Button */}
        <Button
          variant="secondary"
          onClick={() => setMobileFiltersOpen(true)}
          className="lg:hidden self-start"
        >
          <Filter className="w-4 h-4 text-[#14533C] dark:text-emerald-400" aria-hidden="true" />
          <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
        </Button>
      </div>

      <ModalDialog
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        titleId="mobile-filters-title"
        title="Search Filters"
      >
        {renderFilterControls('mobile')}
        <div className="pt-2">
          <Button
            variant="primary"
            className="w-full"
            onClick={() => setMobileFiltersOpen(false)}
          >
            Apply Filters
          </Button>
        </div>
      </ModalDialog>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8 items-start">
        {/* Desktop Filter Sidebar */}
        <aside className="hidden lg:block lg:sticky lg:top-24 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm">
          {renderFilterControls('desktop')}
        </aside>

        {/* Doctors Directory Results */}
        <div className="lg:col-span-3 space-y-5">
          <search>
            <div className="relative flex items-center p-2 rounded-2xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 shadow-sm focus-within:ring-2 focus-within:ring-[#198754]">
              <Search className="w-5 h-5 text-slate-400 ml-3 shrink-0" aria-hidden="true" />
              <label htmlFor="doctors-semantic-input" className="visually-hidden">
                Search doctors or symptoms
              </label>
              <input
                id="doctors-semantic-input"
                type="search"
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search symptoms, doctor name, or specialty (e.g. chest pain, Subhash, Dermatology)..."
                className="w-full bg-transparent border-none px-3.5 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none"
              />
            </div>

            {/* Live Symptom & Specialty Autocomplete Chips */}
            {suggestionsQuery.data && suggestionsQuery.data.symptoms.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 mt-2.5 px-1">
                <span className="text-[11px] font-semibold text-slate-400">Related matches:</span>
                {suggestionsQuery.data.symptoms.map((s) => (
                  <button
                    key={`${s.symptom}-${s.specialty}`}
                    type="button"
                    onClick={() => {
                      setQuery(s.symptom);
                      setSelectedSpecialty(s.specialty);
                    }}
                    className="no-touch-target text-[11px] px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/70 hover:border-emerald-500 font-medium transition-colors"
                  >
                    {s.symptom} ({s.specialty})
                  </button>
                ))}
              </div>
            )}
          </search>

          {/* Semantic Knowledge RAG Insight Card */}
          {knowledgeQuery.data && knowledgeQuery.data.results.length > 0 && (
            <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Clinical Guidance (pgvector RAG): {knowledgeQuery.data.results[0].title}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {knowledgeQuery.data.results[0].excerpt}
              </p>
            </div>
          )}

          {isLoading ? (
            <PageSkeleton rows={3} label="Loading verified doctors..." />
          ) : isError ? (
            <ErrorRetryCard
              message={`Failed to load doctors: ${(error as Error)?.message}`}
              onRetry={() => refetch()}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>
                  Showing {doctors.length} of {pagination.total} verified specialist
                  {pagination.total === 1 ? '' : 's'}
                </span>
                {data?.engine && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    Engine: {data.engine}
                  </span>
                )}
              </div>

              {doctors.length === 0 ? (
                <EmptyStateCard
                  icon={<Sparkles className="w-10 h-10" aria-hidden="true" />}
                  title="No doctors match your criteria"
                  description="Try clearing your symptom search, resetting the specialty filter, or raising the fee range."
                  action={
                    <Button variant="secondary" onClick={resetFilters}>
                      Reset Filters
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-4">
                  {doctors.map((doc) => (
                    <div
                      key={doc.id}
                      data-testid="doctor-card"
                      className="clinical-card p-6 rounded-2xl bg-white dark:bg-slate-900 border border-[#e3ece7] dark:border-slate-800 hover:border-[#198754]/60 hover:shadow-lg transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6"
                    >
                      <div className="flex items-start gap-4">
                        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#198754] to-[#14533C] text-white font-display font-bold text-lg flex items-center justify-center shrink-0 shadow-sm">
                          {doc.name.replace(/^Dr\.\s*/i, '').slice(0, 2).toUpperCase()}
                        </div>
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display font-bold text-lg text-[#132238] dark:text-white">
                              {doc.name}
                            </h3>
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#14533C] dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-full border border-emerald-200/60 dark:border-emerald-800/60">
                              <CheckCircle className="w-3 h-3" aria-hidden="true" /> NMC Verified
                            </span>
                          </div>
                          <p className="text-sm text-[#14533C] dark:text-emerald-400 font-semibold">
                            {doc.specialty} • {doc.experienceYears} Years Experience
                            {doc.qualifications ? ` • ${doc.qualifications}` : ''}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                            <span>
                              {doc.clinicName || 'CuraBridge Clinic'}
                              {doc.clinicAddress ? ` • ${doc.clinicAddress}` : ''}
                            </span>
                          </p>
                          <div className="flex flex-wrap items-center gap-3 text-xs pt-1">
                            <span className="flex items-center gap-1 font-bold text-amber-600 dark:text-amber-400">
                              <Star className="w-3.5 h-3.5 fill-current" aria-hidden="true" />{' '}
                              {doc.reviewCount > 0 ? doc.averageRating.toFixed(1) : 'New'}
                              <span className="text-slate-400 font-normal">({doc.reviewCount})</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-full text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              <Video className="w-3 h-3 text-[#14533C] dark:text-emerald-400" aria-hidden="true" /> Video &amp; Clinic
                            </span>
                            {debouncedQuery.trim() && doc.scores && doc.scores.hybridScore > 0.15 && (
                              <span className="inline-flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300 px-2.5 py-0.5 rounded-full text-[11px] font-semibold">
                                <Sparkles className="w-3 h-3" aria-hidden="true" />
                                {Math.min(99, Math.max(50, Math.round(doc.scores.hybridScore * 100)))}% Match
                              </span>
                            )}
                          </div>
                          {doc.highlights && doc.highlights.length > 0 && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                              Matched: {renderSafeHighlight(doc.highlights[0])}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="w-full sm:w-auto flex sm:flex-col items-center sm:items-end justify-between gap-3 pt-4 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800 shrink-0">
                        <div className="sm:text-right">
                          <span className="text-[11px] text-slate-400 block uppercase tracking-wider font-semibold">
                            {t.doctors.fee}
                          </span>
                          <span className="font-display text-xl font-extrabold text-[#132238] dark:text-white tabular-nums">
                            {formatPaise(doc.consultationFeePaise)}
                          </span>
                        </div>

                        <div className="text-xs font-medium text-[#14533C] dark:text-emerald-400 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {doc.nextAvailableSlot
                              ? formatIstDateTime(doc.nextAvailableSlot)
                              : 'Check schedule'}
                          </span>
                        </div>

                        <Link
                          href={`/doctors/${doc.id}`}
                          className={buttonClasses({
                            variant: 'primary',
                            size: 'md',
                            className: 'rounded-full px-5',
                          })}
                        >
                          <span>{t.doctors.bookSlot}</span>
                          <ChevronRight className="w-4 h-4" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {pagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-4 border-t border-[#e3ece7] dark:border-slate-800">
                  <Button
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                    <span>Previous</span>
                  </Button>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    disabled={page >= pagination.totalPages}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  >
                    <span>Next Page</span>
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function DoctorsPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-sm text-slate-500">Loading verified doctors...</div>}>
      <DoctorsListContent />
    </Suspense>
  );
}
