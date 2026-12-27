import { useState } from 'react';

import { FormPage } from '@/components/page';
import { Button, ErrorText, Field } from '@/components/ui';
import { cleanInviteCode } from '@/lib/invite-code';
import { usePairingStatus } from '@/state/pairing-status';
import { useAction } from '@/state/use-action';

export default function EnterCode() {
  const { redeemInvite } = usePairingStatus();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');

  const submit = () => void run(() => redeemInvite(cleanInviteCode(code)));

  return (
    <FormPage title="Enter a code" fallback="/pair">
      <Field
        isSpaced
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
      <Button kind="main" title="Pair" disabled={busy} onPress={submit} />
    </FormPage>
  );
}
