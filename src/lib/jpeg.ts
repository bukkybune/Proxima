const START = 0xd8;
const END = 0xd9;
const SCAN = 0xda;
const COMMENT = 0xfe;

/** APP1 and APP3 to APP15 can hold EXIF, location and XMP. APP0 and APP2 (colour) stay. */
function isPrivate(marker: number): boolean {
  return marker === 0xe1 || (marker >= 0xe3 && marker <= 0xef) || marker === COMMENT;
}

/** Markers that stand alone, inside picture data. */
function isInsideScan(marker: number): boolean {
  return marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7);
}

/**
 * Copies a JPEG without anything that says where or how it was taken, and without whatever follows
 * its end. The picture data is not touched. Returns null if the bytes are not a whole JPEG.
 */
export function stripJpeg(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (bytes[0] !== 0xff || bytes[1] !== START) return null;
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let hasPicture = false;
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    // Any number of 0xff may come before a marker.
    while (bytes[at + 1] === 0xff) at += 1;
    const marker = bytes[at + 1];
    if (marker === END) {
      kept.push(bytes.subarray(at, at + 2));
      return hasPicture ? join(kept) : null;
    }
    const length = readNumber(bytes, at + 2);
    let end = at + 2 + length;
    if (!(length >= 2) || end > bytes.length) return null;
    if (marker === SCAN) {
      hasPicture = true;
      end = endOfScan(bytes, end);
    }
    if (!isPrivate(marker)) kept.push(bytes.subarray(at, end));
    at = end;
  }
  return null;
}

/**
 * The size a JPEG says it has, or null if it does not start like one. Reads only the header, so a
 * file that claims to be huge is caught before anything tries to draw it.
 */
export function readJpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== START) return null;
  let size: { width: number; height: number } | null = null;
  let at = 2;
  while (at + 3 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === SCAN) return size;
    const length = readNumber(bytes, at + 2);
    if (isFrame(marker)) {
      // Two sizes in one file is not something a camera makes.
      if (size || length < 8 || at + 8 >= bytes.length) return null;
      size = { height: readNumber(bytes, at + 5), width: readNumber(bytes, at + 7) };
      if (!size.width || !size.height) return null;
    }
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** SOF0 to SOF15 hold the size. C4, C8 and CC are something else. */
function isFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
}

function readNumber(bytes: Uint8Array, at: number): number {
  return (bytes[at] << 8) | bytes[at + 1];
}

function endOfScan(bytes: Uint8Array, from: number): number {
  let at = bytes.indexOf(0xff, from);
  while (at !== -1 && isInsideScan(bytes[at + 1])) at = bytes.indexOf(0xff, at + 2);
  return at === -1 ? bytes.length : at;
}

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
