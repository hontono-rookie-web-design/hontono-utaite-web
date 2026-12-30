/**
 * BE3: Build guarded SQL for committing a verified collection.
 * BE3: 検証済みの収集データをコミットするガード付き SQL を構築する。
 *
 * This module generates SQL only.
 * このモジュールは SQL の生成のみを行う。
 * It does not execute database writes.
 * データベースには書き込まない。
 *
 * The resulting statement must eventually be included in the same D1 transaction as video updates and the staging state transition.
 * 生成した文は、動画更新とステージングの状態遷移と同じ D1 トランザクションに含めること。
 */

import type { StagedCollectionVerification } from "./video-staging-verification.ts";
import type { D1Statement } from "./video-sql.ts";

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Register a verified staged collection as a completed synchronization run.
 * 検証済みのステージングデータを完了済みの同期実行として登録する。
 *
 * The statement fails when:
 * 次の場合にこの文は失敗する。
 * - The staging collection does not exist.
 * - ステージング対象の収集データが存在しない。
 * - Its state is not "verified".
 * - 状態が "verified" ではない。
 * - Its revision has changed.
 * - リビジョンが変わった。
 * - Its declared video count or fingerprint differs.
 * - 申告した動画件数またはフィンガープリントが異なる。
 * - Its run ID has already been registered.
 * - 実行 ID が登録済み。
 *
 * An invalid or missing staging record deliberately produces a NOT NULL constraint failure.
 * ステージングレコードが不正または存在しない場合は意図的に NOT NULL 制約違反を発生させる。
 */
export function buildVerifiedVideoSyncRegistration(
  verification: StagedCollectionVerification,
): D1Statement {
  if (
    !verification ||
    typeof verification.runId !== "string" ||
    !RUN_ID_PATTERN.test(verification.runId)
  ) {
    throw new Error("Invalid verified collection run ID");
  }

  if (!Number.isSafeInteger(verification.stagingRevision) || verification.stagingRevision < 0) {
    throw new Error("Invalid verified staging revision");
  }

  if (!Number.isSafeInteger(verification.videoCount) || verification.videoCount <= 0) {
    throw new Error("Invalid verified collection video count");
  }

  if (
    typeof verification.videoIdsSha256 !== "string" ||
    !SHA256_PATTERN.test(verification.videoIdsSha256)
  ) {
    throw new Error("Invalid verified collection fingerprint");
  }

  if (!Number.isSafeInteger(verification.chunkCount) || verification.chunkCount <= 0) {
    throw new Error("Invalid verified collection chunk count");
  }

  const runId = verification.runId.toLowerCase();

  return {
    sql: `
      INSERT INTO video_sync_runs
        (
          run_id,
          status,
          source,
          collected_at,
          video_ids_sha256,
          video_count
        )
      SELECT
        CASE
          WHEN state = 'verified'
            AND staging_revision = ?
            AND expected_video_count = ?
            AND expected_chunk_count = ?
            AND video_ids_sha256 = ?
          THEN run_id
          ELSE NULL
        END,
        status,
        source,
        collected_at,
        video_ids_sha256,
        expected_video_count
      FROM video_sync_staging_runs
      WHERE run_id = ?

      UNION ALL

      SELECT
        NULL,
        '',
        'niconico',
        '',
        NULL,
        NULL
      WHERE NOT EXISTS (
        SELECT 1
        FROM video_sync_staging_runs
        WHERE run_id = ?
      )
    `.trim(),
    params: [
      verification.stagingRevision,
      verification.videoCount,
      verification.chunkCount,
      verification.videoIdsSha256,
      runId,
      runId,
    ],
  };
}
