import { useEffect, useState } from 'react';

import { FormPage } from '@/components/page';
import { AppText, Button, ErrorText, Field } from '@/components/ui';
import { cleanInviteCode, formatInviteCode } from '@/lib/invite-code';
import { clearFilled } from '@/lib/kept-invite';
import { useInvite } from '@/state/invite-link';
import { usePairingStatus } from '@/state/pairing-status';
import { useAction } from '@/state/use-action';

export default function EnterCode() {
  const { filled } = useInvite();
  // Opened by hand later, it is empty again.
  useEffect(() => clearFilled, []);
  // The key starts the form again when a link is tapped while it is open.
  return <EnterCodeForm key={filled?.id ?? 0} given={filled?.code ?? null} />;
}

function EnterCodeForm({ given }: { given: string | null }) {
  const { redeemInvite } = usePairingStatus();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState(given ? formatInviteCode(given) : '');

  const submit = () => void run(() => redeemInvite(cleanInviteCode(code)));

  return (
    <FormPage title="Enter a code" fallback="/pair">
      {given ? <AppText>{'Your code is here already. Tap "Pair" to join them.'}</AppText> : null}
      <Field
        isSpaced
        // So that all of it is in view with the largest text too.
        maxFontSizeMultiplier={1.2}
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
