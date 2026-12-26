import assert from "node:assert/strict";
import test from "node:test";

import { validateVideoSyncRequest } from "../src/lib/d1/video-sync-contract.ts";

function validRequest() {
  return {
    schemaVersion: 1,
    source: "niconico",
    runId: "80d2bdc0-57d5-473a-a136-1b7f0b0ca197",
    collectedAt: "2026-12-26T12:00:00.000Z",
    videoCount: 1,
    payload: {
      status: "ルーキー",
      videos: [
        {
          video_id: "sm001",
          title: "Test video",
          status: "ルーキー",
        },
      ],
    },
  };
}

test("accepts a valid synchronization request", () => {
  const result = validateVideoSyncRequest(validRequest());

  assert.equal(result.schemaVersion, 1);
  assert.equal(result.source, "niconico");
  assert.equal(result.videoCount, 1);
  assert.equal(result.payload.videos.length, 1);
});

test("rejects unsupported schema versions", () => {
  assert.throws(
    () =>
      validateVideoSyncRequest({
        ...validRequest(),
        schemaVersion: 2,
      }),
    /Unsupported synchronization schema version/,
  );
});

test("rejects unsupported sources", () => {
  assert.throws(
    () =>
      validateVideoSyncRequest({
        ...validRequest(),
        source: "unknown",
      }),
    /Unsupported synchronization source/,
  );
});

test("rejects invalid run IDs", () => {
  assert.throws(
    () =>
      validateVideoSyncRequest({
        ...validRequest(),
        runId: "invalid",
      }),
    /Invalid synchronization run ID/,
  );
});

test("rejects invalid collection timestamps", () => {
  assert.throws(
    () =>
      validateVideoSyncRequest({
        ...validRequest(),
        collectedAt: "not-a-date",
      }),
    /Invalid collection timestamp/,
  );
});

test("rejects impossible calendar timestamps", () => {
  assert.throws(
    () =>
      validateVideoSyncRequest({
        ...validRequest(),
        collectedAt: "2026-02-30T12:00:00.000Z",
      }),
    /Invalid collection timestamp/,
  );
});

test("rejects mismatched video counts", () => {
  assert.throws(
    () =>
      validateVideoSyncRequest({
        ...validRequest(),
        videoCount: 100,
      }),
    /Video count mismatch/,
  );
});

test("rejects invalid video payloads", () => {
  const request = validRequest();

  request.payload.videos[0].title = "";

  assert.throws(() => validateVideoSyncRequest(request));
});

test("rejects unsupported request fields", () => {
  assert.throws(
    () =>
      validateVideoSyncRequest({
        ...validRequest(),
        fetchComplete: true,
      }),
    /Unsupported synchronization request field/,
  );
});

test("rejects non-object requests", () => {
  assert.throws(() => validateVideoSyncRequest(null), /Invalid synchronization request/);
});
