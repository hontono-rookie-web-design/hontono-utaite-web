/**
 * BE3: Safely mark a staged collection as verified.
 *
 * The collection must pass read-only verification first.
 * The final UPDATE checks that the staging revision has
 * not changed since verification.
 *
 * This module does not modify the main videos table.
 */

import {
  verifyStagedVideoCollection,
  StagingVerificationError,
} from "./video-staging-verification.ts";

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface TransitionDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<Array<{ results: Record<string, unknown>[] }>>;
}

export interface VerifiedStagingResult {
  runId: string;
  status: string;
  state: "verified";
  stagingRevision: number;
  videoCount: number;
  chunkCount: number;
  videoIdsSha256: string;
}

export async function markStagedCollectionVerified(
  database: TransitionDatabase,
  runId: string,
): Promise<VerifiedStagingResult> {
  // Verify counts, chunk positions, checksums,
  // fingerprints and current pending state.
  const verification = await verifyStagedVideoCollection(database, runId);

  // The revision comparison and state change happen
  // together in a single guarded SQL statement.
  const updated = await database
    .prepare(
      `
      UPDATE video_sync_staging_runs
      SET state = 'verified'
      WHERE run_id = ?
        AND state = 'pending'
        AND staging_revision = ?
        AND status = ?
        AND expected_video_count = ?
        AND expected_chunk_count = ?
        AND video_ids_sha256 = ?
      RETURNING
        run_id,
        state,
        staging_revision
      `,
    )
    .bind(
      verification.runId,
      verification.stagingRevision,
      verification.status,
      verification.videoCount,
      verification.chunkCount,
      verification.videoIdsSha256,
    )
    .first();

  if (!updated) {
    throw new StagingVerificationError("Staging collection changed after verification");
  }

  if (
    updated.run_id !== verification.runId ||
    updated.state !== "verified" ||
    updated.staging_revision !== verification.stagingRevision
  ) {
    throw new StagingVerificationError("Unexpected staging state transition result");
  }

  return {
    runId: verification.runId,
    status: verification.status,
    state: "verified",
    stagingRevision: verification.stagingRevision,
    videoCount: verification.videoCount,
    chunkCount: verification.chunkCount,
    videoIdsSha256: verification.videoIdsSha256,
  };
}
