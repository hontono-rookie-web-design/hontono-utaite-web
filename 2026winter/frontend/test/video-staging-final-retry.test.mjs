import assert from "node:assert/strict";
import test from "node:test";

import {
  inspectFinalSyncRetry,
  FinalRetryVerificationError,
} from "../src/lib/d1/video-staging-final-retry.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

const FINGERPRINT = "a".repeat(64);
const COLLECTED_AT = "2026-12-26T12:00:00.000Z";

function createRow(overrides = {}) {
  return {
    staging_run_id: RUN_ID,
    staging_state: "committed",
    staging_status: "ルーキー",
    staging_source: "niconico",
    staging_collected_at: COLLECTED_AT,
    expected_video_count: 2,
    staging_fingerprint: FINGERPRINT,

    completed_run_id: RUN_ID,
    completed_status: "ルーキー",
    completed_source: "niconico",
    completed_collected_at: COLLECTED_AT,
    completed_video_count: 2,
    completed_fingerprint: FINGERPRINT,
    ...overrides,
  };
}

function createDatabase(row) {
  const calls = [];

  return {
    calls,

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
}

test("recognizes a consistently committed run", async () => {
  const database = createDatabase(createRow());

  const result = await inspectFinalSyncRetry(database, RUN_ID);

  assert.deepEqual(result, {
    runId: RUN_ID,
    state: "committed",
    videoCount: 2,
    videoIdsSha256: FINGERPRINT,
  });
});

test("recognizes verified staging without a completed run", async () => {
  const database = createDatabase(
    createRow({
      staging_state: "verified",
      completed_run_id: null,
    }),
  );

  const result = await inspectFinalSyncRetry(database, RUN_ID);

  assert.equal(result.state, "verified");
  assert.equal(result.videoCount, 2);
});

test("recognizes pending staging without a completed run", async () => {
  const database = createDatabase(
    createRow({
      staging_state: "pending",
      completed_run_id: null,
    }),
  );

  const result = await inspectFinalSyncRetry(database, RUN_ID);

  assert.equal(result.state, "pending");
});

test("returns missing for an unknown run", async () => {
  const database = createDatabase(
    createRow({
      staging_run_id: null,
      completed_run_id: null,
    }),
  );

  const result = await inspectFinalSyncRetry(database, RUN_ID);

  assert.equal(result.state, "missing");
  assert.equal(result.videoCount, null);
});

test("rejects committed staging without a completed run", async () => {
  const database = createDatabase(createRow({ completed_run_id: null }));

  await assert.rejects(inspectFinalSyncRetry(database, RUN_ID), /no completed run/);
});

test("rejects a completed run without staging", async () => {
  const database = createDatabase(createRow({ staging_run_id: null }));

  await assert.rejects(inspectFinalSyncRetry(database, RUN_ID), /no staging record/);
});

test("rejects a completed run with uncommitted staging", async () => {
  const database = createDatabase(createRow({ staging_state: "verified" }));

  await assert.rejects(inspectFinalSyncRetry(database, RUN_ID), /uncommitted staging/);
});

test("rejects mismatched completed metadata", async () => {
  const variants = [
    { completed_video_count: 3 },
    { completed_fingerprint: "b".repeat(64) },
    { completed_status: "その他" },
    { completed_source: "unknown" },
    {
      completed_collected_at: "2026-12-25T12:00:00.000Z",
    },
  ];

  for (const overrides of variants) {
    const database = createDatabase(createRow(overrides));

    await assert.rejects(inspectFinalSyncRetry(database, RUN_ID), /metadata mismatch/);
  }
});

test("rejects legacy runs without fingerprint metadata", async () => {
  const database = createDatabase(
    createRow({
      completed_fingerprint: null,
      completed_video_count: null,
    }),
  );

  await assert.rejects(inspectFinalSyncRetry(database, RUN_ID), /metadata mismatch/);
});

test("rejects invalid run IDs before database access", async () => {
  const database = createDatabase(createRow());

  await assert.rejects(inspectFinalSyncRetry(database, "invalid"), FinalRetryVerificationError);

  assert.equal(database.calls.length, 0);
});

test("performs a single parameterized read", async () => {
  const database = createDatabase(createRow());

  await inspectFinalSyncRetry(database, RUN_ID);

  assert.equal(database.calls.length, 1);
  assert.match(database.calls[0].sql, /^\s*SELECT\b/i);
  assert.match(database.calls[0].sql, /LEFT JOIN video_sync_runs/);
  assert.deepEqual(database.calls[0].params, [RUN_ID]);
});
