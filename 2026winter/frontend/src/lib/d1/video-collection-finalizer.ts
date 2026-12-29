/**
 * BE3: Finalize a versioned collection against verified staging.
 * BE3: 検証済みステージングに基づきバージョン付きコレクションを確定する。
 *
 * Internal use only. No public HTTP endpoint.
 * 内部専用。公開 HTTP エンドポイントは設けない。
 *
 * Verification is repeated in the final SQL update to reject
 * unexpected source or collection changes.
 * 最終 SQL 更新でも検証を行い、元データやコレクションの
 * 予期しない変更を拒否する。
 */

import {
  verifyPreparedCollection,
  type CollectionVerificationDatabase,
  type CollectionVerificationRequest,
} from "./video-collection-verification.ts";

interface FinalizerStatement {
  bind(...values: (string | number)[]): FinalizerStatement;
  first(): Promise<Record<string, unknown> | null>;
}

export interface CollectionFinalizerDatabase extends CollectionVerificationDatabase {
  prepare(sql: string): FinalizerStatement & ReturnType<CollectionVerificationDatabase["prepare"]>;
}

export interface CollectionFinalizationResult {
  collectionId: string;
  eventId: string;
  runId: string;
  status: string;
  videoCount: number;
  videoIdsSha256: string;
  stagingRevision: number;
  state: "ready";
}

export class CollectionFinalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectionFinalizationError";
  }
}

/**
 * Finalize a complete collection using verified staging.
 * 検証済みステージングを使用して完全なコレクションを確定する。
 *
 * A single guarded SQL UPDATE performs the ready transition.
 * 一つの条件付き SQL UPDATE で ready への遷移を実行する。
 *
 * The comparison includes metadata, exclusion and deletion flags.
 * 比較にはメタデータ、除外フラグ、削除フラグも含む。
 *
 * Voting group and rank fields are managed separately.
 * 投票のグループおよび順位は別途管理する。
 */
export async function finalizeVersionedCollection(
  database: CollectionFinalizerDatabase,
  request: CollectionVerificationRequest,
): Promise<CollectionFinalizationResult> {
  // BE3: Perform the existing complete staging verification first.
  // BE3: 既存のステージング全体の検証を最初に実施する。
  const verified = await verifyPreparedCollection(database, request);

  // BE3: The SQL statement rechecks the authoritative stored data.
  // BE3: SQL 文でも正本となる保存済みデータを再確認する。
  const result = await database
    .prepare(
      `
      UPDATE video_collection_versions AS c
      SET state = 'ready',
        staging_run_id = ?,
        staging_revision = ?,
        staging_video_ids_sha256 = ?
      WHERE c.collection_id = ?
        AND c.event_id = ?
        AND c.status = ?
        AND c.expected_video_count = ?
        AND c.state = 'preparing'

        AND EXISTS (
          SELECT 1
          FROM video_sync_staging_runs AS r
          WHERE r.run_id = ?
            AND r.source = 'niconico'
            AND r.state = 'verified'
            AND r.status = c.status
            AND r.staging_revision = ?
            AND r.video_ids_sha256 = ?
            AND r.expected_video_count = c.expected_video_count
        )

        AND (
          SELECT COUNT(*)
          FROM video_collection_items AS i
          WHERE i.collection_id = c.collection_id
        ) = c.expected_video_count

        AND (
          SELECT COUNT(*)
          FROM video_sync_staging_videos AS s
          WHERE s.run_id = ?
        ) = c.expected_video_count

        AND NOT EXISTS (
          SELECT 1
          FROM video_sync_staging_videos AS s
          LEFT JOIN video_collection_items AS i
            ON i.collection_id = c.collection_id
           AND i.video_id = s.video_id
          WHERE s.run_id = ?
            AND (
              i.video_id IS NULL
              OR i.video_id IS NOT json_extract(
                s.payload_json, '$.contentId'
              )
              OR i.title IS NOT json_extract(
                s.payload_json, '$.title'
              )
              OR i.user_id IS NOT CAST(
                json_extract(s.payload_json, '$.userId') AS TEXT
              )
              OR i.user_name IS NOT json_extract(
                s.payload_json, '$.userName'
              )
              OR i.posted_at IS NOT json_extract(
                s.payload_json, '$.startTime'
              )
              OR i.description IS NOT COALESCE(
                json_extract(s.payload_json, '$.description'), ''
              )
              OR i.duration_time IS NOT json_extract(
                s.payload_json, '$.lengthSeconds'
              )
              OR i.view_count IS NOT json_extract(
                s.payload_json, '$.viewCounter'
              )
              OR i.like_count IS NOT COALESCE(
                json_extract(s.payload_json, '$.likeCounter'), 0
              )
              OR i.comment_count IS NOT json_extract(
                s.payload_json, '$.commentCounter'
              )
              OR i.mylist_count IS NOT json_extract(
                s.payload_json, '$.mylistCounter'
              )
              OR i.video_url IS NOT (
                'https://www.nicovideo.jp/watch/' || s.video_id
              )
              OR i.thumbnail_url IS NOT json_extract(
                s.payload_json, '$.thumbnailUrl'
              )
              OR i.excluded IS NOT json_extract(
                s.payload_json, '$.excluded'
              )
              OR i.deleted IS NOT 0
            )
        )

        AND NOT EXISTS (
          SELECT 1
          FROM video_collection_items AS i
          LEFT JOIN video_sync_staging_videos AS s
            ON s.run_id = ?
           AND s.video_id = i.video_id
          WHERE i.collection_id = c.collection_id
            AND s.video_id IS NULL
        )

      RETURNING state
      `,
    )
    
    .bind(
      verified.runId,
      verified.stagingRevision,
      verified.videoIdsSha256,
      verified.collectionId,
      verified.eventId,
      verified.status,
      verified.videoCount,
      verified.runId,
      verified.stagingRevision,
      verified.videoIdsSha256,
      verified.runId,
      verified.runId,
      verified.runId,
    )

    .first();

  if (result?.state !== "ready") {
    throw new CollectionFinalizationError(
      "Collection finalization rejected: source or records changed",
    );
  }

  return {
    ...verified,
    state: "ready",
  };
}
