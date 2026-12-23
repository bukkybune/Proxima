import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { FormPage, useGoBack } from '@/components/page';
import { Button, ErrorText, Field, type FieldRef } from '@/components/ui';
import { ResendEmail } from '@/components/resend-email';
import { signIn } from '@/lib/auth';
import { useBackToLeave } from '@/state/back-to-leave';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';

export default function SignIn() {
  const { email = '' } = useLocalSearchParams<{ email?: string }>();
  // The key starts the form again when a new email is passed to a screen that is already open.
  return <SignInForm key={email} initialEmail={email} />;
}

function SignInForm({ initialEmail }: { initialEmail: string }) {
  const router = useRouter();
  const { notice, clearNotice, isVisiting, visit } = useSession();
  const goHome = useGoBack();
  // Sign up opens on top of this one, and its Back leads here.
  useBackToLeave(useIsFocused() && !isVisiting);
  const { busy, error, run } = useAction();
  const [email, setEmail] = useState(initialEmail);
  const [triedEmail, setTriedEmail] = useState('');
  const [password, setPassword] = useState('');
  const passwordField = useRef<FieldRef>(null);

  function submit() {
    clearNotice();
    setTriedEmail(email.trim());
    void run(() => signIn(email, password));
  }

  return (
    <FormPage title="Sign in" hasBack={isVisiting}>
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoComplete="email"
        textContentType="username"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordField.current?.focus()}
      />
      <Field
        ref={passwordField}
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <ErrorText code={error ?? notice} />
      {error === 'email_not_confirmed' ? <ResendEmail email={triedEmail} /> : null}
      <Button kind="main" title="Sign in" disabled={busy} onPress={submit} />
      <Button
        kind="link"
        title="Create an account"
        onPress={() => {
          clearNotice();
          router.navigate('/sign-up');
        }}
      />
      {isVisiting ? null : (
        <Button
          kind="link"
          title="Continue as guest"
          onPress={() => {
            clearNotice();
            visit();
            goHome();
          }}
        />
      )}
    </FormPage>
  );
}
