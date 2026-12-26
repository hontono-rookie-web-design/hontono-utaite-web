import assert from "node:assert/strict";
import test from "node:test";

import { validateVideoSyncRequest } from "../src/lib/d1/video-sync-contract.ts";
import {
  MAX_SYNC_REQUEST_AGE_MS,
  MAX_SYNC_FUTURE_SKEW_MS,
  validateVideoSyncFreshness,
} from "../src/lib/d1/video-sync-freshness.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");

function createRequest(offsetMs = 0) {
  return validateVideoSyncRequest({
    schemaVersion: 1,
    source: "niconico",
    runId: "80d2bdc0-57d5-473a-a136-1b7f0b0ca197",
    collectedAt: new Date(NOW + offsetMs).toISOString(),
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
  });
}

test("accepts a freshly collected request", () => {
  assert.doesNotThrow(() => validateVideoSyncFreshness(createRequest(), NOW));
});

test("accepts the maximum permitted age", () => {
  assert.doesNotThrow(() =>
    validateVideoSyncFreshness(createRequest(-MAX_SYNC_REQUEST_AGE_MS), NOW),
  );
});

test("rejects expired requests", () => {
  assert.throws(
    () => validateVideoSyncFreshness(createRequest(-MAX_SYNC_REQUEST_AGE_MS - 1), NOW),
    /Synchronization request expired/,
  );
});

test("accepts the maximum future clock skew", () => {
  assert.doesNotThrow(() =>
    validateVideoSyncFreshness(createRequest(MAX_SYNC_FUTURE_SKEW_MS), NOW),
  );
});

test("rejects timestamps too far in the future", () => {
  assert.throws(
    () => validateVideoSyncFreshness(createRequest(MAX_SYNC_FUTURE_SKEW_MS + 1), NOW),
    /timestamp is in the future/,
  );
});

test("rejects invalid current timestamps", () => {
  assert.throws(
    () => validateVideoSyncFreshness(createRequest(), Number.NaN),
    /Invalid current timestamp/,
  );
});

test("rejects invalid collection timestamps", () => {
  assert.throws(
    () =>
      validateVideoSyncFreshness(
        {
          ...createRequest(),
          collectedAt: "invalid",
        },
        NOW,
      ),
    /Invalid collection timestamp/,
  );
});
