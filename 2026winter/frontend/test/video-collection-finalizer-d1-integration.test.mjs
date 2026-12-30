/**
 * BE3: Local D1 integration tests for guarded collection finalization.
 * BE3: ガード付きコレクション確定処理のローカル D1 統合テスト。
 *
 * No remote D1 access.
 * リモート D1 へのアクセスは行わない。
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

import { finalizeVersionedCollection } from "../src/lib/d1/video-collection-finalizer.ts";

const DATABASE_ID = "00000000-0000-4000-8000-000000000001";
const EVENT_ID = "2026winter";
const STATUS = "ルーキー";
const RUN_ID = "abcdef12-1234-4123-8123-123456789abc";
const COLLECTION_ID = "finalizer-test-collection";

const MIGRATIONS = new URL("../../backend/migrations/", import.meta.url);

const MIGRATION_NAMES = [
  "0001_create_videos.sql",
  "0002_create_sync_state.sql",
  "0003_create_video_sync_runs.sql",
  "0004_create_video_sync_staging.sql",
  "0005_add_staging_video_index.sql",
  "0006_add_staging_revision.sql",
  "0007_add_sync_run_fingerprint.sql",
  "0008_safe_staging_run_cleanup.sql",
  "0009_create_versioned_video_collections.sql",
];

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Preserve CREATE TRIGGER bodies when loading migrations.
 * マイグレーション読込時に CREATE TRIGGER の本体を維持する。
 */
function splitMigrationStatements(sql) {
  const statements = [];
  const current = [];
  let inTrigger = false;

  for (const line of sql.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("--")) {
      continue;
    }

    if (/^CREATE\s+(?:TEMP\s+)?TRIGGER\b/i.test(trimmed)) {
      inTrigger = true;
    }

    current.push(line);

    const complete = inTrigger ? /^END\s*;\s*$/i.test(trimmed) : trimmed.endsWith(";");

    if (complete) {
      statements.push(current.join("\n"));
      current.length = 0;
      inTrigger = false;
    }
  }

  if (current.length !== 0) {
    throw new Error("Incomplete migration statement");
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

    for (const filename of MIGRATION_NAMES) {
      const sql = readFileSync(new URL(filename, MIGRATIONS), "utf8");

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
    contentId: `sm${93000000 + index}`,
    title: `Finalizer Video ${index}`,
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

async function createStaging(db, videos) {
  const fingerprint = sha256(JSON.stringify(videos.map((video) => video.contentId).sort()));

  const chunkHash = sha256(JSON.stringify(videos));

  await db
    .prepare(
      `INSERT INTO video_sync_staging_runs
       (run_id, status, source, collected_at,
        expected_video_count, expected_chunk_count, video_ids_sha256)
       VALUES (?, ?, 'niconico', ?, ?, 1, ?)`,
    )
    .bind(RUN_ID, STATUS, "2026-12-01T12:00:00Z", videos.length, fingerprint)
    .run();

  await db
    .prepare(
      `INSERT INTO video_sync_staging_chunks
       (run_id, chunk_index, video_count, chunk_sha256)
       VALUES (?, 0, ?, ?)`,
    )
    .bind(RUN_ID, videos.length, chunkHash)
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

  await db
    .prepare(
      `UPDATE video_sync_staging_runs
       SET state = 'verified'
       WHERE run_id = ? AND state = 'pending'`,
    )
    .bind(RUN_ID)
    .run();
}

async function prepareCollection(db, videos) {
  await registerVersionedCollection(db, {
    collectionId: COLLECTION_ID,
    eventId: EVENT_ID,
    status: STATUS,
    expectedVideoCount: videos.length,
  });

  await appendVersionedVideoBatch(db, COLLECTION_ID, videos);
}

function request() {
  return {
    collectionId: COLLECTION_ID,
    eventId: EVENT_ID,
    runId: RUN_ID,
  };
}

async function getState(db) {
  const row = await db
    .prepare(
      `SELECT state
       FROM video_collection_versions
       WHERE collection_id = ?`,
    )
    .bind(COLLECTION_ID)
    .first();

  return row.state;
}

test("finalizes a collection matching verified staging", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    await createStaging(db, videos);
    await prepareCollection(db, videos);

    const result = await finalizeVersionedCollection(db, request());

    assert.equal(result.state, "ready");
    assert.equal(result.collectionId, COLLECTION_ID);
    assert.equal(result.runId, RUN_ID);
    assert.equal(result.videoCount, 2);

    assert.equal(await getState(db), "ready");

    // BE3: Finalization must persist the authoritative staging identity.
    // BE3: 確定処理で正本ステージングの識別情報を保存する。
    const provenance = await db
    .prepare(
        `SELECT
        staging_run_id,
        staging_revision,
        staging_video_ids_sha256
        FROM video_collection_versions
        WHERE collection_id = ?`,
    )
    .bind(COLLECTION_ID)
    .first();

    assert.equal(provenance.staging_run_id, RUN_ID);
    assert.equal(provenance.staging_revision, result.stagingRevision);
    assert.equal(
    provenance.staging_video_ids_sha256,
    result.videoIdsSha256,
    );

    // BE3: Published provenance must remain immutable.
    // BE3: 確定済みの出所情報は変更できない。
    await assert.rejects(
    db
        .prepare(
        `UPDATE video_collection_versions
        SET staging_run_id = NULL
        WHERE collection_id = ?`,
        )
        .bind(COLLECTION_ID)
        .run(),
    );


    // BE3: Finalization does not publish the collection.
    // BE3: 確定処理だけではコレクションを公開しない。
    const active = await db
      .prepare("SELECT COUNT(*) AS count FROM video_active_collections")
      .first();

    assert.equal(active.count, 0);
  } finally {
    await mf.dispose();
  }
});

test("rejects incomplete prepared collections", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    await createStaging(db, videos);

    await registerVersionedCollection(db, {
      collectionId: COLLECTION_ID,
      eventId: EVENT_ID,
      status: STATUS,
      expectedVideoCount: 2,
    });

    await appendVersionedVideoBatch(db, COLLECTION_ID, [videos[0]]);

    await assert.rejects(finalizeVersionedCollection(db, request()));

    assert.equal(await getState(db), "preparing");
  } finally {
    await mf.dispose();
  }
});

test("rejects mismatched metadata without finalizing", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    await createStaging(db, videos);

    await prepareCollection(db, [videos[0], { ...videos[1], title: "Incorrect metadata" }]);

    await assert.rejects(finalizeVersionedCollection(db, request()));

    assert.equal(await getState(db), "preparing");
  } finally {
    await mf.dispose();
  }
});

test("rejects changes between preflight verification and final SQL", async () => {
  const { mf, db } = await createDatabase();

  try {
    const videos = [createVideo(1), createVideo(2)];

    await createStaging(db, videos);
    await prepareCollection(db, videos);

    let changed = false;

    // BE3: Simulate an unexpected write after preflight verification.
    // BE3: 事前検証後に予期しない書き込みが発生した状況を再現する。
    const interceptedDb = {
      batch: (statements) => db.batch(statements),
      prepare(sql) {
        const statement = db.prepare(sql);

        if (sql.includes("UPDATE video_collection_versions AS c") && !changed) {
          return {
            bind(...params) {
              const prepared = statement.bind(...params);

              return {
                async first() {
                  changed = true;

                  await db
                    .prepare(
                      `UPDATE video_collection_items
                       SET title = 'Changed after verification'
                       WHERE collection_id = ?
                         AND video_id = ?`,
                    )
                    .bind(COLLECTION_ID, videos[0].contentId)
                    .run();

                  return prepared.first();
                },
              };
            },
          };
        }

        return statement;
      },
    };

    await assert.rejects(finalizeVersionedCollection(interceptedDb, request()));

    assert.equal(changed, true);
    assert.equal(await getState(db), "preparing");
  } finally {
    await mf.dispose();
  }
});
