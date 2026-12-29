import "dotenv/config";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { SUPPORTED_IMAGE_EXTENSIONS, SUPPORTED_VIDEO_EXTENSIONS } from "./media-types";

export const IS_PRODUCTION = process.env.NODE_ENV === "production";

function readNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function fail(message: string): never {
  console.error(`Configuration error: ${message}`);
  process.exit(1);
}

// Passwords must be set explicitly in production; the defaults only exist for local development.
function readPassword(name: string, devDefault: string): string {
  const value = process.env[name];
  if (value && !(IS_PRODUCTION && value === devDefault)) return value;
  if (IS_PRODUCTION) fail(`${name} must be set to a non-default value.`);
  if (!value) console.warn(`${name} is not set, using the development default "${devDefault}".`);
  return value || devDefault;
}

export const PORT = readNumber("PORT", 3001);
export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "../uploads"));
export const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";
export const REQUEST_TIMEOUT_SECONDS = readNumber("REQUEST_TIMEOUT_SECONDS", 21600);
export const SESSION_MAX_AGE_SECONDS = readNumber("SESSION_MAX_AGE_SECONDS", 60 * 60 * 24 * 30);
export const MAX_UPLOAD_FILES = readNumber("MAX_UPLOAD_FILES", 100);
export const MAX_FILE_SIZE_MB = readNumber("MAX_FILE_SIZE_MB", 5000);
/** Total size of all stored media in GB. 0 disables the limit. */
export const MAX_STORAGE_GB = readNumber("MAX_STORAGE_GB", 0);
/** Number of reverse proxies in front of the backend whose X-Forwarded-* headers are trusted. */
export const TRUST_PROXY = readNumber("TRUST_PROXY", 0);
/** "true", "false" or "auto" (Secure when the request arrived over HTTPS). */
export const COOKIE_SECURE = (process.env.COOKIE_SECURE || "auto").toLowerCase();

// ALLOWED_EXTENSIONS narrows the accepted upload types, e.g. "jpg,jpeg,png,mp4".
// Empty accepts every supported type. Unknown entries are a configuration error,
// so a typo cannot silently block uploads.
function readAllowedExtensions(): { images: Set<string>; videos: Set<string> } {
  const requested = (process.env.ALLOWED_EXTENSIONS || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .map((entry) => (entry.startsWith(".") ? entry : `.${entry}`));

  if (requested.length === 0) {
    return { images: new Set(SUPPORTED_IMAGE_EXTENSIONS), videos: new Set(SUPPORTED_VIDEO_EXTENSIONS) };
  }

  const supported = [...SUPPORTED_IMAGE_EXTENSIONS, ...SUPPORTED_VIDEO_EXTENSIONS];
  const unknown = requested.filter((entry) => !supported.includes(entry));
  if (unknown.length > 0) {
    fail(`ALLOWED_EXTENSIONS contains unsupported types: ${unknown.join(", ")}. Supported: ${supported.join(", ")}`);
  }

  return {
    images: new Set(SUPPORTED_IMAGE_EXTENSIONS.filter((entry) => requested.includes(entry))),
    videos: new Set(SUPPORTED_VIDEO_EXTENSIONS.filter((entry) => requested.includes(entry))),
  };
}

const allowedExtensions = readAllowedExtensions();
/** Image extensions accepted for upload. */
export const ALLOWED_IMAGE_EXTENSIONS = allowedExtensions.images;
/** Video extensions accepted for upload. */
export const ALLOWED_VIDEO_EXTENSIONS = allowedExtensions.videos;

export const UPLOAD_PASSWORD = readPassword("UPLOAD_PASSWORD", "password");
export const ADMIN_PASSWORD = readPassword("ADMIN_PASSWORD", "admin");
if (IS_PRODUCTION && UPLOAD_PASSWORD === ADMIN_PASSWORD) {
  fail("UPLOAD_PASSWORD and ADMIN_PASSWORD must be different.");
}

// The signing key is independent of the passwords. Without SESSION_SECRET a random
// one is generated once and kept next to the uploads so sessions survive restarts.
function readSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;

  const file = path.join(UPLOAD_DIR, ".session-secret");
  try {
    const stored = fs.readFileSync(file, "utf8").trim();
    if (stored) return stored;
  } catch {
    // Created below.
  }

  const secret = crypto.randomBytes(32).toString("base64url");
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export const SESSION_SECRET = readSessionSecret();
