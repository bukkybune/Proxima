import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';

import {
  clearFilled,
  fillIn,
  forgetInvite,
  getInvite,
  loadInvite,
  noteShown,
  subscribeInvite,
  takeInvite,
} from '@/lib/kept-invite';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';

/** The way into an account. Someone here is already doing what the link asks for. */
const ON_THE_WAY_IN = ['/sign-up', '/check-email', '/forgot-password'];

export const useInvite = () => useSyncExternalStore(subscribeInvite, getInvite);

/** Opens what an invite link is about, once it is known who is here. */
export function OpenInvite({ isCovered }: { isCovered: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const { kept } = useInvite();
  const { session, notice, goal, setGoal, isVisiting } = useSession();
  const { status, isOld } = usePairingStatus();
  const { phase } = session;

  useEffect(() => void loadInvite(), []);

  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (phase === 'signedIn') wasSignedIn.current = true;
    if (phase !== 'signedOut' || !wasSignedIn.current) return;
    wasSignedIn.current = false;
    clearFilled();
    // If the server ended it, the link is still theirs.
    if (!notice) forgetInvite();
  }, [notice, phase]);

  useEffect(() => {
    // At launch, "/" is still on its way to Home.
    if (!kept || isCovered || pathname === '/') return;
    if (phase === 'signedOut') {
      if (kept.isNew || goal === null) setGoal('enter-code');
      // Home is on its way to Sign in, unless they went on as a guest.
      if (!kept.isNew || (pathname === '/home' && !isVisiting)) return;
      noteShown();
      if (!ON_THE_WAY_IN.includes(pathname)) router.navigate('/sign-up');
      return;
    }
    // Right after signing in, those screens are about to close.
    // And without internet the last status can be wrong, such as about a pair that has ended.
    if (!status || isOld || pathname === '/sign-in' || ON_THE_WAY_IN.includes(pathname)) return;
    const invite = takeInvite();
    if (!invite) return;
    if (status.pair) {
      const { display_name } = status.pair.partner;
      Alert.alert(`You're already paired with ${display_name}.`);
      return;
    }
    fillIn(invite.code);
    if (pathname !== '/enter-code') router.navigate('/enter-code');
  }, [goal, isCovered, isOld, isVisiting, kept, pathname, phase, router, setGoal, status]);
  return null;
}
