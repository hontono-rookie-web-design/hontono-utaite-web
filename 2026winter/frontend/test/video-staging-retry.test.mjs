import assert from "node:assert/strict";
import test from "node:test";

import {
  uploadStagingChunk,
  StagingChunkConflictError,
} from "../src/lib/d1/video-staging-retry.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

function createChunk() {
  return {
    runId: RUN_ID,
    chunkIndex: 0,
    videos: [
      { contentId: "sm001", title: "One" },
      { contentId: "sm002", title: "Two" },
    ],
  };
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return Buffer.from(digest).toString("hex");
}

async function comparisonResults({ state = "pending", identical = true, exists = true } = {}) {
  const videos = createChunk().videos;
  const payloads = videos.map((video) => JSON.stringify(video));

  return [
    {
      results: [
        {
          state,
          expected_chunk_count: 1,
        },
      ],
    },
    {
      results: exists
        ? [
            {
              video_count: videos.length,
              chunk_sha256: await sha256(`[${payloads.join(",")}]`),
            },
          ]
        : [],
    },
    {
      results: exists
        ? videos.map((video, index) => ({
            video_index: index,
            video_id: video.contentId,
            payload_json:
              !identical && index === 0
                ? JSON.stringify({
                    contentId: "sm001",
                    title: "Changed",
                  })
                : payloads[index],
          }))
        : [],
    },
  ];
}

function createDatabase({ insertError = null, comparisonRows = [] } = {}) {
  const calls = {
    insertBatches: 0,
    comparisonBatches: 0,
  };

  const database = {
    prepare(sql) {
      return {
        bind(...params) {
          return { sql, params };
        },
      };
    },

    async batch(statements) {
      const firstSql = statements[0]?.sql ?? "";

      if (/INSERT INTO video_sync_staging_chunks/i.test(firstSql)) {
        calls.insertBatches++;

        if (insertError) {
          throw insertError;
        }

        return statements.map(() => ({
          results: [],
          success: true,
        }));
      }

      calls.comparisonBatches++;
      return comparisonRows;
    },
  };

  return { database, calls };
}

test("returns inserted after a successful upload", async () => {
  const { database, calls } = createDatabase();

  const result = await uploadStagingChunk(database, createChunk());

  assert.equal(result.outcome, "inserted");
  assert.equal(result.videoCount, 2);
  assert.equal(result.chunkIndex, 0);
  assert.equal(result.runId, RUN_ID);

  assert.equal(calls.insertBatches, 1);
  assert.equal(calls.comparisonBatches, 0);
});

test("recognizes an identical previously uploaded chunk", async () => {
  const { database, calls } = createDatabase({
    insertError: new Error("UNIQUE constraint failed"),
    comparisonRows: await comparisonResults(),
  });

  const result = await uploadStagingChunk(database, createChunk());

  assert.equal(result.outcome, "already_received");
  assert.equal(result.videoCount, 2);

  assert.equal(calls.insertBatches, 1);
  assert.equal(calls.comparisonBatches, 1);
});

test("recovers when the upload response was lost", async () => {
  // Simulate a transaction that committed successfully but whose caller received a network error.
  // トランザクションのコミットは成功したが呼び出し元にネットワークエラーが返った状況を再現する。
  const { database } = createDatabase({
    insertError: new Error("Connection lost"),
    comparisonRows: await comparisonResults(),
  });

  const result = await uploadStagingChunk(database, createChunk());

  assert.equal(result.outcome, "already_received");
});

test("rejects conflicting chunk contents", async () => {
  const { database } = createDatabase({
    insertError: new Error("UNIQUE constraint failed"),
    comparisonRows: await comparisonResults({
      identical: false,
    }),
  });

  await assert.rejects(uploadStagingChunk(database, createChunk()), StagingChunkConflictError);
});

test("propagates insertion errors when the chunk is missing", async () => {
  const originalError = new Error("D1 unavailable");

  const { database } = createDatabase({
    insertError: originalError,
    comparisonRows: await comparisonResults({
      exists: false,
    }),
  });

  await assert.rejects(
    uploadStagingChunk(database, createChunk()),
    (error) => error === originalError,
  );
});

test("rejects retries after collection verification", async () => {
  const { database } = createDatabase({
    insertError: new Error("Staging collection is not pending"),
    comparisonRows: await comparisonResults({
      state: "verified",
    }),
  });

  await assert.rejects(
    uploadStagingChunk(database, createChunk()),
    /Staging collection is not pending/,
  );
});

test("does not hide comparison database failures", async () => {
  const database = {
    prepare(sql) {
      return {
        bind(...params) {
          return { sql, params };
        },
      };
    },

    async batch(statements) {
      const sql = statements[0]?.sql ?? "";

      if (/INSERT INTO video_sync_staging_chunks/i.test(sql)) {
        throw new Error("Upload failed");
      }

      throw new Error("Comparison database unavailable");
    },
  };

  await assert.rejects(
    uploadStagingChunk(database, createChunk()),
    /Comparison database unavailable/,
  );
});
