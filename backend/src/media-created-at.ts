import fs from "fs";
import path from "path";

const QUICKTIME_EPOCH_OFFSET_SECONDS = 2082844800;
const JPEG_HEADER_BYTES = 512 * 1024;
const MOOV_BYTES = 1024 * 1024;
const MAX_TOP_LEVEL_BOXES = 1000;

const QUICKTIME_EXTENSIONS = new Set([
  ".3g2",
  ".3gp",
  ".heic",
  ".heif",
  ".m4v",
  ".mov",
  ".mp4",
]);

function isReasonableDate(date: Date): boolean {
  const year = date.getFullYear();
  return Number.isFinite(date.getTime()) && year >= 1990 && year <= 2100;
}

// EXIF stores local wall-clock time. Newer cameras also store the UTC offset
// ("+02:00"); without it the time is interpreted in the server's time zone.
function parseExifDate(value: string, offset?: string): Date | null {
  const match = value.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;

  const [, year, month, day, hour, minute, second] = match;
  const offsetMatch = offset?.trim().match(/^([+-])(\d{2}):(\d{2})$/);
  let date: Date;

  if (offsetMatch) {
    const offsetMinutes = (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3])) * (offsetMatch[1] === "-" ? -1 : 1);
    date = new Date(
      Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
        - offsetMinutes * 60_000
    );
  } else {
    date = new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second)
    );
  }

  return isReasonableDate(date) ? date : null;
}

function readTiffAscii(buffer: Buffer, tiffOffset: number, valueOffset: number, count: number): string | null {
  const start = tiffOffset + valueOffset;
  const end = start + count;
  if (start < 0 || end > buffer.length) return null;
  return buffer.toString("ascii", start, end).replace(/\0+$/, "");
}

// Date tags and the tag holding their UTC offset, most specific first:
// DateTimeOriginal, DateTimeDigitized, DateTime.
const EXIF_DATE_TAGS: Array<[dateTag: number, offsetTag: number]> = [
  [0x9003, 0x9011],
  [0x9004, 0x9012],
  [0x0132, 0x9010],
];
const EXIF_ASCII_TAGS = new Set(EXIF_DATE_TAGS.flat());

/** Collects the ASCII date and offset tags of an IFD and its nested Exif IFD. */
function readIfdTags(
  buffer: Buffer,
  tiffOffset: number,
  ifdOffset: number,
  littleEndian: boolean,
  tags: Map<number, string>,
  depth = 0
): void {
  const ifdStart = tiffOffset + ifdOffset;
  if (depth > 1 || ifdStart < 0 || ifdStart + 2 > buffer.length) return;

  const readUInt16 = littleEndian ? Buffer.prototype.readUInt16LE : Buffer.prototype.readUInt16BE;
  const readUInt32 = littleEndian ? Buffer.prototype.readUInt32LE : Buffer.prototype.readUInt32BE;
  const entryCount = readUInt16.call(buffer, ifdStart);

  for (let i = 0; i < entryCount; i += 1) {
    const entryOffset = ifdStart + 2 + i * 12;
    if (entryOffset + 12 > buffer.length) return;

    const tag = readUInt16.call(buffer, entryOffset);
    const type = readUInt16.call(buffer, entryOffset + 2);
    const count = readUInt32.call(buffer, entryOffset + 4);

    if (tag === 0x8769) {
      readIfdTags(buffer, tiffOffset, readUInt32.call(buffer, entryOffset + 8), littleEndian, tags, depth + 1);
      continue;
    }

    if (!EXIF_ASCII_TAGS.has(tag) || type !== 2 || count <= 1 || tags.has(tag)) continue;

    const valueOffset = count <= 4
      ? entryOffset + 8 - tiffOffset
      : readUInt32.call(buffer, entryOffset + 8);
    const value = readTiffAscii(buffer, tiffOffset, valueOffset, count);
    if (value) tags.set(tag, value);
  }
}

/** Reads up to `length` bytes from the start of a file without loading the rest. */
function readFileStart(file: string, length: number): Buffer {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

function readJpegExifCreatedAt(file: string): Date | null {
  // The EXIF segment sits near the start of the file.
  const buffer = readFileStart(file, JPEG_HEADER_BYTES);
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 4 < buffer.length) {
    if (buffer[offset] !== 0xff) return null;

    const marker = buffer[offset + 1];
    const segmentLength = buffer.readUInt16BE(offset + 2);
    const segmentStart = offset + 4;
    const segmentEnd = offset + 2 + segmentLength;
    if (segmentEnd > buffer.length) return null;

    if (marker === 0xe1 && buffer.toString("ascii", segmentStart, segmentStart + 6) === "Exif\0\0") {
      const tiffOffset = segmentStart + 6;
      const endian = buffer.toString("ascii", tiffOffset, tiffOffset + 2);
      const littleEndian = endian === "II";
      if (!littleEndian && endian !== "MM") return null;

      const firstIfdOffset = littleEndian
        ? buffer.readUInt32LE(tiffOffset + 4)
        : buffer.readUInt32BE(tiffOffset + 4);
      const tags = new Map<number, string>();
      readIfdTags(buffer, tiffOffset, firstIfdOffset, littleEndian, tags);

      for (const [dateTag, offsetTag] of EXIF_DATE_TAGS) {
        const value = tags.get(dateTag);
        const date = value ? parseExifDate(value, tags.get(offsetTag)) : null;
        if (date) return date;
      }
      return null;
    }

    offset = segmentEnd;
  }

  return null;
}

function quickTimeDateFromSeconds(seconds: number): Date | null {
  if (seconds <= QUICKTIME_EPOCH_OFFSET_SECONDS) return null;

  const date = new Date((seconds - QUICKTIME_EPOCH_OFFSET_SECONDS) * 1000);
  return isReasonableDate(date) ? date : null;
}

// Finds the movie header (moov > mvhd) by reading only the box headers and the
// start of the moov box, so multi-gigabyte videos are never loaded into memory.
function readQuickTimeCreatedAt(file: string): Date | null {
  const fd = fs.openSync(file, "r");
  try {
    const fileSize = fs.fstatSync(fd).size;
    const header = Buffer.alloc(16);
    let offset = 0;

    for (let boxes = 0; boxes < MAX_TOP_LEVEL_BOXES && offset + 8 <= fileSize; boxes += 1) {
      if (fs.readSync(fd, header, 0, 16, offset) < 8) return null;

      let size = header.readUInt32BE(0);
      const type = header.toString("ascii", 4, 8);
      let headerSize = 8;

      if (size === 1) {
        size = Number(header.readBigUInt64BE(8));
        headerSize = 16;
      } else if (size === 0) {
        size = fileSize - offset;
      }
      if (size < headerSize) return null;

      if (type === "moov") {
        const length = Math.min(size - headerSize, MOOV_BYTES, fileSize - offset - headerSize);
        if (length <= 0) return null;
        const moov = Buffer.alloc(length);
        const bytesRead = fs.readSync(fd, moov, 0, length, offset + headerSize);
        return readMovieHeaderDate(moov.subarray(0, bytesRead));
      }

      offset += size;
    }

    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/** Scans the children of a moov box for the mvhd creation time. */
function readMovieHeaderDate(moov: Buffer): Date | null {
  let offset = 0;
  while (offset + 8 <= moov.length) {
    const size = moov.readUInt32BE(offset);
    const type = moov.toString("ascii", offset + 4, offset + 8);
    if (size < 8) return null;

    if (type === "mvhd") {
      if (offset + 20 > moov.length) return null;
      const version = moov[offset + 8];
      const createdAtSeconds = version === 1
        ? Number(moov.readBigUInt64BE(offset + 12))
        : moov.readUInt32BE(offset + 12);
      return quickTimeDateFromSeconds(createdAtSeconds);
    }

    offset += size;
  }

  return null;
}

export function getMediaCreatedAt(file: string, fallback: Date): Date {
  try {
    const ext = path.extname(file).toLowerCase();
    const metadataDate = ext === ".jpg" || ext === ".jpeg"
      ? readJpegExifCreatedAt(file)
      : QUICKTIME_EXTENSIONS.has(ext)
        ? readQuickTimeCreatedAt(file)
        : null;

    return metadataDate ?? fallback;
  } catch {
    return fallback;
  }
}
