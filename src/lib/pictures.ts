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
import type { ErrorCode } from '@/types/pairing';
import { MAX_PICTURE_BYTES, PICTURES_BUCKET } from '@/types/sharing';

export type PictureSource = 'camera' | 'library';
export type PictureBytes = Uint8Array<ArrayBuffer>;

type Picked = { uri: string; width: number; height: number };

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
    const bytes = await prepare(assets[0]);
    return bytes ? { ok: true, data: bytes } : { ok: false, error: 'picture_unreadable' };
  } catch {
    return { ok: false, error: 'unexpected' };
  }
}

async function prepare(picked: Picked): Promise<PictureBytes | null> {
  try {
    for (const { longest, compress } of SIZES) {
      const bytes = stripJpeg(await shrink(picked, longest, compress));
      if (!bytes) return null;
      if (bytes.length <= MAX_PICTURE_BYTES) return bytes;
    }
    return null;
  } catch {
    return null;
  } finally {
    // The picker's copy still has the location in it.
    deleteFile(picked.uri);
  }
}

async function shrink(picked: Picked, longest: number, compress: number): Promise<Uint8Array> {
  let image = await resize(picked.uri, picked, longest);
  // Some phones report the size of a turned picture before turning it.
  if (Math.max(image.width, image.height) > longest) image = await resize(image, image, longest);
  const saved = await image.saveAsync({ compress, format: SaveFormat.JPEG });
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

function resize(
  source: string | ImageRef,
  { width, height }: { width: number; height: number },
  longest: number
): Promise<ImageRef> {
  const context = ImageManipulator.manipulate(source);
  if (Math.max(width, height) > longest) {
    context.resize(width >= height ? { width: longest } : { height: longest });
  }
  return context.renderAsync();
}

export function deleteFile(uri: string) {
  try {
    new File(uri).delete();
  } catch {
    // Already gone.
  }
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
