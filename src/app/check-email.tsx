import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { EmailCodeField } from '@/components/email-code-field';
import { FormPage } from '@/components/page';
import { PaperSheet } from '@/components/paper';
import { ResendEmail } from '@/components/resend-email';
import { colors } from '@/components/theme';
import { AppText, Button, ErrorText } from '@/components/ui';
import { confirmEmail } from '@/lib/auth';
import { useAction } from '@/state/use-action';

export default function CheckEmail() {
  const router = useRouter();
  const { email } = useLocalSearchParams<{ email?: string }>();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');

  if (!email) return <Redirect href="/sign-in" />;

  // With a session, the root layout moves on by itself.
  const submit = () => void run(() => confirmEmail(email, code));

  return (
    <FormPage title="Check your email">
      <PaperSheet>
        <AppText>
          {`We sent a code to ${email}. It can take a minute. Look in spam too.`}
        </AppText>
      </PaperSheet>
      <EmailCodeField value={code} onChangeText={setCode} onSubmitEditing={submit} />
      <ErrorText code={error} />
      <Button kind="main" title="Confirm" disabled={busy} onPress={submit} />
      <ResendEmail kind="confirm" email={email} />
      {/* Sign up is still there, with everything they typed. */}
      <Button kind="link" title="Wrong address?" onPress={() => router.dismissTo('/sign-up')} />
      <AppText style={styles.small}>
        Nothing came? This address may already have an account.
      </AppText>
      <Button
        kind="link"
        title="Try signing in"
        onPress={() => router.dismissTo({ pathname: '/sign-in', params: { email } })}
      />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  small: { textAlign: 'center', fontSize: 14, lineHeight: 20, color: colors.inkSoft },
});
