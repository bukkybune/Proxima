import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { EmailCodeField } from '@/components/email-code-field';
import { FormPage } from '@/components/page';
import { PaperSheet } from '@/components/paper';
import { ResendEmail } from '@/components/resend-email';
import { colors } from '@/components/theme';
import { AppText, Button, ErrorText, Field } from '@/components/ui';
import { startCode, type CodeStep } from '@/lib/auth';
import { useAction } from '@/state/use-action';

const WORDS: Record<CodeStep, (email: string) => string> = {
  // True for every address, also when no email went out.
  code: (email) =>
    `A code should be on its way to ${email}. It can take a minute. Look in spam too.`,
  password: () => 'That code worked. Your password is not saved yet.',
  'sign-in': () => 'Your password is saved. Now sign in with it.',
};
const BUTTONS: Record<CodeStep, string> = {
  code: 'Confirm',
  password: 'Save',
  'sign-in': 'Sign in',
};

export default function CheckEmail() {
  const router = useRouter();
  const { email } = useLocalSearchParams<{ email?: string }>();
  const [open] = useState(() => startCode('email'));
  const [step, setStep] = useState<CodeStep>('code');
  const [needsPassword, setNeedsPassword] = useState(false);
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');

  if (!email) return <Redirect href="/sign-in" />;

  function submit() {
    void run(async () => {
      // Signed in, the root layout moves on by itself.
      const result = await open(email!, code, needsPassword ? password : null);
      setStep(result.step);
      setNeedsPassword(result.needsPassword);
      return result.error;
    });
  }

  const isAsking = needsPassword && step === 'password';
  return (
    <FormPage title="Check your email">
      <PaperSheet>
        <AppText accessibilityLiveRegion="polite">
          {isAsking ? 'That code worked. Now pick a password.' : WORDS[step](email)}
        </AppText>
      </PaperSheet>
      {step === 'code' ? (
        <EmailCodeField value={code} onChangeText={setCode} onSubmitEditing={submit} />
      ) : null}
      {isAsking ? (
        <Field
          label="Password (at least 8 characters)"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      ) : null}
      <ErrorText code={error} />
      <Button kind="main" title={BUTTONS[step]} disabled={busy} onPress={submit} />
      {step === 'code' ? (
        <>
          <ResendEmail kind="confirm" email={email} />
          {/* Sign up is still there, with everything they typed. */}
          <Button
            kind="link"
            title="Wrong address?"
            disabled={busy}
            onPress={() => router.dismissTo('/sign-up')}
          />
          <AppText style={styles.small}>
            Nothing came? This address may already have an account. Or too many emails went out: try
            again in an hour.
          </AppText>
          <Button
            kind="link"
            title="Try signing in"
            disabled={busy}
            onPress={() => router.dismissTo({ pathname: '/sign-in', params: { email } })}
          />
        </>
      ) : null}
    </FormPage>
  );
}

const styles = StyleSheet.create({
  small: { textAlign: 'center', fontSize: 14, lineHeight: 20, color: colors.inkSoft },
});
