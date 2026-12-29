import assert from "node:assert/strict";
import test from "node:test";

import { executeVideoSyncPlan } from "../src/lib/d1/video-executor.ts";
import { MAX_SYNC_STATEMENTS } from "../src/lib/d1/video-execution-limits.ts";

function createPlan(overrides = {}) {
  return {
    status: "ルーキー",
    expectedRevision: 5,
    existingCount: 1,
    fetchedCount: 1,
    missingCount: 0,
    upserts: [
      {
        sql: "INSERT INTO videos (video_id) VALUES (?)",
        params: ["sm001"],
      },
    ],
    deletions: [],
    ...overrides,
  };
}

function createMockDatabase({ shouldFail = false } = {}) {
  const calls = {
    prepared: [],
    batches: [],
  };

  const database = {
    prepare(sql) {
      calls.prepared.push(sql);

      return {
        bind(...params) {
          return { sql, params };
        },
      };
    },

    async batch(statements) {
      calls.batches.push(statements);

      if (shouldFail) {
        throw new Error("D1 batch failed");
      }

      return statements.map(() => ({ success: true }));
    },
  };

  return { database, calls };
}

test("executes all statements in one batch", async () => {
  const { database, calls } = createMockDatabase();

  const result = await executeVideoSyncPlan(database, createPlan());

  assert.equal(calls.batches.length, 1);
  assert.equal(calls.batches[0].length, 3);

  assert.equal(result.statementCount, 3);
  assert.equal(result.upsertCount, 1);
  assert.equal(result.deletionCount, 0);
  assert.equal(result.newRevision, 6);
});

test("executes revision guards before video writes", async () => {
  const { database, calls } = createMockDatabase();

  await executeVideoSyncPlan(database, createPlan());

  const statements = calls.batches[0];

  assert.match(statements[0].sql, /INSERT INTO video_sync_state/);

  assert.match(statements[1].sql, /UPDATE video_sync_state/);

  assert.match(statements[2].sql, /INSERT INTO videos/);
});

test("executes deletions after upserts", async () => {
  const { database, calls } = createMockDatabase();

  await executeVideoSyncPlan(
    database,
    createPlan({
      deletions: [
        {
          sql: "UPDATE videos SET deleted = 1 WHERE video_id = ?",
          params: ["sm002"],
        },
      ],
    }),
  );

  const statements = calls.batches[0];

  assert.equal(statements.length, 4);
  assert.match(statements[3].sql, /UPDATE videos/);
});

test("propagates batch failures", async () => {
  const { database, calls } = createMockDatabase({
    shouldFail: true,
  });

  await assert.rejects(executeVideoSyncPlan(database, createPlan()), /D1 batch failed/);

  assert.equal(calls.batches.length, 1);
});

test("rejects invalid revisions before executing", async () => {
  const { database, calls } = createMockDatabase();

  await assert.rejects(
    executeVideoSyncPlan(database, createPlan({ expectedRevision: -1 })),
    /Invalid synchronization revision/,
  );

  assert.equal(calls.batches.length, 0);
});

test("reports the number of deletion statements", async () => {
  const { database } = createMockDatabase();

  const result = await executeVideoSyncPlan(
    database,
    createPlan({
      deletions: [
        {
          sql: "UPDATE videos SET deleted = 1 WHERE video_id = ?",
          params: ["sm002"],
        },
      ],
    }),
  );

  assert.equal(result.deletionCount, 1);
  assert.equal(result.statementCount, 4);
});

test("rejects oversized batches before database access", async () => {
  const { database, calls } = createMockDatabase();

  const excessiveUpserts = Array.from({ length: MAX_SYNC_STATEMENTS }, (_, index) => ({
    sql: "INSERT INTO videos (video_id) VALUES (?)",
    params: [`sm${index}`],
  }));

  await assert.rejects(
    executeVideoSyncPlan(
      database,
      createPlan({
        upserts: excessiveUpserts,
      }),
    ),
    /Invalid synchronization batch size/,
  );

  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.batches.length, 0);
});
