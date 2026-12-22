import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { Announcement, AppText, Button, ErrorText, Screen } from '@/components/ui';
import { resendConfirmation } from '@/lib/auth';
import { useAction } from '@/state/use-action';

export default function CheckEmail() {
  const router = useRouter();
  const { email } = useLocalSearchParams<{ email?: string }>();
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);

  if (!email) return <Redirect href="/sign-in" />;

  function goToSignIn() {
    router.dismissTo({ pathname: '/sign-in', params: { email } });
  }

  function resend(address: string) {
    setSent(false);
    void run(async () => {
      const failure = await resendConfirmation(address);
      setSent(!failure);
      return failure;
    });
  }

  return (
    <Screen>
      <AppText>{`We sent a link to ${email}. Open it, then come back and sign in.`}</AppText>
      <Button title="Sign in" onPress={goToSignIn} />
      <Button title="Send it again" disabled={busy} onPress={() => resend(email)} />
      {error ? <ErrorText code={error} /> : <Announcement message={sent ? 'Sent.' : null} />}
      <Button
        role="link"
        title="Already have an account? Sign in instead."
        onPress={goToSignIn}
      />
    </Screen>
  );
}
