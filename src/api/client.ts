import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { Platform } from 'react-native';

// Dev: set EXPO_PUBLIC_API_URL (e.g. http://<LAN-IP>:8080) in .env. The web image sets it to '': the API is on its own address.
export const BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://workout-api.jjoon.cloud';
const TOKEN_KEY = 'auth.token';
const REQUEST_TIMEOUT_MS = 10_000;

/** Login token lives in the device's secure storage (NFR-SEC-003). Web has no secure store: localStorage, guarded by the CSP in deploy/nginx.conf. */
export const tokenStore =
  Platform.OS === 'web'
    ? {
        get: async () => localStorage.getItem(TOKEN_KEY),
        set: async (token: string) => localStorage.setItem(TOKEN_KEY, token),
        clear: async () => localStorage.removeItem(TOKEN_KEY),
      }
    : {
        get: () => SecureStore.getItemAsync(TOKEN_KEY),
        set: (token: string) => SecureStore.setItemAsync(TOKEN_KEY, token),
        clear: () => SecureStore.deleteItemAsync(TOKEN_KEY),
      };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
    /** Per-field reasons, only on 400 VALIDATION_FAILED (architecture 8.1). */
    readonly errors?: { field: string; reason: string }[],
    /** Finds this request in the app and server logs. */
    readonly traceId?: string,
  ) {
    super(message);
  }
}

// Not security sensitive, and Hermes has no crypto.getRandomValues.
const hex = (length: number) => Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join('');

export type Trace = { traceId: string; spanId: string };
/** One traceId per user action (pass it on to group requests), one spanId per request (architecture DEC-ARCH-021). */
export const newTrace = (traceId = hex(32)): Trace => ({ traceId, spanId: hex(16) });
export const traceHeaders = (t: Trace) => ({ traceparent: `00-${t.traceId}-${t.spanId}-01` });

/** The only record of a request that Cloudflare rejected or that never got through: the server has no log of it. */
export const logRequest = (event: string, t: Trace, fields: Record<string, unknown>) =>
  console.info(`event=${event} traceId=${t.traceId} spanId=${t.spanId} ${Object.entries(fields).map(([k, v]) => `${k}=${v ?? '-'}`).join(' ')}`);

type Init = { method?: string; body?: unknown; headers?: Record<string, string>; traceId?: string };

/** Session codes that mean "log in again" (auth design 4.2); any other 401 is handled by the caller. */
const SESSION_CODES = ['AUTH_SESSION_EXPIRED', 'AUTH_SESSION_REPLACED', 'AUTH_SESSION_REVOKED', 'UNAUTHORIZED'];

/**
 * JSON (or FormData) request; sends the stored token when there is one. 2xx without a body resolves to undefined.
 * A 401 clears the token and goes back to the login screen with the reason. On web that includes calls without a token:
 * an inner page can be opened by its address while logged out.
 */
export async function request<T = void>(path: string, init: Init = {}): Promise<T> {
  const token = await tokenStore.get();
  const trace = newTrace(init.traceId);
  const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData;
  // An unreachable server otherwise hangs for ~60s+ (e.g. the startup session check leaves a blank screen).
  // Uploads are exempt: a video can legitimately take longer.
  const controller = new AbortController();
  const timer = isForm ? undefined : setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body && !isForm ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...traceHeaders(trace),
        ...init.headers,
      },
      body: init.body ? (isForm ? (init.body as FormData) : JSON.stringify(init.body)) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    throw networkError(path, trace, e);
  } finally {
    clearTimeout(timer);
  }
  return handleResponse<T>(path, trace, res.status, await res.text(), res.headers.get('cf-ray'));
}

export function networkError(path: string, trace: Trace, cause: unknown) {
  logRequest('api_failed', trace, { path, status: 0, code: 'NETWORK_ERROR', cause });
  return new ApiError(0, 'NETWORK_ERROR', '네트워크 연결을 확인해 주세요.', undefined, undefined, trace.traceId);
}

/** Cloudflare answers with an HTML page when it rejects a request itself (413, 52x), so the body may not be JSON. */
function parseJson(text: string) {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

/** Body of a finished response, or an ApiError. Shared by `request` and native uploads (which don't go through fetch). */
export async function handleResponse<T>(path: string, trace: Trace, status: number, text: string, cfRay?: string | null): Promise<T> {
  const data = parseJson(text);
  if (status < 200 || status >= 300 || (text && data === undefined)) {
    const err = new ApiError(status, data?.code ?? 'UNKNOWN', data?.message ?? '요청에 실패했습니다.', data?.details, data?.errors, trace.traceId);
    logRequest('api_failed', trace, { path, status, code: err.code, cfRay });
    if (status === 401 && SESSION_CODES.includes(err.code) && !path.startsWith('/api/v1/auth/')) {
      await tokenStore.clear();
      router.replace({ pathname: '/', params: { reason: err.code } });
    }
    throw err;
  }
  return data as T;
}

/** Headers for loading protected files (photos/videos) outside `request`. */
export async function authHeaders(): Promise<Record<string, string>> {
  const token = await tokenStore.get();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
