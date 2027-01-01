import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { FormPage } from '@/components/page';
import { fonts } from '@/components/theme';
import { Announcement, AppText, Button, ErrorText, Field, type FieldRef } from '@/components/ui';
import { signUp } from '@/lib/auth';
import { useInvite } from '@/state/invite-link';
import { useSession } from '@/state/session';
import { useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';

export default function SignUp() {
  const router = useRouter();
  const { waitForEmail } = useSharing();
  const { goal, setGoal } = useSession();
  const wantsCode = goal === 'enter-code';
  const hasCode = useInvite().kept !== null;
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
        await waitForEmail(email);
        router.navigate({ pathname: '/check-email', params: { email: email.trim() } });
      }
      return null;
    });
  }

  return (
    <FormPage title="Create an account">
      {goal === 'pair' ? (
        <AppText style={styles.reason}>Create an account to invite someone.</AppText>
      ) : null}
      <Announcement
        message={
          wantsCode
            ? `Create your account first${hasCode ? '. Your code is kept.' : ', then enter the code.'}`
            : null
        }
      />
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
      <Button kind="main" title="Create account" disabled={busy} onPress={submit} />
      <Button
        kind="link"
        title="I already have an account"
        onPress={() => router.dismissTo('/sign-in')}
      />
      {hasCode ? null : (
        <Button kind="link" title="I have a code" onPress={() => setGoal('enter-code')} />
      )}
    </FormPage>
  );
}

const styles = StyleSheet.create({ reason: { fontFamily: fonts.semiBold } });
