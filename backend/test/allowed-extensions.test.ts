import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const entry = path.join(__dirname, "../src/index.ts");

function environment(port: number, uploadDir: string, allowed: string) {
  return {
    ...process.env,
    NODE_ENV: "test",
    PORT: String(port),
    UPLOAD_DIR: uploadDir,
    UPLOAD_PASSWORD: "guest-secret",
    ADMIN_PASSWORD: "admin-secret",
    SESSION_SECRET: "test-secret",
    ALLOWED_EXTENSIONS: allowed,
  };
}

test("ALLOWED_EXTENSIONS narrows the accepted upload types", async () => {
  const port = 38000 + Math.floor(Math.random() * 900);
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-share-allowed-"));
  const server = spawn(process.execPath, ["--import", "tsx", entry], {
    env: environment(port, uploadDir, "PNG, .mp4"),
    stdio: "ignore",
  });

  try {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break;
      } catch {
        // Not listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const upload = (filename: string) => {
      const form = new FormData();
      form.append("files", new Blob(["x"]), filename);
      return fetch(`http://127.0.0.1:${port}/upload`, {
        method: "POST",
        headers: { "X-Upload-Password": "guest-secret" },
        body: form,
      });
    };

    assert.equal((await upload("a.png")).status, 201);
    assert.equal((await upload("a.mp4")).status, 201);
    const rejected = await upload("a.jpg");
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json() as { error: string }).error, /Allowed: \.png, \.mp4/);
  } finally {
    server.kill();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }
});

test("unknown entries in ALLOWED_EXTENSIONS stop the server", () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-share-allowed-"));
  try {
    const result = spawnSync(process.execPath, ["--import", "tsx", entry], {
      env: environment(38990, uploadDir, "jpg,svg"),
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ALLOWED_EXTENSIONS contains unsupported types: \.svg/);
  } finally {
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }
});
