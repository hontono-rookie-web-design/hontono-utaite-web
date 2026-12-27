/**
 * BE3: Assemble the atomic final synchronization batch.
 *
 * SQL generation only. Does not access D1.
 *
 * Required execution protocol:
 *
 * 1. Register the verified collection.
 * 2. Guard and advance the sync revision.
 * 3. Upsert validated staged videos.
 * 4. Transition staging state to committed.
 *
 * All statements MUST be executed by one atomic
 * D1 batch. Never execute them separately.
 *
 * No deletion statements are generated.
 */

import type { D1Statement } from "./video-sql.ts";
import type { VerifiedStagingSnapshot } from "./video-staging-snapshot.ts";

import { buildVerifiedVideoSyncRegistration } from "./video-staging-commit.ts";
import { buildStagingUpsertStatements } from "./video-staging-statements.ts";
import { buildRevisionGuards } from "./video-revision-batch.ts";

export interface StagingFinalCommitBatch {
  runId: string;
  status: string;
  videoCount: number;
  expectedRevision: number;
  statements: D1Statement[];
}

export class StagingFinalCommitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingFinalCommitError";
  }
}

/**
 * Build a fail-closed staging state transition.
 *
 * The run registration statement must be executed
 * before this statement in the same transaction.
 * That registration guarantees the run exists.
 *
 * The CHECK constraint on staging_runs.state
 * rejects the deliberately invalid fallback state.
 */
export function buildStagingCommittedTransition(snapshot: VerifiedStagingSnapshot): D1Statement {
  const verification = snapshot?.verification;

  if (
    !verification ||
    !Number.isSafeInteger(verification.stagingRevision) ||
    verification.stagingRevision < 0 ||
    !Number.isSafeInteger(verification.videoCount) ||
    verification.videoCount <= 0 ||
    !Number.isSafeInteger(verification.chunkCount) ||
    verification.chunkCount <= 0 ||
    typeof verification.runId !== "string"
  ) {
    throw new StagingFinalCommitError("Invalid staging transition metadata");
  }

  return {
    sql: `
      UPDATE video_sync_staging_runs
      SET state = CASE
        WHEN state = 'verified'
          AND staging_revision = ?
          AND expected_video_count = ?
          AND expected_chunk_count = ?
          AND video_ids_sha256 = ?
        THEN 'committed'
        ELSE '__invalid_staging_transition__'
      END
      WHERE run_id = ?
    `.trim(),

    params: [
      verification.stagingRevision,
      verification.videoCount,
      verification.chunkCount,
      verification.videoIdsSha256,
      verification.runId.toLowerCase(),
    ],
  };
}

/**
 * Assemble the complete final commit batch.
 *
 * The supplied snapshot must have been loaded from
 * the verified D1 staging collection.
 *
 * expectedRevision must be the currently planned
 * synchronization revision, obtained separately.
 *
 * This function does not execute the statements.
 */
export function buildStagingFinalCommitBatch(
  snapshot: VerifiedStagingSnapshot,
  expectedRevision: number,
): StagingFinalCommitBatch {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new StagingFinalCommitError("Invalid expected synchronization revision");
  }

  // Reuse the existing validated upsert builder.
  // It also applies our conservative initial size limit.
  const upsertResult = buildStagingUpsertStatements(snapshot);

  const verification = snapshot.verification;

  // The existing registration builder checks the run
  // ID, fingerprint, staging revision and counts.
  const registration = buildVerifiedVideoSyncRegistration(verification);

  const revisionGuards = buildRevisionGuards(verification.status, expectedRevision);

  if (revisionGuards.length === 0) {
    throw new StagingFinalCommitError("Missing synchronization revision guards");
  }

  const transition = buildStagingCommittedTransition(snapshot);

  const statements: D1Statement[] = [
    registration,
    ...revisionGuards,
    ...upsertResult.upserts,
    transition,
  ];

  return {
    runId: verification.runId.toLowerCase(),
    status: verification.status,
    videoCount: upsertResult.videoCount,
    expectedRevision,
    statements,
  };
}
