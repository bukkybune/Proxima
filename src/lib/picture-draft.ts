import { deleteFile, temporaryFile, type PictureBytes } from '@/lib/temporary-files';

/** A picture that was picked and not sent yet, so it can be drawn in the heart. */
export async function saveDraft(bytes: PictureBytes): Promise<string> {
  const file = temporaryFile();
  file.create();
  await file.write(bytes);
  return file.uri;
}

export const deleteDraft = deleteFile;
