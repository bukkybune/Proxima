import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { Figtree_700Bold } from '@expo-google-fonts/figtree/700Bold';
import { PatrickHand_400Regular } from '@expo-google-fonts/patrick-hand/400Regular';
import { useFonts } from 'expo-font';
import { Stack, usePathname, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import { CrashPage } from '@/components/crash-page';
import { colors } from '@/components/theme';
import { AppText, Button, ErrorText, FullScreen } from '@/components/ui';
import { isConfigured } from '@/lib/supabase';
import { useBackToLeave } from '@/state/back-to-leave';
import { GoalsProvider, useGoals } from '@/state/goals';
import { HomeExtrasProvider } from '@/state/home-extras';
import { OpenInvite } from '@/state/invite-link';
import { MemoriesProvider } from '@/state/memories';
import { NotificationsProvider, OpenTapped } from '@/state/notifications';
import { NotesProvider } from '@/state/notes';
import { PairingStatusProvider, StatusPolling, usePairingStatus } from '@/state/pairing-status';
import { ReduceMotionProvider } from '@/state/reduce-motion';
import { SessionProvider, useSession } from '@/state/session';
import { SharingProvider, useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';
import { WidgetSync } from '@/state/widget';
import type { ErrorCode } from '@/types/pairing';

/** Expo Router shows it in place of everything here, should anything here break. */
export { CrashPage as ErrorBoundary };

const LONGEST_SPLASH_MS = 5_000;

void SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fontsLoaded, fontsFailed] = useFonts({
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_600SemiBold,
    Figtree_700Bold,
    PatrickHand_400Regular,
  });
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), LONGEST_SPLASH_MS);
    return () => clearTimeout(timer);
  }, []);

  // Without the fonts the app still works, in the phone's own.
  if (!fontsLoaded && !fontsFailed && !isLate) return null;
  return isConfigured ? (
    <ReduceMotionProvider>
      <SessionProvider>
        <PairingStatusProvider>
          <GoalsProvider>
            <SharingProvider>
              <MemoriesProvider>
                <NotesProvider>
                  <HomeExtrasProvider>
                    <NotificationsProvider>
                      <Navigation isLate={isLate} />
                    </NotificationsProvider>
                  </HomeExtrasProvider>
                </NotesProvider>
              </MemoriesProvider>
            </SharingProvider>
          </GoalsProvider>
        </PairingStatusProvider>
      </SessionProvider>
    </ReduceMotionProvider>
  ) : (
    <FullScreen>
      <HideSplash />
      <AppText>Add your Supabase details to .env, then restart.</AppText>
    </FullScreen>
  );
}

function HideSplash() {
  useEffect(() => SplashScreen.hide(), []);
  return null;
}

/** `isLate` once the splash screen has been up for as long as it may. */
function Navigation({ isLate }: { isLate: boolean }) {
  const { session, goal, isVisiting, retry: retrySession } = useSession();
  const { status, loadError, retry: retryStatus } = usePairingStatus();
  const { ready, isWaiting } = useSharing();
  const { goals, isWaiting: areGoalsWaiting } = useGoals();
  usePairedAnnouncement();

  const signedIn = session.phase === 'signedIn';
  const visit = useVisit(session.phase === 'signedIn' ? session.userId : null);

  const isLoading =
    session.phase === 'loading' || !ready || (signedIn && !status && loadError === null);
  let cover: ReactNode = null;
  if (session.phase === 'unavailable') {
    cover = <LoadFailed error={session.error} onRetry={retrySession} />;
  } else if (signedIn && !status && loadError) {
    cover = <LoadFailed error={loadError} onRetry={retryStatus} />;
  } else if (isLoading) {
    cover = <Loading />;
  }
  // While someone who just signed in waits, the screens stay underneath, so that Home is still
  // behind whatever comes next.
  const isArriving = signedIn && session.wasGuest;
  useHomeAfterSignIn(isArriving && !goal);
  const isCovered = cover !== null;
  useBackToLeave(isCovered);
  // At launch, Home is not shown on the way to Sign in.
  const pathname = usePathname();
  const isOnTheWay = session.phase === 'signedOut' && ['/', '/home'].includes(pathname);
  const [hasOpened, setHasOpened] = useState(false);
  if (!hasOpened && !isLoading && !isOnTheWay) setHasOpened(true);
  // One timer, and one place that knows when the first answer is in.
  const always = (
    <>
      <StatusPolling
        isWaiting={isWaiting || areGoalsWaiting}
        hasGoals={Boolean(goals && goals.mine.goals.length + goals.mine.loose.todos.length > 0)}
      />
      <WidgetSync />
      {hasOpened || isLate ? <HideSplash /> : null}
    </>
  );
  if (isCovered && !isArriving) {
    return (
      <>
        {cover}
        {always}
      </>
    );
  }

  const isPaired = Boolean(status?.pair);
  const isSolo = status?.pair === null;
  // Pairing opens only for someone who asked for it.
  const afterSignIn = isSolo && isArriving && goal ? goal : '(tabs)';

  return (
    <View style={styles.fill}>
      <View aria-hidden={isCovered} style={styles.fill}>
        <Stack
          key={visit}
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.page } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(tabs)" options={{ title: 'Home' }} />
          <Stack.Screen name="picture/me" options={{ title: 'Your picture' }} />
          <Stack.Screen name="mood" options={{ title: 'How are you?' }} />
          <Stack.Screen name="new-picture" options={{ title: 'New picture' }} />
          <Stack.Protected guard={!status} redirectTo={afterSignIn}>
            <Stack.Screen name="sign-in" options={{
                title: 'Sign in',
                animation: hasOpened ? 'default' : 'none',
                gestureEnabled: isVisiting,
              }} />
            <Stack.Screen name="sign-up" options={{ title: 'Create an account' }} />
            <Stack.Screen name="check-email" options={{ title: 'Check your email' }} />
            <Stack.Screen name="forgot-password" options={{ title: 'New password' }} />
          </Stack.Protected>
          <Stack.Protected guard={isSolo} redirectTo="(tabs)">
            <Stack.Screen name="pair" options={{ title: 'Invite' }} />
            <Stack.Screen name="enter-code" options={{ title: 'Enter a code' }} />
          </Stack.Protected>
          <Stack.Protected guard={status !== null} redirectTo="(tabs)">
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
            <Stack.Screen name="delete-account" options={{ title: 'Delete my account' }} />
            <Stack.Screen name="edit-list" options={{ title: 'List' }} />
            <Stack.Screen name="edit-goal" options={{ title: 'Goal' }} />
            <Stack.Screen name="edit-todo" options={{ title: 'To-do' }} />
            <Stack.Screen name="did-it" options={{ title: 'I did it' }} />
            <Stack.Screen name="todo" options={{ title: 'To-do' }} />
            <Stack.Screen name="memory" options={{ title: 'Memory' }} />
          </Stack.Protected>
          <Stack.Protected guard={isPaired} redirectTo="(tabs)">
            <Stack.Screen name="picture/them" options={{ title: 'Picture' }} />
            <Stack.Screen name="distance" options={{ title: 'How far apart' }} />
            <Stack.Screen name="countdown" options={{ title: 'Count the days' }} />
            <Stack.Screen name="together" options={{ title: 'Days together' }} />
            <Stack.Screen name="question" options={{ title: 'Question of the day' }} />
            <Stack.Screen name="write-note" options={{ title: 'Write a note' }} />
          </Stack.Protected>
        </Stack>
      </View>
      {always}
      <OpenSignIn visit={visit} />
      <OpenTapped isCovered={isCovered} />
      <OpenInvite isCovered={isCovered} />
      {isCovered ? (
        <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
          {cover}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Goes up each time someone leaves. As a key it makes every screen start again, so nothing they typed
 * or picked is there for the next person.
 */
function useVisit(userId: string | null): number {
  const [current, setCurrent] = useState({ userId, visit: 0 });
  if (current.userId === userId) return current.visit;
  const visit = current.userId === null ? current.visit : current.visit + 1;
  setCurrent({ userId, visit });
  return visit;
}

/** Someone who signs in from another tab starts on Home too. Done while the screens are covered. */
function useHomeAfterSignIn(isNeeded: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (isNeeded) router.dismissTo('/home');
  }, [isNeeded, router]);
}

/**
 * Opens Sign in on top of Home, when the app starts without a session and when someone leaves. Their
 * open screens are closed first. If the server signed them out, Sign in says why.
 */
function OpenSignIn({ visit }: { visit: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const { session } = useSession();
  const isSignedOut = session.phase === 'signedOut';
  // At launch, "/" is still on its way to Home.
  const isSettled = pathname !== '/';
  const lastVisit = useRef(-1);
  useEffect(() => {
    if (!isSignedOut || !isSettled || lastVisit.current === visit) return;
    const isLaunch = lastVisit.current === -1 && visit === 0;
    lastVisit.current = visit;
    // A link straight to some other screen.
    if (isLaunch && pathname !== '/home') return;
    router.dismissTo('/home');
    router.navigate('/sign-in');
  }, [isSettled, isSignedOut, pathname, router, visit]);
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
