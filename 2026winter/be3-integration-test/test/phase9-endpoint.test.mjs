/**
 * BE3: Verify security gates for the Phase 9 endpoint.
 * BE3: Phase 9 エンドポイントの安全性を検証する。
 */

import assert from "node:assert/strict";
import test from "node:test";

import worker from "../src/index.ts";

const BASE_URL = "https://test.example";
const PUBLISH_PATH = "/test/phase9/publish";
const TEST_TOKEN = "0123456789abcdef".repeat(4);

function database(active = false) {
  return {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return active ? { collection_id: "existing" } : null;
        },
      };
    },
  };
}

function environment({ enabled = false, active = false } = {}) {
  return {
    DB: database(active),
    BE3_TEST_API_TOKEN: TEST_TOKEN,
    BE3_PHASE9_TEST_ENABLED: enabled ? "true" : undefined,
  };
}

function request(path, { authorized = true, method = "POST", token = TEST_TOKEN } = {}) {
  return new Request(`${BASE_URL}${path}`, {
    method,
    headers: authorized ? { Authorization: `Bearer ${token}` } : undefined,
  });
}

test("rejects unauthenticated publication", async () => {
  const response = await worker.fetch(
    request(PUBLISH_PATH, { authorized: false }),
    environment({ enabled: true }),
  );

  assert.equal(response.status, 401);
});

test("rejects an incorrect token", async () => {
  const response = await worker.fetch(
    request(PUBLISH_PATH, { token: "f".repeat(64) }),
    environment({ enabled: true }),
  );

  assert.equal(response.status, 401);
});

test("rejects unsupported methods", async () => {
  const response = await worker.fetch(request(PUBLISH_PATH, { method: "GET" }), environment());

  assert.equal(response.status, 405);
});

test("keeps all legacy write endpoints disabled", async () => {
  for (const path of ["/test/upload", "/test/verify", "/test/sync"]) {
    const response = await worker.fetch(request(path), environment());

    assert.equal(response.status, 503, path);
  }
});

test("keeps Phase 9 publication disabled by default", async () => {
  const response = await worker.fetch(request(PUBLISH_PATH), environment());

  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "Phase 9 test disabled");
});

test("rejects replacing an active collection", async () => {
  const response = await worker.fetch(
    request(PUBLISH_PATH),
    environment({ enabled: true, active: true }),
  );

  assert.equal(response.status, 409);
});

test("rejects unknown endpoints", async () => {
  const response = await worker.fetch(request("/test/unknown"), environment({ enabled: true }));

  assert.equal(response.status, 404);
});

test("rejects missing authentication configuration", async () => {
  const env = environment({ enabled: true });
  env.BE3_TEST_API_TOKEN = undefined;

  const response = await worker.fetch(request(PUBLISH_PATH), env);

  assert.equal(response.status, 401);
});
