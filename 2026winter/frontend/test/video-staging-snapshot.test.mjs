import assert from "node:assert/strict";
import test from "node:test";

import {
  loadVerifiedStagingSnapshot,
  StagingSnapshotError,
} from "../src/lib/d1/video-staging-snapshot.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

const videos = [
  { contentId: "sm001", title: "First" },
  { contentId: "sm002", title: "Second" },
];

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return Buffer.from(digest).toString("hex");
}

async function createRows() {
  const serialized = videos.map((video) => JSON.stringify(video));

  return [
    {
      results: [
        {
          run_id: RUN_ID,
          status: "ルーキー",
          source: "niconico",
          state: "verified",
          expected_video_count: 2,
          expected_chunk_count: 1,
          video_ids_sha256: await sha256(JSON.stringify(["sm001", "sm002"])),
          staging_revision: 3,
        },
      ],
    },
    {
      results: [
        {
          chunk_index: 0,
          video_count: 2,
          chunk_sha256: await sha256(`[${serialized.join(",")}]`),
        },
      ],
    },
    {
      results: videos.map((video, index) => ({
        chunk_index: 0,
        video_index: index,
        video_id: video.contentId,
        payload_json: serialized[index],
      })),
    },
  ];
}

function createDatabase(results) {
  const calls = [];

  return {
    calls,
    prepare(sql) {
      return {
        bind(...params) {
          calls.push({ sql, params });
          return { sql, params };
        },
      };
    },
    async batch() {
      return results;
    },
  };
}

test("loads an intact verified collection", async () => {
  const database = createDatabase(await createRows());

  const result = await loadVerifiedStagingSnapshot(database, RUN_ID);

  assert.deepEqual(result.videos, videos);
  assert.equal(result.verification.runId, RUN_ID);
  assert.equal(result.verification.videoCount, 2);
  assert.equal(result.verification.chunkCount, 1);
  assert.equal(result.verification.stagingRevision, 3);

  assert.equal(database.calls.length, 3);
  assert.ok(database.calls.every((call) => /^\s*SELECT\b/i.test(call.sql)));
});

test("rejects pending staging collections", async () => {
  const rows = await createRows();
  rows[0].results[0].state = "pending";

  await assert.rejects(loadVerifiedStagingSnapshot(createDatabase(rows), RUN_ID), /not verified/);
});

test("rejects missing staging records", async () => {
  const rows = await createRows();
  rows[2].results.pop();

  await assert.rejects(
    loadVerifiedStagingSnapshot(createDatabase(rows), RUN_ID),
    /Incomplete staged collection/,
  );
});

test("rejects modified video payloads", async () => {
  const rows = await createRows();

  rows[2].results[0].payload_json = JSON.stringify({
    contentId: "sm001",
    title: "Modified",
  });

  await assert.rejects(
    loadVerifiedStagingSnapshot(createDatabase(rows), RUN_ID),
    /checksum mismatch/,
  );
});

test("rejects incorrect video positions", async () => {
  const rows = await createRows();
  rows[2].results[1].video_index = 3;

  await assert.rejects(loadVerifiedStagingSnapshot(createDatabase(rows), RUN_ID), /ordering/);
});

test("rejects mismatched collection fingerprints", async () => {
  const rows = await createRows();
  rows[0].results[0].video_ids_sha256 = "a".repeat(64);

  await assert.rejects(
    loadVerifiedStagingSnapshot(createDatabase(rows), RUN_ID),
    /fingerprint mismatch/,
  );
});

test("rejects invalid run IDs without querying D1", async () => {
  const database = createDatabase(await createRows());

  await assert.rejects(loadVerifiedStagingSnapshot(database, "invalid"), StagingSnapshotError);

  assert.equal(database.calls.length, 0);
});

test("rejects incomplete database query results", async () => {
  const database = createDatabase([{ results: [] }]);

  await assert.rejects(
    loadVerifiedStagingSnapshot(database, RUN_ID),
    /Incomplete staging snapshot query/,
  );
});
