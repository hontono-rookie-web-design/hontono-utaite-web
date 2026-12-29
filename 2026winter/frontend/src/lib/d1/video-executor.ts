/**
 * BE3: Execute a trusted video synchronization plan
 * using one Cloudflare D1 batch.
 *
 * The batch includes revision guards, upserts,
 * and scoped deletions.
 *
 * Do not expose this function directly to HTTP clients.
 */

import type { VideoSyncPlan } from "./video-plan.ts";
import type { D1Statement } from "./video-sql.ts";
import type { VideoSyncRequest } from "./video-sync-contract.ts";

import {
  buildVideoExecutionStatements,
  buildRegisteredVideoExecutionStatements,
} from "./video-execution.ts";

import { validateVideoExecutionLimits } from "./video-execution-limits.ts";

interface PreparedStatement {
  bind(...values: D1Statement["params"]): PreparedStatement;
}

interface BatchDatabase {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<unknown>;
}

export interface VideoExecutionResult {
  statementCount: number;
  upsertCount: number;
  deletionCount: number;
  newRevision: number;
}

/**
 * Execute a trusted synchronization plan.
 *
 * This is the original executor retained for compatibility
 * with existing internal tests.
 *
 * IMPORTANT:
 * This legacy executor does not include run registration.
 * It must not be exposed through the HTTP API.
 */
export async function executeVideoSyncPlan(
  database: BatchDatabase,
  plan: VideoSyncPlan,
): Promise<VideoExecutionResult> {
  // Construct the guarded, ordered statement list.
  const statements = buildVideoExecutionStatements(plan);

  // Reject oversized or invalid batches before database access.
  validateVideoExecutionLimits(statements);

  // Prepare every statement before executing anything.
  const prepared = statements.map((statement) =>
    database.prepare(statement.sql).bind(...statement.params),
  );

  // Execute everything in ONE atomic D1 batch.
  // A SQL constraint failure must propagate to the caller.
  await database.batch(prepared);

  return {
    statementCount: statements.length,
    upsertCount: plan.upserts.length,
    deletionCount: plan.deletions.length,
    newRevision: plan.expectedRevision + 1,
  };
}

/**
 * Execute a registered synchronization batch.
 *
 * The registration, revision guards, and video writes
 * must all succeed in the same D1 transaction.
 *
 * Deletions remain disabled until collection completeness
 * can be independently verified.
 *
 * This is the execution path intended for the future
 * authenticated HTTP API.
 */
export async function executeRegisteredVideoSyncPlan(
  database: BatchDatabase,
  plan: VideoSyncPlan,
  request: VideoSyncRequest,
): Promise<VideoExecutionResult> {
  // BE3: Deletions are disabled until collection completeness
  // can be independently verified.
  //
  // Never accept an allowDeletions flag from HTTP clients.
  if (plan.deletions.length > 0) {
    throw new Error("Video deletions are disabled until collection verification is implemented");
  }

  // Build registration, revision guards, and video writes.
  const statements = buildRegisteredVideoExecutionStatements(plan, request);

  // Validate before preparing or executing SQL.
  validateVideoExecutionLimits(statements);

  // Prepare all statements before starting the batch.
  const prepared = statements.map((statement) =>
    database.prepare(statement.sql).bind(...statement.params),
  );

  // Execute everything in one atomic D1 batch.
  // Duplicate run IDs and revision conflicts must propagate.
  await database.batch(prepared);

  return {
    statementCount: statements.length,
    upsertCount: plan.upserts.length,
    deletionCount: plan.deletions.length,
    newRevision: plan.expectedRevision + 1,
  };
}
