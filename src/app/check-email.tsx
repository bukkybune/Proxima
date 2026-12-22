import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';

import { ResendEmail } from '@/components/resend-email';
import { AppText, Button, Screen } from '@/components/ui';

export default function CheckEmail() {
  const router = useRouter();
  const { email } = useLocalSearchParams<{ email?: string }>();

  if (!email) return <Redirect href="/sign-in" />;

  function goToSignIn() {
    router.dismissTo({ pathname: '/sign-in', params: { email } });
  }

  return (
    <Screen>
      <AppText>{`We sent a link to ${email}. Open it, then come back and sign in.`}</AppText>
      <Button title="Sign in" onPress={goToSignIn} />
      <ResendEmail email={email} />
      <Button
        role="link"
        title="Already have an account? Sign in instead."
        onPress={goToSignIn}
      />
    </Screen>
  );
}
