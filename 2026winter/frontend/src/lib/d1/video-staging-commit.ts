/**
 * BE3: Build guarded SQL for committing a verified collection.
 *
 * This module generates SQL only.
 * It does not execute database writes.
 *
 * The resulting statement must eventually be included
 * in the same D1 transaction as video updates and the
 * staging state transition.
 */

import type { StagedCollectionVerification } from "./video-staging-verification.ts";
import type { D1Statement } from "./video-sql.ts";

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Register a verified staged collection as a completed
 * synchronization run.
 *
 * The statement fails when:
 * - The staging collection does not exist.
 * - Its state is not "verified".
 * - Its revision has changed.
 * - Its declared video count or fingerprint differs.
 * - Its run ID has already been registered.
 *
 * An invalid or missing staging record deliberately
 * produces a NOT NULL constraint failure.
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
