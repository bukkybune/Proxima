import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

export type PictureBytes = Uint8Array<ArrayBuffer>;

/** Where the camera, the picker and the manipulator leave their copies. */
const THEIRS = ['ImagePicker', 'ImageManipulator'];

export function temporaryFile(): File {
  return new File(Paths.cache, `${randomUUID()}.jpg`);
}

export function deleteFile(uri: string) {
  try {
    new File(uri).delete();
  } catch {
    // Already gone.
  }
}

/** Written under another name first, so a file that has its real name is always whole. */
export async function writeWhole(folder: Directory, name: string, bytes: PictureBytes) {
  const temporary = temporaryFile();
  // Moving a file changes its `uri`, and only the temporary place should be cleared.
  const { uri } = temporary;
  try {
    temporary.create();
    await temporary.write(bytes);
    return await moveInto(folder, name, temporary);
  } finally {
    deleteFile(uri);
  }
}

export async function moveInto(folder: Directory, name: string, file: File): Promise<string> {
  folder.create({ intermediates: true, idempotent: true });
  const place = new File(folder, name);
  await file.move(place, { overwrite: true });
  return place.uri;
}

/**
 * For what is left when the app was closed halfway. The picker's copies still have a location. The
 * pictures being shown are in a folder of their own, and stay.
 */
export function clearTemporaryFiles() {
  try {
    for (const item of Paths.cache.list()) {
      const isLeftOver =
        item instanceof File ? item.name.endsWith('.jpg') : THEIRS.includes(item.name);
      if (isLeftOver) item.delete();
    }
  } catch {
    // Tried again at the next launch.
  }
}
