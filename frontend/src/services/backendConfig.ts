import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';

export const REMOTE_CONFIG_URL =
  'https://raw.githubusercontent.com/sureshreddy1485/WealthifyPro/main/backend-config.json';

const STORAGE_KEY = 'wealthify_backend_config_v1';
const GITHUB_TIMEOUT_MS = 8000;
const HEALTH_CHECK_TIMEOUT_MS = 10000;
const FOREGROUND_REFRESH_COOLDOWN_MS = 30000;
const RUNTIME_FALLBACK_COOLDOWN_MS = 15000;

const RAW_ENV_BACKEND_URL =
  process.env.EXPO_PUBLIC_API_URL || 'https://wealthifypro.onrender.com';

export type ConfigSource = 'github' | 'cache' | 'env';

export interface RemoteBackendConfig {
  api_base_url: string;
  config_version: number;
}

export interface CachedBackendConfig {
  api_base_url: string;
  config_version: number;
  fetched_at: string;
}

export interface BackendResolutionResult {
  connected: boolean;
  source: ConfigSource | null;
  originUrl: string;
  apiBaseUrl: string;
  configVersion: number;
  switched: boolean;
  error?: string;
}

interface NormalizedUrl {
  originUrl: string;
  apiBaseUrl: string;
}

type BackendSwitchListener = (newApiBaseUrl: string, previousApiBaseUrl: string | null) => Promise<void> | void;

let activeApiBaseUrl: string | null = null;
let lastResolvedAt = 0;
let lastRuntimeFallbackAt = 0;
let inFlightResolution: Promise<BackendResolutionResult> | null = null;
let switchListener: BackendSwitchListener | null = null;

function devLog(message: string, ...args: unknown[]) {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.log(`[BackendConfig] ${message}`, ...args);
  }
}

function devWarn(message: string, ...args: unknown[]) {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(`[BackendConfig] ${message}`, ...args);
  }
}

/**
 * Validates and normalizes a backend base URL.
 * Enforces HTTPS in production builds; allows HTTP only in __DEV__ for local testing.
 */
export function validateAndNormalizeBaseUrl(
  rawUrl: unknown,
  allowHttp = typeof __DEV__ !== 'undefined' && __DEV__
): NormalizedUrl | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isHttp = parsed.protocol === 'http:';

    if (!isHttps && !(allowHttp && isHttp)) {
      return null;
    }
    if (!parsed.host) {
      return null;
    }

    let cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (cleanPath.toLowerCase().endsWith('/api')) {
      cleanPath = cleanPath.slice(0, -4);
    }

    const originUrl = `${parsed.protocol}//${parsed.host}${cleanPath}`;
    const apiBaseUrl = `${originUrl}/api`;
    return { originUrl, apiBaseUrl };
  } catch {
    return null;
  }
}

export function getEnvFallbackNormalized(): NormalizedUrl {
  const normalized = validateAndNormalizeBaseUrl(RAW_ENV_BACKEND_URL, true);
  if (normalized) return normalized;
  return {
    originUrl: 'https://wealthifypro.onrender.com',
    apiBaseUrl: 'https://wealthifypro.onrender.com/api',
  };
}

export function getInitialFallbackApiBaseUrl(): string {
  return getEnvFallbackNormalized().apiBaseUrl;
}

export function getActiveApiBaseUrl(): string {
  return activeApiBaseUrl || getInitialFallbackApiBaseUrl();
}

export function setBackendSwitchListener(listener: BackendSwitchListener | null) {
  switchListener = listener;
}

export function parseRemoteConfig(payload: unknown): {
  originUrl: string;
  apiBaseUrl: string;
  configVersion: number;
} | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const normalized = validateAndNormalizeBaseUrl(record.api_base_url);
  if (!normalized) {
    return null;
  }

  const version = record.config_version;
  if (typeof version !== 'number' || !Number.isFinite(version) || version < 1) {
    return null;
  }

  return {
    originUrl: normalized.originUrl,
    apiBaseUrl: normalized.apiBaseUrl,
    configVersion: version,
  };
}

export async function readCachedConfig(): Promise<CachedBackendConfig | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const valid = parseRemoteConfig(parsed);
    if (!valid) {
      devWarn('Cached backend configuration is invalid; ignoring');
      return null;
    }
    const record = parsed as Record<string, unknown>;
    return {
      api_base_url: valid.originUrl,
      config_version: valid.configVersion,
      fetched_at: typeof record.fetched_at === 'string' ? record.fetched_at : new Date(0).toISOString(),
    };
  } catch (error) {
    devWarn('Failed to read cached backend configuration', error);
    return null;
  }
}

async function writeCachedConfig(originUrl: string, configVersion: number): Promise<void> {
  try {
    const entry: CachedBackendConfig = {
      api_base_url: originUrl,
      config_version: configVersion,
      fetched_at: new Date().toISOString(),
    };
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
    devLog(`Cached validated backend config: ${originUrl} (v${configVersion})`);
  } catch (error) {
    devWarn('Failed to persist cached backend configuration', error);
  }
}

export async function checkBackendHealth(apiBaseUrl: string): Promise<boolean> {
  try {
    const response = await axios.get(`${apiBaseUrl}/`, {
      timeout: HEALTH_CHECK_TIMEOUT_MS,
      headers: { 'Cache-Control': 'no-cache' },
    });
    const healthy = response.status >= 200 && response.status < 300;
    devLog(`Health check ${healthy ? 'passed' : 'failed'} for ${apiBaseUrl} (status ${response.status})`);
    return healthy;
  } catch (error: any) {
    devWarn(`Health check failed for ${apiBaseUrl}:`, error?.message || 'Unknown error');
    return false;
  }
}

async function fetchRemoteConfigFromGitHub(): Promise<{
  originUrl: string;
  apiBaseUrl: string;
  configVersion: number;
} | null> {
  try {
    const cacheBustedUrl = `${REMOTE_CONFIG_URL}?t=${Date.now()}`;
    const response = await axios.get(cacheBustedUrl, {
      timeout: GITHUB_TIMEOUT_MS,
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });

    const parsed = parseRemoteConfig(response.data);
    if (!parsed) {
      devWarn('GitHub remote config validation failed: invalid JSON or api_base_url');
      return null;
    }

    devLog(`Fetched valid GitHub remote config: ${parsed.originUrl} (v${parsed.configVersion})`);
    return parsed;
  } catch (error: any) {
    devWarn('Failed to fetch GitHub remote config:', error?.message || 'Network error');
    return null;
  }
}

async function applyResolvedBackend(
  apiBaseUrl: string,
  source: ConfigSource
): Promise<boolean> {
  const previous = activeApiBaseUrl;
  const switched = previous !== null && previous !== apiBaseUrl;
  activeApiBaseUrl = apiBaseUrl;
  lastResolvedAt = Date.now();

  devLog(`Selected backend source: ${source} -> ${apiBaseUrl}${switched ? ` (switched from ${previous})` : ''}`);

  if (switchListener && (switched || previous === null)) {
    try {
      await switchListener(apiBaseUrl, previous);
    } catch (error) {
      devWarn('Backend switch listener error:', error);
    }
  }

  return switched;
}

/**
 * Resolves the active backend using priority:
 * 1. GitHub remote configuration
 * 2. Last validated cached configuration
 * 3. Frontend .env fallback
 */
export async function resolveBackendConfig(options?: {
  forceRefresh?: boolean;
}): Promise<BackendResolutionResult> {
  const forceRefresh = options?.forceRefresh ?? false;

  if (
    !forceRefresh &&
    activeApiBaseUrl &&
    Date.now() - lastResolvedAt < FOREGROUND_REFRESH_COOLDOWN_MS
  ) {
    return {
      connected: true,
      source: 'cache',
      originUrl: activeApiBaseUrl.replace(/\/api$/, ''),
      apiBaseUrl: activeApiBaseUrl,
      configVersion: 0,
      switched: false,
    };
  }

  if (inFlightResolution) {
    return inFlightResolution;
  }

  inFlightResolution = (async (): Promise<BackendResolutionResult> => {
    const testedUrls = new Set<string>();

    // 1. GitHub remote configuration
    const remote = await fetchRemoteConfigFromGitHub();
    if (remote) {
      testedUrls.add(remote.apiBaseUrl);
      const isHealthy = await checkBackendHealth(remote.apiBaseUrl);
      if (isHealthy) {
        await writeCachedConfig(remote.originUrl, remote.configVersion);
        const switched = await applyResolvedBackend(remote.apiBaseUrl, 'github');
        return {
          connected: true,
          source: 'github',
          originUrl: remote.originUrl,
          apiBaseUrl: remote.apiBaseUrl,
          configVersion: remote.configVersion,
          switched,
        };
      }
      devWarn('GitHub-configured backend is unreachable; trying cached fallback');
    }

    // 2. Last validated cached configuration
    const cached = await readCachedConfig();
    if (cached) {
      const cachedNormalized = validateAndNormalizeBaseUrl(cached.api_base_url);
      if (cachedNormalized && !testedUrls.has(cachedNormalized.apiBaseUrl)) {
        testedUrls.add(cachedNormalized.apiBaseUrl);
        const isHealthy = await checkBackendHealth(cachedNormalized.apiBaseUrl);
        if (isHealthy) {
          const switched = await applyResolvedBackend(cachedNormalized.apiBaseUrl, 'cache');
          return {
            connected: true,
            source: 'cache',
            originUrl: cachedNormalized.originUrl,
            apiBaseUrl: cachedNormalized.apiBaseUrl,
            configVersion: cached.config_version,
            switched,
          };
        }
        devWarn('Cached backend is unreachable; trying .env fallback');
      }
    }

    // 3. Frontend .env fallback
    const envFallback = getEnvFallbackNormalized();
    if (!testedUrls.has(envFallback.apiBaseUrl)) {
      testedUrls.add(envFallback.apiBaseUrl);
      const isHealthy = await checkBackendHealth(envFallback.apiBaseUrl);
      if (isHealthy) {
        const switched = await applyResolvedBackend(envFallback.apiBaseUrl, 'env');
        return {
          connected: true,
          source: 'env',
          originUrl: envFallback.originUrl,
          apiBaseUrl: envFallback.apiBaseUrl,
          configVersion: 0,
          switched,
        };
      }
    }

    devWarn('All backend options (GitHub, cache, .env) are unreachable');
    return {
      connected: false,
      source: null,
      originUrl: envFallback.originUrl,
      apiBaseUrl: activeApiBaseUrl || envFallback.apiBaseUrl,
      configVersion: 0,
      switched: false,
      error: 'Unable to reach any configured backend server.',
    };
  })();

  try {
    return await inFlightResolution;
  } finally {
    inFlightResolution = null;
  }
}

/**
 * Triggered by API response interceptor on network/timeout/5xx gateway failures.
 * Guarded by a cooldown to prevent repeated fallback loops.
 */
export async function handleRuntimeBackendFailure(): Promise<BackendResolutionResult | null> {
  const now = Date.now();
  if (now - lastRuntimeFallbackAt < RUNTIME_FALLBACK_COOLDOWN_MS) {
    return null;
  }
  lastRuntimeFallbackAt = now;
  devLog('Runtime backend request failed; attempting configuration refresh and fallback');
  return resolveBackendConfig({ forceRefresh: true });
}

