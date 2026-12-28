/**
 * BE3: Read-only preview of video synchronization changes.
 * BE3: 動画同期による変更の読み取り専用プレビュー。
 *
 * No database writes are performed.
 * データベースには書き込まない。
 */

import { validateVideoSyncPayload } from "./video-sync.ts";

interface ExistingVideo {
  video_id: string;
  deleted: number;
}

interface D1ReadDatabase {
  prepare(sql: string): {
    bind(...values: string[]): {
      all<T>(): Promise<{ results: T[] }>;
    };
  };
}

export interface VideoSyncPreview {
  existingCount: number;
  fetchedCount: number;
  insertCount: number;
  updateCount: number;
  restoreCount: number;
  missingCount: number;
  missingIds: string[];
}

export async function previewVideoSync(
  database: D1ReadDatabase,
  input: unknown,
): Promise<VideoSyncPreview> {
  const payload = validateVideoSyncPayload(input);

  const response = await database
    .prepare("SELECT video_id, deleted FROM videos WHERE status = ?")
    .bind(payload.status)
    .all<ExistingVideo>();

  const existing = new Map(response.results.map((video) => [video.video_id, video.deleted]));

  const fetchedIds = new Set(payload.videos.map((video) => video.video_id));

  let insertCount = 0;
  let updateCount = 0;
  let restoreCount = 0;

  for (const video of payload.videos) {
    if (!existing.has(video.video_id)) {
      insertCount++;
    } else {
      updateCount++;

      if (existing.get(video.video_id) === 1) {
        restoreCount++;
      }
    }
  }

  const missingIds = [...existing.entries()]
    .filter(([id, deleted]) => deleted === 0 && !fetchedIds.has(id))
    .map(([id]) => id);

  return {
    existingCount: existing.size,
    fetchedCount: payload.videos.length,
    insertCount,
    updateCount,
    restoreCount,
    missingCount: missingIds.length,
    missingIds,
  };
}
