import assert from "node:assert/strict";
import test from "node:test";

import { getStagingRunStatus } from "../src/lib/d1/video-staging-status.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

function validRow(overrides = {}) {
  return {
    run_id: RUN_ID,
    status: "ルーキー",
    source: "niconico",
    state: "pending",
    expected_video_count: 3200,
    expected_chunk_count: 4,
    video_ids_sha256: "a".repeat(64),
    staging_revision: 3204,
    ...overrides,
  };
}

function createDatabase(row) {
  const calls = [];

  const database = {
    prepare(sql) {
      return {
        bind(...params) {
          calls.push({ sql, params });

          return {
            async first() {
              return row;
            },
          };
        },
      };
    },
  };

  return { database, calls };
}

test("returns pending collection metadata", async () => {
  const { database } = createDatabase(validRow());

  const result = await getStagingRunStatus(database, RUN_ID);

  assert.equal(result.state, "pending");
  assert.equal(result.status, "ルーキー");
  assert.equal(result.expectedVideoCount, 3200);
  assert.equal(result.expectedChunkCount, 4);
  assert.equal(result.stagingRevision, 3204);
});

test("recognizes verified collections", async () => {
  const { database } = createDatabase(validRow({ state: "verified" }));

  const result = await getStagingRunStatus(database, RUN_ID);

  assert.equal(result.state, "verified");
});

test("recognizes committed staging records", async () => {
  const { database } = createDatabase(validRow({ state: "committed" }));

  const result = await getStagingRunStatus(database, RUN_ID);

  assert.equal(result.state, "committed");
});

test("returns null for an unknown run", async () => {
  const { database } = createDatabase(null);

  const result = await getStagingRunStatus(database, RUN_ID);

  assert.equal(result, null);
});

test("rejects invalid run IDs before database access", async () => {
  const { database, calls } = createDatabase(validRow());

  await assert.rejects(getStagingRunStatus(database, "invalid"), /Invalid staging run ID/);

  assert.equal(calls.length, 0);
});

test("rejects unsupported collection states", async () => {
  const { database } = createDatabase(validRow({ state: "unknown" }));

  await assert.rejects(getStagingRunStatus(database, RUN_ID), /Invalid staging run metadata/);
});

test("rejects invalid staging revisions", async () => {
  const { database } = createDatabase(validRow({ staging_revision: -1 }));

  await assert.rejects(getStagingRunStatus(database, RUN_ID), /Invalid staging revision/);
});

test("uses a parameterized read-only query", async () => {
  const { database, calls } = createDatabase(validRow());

  await getStagingRunStatus(database, RUN_ID);

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /SELECT/);
  assert.match(calls[0].sql, /WHERE run_id = \?/);
  assert.doesNotMatch(calls[0].sql, /\b(?:INSERT|UPDATE|DELETE)\b/);
  assert.deepEqual(calls[0].params, [RUN_ID]);
});
