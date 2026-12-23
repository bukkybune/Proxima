import { useRouter } from 'expo-router';

import { sayPicture } from '@/components/mood';
import { PicturePage } from '@/components/picture-page';
import { usePairingStatus } from '@/state/pairing-status';
import { useSharing } from '@/state/sharing';

export default function TheirPicture() {
  const router = useRouter();
  const { status } = usePairingStatus();
  const { them } = useSharing();
  if (!status?.pair) return null;

  const { display_name: name } = status.pair.partner;
  return (
    <PicturePage
      who={name}
      label={sayPicture(`${name}'s`, them)}
      picture={them.picture}
      mood={them.mood}
      action={them.picture ? 'Send a picture back' : 'Send a picture'}
      onAction={() => router.navigate('/new-picture')}
    />
  );
}
