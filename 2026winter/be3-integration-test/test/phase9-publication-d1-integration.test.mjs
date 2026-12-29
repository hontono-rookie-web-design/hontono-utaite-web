/**
 * BE3: Integration tests for Phase 9 synthetic publication.
 * BE3: Phase 9 の合成データ公開処理の統合テスト。
 *
 * All operations use isolated local Miniflare D1.
 * すべての操作は独立したローカル Miniflare D1 で行う。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  createDatabase,
  createTestVideo,
  seedVerifiedStaging,
} from "../../frontend/test/helpers/video-collection-d1-fixture.mjs";

import { fetchActiveVideosD1 } from "../../frontend/src/lib/d1/video-active-reader.ts";

import {
  PHASE9_EVENT_ID,
  PHASE9_STATUS,
  PHASE9_COLLECTION_ID,
  PHASE9_NEW_RUN_ID,
  Phase9PublicationError,
  publishPhase9TestCollection,
} from "../src/phase9-publication.ts";

// BE3: Use the exact five synthetic video identities.
// BE3: 固定された5件の合成動画 ID を使用する。
function createApprovedVideos() {
  return [
    createTestVideo(1),
    createTestVideo(2),
    createTestVideo(4),
    createTestVideo(5),
    {
      ...createTestVideo(3),
      contentId: "ss91000003",
    },
  ];
}

/**
 * Prepare a verified synthetic staging source.
 * 検証済みの合成ステージングデータを準備する。
 *
 * Phase 9 does not need the legacy final synchronization executor.
 * Phase 9 では従来の最終同期実行処理は必要ない。
 */
async function prepareSource(db) {
  const videos = createApprovedVideos();

  const runId = await seedVerifiedStaging(db, videos, PHASE9_STATUS);

  const source = await db
    .prepare(
      `SELECT state, expected_video_count
       FROM video_sync_staging_runs
       WHERE run_id = ?`,
    )
    .bind(runId)
    .first();

  assert.equal(source.state, "verified");
  assert.equal(source.expected_video_count, 5);

  return { videos, runId };
}

test("publishes five verified synthetic videos end to end", async () => {
  const { mf, db } = await createDatabase();

  try {
    const { videos, runId } = await prepareSource(db);

    const before = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_active_collections`,
      )
      .first();

    assert.equal(before.count, 0);

    const result = await publishPhase9TestCollection(db, runId);

    assert.deepEqual(result, {
      collectionId: PHASE9_COLLECTION_ID,
      eventId: PHASE9_EVENT_ID,
      status: PHASE9_STATUS,
      publishedVideos: 5,
    });

    // BE3: Verify the active published collection.
    // BE3: 公開中のコレクションを検証する。
    const active = await db
      .prepare(
        `SELECT a.collection_id, a.revision, v.state,
                v.expected_video_count, v.staging_run_id
         FROM video_active_collections AS a
         JOIN video_collection_versions AS v
           ON v.collection_id = a.collection_id
         WHERE a.event_id = ?
           AND a.status = ?`,
      )
      .bind(PHASE9_EVENT_ID, PHASE9_STATUS)
      .first();

    assert.equal(active.collection_id, PHASE9_COLLECTION_ID);
    assert.equal(active.revision, 1);
    assert.equal(active.state, "ready");
    assert.equal(active.expected_video_count, 5);
    assert.equal(active.staging_run_id, PHASE9_NEW_RUN_ID);

    // BE3: Read using the frontend's real versioned D1 reader.
    // BE3: フロントエンドのバージョン付き D1 リーダーで取得する。
    const displayed = await fetchActiveVideosD1(db, PHASE9_EVENT_ID, PHASE9_STATUS);

    assert.deepEqual(
      displayed.map((video) => video.videoId),
      videos.map((video) => video.contentId).sort(),
    );

    // BE3: The original staging run must remain unchanged.
    // BE3: 元のステージング実行が変更されていないことを確認する。
    const original = await db
      .prepare(
        `SELECT state
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(runId)
      .first();

    assert.equal(original.state, "verified");

    // BE3: The cloned staging run must also be verified.
    // BE3: 複製したステージング実行も検証済みであることを確認する。
    const cloned = await db
      .prepare(
        `SELECT state, expected_video_count
         FROM video_sync_staging_runs
         WHERE run_id = ?`,
      )
      .bind(PHASE9_NEW_RUN_ID)
      .first();

    assert.equal(cloned.state, "verified");
    assert.equal(cloned.expected_video_count, 5);
  } finally {
    await mf.dispose();
  }
});

test("rejects repeated publication without changing revision", async () => {
  const { mf, db } = await createDatabase();

  try {
    const { runId } = await prepareSource(db);

    await publishPhase9TestCollection(db, runId);

    await assert.rejects(publishPhase9TestCollection(db, runId), Phase9PublicationError);

    const active = await db
      .prepare(
        `SELECT collection_id, revision
         FROM video_active_collections
         WHERE event_id = ?
           AND status = ?`,
      )
      .bind(PHASE9_EVENT_ID, PHASE9_STATUS)
      .first();

    assert.equal(active.collection_id, PHASE9_COLLECTION_ID);
    assert.equal(active.revision, 1);
  } finally {
    await mf.dispose();
  }
});

test("rejects an incomplete synthetic source", async () => {
  const { mf, db } = await createDatabase();

  try {
    // BE3: One video is insufficient for the approved five-video fixture.
    // BE3: 承認済みの5件のフィクスチャに対して1件では不足する。
    const runId = await seedVerifiedStaging(db, [createTestVideo(1)], PHASE9_STATUS);

    await assert.rejects(publishPhase9TestCollection(db, runId), /Unapproved synthetic source/);

    const count = await db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM video_active_collections`,
      )
      .first();

    assert.equal(count.count, 0);
  } finally {
    await mf.dispose();
  }
});

test("rejects missing synthetic source data", async () => {
  const { mf, db } = await createDatabase();

  try {
    await assert.rejects(
      publishPhase9TestCollection(db, "00000000-0000-4000-8000-000000000000"),
      /Unapproved synthetic source/,
    );
  } finally {
    await mf.dispose();
  }
});
