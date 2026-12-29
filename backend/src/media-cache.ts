import fs from "fs";
import path from "path";
import { getMediaCreatedAt } from "./media-created-at";
import { getOwnersSnapshot } from "./media-metadata";
import { writeJsonAtomic } from "./json-file";

export type MediaSubdir = "images" | "videos";

export interface CachedMediaEntry {
  filename: string;
  size: number;
  mtimeMs: number;
  createdAt: string;
  url: string;
  type: MediaSubdir;
  ownerId: string | null;
}

interface MediaCacheFile {
  version: 1;
  items: Record<string, CachedMediaEntry>;
}

const MEDIA_SUBDIRS: MediaSubdir[] = ["images", "videos"];
const cacheByUploadDir = new Map<string, MediaCacheFile>();

function metadataCachePath(uploadDir: string): string {
  return path.join(uploadDir, ".media-cache.json");
}

function mediaKey(subdir: MediaSubdir, filename: string): string {
  return `${subdir}/${filename}`;
}

function emptyCache(): MediaCacheFile {
  return { version: 1, items: {} };
}

function readCacheFile(uploadDir: string): MediaCacheFile {
  try {
    const cache = JSON.parse(fs.readFileSync(metadataCachePath(uploadDir), "utf8")) as MediaCacheFile;
    if (cache.version === 1 && cache.items && typeof cache.items === "object") return cache;
  } catch {
    // A missing or invalid cache is rebuilt from the volume.
  }

  return emptyCache();
}

function writeCacheFile(uploadDir: string, cache: MediaCacheFile): void {
  writeJsonAtomic(metadataCachePath(uploadDir), cache);
}

function getCache(uploadDir: string): MediaCacheFile {
  let cache = cacheByUploadDir.get(uploadDir);
  if (!cache) {
    cache = readCacheFile(uploadDir);
    cacheByUploadDir.set(uploadDir, cache);
  }
  return cache;
}

function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((filename) => fs.statSync(path.join(dir, filename)).isFile());
}

function buildEntry(uploadDir: string, subdir: MediaSubdir, filename: string, ownerId: string | null): CachedMediaEntry {
  const file = path.join(uploadDir, subdir, filename);
  const stat = fs.statSync(file);

  return {
    filename,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    createdAt: getMediaCreatedAt(file, stat.birthtime).toISOString(),
    url: `/media/${subdir}/${filename}`,
    type: subdir,
    ownerId,
  };
}

function isFresh(entry: CachedMediaEntry | undefined, stat: fs.Stats, ownerId: string | null): entry is CachedMediaEntry {
  return !!entry
    && entry.size === stat.size
    && entry.mtimeMs === stat.mtimeMs
    && entry.ownerId === ownerId
    && !Number.isNaN(Date.parse(entry.createdAt));
}

export function ensureMediaMetadataCache(uploadDir: string): void {
  const cache = readCacheFile(uploadDir);
  const owners = getOwnersSnapshot(uploadDir);
  const nextItems: Record<string, CachedMediaEntry> = {};
  let changed = false;

  MEDIA_SUBDIRS.forEach((subdir) => {
    const dir = path.join(uploadDir, subdir);
    listFiles(dir).forEach((filename) => {
      const key = mediaKey(subdir, filename);
      const file = path.join(dir, filename);
      const stat = fs.statSync(file);
      const ownerId = owners[key] ?? null;
      const existing = cache.items[key];

      if (isFresh(existing, stat, ownerId)) {
        nextItems[key] = existing;
        return;
      }

      nextItems[key] = buildEntry(uploadDir, subdir, filename, ownerId);
      changed = true;
    });
  });

  if (Object.keys(cache.items).length !== Object.keys(nextItems).length) changed = true;

  const nextCache: MediaCacheFile = { version: 1, items: nextItems };
  cacheByUploadDir.set(uploadDir, nextCache);
  if (changed || !fs.existsSync(metadataCachePath(uploadDir))) writeCacheFile(uploadDir, nextCache);
}

/** Adds freshly uploaded files to the index with a single write. */
export function addMediaMetadata(
  uploadDir: string,
  files: Array<{ subdir: MediaSubdir; filename: string }>,
  ownerId: string | null
): void {
  if (files.length === 0) return;
  const cache = getCache(uploadDir);
  files.forEach(({ subdir, filename }) => {
    cache.items[mediaKey(subdir, filename)] = buildEntry(uploadDir, subdir, filename, ownerId);
  });
  writeCacheFile(uploadDir, cache);
}

export function removeMediaMetadata(uploadDir: string, subdir: MediaSubdir, filename: string): void {
  const cache = getCache(uploadDir);
  delete cache.items[mediaKey(subdir, filename)];
  writeCacheFile(uploadDir, cache);
}

/** All stored media, read from memory without touching the disk. */
export function listMedia(uploadDir: string): CachedMediaEntry[] {
  return Object.values(getCache(uploadDir).items);
}

/** Total size in bytes of all stored media, taken from the index. */
export function totalMediaBytes(uploadDir: string): number {
  return listMedia(uploadDir).reduce((total, item) => total + item.size, 0);
}
