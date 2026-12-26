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
import { buildVideoExecutionStatements } from "./video-execution.ts";
import { validateVideoExecutionLimits } from "./video-execution-limits.ts";
import type { VideoSyncRequest } from "./video-sync-contract.ts";
import { buildRegisteredVideoExecutionStatements } from "./video-execution.ts";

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
 */
export async function executeRegisteredVideoSyncPlan(
  database: BatchDatabase,
  plan: VideoSyncPlan,
  request: VideoSyncRequest,
): Promise<VideoExecutionResult> {
  const statements = buildRegisteredVideoExecutionStatements(plan, request);

  // Validate before preparing or executing SQL.
  validateVideoExecutionLimits(statements);

  const prepared = statements.map((statement) =>
    database.prepare(statement.sql).bind(...statement.params),
  );

  // A duplicate run ID or revision conflict must
  // propagate as a batch failure.
  await database.batch(prepared);

  return {
    statementCount: statements.length,
    upsertCount: plan.upserts.length,
    deletionCount: plan.deletions.length,
    newRevision: plan.expectedRevision + 1,
  };
}
