'use client';

import React, { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { gsap, useGSAP, isReducedMotion } from '@/lib/gsap';
import { HeroOrbitalHub } from '@/components/home/hero-orbital-hub';
import { ServicesShowcase } from '@/components/home/services-showcase';
import {
  EmergencyCardSpotlight,
  InsidePlatformShowcase,
  DualComparisonAndSteps,
  BuiltAroundTimeAndDirectory,
} from '@/components/home/landing-sections';
import {
  Search,
  Stethoscope,
  Heart,
  Baby,
  Sparkles,
  Brain,
  Ambulance,
  ShieldCheck,
  Video,
  Clock,
} from 'lucide-react';
import { buttonClasses } from '@/components/ui/button';

const SEARCH_TABS = [
  { id: 'All', label: 'All', icon: Search, specialty: '' },
  { id: 'General', label: 'General', icon: Stethoscope, specialty: 'General Medicine' },
  { id: 'Cardiology', label: 'Cardiology', icon: Heart, specialty: 'Cardiology' },
  { id: 'Pediatrics', label: 'Pediatrics', icon: Baby, specialty: 'Pediatrics' },
  { id: 'Dermatology', label: 'Skin & Care', icon: Sparkles, specialty: 'Dermatology' },
  { id: 'Neurology', label: 'Neurology', icon: Brain, specialty: 'Neurology' },
];

export default function HomePage() {
  const { t } = useI18n();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('All');
  const [symptomQuery, setSymptomQuery] = useState('');

  const pageRef = useRef<HTMLDivElement>(null);
  const heroLeftRef = useRef<HTMLDivElement>(null);

  const doctorsCountQuery = useQuery<{ pagination?: { total?: number } }>({
    queryKey: ['home-doctors-count'],
    queryFn: () => fetchApi('/doctors?limit=1'),
    staleTime: 60_000,
    retry: false,
  });
  const liveDoctorTotal = doctorsCountQuery.data?.pagination?.total;

  useGSAP(
    () => {
      if (isReducedMotion() || !heroLeftRef.current) return;
      const items = heroLeftRef.current.querySelectorAll('.hero-stagger');
      if (items.length > 0) {
        gsap.fromTo(
          items,
          { y: 12, opacity: 0.94 },
          {
            y: 0,
            opacity: 1,
            duration: 0.5,
            stagger: 0.05,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
          },
        );
      }
    },
    { scope: pageRef },
  );

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    const selectedTab = SEARCH_TABS.find((item) => item.id === activeTab);
    if (selectedTab?.specialty) {
      params.set('specialty', selectedTab.specialty);
    }
    if (symptomQuery.trim()) {
      params.set('q', symptomQuery.trim());
    }
    const qs = params.toString();
    router.push(qs ? `/doctors?${qs}` : '/doctors');
  };

  return (
    <div ref={pageRef}>
      {/* Hero Section */}
      <section className="relative bg-clinical-grid pt-10 pb-16 sm:pt-14 sm:pb-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            {/* Left Column */}
            <div ref={heroLeftRef} className="lg:col-span-6 space-y-7 text-center lg:text-left">
              <div className="hero-stagger inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200/80 dark:border-emerald-800/70 text-[#146C43] dark:text-emerald-300 text-xs font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                <span>Doctors · Live Video · Health Passport · EMS — one app</span>
              </div>

              <h1
                className="hero-stagger font-display font-extrabold tracking-tight text-[#132238] dark:text-white leading-[1.06]"
                style={{ fontSize: 'clamp(2.4rem, 1.5rem + 2.8vw, 3.85rem)' }}
              >
                Your health,
                <br />
                <span className="text-[#22A06B] dark:text-emerald-400">one tap away.</span>
              </h1>

              <p className="hero-stagger text-sm sm:text-base text-[#52637A] dark:text-slate-300 max-w-xl mx-auto lg:mx-0 leading-relaxed">
                {t.hero.subtitle}
              </p>

              {/* Integrated Tabbed Search Card */}
              <div className="hero-stagger p-3 rounded-3xl bg-white dark:bg-[#12221C] border border-[#E3ECE7] dark:border-emerald-900/70 shadow-[0_14px_40px_-14px_rgba(19,34,56,0.12)] max-w-xl mx-auto lg:mx-0 space-y-3">
                <div className="flex flex-wrap items-center gap-1.5 px-1">
                  {SEARCH_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        className={`no-touch-target inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#14533C] text-white shadow-sm'
                            : 'text-[#52637A] dark:text-slate-300 hover:bg-[#F4FAF7] dark:hover:bg-[#182E25]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <form
                  onSubmit={handleSearch}
                  className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 border-t border-[#EDF3EF] dark:border-emerald-950/80"
                >
                  <label htmlFor="hero-symptom-search" className="visually-hidden">
                    Search doctors, specialties, or symptoms
                  </label>
                  <div className="flex items-center flex-1 px-2">
                    <Search className="w-4 h-4 text-[#52637A] shrink-0" aria-hidden="true" />
                    <input
                      id="hero-symptom-search"
                      type="text"
                      value={symptomQuery}
                      onChange={(e) => setSymptomQuery(e.target.value)}
                      placeholder={t.hero.searchPlaceholder}
                      className="w-full bg-transparent border-none px-2.5 py-2 text-xs sm:text-sm text-[#132238] dark:text-white placeholder-[#7B8B9E] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 px-1">
                    <button
                      type="submit"
                      className={buttonClasses({
                        variant: 'primary',
                        size: 'md',
                        className: 'w-full sm:w-auto px-5',
                      })}
                    >
                      {t.hero.searchButton}
                    </button>
                  </div>
                </form>
              </div>

              {/* Honest Live Count & Clinical Facts (no fabricated metrics) */}
              <div className="hero-stagger space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-4 sm:gap-8">
                  <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#132238] dark:text-white">
                    <ShieldCheck className="w-4 h-4 text-[#198754] shrink-0" aria-hidden="true" />
                    <span>
                      {typeof liveDoctorTotal === 'number' && liveDoctorTotal > 0
                        ? `${liveDoctorTotal} ${t.hero.factVerified}`
                        : t.hero.factVerified}
                    </span>
                  </div>
                  <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#132238] dark:text-white">
                    <Video className="w-4 h-4 text-[#198754] shrink-0" aria-hidden="true" />
                    <span>{t.hero.factModes}</span>
                  </div>
                  <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#132238] dark:text-white">
                    <Clock className="w-4 h-4 text-[#198754] shrink-0" aria-hidden="true" />
                    <span>{t.hero.factResponse}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-4 text-[11px] text-[#52637A] dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                    Live on CuraBridge · real-time doctor availability &amp; instant holds
                  </span>
                  <Link
                    href="/emergency"
                    className="no-touch-target inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 transition-colors"
                  >
                    <Ambulance className="w-3.5 h-3.5" aria-hidden="true" />
                    Emergency SOS (112)
                  </Link>
                </div>
              </div>
            </div>

            {/* Right Column: Clean Orbital Care Hub */}
            <div className="lg:col-span-6">
              <HeroOrbitalHub />
            </div>
          </div>
        </div>
      </section>

      <ServicesShowcase />
      <EmergencyCardSpotlight />
      <InsidePlatformShowcase />
      <DualComparisonAndSteps />
      <BuiltAroundTimeAndDirectory />
    </div>
  );
}
