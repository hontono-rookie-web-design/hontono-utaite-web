import assert from "node:assert/strict";
import test from "node:test";

import { executeVideoUpsertBatch } from "../src/lib/d1/video-batch.ts";

function createMockDatabase() {
  const prepared = [];
  const batches = [];

  return {
    prepared,
    batches,

    prepare(sql) {
      const statement = {
        sql,
        params: [],
        bind(...params) {
          this.params = params;
          return this;
        },
      };

      prepared.push(statement);
      return statement;
    },

    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ success: true }));
    },
  };
}

test("executes validated upserts in one batch", async () => {
  const db = createMockDatabase();

  await executeVideoUpsertBatch(db, {
    status: "ルーキー",
    videos: [
      {
        video_id: "sm001",
        title: "Video A",
        status: "ルーキー",
        view_count: 100,
      },
      {
        video_id: "sm002",
        title: "Video B",
        status: "ルーキー",
      },
    ],
  });

  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);

  assert.deepEqual(db.prepared[0].params, ["sm001", "Video A", "ルーキー", 100]);
});

test("rejects invalid requests before database access", async () => {
  const db = createMockDatabase();

  await assert.rejects(
    executeVideoUpsertBatch(db, {
      status: "ルーキー",
      videos: [],
    }),
    /Invalid video count/,
  );

  assert.equal(db.prepared.length, 0);
  assert.equal(db.batches.length, 0);
});

test("propagates D1 batch failures", async () => {
  const db = createMockDatabase();

  db.batch = async () => {
    throw new Error("D1 batch failed");
  };

  await assert.rejects(
    executeVideoUpsertBatch(db, {
      status: "ルーキー",
      videos: [
        {
          video_id: "sm001",
          title: "Video A",
          status: "ルーキー",
        },
      ],
    }),
    /D1 batch failed/,
  );
});
