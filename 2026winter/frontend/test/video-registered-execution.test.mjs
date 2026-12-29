import assert from "node:assert/strict";
import test from "node:test";

import { validateVideoSyncRequest } from "../src/lib/d1/video-sync-contract.ts";
import { buildRegisteredVideoExecutionStatements } from "../src/lib/d1/video-execution.ts";
import { executeRegisteredVideoSyncPlan } from "../src/lib/d1/video-executor.ts";

function createRequest() {
  return validateVideoSyncRequest({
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
  });
}

function createPlan(overrides = {}) {
  return {
    status: "ルーキー",
    expectedRevision: 5,
    existingCount: 0,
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

function createDatabase(shouldFail = false) {
  const calls = {
    batches: [],
    prepared: [],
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

      return statements.map(() => ({
        success: true,
      }));
    },
  };

  return { database, calls };
}

test("registers the run before revision guards", () => {
  const statements = buildRegisteredVideoExecutionStatements(createPlan(), createRequest());

  assert.equal(statements.length, 4);

  assert.match(statements[0].sql, /INSERT INTO video_sync_runs/);
  assert.match(statements[1].sql, /INSERT INTO video_sync_state/);
  assert.match(statements[2].sql, /UPDATE video_sync_state/);
  assert.match(statements[3].sql, /INSERT INTO videos/);
});

test("executes registration and writes in one batch", async () => {
  const { database, calls } = createDatabase();

  const result = await executeRegisteredVideoSyncPlan(database, createPlan(), createRequest());

  assert.equal(calls.batches.length, 1);
  assert.equal(calls.batches[0].length, 4);

  assert.equal(result.statementCount, 4);
  assert.equal(result.upsertCount, 1);
  assert.equal(result.newRevision, 6);
});

test("propagates batch failures", async () => {
  const { database, calls } = createDatabase(true);

  await assert.rejects(
    executeRegisteredVideoSyncPlan(database, createPlan(), createRequest()),
    /D1 batch failed/,
  );

  assert.equal(calls.batches.length, 1);
});

test("rejects mismatched plans before database access", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    executeRegisteredVideoSyncPlan(database, createPlan({ fetchedCount: 999 }), createRequest()),
    /Synchronization request and plan mismatch/,
  );

  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.batches.length, 0);
});

test("includes scoped deletions after video upserts", () => {
  const statements = buildRegisteredVideoExecutionStatements(
    createPlan({
      deletions: [
        {
          sql: "UPDATE videos SET deleted = 1 WHERE video_id = ?",
          params: ["sm002"],
        },
      ],
    }),
    createRequest(),
  );

  assert.equal(statements.length, 5);
  assert.match(statements[4].sql, /UPDATE videos/);
});

test("rejects deletion plans before database access", async () => {
  const { database, calls } = createDatabase();

  const plan = createPlan({
    deletions: [
      {
        sql: `
          UPDATE videos
          SET deleted = 1
          WHERE video_id = ?
            AND status = ?
            AND deleted = 0
        `,
        params: ["sm002", "ルーキー"],
      },
    ],
  });

  await assert.rejects(
    executeRegisteredVideoSyncPlan(database, plan, createRequest()),
    /Video deletions are disabled/,
  );

  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.batches.length, 0);
});

test("allows registered synchronization without deletions", async () => {
  const { database, calls } = createDatabase();

  const result = await executeRegisteredVideoSyncPlan(
    database,
    createPlan({ deletions: [] }),
    createRequest(),
  );

  assert.equal(result.deletionCount, 0);
  assert.equal(calls.batches.length, 1);
});

test("rejects deletion-only execution plans", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    executeRegisteredVideoSyncPlan(
      database,
      createPlan({
        upserts: [],
        deletions: [
          {
            sql: "UPDATE videos SET deleted = 1 WHERE video_id = ?",
            params: ["sm002"],
          },
        ],
      }),
      createRequest(),
    ),
    /Video deletions are disabled/,
  );

  assert.equal(calls.prepared.length, 0);
  assert.equal(calls.batches.length, 0);
});
