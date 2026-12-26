import assert from "node:assert/strict";
import test from "node:test";

import { runCollectedVideoSync } from "../src/lib/d1/video-sync-service.ts";

function createDatabase({ revision = 5, failBatch = false } = {}) {
  const calls = {
    reads: [],
    batches: [],
  };

  const database = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            sql,
            params,

            async all() {
              calls.reads.push({ sql, params });

              if (sql.includes("FROM video_sync_state")) {
                return { results: [{ revision }] };
              }

              if (sql.includes("FROM videos")) {
                return {
                  results: [{ video_id: "sm001", deleted: 0 }],
                };
              }

              throw new Error("Unexpected query");
            },
          };
        },
      };
    },

    async batch(statements) {
      calls.batches.push(statements);

      if (failBatch) {
        throw new Error("D1 batch failed");
      }

      return statements.map(() => ({
        success: true,
      }));
    },
  };

  return { database, calls };
}

function collection(complete = true) {
  return async () => ({
    complete,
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

test("collects, plans, and executes one batch", async () => {
  const { database, calls } = createDatabase();

  const result = await runCollectedVideoSync(database, collection());

  assert.equal(calls.reads.length, 3);
  assert.equal(calls.batches.length, 1);

  assert.equal(result.upsertCount, 1);
  assert.equal(result.deletionCount, 0);
  assert.equal(result.newRevision, 6);
});

test("rejects incomplete collections before database access", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    runCollectedVideoSync(database, collection(false)),
    /Video collection is incomplete/,
  );

  assert.equal(calls.reads.length, 0);
  assert.equal(calls.batches.length, 0);
});

test("rejects invalid payloads before database access", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    runCollectedVideoSync(database, async () => ({
      complete: true,
      payload: {
        status: "ルーキー",
        videos: [],
      },
    })),
    /Invalid video count/,
  );

  assert.equal(calls.reads.length, 0);
  assert.equal(calls.batches.length, 0);
});

test("propagates collection errors without writing", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    runCollectedVideoSync(database, async () => {
      throw new Error("Collector failed");
    }),
    /Collector failed/,
  );

  assert.equal(calls.batches.length, 0);
});

test("propagates D1 batch failures", async () => {
  const { database, calls } = createDatabase({
    failBatch: true,
  });

  await assert.rejects(runCollectedVideoSync(database, collection()), /D1 batch failed/);

  assert.equal(calls.batches.length, 1);
});
