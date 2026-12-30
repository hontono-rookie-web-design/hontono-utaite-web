import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import { stageVideoChunk } from "../src/lib/d1/video-staging.ts";
import { verifyStagedVideoCollection } from "../src/lib/d1/video-staging-verification.ts";
import { markStagedCollectionVerified } from "../src/lib/d1/video-staging-transition.ts";
import {
  uploadStagingChunk,
  StagingChunkConflictError,
} from "../src/lib/d1/video-staging-retry.ts";
import {
  loadVerifiedStagingSnapshot,
  StagingSnapshotError,
} from "../src/lib/d1/video-staging-snapshot.ts";

const RUN_ID = "80d2bdc0-57d5-473a-a136-1b7f0b0ca197";

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

  return Buffer.from(digest).toString("hex");
}

/**
 * Split our migration files into executable statements.
 * マイグレーションファイルを実行可能な文に分割する。
 *
 * CREATE TRIGGER ... BEGIN ... END contains internal semicolons, so it must be treated as one statement.
 * CREATE TRIGGER ... BEGIN ... END は内部にセミコロンを含むため、一つの文として扱うこと。
 *
 * This helper is specific to the project's current migration format, not a general SQL parser.
 * このヘルパーはプロジェクトの現行マイグレーション形式専用であり、汎用 SQL パーサーではない。
 */
function splitMigration(sql) {
  const statements = [];
  let current = [];
  let inTrigger = false;

  for (const line of sql.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("--")) {
      continue;
    }

    if (/^CREATE\s+TRIGGER\b/i.test(trimmed)) {
      inTrigger = true;
    }

    current.push(line);

    const endsTrigger = inTrigger && /^END\s*;\s*$/i.test(trimmed);

    const endsStatement = !inTrigger && trimmed.endsWith(";");

    if (endsTrigger || endsStatement) {
      statements.push(current.join("\n").trim());
      current = [];
      inTrigger = false;
    }
  }

  if (current.length > 0) {
    throw new Error("Incomplete SQL migration statement");
  }

  return statements;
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
    // ステージングスキーマと順序を明示するマイグレーションを適用する。
    const migrations = [
      "../../backend/migrations/0004_create_video_sync_staging.sql",
      "../../backend/migrations/0005_add_staging_video_index.sql",
      "../../backend/migrations/0006_add_staging_revision.sql",
    ];

    for (const path of migrations) {
      const sql = readFileSync(new URL(path, import.meta.url), "utf8");

      const statements = splitMigration(sql);

      for (const statement of statements) {
        await db.prepare(statement).run();
      }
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
    // 検証によってステージング状態が変わらないこと。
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

test("returns the verified staging revision", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    const result = await verifyStagedVideoCollection(db, RUN_ID);

    // Two chunk inserts and three video inserts.
    // チャンクを 2 件、動画を 3 件挿入する。
    assert.equal(result.stagingRevision, 5);

    const row = await db
      .prepare(
        `SELECT staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(result.stagingRevision, row.staging_revision);
  } finally {
    await mf.dispose();
  }
});

test("returns a new revision after a valid staging mutation", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    const before = await verifyStagedVideoCollection(db, RUN_ID);

    // A harmless metadata update still counts as a staging mutation and must increase the revision.
    // 無害なメタデータ更新もステージングの変更に含まれ、リビジョンが増えること。
    await db
      .prepare(
        `UPDATE video_sync_staging_chunks
         SET video_count = video_count
         WHERE run_id = ? AND chunk_index = 0`,
      )
      .bind(RUN_ID)
      .run();

    const after = await verifyStagedVideoCollection(db, RUN_ID);

    assert.equal(after.stagingRevision, before.stagingRevision + 1);
  } finally {
    await mf.dispose();
  }
});

test("marks a valid staged collection as verified", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    const result = await markStagedCollectionVerified(db, RUN_ID);

    assert.equal(result.state, "verified");
    assert.equal(result.videoCount, 3);
    assert.equal(result.chunkCount, 2);
    assert.equal(result.stagingRevision, 5);

    const row = await db
      .prepare(
        `SELECT state, staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(row.state, "verified");
    assert.equal(row.staging_revision, 5);
  } finally {
    await mf.dispose();
  }
});

test("does not verify incomplete collections", async () => {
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

    await assert.rejects(markStagedCollectionVerified(db, RUN_ID), /chunk count mismatch/);

    const row = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(row.state, "pending");
  } finally {
    await mf.dispose();
  }
});

test("rejects repeated verification transitions", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await markStagedCollectionVerified(db, RUN_ID);

    await assert.rejects(markStagedCollectionVerified(db, RUN_ID), /state or metadata/);

    const row = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(row.state, "verified");
  } finally {
    await mf.dispose();
  }
});

test("rejects a mutation between verification and transition", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    // Simulate a concurrent write happening immediately before the guarded UPDATE executes.
    // ガード付き UPDATE の実行直前に別の書き込みが発生する状況を再現する。
    const concurrentDatabase = {
      prepare(sql) {
        const statement = db.prepare(sql);

        if (!/UPDATE video_sync_staging_runs\s+SET state = 'verified'/i.test(sql)) {
          return statement;
        }

        return {
          bind(...params) {
            const bound = statement.bind(...params);

            return {
              async first() {
                await db
                  .prepare(
                    `UPDATE video_sync_staging_chunks
                     SET video_count = video_count
                     WHERE run_id = ?
                       AND chunk_index = 0`,
                  )
                  .bind(RUN_ID)
                  .run();

                return bound.first();
              },
            };
          },
        };
      },

      batch(statements) {
        return db.batch(statements);
      },
    };

    await assert.rejects(
      markStagedCollectionVerified(concurrentDatabase, RUN_ID),
      /changed after verification/,
    );

    const row = await db
      .prepare(
        `SELECT state, staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(row.state, "pending");
    assert.equal(row.staging_revision, 6);
  } finally {
    await mf.dispose();
  }
});

test("inserts a staging chunk through the retry executor", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);

    const result = await uploadStagingChunk(db, {
      runId: RUN_ID,
      chunkIndex: 0,
      videos: [
        { contentId: "sm001", title: "One" },
        { contentId: "sm002", title: "Two" },
      ],
    });

    assert.equal(result.outcome, "inserted");
    assert.equal(result.videoCount, 2);

    const row = await db
      .prepare(
        `SELECT staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    // One chunk insert and two video inserts.
    // チャンクを 1 件、動画を 2 件挿入する。
    assert.equal(row.staging_revision, 3);
  } finally {
    await mf.dispose();
  }
});

test("recognizes an identical retry without changing the revision", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);

    const chunk = {
      runId: RUN_ID,
      chunkIndex: 0,
      videos: [
        { contentId: "sm001", title: "One" },
        { contentId: "sm002", title: "Two" },
      ],
    };

    const first = await uploadStagingChunk(db, chunk);
    const second = await uploadStagingChunk(db, chunk);

    assert.equal(first.outcome, "inserted");
    assert.equal(second.outcome, "already_received");

    const row = await db
      .prepare(
        `SELECT staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(row.staging_revision, 3);

    const count = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_sync_staging_videos
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(count.count, 2);
  } finally {
    await mf.dispose();
  }
});

test("rejects conflicting retries without changing stored data", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);

    await uploadStagingChunk(db, {
      runId: RUN_ID,
      chunkIndex: 0,
      videos: [{ contentId: "sm001", title: "Original" }],
    });

    await assert.rejects(
      uploadStagingChunk(db, {
        runId: RUN_ID,
        chunkIndex: 0,
        videos: [{ contentId: "sm001", title: "Changed" }],
      }),
      StagingChunkConflictError,
    );

    const row = await db
      .prepare(
        `SELECT payload_json
         FROM video_sync_staging_videos
         WHERE run_id = ? AND video_id = ?`,
      )
      .bind(RUN_ID, "sm001")
      .first();

    assert.equal(JSON.parse(row.payload_json).title, "Original");

    const revision = await db
      .prepare(
        `SELECT staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(revision.staging_revision, 2);
  } finally {
    await mf.dispose();
  }
});

test("rolls back a failed retry with a duplicate video across chunks", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);

    await uploadStagingChunk(db, {
      runId: RUN_ID,
      chunkIndex: 0,
      videos: [{ contentId: "sm001", title: "Original" }],
    });

    await assert.rejects(
      uploadStagingChunk(db, {
        runId: RUN_ID,
        chunkIndex: 1,
        videos: [
          { contentId: "sm003", title: "New" },
          { contentId: "sm001", title: "Duplicate" },
        ],
      }),
      /UNIQUE|constraint/i,
    );

    const chunk = await db
      .prepare(
        `SELECT chunk_index
         FROM video_sync_staging_chunks
         WHERE run_id = ? AND chunk_index = 1`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(chunk, null);

    const newVideo = await db
      .prepare(
        `SELECT video_id
         FROM video_sync_staging_videos
         WHERE run_id = ? AND video_id = ?`,
      )
      .bind(RUN_ID, "sm003")
      .first();

    assert.equal(newVideo, null);

    const revision = await db
      .prepare(
        `SELECT staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(revision.staging_revision, 2);
  } finally {
    await mf.dispose();
  }
});

test("rejects uploads after the collection is verified", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await markStagedCollectionVerified(db, RUN_ID);

    await assert.rejects(
      uploadStagingChunk(db, {
        runId: RUN_ID,
        chunkIndex: 0,
        videos: [
          { contentId: "sm001", title: "One" },
          { contentId: "sm002", title: "Two" },
        ],
      }),
      /not pending/i,
    );

    const row = await db
      .prepare(
        `SELECT state, staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(row.state, "verified");
    assert.equal(row.staging_revision, 5);
  } finally {
    await mf.dispose();
  }
});

test("rejects retries for unknown collection runs", async () => {
  const { db, mf } = await createDatabase();

  try {
    await assert.rejects(
      uploadStagingChunk(db, {
        runId: RUN_ID,
        chunkIndex: 0,
        videos: [{ contentId: "sm001", title: "One" }],
      }),
      /Staging collection not found/,
    );

    const count = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_sync_staging_chunks`,
      )
      .first();

    assert.equal(count.count, 0);
  } finally {
    await mf.dispose();
  }
});

test("loads a verified staging snapshot from real D1", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await markStagedCollectionVerified(db, RUN_ID);

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.equal(snapshot.verification.runId, RUN_ID);
    assert.equal(snapshot.verification.status, "ルーキー");
    assert.equal(snapshot.verification.videoCount, 3);
    assert.equal(snapshot.verification.chunkCount, 2);
    assert.equal(snapshot.verification.stagingRevision, 5);

    assert.equal(snapshot.videos.length, 3);

    const ids = snapshot.videos.map((video) => video.contentId);

    assert.equal(new Set(ids).size, 3);

    const stagingRun = await db
      .prepare(
        `SELECT state, staging_revision
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(stagingRun.state, "verified");
    assert.equal(stagingRun.staging_revision, 5);
  } finally {
    await mf.dispose();
  }
});

test("does not load an unverified staging collection", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await assert.rejects(loadVerifiedStagingSnapshot(db, RUN_ID), StagingSnapshotError);

    const stagingRun = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(RUN_ID)
      .first();

    assert.equal(stagingRun.state, "pending");
  } finally {
    await mf.dispose();
  }
});

test("rejects staging payload modifications after verification", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await markStagedCollectionVerified(db, RUN_ID);

    const before = await loadVerifiedStagingSnapshot(db, RUN_ID);

    await assert.rejects(
      db
        .prepare(
          `UPDATE video_sync_staging_videos
           SET payload_json = ?
           WHERE run_id = ? AND video_id = ?`,
        )
        .bind(
          JSON.stringify({
            contentId: "sm001",
            title: "Unauthorized modification",
          }),
          RUN_ID,
          "sm001",
        )
        .run(),
    );

    const after = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.deepEqual(after, before);
  } finally {
    await mf.dispose();
  }
});

test("rejects staging record deletion after verification", async () => {
  const { db, mf } = await createDatabase();

  try {
    await createRun(db);
    await stageCompleteCollection(db);

    await markStagedCollectionVerified(db, RUN_ID);

    await assert.rejects(
      db
        .prepare(
          `DELETE FROM video_sync_staging_videos
           WHERE run_id = ?`,
        )
        .bind(RUN_ID)
        .run(),
    );

    const snapshot = await loadVerifiedStagingSnapshot(db, RUN_ID);

    assert.equal(snapshot.verification.videoCount, 3);
    assert.equal(snapshot.videos.length, 3);
  } finally {
    await mf.dispose();
  }
});
