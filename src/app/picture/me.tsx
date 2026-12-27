import { useRouter } from 'expo-router';

import { sayPicture } from '@/components/mood';
import { PicturePage } from '@/components/picture-page';
import { useSharing } from '@/state/sharing';

export default function MyPicture() {
  const router = useRouter();
  const { me } = useSharing();
  return (
    <PicturePage
      who="You"
      label={sayPicture('Your', me)}
      picture={me.picture}
      action="New picture"
      onAction={() => router.navigate('/new-picture')}
    />
  );
}
