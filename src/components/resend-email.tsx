import { useState } from 'react';

import { Announcement, Button } from '@/components/ui';
import { resendConfirmation } from '@/lib/auth';
import { useAction } from '@/state/use-action';
import { ERROR_MESSAGES } from '@/types/pairing';

export function ResendEmail({ email }: { email: string }) {
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);

  function resend() {
    setSent(false);
    void run(async () => {
      const failure = await resendConfirmation(email);
      setSent(!failure);
      return failure;
    });
  }

  return (
    <>
      <Button title="Send it again" disabled={busy} onPress={resend} />
      <Announcement message={sent ? 'Sent.' : error && ERROR_MESSAGES[error]} />
    </>
  );
}
