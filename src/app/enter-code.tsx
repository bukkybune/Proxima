import { useCanGoBack, useRouter } from 'expo-router';
import { useState } from 'react';

import { Button, ErrorText, Field, Screen } from '@/components/ui';
import { cleanInviteCode } from '@/lib/invite-code';
import { useInvitePolling, usePairingStatus } from '@/state/pairing-status';
import { useAction } from '@/state/use-action';

export default function EnterCode() {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const { redeemInvite } = usePairingStatus();
  useInvitePolling();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');

  const submit = () => void run(() => redeemInvite(cleanInviteCode(code)));

  return (
    <Screen>
      <Field
        label="Code"
        value={code}
        onChangeText={setCode}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect={false}
        spellCheck={false}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <ErrorText code={error} />
      <Button title="Pair" disabled={busy} onPress={submit} />
      {/* The header has a back button, except when this screen was opened directly. */}
      {canGoBack ? null : (
        <Button title="Back" onPress={() => router.replace('/pair')} />
      )}
    </Screen>
  );
}
