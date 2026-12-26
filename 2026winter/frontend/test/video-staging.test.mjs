import assert from "node:assert/strict";
import test from "node:test";

import { stageVideoChunk } from "../src/lib/d1/video-staging.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

function createDatabase(shouldFail = false) {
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
        throw new Error("D1 staging batch failed");
      }

      return statements.map(() => ({ success: true }));
    },
  };

  return { database, calls };
}

function createChunk(overrides = {}) {
  return {
    runId: RUN_ID,
    chunkIndex: 0,
    videos: [
      {
        contentId: "sm001",
        title: "Test video 1",
      },
      {
        contentId: "sm002",
        title: "Test video 2",
      },
    ],
    ...overrides,
  };
}

test("stages a valid chunk in one batch", async () => {
  const { database, calls } = createDatabase();

  const result = await stageVideoChunk(database, createChunk());

  assert.equal(result.videoCount, 2);
  assert.equal(result.chunkIndex, 0);
  assert.match(result.chunkSha256, /^[0-9a-f]{64}$/);

  assert.equal(calls.batches.length, 1);
  assert.equal(calls.batches[0].length, 3);
});

test("inserts chunk metadata before video records", async () => {
  const { database, calls } = createDatabase();

  await stageVideoChunk(database, createChunk());

  const statements = calls.batches[0];

  assert.match(statements[0].sql, /INSERT INTO video_sync_staging_chunks/);

  assert.match(statements[1].sql, /INSERT INTO video_sync_staging_videos/);

  assert.match(statements[2].sql, /INSERT INTO video_sync_staging_videos/);
});

test("guards collection state and chunk range", async () => {
  const { database, calls } = createDatabase();

  await stageVideoChunk(database, createChunk());

  assert.match(calls.batches[0][0].sql, /state = 'pending'/);
  assert.match(calls.batches[0][0].sql, /expected_chunk_count > \?/);
});

test("rejects duplicate video IDs", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    stageVideoChunk(
      database,
      createChunk({
        videos: [{ contentId: "sm001" }, { contentId: "sm001" }],
      }),
    ),
    /duplicate staging video ID/,
  );

  assert.equal(calls.batches.length, 0);
});

test("rejects empty chunks", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    stageVideoChunk(database, createChunk({ videos: [] })),
    /Invalid staging chunk video count/,
  );

  assert.equal(calls.batches.length, 0);
});

test("rejects invalid chunk indexes", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    stageVideoChunk(database, createChunk({ chunkIndex: -1 })),
    /Invalid staging chunk index/,
  );

  assert.equal(calls.batches.length, 0);
});

test("rejects oversized chunks", async () => {
  const { database, calls } = createDatabase();

  await assert.rejects(
    stageVideoChunk(
      database,
      createChunk({
        videos: [
          {
            contentId: "sm001",
            description: "x".repeat(950 * 1024),
          },
        ],
      }),
    ),
    /Staging chunk exceeds byte limit/,
  );

  assert.equal(calls.batches.length, 0);
});

test("generates a stable checksum", async () => {
  const first = createDatabase();
  const second = createDatabase();

  const a = await stageVideoChunk(first.database, createChunk());

  const b = await stageVideoChunk(second.database, createChunk());

  assert.equal(a.chunkSha256, b.chunkSha256);
});

test("propagates D1 batch failures", async () => {
  const { database, calls } = createDatabase(true);

  await assert.rejects(stageVideoChunk(database, createChunk()), /D1 staging batch failed/);

  assert.equal(calls.batches.length, 1);
});
