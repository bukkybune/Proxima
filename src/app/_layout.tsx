import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

import { AppText, Button, ErrorText, FullScreen } from '@/components/ui';
import { isConfigured } from '@/lib/supabase';
import { PairingStatusProvider, usePairingStatus } from '@/state/pairing-status';
import { SessionProvider, useSession } from '@/state/session';
import { useAction } from '@/state/use-action';
import type { ErrorCode } from '@/types/pairing';

export default function RootLayout() {
  const isDark = useColorScheme() === 'dark';
  return (
    <ThemeProvider value={isDark ? DarkTheme : DefaultTheme}>
      <StatusBar style="auto" />
      {isConfigured ? (
        <SessionProvider>
          <PairingStatusProvider>
            <Navigation />
          </PairingStatusProvider>
        </SessionProvider>
      ) : (
        <FullScreen>
          <AppText>Add your Supabase details to .env, then restart.</AppText>
        </FullScreen>
      )}
    </ThemeProvider>
  );
}

function Navigation() {
  const { session, retry: retrySession } = useSession();
  const { status, loadError, retry: retryStatus } = usePairingStatus();

  if (session.phase === 'unavailable') {
    return <LoadFailed error={session.error} onRetry={retrySession} />;
  }
  const signedIn = session.phase === 'signedIn';
  if (signedIn && !status && loadError) {
    return <LoadFailed error={loadError} onRetry={retryStatus} />;
  }
  if (session.phase === 'loading' || (signedIn && !status)) {
    return (
      <FullScreen>
        <AppText accessibilityLiveRegion="polite">Loading</AppText>
      </FullScreen>
    );
  }

  // Without `redirectTo`, a guard change falls back to index, whose own redirect is sent too early
  // to be handled and leaves a blank screen.
  const landing = !signedIn ? 'sign-in' : status?.pair ? 'home' : 'pair';

  return (
    <Stack>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Protected guard={landing === 'sign-in'} redirectTo={landing}>
        <Stack.Screen name="sign-in" options={{ title: 'Sign in' }} />
        <Stack.Screen name="sign-up" options={{ title: 'Create an account' }} />
        <Stack.Screen name="check-email" options={{ title: 'Check your email' }} />
      </Stack.Protected>
      <Stack.Protected guard={landing === 'pair'} redirectTo={landing}>
        <Stack.Screen name="pair" options={{ title: 'Pair' }} />
        <Stack.Screen name="enter-code" options={{ title: 'Enter a code' }} />
      </Stack.Protected>
      <Stack.Protected guard={landing === 'home'} redirectTo={landing}>
        <Stack.Screen name="home" options={{ title: 'Proxima' }} />
      </Stack.Protected>
    </Stack>
  );
}

function LoadFailed({ error, onRetry }: { error: ErrorCode; onRetry: () => Promise<void> }) {
  const { signOut } = useSession();
  const { busy, run } = useAction();
  return (
    <FullScreen>
      <ErrorText code={error} />
      <Button title="Try again" disabled={busy} onPress={() => void onRetry()} />
      <Button
        title="Sign out"
        disabled={busy}
        onPress={() => void run(() => signOut().then(() => null))}
      />
    </FullScreen>
  );
}
