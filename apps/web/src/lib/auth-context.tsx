'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  API_URL,
  fetchApi,
  getAuthToken,
  setAuthToken,
  setCurrentUser,
  refreshAccessToken,
  refreshAccessTokenDetailed,
  type UserSession,
} from './api';
import { disconnectAllSockets } from './socket-registry';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: 'PATIENT' | 'DOCTOR' | 'ADMIN' | 'DRIVER';
  doctorProfile?: any;
  driverProfile?: any;
  token?: string;
}

export interface RegisterResult {
  pendingVerification?: boolean;
  message?: string;
  user?: AuthUser;
}

export interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (payload: Record<string, any>) => Promise<RegisterResult>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const fetchUserProfile = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const profile = await fetchApi<AuthUser>('/auth/me');
      const token = getAuthToken() || undefined;
      const fullProfile = { ...profile, token };
      setUser(fullProfile);
      setCurrentUser({
        id: profile.id,
        name: profile.name,
        email: profile.email,
        role: profile.role,
        token,
      });
      return fullProfile;
    } catch {
      setUser(null);
      setCurrentUser(null);
      return null;
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const { token, outcome } = await refreshAccessTokenDetailed();
      if (token) {
        setAuthToken(token);
        await fetchUserProfile();
      } else if (outcome === 'unauthenticated') {
        setUser(null);
        setCurrentUser(null);
      }
    } catch {
      // Preserve existing user state on unexpected transient error
    }
  }, [fetchUserProfile]);

  const logout = useCallback(async () => {
    try {
      await fetchApi('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({}),
      }).catch(() => {
        // Ignore network failure during logout
      });
    } finally {
      setAuthToken(null);
      setCurrentUser(null);
      setUser(null);
      disconnectAllSockets();
      queryClient.clear();
      if (typeof window !== 'undefined') {
        window.location.href = '/auth/login';
      }
    }
  }, [queryClient]);

  const login = useCallback(
    async (email: string, password: string): Promise<AuthUser> => {
      const res = await fetchApi<{
        user: { id: string; email: string; name: string; role: UserSession['role'] };
        accessToken: string;
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      setAuthToken(res.accessToken);
      const profile = await fetchUserProfile();
      if (!profile) {
        throw new Error('Failed to load user profile after login');
      }
      return profile;
    },
    [fetchUserProfile],
  );

  const register = useCallback(
    async (payload: Record<string, any>): Promise<RegisterResult> => {
      const res = await fetchApi<{
        pendingVerification?: boolean;
        message?: string;
        user?: { id: string; email: string; name: string; role: UserSession['role'] };
        accessToken?: string;
      }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (!res.accessToken) {
        return {
          pendingVerification: true,
          message:
            res.message ||
            'Registration successful. Please verify your email address before signing in.',
          user: res.user
            ? {
                id: res.user.id,
                name: res.user.name,
                email: res.user.email,
                role: res.user.role,
              }
            : undefined,
        };
      }

      setAuthToken(res.accessToken);
      const profile = await fetchUserProfile();
      if (profile) return { user: profile };

      if (res.user) {
        const fallbackUser: AuthUser = {
          id: res.user.id,
          name: res.user.name,
          email: res.user.email,
          role: res.user.role,
          token: res.accessToken,
        };
        setUser(fallbackUser);
        setCurrentUser(fallbackUser);
        return { user: fallbackUser };
      }
      return { pendingVerification: true, message: res.message };
    },
    [fetchUserProfile],
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const sessionRes = await fetch(`${API_URL}/auth/session`, {
          credentials: 'include',
        }).catch(() => null);
        if (sessionRes?.ok) {
          const sessionData = await sessionRes.json().catch(() => null);
          if (sessionData && sessionData.hasSession === false) {
            return;
          }
        }
        const token = await refreshAccessToken();
        if (token && mounted) {
          setAuthToken(token);
          await fetchUserProfile();
        }
      } catch {
        if (mounted) {
          setUser(null);
          setCurrentUser(null);
        }
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, [fetchUserProfile]);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isLoading,
      login,
      register,
      logout,
      refresh,
    }),
    [user, isLoading, login, register, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
