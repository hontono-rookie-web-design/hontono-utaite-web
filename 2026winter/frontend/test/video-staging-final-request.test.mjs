import assert from "node:assert/strict";
import test from "node:test";

import {
  validateFinalStagingSyncRequest,
  FinalStagingSyncRequestError,
} from "../src/lib/d1/video-staging-final-request.ts";

const RUN_ID = "12345678-1234-4123-8123-123456789abc";

test("accepts a valid final synchronization run ID", () => {
  const result = validateFinalStagingSyncRequest({
    runId: RUN_ID,
  });

  assert.deepEqual(result, {
    runId: RUN_ID,
  });
});

test("normalizes uppercase run IDs", () => {
  const result = validateFinalStagingSyncRequest({
    runId: RUN_ID.toUpperCase(),
  });

  assert.equal(result.runId, RUN_ID);
});

test("rejects invalid run IDs", () => {
  for (const runId of ["", "invalid", "123", null, 123, "../database"]) {
    assert.throws(() => validateFinalStagingSyncRequest({ runId }), FinalStagingSyncRequestError);
  }
});

test("rejects empty request objects", () => {
  assert.throws(() => validateFinalStagingSyncRequest({}), FinalStagingSyncRequestError);
});

test("rejects additional video payloads", () => {
  assert.throws(
    () =>
      validateFinalStagingSyncRequest({
        runId: RUN_ID,
        videos: [],
      }),
    /Unsupported final synchronization request fields/,
  );
});

test("rejects caller-supplied SQL", () => {
  assert.throws(
    () =>
      validateFinalStagingSyncRequest({
        runId: RUN_ID,
        sql: "DELETE FROM videos",
      }),
    /Unsupported final synchronization request fields/,
  );
});

test("rejects the legacy synchronization payload", () => {
  assert.throws(
    () =>
      validateFinalStagingSyncRequest({
        schemaVersion: 1,
        source: "niconico",
        runId: RUN_ID,
        collectedAt: "2026-12-29T00:00:00.000Z",
        videoCount: 0,
        payload: { videos: [] },
      }),
    FinalStagingSyncRequestError,
  );
});

test("rejects invalid top-level input", () => {
  for (const input of [null, undefined, [], "string", 123]) {
    assert.throws(() => validateFinalStagingSyncRequest(input), FinalStagingSyncRequestError);
  }
});
