import assert from "node:assert/strict";
import test from "node:test";

import { handleVideoSyncHttpRequest } from "../src/lib/d1/video-sync-http.ts";

const secret = "a".repeat(64);
const wrongSecret = "b".repeat(64);

function request(method = "POST", token = secret) {
  return new Request("https://example.test/api/internal/video-sync", {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

test("rejects missing authorization", async () => {
  const response = await handleVideoSyncHttpRequest(request("POST", null), secret);

  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "Unauthorized");
});

test("rejects incorrect credentials", async () => {
  const response = await handleVideoSyncHttpRequest(request("POST", wrongSecret), secret);

  assert.equal(response.status, 401);
});

test("fails closed when the secret is missing", async () => {
  const response = await handleVideoSyncHttpRequest(request(), undefined);

  assert.equal(response.status, 401);
});

test("rejects unauthorized GET before method checks", async () => {
  const response = await handleVideoSyncHttpRequest(request("GET", null), secret);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Allow"), null);
});

test("rejects unsupported methods for authorized callers", async () => {
  const response = await handleVideoSyncHttpRequest(request("GET"), secret);

  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "POST");
});

test("keeps synchronization disabled for authorized POST", async () => {
  const response = await handleVideoSyncHttpRequest(request(), secret);

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Video synchronization is not enabled",
  });
});

test("prevents caching of authentication responses", async () => {
  const response = await handleVideoSyncHttpRequest(request("POST", null), secret);

  assert.equal(response.headers.get("Cache-Control"), "no-store");
});
