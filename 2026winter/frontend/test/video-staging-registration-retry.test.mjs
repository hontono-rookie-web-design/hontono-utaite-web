import assert from "node:assert/strict";
import test from "node:test";

import {
  registerStagingCollection,
  StagingRegistrationConflictError,
} from "../src/lib/d1/video-staging-registration-retry.ts";

const RUN_ID = "12345678-1234-4123-8123-123456789abc";

function manifest() {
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

function storedRegistration(input = manifest()) {
  return {
    run_id: input.runId.toLowerCase(),
    status: input.status,
    source: input.source,
    collected_at: input.collectedAt,
    expected_video_count: input.expectedVideoCount,
    expected_chunk_count: input.expectedChunkCount,
    video_ids_sha256: input.videoIdsSha256.toLowerCase(),
    state: "pending",
  };
}

function fakeDatabase({ insertError = null, stored = null, inspectionError = null } = {}) {
  const calls = [];

  return {
    calls,

    prepare(sql) {
      return {
        bind(...params) {
          calls.push({ sql, params });
          return this;
        },

        async run() {
          if (insertError) {
            throw insertError;
          }
          return {};
        },

        async first() {
          if (inspectionError) {
            throw inspectionError;
          }
          return stored;
        },
      };
    },
  };
}

test("registers a new collection", async () => {
  const db = fakeDatabase();

  const result = await registerStagingCollection(db, manifest());

  assert.deepEqual(result, {
    runId: RUN_ID,
    outcome: "registered",
  });

  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].sql, /INSERT INTO/);
});

test("recovers a matching registration after a lost response", async () => {
  const db = fakeDatabase({
    insertError: new Error("Response lost"),
    stored: storedRegistration(),
  });

  const result = await registerStagingCollection(db, manifest());

  assert.equal(result.outcome, "already_registered");
  assert.equal(db.calls.length, 2);
});

test("rejects conflicting registration metadata", async () => {
  const db = fakeDatabase({
    insertError: new Error("Duplicate run"),
    stored: {
      ...storedRegistration(),
      expected_video_count: 999,
    },
  });

  await assert.rejects(registerStagingCollection(db, manifest()), StagingRegistrationConflictError);
});

test("rejects a changed collection timestamp", async () => {
  const db = fakeDatabase({
    insertError: new Error("Duplicate run"),
    stored: {
      ...storedRegistration(),
      collected_at: "2026-12-28T00:00:00.000Z",
    },
  });

  await assert.rejects(registerStagingCollection(db, manifest()), StagingRegistrationConflictError);
});

test("propagates an insert failure if the run is missing", async () => {
  const error = new Error("Database unavailable");

  const db = fakeDatabase({
    insertError: error,
    stored: null,
  });

  await assert.rejects(registerStagingCollection(db, manifest()), (received) => received === error);
});

test("preserves errors when recovery inspection also fails", async () => {
  const db = fakeDatabase({
    insertError: new Error("Insert failed"),
    inspectionError: new Error("Inspection failed"),
  });

  await assert.rejects(
    registerStagingCollection(db, manifest()),
    (error) => error instanceof AggregateError && error.errors.length === 2,
  );
});

test("rejects invalid metadata before database access", async () => {
  const db = fakeDatabase();

  await assert.rejects(
    registerStagingCollection(db, {
      ...manifest(),
      runId: "invalid",
    }),
  );

  assert.equal(db.calls.length, 0);
});

test("recognizes a matching verified registration", async () => {
  const db = fakeDatabase({
    insertError: new Error("Duplicate run"),
    stored: {
      ...storedRegistration(),
      state: "verified",
    },
  });

  const result = await registerStagingCollection(db, manifest());

  assert.equal(result.outcome, "already_registered");
});
