import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import {
  launchCameraAsync,
  launchImageLibraryAsync,
  requestCameraPermissionsAsync,
  type ImagePickerOptions,
} from 'expo-image-picker';

import { isExpiredToken, uploadErrorCode } from '@/lib/errors';
import { readJpegSize, stripJpeg } from '@/lib/jpeg';
import { supabase } from '@/lib/supabase';
import { deleteFile, type PictureBytes } from '@/lib/temporary-files';
import type { ErrorCode } from '@/types/pairing';
import { MAX_PICTURE_BYTES, PICTURES_BUCKET } from '@/types/sharing';

export type PictureSource = 'camera' | 'library';

/** `data` is null when the person changed their mind. */
export type PickResult = { ok: true; data: PictureBytes | null } | { ok: false; error: ErrorCode };

/** The longest side of any picture this app sends. */
const MAX_PICTURE_SIDE = 1080;

const PICKER_OPTIONS: ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false };

/** Tried in order until the file is small enough. */
const SIZES = [
  { longest: MAX_PICTURE_SIDE, compress: 0.7 },
  { longest: MAX_PICTURE_SIDE, compress: 0.5 },
  { longest: 720, compress: 0.5 },
];

/** Asks for a picture and makes it small and free of its location, ready to save or send. */
export async function pickPicture(source: PictureSource): Promise<PickResult> {
  try {
    if (source === 'camera') {
      const { granted } = await requestCameraPermissionsAsync();
      if (!granted) return { ok: false, error: 'camera_not_allowed' };
    }
    const launch = source === 'camera' ? launchCameraAsync : launchImageLibraryAsync;
    const { canceled, assets } = await launch(PICKER_OPTIONS);
    if (canceled) return { ok: true, data: null };
    const bytes = await prepare(assets[0].uri);
    return bytes ? { ok: true, data: bytes } : { ok: false, error: 'picture_unreadable' };
  } catch {
    return { ok: false, error: 'unexpected' };
  }
}

async function prepare(uri: string): Promise<PictureBytes | null> {
  let image: ImageRef | null = null;
  try {
    // Made smaller while it is read, so a large photo is never in memory whole, and read only once.
    const bounds = { maxWidth: MAX_PICTURE_SIDE, maxHeight: MAX_PICTURE_SIDE };
    image = await ImageManipulator.manipulate(uri, bounds).renderAsync();
    for (const { longest, compress } of SIZES) {
      const bytes = stripJpeg(await saveAs(image, longest, compress));
      if (!bytes) return null;
      if (bytes.length <= MAX_PICTURE_BYTES) return bytes;
    }
    return null;
  } catch {
    return null;
  } finally {
    // JavaScript does not know how much memory a picture holds, so it would wait too long.
    image?.release?.();
    // The picker's copy still has the location in it.
    deleteFile(uri);
  }
}

async function saveAs(image: ImageRef, longest: number, compress: number): Promise<Uint8Array> {
  const { width, height } = image;
  const isSmallEnough = Math.max(width, height) <= longest;
  const smaller = isSmallEnough
    ? image
    : await ImageManipulator.manipulate(image)
        .resize(width >= height ? { width: longest } : { height: longest })
        .renderAsync();
  const saved = await smaller.saveAsync({ compress, format: SaveFormat.JPEG });
  if (smaller !== image) smaller.release?.();
  try {
    return await new File(saved.uri).bytes();
  } finally {
    deleteFile(saved.uri);
  }
}

/** For a file from someone else's phone, before it is kept or drawn. */
export function isSafePicture(bytes: Uint8Array): boolean {
  const size = readJpegSize(bytes);
  return size !== null && Math.max(size.width, size.height) <= MAX_PICTURE_SIDE;
}

/** Sends the file only. Nobody can see it until `finishPicture`. */
export async function uploadPicture(path: string, bytes: PictureBytes): Promise<ErrorCode | null> {
  const upload = async () => {
    const { error } = await supabase.storage.from(PICTURES_BUCKET).upload(path, bytes, {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: '0',
    });
    return error;
  };
  try {
    let error = await upload();
    if (error && isExpiredToken(error)) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.error?.status === 0) return 'network';
      error = await upload();
    }
    return error ? uploadErrorCode(error) : null;
  } catch {
    return 'unexpected';
  }
}
