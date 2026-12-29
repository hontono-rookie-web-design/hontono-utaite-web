import assert from "node:assert/strict";
import test from "node:test";

import { MAX_VIDEO_SYNC_BODY_BYTES, readVideoSyncJsonBody } from "../src/lib/d1/video-sync-body.ts";

function request(body, headers = {}) {
  return new Request("https://example.test/internal/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body,
  });
}

test("accepts valid JSON objects", async () => {
  const result = await readVideoSyncJsonBody(request(JSON.stringify({ status: "ルーキー" })));

  assert.equal(result.status, "ルーキー");
});

test("rejects malformed JSON", async () => {
  await assert.rejects(readVideoSyncJsonBody(request("{invalid")), { status: 400 });
});

test("rejects JSON arrays", async () => {
  await assert.rejects(readVideoSyncJsonBody(request("[]")), { status: 400 });
});

test("rejects unsupported content types", async () => {
  await assert.rejects(readVideoSyncJsonBody(request("hello", { "Content-Type": "text/plain" })), {
    status: 415,
  });
});

test("rejects oversized content length", async () => {
  await assert.rejects(
    readVideoSyncJsonBody(
      request("{}", {
        "Content-Length": String(MAX_VIDEO_SYNC_BODY_BYTES + 1),
      }),
    ),
    { status: 413 },
  );
});

test("rejects oversized bodies without content length", async () => {
  const largeBody = JSON.stringify({
    value: "x".repeat(MAX_VIDEO_SYNC_BODY_BYTES),
  });

  await assert.rejects(readVideoSyncJsonBody(request(largeBody)), { status: 413 });
});

test("rejects empty request bodies", async () => {
  await assert.rejects(readVideoSyncJsonBody(request(null)), { status: 400 });
});

test("rejects invalid content length", async () => {
  await assert.rejects(readVideoSyncJsonBody(request("{}", { "Content-Length": "unknown" })), {
    status: 400,
  });
});
