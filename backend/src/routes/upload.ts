import { NextFunction, Router, Request, Response } from "express";
import multer, { FileFilterCallback } from "multer";
import path from "path";
import { authMiddleware } from "../middleware/auth";
import { setOwners } from "../media-metadata";
import { addMediaMetadata, totalMediaBytes } from "../media-cache";
import {
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_VIDEO_EXTENSIONS,
  MAX_FILE_SIZE_MB,
  MAX_STORAGE_GB,
  MAX_UPLOAD_FILES,
} from "../config";
import { queueThumbnailGeneration } from "../thumbnails";

const router = Router();

// Files are accepted and stored by extension only. The MIME type is sent by the
// client and cannot be trusted, and the extension decides how a file is served.
// The accepted extensions come from ALLOWED_EXTENSIONS (default: every supported type).
class UnsupportedFileError extends Error {}

function fileToSubdir(file: { originalname: string }): "images" | "videos" | null {
  const ext = path.extname(file.originalname).toLowerCase();
  if (ALLOWED_IMAGE_EXTENSIONS.has(ext)) return "images";
  if (ALLOWED_VIDEO_EXTENSIONS.has(ext)) return "videos";
  return null;
}

function unsupportedFile(file: { originalname: string }): UnsupportedFileError {
  const ext = path.extname(file.originalname) || "none";
  return new UnsupportedFileError(
    `Unsupported file type "${ext}". Allowed: ${[...ALLOWED_IMAGE_EXTENSIONS, ...ALLOWED_VIDEO_EXTENSIONS].join(", ")}`
  );
}

const storage = multer.diskStorage({
  destination(req: Request, file, cb) {
    const subdir = fileToSubdir(file);
    if (!subdir) {
      cb(unsupportedFile(file), "");
      return;
    }
    const uploadDir: string = req.app.locals.uploadDir;
    cb(null, path.join(uploadDir, subdir));
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const base = path
      .basename(file.originalname, path.extname(file.originalname))
      .replace(/[^\p{L}\p{N}._-]+/gu, "_")
      .slice(0, 80) || "file";
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    cb(null, `${base}-${unique}${ext}`);
  },
});

const fileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: FileFilterCallback
) => {
  if (fileToSubdir(file)) {
    cb(null, true);
  } else {
    cb(unsupportedFile(file));
  }
};

// Rejects uploads that would push the stored media past MAX_STORAGE_GB.
function storageLimit(req: Request, res: Response, next: NextFunction): void {
  if (MAX_STORAGE_GB > 0) {
    const incoming = Number(req.headers["content-length"]) || 0;
    const limit = MAX_STORAGE_GB * 1024 ** 3;
    if (totalMediaBytes(req.app.locals.uploadDir) + incoming > limit) {
      res.status(507).json({ error: "The storage for this event is full." });
      return;
    }
  }
  next();
}

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
  },
});

router.post(
  "/",
  authMiddleware,
  storageLimit,
  upload.array("files", MAX_UPLOAD_FILES),
  (req: Request, res: Response) => {
    const files = req.files as Express.Multer.File[];

    if (!files || files.length === 0) {
      res.status(400).json({ error: 'No files received. Use field name "files".' });
      return;
    }

    const uploadDir: string = req.app.locals.uploadDir;
    const sessionId = res.locals.sessionId as string | undefined;
    const stored = files.flatMap((f) => {
      const subdir = fileToSubdir(f);
      return subdir ? [{ subdir, filename: f.filename }] : [];
    });

    // One write per upload request, however many files it contains.
    if (sessionId) setOwners(uploadDir, stored, sessionId);
    addMediaMetadata(uploadDir, stored, sessionId ?? null);
    stored.forEach(({ subdir, filename }) => queueThumbnailGeneration(uploadDir, subdir, filename));

    const uploaded = files.map((f) => ({
      originalName: f.originalname,
      savedAs: f.filename,
      type: fileToSubdir(f),
      size: f.size,
      path: `/${fileToSubdir(f)}/${f.filename}`,
    }));

    res.status(201).json({ uploaded });
  }
);

router.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: `File is too large. Maximum file size is ${MAX_FILE_SIZE_MB} MB.` });
      return;
    }

    if (err.code === "LIMIT_UNEXPECTED_FILE") {
      res.status(400).json({
        error: `Unexpected upload field or too many files. Use field name "files" and upload at most ${MAX_UPLOAD_FILES} files at once.`,
      });
      return;
    }

    res.status(400).json({ error: err.message });
    return;
  }

  if (err instanceof UnsupportedFileError) {
    res.status(400).json({ error: err.message });
    return;
  }

  next(err);
});

export default router;
