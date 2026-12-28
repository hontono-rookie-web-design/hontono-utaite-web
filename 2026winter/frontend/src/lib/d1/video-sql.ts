/**
 * BE3: Build parameterized D1 video upsert statements.
 * BE3: D1 用にパラメータ化した動画の UPSERT 文を構築する。
 *
 * SQL generation only. No database access.
 * SQL の生成のみを行い、データベースにはアクセスしない。
 */

import type { VideoSyncItem } from "./video-sync";

export interface D1Statement {
  sql: string;
  params: (string | number | null)[];
}

const METADATA_COLUMNS = [
  "user_id",
  "user_name",
  "posted_at",
  "description",
  "duration_time",
  "view_count",
  "like_count",
  "comment_count",
  "mylist_count",
  "video_url",
  "thumbnail_url",
  "excluded",
] as const;

export function buildVideoUpsert(video: VideoSyncItem): D1Statement {
  const columns: string[] = ["video_id", "title", "status"];

  const params: (string | number | null)[] = [video.video_id, video.title, video.status];

  for (const column of METADATA_COLUMNS) {
    const value = video[column];

    if (value === undefined) {
      continue;
    }

    columns.push(column);

    if (typeof value === "boolean") {
      params.push(value ? 1 : 0);
    } else {
      params.push(value);
    }
  }

  const placeholders = columns.map(() => "?").join(", ");

  const updateColumns = columns
    .filter((column) => column !== "video_id")
    .map((column) => `${column} = excluded.${column}`);

  updateColumns.push("deleted = 0");

  return {
    sql: `
      INSERT INTO videos (${columns.join(", ")})
      VALUES (${placeholders})
      ON CONFLICT(video_id) DO UPDATE SET
        ${updateColumns.join(", ")}
    `.trim(),
    params,
  };
}

export function buildVideoUpserts(videos: VideoSyncItem[]): D1Statement[] {
  return videos.map(buildVideoUpsert);
}
