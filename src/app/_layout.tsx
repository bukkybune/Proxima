import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { Figtree_700Bold } from '@expo-google-fonts/figtree/700Bold';
import { PatrickHand_400Regular } from '@expo-google-fonts/patrick-hand/400Regular';
import { useFonts } from 'expo-font';
import { Stack, usePathname, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import { colors } from '@/components/theme';
import { AppText, Button, ErrorText, FullScreen } from '@/components/ui';
import { isConfigured } from '@/lib/supabase';
import { PairingStatusProvider, StatusPolling, usePairingStatus } from '@/state/pairing-status';
import { ReduceMotionProvider } from '@/state/reduce-motion';
import { SessionProvider, useSession } from '@/state/session';
import { SharingProvider, useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';
import type { ErrorCode } from '@/types/pairing';

void SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fontsLoaded, fontsFailed] = useFonts({
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_600SemiBold,
    Figtree_700Bold,
    PatrickHand_400Regular,
  });
  // Without the fonts the app still works, in the phone's own.
  const isReady = fontsLoaded || fontsFailed !== null;

  useEffect(() => {
    if (isReady) SplashScreen.hide();
  }, [isReady]);

  if (!isReady) return null;
  return isConfigured ? (
    <ReduceMotionProvider>
      <SessionProvider>
        <PairingStatusProvider>
          <SharingProvider>
            <Navigation />
          </SharingProvider>
        </PairingStatusProvider>
      </SessionProvider>
    </ReduceMotionProvider>
  ) : (
    <FullScreen>
      <AppText>Add your Supabase details to .env, then restart.</AppText>
    </FullScreen>
  );
}

function Navigation() {
  const { session, wantsCode, retry: retrySession } = useSession();
  const { status, loadError, retry: retryStatus } = usePairingStatus();
  const { ready } = useSharing();
  usePairedAnnouncement();

  const signedIn = session.phase === 'signedIn';
  let cover: ReactNode = null;
  if (session.phase === 'unavailable') {
    cover = <LoadFailed error={session.error} onRetry={retrySession} />;
  } else if (signedIn && !status && loadError) {
    cover = <LoadFailed error={loadError} onRetry={retryStatus} />;
  } else if (session.phase === 'loading' || !ready || (signedIn && !status)) {
    cover = <Loading />;
  }
  // While someone who just signed in waits, the screens stay underneath, so that Home is still
  // behind whatever comes next.
  const isArriving = signedIn && session.wasGuest;
  if (cover && !isArriving) return cover;

  const isPaired = Boolean(status?.pair);
  const isSolo = status?.pair === null;
  // Someone who just made an account most likely did it to pair.
  const pairing = wantsCode ? 'enter-code' : 'pair';
  const afterSignIn = isSolo && isArriving ? pairing : '(tabs)';

  return (
    <View style={styles.fill}>
      <View aria-hidden={cover !== null} style={styles.fill}>
        <Stack
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.page } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(tabs)" options={{ title: 'Home' }} />
          <Stack.Screen name="picture/me" options={{ title: 'Your picture' }} />
          <Stack.Screen name="mood" options={{ title: 'How are you?' }} />
          <Stack.Screen name="new-picture" options={{ title: 'New picture' }} />
          <Stack.Protected guard={!status} redirectTo={afterSignIn}>
            <Stack.Screen name="sign-in" options={{ title: 'Sign in' }} />
            <Stack.Screen name="sign-up" options={{ title: 'Create an account' }} />
            <Stack.Screen name="check-email" options={{ title: 'Check your email' }} />
          </Stack.Protected>
          <Stack.Protected guard={isSolo} redirectTo="(tabs)">
            <Stack.Screen name="pair" options={{ title: 'Invite' }} />
            <Stack.Screen name="enter-code" options={{ title: 'Enter a code' }} />
          </Stack.Protected>
          <Stack.Protected guard={status !== null} redirectTo="(tabs)">
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          </Stack.Protected>
          <Stack.Protected guard={isPaired} redirectTo="(tabs)">
            <Stack.Screen name="picture/them" options={{ title: 'Picture' }} />
          </Stack.Protected>
        </Stack>
      </View>
      <StatusPolling />
      <SignedOutNotice />
      {cover ? (
        <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
          {cover}
        </View>
      ) : null}
    </View>
  );
}

/** Someone the server signed out is told why, with Home behind it. */
function SignedOutNotice() {
  const router = useRouter();
  const pathname = usePathname();
  const { session, notice } = useSession();
  const isNeeded = session.phase === 'signedOut' && notice !== null;
  // At launch, "/" is still on its way to Home.
  const isSettled = pathname !== '/';
  const isShown = useRef(false);
  useEffect(() => {
    if (!isNeeded) isShown.current = false;
    if (!isNeeded || !isSettled || isShown.current) return;
    isShown.current = true;
    router.navigate('/sign-in');
  }, [isNeeded, isSettled, router]);
  return null;
}

function usePairedAnnouncement() {
  const { status } = usePairingStatus();
  const before = useRef(status);
  useEffect(() => {
    const wasSolo = before.current?.pair === null;
    before.current = status;
    if (!wasSolo || !status?.pair) return;
    // Queued, so that it does not cut off the screen's title.
    const heading = `You're paired with ${status.pair.partner.display_name}.`;
    AccessibilityInfo.announceForAccessibilityWithOptions(heading, { queue: true });
  }, [status]);
}

function Loading() {
  return (
    <FullScreen>
      <AppText accessibilityLiveRegion="polite" style={styles.loading}>
        Loading
      </AppText>
    </FullScreen>
  );
}

function LoadFailed({ error, onRetry }: { error: ErrorCode; onRetry: () => Promise<void> }) {
  const { signOut } = useSession();
  const { busy, run } = useAction();
  return (
    <FullScreen>
      <ErrorText code={error} />
      <Button kind="main" title="Try again" disabled={busy} onPress={() => void onRetry()} />
      <Button
        title="Sign out"
        disabled={busy}
        onPress={() => void run(() => signOut().then(() => null))}
      />
    </FullScreen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { textAlign: 'center' },
});
