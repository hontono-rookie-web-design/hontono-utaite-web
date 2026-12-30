import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { stageVideoChunk } from "../src/lib/d1/video-staging.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";
const OTHER_RUN_ID = "d4976aa3-786f-43d9-a80c-ea1c4050b9a7";

const MIGRATIONS = [
  "../../backend/migrations/0004_create_video_sync_staging.sql",
  "../../backend/migrations/0005_add_staging_video_index.sql",
];

function readMigration(path) {
  const sql = readFileSync(new URL(path, import.meta.url), "utf8");

  // Remove full-line SQL comments before splitting.
  // 分割前に SQL コメントだけの行を除く。
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function createTestDatabase() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('OK'); } }",
      compatibilityDate: "2026-12-25",
      d1Databases: {
        DB: "00000000-0000-4000-8000-000000000633",
      },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");

    for (const path of MIGRATIONS) {
      const statements = readMigration(path);

      await db.batch(statements.map((sql) => db.prepare(sql)));
    }

    return { db, mf };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

async function createStagingRun(
  db,
  { runId = RUN_ID, state = "pending", expectedChunkCount = 2 } = {},
) {
  await db
    .prepare(
      `
      INSERT INTO video_sync_staging_runs
        (
          run_id,
          status,
          source,
          collected_at,
          expected_video_count,
          expected_chunk_count,
          video_ids_sha256,
          state
        )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
    )
    .bind(
      runId,
      "ルーキー",
      "niconico",
      "2026-12-26T12:00:00.000Z",
      3,
      expectedChunkCount,
      "a".repeat(64),
      state,
    )
    .run();
}

function createChunk(overrides = {}) {
  return {
    runId: RUN_ID,
    chunkIndex: 0,
    videos: [
      { contentId: "sm001", title: "Video 1" },
      { contentId: "sm002", title: "Video 2" },
    ],
    ...overrides,
  };
}

async function countRows(db, table) {
  const allowedTables = new Set([
    "video_sync_staging_runs",
    "video_sync_staging_chunks",
    "video_sync_staging_videos",
  ]);

  if (!allowedTables.has(table)) {
    throw new Error("Unexpected table name");
  }

  const result = await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first();

  return result.count;
}

test("stages chunk metadata and videos in D1", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await createStagingRun(db);

    const result = await stageVideoChunk(db, createChunk());

    assert.equal(result.videoCount, 2);
    assert.match(result.chunkSha256, /^[0-9a-f]{64}$/);

    assert.equal(await countRows(db, "video_sync_staging_chunks"), 1);
    assert.equal(await countRows(db, "video_sync_staging_videos"), 2);

    const chunk = await db
      .prepare(
        `SELECT video_count, chunk_sha256
         FROM video_sync_staging_chunks
         WHERE run_id = ? AND chunk_index = 0`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(chunk.video_count, 2);
    assert.equal(chunk.chunk_sha256, result.chunkSha256);
  } finally {
    await mf.dispose();
  }
});

test("rejects duplicate chunk uploads", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await createStagingRun(db);

    await stageVideoChunk(db, createChunk());

    await assert.rejects(stageVideoChunk(db, createChunk()), /UNIQUE|constraint/i);

    assert.equal(await countRows(db, "video_sync_staging_chunks"), 1);
    assert.equal(await countRows(db, "video_sync_staging_videos"), 2);
  } finally {
    await mf.dispose();
  }
});

test("rejects staging without an existing run", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await assert.rejects(stageVideoChunk(db, createChunk()), /FOREIGN KEY|constraint/i);

    assert.equal(await countRows(db, "video_sync_staging_chunks"), 0);
    assert.equal(await countRows(db, "video_sync_staging_videos"), 0);
  } finally {
    await mf.dispose();
  }
});

test("rejects staging for a non-pending run", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await createStagingRun(db, {
      state: "verified",
    });

    await assert.rejects(stageVideoChunk(db, createChunk()), /FOREIGN KEY|constraint/i);

    assert.equal(await countRows(db, "video_sync_staging_chunks"), 0);
    assert.equal(await countRows(db, "video_sync_staging_videos"), 0);
  } finally {
    await mf.dispose();
  }
});

test("rejects chunks outside the declared index range", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await createStagingRun(db, {
      expectedChunkCount: 1,
    });

    await assert.rejects(
      stageVideoChunk(db, createChunk({ chunkIndex: 1 })),
      /FOREIGN KEY|constraint/i,
    );

    assert.equal(await countRows(db, "video_sync_staging_chunks"), 0);
    assert.equal(await countRows(db, "video_sync_staging_videos"), 0);
  } finally {
    await mf.dispose();
  }
});

test("rolls back a chunk when a video already exists", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await createStagingRun(db);

    await stageVideoChunk(
      db,
      createChunk({
        chunkIndex: 0,
        videos: [{ contentId: "sm001", title: "Original" }],
      }),
    );

    // sm003 is new, but sm001 already belongs to chunk 0.
    // sm003 は新規だが、sm001 はすでにチャンク 0 に属している。
    // The new video insertion must also roll back.
    // 新規動画の挿入もロールバックされること。
    await assert.rejects(
      stageVideoChunk(
        db,
        createChunk({
          chunkIndex: 1,
          videos: [
            { contentId: "sm003", title: "New video" },
            { contentId: "sm001", title: "Duplicate" },
          ],
        }),
      ),
      /UNIQUE|constraint/i,
    );

    assert.equal(await countRows(db, "video_sync_staging_chunks"), 1);
    assert.equal(await countRows(db, "video_sync_staging_videos"), 1);

    const newVideo = await db
      .prepare(
        `SELECT video_id
         FROM video_sync_staging_videos
         WHERE run_id = ? AND video_id = ?`,
      )
      .bind(RUN_ID, "sm003")
      .first();

    assert.equal(newVideo, null);
  } finally {
    await mf.dispose();
  }
});

test("keeps independent collection runs isolated", async () => {
  const { db, mf } = await createTestDatabase();

  try {
    await createStagingRun(db);
    await createStagingRun(db, {
      runId: OTHER_RUN_ID,
    });

    await stageVideoChunk(db, createChunk());

    await stageVideoChunk(
      db,
      createChunk({
        runId: OTHER_RUN_ID,
      }),
    );

    assert.equal(await countRows(db, "video_sync_staging_chunks"), 2);

    assert.equal(await countRows(db, "video_sync_staging_videos"), 4);
  } finally {
    await mf.dispose();
  }
});
