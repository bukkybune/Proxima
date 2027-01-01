import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

import { secureSession } from '@/lib/secure-session';

// Expo only fills these in when they are written out in full.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const isConfigured = Boolean(url && anonKey);

const REQUEST_TIMEOUT_MS = 15_000;
const STORAGE_TIMEOUT_MS = 60_000;

/**
 * React Native never times a request out, so one lost in a network change would stop polling for
 * good. The body is read here too, because `fetch` resolves before it has arrived.
 */
const fetchWithTimeout: typeof fetch = async (input, init) => {
  const address = addressOf(input);
  const giveUpAfter = address.includes('/storage/v1/') ? STORAGE_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TypeError('Request timed out'));
    }, giveUpAfter);
  });
  const request = async () => {
    const response = await fetch(input, { ...init, signal: controller.signal });
    const body = await response.text();
    const { status, statusText, headers } = response;
    return new Response(body || null, { status, statusText, headers });
  };
  try {
    return await Promise.race([request(), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const addressOf = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : String(input);

/** With these the server says that a session is over. Anything else is a bad moment. */
const ENDED = [400, 401, 403];
/** Those that supabase-js knows by itself. */
const KNOWN_AS_BAD_MOMENT = /^(50[0-4]|52\d|530)$/;
const QUIET_MS = 60_000;
let refusedAt = -Infinity;

const notNow = () =>
  new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } });

/**
 * supabase-js gives a session up after any refusal it does not know, such as 429, or 540 from a paused
 * project. 503 it takes for a bad moment. It would then ask again at once, and several times, so after
 * a refusal the server is left alone for a while.
 */
const renewPatiently: typeof fetch = async (input, init) => {
  const since = Date.now() - refusedAt;
  // Below zero the phone's clock was changed.
  if (since >= 0 && since < QUIET_MS) return notNow();
  const response = await fetchWithTimeout(input, init);
  const { ok, status } = response;
  if (ok || ENDED.includes(status) || KNOWN_AS_BAD_MOMENT.test(String(status))) return response;
  refusedAt = Date.now();
  return notNow();
};

/**
 * When a session ends, by the server's clock. Compared with the clock of a phone that is hours fast, it
 * would always be over. Without it supabase-js counts from now, with the phone's clock on both ends.
 */
async function withoutServerTime(response: Response): Promise<Response> {
  const body = await response.text();
  const { status, statusText, headers } = response;
  let answer = body;
  try {
    const { expires_at, ...rest } = JSON.parse(body);
    if (expires_at !== undefined && rest.expires_in) answer = JSON.stringify(rest);
  } catch {
    // Not for this.
  }
  return new Response(answer || null, { status, statusText, headers });
}

const fetchForClient: typeof fetch = async (input, init) => {
  const address = addressOf(input);
  if (!address.includes('/auth/v1/')) return fetchWithTimeout(input, init);
  const isRenewal = address.includes('grant_type=refresh_token');
  const response = await (isRenewal ? renewPatiently : fetchWithTimeout)(input, init);
  return response.ok ? withoutServerTime(response) : response;
};

export const supabase = createClient(
  isConfigured ? url! : 'http://localhost',
  isConfigured ? anonKey! : 'not-configured',
  {
    auth: {
      storage: secureSession,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    global: { fetch: fetchForClient },
  }
);

/**
 * For a sign-in that is over in a moment: a new password, or the password once more. Nothing of it is
 * saved, and the app does not notice.
 */
export const freshClient = () =>
  createClient(isConfigured ? url! : 'http://localhost', isConfigured ? anonKey! : 'not-configured', {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'proxima-fresh',
    },
    global: { fetch: fetchForClient },
  });

if (isConfigured) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}
