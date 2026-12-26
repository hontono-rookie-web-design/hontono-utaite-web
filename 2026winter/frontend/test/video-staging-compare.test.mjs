import assert from "node:assert/strict";
import test from "node:test";

import { compareStagedVideoChunk } from "../src/lib/d1/video-staging-compare.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

function createChunk(overrides = {}) {
  return {
    runId: RUN_ID,
    chunkIndex: 0,
    videos: [
      { contentId: "sm001", title: "One" },
      { contentId: "sm002", title: "Two" },
    ],
    ...overrides,
  };
}

async function checksum(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

  return Buffer.from(digest).toString("hex");
}

async function storedRows(chunk = createChunk()) {
  const payloads = chunk.videos.map((video) => JSON.stringify(video));

  return [
    {
      results: [
        {
          state: "pending",
          expected_chunk_count: 2,
        },
      ],
    },
    {
      results: [
        {
          video_count: payloads.length,
          chunk_sha256: await checksum(`[${payloads.join(",")}]`),
        },
      ],
    },
    {
      results: chunk.videos.map((video, index) => ({
        video_index: index,
        video_id: video.contentId,
        payload_json: payloads[index],
      })),
    },
  ];
}

function createDatabase(results) {
  const calls = { batches: 0 };

  const database = {
    prepare(sql) {
      return {
        bind(...params) {
          return { sql, params };
        },
      };
    },

    async batch() {
      calls.batches++;
      return results;
    },
  };

  return { database, calls };
}

test("recognizes an identical staged chunk", async () => {
  const { database } = createDatabase(await storedRows());

  const result = await compareStagedVideoChunk(database, createChunk());

  assert.equal(result, "identical");
});

test("recognizes a missing chunk", async () => {
  const rows = await storedRows();

  rows[1].results = [];
  rows[2].results = [];

  const { database } = createDatabase(rows);

  const result = await compareStagedVideoChunk(database, createChunk());

  assert.equal(result, "missing");
});

test("rejects changed video content", async () => {
  const { database } = createDatabase(await storedRows());

  const result = await compareStagedVideoChunk(
    database,
    createChunk({
      videos: [
        { contentId: "sm001", title: "Changed" },
        { contentId: "sm002", title: "Two" },
      ],
    }),
  );

  assert.equal(result, "conflict");
});

test("rejects changed video ordering", async () => {
  const { database } = createDatabase(await storedRows());

  const chunk = createChunk();

  const result = await compareStagedVideoChunk(
    database,
    createChunk({
      videos: [...chunk.videos].reverse(),
    }),
  );

  assert.equal(result, "conflict");
});

test("rejects corrupted stored payloads", async () => {
  const rows = await storedRows();

  rows[2].results[0].payload_json = '{"contentId":"sm001","title":"Corrupted"}';

  const { database } = createDatabase(rows);

  const result = await compareStagedVideoChunk(database, createChunk());

  assert.equal(result, "conflict");
});

test("rejects staging retries after verification", async () => {
  const rows = await storedRows();

  rows[0].results[0].state = "verified";

  const { database } = createDatabase(rows);

  await assert.rejects(compareStagedVideoChunk(database, createChunk()), /not pending/);
});

test("rejects unknown collection runs", async () => {
  const rows = await storedRows();

  rows[0].results = [];

  const { database } = createDatabase(rows);

  await assert.rejects(compareStagedVideoChunk(database, createChunk()), /not found/);
});

test("rejects invalid chunk input before database access", async () => {
  const { database, calls } = createDatabase(await storedRows());

  await assert.rejects(
    compareStagedVideoChunk(database, createChunk({ chunkIndex: -1 })),
    /Invalid staging chunk index/,
  );

  assert.equal(calls.batches, 0);
});
