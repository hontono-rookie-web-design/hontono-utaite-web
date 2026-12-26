/**
 * BE3: Internal video synchronization workflow.
 *
 * Accepts a trusted collector, not SQL or a
 * client-supplied execution plan.
 *
 * Do not expose this function directly to HTTP clients.
 */

import { buildVideoSyncPlan } from "./video-plan.ts";
import { executeVideoSyncPlan } from "./video-executor.ts";

type SyncDatabase = Parameters<typeof buildVideoSyncPlan>[0] &
  Parameters<typeof executeVideoSyncPlan>[0];

export interface CollectedVideoSnapshot {
  payload: unknown;
  complete: boolean;
}

export type TrustedVideoCollector = () => Promise<CollectedVideoSnapshot>;

export async function runCollectedVideoSync(
  database: SyncDatabase,
  collectVideos: TrustedVideoCollector,
) {
  const collection = await collectVideos();

  if (!collection || collection.complete !== true) {
    throw new Error("Video collection is incomplete");
  }

  // Build the plan internally.
  // The caller cannot supply a prebuilt plan here.
  const plan = await buildVideoSyncPlan(database, collection.payload, { fetchComplete: true });

  // This executor performs revision-guarded batch writes.
  return executeVideoSyncPlan(database, plan);
}
