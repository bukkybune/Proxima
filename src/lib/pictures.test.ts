import { File, Paths } from 'expo-file-system';
import { ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { pickPicture, uploadPicture } from '@/lib/pictures';
import { bucket, fakeSession, resetFakes, supabase } from '@/test/fake-supabase';
import { MAX_PICTURE_BYTES } from '@/types/sharing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const PICKED = 'file:///mock/cache/picked.jpg';
const SCAN = [0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9];
const JFIF = [0xff, 0xe0, 0x00, 0x04, 0x01, 0x02];

const cacheFiles = () => Paths.cache.list().map((item) => item.name);

function pickedAs(width: number, height: number) {
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: PICKED, width, height }],
  });
}

/** Makes the manipulator report these sizes, one per drawing, and save files this large. */
function draw(drawn: [width: number, height: number][], fileSizes: number[]) {
  const resizes: object[] = [];
  const compressions: (number | undefined)[] = [];
  jest.mocked(ImageManipulator.manipulate).mockImplementation(() => {
    const context = {
      resize: (size: object) => {
        resizes.push(size);
        return context;
      },
      renderAsync: async () => {
        const [width, height] = drawn.length > 1 ? drawn.shift()! : drawn[0];
        return {
          width,
          height,
          saveAsync: async ({ compress }: { compress?: number }) => {
            compressions.push(compress);
            const file = new File(Paths.cache, `manipulated-${compressions.length}.jpg`);
            const size = fileSizes.length > 1 ? fileSizes.shift()! : fileSizes[0];
            const bytes = new Uint8Array(size).fill(1);
            bytes.set([0xff, 0xd8, 0xff, 0xda, 0, 2]);
            bytes.set([0xff, 0xd9], size - 2);
            file.create();
            file.writeSync(bytes);
            return { uri: file.uri, width, height };
          },
        };
      },
    };
    return context as unknown as ReturnType<typeof ImageManipulator.manipulate>;
  });
  return { resizes, compressions };
}

const realManipulate = jest.mocked(ImageManipulator.manipulate).getMockImplementation()!;

beforeEach(() => {
  resetFakes({ session: fakeSession() });
  jest.mocked(ImageManipulator.manipulate).mockImplementation(realManipulate);
  new File(PICKED).create();
});

it('removes the location, leaves the picture alone, and leaves no files behind', async () => {
  const result = await pickPicture('library');
  expect(result).toMatchObject({ ok: true });
  expect([...(result.ok && result.data ? result.data : [])]).toEqual([0xff, 0xd8, ...JFIF, ...SCAN]);
  expect(cacheFiles()).toEqual([]);
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith({
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
  });
});

it.each([
  [4000, 3000, [{ width: 1080 }]],
  [3000, 4000, [{ height: 1080 }]],
  [1080, 700, []],
  [200, 100, []],
])('shrinks %d by %d, and never enlarges', async (width, height, expected) => {
  const { resizes, compressions } = draw([[1080, 810]], [100]);
  pickedAs(width, height);
  await pickPicture('library');
  expect(resizes).toEqual(expected);
  expect(compressions).toEqual([0.7]);
});

it('shrinks again when the phone gave the size before turning the picture', async () => {
  const { resizes } = draw([[1080, 1440], [810, 1080]], [100]);
  pickedAs(4000, 3000);
  await pickPicture('library');
  expect(resizes).toEqual([{ width: 1080 }, { height: 1080 }]);
});

it('tries smaller until it fits', async () => {
  const { resizes, compressions } = draw([[720, 540]], [MAX_PICTURE_BYTES + 1, MAX_PICTURE_BYTES + 1, 100]);
  expect(await pickPicture('library')).toMatchObject({ ok: true });
  expect(resizes).toEqual([{ width: 1080 }, { width: 1080 }, { width: 720 }]);
  expect(compressions).toEqual([0.7, 0.5, 0.5]);
  expect(cacheFiles()).toEqual([]);
});

it('gives up on one that never fits', async () => {
  draw([[720, 540]], [MAX_PICTURE_BYTES + 1]);
  expect(await pickPicture('library')).toEqual({ ok: false, error: 'picture_unreadable' });
  expect(cacheFiles()).toEqual([]);
});

it.each([
  ['cannot be opened', () => jest.mocked(ImageManipulator.manipulate).mockImplementation(() => {
    throw new Error('no');
  })],
  ['does not come out as a JPEG', () => jest.spyOn(File.prototype, 'bytes').mockResolvedValueOnce(new Uint8Array([1, 2, 3]))],
])('says so when a picture %s, and still tidies up', async (_name, arrange) => {
  arrange();
  expect(await pickPicture('library')).toEqual({ ok: false, error: 'picture_unreadable' });
  expect(cacheFiles()).toEqual([]);
});

it('asks before using the camera', async () => {
  expect(await pickPicture('camera')).toMatchObject({ ok: true });
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({
    granted: false,
  } as ImagePicker.CameraPermissionResponse);
  expect(await pickPicture('camera')).toEqual({ ok: false, error: 'camera_not_allowed' });
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);
});

it('does nothing when cancelled', async () => {
  jest
    .mocked(ImagePicker.launchImageLibraryAsync)
    .mockResolvedValueOnce({ canceled: true, assets: null });
  expect(await pickPicture('library')).toEqual({ ok: true, data: null });
});

describe('uploading', () => {
  const bytes = new Uint8Array([1, 2]);

  it('sends plain bytes that replace an earlier try', async () => {
    expect(await uploadPicture('a.jpg', bytes)).toBeNull();
    expect(supabase.storage.from).toHaveBeenCalledWith('pictures');
    expect(bucket.upload).toHaveBeenCalledWith('a.jpg', bytes, {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: '0',
    });
  });

  it('refreshes an expired token and tries once more', async () => {
    bucket.upload.mockResolvedValueOnce({ error: { status: 400, message: 'jwt expired' } });
    expect(await uploadPicture('a.jpg', bytes)).toBeNull();
    expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(bucket.upload).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ message: 'Network request failed' }, 'network'],
    [{ status: 400, message: 'no' }, 'unexpected'],
  ])('maps %j to %s', async (error, expected) => {
    bucket.upload.mockResolvedValue({ error });
    expect(await uploadPicture('a.jpg', bytes)).toBe(expected);
    expect(bucket.upload).toHaveBeenCalledTimes(1);
  });
});
