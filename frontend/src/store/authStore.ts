import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { useNoteStore } from './noteStore';
import { useLedgerStore } from './ledgerStore';
import { useEmiStore } from './emiStore';
import { useSyncStore } from './syncStore';
import {
  getInitialFallbackApiBaseUrl,
  handleRuntimeBackendFailure,
  setBackendSwitchListener,
} from '@/services/backendConfig';

export const api = axios.create({
  baseURL: getInitialFallbackApiBaseUrl(),
  timeout: 15000,
});

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _isFallbackRetry?: boolean;
}

export interface User {
  id: string;
  name: string;
  emailOrPhone: string;
  profilePictureUrl?: string;
}

interface AuthState {
  isAuthenticated: boolean;
  user: User | null;
  token: string | null;
  deviceId: string;
  login: (token: string, user: User) => void;
  logout: () => void;
  updateUser: (user: User) => void;
  ensureDeviceId: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      isAuthenticated: false,
      user: null,
      token: null,
      deviceId: '',
      ensureDeviceId: () => {
        if (!get().deviceId) {
          set({ deviceId: Crypto.randomUUID() });
        }
      },
      login: (token, user) => {
        // Automatically set token for all subsequent axios requests
        api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
        set({ isAuthenticated: true, user, token });
      },
      logout: () => {
        delete api.defaults.headers.common['Authorization'];
        set({ isAuthenticated: false, user: null, token: null });
        
        // Clear all local user data to prevent cross-account pollution
        useNoteStore.setState({ folders: [], notes: [] });
        useLedgerStore.setState({ folders: [], ledgers: [] });
        useEmiStore.setState({ folders: [], emis: [] });
        useSyncStore.setState({ syncStatus: 'idle', lastSyncTime: null });
      },
      updateUser: (user) => set({ user }),
    }),
    {
      name: 'auth-storage',
      storage: createJSONStorage(() => AsyncStorage),
      onRehydrateStorage: () => (state) => {
        if (state) {
          if (!state.deviceId) {
            state.deviceId = Crypto.randomUUID();
          }
          if (state.token) {
            api.defaults.headers.common['Authorization'] = `Bearer ${state.token}`;
          }
        }
      },
    }
  )
);

// Keep centralized API client synced with resolved backend & handle dynamic switches
setBackendSwitchListener(async (newApiBaseUrl, previousApiBaseUrl) => {
  api.defaults.baseURL = newApiBaseUrl;

  if (previousApiBaseUrl && previousApiBaseUrl !== newApiBaseUrl) {
    const authState = useAuthStore.getState();
    if (authState.isAuthenticated && authState.token) {
      try {
        const syncResponse = await api.get('/sync');
        const cloudData = syncResponse.data?.data;
        if (cloudData) {
          if (cloudData.notes) useNoteStore.setState(cloudData.notes);
          if (cloudData.ledgers) useLedgerStore.setState(cloudData.ledgers);
          if (cloudData.emis) useEmiStore.setState(cloudData.emis);
        }
        useSyncStore.getState().setSyncStatus('success', new Date().toISOString());
      } catch (error: any) {
        if (error?.response?.status === 401) {
          useAuthStore.getState().logout();
        }
      }
    }
  }
});

// Automatic runtime fallback on network/gateway errors & auth recovery on 401
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined;
    const status = error.response?.status;
    const url = originalRequest?.url || '';

    const isAuthEndpoint = url.includes('/auth/login') || url.includes('/auth/register');
    if (status === 401 && !isAuthEndpoint && useAuthStore.getState().isAuthenticated) {
      useAuthStore.getState().logout();
      return Promise.reject(error);
    }

    const isNetworkOrGatewayError =
      !error.response ||
      error.code === 'ECONNABORTED' ||
      status === 502 ||
      status === 503 ||
      status === 504;

    if (originalRequest && !originalRequest._isFallbackRetry && isNetworkOrGatewayError) {
      const resolution = await handleRuntimeBackendFailure();
      if (resolution?.connected && resolution.switched) {
        originalRequest._isFallbackRetry = true;
        originalRequest.baseURL = resolution.apiBaseUrl;
        return api(originalRequest);
      }
    }

    return Promise.reject(error);
  }
);
