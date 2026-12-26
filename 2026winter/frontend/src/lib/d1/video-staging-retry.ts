/**
 * BE3: Idempotent staging chunk uploads.
 *
 * First attempt an atomic insert. If it fails,
 * inspect the stored chunk before deciding whether
 * the upload was already completed.
 *
 * Never modifies the main videos table.
 */

import { stageVideoChunk, type StagingChunk } from "./video-staging.ts";

import { compareStagedVideoChunk } from "./video-staging-compare.ts";

interface PreparedStatement {
  bind(...values: (string | number)[]): PreparedStatement;
}

interface RetryDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<
    Array<{
      results: Record<string, unknown>[];
    }>
  >;
}

export interface StagingRetryResult {
  runId: string;
  chunkIndex: number;
  videoCount: number;
  outcome: "inserted" | "already_received";
}

export class StagingChunkConflictError extends Error {
  constructor() {
    super("Staging chunk conflicts with existing records");
    this.name = "StagingChunkConflictError";
  }
}

/**
 * Upload a chunk with safe retry handling.
 *
 * Successful insertion:
 *   return "inserted".
 *
 * Failed insertion with identical stored data:
 *   return "already_received".
 *
 * Conflicting stored data:
 *   throw StagingChunkConflictError.
 *
 * No stored chunk:
 *   propagate the original insertion error.
 *
 * This function does not retry HTTP requests.
 */
export async function uploadStagingChunk(
  database: RetryDatabase,
  input: StagingChunk,
): Promise<StagingRetryResult> {
  try {
    const inserted = await stageVideoChunk(database, input);

    return {
      runId: inserted.runId,
      chunkIndex: inserted.chunkIndex,
      videoCount: inserted.videoCount,
      outcome: "inserted",
    };
  } catch (originalError) {
    // An insertion error does not necessarily mean
    // the database transaction failed to commit.
    //
    // Compare actual stored records before reporting
    // a retry as successful.
    const comparison = await compareStagedVideoChunk(database, input);

    if (comparison === "identical") {
      return {
        runId: input.runId.toLowerCase(),
        chunkIndex: input.chunkIndex,
        videoCount: input.videos.length,
        outcome: "already_received",
      };
    }

    if (comparison === "conflict") {
      throw new StagingChunkConflictError();
    }

    // The chunk is still missing. Do not pretend
    // the failed upload succeeded.
    throw originalError;
  }
}
