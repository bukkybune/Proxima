import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { Button, ErrorText, Field, Screen, type FieldRef } from '@/components/ui';
import { signUp } from '@/lib/auth';
import { useAction } from '@/state/use-action';

export default function SignUp() {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const emailField = useRef<FieldRef>(null);
  const passwordField = useRef<FieldRef>(null);

  function submit() {
    void run(async () => {
      const result = await signUp(name, email, password);
      if (!result.ok) return result.error;
      // With a session, the root layout moves on by itself.
      if (result.needsConfirmation) {
        router.navigate({ pathname: '/check-email', params: { email: email.trim() } });
      }
      return null;
    });
  }

  return (
    <Screen>
      <Field
        label="Your name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="name"
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => emailField.current?.focus()}
      />
      <Field
        ref={emailField}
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
      <ErrorText code={error} />
      <Button title="Create account" disabled={busy} onPress={submit} />
      <Button
        role="link"
        title="I already have an account"
        onPress={() => router.dismissTo('/sign-in')}
      />
    </Screen>
  );
}
