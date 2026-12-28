/**
 * BE3: Execute a verified staging collection atomically.
 *
 * Internal use only. No HTTP endpoint is enabled.
 *
 * Accepts a run ID, never a caller-provided snapshot
 * or video payload.
 *
 * No automatic deletions.
 */

import { inspectFinalSyncRetry } from "./video-staging-final-retry.ts";
import { loadVerifiedStagingSnapshot } from "./video-staging-snapshot.ts";
import { buildStagingFinalCommitBatch } from "./video-staging-final-commit.ts";

type D1Value = string | number | null;

interface PreparedStatement {
  bind(...values: D1Value[]): PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
}

interface QueryResult {
  results: Record<string, unknown>[];
}

interface FinalSyncDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<QueryResult[]>;
}

export type FinalSyncOutcome = "committed" | "already_committed";

export interface FinalSyncResult {
  runId: string;
  outcome: FinalSyncOutcome;
  videoCount: number;
  videoIdsSha256: string;
}

export class FinalSyncExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinalSyncExecutionError";
  }
}

/**
 * Read the current synchronization revision.
 *
 * This preliminary read is not a concurrency lock.
 * The final transaction independently guards the
 * revision against concurrent changes.
 */
async function readSyncRevision(database: FinalSyncDatabase, status: string): Promise<number> {
  const row = await database
    .prepare(
      `
      SELECT revision
      FROM video_sync_state
      WHERE status = ?
      `,
    )
    .bind(status)
    .first();

  const revision = row?.revision;

  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
    throw new FinalSyncExecutionError("Missing or invalid synchronization revision");
  }

  return revision;
}

/**
 * Commit one verified collection.
 *
 * Results:
 *
 * committed:
 *   This invocation successfully executed the final
 *   D1 transaction and confirmed the stored outcome.
 *
 * already_committed:
 *   The registries confirm this run was committed.
 *
 * Errors:
 *   Missing, pending, inconsistent, oversized or
 *   invalid collections fail closed.
 *
 * A failed database request is inspected afterward:
 * if the transaction committed but its response was
 * lost, the committed state can still be recognized.
 */
export async function executeFinalStagingSync(
  database: FinalSyncDatabase,
  runId: string,
): Promise<FinalSyncResult> {
  const initial = await inspectFinalSyncRetry(database, runId);

  if (initial.state === "committed") {
    return {
      runId: initial.runId,
      outcome: "already_committed",
      videoCount: initial.videoCount!,
      videoIdsSha256: initial.videoIdsSha256!,
    };
  }

  if (initial.state !== "verified") {
    throw new FinalSyncExecutionError(`Staging collection is not ready: ${initial.state}`);
  }

  // Always obtain the authoritative records from D1.
  const snapshot = await loadVerifiedStagingSnapshot(database, initial.runId);

  // Detect unexpected changes between status inspection
  // and snapshot loading.
  if (
    snapshot.verification.runId !== initial.runId ||
    snapshot.verification.videoCount !== initial.videoCount ||
    snapshot.verification.videoIdsSha256 !== initial.videoIdsSha256
  ) {
    throw new FinalSyncExecutionError("Staging collection changed during inspection");
  }

  const expectedRevision = await readSyncRevision(database, snapshot.verification.status);

  // This builder rejects oversized collections and
  // creates registration, revision guards, upserts
  // and the committed-state transition in that order.
  const commit = buildStagingFinalCommitBatch(snapshot, expectedRevision);

  const prepared = commit.statements.map(({ sql, params }) =>
    database.prepare(sql).bind(...params),
  );

  let batchError: unknown = null;

  try {
    // Exactly one atomic D1 batch for the final commit.
    await database.batch(prepared);
  } catch (error) {
    batchError = error;
  }

  // Do not infer the outcome from the success or
  // failure of the transport response alone.
  //
  // Check the authoritative stored registries.

  // The final inspection can fail independently of
  // the transaction itself.
  //
  // If both operations fail, preserve both errors.
  // Never report a commit without a verified stored
  // outcome.
  let finalStatus: Awaited<ReturnType<typeof inspectFinalSyncRetry>>;

  try {
    finalStatus = await inspectFinalSyncRetry(database, commit.runId);
  } catch (inspectionError) {
    if (batchError !== null) {
      throw new AggregateError(
        [batchError, inspectionError],
        "Final synchronization outcome is uncertain",
      );
    }

    throw new FinalSyncExecutionError(
      "Final synchronization committed state could not be confirmed",
    );
  }

  if (finalStatus.state === "committed") {
    if (
      finalStatus.videoCount !== commit.videoCount ||
      finalStatus.videoIdsSha256 !== snapshot.verification.videoIdsSha256
    ) {
      throw new FinalSyncExecutionError("Committed collection identity mismatch");
    }

    return {
      runId: commit.runId,
      outcome: batchError === null ? "committed" : "already_committed",
      videoCount: commit.videoCount,
      videoIdsSha256: snapshot.verification.videoIdsSha256,
    };
  }

  if (batchError !== null) {
    throw batchError;
  }

  // A successful D1 response without a matching
  // committed record must never be reported as success.
  throw new FinalSyncExecutionError("Final synchronization did not reach committed state");
}
