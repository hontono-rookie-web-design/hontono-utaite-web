/**
 * BE3: Assemble upsert-only statements from a verified
 * staging snapshot.
 *
 * SQL generation only. No database execution.
 *
 * This is not the complete atomic commit protocol.
 */

import type { VerifiedStagingSnapshot } from "./video-staging-snapshot.ts";
import { buildValidatedStagingPayloads } from "./video-staging-payload.ts";
import { buildVideoUpserts, type D1Statement } from "./video-sql.ts";

/**
 * Temporary conservative limit for the initial
 * single-transaction implementation.
 *
 * Larger collections must fail closed until the final
 * transaction's actual D1 limits are established.
 */
export const MAX_INITIAL_COMMIT_VIDEOS = 100;

export interface StagingUpsertStatements {
  status: string;
  videoCount: number;
  upserts: D1Statement[];
}

export class StagingStatementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingStatementError";
  }
}

/**
 * Build validated video upserts from staged records.
 *
 * Never accepts a separately supplied video payload.
 * Never generates deletion statements.
 *
 * The caller must obtain the snapshot using
 * loadVerifiedStagingSnapshot().
 */
export function buildStagingUpsertStatements(
  snapshot: VerifiedStagingSnapshot,
): StagingUpsertStatements {
  if (!snapshot || !snapshot.verification || !Array.isArray(snapshot.videos)) {
    throw new StagingStatementError("Invalid verified staging snapshot");
  }

  const { verification, videos } = snapshot;

  if (
    typeof verification.status !== "string" ||
    verification.status.length === 0 ||
    !Number.isSafeInteger(verification.videoCount) ||
    verification.videoCount <= 0 ||
    videos.length !== verification.videoCount
  ) {
    throw new StagingStatementError("Verified staging collection count mismatch");
  }

  // Never split a final commit into independent batches.
  // A larger collection needs a separately validated
  // all-or-nothing execution strategy.
  if (videos.length > MAX_INITIAL_COMMIT_VIDEOS) {
    throw new StagingStatementError(
      "Verified staging collection exceeds initial atomic commit limit",
    );
  }

  const collection = buildValidatedStagingPayloads(videos, verification.status);

  if (
    collection.videoCount !== verification.videoCount ||
    collection.status !== verification.status
  ) {
    throw new StagingStatementError("Validated staging collection mismatch");
  }

  // All validated records originate from the supplied
  // verified snapshot. No external payload is merged.
  const validatedVideos = collection.batches.flatMap((batch) => batch.videos);

  if (validatedVideos.length !== verification.videoCount) {
    throw new StagingStatementError("Validated staging video count mismatch");
  }

  const upserts = buildVideoUpserts(validatedVideos);

  if (upserts.length !== verification.videoCount) {
    throw new StagingStatementError("Staging upsert statement count mismatch");
  }

  return {
    status: verification.status,
    videoCount: verification.videoCount,
    upserts,
  };
}
