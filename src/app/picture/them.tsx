import { useRouter } from 'expo-router';

import { sayPicture } from '@/components/mood';
import { NudgePanel } from '@/components/nudge-panel';
import { PicturePage } from '@/components/picture-page';
import { usePairingStatus } from '@/state/pairing-status';
import { useSharing } from '@/state/sharing';

export default function TheirPicture() {
  const router = useRouter();
  const { status } = usePairingStatus();
  const { them } = useSharing();
  if (!status?.pair) return null;

  const { pair } = status;
  const { display_name: name } = pair.partner;
  return (
    <PicturePage
      who={name}
      label={sayPicture(`${name}'s`, them)}
      picture={them.picture}
      mood={them.mood}
      action={them.picture ? 'Send a picture back' : 'Send a picture'}
      onAction={() => router.navigate('/new-picture')}>
      <NudgePanel key={pair.paired_at} partner={name} pairedAt={pair.paired_at} nudges={pair.nudges} />
    </PicturePage>
  );
}
