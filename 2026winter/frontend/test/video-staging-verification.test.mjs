import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { stageVideoChunk } from "../src/lib/d1/video-staging.ts";
import { verifyStagedVideoCollection } from "../src/lib/d1/video-staging-verification.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

  return Buffer.from(digest).toString("hex");
}

async function createDatabase() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('OK'); } }",
      compatibilityDate: "2026-12-25",
      d1Databases: {
        DB: "00000000-0000-4000-8000-000000000634",
      },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");

    // Apply the staging schema and explicit ordering migration.
    const migrations = [
      "../../backend/migrations/0004_create_video_sync_staging.sql",
      "../../backend/migrations/0005_add_staging_video_index.sql",
    ];

    for (const path of migrations) {
      const sql = readFileSync(new URL(path, import.meta.url), "utf8");

      const statements = sql
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .split(";")
        .map((statement) => statement.trim())
        .filter(Boolean);

      await db.batch(statements.map((statement) => db.prepare(statement)));
    }

    return { db, mf };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

async function createRun(
  db,
  { expectedCount = 3, expectedChunks = 2, ids = ["sm001", "sm002", "sm003"] } = {},
) {
  const digest = await sha256(JSON.stringify([...ids].sort()));

  await db
    .prepare(
      `INSERT INTO video_sync_staging_runs
        (
          run_id, status, source, collected_at,
          expected_video_count, expected_chunk_count,
          video_ids_sha256
        )
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      RUN_ID,
      "ルーキー",
      "niconico",
      "2026-12-26T12:00:00.000Z",
      expectedCount,
      expectedChunks,
      digest,
    )
    .run();

  return digest;
}

async function stageCompleteCollection(db) {
  await stageVideoChunk(db, {
    runId: RUN_ID,
    chunkIndex: 0,
    videos: [
      { contentId: "sm001", title: "One" },
      { contentId: "sm002", title: "Two" },
    ],
  });

  await stageVideoChunk(db, {
    runId: RUN_ID,
    chunkIndex: 1,
    videos: [{ contentId: "sm003", title: "Three" }],
  });
}

test("verifies a complete staged collection", async () => {
  const { db, mf } = await createDatabase();

  try {
    const digest = await createRun(db);
    await stageCompleteCollection(db);

    const result = await verifyStagedVideoCollection(db, RUN_ID);

    assert.equal(result.videoCount, 3);
    assert.equal(result.chunkCount, 2);
    assert.equal(result.status, "ルーキー");
    assert.equal(result.videoIdsSha256, digest);

    // Verification must not modify the staging state.
    const run = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(run.state, "pending");
  } finally {
    await mf.dispose();
  }
});

test("rejects missing chunks", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);

    await stageVideoChunk(db, {
      runId: RUN_ID,
      chunkIndex: 0,
      videos: [
        { contentId: "sm001", title: "One" },
        { contentId: "sm002", title: "Two" },
      ],
    });

    await assert.rejects(verifyStagedVideoCollection(db, RUN_ID), /chunk count mismatch/);
  } finally {
    await mf.dispose();
  }
});

test("rejects incorrect collection fingerprints", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db, {
      ids: ["sm001", "sm002", "sm999"],
    });

    await stageCompleteCollection(db);

    await assert.rejects(verifyStagedVideoCollection(db, RUN_ID), /fingerprint mismatch/);
  } finally {
    await mf.dispose();
  }
});

test("rejects modified staged video payloads", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await db
      .prepare(
        `UPDATE video_sync_staging_videos
         SET payload_json = ?
         WHERE run_id = ? AND video_id = ?`,
      )
      .bind(
        JSON.stringify({
          contentId: "sm001",
          title: "Modified",
        }),
        RUN_ID,
        "sm001",
      )
      .run();

    await assert.rejects(verifyStagedVideoCollection(db, RUN_ID), /chunk checksum mismatch/);
  } finally {
    await mf.dispose();
  }
});

test("rejects mismatched chunk video counts", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await db
      .prepare(
        `UPDATE video_sync_staging_chunks
         SET video_count = 3
         WHERE run_id = ? AND chunk_index = 0`,
      )
      .bind(RUN_ID)
      .run();

    await assert.rejects(verifyStagedVideoCollection(db, RUN_ID), /chunk video count mismatch/);
  } finally {
    await mf.dispose();
  }
});

test("rejects a non-pending collection", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await db
      .prepare(
        `UPDATE video_sync_staging_runs
         SET state = 'verified'
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .run();

    await assert.rejects(verifyStagedVideoCollection(db, RUN_ID), /state or metadata/);
  } finally {
    await mf.dispose();
  }
});

test("rejects an unknown collection", async () => {
  const { db, mf } = await createDatabase();

  try {
    await assert.rejects(verifyStagedVideoCollection(db, RUN_ID), /not found/);
  } finally {
    await mf.dispose();
  }
});

test("rejects a missing staged video position", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await db
      .prepare(
        `UPDATE video_sync_staging_videos
         SET video_index = 9
         WHERE run_id = ? AND video_id = ?`,
      )
      .bind(RUN_ID, "sm002")
      .run();

    await assert.rejects(
      verifyStagedVideoCollection(db, RUN_ID),
      /Missing or unexpected staged video index/,
    );
  } finally {
    await mf.dispose();
  }
});

test("rejects duplicate positions within a chunk", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await assert.rejects(
      db
        .prepare(
          `UPDATE video_sync_staging_videos
           SET video_index = 0
           WHERE run_id = ? AND video_id = ?`,
        )
        .bind(RUN_ID, "sm002")
        .run(),
      /UNIQUE|constraint/i,
    );
  } finally {
    await mf.dispose();
  }
});
