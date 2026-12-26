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

export interface VideoSyncPlan {
  upserts: D1Statement[];
  deletions: D1Statement[];
  existingCount: number;
  fetchedCount: number;
  missingCount: number;
}

export async function buildVideoSyncPlan(
  database: D1ReadDatabase,
  input: unknown,
  options: { fetchComplete: boolean },
): Promise<VideoSyncPlan> {
  const payload = validateVideoSyncPayload(input);

  const existing = await database
    .prepare("SELECT video_id, deleted FROM videos WHERE status = ?")
    .bind(payload.status)
    .all<ExistingVideo>();

  // Only active videos should count toward new deletions.
  const existingIds = existing.results
    .filter((video) => video.deleted === 0)
    .map((video) => video.video_id);

  const fetchedIds = payload.videos.map((video) => video.video_id);

  const safety = validateDeletionSafety(existingIds, fetchedIds, {
    fetchComplete: options.fetchComplete,
  });

  const upserts = buildVideoUpserts(payload.videos);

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
    upserts,
    deletions,
    existingCount: safety.existingCount,
    fetchedCount: safety.fetchedCount,
    missingCount: safety.missingIds.length,
  };
}
