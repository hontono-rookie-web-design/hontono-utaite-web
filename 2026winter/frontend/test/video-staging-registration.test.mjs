import assert from "node:assert/strict";
import test from "node:test";

import {
  buildStagingRegistration,
  StagingRegistrationError,
} from "../src/lib/d1/video-staging-registration.ts";

const RUN_ID = "12345678-1234-4123-8123-123456789abc";

function validRegistration() {
  return {
    runId: RUN_ID,
    status: "ルーキー",
    source: "niconico",
    collectedAt: "2026-12-29T00:00:00.000Z",
    expectedVideoCount: 1200,
    expectedChunkCount: 3,
    videoIdsSha256: "a".repeat(64),
  };
}

test("builds a parameterized staging registration", () => {
  const result = buildStagingRegistration(validRegistration());

  assert.match(result.sql, /INSERT INTO video_sync_staging_runs/);

  assert.equal(result.params.length, 7);
  assert.equal(result.params[0], RUN_ID);
  assert.equal(result.params[1], "ルーキー");
  assert.equal(result.params[4], 1200);
  assert.equal(result.params[5], 3);

  assert.doesNotMatch(result.sql, /OR REPLACE/i);
  assert.doesNotMatch(result.sql, /DELETE FROM/i);
});

test("normalizes run IDs and fingerprints", () => {
  const result = buildStagingRegistration({
    ...validRegistration(),
    runId: RUN_ID.toUpperCase(),
    videoIdsSha256: "A".repeat(64),
  });

  assert.equal(result.params[0], RUN_ID);
  assert.equal(result.params[6], "a".repeat(64));
});

test("rejects invalid run IDs", () => {
  assert.throws(
    () =>
      buildStagingRegistration({
        ...validRegistration(),
        runId: "invalid",
      }),
    StagingRegistrationError,
  );
});

test("rejects unsupported sources", () => {
  assert.throws(
    () =>
      buildStagingRegistration({
        ...validRegistration(),
        source: "other",
      }),
    /Invalid staging source/,
  );
});

test("rejects invalid timestamps", () => {
  assert.throws(
    () =>
      buildStagingRegistration({
        ...validRegistration(),
        collectedAt: "yesterday",
      }),
    /Invalid collection timestamp/,
  );
});

test("rejects invalid collection counts", () => {
  for (const [videos, chunks] of [
    [0, 1],
    [10, 0],
    [5, 6],
    [1.5, 1],
  ]) {
    assert.throws(
      () =>
        buildStagingRegistration({
          ...validRegistration(),
          expectedVideoCount: videos,
          expectedChunkCount: chunks,
        }),
      /Invalid staging collection counts/,
    );
  }
});

test("rejects invalid fingerprints", () => {
  assert.throws(
    () =>
      buildStagingRegistration({
        ...validRegistration(),
        videoIdsSha256: "invalid",
      }),
    /Invalid staging collection fingerprint/,
  );
});

test("rejects invalid staging statuses", () => {
  for (const status of ["", " ", " ルーキー "]) {
    assert.throws(
      () =>
        buildStagingRegistration({
          ...validRegistration(),
          status,
        }),
      /Invalid staging status/,
    );
  }
});
