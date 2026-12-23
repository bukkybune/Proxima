import { readJpegSize, stripJpeg } from '@/lib/jpeg';
import { jpeg } from '@/test/fake-supabase';

const text = (value: string) => [...value].map((letter) => letter.charCodeAt(0));
const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 255,
  ...body,
];
const START = [0xff, 0xd8];
const END = [0xff, 0xd9];
const JFIF = segment(0xe0, [1, 2]);
const COLOUR = segment(0xe2, text('ICC_PROFILE'));
const TABLE = segment(0xdb, [1, 2, 3]);
// A stuffed 0xff and a restart marker, which are both part of the picture.
const SCAN = [...segment(0xda, [7]), 0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33];

const EXIF = segment(0xe1, text('Exif\0\0GPS'));
const PRIVATE = [
  EXIF,
  segment(0xe1, text('http://ns.adobe.com/xap/1.0/')),
  segment(0xe3, [1]),
  segment(0xed, text('Photoshop 3.0')),
  segment(0xef, [1]),
  segment(0xfe, text('taken at home')),
];

const strip = (...parts: number[][]) => {
  const stripped = stripJpeg(new Uint8Array(parts.flat()));
  return stripped && [...stripped];
};

it('removes everything private and leaves the rest byte for byte', () => {
  expect(strip(START, JFIF, ...PRIVATE, COLOUR, TABLE, SCAN, END)).toEqual(
    [START, JFIF, COLOUR, TABLE, SCAN, END].flat()
  );
});

it('looks between scans and drops what follows the end', () => {
  expect(strip(START, SCAN, EXIF, TABLE, SCAN, END, EXIF, [1, 2, 3])).toEqual(
    [START, SCAN, TABLE, SCAN, END].flat()
  );
});

it('accepts padding before a marker', () => {
  expect(strip(START, [0xff, 0xff], EXIF, SCAN, END)).toEqual([START, SCAN, END].flat());
});

it.each([
  ['nothing', []],
  ['a PNG', [0x89, 0x50, 0x4e, 0x47]],
  ['a JPEG without a picture', [START, EXIF, END]],
  ['a JPEG cut off in its picture', [START, SCAN]],
  ['a segment longer than the file', [START, [0xff, 0xe1, 0xff, 0xff, 1]]],
  ['a segment with no length', [START, [0xff, 0xe1, 0, 0], SCAN, END]],
  ['junk between segments', [START, [1, 2], SCAN, END]],
])('refuses %s', (_name, parts) => {
  expect(strip(...(parts as number[][]).map((part) => [part].flat()))).toBeNull();
});

it('reads the size from the header', () => {
  expect(readJpegSize(jpeg(1080, 810))).toEqual({ width: 1080, height: 810 });
  expect(readJpegSize(jpeg(60_000, 60_000))).toEqual({ width: 60_000, height: 60_000 });
});

it.each([
  ['not a JPEG', new Uint8Array(text('<html>'))],
  ['no size', new Uint8Array([START, SCAN, END].flat())],
  ['two sizes', new Uint8Array([...jpeg().slice(0, 15), ...jpeg().slice(2)])],
  ['a size of nothing', jpeg(0, 10)],
])('reads no size from %s', (_name, bytes) => {
  expect(readJpegSize(bytes)).toBeNull();
});
