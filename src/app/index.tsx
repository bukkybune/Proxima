import { Redirect } from 'expo-router';

import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';

export default function Index() {
  const { session } = useSession();
  const { status } = usePairingStatus();
  if (session.phase !== 'signedIn') return <Redirect href="/sign-in" />;
  return <Redirect href={status?.pair ? '/home' : '/pair'} />;
}
