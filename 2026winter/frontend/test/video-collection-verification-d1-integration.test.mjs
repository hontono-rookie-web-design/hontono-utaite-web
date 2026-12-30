/**
 * BE3: Verify prepared collections against authoritative D1 staging.
 * BE3: 準備済みコレクションを D1 の正本ステージングと照合する。
 *
 * Applies the actual BE3 migrations to isolated local Miniflare D1.
 * 実際の BE3 マイグレーションを独立したローカル Miniflare D1 に適用する。
 *
 * No remote database access.
 * リモート DB へのアクセスは行わない。
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";

import {
  appendVersionedVideoBatch,
  registerVersionedCollection,
} from "../src/lib/d1/video-collection-writer.ts";

import {
  CollectionVerificationError,
  verifyPreparedCollection,
} from "../src/lib/d1/video-collection-verification.ts";

const DATABASE_ID = "00000000-0000-4000-8000-000000000001";
const EVENT_ID = "2026winter";
const STATUS = "ルーキー";

const RUN_ID = "abcdef12-1234-4123-8123-123456789abc";
const COLLECTION_ID = "verified-test-collection";

const MIGRATION_DIRECTORY = new URL("../../backend/migrations/", import.meta.url);

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Split complete SQL statements without splitting trigger bodies.
 * トリガー本体を分割せずに完全な SQL 文へ分割する。
 *
 * Intended for the current BE3 migration syntax.
 * 現在の BE3 マイグレーション構文を対象とする。
 */
function splitMigrationStatements(sql) {
  const statements = [];
  const current = [];
  let insideTrigger = false;

  for (const line of sql.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("--")) {
      continue;
    }

    if (/^CREATE\s+(?:TEMP\s+)?TRIGGER\b/i.test(trimmed)) {
      insideTrigger = true;
    }

    current.push(line);

    const complete = insideTrigger ? /^END\s*;\s*$/i.test(trimmed) : trimmed.endsWith(";");

    if (complete) {
      statements.push(current.join("\n"));
      current.length = 0;
      insideTrigger = false;
    }
  }

  if (current.length !== 0) {
    throw new Error("Incomplete BE3 migration statement");
  }

  return statements;
}

async function createDatabase() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch() { return new Response('OK'); } }",
      compatibilityDate: "2026-12-06",
      d1Databases: {
        DB: DATABASE_ID,
      },
    }),
  );

  try {
    const db = await mf.getD1Database("DB");

    // BE3: Apply all real migrations in their original order.
    // BE3: 実際のマイグレーションを元の順序で適用する。
    for (let index = 1; index <= 9; index++) {
      const names = {
        1: "create_videos",
        2: "create_sync_state",
        3: "create_video_sync_runs",
        4: "create_video_sync_staging",
        5: "add_staging_video_index",
        6: "add_staging_revision",
        7: "add_sync_run_fingerprint",
        8: "safe_staging_run_cleanup",
        9: "create_versioned_video_collections",
      };

      const filename = `${String(index).padStart(4, "0")}_${names[index]}.sql`;

      const sql = readFileSync(new URL(filename, MIGRATION_DIRECTORY), "utf8");

      for (const statement of splitMigrationStatements(sql)) {
        await db.prepare(statement).run();
      }
    }

    return { mf, db };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

function createVideo(index) {
  return {
    contentId: `sm${92000000 + index}`,
    title: `Verified Video ${index}`,
    userId: 12345,
    userName: "Test Singer",
    startTime: "2026-12-01T12:00:00Z",
    description: `Description ${index}`,
    lengthSeconds: 180,
    viewCounter: 1000,
    likeCounter: 10,
    commentCounter: 5,
    mylistCounter: 3,
    thumbnailUrl: "https://example.com/thumbnail.jpg",
    status: STATUS,
    excluded: false,
  };
}

/**
 * Create a real verified staging collection.
 * 実際の検証済みステージングコレクションを作成する。
 */
async function createVerifiedStaging(db, videos) {
  const videoIdsSha256 = sha256(JSON.stringify(videos.map((video) => video.contentId).sort()));

  const chunkSha256 = sha256(JSON.stringify(videos));

  await db
    .prepare(
      `INSERT INTO video_sync_staging_runs
        (
          run_id,
          status,
          source,
          collected_at,
          expected_video_count,
          expected_chunk_count,
          video_ids_sha256
        )
       VALUES (?, ?, 'niconico', ?, ?, 1, ?)`,
    )
    .bind(RUN_ID, STATUS, "2026-12-01T12:00:00Z", videos.length, videoIdsSha256)
    .run();

  await db
    .prepare(
      `INSERT INTO video_sync_staging_chunks
        (run_id, chunk_index, video_count, chunk_sha256)
       VALUES (?, 0, ?, ?)`,
    )
    .bind(RUN_ID, videos.length, chunkSha256)
    .run();

  for (const [index, video] of videos.entries()) {
    await db
      .prepare(
        `INSERT INTO video_sync_staging_videos
          (run_id, chunk_index, video_index, video_id, payload_json)
         VALUES (?, 0, ?, ?, ?)`,
      )
      .bind(RUN_ID, index, video.contentId, JSON.stringify(video))
      .run();
  }

  // BE3: Freeze staging after its records have been inserted.
  // BE3: 全レコード登録後にステージングを検証済みにする。
  await db
    .prepare(
      `UPDATE video_sync_staging_runs
       SET state = 'verified'
       WHERE run_id = ?
         AND state = 'pending'`,
    )
    .bind(RUN_ID)
    .run();
}

async function createPreparedCollection(db, videos, eventId = EVENT_ID) {
  await registerVersionedCollection(db, {
    collectionId: COLLECTION_ID,
    eventId,
    status: STATUS,
    expectedVideoCount: videos.length,
  });

  if (videos.length > 0) {
    await appendVersionedVideoBatch(db, COLLECTION_ID, videos);
  }
}

function request(eventId = EVENT_ID) {
  return {
    collectionId: COLLECTION_ID,
    eventId,
    runId: RUN_ID,
  };
}

test("accepts a collection matching verified staging", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    await createVerifiedStaging(db, videos);
    await createPreparedCollection(db, videos);

    const result = await verifyPreparedCollection(db, request());

    assert.equal(result.collectionId, COLLECTION_ID);
    assert.equal(result.eventId, EVENT_ID);
    assert.equal(result.runId, RUN_ID);
    assert.equal(result.status, STATUS);
    assert.equal(result.videoCount, 2);

    assert.match(result.videoIdsSha256, /^[0-9a-f]{64}$/);

    assert.ok(Number.isSafeInteger(result.stagingRevision));

    // BE3: Verification alone does not publish.
    // BE3: 照合だけでは公開されない。
    const active = await db
      .prepare("SELECT COUNT(*) AS count FROM video_active_collections")
      .first();

    assert.equal(active.count, 0);
  } finally {
    await mf.dispose();
  }
});

test("rejects missing prepared video records", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    await createVerifiedStaging(db, videos);

    await registerVersionedCollection(db, {
      collectionId: COLLECTION_ID,
      eventId: EVENT_ID,
      status: STATUS,
      expectedVideoCount: 2,
    });

    await appendVersionedVideoBatch(db, COLLECTION_ID, [videos[0]]);

    await assert.rejects(verifyPreparedCollection(db, request()), CollectionVerificationError);
  } finally {
    await mf.dispose();
  }
});

test("rejects altered video metadata", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    await createVerifiedStaging(db, videos);

    await createPreparedCollection(db, [
      videos[0],
      {
        ...videos[1],
        title: "Altered title",
      },
    ]);

    await assert.rejects(
      verifyPreparedCollection(db, request()),
      /does not match verified staging/,
    );
  } finally {
    await mf.dispose();
  }
});

test("rejects a collection registered for another event", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1)];

    await createVerifiedStaging(db, videos);

    await createPreparedCollection(db, videos, "2026summer");

    await assert.rejects(verifyPreparedCollection(db, request()), CollectionVerificationError);
  } finally {
    await mf.dispose();
  }
});
