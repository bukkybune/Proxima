import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { Button, ErrorText, Field, Screen, type FieldRef } from '@/components/ui';
import { signIn } from '@/lib/auth';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';

export default function SignIn() {
  const { email = '' } = useLocalSearchParams<{ email?: string }>();
  // The key starts the form again when a new email is passed to a screen that is already open.
  return <SignInForm key={email} initialEmail={email} />;
}

function SignInForm({ initialEmail }: { initialEmail: string }) {
  const router = useRouter();
  const { notice, clearNotice } = useSession();
  const { busy, error, run } = useAction();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const passwordField = useRef<FieldRef>(null);

  function submit() {
    clearNotice();
    void run(() => signIn(email, password));
  }

  return (
    <Screen>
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
      <Button title="Sign in" disabled={busy} onPress={submit} />
      <Button
        role="link"
        title="Create an account"
        onPress={() => {
          clearNotice();
          router.push('/sign-up');
        }}
      />
    </Screen>
  );
}
