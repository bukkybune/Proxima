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
  const address = input instanceof Request ? input.url : String(input);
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
    global: { fetch: fetchWithTimeout },
  }
);

if (isConfigured) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}
