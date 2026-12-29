# Media Share

Self-hosted, password-protected photo and video gallery for a single event. Guests authenticate with a shared password, upload media, and browse or download what others uploaded.

- **Backend:** Node.js, Express 5, TypeScript. Stores files on disk; no database.
- **Frontend:** React 19, Vite, Tailwind CSS 4. Served by nginx, which also proxies the API.
- **Deployment:** Docker Compose, two containers, one volume.

```
backend/            API server
frontend/           Web UI and its nginx config
docker-compose.yml  Both services
nginx.conf          Example TLS reverse proxy for the host
.env.example        All settings
```

## Features

- Multi-file upload with progress, up to `MAX_FILE_SIZE_MB` per file.
- Gallery with server-generated thumbnails, lightbox, sorting by time/name/size, and image/video filter.
- Selection and download as an uncompressed, streamed ZIP.
- Two roles: guests can delete their own uploads, the admin can delete any item.
- Localized UI (English and German included), light and dark theme.

## Quick Start

Requires Docker with the Compose plugin.

```bash
cp .env.example .env
# set UPLOAD_PASSWORD and ADMIN_PASSWORD (required, must differ)
docker compose up -d --build
```

The UI is served on `http://localhost:3000`.

`--build` builds both images from the working tree, which is required for any [customization](#customization). To run the published images instead:

```bash
docker compose pull
docker compose up -d
```

`IMAGE_TAG` selects the image version (default `latest`).

### Login by URL

The event password can be passed as a URL fragment, for example in a QR code:

```text
https://media.example.com/#pw=<UPLOAD_PASSWORD>
```

The frontend logs in with it and removes it from the address bar. The fragment is not sent to the server and therefore does not appear in access logs. `?pw=` is also accepted but is logged by web servers and proxies.

## Configuration

Docker Compose reads the root `.env`. Outside Docker, the backend reads `backend/.env` and Vite reads `frontend/.env`.

### Compose

| Variable | Default | Description |
| --- | --- | --- |
| `FRONTEND_PORT` | `3000` | Published host port, optionally with a bind address (`127.0.0.1:3000`). |
| `IMAGE_TAG` | `latest` | Tag used to build, pull, and push the images. |

### Backend

| Variable | Default | Description |
| --- | --- | --- |
| `UPLOAD_PASSWORD` | `password` (development only) | Guest password. Required in production. |
| `ADMIN_PASSWORD` | `admin` (development only) | Admin password. Required in production; must differ from `UPLOAD_PASSWORD`. |
| `SESSION_SECRET` | generated | HMAC key for session cookies. If unset, a random key is generated once and stored as `.session-secret` in the upload directory. |
| `SESSION_MAX_AGE_SECONDS` | `2592000` | Session lifetime. |
| `COOKIE_SECURE` | `auto` | `Secure` flag of the session cookie: `auto` sets it for HTTPS requests, `true` always, `false` never. |
| `TRUST_PROXY` | `0` (`1` in Compose) | Number of reverse proxies in front of the backend whose `X-Forwarded-*` headers are trusted. See [Deployment](#deployment). |
| `MAX_FILE_SIZE_MB` | `5000` | Maximum size of one uploaded file. |
| `MAX_UPLOAD_FILES` | `100` | Maximum number of files per upload request. |
| `MAX_STORAGE_GB` | `0` | Maximum total size of stored originals. `0` disables the limit. |
| `ALLOWED_EXTENSIONS` | empty | Comma-separated subset of the [supported extensions](#media-handling), for example `jpg,jpeg,png,mp4,mov`. Empty allows all of them. Unsupported entries abort startup. |
| `REQUEST_TIMEOUT_SECONDS` | `21600` | HTTP request timeout, sized for large uploads. |
| `FRONTEND_URL` | `http://localhost:3000` | Allowed CORS origin. Only relevant when `VITE_API_URL` points to a different origin. |
| `PORT` | `3001` | Listen port. Fixed in Compose. |
| `UPLOAD_DIR` | `backend/uploads` | Storage directory. Fixed to the `uploads` volume in Compose. |
| `FFMPEG_PATH` | `ffmpeg` on the `PATH` | FFmpeg binary for video thumbnails. Set in the Docker image. |

With `NODE_ENV=production` (the Docker image), the server exits at startup if a password is unset, equal to its development default, or equal to the other password.

### Frontend (build time)

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_API_URL` | empty | API base URL. Empty uses same-origin requests through the nginx proxy. |
| `VITE_DEFAULT_LOCALE` | empty | Initial locale for new visitors, as a locale file name (`en`, `de`). Empty uses the browser language. |

Both are compiled into the bundle; changing them requires a rebuild.

## Customization

Appearance and texts are source files, compiled into the frontend bundle. Changes require a local build (`docker compose up -d --build`); the published images contain the defaults.

| Aspect | File |
| --- | --- |
| Colors, font | `frontend/src/theme.scss` |
| Texts, locales | `frontend/src/i18n/locales/<code>.json` |
| Favicon | `frontend/public/favicon.svg` (not included) |

### Theme

`theme.scss` defines the Sass maps `$light` and `$dark` and the font stack `$font`. Each map entry is emitted as a CSS custom property `--color-<name>`; entries missing from `$dark` inherit the light value.

```scss
$light: (
  bg: #ffffff,
  accent: #3b82f6,
  // ...
);
```

### Locales

Each JSON file in `frontend/src/i18n/locales/` is one locale, named by its BCP 47 code (`en.json`, `pt-BR.json`). Files are discovered at build time; adding or deleting a file adds or removes the locale. The language menu is hidden when only one locale exists.

- Messages are nested by area (`auth`, `library`, `upload`, ...) and use ICU MessageFormat.
- `app.title` is the page title, `intro.text` the text above the upload area. `\n` produces a line break.
- `language.flag` is an ISO 3166-1 alpha-2 country code (`gb`, `de`) for the flag in the language menu, or `""` for none. Only referenced flags are bundled.
- A message missing at runtime renders as its key and logs a console warning.
- `npm run lint` in `frontend/` fails if locale files differ in their keys or are not sorted alphabetically.

Initial locale: stored user choice, then `VITE_DEFAULT_LOCALE`, then the first match in `navigator.languages`. Right-to-left layouts are not supported.

## Deployment

Only the frontend container publishes a port. Its nginx serves the static bundle and proxies `/auth`, `/upload`, `/media`, and `/health` to the backend on the internal Compose network.

TLS is expected to be terminated by a reverse proxy in front of the stack. `nginx.conf` in the repository root is an example for an nginx on the same host. With such a proxy, set:

```text
TRUST_PROXY=2
FRONTEND_PORT=127.0.0.1:3000
```

- `TRUST_PROXY` must equal the number of proxies between client and backend (the frontend nginx counts as one; add one for each further proxy or CDN). The backend derives the client address for login throttling and the request scheme for the `Secure` cookie flag from it.
- Binding to `127.0.0.1` prevents direct plain-HTTP access to the stack, where clients could spoof `X-Forwarded-For`.

Request body size is not limited by either nginx config (`client_max_body_size 0`); the backend enforces `MAX_FILE_SIZE_MB`.

## Data

All state is in the `uploads` volume (`backend/uploads` outside Docker):

| Path | Content |
| --- | --- |
| `images/`, `videos/` | Uploaded originals |
| `thumbnails/`, `previews/` | Derived images, regenerated on demand |
| `.owners.json` | Uploading session per file |
| `.media-cache.json` | File index (size, capture date), rebuilt at startup if missing |
| `.session-secret` | Generated cookie signing key, unless `SESSION_SECRET` is set |

Backup:

```bash
docker compose cp backend:/app/uploads ./backup
```

`docker compose down -v` deletes the volume.

## Security

- All routes except `/health`, `/auth/login`, and `/auth/logout` require authentication.
- Authentication is a shared password. Login issues an HTTP-only, `SameSite=Lax` session cookie signed with HMAC; each login is a separate session.
- A file can be deleted by the session that uploaded it or by an admin session. All authenticated users can read and download all media.
- Failed logins are throttled per client address: 30 failures within 10 minutes block further attempts for the rest of the window. The counter is in memory and resets on restart.
- Uploads are accepted by file extension from a fixed allow-list; the client-supplied MIME type is ignored. SVG and HTML are not accepted.
- Media is served with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`.
- Media responses are cacheable by the browser (`private, immutable`) and remain in its cache after logout.
- There is no per-user quota. Use `MAX_STORAGE_GB` to bound disk usage.

## Media Handling

Supported extensions:

- Images: `avif`, `gif`, `heic`, `heif`, `jpeg`, `jpg`, `png`, `webp`
- Videos: `3g2`, `3gp`, `avi`, `m2ts`, `m4v`, `mkv`, `mov`, `mp4`, `mpeg`, `mpg`, `mts`, `ogg`, `ogv`, `ts`, `webm`

Derived files are generated once, on upload or on first request, and cached on disk:

| Derived file | Source | Format |
| --- | --- | --- |
| Thumbnail | Images | WebP, max. 640×640 |
| Thumbnail | Videos | JPEG frame at 1 s (first frame for shorter clips), max. 640×480, via FFmpeg |
| Preview | Images over 1 MB, except GIF | WebP, max. 2048×2048 |

The grid loads thumbnails, the lightbox loads the preview or, without one, the original. Downloads always deliver the original. Videos are served as uploaded, with HTTP range support; no transcoding takes place, so playback depends on the browser's codec support.

HEIC/HEIF cannot be decoded by the server. Such files are stored and downloadable, show a placeholder in the grid, and display only in browsers that support the format.

Capture dates are read from EXIF (JPEG) or the `mvhd` box (MP4/MOV), with the file's creation time as fallback.

## API

Authentication: session cookie from `/auth/login`, or the password in the `X-Upload-Password` header on each request.

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Liveness check |
| `POST` | `/auth/login` | Password header | Create a session |
| `POST` | `/auth/logout` | Public | Clear the session cookie |
| `GET` | `/auth/session` | Session cookie | Role of the current session |
| `POST` | `/upload` | Authenticated | Multipart upload, field `files` |
| `GET` | `/media/all` | Authenticated | All media, newest first. Supports `If-None-Match` |
| `GET` | `/media/images/:filename` | Authenticated | Original image |
| `GET` | `/media/videos/:filename` | Authenticated | Original video |
| `GET` | `/media/thumbnails/:type/:filename` | Authenticated | Thumbnail (`type`: `images` or `videos`) |
| `GET` | `/media/previews/images/:filename` | Authenticated | Lightbox preview |
| `POST` | `/media/download-selected` | Authenticated | ZIP of `paths` (JSON array of media URLs, as JSON body or form field) |
| `GET` | `/media/download-all` | Admin | ZIP of all media |
| `GET` | `/media/stats` | Admin | File counts and total size |
| `DELETE` | `/media/images/:filename` | Owner or admin | Delete an image |
| `DELETE` | `/media/videos/:filename` | Owner or admin | Delete a video |

```bash
curl -X POST http://localhost:3001/upload \
  -H "X-Upload-Password: password" \
  -F "files=@photo.jpg" \
  -F "files=@clip.mp4"
```

## Development

Requires Node.js 22 or newer. FFmpeg is optional and only needed for video thumbnails.

```bash
cd backend && npm install && npm run dev    # API on :3001
cd frontend && npm install && npm run dev   # UI on :3000, proxies the API
```

Without configuration, the development passwords are `password` and `admin`.

| Command | Backend | Frontend |
| --- | --- | --- |
| `npm run lint` | ESLint | ESLint and locale file check |
| `npm run build` | `tsc` | Type check and Vite build |
| `npm test` | Integration and unit tests (`node:test`) | |

CI (`.github/workflows/ci.yml`) runs these commands and `docker compose build` on pushes to `main` and on pull requests.

### Publishing Images

Images are published as `julianknepel/media-share-backend` and `julianknepel/media-share-frontend`. To push a release under a version tag and `latest`:

```bash
IMAGE_TAG=1.0.0 docker compose build && IMAGE_TAG=1.0.0 docker compose push
docker compose build && docker compose push
```
