'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTheme } from 'next-themes';
import { useI18n, type Locale } from '@/lib/i18n';
import { fetchApi, formatIstTime, markNotificationRead, markAllNotificationsRead } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { useToast } from '@/components/toast';
import { BrandLogo } from '@/components/brand-logo';
import { SearchCommandDialog } from '@/components/search-command-dialog';
import {
  Activity,
  ShieldAlert,
  Calendar,
  Stethoscope,
  User,
  Moon,
  Sun,
  Globe,
  LogOut,
  Bell,
  CheckCheck,
  Menu,
  X,
  Search,
} from 'lucide-react';

export function Navbar() {
  const { t, locale, setLocale } = useI18n();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { user, logout } = useAuth();
  const toast = useToast();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
    setIsMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape' && isNotifOpen) {
        setIsNotifOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isNotifOpen]);

  const isDark = mounted && resolvedTheme === 'dark';

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setIsNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const notifsQuery = useQuery({
    queryKey: ['my-notifications', user?.id],
    queryFn: () =>
      fetchApi<
        Array<{
          id: string;
          type: string;
          title: string;
          body: string;
          isRead: boolean;
          createdAt: string;
        }>
      >('/notifications'),
    enabled: !!user,
    refetchInterval: 20000,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-notifications'] });
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Unable to mark notification as read');
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: () => markAllNotificationsRead(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-notifications'] });
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Unable to mark all notifications as read');
    },
  });

  const notifications = notifsQuery.data || [];
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleLogout = async () => {
    await logout();
  };

  const navLinks = [
    { href: '/doctors', label: t.nav.findDoctors, icon: Stethoscope, roles: ['PATIENT', 'DOCTOR', 'ADMIN', 'DRIVER', undefined] },
    { href: '/emergency', label: t.nav.emergency, icon: ShieldAlert, highlight: true, roles: ['PATIENT', 'DOCTOR', 'ADMIN', 'DRIVER', undefined] },
    { href: '/appointments', label: t.nav.myAppointments, icon: Calendar, roles: ['PATIENT'] },
    { href: '/passport', label: t.nav.passport, icon: User, roles: ['PATIENT'] },
    { href: '/doctor/dashboard', label: t.nav.doctorPortal, icon: Activity, roles: ['DOCTOR'] },
    { href: '/driver', label: t.nav.driverPortal, icon: ShieldAlert, roles: ['DRIVER'] },
    { href: '/admin', label: t.nav.adminPortal, icon: User, roles: ['ADMIN'] },
  ].filter((link) => link.roles.includes(user?.role));

  return (
    <header className="sticky top-0 z-40 w-full border-b border-[#E3ECE7] dark:border-emerald-950/80 bg-white/95 dark:bg-[#091310]/95 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Brand */}
        <Link href="/" className="shrink-0 hover:opacity-90 transition-opacity">
          <BrandLogo size="md" />
        </Link>

        {/* Desktop Clean Nav */}
        <nav
          className="hidden md:flex items-center gap-1"
          aria-label="Main Navigation"
        >
          {navLinks.map((link) => {
            const Icon = link.icon;
            const isActive = pathname === link.href || (link.href !== '/' && pathname.startsWith(link.href + '/'));
            if (link.highlight) {
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-all ${
                    isActive
                      ? 'bg-rose-600 text-white shadow-sm'
                      : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  <span>{link.label}</span>
                </Link>
              );
            }
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive ? 'page' : undefined}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-[#146C43] dark:text-emerald-300 font-semibold underline decoration-emerald-500/60 underline-offset-4'
                    : 'text-[#52637A] dark:text-slate-300 hover:text-[#132238] dark:hover:text-white hover:bg-[#F6FAF8] dark:hover:bg-emerald-950/40'
                }`}
              >
                <Icon className="w-4 h-4 opacity-80" aria-hidden="true" />
                <span>{link.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Quick Search Palette Trigger */}
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            title="Quick search (⌘K)"
            aria-keyshortcuts="Meta+K Control+K"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100/90 dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 border border-slate-200/70 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 transition-colors"
          >
            <Search className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            <span className="sr-only lg:not-sr-only">Search</span>
            <kbd
              aria-hidden="true"
              className="text-[10px] font-mono text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700 rounded px-1"
            >
              ⌘K
            </kbd>
          </button>
          {/* Language Selector */}
          <div className="relative flex items-center bg-slate-100/90 dark:bg-slate-900 rounded-full px-2 py-1 text-xs font-medium border border-slate-200/60 dark:border-slate-800">
            <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="bg-transparent border-none py-0.5 pl-1 pr-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
              aria-label="Select Language"
            >
              <option value="en" className="dark:bg-slate-900">EN</option>
              <option value="hi" className="dark:bg-slate-900">हिन्दी</option>
              <option value="bn" className="dark:bg-slate-900">বাংলা</option>
            </select>
          </div>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 border border-transparent hover:border-slate-200 dark:hover:border-slate-800 transition-colors"
            aria-label="Toggle Dark Mode"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" /> : <Moon className="w-4 h-4 text-slate-600" aria-hidden="true" />}
          </button>

          {/* Notifications Bell */}
          {user && (
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setIsNotifOpen((prev) => !prev)}
                className="relative p-2 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
                aria-label="Notifications"
                aria-expanded={isNotifOpen}
                aria-controls="notif-popover"
                title="Notifications"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full bg-rose-500 text-[9px] font-extrabold text-white ring-2 ring-white dark:ring-slate-950">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {isNotifOpen && (
                <div
                  id="notif-popover"
                  className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] sm:w-96 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden z-50 animate-slide-down-fade"
                >
                  <div className="flex items-center justify-between p-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">Notifications</span>
                      {unreadCount > 0 && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-[#14533C] dark:text-emerald-300">
                          {unreadCount} new
                        </span>
                      )}
                    </div>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => markAllReadMutation.mutate()}
                        className="no-touch-target text-[11px] font-semibold text-[#14533C] dark:text-emerald-400 hover:underline flex items-center gap-1"
                      >
                        <CheckCheck className="w-3 h-3" aria-hidden="true" />
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
                    {notifications.length > 0 ? (
                      notifications.map((notif) => (
                        <button
                          key={notif.id}
                          type="button"
                          onClick={() => {
                            if (!notif.isRead) markReadMutation.mutate(notif.id);
                          }}
                          className={`w-full p-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                            !notif.isRead ? 'bg-emerald-50/50 dark:bg-emerald-950/20' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className={`text-xs ${!notif.isRead ? 'font-bold text-slate-900 dark:text-white' : 'font-medium text-slate-700 dark:text-slate-300'}`}>
                              {notif.title}
                            </p>
                            {!notif.isRead && (
                              <span className="w-2 h-2 rounded-full bg-[#198754] flex-shrink-0 mt-1" />
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {notif.body}
                          </p>
                          <span className="text-[10px] text-slate-400 mt-1 block">
                            {formatIstTime(notif.createdAt)}
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="p-8 text-center text-xs text-slate-400">
                        No notifications yet
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* User Auth Info */}
          {user ? (
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-800">
              <span className="text-xs font-semibold px-2.5 py-1 bg-slate-100 dark:bg-slate-900 rounded-full text-slate-700 dark:text-slate-300 border border-slate-200/70 dark:border-slate-800">
                {user.name.split(' ')[0]} <span className="text-[#14533C] dark:text-emerald-400">• {user.role}</span>
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="p-1.5 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <Link
              href="/auth/login"
              className="px-4 py-2 rounded-full text-xs font-bold bg-[#14533C] hover:bg-[#0F3F2D] dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white shadow-sm transition-colors"
            >
              {t.nav.login}
            </Link>
          )}

          {/* Mobile Menu Toggle Button */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen((prev) => !prev)}
            className="md:hidden p-2 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
            aria-label="Toggle Navigation Menu"
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" aria-hidden="true" /> : <Menu className="w-5 h-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Mobile Nav Drawer */}
      {isMobileMenuOpen && (
        <nav
          className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 pt-2 pb-4 space-y-1 shadow-xl animate-slide-down-fade"
          aria-label="Mobile Navigation"
        >
          {navLinks.map((link) => {
            const Icon = link.icon;
            const isActive = pathname === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => setIsMobileMenuOpen(false)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-[#14533C] dark:text-emerald-300 font-semibold'
                    : link.highlight
                      ? 'text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span>{link.label}</span>
              </Link>
            );
          })}
        </nav>
      )}
      <SearchCommandDialog open={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
    </header>
  );
}
