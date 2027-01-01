import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';

import { PanelRow } from '@/components/home-goals';
import { Button } from '@/components/ui';
import { useHomeExtras } from '@/state/home-extras';
import { usePairingStatus } from '@/state/pairing-status';

/** Home's row for the question of the day, as large as the one it takes the place of. */
export function QuestionRow({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { status, isOld } = usePairingStatus();
  const { skippedQuestion, isReady } = useHomeExtras();
  const pair = isOld ? null : status?.pair;
  const question = pair?.question;
  // Until the phone has said what was skipped, the row that is always there.
  if (!pair || !question || !isReady) return children;
  const { day, words, they_answered: theyAnswered, todo } = question;
  const isSkipped = skippedQuestion !== null && day <= skippedQuestion;
  // They answered it after all, and now there is something to read.
  if (isSkipped && todo === 'answer') return children;
  const open = () => router.navigate('/question');
  return (
    <PanelRow
      isLineCut
      title="Question of the day"
      line={theyAnswered ? `${pair.partner.display_name} has answered` : words}
      onPress={open}>
      <Button kind="small" title={todo === 'read' ? 'See' : 'Answer'} onPress={open} />
    </PanelRow>
  );
}
