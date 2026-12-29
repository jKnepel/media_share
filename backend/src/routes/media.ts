import { Router, Request, Response } from "express";
import path from "path";
import fs from "fs";
import { ZipArchive, type Archiver } from "archiver";
import { authMiddleware } from "../middleware/auth";
import { getOwner, removeOwner } from "../media-metadata";
import { listMedia, removeMediaMetadata, totalMediaBytes, type MediaSubdir } from "../media-cache";
import { SUPPORTED_IMAGE_EXTENSIONS, SUPPORTED_VIDEO_EXTENSIONS } from "../media-types";
import {
  ensureDerived,
  originalFilename,
  previewUrl,
  removeDerived,
  thumbnailUrl,
  type DerivedKind,
} from "../thumbnails";

const router = Router();

router.use(authMiddleware);

// Every supported type, also ones ALLOWED_EXTENSIONS no longer accepts for upload,
// so files uploaded earlier stay viewable.
const SERVED_INLINE_EXTENSIONS = new Set([...SUPPORTED_IMAGE_EXTENSIONS, ...SUPPORTED_VIDEO_EXTENSIONS]);

// Uploaded files are untrusted: never let a browser guess their type or run them as a page.
// Anything outside the supported types (e.g. files from older versions) is download-only.
// Filenames are unique and files never change, so browsers may keep them; "private"
// because they are behind the password and must not be stored by shared caches.
function sendMediaFile(res: Response, file: string): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox");
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  if (!SERVED_INLINE_EXTENSIONS.has(path.extname(file).toLowerCase())) {
    res.setHeader("Content-Type", "application/octet-stream");
    res.attachment(path.basename(file));
  }
  res.sendFile(file, { cacheControl: false });
}

function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => {
    const stat = fs.statSync(path.join(dir, f));
    return stat.isFile();
  });
}

function isAdminSession(res: Response): boolean {
  return res.locals.sessionRole === "admin";
}

function deleteMediaFile(
  req: Request<{ filename: string }>,
  res: Response,
  subdir: "images" | "videos"
): void {
  const uploadDir: string = req.app.locals.uploadDir;
  const filename = path.basename(req.params.filename);
  const file = path.join(uploadDir, subdir, filename);

  if (!fs.existsSync(file)) {
    res.status(404).json({ error: `${subdir === "images" ? "Image" : "Video"} not found.` });
    return;
  }

  const sessionId = res.locals.sessionId as string | undefined;
  const ownerId = getOwner(uploadDir, subdir, filename);
  if (!isAdminSession(res) && (!sessionId || ownerId !== sessionId)) {
    res.status(403).json({ error: "Only the uploading session can delete this file." });
    return;
  }

  fs.unlinkSync(file);
  removeDerived(uploadDir, subdir, filename);
  removeOwner(uploadDir, subdir, filename);
  removeMediaMetadata(uploadDir, subdir, filename);
  res.status(204).send();
}

function addDirectoryToArchive(archive: Archiver, uploadDir: string, subdir: "images" | "videos"): void {
  const dir = path.join(uploadDir, subdir);
  listFiles(dir).forEach((filename) => {
    archive.file(path.join(dir, filename), { name: `${subdir}/${filename}` });
  });
}

function parseMediaPath(mediaPath: unknown): { subdir: MediaSubdir; filename: string } | null {
  if (typeof mediaPath !== "string") return null;

  const match = mediaPath.match(/^\/media\/(images|videos)\/([^/]+)$/);
  if (!match) return null;

  return {
    subdir: match[1] as MediaSubdir,
    filename: path.basename(match[2]),
  };
}

function addSelectedFilesToArchive(archive: Archiver, uploadDir: string, mediaPaths: unknown[]): number {
  const seen = new Set<string>();
  let added = 0;

  mediaPaths.forEach((mediaPath) => {
    const parsed = parseMediaPath(mediaPath);
    if (!parsed) return;

    const key = `${parsed.subdir}/${parsed.filename}`;
    if (seen.has(key)) return;

    const file = path.join(uploadDir, parsed.subdir, parsed.filename);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return;

    seen.add(key);
    added += 1;
    archive.file(file, { name: key });
  });

  return added;
}

// Photos and videos are already compressed, so the ZIP only stores them.
function createArchive(): Archiver {
  return new ZipArchive({ store: true });
}

function streamArchive(res: Response, archive: Archiver): void {
  res.on("close", () => {
    if (!res.writableFinished) archive.abort();
  });

  archive.on("error", () => {
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to create ZIP archive." });
    } else {
      res.end();
    }
  });

  archive.pipe(res);
  archive.finalize();
}

// The whole library in one response, newest first. The frontend filters and sorts it.
// Built from memory only; thumbnails and previews are created when first requested.
router.get("/all", (req: Request, res: Response) => {
  const uploadDir: string = req.app.locals.uploadDir;
  const sessionId = res.locals.sessionId as string | undefined;
  const isAdmin = isAdminSession(res);

  const items = listMedia(uploadDir)
    .map((item) => ({
      filename: item.filename,
      size: item.size,
      createdAt: item.createdAt,
      url: item.url,
      type: item.type,
      thumbnailUrl: thumbnailUrl(item.type, item.filename),
      previewUrl: previewUrl(item.type, item.filename, item.size),
      canDelete: isAdmin || (!!sessionId && item.ownerId === sessionId),
    }))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const images = items.filter((item) => item.type === "images").length;

  // Stored by the browser but checked on every use: an unchanged list is answered with 304.
  res.setHeader("Cache-Control", "private, no-cache");
  res.json({
    items,
    counts: { all: items.length, images, videos: items.length - images },
  });
});

router.get("/download-all", (req: Request, res: Response) => {
  if (!isAdminSession(res)) {
    res.status(403).json({ error: "Only admins can download all media." });
    return;
  }

  const uploadDir: string = req.app.locals.uploadDir;
  const archive = createArchive();

  res.attachment(`media-${new Date().toISOString().slice(0, 10)}.zip`);
  addDirectoryToArchive(archive, uploadDir, "images");
  addDirectoryToArchive(archive, uploadDir, "videos");
  streamArchive(res, archive);
});

router.get("/stats", (req: Request, res: Response) => {
  if (!isAdminSession(res)) {
    res.status(403).json({ error: "Only admins can view storage statistics." });
    return;
  }

  const uploadDir: string = req.app.locals.uploadDir;
  res.json({
    images: listMedia(uploadDir).filter((item) => item.type === "images").length,
    videos: listMedia(uploadDir).filter((item) => item.type === "videos").length,
    totalSizeBytes: totalMediaBytes(uploadDir),
  });
});

router.post("/download-selected", (req: Request, res: Response) => {
  // Accepts JSON ({ paths: [...] }) or a form post with the JSON array in a "paths" field.
  let rawPaths: unknown = req.body?.paths;
  if (typeof rawPaths === "string") {
    try {
      rawPaths = JSON.parse(rawPaths);
    } catch {
      rawPaths = null;
    }
  }
  const mediaPaths: unknown[] = Array.isArray(rawPaths) ? rawPaths : [];
  if (mediaPaths.length === 0) {
    res.status(400).json({ error: "No media selected." });
    return;
  }

  const uploadDir: string = req.app.locals.uploadDir;
  const archive = createArchive();
  const added = addSelectedFilesToArchive(archive, uploadDir, mediaPaths);

  if (added === 0) {
    res.status(400).json({ error: "No downloadable media selected." });
    return;
  }

  res.attachment(`media-selected-${new Date().toISOString().slice(0, 10)}.zip`);
  streamArchive(res, archive);
});

router.delete("/images/:filename", (req: Request<{ filename: string }>, res: Response) => {
  deleteMediaFile(req, res, "images");
});

router.delete("/videos/:filename", (req: Request<{ filename: string }>, res: Response) => {
  deleteMediaFile(req, res, "videos");
});

// Thumbnails and previews are created on first request and then served from disk.
async function sendDerived(
  req: Request<{ subdir: string; filename: string }>,
  res: Response,
  kind: DerivedKind
): Promise<void> {
  const uploadDir: string = req.app.locals.uploadDir;
  const subdir = req.params.subdir;
  const allowed = kind === "previews" ? subdir === "images" : subdir === "images" || subdir === "videos";
  const original = allowed
    ? originalFilename(kind, subdir as MediaSubdir, path.basename(req.params.filename))
    : null;

  if (!original || !fs.existsSync(path.join(uploadDir, subdir, original))) {
    res.status(404).json({ error: "Not found." });
    return;
  }

  const file = await ensureDerived(uploadDir, kind, subdir as MediaSubdir, original);
  if (!file) {
    res.status(404).json({ error: "No preview available for this file." });
    return;
  }
  sendMediaFile(res, file);
}

router.get("/thumbnails/:subdir/:filename", (req: Request<{ subdir: string; filename: string }>, res: Response) =>
  sendDerived(req, res, "thumbnails"));

router.get("/previews/:subdir/:filename", (req: Request<{ subdir: string; filename: string }>, res: Response) =>
  sendDerived(req, res, "previews"));

router.get("/images/:filename", (req: Request<{ filename: string }>, res: Response) => {
  const uploadDir: string = req.app.locals.uploadDir;
  const file = path.join(uploadDir, "images", path.basename(req.params.filename));
  if (!fs.existsSync(file)) {
    res.status(404).json({ error: "Image not found." });
    return;
  }
  sendMediaFile(res, file);
});

router.get("/videos/:filename", (req: Request<{ filename: string }>, res: Response) => {
  const uploadDir: string = req.app.locals.uploadDir;
  const file = path.join(uploadDir, "videos", path.basename(req.params.filename));
  if (!fs.existsSync(file)) {
    res.status(404).json({ error: "Video not found." });
    return;
  }
  sendMediaFile(res, file);
});

export default router;
