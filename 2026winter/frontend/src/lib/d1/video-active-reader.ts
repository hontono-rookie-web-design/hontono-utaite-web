/**
 * BE3: Read the active versioned D1 video collection.
 * BE3: 公開中のバージョン付き D1 動画コレクションを読み取る。
 */

import type { VideoSheetItem, VideoStage } from "../fetchSheet.ts";
import type { VideoReadDatabase } from "./video-reader.ts";

function optionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function stringValue(value: unknown): string {
  return value == null ? "" : String(value);
}

export async function fetchActiveVideosD1(
  database: VideoReadDatabase,
  eventId: string,
  status: string,
  stage?: VideoStage,
): Promise<VideoSheetItem[]> {
  if (!eventId?.trim() || !status?.trim()) {
    throw new Error("Invalid event ID or video status");
  }

  if (
    stage &&
    !(
      (stage.group_id === "prelim_group_id" && stage.rank === "prelim_rank") ||
      (stage.group_id === "final_group_id" && stage.rank === "final_rank")
    )
  ) {
    throw new Error("Unsupported voting stage");
  }

  // BE3: Never read an unpublished or different-event collection.
  // BE3: 未公開または別イベントのコレクションは取得しない。
  const result = await database
    .prepare(
      `SELECT
         i.video_id,
         i.title,
         i.user_id,
         i.user_name,
         i.posted_at,
         i.description,
         i.video_url,
         i.thumbnail_url,
         i.prelim_group_id,
         i.final_group_id,
         i.prelim_rank,
         i.final_rank
       FROM video_active_collections AS a
       JOIN video_collection_versions AS v
         ON v.collection_id = a.collection_id
        AND v.event_id = a.event_id
        AND v.status = a.status
        AND v.state = 'ready'
       JOIN video_collection_items AS i
         ON i.collection_id = v.collection_id
       WHERE a.event_id = ?
         AND a.status = ?
         AND i.excluded = 0
         AND i.deleted = 0
       ORDER BY i.video_id`,
    )
    .bind(eventId, status)
    .all();

  if (!result || !Array.isArray(result.results)) {
    throw new Error("Invalid active D1 collection result");
  }

  return result.results.map((row) => {
    const item: VideoSheetItem = {
      videoId: stringValue(row.video_id),
      title: stringValue(row.title),
      creatorId: stringValue(row.user_id),
      creator: stringValue(row.user_name),
      publishedAt: stringValue(row.posted_at).replace(/^'/, ""),
      description: stringValue(row.description),
      videoUrl: stringValue(row.video_url),
      thumbnailUrl: stringValue(row.thumbnail_url),
    };

    if (stage) {
      item.group = optionalNumber(row[stage.group_id]);
      item.rank = optionalNumber(row[stage.rank]);
    }

    return item;
  });
}
