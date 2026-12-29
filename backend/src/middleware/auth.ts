import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import {
  ADMIN_PASSWORD,
  COOKIE_SECURE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_SECRET,
  UPLOAD_PASSWORD,
} from "../config";

const SESSION_COOKIE = "media_share_session";

// Wrong passwords are counted per client IP. Guests at one venue often share an IP,
// so the limit is generous while still making online guessing impractical.
const MAX_FAILED_ATTEMPTS = 30;
const FAILED_ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
  const now = Date.now();
  failedAttempts.forEach((entry, ip) => {
    if (entry.resetAt <= now) failedAttempts.delete(ip);
  });
}, FAILED_ATTEMPT_WINDOW_MS).unref();

export type SessionRole = "user" | "admin";

function clientKey(req: Request): string {
  return req.ip || "unknown";
}

/** Seconds until the client may try again, or 0 if it is not blocked. */
function blockedForSeconds(req: Request): number {
  const entry = failedAttempts.get(clientKey(req));
  if (!entry || entry.resetAt <= Date.now() || entry.count < MAX_FAILED_ATTEMPTS) return 0;
  return Math.ceil((entry.resetAt - Date.now()) / 1000);
}

function recordFailedAttempt(req: Request): void {
  const key = clientKey(req);
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    failedAttempts.set(key, { count: 1, resetAt: now + FAILED_ATTEMPT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function rejectBlocked(res: Response, seconds: number): void {
  res.setHeader("Retry-After", String(seconds));
  res.status(429).json({ error: "Too many wrong passwords. Please try again later." });
}

function safeEqual(a: string | undefined | null, b: string): boolean {
  if (!a) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function getCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;

  for (const cookie of header.split(";")) {
    const [rawName, ...rawValue] = cookie.trim().split("=");
    if (rawName === name) {
      try {
        return decodeURIComponent(rawValue.join("="));
      } catch {
        return null;
      }
    }
  }

  return null;
}

function signSession(sessionId: string, role: SessionRole): string {
  return crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(`${sessionId}.${role}`)
    .digest("base64url");
}

function createSessionValue(role: SessionRole): string {
  const sessionId = crypto.randomBytes(18).toString("base64url");
  return `${sessionId}.${role}.${signSession(sessionId, role)}`;
}

function cookieAttributes(req: Request, maxAge: number): string {
  const secure = COOKIE_SECURE === "true" || (COOKIE_SECURE !== "false" && req.secure);
  return `HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function getSession(req: Request): { id: string; role: SessionRole } | null {
  const cookie = getCookie(req, SESSION_COOKIE);
  if (!cookie) return null;

  const [sessionId, role, signature] = cookie.split(".");
  if (role !== "user" && role !== "admin") return null;
  if (!sessionId || !safeEqual(signature, signSession(sessionId, role))) return null;

  return { id: sessionId, role };
}

function readPassword(req: Request): string | undefined {
  const password = req.headers["x-upload-password"];
  return typeof password === "string" && password ? password : undefined;
}

function passwordRole(password: string): SessionRole | null {
  if (safeEqual(password, ADMIN_PASSWORD)) return "admin";
  if (safeEqual(password, UPLOAD_PASSWORD)) return "user";
  return null;
}

export function loginHandler(req: Request, res: Response): void {
  const blocked = blockedForSeconds(req);
  if (blocked) {
    rejectBlocked(res, blocked);
    return;
  }

  const password = readPassword(req);
  const role = password ? passwordRole(password) : null;
  if (!role) {
    if (password) recordFailedAttempt(req);
    res.status(401).json({ error: "Invalid password." });
    return;
  }

  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(createSessionValue(role))}; ${cookieAttributes(req, SESSION_MAX_AGE_SECONDS)}`
  );
  res.json({ ok: true, role });
}

export function logoutHandler(req: Request, res: Response): void {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; ${cookieAttributes(req, 0)}`);
  res.status(204).send();
}

export function sessionHandler(req: Request, res: Response): void {
  const session = getSession(req);
  if (!session) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  res.json({ ok: true, role: session.role });
}

export function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const session = getSession(req);
  if (session) {
    res.locals.sessionId = session.id;
    res.locals.sessionRole = session.role;
    next();
    return;
  }

  const password = readPassword(req);
  if (password) {
    const blocked = blockedForSeconds(req);
    if (blocked) {
      rejectBlocked(res, blocked);
      return;
    }

    const role = passwordRole(password);
    if (role) {
      res.locals.sessionRole = role;
      next();
      return;
    }
    recordFailedAttempt(req);
  }

  res.status(401).json({
    error: "Unauthorized",
    hint: "Enter the event password first.",
  });
}
