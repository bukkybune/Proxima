import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';

import { deleteFile, type PictureBytes } from '@/lib/pictures';

/** A picture that was picked and not sent yet, so it can be drawn in the heart. */
export async function saveDraft(bytes: PictureBytes): Promise<string> {
  const file = new File(Paths.cache, `new-picture-${randomUUID()}.jpg`);
  file.create();
  await file.write(bytes);
  return file.uri;
}

export const deleteDraft = deleteFile;
