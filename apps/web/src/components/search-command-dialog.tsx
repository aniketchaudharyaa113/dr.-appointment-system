'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { fetchApi } from '@/lib/api';
import { Search, X, Stethoscope, Sparkles, BookOpen, ArrowRight } from 'lucide-react';

interface SuggestionsResponse {
  query: string;
  symptoms: Array<{ symptom: string; specialty: string }>;
  specialties: string[];
  doctors: Array<{ id: string; name: string; specialty: string }>;
}

interface KnowledgeResponse {
  results: Array<{
    id: string;
    source: string;
    title: string;
    excerpt: string;
  }>;
}

interface SearchCommandDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Native modal `<dialog>` Quick Search Palette powered by PostgreSQL pgvector,
 * tsvector/pg_trgm autocomplete, and optional Elasticsearch Lucene index.
 */
export function SearchCommandDialog({ open, onClose }: SearchCommandDialogProps) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionsResponse | null>(null);
  const [knowledge, setKnowledge] = useState<KnowledgeResponse['results']>([]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      setTimeout(() => inputRef.current?.focus(), 20);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Progressive enhancement: click-outside light dismiss even when `closedby` is missing
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        onClose();
      }
      pressedOutside = false;
    };
    const onDialogClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    dialog.addEventListener('close', onDialogClose);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
      dialog.removeEventListener('close', onDialogClose);
    };
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions(null);
      setKnowledge([]);
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const [sug, kn] = await Promise.all([
          fetchApi<SuggestionsResponse>(`/search/suggestions?q=${encodeURIComponent(trimmed)}&limit=6`),
          fetchApi<KnowledgeResponse>(`/search/knowledge?q=${encodeURIComponent(trimmed)}&limit=2`),
        ]);
        setSuggestions(sug);
        setKnowledge(kn.results || []);
      } catch {
        setSuggestions(null);
      } finally {
        setLoading(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [query, open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    onClose();
    router.push(trimmed ? `/doctors?q=${encodeURIComponent(trimmed)}` : '/doctors');
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="w-[min(92dvw,40rem)] max-h-[82dvh] p-0 rounded-3xl bg-white dark:bg-[#10201A] border border-[#DDEAE3] dark:border-emerald-900/70 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm overflow-hidden"
    >
      <div className="p-4 sm:p-5 border-b border-slate-200/80 dark:border-emerald-950 flex items-center justify-between gap-3">
        <div>
          <h2 id={titleId} className="text-sm font-bold text-[#132238] dark:text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>Semantic Care &amp; Specialist Search</span>
          </h2>
          <p className="text-[11px] text-[#52637A] dark:text-slate-400">
            Powered by PostgreSQL pgvector HNSW + Elasticsearch / Lucene
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close search dialog"
          className="p-2 rounded-full text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-emerald-950/60 transition-colors"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <search className="p-4 border-b border-slate-100 dark:border-emerald-950/60">
        <form onSubmit={handleSubmit} method="GET" action="/doctors" className="flex items-center gap-2">
          <label htmlFor="cmd-search-input" className="visually-hidden">
            Search symptoms, doctors, specialties, or medical protocols
          </label>
          <div className="flex-1 flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-[#091310] border border-slate-200 dark:border-emerald-900/70 focus-within:ring-2 focus-within:ring-emerald-600">
            <Search className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <input
              ref={inputRef}
              id="cmd-search-input"
              name="q"
              type="search"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Try 'chest pain', 'skin rash', 'Dr. Subhash', or 'Cardiology'..."
              className="w-full bg-transparent text-sm text-[#132238] dark:text-white placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2.5 rounded-2xl bg-[#14533C] hover:bg-[#0F3F2D] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-bold transition-colors shrink-0"
          >
            Search
          </button>
        </form>
      </search>

      <div className="p-4 max-h-[54dvh] overflow-y-auto space-y-4">
        {loading && (
          <p className="text-xs text-slate-400 px-1">Searching vector &amp; indexed records...</p>
        )}

        {!query.trim() && (
          <div className="space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Popular Semantic Searches
            </span>
            <div className="flex flex-wrap gap-2">
              {['chest pain', 'skin rash', 'child fever', 'Cardiology', 'Dermatology', 'General Medicine'].map(
                (chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setQuery(chip)}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/70 hover:border-emerald-500 transition-colors"
                  >
                    {chip}
                  </button>
                ),
              )}
            </div>
          </div>
        )}

        {suggestions && suggestions.symptoms.length > 0 && (
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Symptom-to-Specialist Matches
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {suggestions.symptoms.map((item) => (
                <Link
                  key={`${item.symptom}-${item.specialty}`}
                  href={`/doctors?q=${encodeURIComponent(item.symptom)}&specialty=${encodeURIComponent(item.specialty)}`}
                  onClick={onClose}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-[#091310] hover:bg-emerald-50 dark:hover:bg-emerald-950/50 border border-slate-200/70 dark:border-emerald-900/60 text-xs transition-colors"
                >
                  <span className="font-semibold text-[#132238] dark:text-white capitalize">
                    {item.symptom}
                  </span>
                  <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold">
                    {item.specialty} →
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {suggestions && suggestions.doctors.length > 0 && (
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Verified Specialists
            </span>
            <div className="space-y-1.5">
              {suggestions.doctors.map((doc) => (
                <Link
                  key={doc.id}
                  href={`/doctors/${doc.id}`}
                  onClick={onClose}
                  className="flex items-center justify-between p-3 rounded-xl bg-white dark:bg-[#091310] hover:border-emerald-500 border border-slate-200/80 dark:border-emerald-900/70 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Stethoscope className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="text-xs font-bold text-[#132238] dark:text-white">{doc.name}</p>
                      <p className="text-[11px] text-slate-500">{doc.specialty}</p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </div>
        )}

        {knowledge.length > 0 && (
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Clinical Guidance (pgvector RAG)
            </span>
            <div className="space-y-2">
              {knowledge.map((k) => (
                <div
                  key={k.id}
                  className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-900/60 space-y-1"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                    <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{k.title}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {k.excerpt}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
