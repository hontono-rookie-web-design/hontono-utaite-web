/**
 * BE3: Read published video records from Cloudflare D1.
 * BE3: Cloudflare D1 から公開対象の動画レコードを取得する。
 *
 * Return the same data structure as fetchVideosSheet().
 * fetchVideosSheet() と同じデータ構造を返す。
 *
 * This module does not modify the database.
 * このモジュールはデータベースを変更しない。
 *
 * Database bindings are supplied by trusted server-side code.
 * DB バインディングは信頼できるサーバー側コードから指定する。
 */

import type { VideoSheetItem, VideoStage } from "../fetchSheet.ts";

interface VideoReadStatement {
  bind(...values: string[]): VideoReadStatement;
  all(): Promise<{
    results: Record<string, unknown>[];
  }>;
}

export interface VideoReadDatabase {
  prepare(sql: string): VideoReadStatement;
}

export class VideoReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoReadError";
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function asOptionalNumber(value: unknown): number | undefined {
  if (value === "" || value == null) {
    return undefined;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : undefined;
}

// BE3: Only known voting stage columns may be selected.
// BE3: 投票段階のカラムは既知のものだけを許可する。
function validateStage(stage?: VideoStage): void {
  if (stage === undefined) {
    return;
  }

  const isPrelim = stage.group_id === "prelim_group_id" && stage.rank === "prelim_rank";

  const isFinal = stage.group_id === "final_group_id" && stage.rank === "final_rank";

  if (!isPrelim && !isFinal) {
    throw new VideoReadError("Unsupported voting stage");
  }
}

/**
 * Fetch visible videos for one participation status.
 * 指定された参加区分の公開対象動画を取得する。
 *
 * All filters execute in D1 before returning records.
 * レコードを返す前に D1 側ですべてのフィルターを適用する。
 *
 * No spreadsheet or HTTP request is performed.
 * スプレッドシートや HTTP リクエストへのアクセスは行わない。
 */
export async function fetchVideosD1(
  database: VideoReadDatabase,
  status: string,
  stage?: VideoStage,
): Promise<VideoSheetItem[]> {
  if (typeof status !== "string" || status.trim().length === 0) {
    throw new VideoReadError("Invalid video status");
  }

  validateStage(stage);

  // BE3: Keep all SQL column names fixed and bind the status separately.
  // BE3: SQL のカラム名を固定し、参加区分はバインド変数で渡す。
  const result = await database
    .prepare(
      `
      SELECT
        video_id,
        title,
        user_id,
        user_name,
        posted_at,
        description,
        video_url,
        thumbnail_url,
        prelim_group_id,
        final_group_id,
        prelim_rank,
        final_rank
      FROM videos
      WHERE status = ?
        AND excluded = 0
        AND deleted = 0
      ORDER BY video_id
      `,
    )
    .bind(status)
    .all();

  if (!result || !Array.isArray(result.results)) {
    throw new VideoReadError("Invalid D1 video query result");
  }

  return result.results.map((row): VideoSheetItem => {
    const item: VideoSheetItem = {
      videoId: asString(row.video_id),
      title: asString(row.title),
      creatorId: asString(row.user_id),
      creator: asString(row.user_name),
      publishedAt: asString(row.posted_at).replace(/^'/, ""),
      description: asString(row.description),
      videoUrl: asString(row.video_url),
      thumbnailUrl: asString(row.thumbnail_url),
    };

    if (stage) {
      item.group = asOptionalNumber(row[stage.group_id]);
      item.rank = asOptionalNumber(row[stage.rank]);
    }

    return item;
  });
}
