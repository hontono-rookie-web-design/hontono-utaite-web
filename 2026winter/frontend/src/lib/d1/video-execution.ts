/**
 * BE3: Combine synchronization statements into one
 * ordered execution plan.
 *
 * This module generates SQL statements only.
 * No database writes are performed here.
 */

import type { D1Statement } from "./video-sql.ts";
import type { VideoSyncPlan } from "./video-plan.ts";
import { buildRevisionGuards } from "./video-revision-batch.ts";
import type { VideoSyncRequest } from "./video-sync-contract.ts";
import { buildVideoSyncRunRegistration } from "./video-sync-run.ts";

export function buildVideoExecutionStatements(plan: VideoSyncPlan): D1Statement[] {
  const guards = buildRevisionGuards(plan.status, plan.expectedRevision);

  return [...guards, ...plan.upserts, ...plan.deletions];
}

/**
 * Build an execution batch that also registers a unique
 * synchronization run ID.
 *
 * The request must already be validated, and the plan
 * must be derived from the same request payload.
 */
export function buildRegisteredVideoExecutionStatements(
  plan: VideoSyncPlan,
  request: VideoSyncRequest,
): D1Statement[] {
  if (plan.status !== request.payload.status || plan.fetchedCount !== request.videoCount) {
    throw new Error("Synchronization request and plan mismatch");
  }

  const registration = buildVideoSyncRunRegistration(request);
  const statements = buildVideoExecutionStatements(plan);

  return [registration, ...statements];
}
