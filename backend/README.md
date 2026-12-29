# Media Share Backend

HTTP API for uploading, listing, and serving event media. Node.js, Express 5, TypeScript. State is kept on the filesystem; there is no database.

Configuration, the endpoint list, and deployment are documented in the [root README](../README.md). This file covers the internals.

## Commands

Requires Node.js 22 or newer.

| Command | Description |
| --- | --- |
| `npm run dev` | Run from source with reload (`tsx watch`), port 3001 |
| `npm run build` | Compile to `dist/` with `tsc` |
| `npm start` | Run the compiled server |
| `npm run lint` | ESLint |
| `npm test` | `node:test` suite; starts the real server against a temporary directory |

Environment variables are loaded from `backend/.env` via `dotenv`. Outside production, unset passwords fall back to `password` and `admin`.

## Source Layout

| File | Responsibility |
| --- | --- |
| `src/index.ts` | Express setup, route mounting, error handler, graceful shutdown |
| `src/config.ts` | Environment parsing and startup validation |
| `src/middleware/auth.ts` | Login, session cookies, login throttling |
| `src/routes/upload.ts` | Multipart upload, extension filter, storage limit |
| `src/routes/media.ts` | Listing, file serving, ZIP downloads, deletion |
| `src/media-types.ts` | Supported file extensions |
| `src/media-cache.ts` | In-memory file index, persisted as `.media-cache.json` |
| `src/media-metadata.ts` | Upload ownership, persisted as `.owners.json` |
| `src/media-created-at.ts` | Capture date extraction (EXIF, MP4 `mvhd`) |
| `src/thumbnails.ts` | Thumbnail and preview generation (sharp, FFmpeg) |
| `src/json-file.ts` | Atomic JSON writes (temporary file and rename) |

## Authentication

`POST /auth/login` reads the password from the `X-Upload-Password` header, compares it in constant time against `ADMIN_PASSWORD` and `UPLOAD_PASSWORD`, and sets the cookie `media_share_session`:

```text
<sessionId>.<role>.<HMAC-SHA256(sessionId.role, SESSION_SECRET)>
```

- `sessionId` is 18 random bytes; `role` is `user` or `admin`.
- Sessions are stateless. The server stores no session list, so individual sessions cannot be revoked; changing `SESSION_SECRET` invalidates all of them. Expiry is enforced only by the cookie's `Max-Age`.
- Cookie attributes: `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` according to `COOKIE_SECURE`.
- Protected routes also accept the password header directly. Such requests have a role but no session id, so their uploads have no owner.

Failed logins are counted per `req.ip` in memory: 30 failures within 10 minutes result in `429` with `Retry-After` until the window ends. `req.ip` depends on `TRUST_PROXY` being set to the actual number of proxies.

## Uploads

- `multer` writes directly to `UPLOAD_DIR/images` or `UPLOAD_DIR/videos`, chosen by file extension. The client-supplied MIME type is ignored.
- Accepted extensions are those in `media-types.ts`, optionally narrowed by `ALLOWED_EXTENSIONS`. Other files are rejected with `400`.
- Stored name: sanitized original base name (max. 80 characters), a timestamp and random suffix, and the lower-cased extension. Names are therefore unique and never reused.
- `MAX_STORAGE_GB` is checked against the request's `Content-Length` before the body is read; exceeding it returns `507`.
- After the request, ownership and index entries for all files are written in one pass, and thumbnail generation is queued.

## File Index

`media-cache.ts` holds one entry per file (size, modification time, capture date, owner) in memory and persists it as `.media-cache.json`. At startup the index is reconciled with the directory contents: entries are reused when size and modification time match and rebuilt otherwise. `GET /media/all` is answered from memory without filesystem access.

Capture dates are read from the first 512 KB of JPEG files (EXIF `DateTimeOriginal` and related tags, including UTC offset tags) and from the `moov`/`mvhd` box of MP4/MOV files. Other formats use the file's creation time.

## Derived Images

Thumbnails and previews are generated on upload or on first request and stored under `thumbnails/` and `previews/`.

- Images are processed with sharp (EXIF orientation applied, WebP output). Video thumbnails are a single FFmpeg frame, with a 60 s timeout per process.
- Each kind has its own serial queue, so a preview request is not blocked by pending thumbnails. Concurrent requests for the same file share one job.
- Output is written to a temporary file and renamed, so partial files are never served.
- Failed conversions are remembered in memory until restart and answered with `404`.

## Serving

- Originals, thumbnails, and previews: `Cache-Control: private, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`. Range requests are supported.
- Files with an extension outside the supported list are sent as `application/octet-stream` attachments.
- `GET /media/all`: `Cache-Control: private, no-cache` with an ETag; unchanged lists return `304`.
- ZIP downloads are streamed with `archiver` in store mode (no compression) and aborted when the client disconnects.

## Docker Image

Multi-stage build on `node:24-alpine`. The runtime stage contains production dependencies, the compiled output, and FFmpeg. `docker-entrypoint.sh` starts as root, fixes ownership of the upload volume if needed, and executes the server as the unprivileged `node` user via `su-exec`.
