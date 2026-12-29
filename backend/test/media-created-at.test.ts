import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { getMediaCreatedAt } from "../src/media-created-at";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "media-share-dates-"));
const fallback = new Date("2000-01-01T00:00:00Z");

after(() => fs.rmSync(dir, { recursive: true, force: true }));

async function jpegWithExif(name: string, exif: Record<string, Record<string, string>>): Promise<string> {
  const file = path.join(dir, name);
  await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } })
    .jpeg()
    .withExif(exif)
    .toFile(file);
  return file;
}

// Minimal MP4 layout: ftyp, then moov containing only an mvhd box.
function mp4WithCreationTime(name: string, date: Date): string {
  const mvhd = Buffer.alloc(8 + 100);
  mvhd.writeUInt32BE(mvhd.length, 0);
  mvhd.write("mvhd", 4, "ascii");
  mvhd.writeUInt32BE(Math.floor(date.getTime() / 1000) + 2082844800, 12);

  const moov = Buffer.alloc(8);
  moov.writeUInt32BE(8 + mvhd.length, 0);
  moov.write("moov", 4, "ascii");

  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write("ftypisom", 4, "ascii");

  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.concat([ftyp, moov, mvhd]));
  return file;
}

test("uses the EXIF UTC offset when the camera stored one", async () => {
  const file = await jpegWithExif("offset.jpg", {
    IFD2: { DateTimeOriginal: "2024:06:15 14:30:00", OffsetTimeOriginal: "+02:00" },
  });
  assert.equal(getMediaCreatedAt(file, fallback).toISOString(), "2024-06-15T12:30:00.000Z");
});

test("reads EXIF dates without an offset as server-local time", async () => {
  const file = await jpegWithExif("local.jpg", { IFD0: { DateTime: "2023:01:02 03:04:05" } });
  assert.equal(
    getMediaCreatedAt(file, fallback).getTime(),
    new Date(2023, 0, 2, 3, 4, 5).getTime()
  );
});

test("reads the creation time from the MP4 movie header", () => {
  const created = new Date("2024-06-15T12:00:00Z");
  const file = mp4WithCreationTime("clip.mp4", created);
  assert.equal(getMediaCreatedAt(file, fallback).toISOString(), created.toISOString());
});

test("falls back for files without usable metadata", () => {
  const broken = path.join(dir, "broken.jpg");
  fs.writeFileSync(broken, "not a jpeg");
  const truncated = path.join(dir, "truncated.mp4");
  fs.writeFileSync(truncated, Buffer.from([0, 0, 0, 1]));

  assert.equal(getMediaCreatedAt(broken, fallback), fallback);
  assert.equal(getMediaCreatedAt(truncated, fallback), fallback);
  assert.equal(getMediaCreatedAt(path.join(dir, "missing.mov"), fallback), fallback);
});
