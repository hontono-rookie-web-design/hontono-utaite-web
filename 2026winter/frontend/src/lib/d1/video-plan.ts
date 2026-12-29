/**
 * BE3: Prepare a D1 video synchronization plan.
 *
 * No database writes are performed.
 */

import { buildVideoUpserts } from "./video-sql.ts";
import type { D1Statement } from "./video-sql.ts";
import { validateVideoSyncPayload } from "./video-sync.ts";
import { validateDeletionSafety } from "./video-safety.ts";

interface D1ReadStatement {
  bind(...values: string[]): {
    all<T>(): Promise<{ results: T[] }>;
  };
}

interface D1ReadDatabase {
  prepare(sql: string): D1ReadStatement;
}

interface ExistingVideo {
  video_id: string;
  deleted: number;
}

interface SyncState {
  revision: number;
}

export interface VideoSyncPlan {
  status: string;
  upserts: D1Statement[];
  deletions: D1Statement[];
  existingCount: number;
  fetchedCount: number;
  missingCount: number;
  expectedRevision: number;
}

export function validateSyncRevision(revision: unknown): asserts revision is number {
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
    throw new Error("Invalid synchronization revision");
  }
}

export async function buildVideoSyncPlan(
  database: D1ReadDatabase,
  input: unknown,
  options: { fetchComplete: boolean },
): Promise<VideoSyncPlan> {
  // Validate input before querying D1.
  const payload = validateVideoSyncPayload(input);

  // Read the current synchronization revision.
  const state = await database
    .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
    .bind(payload.status)
    .all<SyncState>();

  if (state.results.length !== 1) {
    throw new Error("Synchronization state not initialized");
  }

  const expectedRevision = state.results[0].revision;
  validateSyncRevision(expectedRevision);

  // Read existing videos for the requested category.
  const existing = await database
    .prepare("SELECT video_id, deleted FROM videos WHERE status = ?")
    .bind(payload.status)
    .all<ExistingVideo>();

  // Check whether synchronization changed while reading videos.
  const latestState = await database
    .prepare("SELECT revision FROM video_sync_state WHERE status = ?")
    .bind(payload.status)
    .all<SyncState>();

  if (latestState.results.length !== 1) {
    throw new Error("Synchronization state changed during planning");
  }

  const latestRevision = latestState.results[0].revision;
  validateSyncRevision(latestRevision);

  if (latestRevision !== expectedRevision) {
    throw new Error("Synchronization revision changed during planning");
  }

  // Previously deleted videos must not count as new deletions.
  const existingIds = existing.results
    .filter((video) => video.deleted === 0)
    .map((video) => video.video_id);

  const fetchedIds = payload.videos.map((video) => video.video_id);

  // Check that the synchronization is safe.
  const safety = validateDeletionSafety(existingIds, fetchedIds, {
    fetchComplete: options.fetchComplete,
  });

  // Generate parameterized upsert statements.
  const upserts = buildVideoUpserts(payload.videos);

  // Generate category-scoped deletion statements.
  const deletions: D1Statement[] = safety.missingIds.map((videoId) => ({
    sql: `
        UPDATE videos
        SET deleted = 1
        WHERE video_id = ?
          AND status = ?
          AND deleted = 0
      `.trim(),
    params: [videoId, payload.status],
  }));

  return {
    status: payload.status,
    upserts,
    deletions,
    existingCount: safety.existingCount,
    fetchedCount: safety.fetchedCount,
    missingCount: safety.missingIds.length,
    expectedRevision,
  };
}
