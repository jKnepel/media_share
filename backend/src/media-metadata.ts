import fs from "fs";
import path from "path";
import { writeJsonAtomic } from "./json-file";

type MediaSubdir = "images" | "videos";
type OwnerMap = Record<string, string>;

// Which session uploaded which file. Kept in memory and written to disk on change,
// so reads never touch the disk.
const ownersByUploadDir = new Map<string, OwnerMap>();

function metadataPath(uploadDir: string): string {
  return path.join(uploadDir, ".owners.json");
}

function mediaKey(subdir: MediaSubdir, filename: string): string {
  return `${subdir}/${filename}`;
}

function getOwners(uploadDir: string): OwnerMap {
  let owners = ownersByUploadDir.get(uploadDir);
  if (!owners) {
    try {
      owners = JSON.parse(fs.readFileSync(metadataPath(uploadDir), "utf8")) as OwnerMap;
    } catch {
      owners = {};
    }
    ownersByUploadDir.set(uploadDir, owners);
  }
  return owners;
}

export function getOwner(uploadDir: string, subdir: MediaSubdir, filename: string): string | null {
  return getOwners(uploadDir)[mediaKey(subdir, filename)] ?? null;
}

export function getOwnersSnapshot(uploadDir: string): OwnerMap {
  return getOwners(uploadDir);
}

/** Records the uploading session for several files with a single write. */
export function setOwners(
  uploadDir: string,
  files: Array<{ subdir: MediaSubdir; filename: string }>,
  sessionId: string
): void {
  if (files.length === 0) return;
  const owners = getOwners(uploadDir);
  files.forEach((file) => {
    owners[mediaKey(file.subdir, file.filename)] = sessionId;
  });
  writeJsonAtomic(metadataPath(uploadDir), owners);
}

export function removeOwner(uploadDir: string, subdir: MediaSubdir, filename: string): void {
  const owners = getOwners(uploadDir);
  const key = mediaKey(subdir, filename);
  if (!(key in owners)) return;
  delete owners[key];
  writeJsonAtomic(metadataPath(uploadDir), owners);
}
