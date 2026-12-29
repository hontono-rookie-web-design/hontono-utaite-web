/**
 * BE3: Publish one fixed synthetic collection in the isolated test database.
 * BE3: 独立テスト DB に固定された合成コレクションを公開する。
 */

import { markStagedCollectionVerified } from "../../frontend/src/lib/d1/video-staging-transition.ts";
import {
  registerVersionedCollection,
  appendVersionedVideoBatch,
} from "../../frontend/src/lib/d1/video-collection-writer.ts";
import { finalizeVersionedCollection } from "../../frontend/src/lib/d1/video-collection-finalizer.ts";
import { publishVersionedCollection } from "../../frontend/src/lib/d1/video-collection-publication.ts";

export const PHASE9_EVENT_ID = "2026winter";
export const PHASE9_STATUS = "ルーキー";
export const PHASE9_COLLECTION_ID = "be3-phase9-test-v1";

export const PHASE9_SOURCE_RUN_ID = "abcdef12-1234-4123-8123-123456789abc";

export const PHASE9_NEW_RUN_ID = "a9200000-0000-4000-8000-000000000009";

const EXPECTED_FINGERPRINT = "eb7a306c9c1f1d4a286169bdf5c30f58e436c0d20cd9a2e85f0eaef29e990a30";

const EXPECTED_IDS = ["sm91000001", "sm91000002", "sm91000004", "sm91000005", "ss91000003"];

export class Phase9PublicationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Phase9PublicationError";
  }
}

/**
 * Publish only the approved synthetic snapshot.
 * 承認済みの合成スナップショットのみを公開する。
 *
 * Accept verified and committed staging source states.
 * verified と committed のステージング状態を受け付ける。
 */
export async function publishPhase9TestCollection(
  db: D1Database,
  sourceRunId = PHASE9_SOURCE_RUN_ID,
) {
  // BE3: Never overwrite an active collection.
  // BE3: 既存の公開コレクションを上書きしない。
  const existing = await db
    .prepare(
      `SELECT collection_id
       FROM video_active_collections
       WHERE event_id = ? AND status = ?`,
    )
    .bind(PHASE9_EVENT_ID, PHASE9_STATUS)
    .first();

  if (existing) {
    throw new Phase9PublicationError("Active collection already exists");
  }

  // BE3: Inspect the source staging metadata.
  // BE3: 元のステージングメタデータを確認する。
  const source = await db
    .prepare(
      `SELECT state, status, source,
              expected_video_count, expected_chunk_count,
              video_ids_sha256
       FROM video_sync_staging_runs
       WHERE run_id = ?`,
    )
    .bind(sourceRunId)
    .first<{
      state: string;
      status: string;
      source: string;
      expected_video_count: number;
      expected_chunk_count: number;
      video_ids_sha256: string;
    }>();

  // BE3: Reject any unexpected synthetic source metadata.
  // BE3: 予期しない合成データのメタデータを拒否する。
  if (
    !source ||
    !["verified", "committed"].includes(source.state) ||
    source.status !== PHASE9_STATUS ||
    source.source !== "niconico" ||
    source.expected_video_count !== 5 ||
    source.expected_chunk_count !== 1 ||
    source.video_ids_sha256 !== EXPECTED_FINGERPRINT
  ) {
    throw new Phase9PublicationError("Unapproved synthetic source");
  }

  const rows = await db
    .prepare(
      `SELECT video_id, payload_json
       FROM video_sync_staging_videos
       WHERE run_id = ?
       ORDER BY chunk_index, video_index`,
    )
    .bind(sourceRunId)
    .all<{ video_id: string; payload_json: string }>();

  if (!rows.results || rows.results.length !== 5) {
    throw new Phase9PublicationError("Synthetic video count mismatch");
  }

  const actualIds = rows.results.map((row) => row.video_id).sort();

  if (JSON.stringify(actualIds) !== JSON.stringify(EXPECTED_IDS)) {
    throw new Phase9PublicationError("Unexpected synthetic video IDs");
  }

  const videos: unknown[] = [];

  for (const row of rows.results) {
    let video: unknown;

    try {
      video = JSON.parse(row.payload_json);
    } catch {
      throw new Phase9PublicationError("Invalid synthetic video payload");
    }

    if (
      !video ||
      typeof video !== "object" ||
      !("contentId" in video) ||
      !("status" in video) ||
      video.contentId !== row.video_id ||
      video.status !== PHASE9_STATUS
    ) {
      throw new Phase9PublicationError("Synthetic payload mismatch");
    }

    videos.push(video);
  }

  // BE3: Clone the original source into a separate pending staging run.
  // BE3: 元データを別の pending ステージング実行に複製する。
  const statements = [
    db
      .prepare(
        `INSERT INTO video_sync_staging_runs
         (run_id, status, source, collected_at,
          expected_video_count, expected_chunk_count,
          video_ids_sha256)
         SELECT ?, status, source, collected_at,
                expected_video_count, expected_chunk_count,
                video_ids_sha256
         FROM video_sync_staging_runs
         WHERE run_id = ?
           AND state IN ('verified', 'committed')`,
      )
      .bind(PHASE9_NEW_RUN_ID, sourceRunId),

    db
      .prepare(
        `INSERT INTO video_sync_staging_chunks
         (run_id, chunk_index, video_count, chunk_sha256)
         SELECT ?, chunk_index, video_count, chunk_sha256
         FROM video_sync_staging_chunks
         WHERE run_id = ?`,
      )
      .bind(PHASE9_NEW_RUN_ID, sourceRunId),

    db
      .prepare(
        `INSERT INTO video_sync_staging_videos
         (run_id, chunk_index, video_index, video_id, payload_json)
         SELECT ?, chunk_index, video_index, video_id, payload_json
         FROM video_sync_staging_videos
         WHERE run_id = ?`,
      )
      .bind(PHASE9_NEW_RUN_ID, sourceRunId),
  ];

  // BE3: Copy the staging snapshot atomically.
  // BE3: ステージングスナップショットをアトミックに複製する。
  await db.batch(statements);

  // BE3: Verify the new staging run using the existing verification logic.
  // BE3: 既存の検証処理で新しいステージング実行を検証する。
  await markStagedCollectionVerified(db, PHASE9_NEW_RUN_ID);

  // BE3: Register the versioned collection.
  // BE3: バージョン付きコレクションを登録する。
  await registerVersionedCollection(db, {
    collectionId: PHASE9_COLLECTION_ID,
    eventId: PHASE9_EVENT_ID,
    status: PHASE9_STATUS,
    expectedVideoCount: videos.length,
  });

  // BE3: Append the approved synthetic videos.
  // BE3: 承認済みの合成動画を追加する。
  await appendVersionedVideoBatch(
    db,
    PHASE9_COLLECTION_ID,
    videos as Parameters<typeof appendVersionedVideoBatch>[2],
  );

  // BE3: Finalize using the verified staging snapshot.
  // BE3: 検証済みステージングスナップショットで確定する。
  await finalizeVersionedCollection(db, {
    collectionId: PHASE9_COLLECTION_ID,
    eventId: PHASE9_EVENT_ID,
    runId: PHASE9_NEW_RUN_ID,
  });

  // BE3: Publish through the atomic publication API.
  // BE3: アトミック公開 API を使用して公開する。
  await publishVersionedCollection(db, {
    collectionId: PHASE9_COLLECTION_ID,
    eventId: PHASE9_EVENT_ID,
    status: PHASE9_STATUS,
    expectedRevision: null,
  });

  return {
    collectionId: PHASE9_COLLECTION_ID,
    eventId: PHASE9_EVENT_ID,
    status: PHASE9_STATUS,
    publishedVideos: videos.length,
  };
}
