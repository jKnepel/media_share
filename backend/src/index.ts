import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import path from "path";
import fs from "fs";
import { FRONTEND_URL, PORT, REQUEST_TIMEOUT_SECONDS, TRUST_PROXY, UPLOAD_DIR } from "./config";
import uploadRouter from "./routes/upload";
import mediaRouter from "./routes/media";
import { loginHandler, logoutHandler, sessionHandler } from "./middleware/auth";
import { ensureMediaMetadataCache } from "./media-cache";
import { ensureDerivedDirs } from "./thumbnails";

const app = express();

// Needed for the real client IP (login throttling) and protocol (Secure cookies) behind a proxy.
app.set("trust proxy", TRUST_PROXY);
app.disable("x-powered-by");

// Ensure upload subdirectories exist
["images", "videos"].forEach((dir) => {
  fs.mkdirSync(path.join(UPLOAD_DIR, dir), { recursive: true });
});
ensureDerivedDirs(UPLOAD_DIR);
ensureMediaMetadataCache(UPLOAD_DIR);

app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
    methods: ["GET", "POST", "DELETE"],
    allowedHeaders: ["Content-Type", "X-Upload-Password"],
  })
);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

// Make upload dir available to routes
app.locals.uploadDir = UPLOAD_DIR;

// Routes
app.post("/auth/login", loginHandler);
app.post("/auth/logout", logoutHandler);
app.get("/auth/session", sessionHandler);
app.use("/upload", uploadRouter);
app.use("/media", mediaRouter);

// Health check, kept trivial because it is public and polled by Docker.
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const status = (err as { status?: number }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: "Invalid request." });
    return;
  }

  console.error(err);
  res.status(500).json({ error: "Internal server error." });
});

const server = app.listen(PORT, () => {
  console.log(`Media server running on port ${PORT}`);
  console.log(`Upload directory: ${UPLOAD_DIR}`);
  console.log(`Accepting requests from: ${FRONTEND_URL}`);
});

const requestTimeoutMs = REQUEST_TIMEOUT_SECONDS * 1000;
server.requestTimeout = requestTimeoutMs;
server.timeout = requestTimeoutMs;

function shutdown() {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  // Do not wait forever for long uploads or downloads.
  setTimeout(() => process.exit(0), 8000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
