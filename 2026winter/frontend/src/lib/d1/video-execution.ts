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

export function buildVideoExecutionStatements(plan: VideoSyncPlan): D1Statement[] {
  const guards = buildRevisionGuards(plan.status, plan.expectedRevision);

  return [...guards, ...plan.upserts, ...plan.deletions];
}
