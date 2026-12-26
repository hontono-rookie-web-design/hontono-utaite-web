import assert from "node:assert/strict";
import test from "node:test";

import { buildVideoExecutionStatements } from "../src/lib/d1/video-execution.ts";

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

test("places revision guards before video writes", () => {
  const statements = buildVideoExecutionStatements(createPlan());

  assert.equal(statements.length, 3);

  assert.match(statements[0].sql, /INSERT INTO video_sync_state/);

  assert.match(statements[1].sql, /UPDATE video_sync_state/);

  assert.match(statements[2].sql, /INSERT INTO videos/);
});

test("places deletions after upserts", () => {
  const statements = buildVideoExecutionStatements(
    createPlan({
      deletions: [
        {
          sql: "UPDATE videos SET deleted = 1 WHERE video_id = ?",
          params: ["sm002"],
        },
      ],
    }),
  );

  assert.equal(statements.length, 4);

  assert.match(statements[2].sql, /INSERT INTO videos/);

  assert.match(statements[3].sql, /UPDATE videos SET deleted = 1/);
});

test("uses the expected synchronization revision", () => {
  const statements = buildVideoExecutionStatements(createPlan({ expectedRevision: 7 }));

  assert.deepEqual(statements[1].params, [7, "ルーキー"]);
});

test("rejects invalid revisions before execution", () => {
  assert.throws(
    () => buildVideoExecutionStatements(createPlan({ expectedRevision: -1 })),
    /Invalid synchronization revision/,
  );
});

test("supports plans with no video writes", () => {
  const statements = buildVideoExecutionStatements(
    createPlan({
      upserts: [],
      deletions: [],
    }),
  );

  assert.equal(statements.length, 2);
});
