import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { Announcement, Button } from '@/components/ui';
import { sendCode } from '@/lib/auth';
import { msUntilAgain, type EmailKind } from '@/lib/email-again';
import { useAction } from '@/state/use-action';
import { ERROR_MESSAGES } from '@/types/pairing';

/** Another code, a minute after the last one. */
export function ResendEmail({ kind, email }: { kind: EmailKind; email: string }) {
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);
  const [seconds, update] = useSecondsUntilAgain(kind, email);

  function resend() {
    setSent(false);
    void run(async () => {
      const failure = await sendCode(kind, email);
      setSent(!failure);
      update();
      return failure;
    });
  }

  return (
    <>
      <Button
        kind="link"
        title={seconds > 0 ? `Send it again in ${seconds}\u00a0s` : 'Send it again'}
        disabled={busy || seconds > 0}
        onPress={resend}
      />
      <Announcement
        message={sent ? 'Sent.' : error && ERROR_MESSAGES[error]}
        style={{ textAlign: 'center' }}
      />
    </>
  );
}

const secondsLeft = (kind: EmailKind, email: string) => Math.ceil(msUntilAgain(kind, email) / 1000);

function useSecondsUntilAgain(kind: EmailKind, email: string) {
  const [seconds, setSeconds] = useState(() => secondsLeft(kind, email));
  const update = useCallback(() => setSeconds(secondsLeft(kind, email)), [kind, email]);
  useEffect(() => {
    const timer = setInterval(update, 1000);
    // Timers stand still while the person looks for the email.
    const subscription = AppState.addEventListener('change', update);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [update]);
  return [seconds, update] as const;
}
