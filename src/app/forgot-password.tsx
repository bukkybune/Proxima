import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { EmailCodeField } from '@/components/email-code-field';
import { FormPage } from '@/components/page';
import { PaperSheet } from '@/components/paper';
import { ResendEmail } from '@/components/resend-email';
import { colors } from '@/components/theme';
import { AppText, Button, ErrorText, Field, type FieldRef } from '@/components/ui';
import { sendCode, startCode, type CodeStep } from '@/lib/auth';
import { useAction } from '@/state/use-action';

export default function ForgotPassword() {
  const { email: typed = '' } = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(typed);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [hasCode, setHasCode] = useState(false);
  const { busy, error, run } = useAction();

  if (sentTo) {
    return (
      <NewPassword email={sentTo} hasCode={hasCode} onWrongAddress={() => setSentTo(null)} />
    );
  }

  function submit() {
    void run(async () => {
      const failure = await sendCode('password', email);
      if (!failure) {
        setHasCode(false);
        setSentTo(email.trim());
      }
      return failure;
    });
  }

  /** The app was closed while they read the email. Nothing is sent, so the code goes on working. */
  function goOn() {
    void run(async () => {
      if (!email.includes('@')) return 'email_invalid';
      setHasCode(true);
      setSentTo(email.trim());
      return null;
    });
  }

  return (
    <FormPage title="New password" fallback="/sign-in">
      <AppText>{"We'll email you a code, and then you pick a new password."}</AppText>
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoComplete="email"
        textContentType="username"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <ErrorText code={error} />
      <Button kind="main" title="Send a code" disabled={busy} onPress={submit} />
      <Button kind="link" title="I have a code" disabled={busy} onPress={goOn} />
    </FormPage>
  );
}

const WORDS: Record<CodeStep, (email: string) => string> = {
  // Never says whether there is one.
  code: (email) => `If ${email} has an account, a code is on its way. Look in spam too.`,
  password: () => 'That code worked. Now pick a new password.',
  'sign-in': () => 'Your new password is saved. Now sign in with it.',
};

type NewPasswordProps = {
  email: string;
  /** From an email that came before. */
  hasCode: boolean;
  onWrongAddress: () => void;
};

function NewPassword({ email, hasCode, onWrongAddress }: NewPasswordProps) {
  const [save] = useState(() => startCode('recovery'));
  const [step, setStep] = useState<CodeStep>('code');
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const passwordField = useRef<FieldRef>(null);

  function submit() {
    void run(async () => {
      // Signed in, the root layout moves on by itself.
      const result = await save(email, code, password);
      setStep(result.step);
      return result.error;
    });
  }

  const isSaved = step === 'sign-in';
  return (
    <FormPage title="New password" fallback="/sign-in">
      <PaperSheet>
        <AppText accessibilityLiveRegion="polite">
          {hasCode && step === 'code'
            ? `Type the code from the email to ${email}.`
            : WORDS[step](email)}
        </AppText>
      </PaperSheet>
      {step === 'code' ? (
        <EmailCodeField
          value={code}
          onChangeText={setCode}
          returnKeyType="next"
          onSubmitEditing={() => passwordField.current?.focus()}
        />
      ) : null}
      {isSaved ? null : (
        <Field
          ref={passwordField}
          label="New password (at least 8 characters)"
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
      )}
      <ErrorText code={error} />
      <Button
        kind="main"
        title={isSaved ? 'Sign in' : 'Save'}
        disabled={busy}
        onPress={submit}
      />
      {isSaved ? null : (
        <AppText style={styles.small}>
          This signs you out on every other phone, a lost one too.
        </AppText>
      )}
      {step === 'code' ? (
        <>
          <ResendEmail kind="password" email={email} />
          <Button kind="link" title="Wrong address?" disabled={busy} onPress={onWrongAddress} />
        </>
      ) : null}
    </FormPage>
  );
}

const styles = StyleSheet.create({
  small: { textAlign: 'center', fontSize: 14, lineHeight: 20, color: colors.inkSoft },
});
