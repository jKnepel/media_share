import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import sharp from "sharp";

type MediaSubdir = "images" | "videos";
/** Smaller versions generated from an upload: grid thumbnails and lightbox previews. */
export type DerivedKind = "thumbnails" | "previews";

const FFMPEG_TIMEOUT_MS = 60_000;
/** Images below this size are shown as they are; a preview would save little. */
const PREVIEW_MIN_BYTES = 1024 * 1024;

// FFMPEG_PATH wins; the bundled ffmpeg-static binary is a dev dependency for local use.
function resolveFfmpegPath(): string {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const bundled = require("ffmpeg-static") as string | null;
    return bundled && fs.existsSync(bundled) ? bundled : "ffmpeg";
  } catch {
    return "ffmpeg";
  }
}

export function ensureDerivedDirs(uploadDir: string): void {
  ["thumbnails/images", "thumbnails/videos", "previews/images"].forEach((dir) => {
    fs.mkdirSync(path.join(uploadDir, dir), { recursive: true });
  });
}

function derivedExtension(kind: DerivedKind, subdir: MediaSubdir): string {
  return kind === "thumbnails" && subdir === "videos" ? ".jpg" : ".webp";
}

function derivedPath(uploadDir: string, kind: DerivedKind, subdir: MediaSubdir, filename: string): string {
  return path.join(uploadDir, kind, subdir, `${filename}${derivedExtension(kind, subdir)}`);
}

/** URL of the thumbnail. It is created on first request if it does not exist yet. */
export function thumbnailUrl(subdir: MediaSubdir, filename: string): string {
  return `/media/thumbnails/${subdir}/${filename}${derivedExtension("thumbnails", subdir)}`;
}

/** URL of the lightbox preview, or null when the original should be shown directly. */
export function previewUrl(subdir: MediaSubdir, filename: string, size: number): string | null {
  // Animated GIFs would lose their animation, small images gain nothing.
  if (subdir !== "images" || size < PREVIEW_MIN_BYTES || filename.toLowerCase().endsWith(".gif")) return null;
  return `/media/previews/images/${filename}.webp`;
}

/** The original filename for a thumbnail or preview filename, or null if it is not one. */
export function originalFilename(kind: DerivedKind, subdir: MediaSubdir, derivedFilename: string): string | null {
  const extension = derivedExtension(kind, subdir);
  return derivedFilename.endsWith(extension) ? derivedFilename.slice(0, -extension.length) : null;
}

export function removeDerived(uploadDir: string, subdir: MediaSubdir, filename: string): void {
  (["thumbnails", "previews"] as const).forEach((kind) => {
    fs.rmSync(derivedPath(uploadDir, kind, subdir, filename), { force: true });
  });
}

async function generateImage(source: string, target: string, maxSize: number, quality: number): Promise<void> {
  await sharp(source, { animated: false })
    .rotate()
    .resize({ width: maxSize, height: maxSize, fit: "inside", withoutEnlargement: true })
    .webp({ quality })
    .toFile(target);
}

function runFfmpeg(source: string, target: string, seekSeconds: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error",
      "-ss", String(seekSeconds),
      "-i", source,
      "-frames:v", "1",
      "-vf", "scale=640:480:force_original_aspect_ratio=decrease",
      "-q:v", "5",
      "-f", "mjpeg",
      target,
    ]);

    // A stuck FFmpeg would otherwise block every thumbnail queued after it.
    const timeout = setTimeout(() => ffmpeg.kill("SIGKILL"), FFMPEG_TIMEOUT_MS);

    let errorOutput = "";
    ffmpeg.stderr.on("data", (chunk: Buffer) => {
      errorOutput += chunk.toString();
    });

    ffmpeg.on("error", (error) => {
      clearTimeout(timeout);
      reject(new Error(`Unable to start FFmpeg: ${error.message}`));
    });
    ffmpeg.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg failed: ${errorOutput.trim()}`));
    });
  });
}

async function generateVideoThumbnail(source: string, target: string): Promise<void> {
  // Take the frame at one second. Clips shorter than that yield nothing there
  // (FFmpeg fails or writes no frame), so fall back to the first frame.
  let lastError: unknown = new Error("FFmpeg produced no frame.");
  for (const seekSeconds of [1, 0]) {
    try {
      await runFfmpeg(source, target, seekSeconds);
      if (fs.existsSync(target) && fs.statSync(target).size > 0) return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function generate(uploadDir: string, kind: DerivedKind, subdir: MediaSubdir, filename: string): Promise<void> {
  const source = path.join(uploadDir, subdir, filename);
  const target = derivedPath(uploadDir, kind, subdir, filename);
  // Written under a temporary name so a half-written file is never served.
  const tmp = `${target}.tmp`;

  try {
    if (subdir === "videos") await generateVideoThumbnail(source, tmp);
    else if (kind === "thumbnails") await generateImage(source, tmp, 640, 72);
    else await generateImage(source, tmp, 2048, 80);
    fs.renameSync(tmp, target);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// One job at a time per kind: thumbnails for a large upload must not starve the
// server, and a preview someone is waiting for must not queue behind them.
const queues: Record<DerivedKind, Promise<unknown>> = {
  thumbnails: Promise.resolve(),
  previews: Promise.resolve(),
};
const pending = new Map<string, Promise<string | null>>();
// Files that could not be converted (unsupported codec, broken file). Not retried until restart.
const failed = new Set<string>();

/**
 * Returns the path of the thumbnail or preview, creating it first if needed.
 * Resolves to null when it cannot be created.
 */
export function ensureDerived(
  uploadDir: string,
  kind: DerivedKind,
  subdir: MediaSubdir,
  filename: string
): Promise<string | null> {
  const target = derivedPath(uploadDir, kind, subdir, filename);
  if (fs.existsSync(target)) return Promise.resolve(target);
  if (failed.has(target)) return Promise.resolve(null);

  let job = pending.get(target);
  if (!job) {
    job = queues[kind].then(async () => {
      try {
        await generate(uploadDir, kind, subdir, filename);
        return target;
      } catch (error) {
        // The original may have been deleted while the job was waiting.
        if (fs.existsSync(path.join(uploadDir, subdir, filename))) {
          failed.add(target);
          console.warn(`Could not create ${kind} file for ${subdir}/${filename}:`, error);
        }
        return null;
      } finally {
        pending.delete(target);
      }
    });
    queues[kind] = job;
    pending.set(target, job);
  }
  return job;
}

/** Creates the thumbnail in the background, e.g. right after an upload. */
export function queueThumbnailGeneration(uploadDir: string, subdir: MediaSubdir, filename: string): void {
  void ensureDerived(uploadDir, "thumbnails", subdir, filename);
}
