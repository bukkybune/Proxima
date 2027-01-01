import { tidyEmail } from '@/lib/text';
import { EMAIL_AGAIN_MS } from '@/types/join';

/** What a code in an email is for. */
export type EmailKind = 'confirm' | 'password';

// Outside of any screen, so that leaving one and coming back does not start the minute again.
const sentAt = new Map<string, number>();

const keyOf = (kind: EmailKind, email: string) => `${kind} ${tidyEmail(email)}`;

export function noteSent(kind: EmailKind, email: string) {
  sentAt.set(keyOf(kind, email), Date.now());
}

/** How long until another one can be asked for. Says nothing about whether there is an account. */
export function msUntilAgain(kind: EmailKind, email: string): number {
  const since = Date.now() - (sentAt.get(keyOf(kind, email)) ?? -Infinity);
  // Below zero the phone's clock was changed.
  return since >= 0 && since < EMAIL_AGAIN_MS ? EMAIL_AGAIN_MS - since : 0;
}
