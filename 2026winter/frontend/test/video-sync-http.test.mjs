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

test("rejects an unauthorized request with a JSON body", async () => {
  const response = await handleVideoSyncHttpRequest(
    new Request("https://example.test/api/internal/video-sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        status: "ルーキー",
        videos: [],
      }),
    }),
    secret,
  );

  assert.equal(response.status, 401);
});

test("rejects unauthorized PUT requests", async () => {
  const response = await handleVideoSyncHttpRequest(request("PUT", null), secret);

  assert.equal(response.status, 401);
});

test("rejects authorized DELETE requests", async () => {
  const response = await handleVideoSyncHttpRequest(request("DELETE"), secret);

  assert.equal(response.status, 405);
});

test("does not expose secrets in error responses", async () => {
  const response = await handleVideoSyncHttpRequest(request("POST", wrongSecret), secret);

  const body = await response.text();

  assert.equal(response.status, 401);
  assert.equal(body.includes(secret), false);
  assert.equal(body.includes(wrongSecret), false);
});

test("disables caching for authorized POST responses", async () => {
  const response = await handleVideoSyncHttpRequest(request(), secret);

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

const RUN_ID = "12345678-1234-4123-8123-123456789abc";

function jsonRequest(body, token = secret) {
  return new Request("https://example.test/api/internal/video-sync", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("keeps the executor disabled by default", async () => {
  let called = false;

  const response = await handleVideoSyncHttpRequest(jsonRequest({ runId: RUN_ID }), secret, {
    enabled: false,
    execute: async () => {
      called = true;
      throw new Error("Should not execute");
    },
  });

  assert.equal(response.status, 503);
  assert.equal(called, false);
});

test("does not execute when no dependency is supplied", async () => {
  const response = await handleVideoSyncHttpRequest(jsonRequest({ runId: RUN_ID }), secret);

  assert.equal(response.status, 503);
});

test("executes a validated run ID when explicitly enabled", async () => {
  let receivedRunId = null;

  const response = await handleVideoSyncHttpRequest(
    jsonRequest({
      runId: RUN_ID.toUpperCase(),
    }),
    secret,
    {
      enabled: true,
      execute: async (runId) => {
        receivedRunId = runId;

        return {
          runId,
          outcome: "committed",
          videoCount: 5,
          videoIdsSha256: "a".repeat(64),
        };
      },
    },
  );

  assert.equal(response.status, 200);
  assert.equal(receivedRunId, RUN_ID);

  const result = await response.json();

  assert.equal(result.outcome, "committed");
  assert.equal(result.videoCount, 5);
});

test("rejects additional video data before execution", async () => {
  let called = false;

  const response = await handleVideoSyncHttpRequest(
    jsonRequest({
      runId: RUN_ID,
      videos: [],
    }),
    secret,
    {
      enabled: true,
      execute: async () => {
        called = true;
        throw new Error("Should not execute");
      },
    },
  );

  assert.equal(response.status, 400);
  assert.equal(called, false);
});

test("does not execute for unauthorized callers", async () => {
  let called = false;

  const response = await handleVideoSyncHttpRequest(
    jsonRequest({ runId: RUN_ID }, wrongSecret),
    secret,
    {
      enabled: true,
      execute: async () => {
        called = true;
        throw new Error("Should not execute");
      },
    },
  );

  assert.equal(response.status, 401);
  assert.equal(called, false);
});

test("does not expose executor failures", async () => {
  const response = await handleVideoSyncHttpRequest(jsonRequest({ runId: RUN_ID }), secret, {
    enabled: true,
    execute: async () => {
      throw new Error("Sensitive internal D1 failure");
    },
  });

  assert.equal(response.status, 500);
  assert.equal((await response.text()).includes("Sensitive internal"), false);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("preserves already-committed results", async () => {
  const response = await handleVideoSyncHttpRequest(jsonRequest({ runId: RUN_ID }), secret, {
    enabled: true,
    execute: async (runId) => ({
      runId,
      outcome: "already_committed",
      videoCount: 5,
      videoIdsSha256: "a".repeat(64),
    }),
  });

  assert.equal(response.status, 200);

  const result = await response.json();

  assert.equal(result.outcome, "already_committed");
});
