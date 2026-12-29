import assert from "node:assert/strict";
import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";

// Starts the real server against a temporary upload directory and talks to it over HTTP.
const PORT = 39000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-share-server-"));
const GUEST = { "X-Upload-Password": "guest-secret" };
const ADMIN = { "X-Upload-Password": "admin-secret" };
let server: ChildProcess;
let jpeg: Buffer;

before(async () => {
  jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } }).jpeg().toBuffer();

  server = spawn(process.execPath, ["--import", "tsx", path.join(__dirname, "../src/index.ts")], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(PORT),
      UPLOAD_DIR: uploadDir,
      UPLOAD_PASSWORD: GUEST["X-Upload-Password"],
      ADMIN_PASSWORD: ADMIN["X-Upload-Password"],
      SESSION_SECRET: "test-secret",
      MAX_STORAGE_GB: "0",
      TRUST_PROXY: "1",
    },
    stdio: "ignore",
  });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Server did not start.");
});

after(() => {
  server?.kill();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

function upload(filename: string, content: Buffer | string, type: string, headers: Record<string, string>) {
  const form = new FormData();
  form.append("files", new Blob([content], { type }), filename);
  return fetch(`${BASE}/upload`, { method: "POST", headers, body: form });
}

async function login(headers: Record<string, string>): Promise<string> {
  const res = await fetch(`${BASE}/auth/login`, { method: "POST", headers });
  assert.equal(res.status, 200);
  return res.headers.get("set-cookie")!.split(";")[0];
}

test("health is public and reveals nothing", async () => {
  const res = await fetch(`${BASE}/health`);
  assert.deepEqual(await res.json(), { status: "ok" });
});

test("media and uploads require authentication", async () => {
  assert.equal((await fetch(`${BASE}/media/all`)).status, 401);
  assert.equal((await upload("a.jpg", jpeg, "image/jpeg", {})).status, 401);
});

test("rejects files by extension regardless of the claimed MIME type", async () => {
  const html = await upload("evil.html", "<script>1</script>", "image/png", GUEST);
  assert.equal(html.status, 400);
  assert.match((await html.json() as { error: string }).error, /Unsupported file type/);

  const svg = await upload("evil.svg", "<svg/>", "image/svg+xml", GUEST);
  assert.equal(svg.status, 400);
  assert.deepEqual(fs.readdirSync(path.join(uploadDir, "images")), []);
});

test("upload, list, serve, download and delete a photo", async () => {
  const cookie = await login(GUEST);
  const uploaded = await upload("my photo.JPG", jpeg, "application/octet-stream", { Cookie: cookie });
  assert.equal(uploaded.status, 201);
  const { savedAs } = (await uploaded.json() as { uploaded: Array<{ savedAs: string }> }).uploaded[0];
  assert.match(savedAs, /^my_photo-.*\.jpg$/);

  const list = await (await fetch(`${BASE}/media/all`, { headers: { Cookie: cookie } })).json() as {
    items: Array<{ url: string; canDelete: boolean }>;
  };
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].canDelete, true);
  const url = list.items[0].url;
  // Internal bookkeeping stays on the server.
  assert.deepEqual(Object.keys(list.items[0]).sort(), [
    "canDelete", "createdAt", "filename", "previewUrl", "size", "thumbnailUrl", "type", "url",
  ]);

  const served = await fetch(`${BASE}${url}`, { headers: { Cookie: cookie } });
  assert.equal(served.headers.get("content-type"), "image/jpeg");
  assert.equal(served.headers.get("x-content-type-options"), "nosniff");
  assert.equal(served.headers.get("content-security-policy"), "sandbox");
  assert.equal(served.headers.get("cache-control"), "private, max-age=31536000, immutable");
  await served.arrayBuffer();

  const zip = await fetch(`${BASE}/media/download-selected`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ paths: JSON.stringify([url]) }),
  });
  assert.equal(zip.status, 200);
  const bytes = Buffer.from(await zip.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString(), "PK");
  assert.ok(bytes.length > jpeg.length);

  // Another guest session may not delete it, the uploader may.
  const other = await login(GUEST);
  assert.equal((await fetch(`${BASE}${url}`, { method: "DELETE", headers: { Cookie: other } })).status, 403);
  assert.equal((await fetch(`${BASE}${url}`, { method: "DELETE", headers: { Cookie: cookie } })).status, 204);
});

test("admin-only routes", async () => {
  assert.equal((await fetch(`${BASE}/media/stats`, { headers: GUEST })).status, 403);
  assert.equal((await fetch(`${BASE}/media/download-all`, { headers: GUEST })).status, 403);
  const stats = await fetch(`${BASE}/media/stats`, { headers: ADMIN });
  assert.equal(stats.status, 200);
});

test("tampered session cookies are rejected", async () => {
  const cookie = await login(GUEST);
  const forged = cookie.replace(".user.", ".admin.");
  assert.equal((await fetch(`${BASE}/auth/session`, { headers: { Cookie: forged } })).status, 401);
});

test("wrong passwords are throttled per client address", async () => {
  const client = { "X-Forwarded-For": "203.0.113.7" };
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const res = await fetch(`${BASE}/auth/login`, {
      method: "POST",
      headers: { ...client, "X-Upload-Password": `wrong-${attempt}` },
    });
    assert.equal(res.status, 401);
  }

  const blocked = await fetch(`${BASE}/auth/login`, { method: "POST", headers: { ...client, ...GUEST } });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get("retry-after"));

  // Other visitors are not affected.
  await login(GUEST);
});

test("the list is revalidated instead of re-downloaded", async () => {
  const first = await fetch(`${BASE}/media/all`, { headers: GUEST });
  assert.equal(first.headers.get("cache-control"), "private, no-cache");
  const etag = first.headers.get("etag")!;
  await first.arrayBuffer();

  // Sent with node:http: fetch() adds "Cache-Control: no-cache" to manual conditional requests,
  // which a browser revalidating its own cache does not.
  const status = await new Promise<number | undefined>((resolve, reject) => {
    http.get(`${BASE}/media/all`, { headers: { ...GUEST, "If-None-Match": etag } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });
  assert.equal(status, 304);
});

test("thumbnails and previews are created on first request and removed with the file", async () => {
  const cookie = await login(GUEST);
  // Noise does not compress, so this is large enough to get a lightbox preview.
  const noise = Buffer.alloc(1600 * 1200 * 3);
  for (let index = 0; index < noise.length; index += 1) noise[index] = (index * 7919) % 251 ^ (index >> 3);
  const large = await sharp(noise, { raw: { width: 1600, height: 1200, channels: 3 } }).png().toBuffer();
  assert.ok(large.length > 1024 * 1024);

  assert.equal((await upload("large.png", large, "image/png", { Cookie: cookie })).status, 201);
  assert.equal((await upload("small.jpg", jpeg, "image/jpeg", { Cookie: cookie })).status, 201);

  const { items } = await (await fetch(`${BASE}/media/all`, { headers: { Cookie: cookie } })).json() as {
    items: Array<{ filename: string; url: string; thumbnailUrl: string; previewUrl: string | null }>;
  };
  const largeItem = items.find((item) => item.filename.startsWith("large-"))!;
  const smallItem = items.find((item) => item.filename.startsWith("small-"))!;
  assert.equal(smallItem.previewUrl, null);
  assert.ok(largeItem.previewUrl);

  for (const [url, maxSize] of [[largeItem.thumbnailUrl, 640], [largeItem.previewUrl!, 2048]] as const) {
    const res = await fetch(`${BASE}${url}`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/webp");
    assert.equal(res.headers.get("cache-control"), "private, max-age=31536000, immutable");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    assert.equal(meta.width, Math.min(1600, maxSize));
  }

  assert.equal((await fetch(`${BASE}/media/thumbnails/images/missing.jpg.webp`, { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(`${BASE}/media/thumbnails/images/..%2F.owners.json.webp`, { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(`${BASE}${largeItem.thumbnailUrl}`)).status, 401);

  for (const item of [largeItem, smallItem]) {
    assert.equal((await fetch(`${BASE}${item.url}`, { method: "DELETE", headers: { Cookie: cookie } })).status, 204);
  }
  assert.deepEqual(fs.readdirSync(path.join(uploadDir, "thumbnails", "images")), []);
  assert.deepEqual(fs.readdirSync(path.join(uploadDir, "previews", "images")), []);
  assert.equal((await fetch(`${BASE}${largeItem.thumbnailUrl}`, { headers: { Cookie: cookie } })).status, 404);
});

test("a multi-file upload is recorded completely", async () => {
  const cookie = await login(GUEST);
  const form = new FormData();
  for (let index = 0; index < 5; index += 1) {
    form.append("files", new Blob([jpeg], { type: "image/jpeg" }), `batch-${index}.jpg`);
  }
  assert.equal((await fetch(`${BASE}/upload`, { method: "POST", headers: { Cookie: cookie }, body: form })).status, 201);

  const { items } = await (await fetch(`${BASE}/media/all`, { headers: { Cookie: cookie } })).json() as {
    items: Array<{ filename: string; url: string; canDelete: boolean }>;
  };
  const batch = items.filter((item) => item.filename.startsWith("batch-"));
  assert.equal(batch.length, 5);
  assert.ok(batch.every((item) => item.canDelete));

  const owners = JSON.parse(fs.readFileSync(path.join(uploadDir, ".owners.json"), "utf8")) as Record<string, string>;
  assert.equal(Object.keys(owners).filter((key) => key.startsWith("images/batch-")).length, 5);

  for (const item of batch) {
    assert.equal((await fetch(`${BASE}${item.url}`, { method: "DELETE", headers: { Cookie: cookie } })).status, 204);
  }
});
